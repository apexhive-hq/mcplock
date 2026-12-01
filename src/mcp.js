import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { packageInfo } from './helptext.js';
import { loadToolsFromFile, loadToolsFromStdio } from './scan.js';
import { buildLockfile, readLockfile, writeLockfile } from './lockfile.js';
import {
  appendAudit,
  closeStore,
  latestApprovedSnapshot,
  listAudit,
  openStore,
  recordSnapshot,
  snapshotsInWindow,
} from './store.js';
import { compareTools, summarize } from './verify.js';
import { formatHuman } from './diff.js';
import { toSarif } from './sarif.js';
import { toolDigest } from './canonical.js';
import { HISTORY_RETENTION_DAYS } from './constants.js';

const TOOLS = [
  {
    name: 'mcplock_lock',
    description:
      'Snapshot an MCP tool list from a static JSON file or a local stdio MCP server and write mcplock.lock.json as the approved baseline.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        input: { type: 'string', description: 'Path to a static tools JSON file' },
        stdio: { type: 'string', description: 'Local command that speaks MCP over stdio' },
        cwd: { type: 'string' },
        lockfile: { type: 'string', default: 'mcplock.lock.json' },
        store: { type: 'string', default: '.mcplock/store.sqlite' },
      },
    },
  },
  {
    name: 'mcplock_verify',
    description:
      'Compare a current MCP tool list to the lockfile. Detects silent rug pulls, description poisoning, dangerous parameter additions, and schema drift. Returns a human diff plus JSON and SARIF 2.1.0.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        input: { type: 'string' },
        stdio: { type: 'string' },
        cwd: { type: 'string' },
        lockfile: { type: 'string', default: 'mcplock.lock.json' },
        store: { type: 'string', default: '.mcplock/store.sqlite' },
        format: { type: 'string', enum: ['human', 'json', 'sarif'], default: 'human' },
      },
    },
  },
  {
    name: 'mcplock_status',
    description: 'Show lockfile presence, digest, and recent approved history from the SQLite store.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        lockfile: { type: 'string', default: 'mcplock.lock.json' },
        store: { type: 'string', default: '.mcplock/store.sqlite' },
      },
    },
  },
  {
    name: 'mcplock_audit',
    description: 'Return the mcplock audit log from the local SQLite store (30-day window).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        store: { type: 'string', default: '.mcplock/store.sqlite' },
      },
    },
  },
  {
    name: 'mcplock_unlock',
    description:
      'Explicitly approve a new baseline after reviewing a failed verification. Requires approve=true; fail-closed otherwise.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        input: { type: 'string' },
        stdio: { type: 'string' },
        cwd: { type: 'string' },
        lockfile: { type: 'string', default: 'mcplock.lock.json' },
        store: { type: 'string', default: '.mcplock/store.sqlite' },
        approve: { type: 'boolean' },
      },
      required: ['approve'],
    },
  },
];

/**
 * @param {NodeJS.WritableStream} stream
 * @param {object} obj
 */
function writeFrame(stream, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  stream.write(`Content-Length: ${body.length}\r\n\r\n`);
  stream.write(body);
}

class StdioReader {
  /**
   * @param {NodeJS.ReadableStream} readable
   * @param {(message: import('./typedefs.js').JsonRpcMessage) => void | Promise<void>} onMessage
   */
  constructor(readable, onMessage) {
    this.buffer = Buffer.alloc(0);
    this.onMessage = onMessage;
    readable.on('data', (/** @type {Buffer} */ chunk) => this.onData(chunk));
  }

  /** @param {Buffer} chunk */
  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      const end = indexOfHeaderEnd(this.buffer);
      if (end < 0) return;
      const header = this.buffer.subarray(0, end).toString('utf8');
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match || !/^[0-9]+$/.test(match[1])) {
        throw new Error('Invalid MCP Content-Length');
      }
      const length = Number(match[1]);
      if (!Number.isInteger(length) || length < 0 || length > 2_000_000) {
        throw new Error('MCP Content-Length out of bounds');
      }
      const bodyStart = end + 4;
      if (this.buffer.length < bodyStart + length) return;
      const body = this.buffer.subarray(bodyStart, bodyStart + length);
      this.buffer = this.buffer.subarray(bodyStart + length);
      this.onMessage(/** @type {import('./typedefs.js').JsonRpcMessage} */ (JSON.parse(body.toString('utf8'))));
    }
  }
}

/** @param {Buffer} buf @returns {number} */
function indexOfHeaderEnd(buf) {
  for (let i = 0; i < buf.length - 3; i += 1) {
    if (buf[i] === 13 && buf[i + 1] === 10 && buf[i + 2] === 13 && buf[i + 3] === 10) return i;
  }
  return -1;
}

/**
 * @param {import('./typedefs.js').ToolCallArgs} args
 * @returns {Promise<import('./typedefs.js').LoadedTools & { label: string }>}
 */
async function loadCurrent(args) {
  if (args.input && args.stdio) throw new Error('Use only one of input or stdio');
  if (args.input) return { ...loadToolsFromFile(args.input), label: args.input };
  if (args.stdio) {
    return {
      ...(await loadToolsFromStdio(args.stdio, { cwd: args.cwd, version: packageInfo().version })),
      label: `stdio:${args.stdio}`,
    };
  }
  throw new Error('Provide input or stdio');
}

/**
 * @param {import('./typedefs.js').NormalizedTool[]} tools
 * @returns {Array<import('./typedefs.js').NormalizedTool & { digest: string }>}
 */
function withDigests(tools) {
  return tools.map((tool) => ({ ...tool, digest: toolDigest(tool) }));
}

/**
 * @param {string} name
 * @param {import('./typedefs.js').ToolCallArgs} [args]
 */
async function callTool(name, args = {}) {
  const lockfile = args.lockfile || 'mcplock.lock.json';
  const storePath = args.store || '.mcplock/store.sqlite';
  if (name === 'mcplock_lock' || name === 'mcplock_unlock') {
    if (name === 'mcplock_unlock' && args.approve !== true) {
      throw new Error('unlock is fail-closed: approve must be true');
    }
    const current = await loadCurrent(args);
    const tools = withDigests(current.tools);
    const lock = buildLockfile({ tools, source: current.source });
    const path = writeLockfile(lockfile, lock);
    const store = openStore(storePath);
    try {
      recordSnapshot(store, {
        tools: lock.tools,
        source: current.source,
        lockDigest: lock.lockDigest,
        approved: true,
        lockfilePath: path,
      });
      appendAudit(store, {
        action: name === 'mcplock_unlock' ? 'unlock' : 'lock',
        result: 'ok',
        detail: { lockfile: path, lockDigest: lock.lockDigest, toolCount: lock.tools.length },
      });
    } finally {
      closeStore(store);
    }
    return { ok: true, lockfile: path, lockDigest: lock.lockDigest, toolCount: lock.tools.length };
  }
  if (name === 'mcplock_verify') {
    const current = await loadCurrent(args);
    if (!existsSync(resolve(lockfile))) throw new Error(`Lockfile not found: ${lockfile}`);
    const lock = readLockfile(lockfile);
    const compared = compareTools(lock.tools, current.tools);
    const report = { ...compared, lockfile: resolve(lockfile), sourceLabel: current.label };
    const store = openStore(storePath);
    try {
      recordSnapshot(store, {
        tools: withDigests(current.tools),
        source: current.source,
        lockDigest: report.currentDigest,
        approved: false,
        lockfilePath: resolve(lockfile),
      });
      appendAudit(store, {
        action: 'verify',
        result: report.ok ? 'pass' : 'fail',
        detail: { counts: summarize(report), findingCount: report.findings.length },
      });
    } finally {
      closeStore(store);
    }
    return {
      ok: report.ok,
      counts: summarize(report),
      lockedDigest: report.lockedDigest,
      currentDigest: report.currentDigest,
      findings: report.findings,
      human: formatHuman(report),
      sarif: toSarif(report),
    };
  }
  if (name === 'mcplock_status') {
    const store = openStore(storePath);
    try {
      const approved = latestApprovedSnapshot(store);
      const hasLock = existsSync(resolve(lockfile));
      return {
        lockfile: resolve(lockfile),
        lockfilePresent: hasLock,
        lockDigest: hasLock ? readLockfile(lockfile).lockDigest : null,
        store: store.path,
        historyRetentionDays: HISTORY_RETENTION_DAYS,
        approvedSnapshot: approved
          ? { id: approved.id, capturedAt: approved.capturedAt, lockDigest: approved.lockDigest }
          : null,
        snapshotsInWindow: snapshotsInWindow(store).length,
      };
    } finally {
      closeStore(store);
    }
  }
  if (name === 'mcplock_audit') {
    const store = openStore(storePath);
    try {
      return { audit: listAudit(store) };
    } finally {
      closeStore(store);
    }
  }
  throw new Error(`Unknown tool: ${name}`);
}

/**
 * @param {{ stdin?: NodeJS.ReadableStream, stdout?: NodeJS.WritableStream }} [ports]
 */
export async function runMcpServer({ stdin = process.stdin, stdout = process.stdout } = {}) {
  const version = packageInfo().version;
  stdin.resume();
  const ready = new Promise((resolvePromise, reject) => {
    const reader = new StdioReader(stdin, async (/** @type {import('./typedefs.js').JsonRpcMessage} */ message) => {
      try {
        await handle(message);
      } catch (err) {
        reject(err);
      }
    });
    void reader;
    /** @param {import('./typedefs.js').JsonRpcMessage} message */
    const handle = async (message) => {
      if (!message || message.jsonrpc !== '2.0') return;
      if (message.method === 'initialize') {
        writeFrame(stdout, {
          jsonrpc: '2.0',
          id: message.id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'mcplock', version },
          },
        });
        return;
      }
      if (message.method === 'notifications/initialized' || message.method === 'initialized') {
        return;
      }
      if (message.method === 'ping') {
        if (message.id !== undefined) writeFrame(stdout, { jsonrpc: '2.0', id: message.id, result: {} });
        return;
      }
      if (message.method === 'tools/list') {
        writeFrame(stdout, { jsonrpc: '2.0', id: message.id, result: { tools: TOOLS } });
        return;
      }
      if (message.method === 'tools/call') {
        const params = /** @type {{ name?: string, arguments?: import('./typedefs.js').ToolCallArgs }} */ (message.params ?? {});
        const toolName = params.name;
        const args = params.arguments ?? {};
        try {
          if (typeof toolName !== 'string' || toolName.length === 0) {
            throw new Error('tools/call requires a tool name');
          }
          const result = await callTool(toolName, args);
          writeFrame(stdout, {
            jsonrpc: '2.0',
            id: message.id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
              isError: result && result.ok === false,
            },
          });
        } catch (err) {
          writeFrame(stdout, {
            jsonrpc: '2.0',
            id: message.id,
            result: {
              content: [{ type: 'text', text: err.message }],
              isError: true,
            },
          });
        }
        return;
      }
      if (message.id !== undefined) {
        writeFrame(stdout, {
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32601, message: `Method not found: ${message.method}` },
        });
      }
    };
  });
  return ready;
}

export { TOOLS, TOOLS as MCP_TOOLS, callTool };
