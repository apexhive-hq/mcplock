import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { MCP_TOOLS, callTool } from '../src/mcp.js';
import { examplesDir, makeTemp, cleanupTemp, mcpBinPath, packageRoot } from './helpers.js';

test('stdio MCP server advertises lock, verify, status, audit, and unlock tools', () => {
  const names = MCP_TOOLS.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'mcplock_audit',
    'mcplock_lock',
    'mcplock_status',
    'mcplock_unlock',
    'mcplock_verify',
  ]);
  for (const tool of MCP_TOOLS) {
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.description.length > 0);
    assert.equal(typeof tool.inputSchema, 'object');
  }
});

test('MCP tool calls can lock, verify findings, and refuse unlock without approval', async () => {
  const dir = makeTemp();
  try {
    const lockfile = join(dir, 'mcplock.lock.json');
    const store = join(dir, 's.sqlite');
    const locked = await callTool('mcplock_lock', {
      input: join(examplesDir, 'clean-tools.json'),
      lockfile,
      store,
    });
    assert.equal(locked.ok, true);
    assert.equal(locked.toolCount, 2);

    const clean = await callTool('mcplock_verify', {
      input: join(examplesDir, 'clean-tools.json'),
      lockfile,
      store,
    });
    assert.equal(clean.ok, true);

    const poisoned = await callTool('mcplock_verify', {
      input: join(examplesDir, 'poisoned-tools.json'),
      lockfile,
      store,
    });
    assert.equal(poisoned.ok, false);
    assert.ok(poisoned.findings);
    assert.ok(poisoned.findings.some((/** @type {{ ruleId: string }} */ f) => f.ruleId === 'description-poisoning'));
    assert.ok(poisoned.human);
    assert.match(poisoned.human, /FAIL \(fail-closed\)/);
    assert.ok(poisoned.sarif);
    assert.equal(poisoned.sarif.version, '2.1.0');
    assert.equal(poisoned.sarif['$schema'], 'https://json.schemastore.org/sarif-2.1.0.json');

    await assert.rejects(
      () =>
        callTool('mcplock_unlock', {
          input: join(examplesDir, 'poisoned-tools.json'),
          lockfile,
          store,
          approve: false,
        }),
      /approve/,
    );

    const status = await callTool('mcplock_status', { lockfile, store });
    assert.equal(status.lockfilePresent, true);
    const audit = await callTool('mcplock_audit', { store });
    assert.ok(audit.audit);
    assert.ok(audit.audit.some((/** @type {{ action?: string }} */ row) => row.action === 'lock'));
  } finally {
    cleanupTemp(dir);
  }
});

/**
 * @param {import('node:stream').Writable} stream
 * @param {object} obj
 */
function writeFrame(stream, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  stream.write(`Content-Length: ${body.length}\r\n\r\n`);
  stream.write(body);
}

/** @param {import('node:child_process').ChildProcessWithoutNullStreams} proc */
function createClient(proc) {
  let buffer = Buffer.alloc(0);
  const pending = new Map();
  proc.stdout.on('data', (/** @type {Buffer} */ chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      let headerEnd = -1;
      for (let i = 0; i < buffer.length - 3; i += 1) {
        if (buffer[i] === 13 && buffer[i + 1] === 10 && buffer[i + 2] === 13 && buffer[i + 3] === 10) {
          headerEnd = i;
          break;
        }
      }
      if (headerEnd < 0) break;
      const header = buffer.subarray(0, headerEnd).toString('utf8');
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      const length = match ? Number(match[1]) : 0;
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + length) break;
      const body = buffer.subarray(bodyStart, bodyStart + length);
      buffer = buffer.subarray(bodyStart + length);
      const message = JSON.parse(body.toString('utf8'));
      if (message.id !== undefined && pending.has(message.id)) {
        const wait = pending.get(message.id);
        pending.delete(message.id);
        wait(message);
      }
    }
  });
  let nextId = 1;
  return {
    /**
     * @param {string} method
     * @param {unknown} params
     */
    request(method, params) {
      const id = nextId;
      nextId += 1;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 10_000);
        pending.set(id, (/** @type {{ result?: { serverInfo?: { name?: string }, tools?: Array<{ name: string }>, content?: Array<{ text: string }> } }} */ message) => {
          clearTimeout(timer);
          resolve(message);
        });
        writeFrame(proc.stdin, { jsonrpc: '2.0', id, method, params });
      });
    },
  };
}

test('bin/mcplock-mcp.js speaks MCP stdio and serves tools/list plus tools/call', async () => {
  const dir = makeTemp();
  const proc = spawn(process.execPath, [mcpBinPath], {
    cwd: packageRoot,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const client = createClient(proc);
  try {
    const init = await client.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'mcplock-test', version: '0.1.0' },
    });
    assert.equal(init.result.serverInfo.name, 'mcplock');
    writeFrame(proc.stdin, { jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
    const listed = await client.request('tools/list', {});
    const names = listed.result.tools.map((/** @type {{ name: string }} */ t) => t.name);
    assert.ok(names.includes('mcplock_lock'));
    assert.ok(names.includes('mcplock_verify'));
    const lockfile = join(dir, 'mcplock.lock.json');
    const store = join(dir, 's.sqlite');
    const locked = await client.request('tools/call', {
      name: 'mcplock_lock',
      arguments: { input: join(examplesDir, 'clean-tools.json'), lockfile, store },
    });
    const lockedBody = JSON.parse(locked.result.content[0].text);
    assert.equal(lockedBody.ok, true);
    const verified = await client.request('tools/call', {
      name: 'mcplock_verify',
      arguments: { input: join(examplesDir, 'rugpull-tools.json'), lockfile, store },
    });
    const verifiedBody = JSON.parse(verified.result.content[0].text);
    assert.equal(verifiedBody.ok, false);
    assert.ok(verifiedBody.findings.some((/** @type {{ ruleId: string }} */ f) => f.ruleId === 'silent-rug-pull'));
  } finally {
    try {
      proc.stdin.end();
    } catch {
      // ignore
    }
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill();
    }
    await new Promise((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        resolve(undefined);
        return;
      }
      const timer = setTimeout(() => resolve(undefined), 2000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve(undefined);
      });
    });
    cleanupTemp(dir);
  }
});
