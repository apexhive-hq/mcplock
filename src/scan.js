import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { normalizeTool } from './canonical.js';
import { resolveTimeoutMs } from './args.js';
import { packageInfo } from './helptext.js';

const MAX_MESSAGE_BYTES = 2_000_000;

/**
 * @param {unknown} raw
 * @param {string} [label]
 * @returns {import('./typedefs.js').NormalizedTool[]}
 */
export function parseToolsDocument(raw, label = 'input') {
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid tools JSON (${label}): ${err.message}`);
    }
  }
  if (Array.isArray(data)) {
    return data.map((/** @type {unknown} */ tool) => normalizeTool(/** @type {object} */ (tool)));
  }
  if (data && typeof data === 'object') {
    const record = /** @type {{ tools?: unknown, result?: { tools?: unknown } }} */ (data);
    if (Array.isArray(record.tools)) {
      return record.tools.map((/** @type {unknown} */ tool) => normalizeTool(/** @type {object} */ (tool)));
    }
    if (record.result && Array.isArray(record.result.tools)) {
      return record.result.tools.map((/** @type {unknown} */ tool) => normalizeTool(/** @type {object} */ (tool)));
    }
  }
  throw new Error(`Unsupported tools document shape in ${label}`);
}

/**
 * @param {string} filePath
 * @returns {import('./typedefs.js').LoadedTools}
 */
export function loadToolsFromFile(filePath) {
  const resolved = resolve(filePath);
  const text = readFileSync(resolved, 'utf8');
  const tools = parseToolsDocument(text, resolved);
  return {
    tools,
    source: { type: 'json', path: resolved },
  };
}

/**
 * @param {string | string[]} command
 * @returns {{ file: string, args: string[] }}
 */
function parseCommandLine(command) {
  if (Array.isArray(command)) {
    if (command.length === 0) throw new Error('stdio command is empty');
    return { file: command[0], args: command.slice(1) };
  }
  if (typeof command !== 'string' || command.trim().length === 0) {
    throw new Error('stdio command is empty');
  }
  return splitCommand(command);
}

/**
 * @param {string} command
 * @returns {{ file: string, args: string[] }}
 */
function splitCommand(command) {
  const parts = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        parts.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (quote) throw new Error('stdio command has an unterminated quote');
  if (current.length > 0) parts.push(current);
  if (parts.length === 0) throw new Error('stdio command is empty');
  return { file: parts[0], args: parts.slice(1) };
}

class FramedStdio {
  /**
   * @param {import('node:child_process').ChildProcessWithoutNullStreams} proc
   */
  constructor(proc) {
    this.proc = proc;
    this.buffer = Buffer.alloc(0);
    /** @type {Map<string | number, { resolve: (value: unknown) => void, reject: (err: Error) => void }>} */
    this.pending = new Map();
    this.closed = false;
    /** @type {Error | null} */
    this.residualError = null;
    proc.stdout.on('data', (/** @type {Buffer} */ chunk) => this.onData(chunk));
    proc.stderr.on('data', () => {
      // Intentionally not echoed: child logs may contain host paths.
    });
    proc.on('error', (/** @type {Error} */ err) => {
      this.residualError = err;
      this.failAll(err);
    });
    proc.on('close', (/** @type {number | null} */ code, /** @type {NodeJS.Signals | null} */ signal) => {
      this.closed = true;
      if (this.pending.size > 0) {
        this.failAll(
          new Error(`stdio MCP server exited before responding (code=${code}, signal=${signal})`),
        );
      }
    });
  }

  /** @param {Buffer} chunk */
  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      const framed = this.pullFrame();
      if (!framed) break;
      let message;
      try {
        message = JSON.parse(framed.toString('utf8'));
      } catch (err) {
        this.failAll(new Error(`Invalid JSON-RPC from MCP server: ${err.message}`));
        return;
      }
      if (message.id === undefined || message.id === null) continue;
      const waiter = this.pending.get(message.id);
      if (!waiter) continue;
      this.pending.delete(message.id);
      if (message.error) {
        waiter.reject(
          new Error(`MCP error ${message.error.code ?? ''}: ${message.error.message ?? 'unknown'}`),
        );
      } else {
        waiter.resolve(message.result);
      }
    }
  }

  pullFrame() {
    const headerEnd = indexOfHeaderEnd(this.buffer);
    if (headerEnd < 0) return null;
    const header = this.buffer.subarray(0, headerEnd).toString('utf8');
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    if (!match) {
      throw new Error('MCP stdio frame missing Content-Length');
    }
    if (!/^[0-9]+$/.test(match[1])) {
      throw new Error('MCP stdio Content-Length is not an integer');
    }
    const length = Number(match[1]);
    if (!Number.isInteger(length) || length < 0 || length > MAX_MESSAGE_BYTES) {
      throw new Error('MCP stdio Content-Length is out of bounds');
    }
    const bodyStart = headerEnd + 4;
    if (this.buffer.length < bodyStart + length) return null;
    const body = this.buffer.subarray(bodyStart, bodyStart + length);
    this.buffer = this.buffer.subarray(bodyStart + length);
    return body;
  }

  /**
   * @param {string | number} id
   * @param {string} method
   * @param {unknown} params
   * @returns {Promise<unknown>}
   */
  send(id, method, params) {
    if (this.closed) {
      return Promise.reject(this.residualError ?? new Error('MCP server has closed'));
    }
    const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params }), 'utf8');
    const header = Buffer.from(`Content-Length: ${payload.length}\r\n\r\n`, 'utf8');
    this.proc.stdin.write(Buffer.concat([header, payload]));
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject });
    });
  }

  /**
   * @param {string} method
   * @param {unknown} params
   */
  notify(method, params) {
    const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', method, params }), 'utf8');
    const header = Buffer.from(`Content-Length: ${payload.length}\r\n\r\n`, 'utf8');
    this.proc.stdin.write(Buffer.concat([header, payload]));
  }

  /** @param {Error} err */
  failAll(err) {
    for (const waiter of this.pending.values()) waiter.reject(err);
    this.pending.clear();
  }
}

/** @param {Buffer} buf @returns {number} */
function indexOfHeaderEnd(buf) {
  for (let i = 0; i < buf.length - 3; i += 1) {
    if (buf[i] === 13 && buf[i + 1] === 10 && buf[i + 2] === 13 && buf[i + 3] === 10) {
      return i;
    }
  }
  return -1;
}

/**
 * @param {string | string[]} command
 * @param {import('./typedefs.js').StdioOptions} [options]
 * @returns {Promise<import('./typedefs.js').LoadedTools>}
 */
export async function loadToolsFromStdio(command, options = {}) {
  const { file, args } = parseCommandLine(command);
  const timeoutMs = resolveTimeoutMs(options.timeoutMs);
  const cwd = options.cwd ? resolve(options.cwd) : undefined;
  const proc = spawn(file, args, {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: options.env ?? process.env,
    windowsHide: true,
  });
  const client = new FramedStdio(proc);
  let nextId = 1;
  const timer = setTimeout(() => {
    proc.kill();
    client.failAll(new Error(`stdio MCP tools/list timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  try {
    await client.send(nextId, 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'mcplock', version: options.version ?? packageInfo().version },
    });
    nextId += 1;
    client.notify('notifications/initialized', {});
    const result = await client.send(nextId, 'tools/list', {});
    const tools = parseToolsDocument(result ?? {}, 'tools/list');
    return {
      tools,
      source: {
        type: 'stdio',
        command: typeof command === 'string' ? command : [file, ...args].join(' '),
      },
    };
  } finally {
    clearTimeout(timer);
    if (!proc.killed) {
      try {
        proc.stdin.end();
      } catch {
        // ignore
      }
      proc.kill();
    }
  }
}

export { splitCommand };
