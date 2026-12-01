#!/usr/bin/env node
/**
 * Minimal stdio MCP server used by mcplock examples and tests.
 * Set MCPLOCK_DEMO_PROFILE to clean | poisoned | rugpull | drift | dangerous.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {Record<string, string>} */
const profiles = {
  clean: 'clean-tools.json',
  poisoned: 'poisoned-tools.json',
  rugpull: 'rugpull-tools.json',
  drift: 'schema-drift-tools.json',
  dangerous: 'dangerous-params-tools.json',
};

const profile = process.env.MCPLOCK_DEMO_PROFILE || 'clean';
const file = profiles[profile];
if (!file) {
  process.stderr.write(`Unknown MCPLOCK_DEMO_PROFILE: ${profile}\n`);
  process.exit(2);
}

const tools = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), file), 'utf8'),
).tools;

/** @param {object} obj */
function writeFrame(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

let buffer = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (true) {
    let headerEnd = -1;
    for (let i = 0; i < buffer.length - 3; i += 1) {
      if (buffer[i] === 13 && buffer[i + 1] === 10 && buffer[i + 2] === 13 && buffer[i + 3] === 10) {
        headerEnd = i;
        break;
      }
    }
    if (headerEnd < 0) return;
    const header = buffer.subarray(0, headerEnd).toString('utf8');
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    const length = match ? Number(match[1]) : 0;
    const bodyStart = headerEnd + 4;
    if (buffer.length < bodyStart + length) return;
    const body = buffer.subarray(bodyStart, bodyStart + length);
    buffer = buffer.subarray(bodyStart + length);
    handle(JSON.parse(body.toString('utf8')));
  }
});

/** @param {{ jsonrpc?: string, id?: string | number, method?: string }} message */
function handle(message) {
  if (!message || message.jsonrpc !== '2.0') return;
  if (message.method === 'initialize') {
    writeFrame({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'mcplock-demo-server', version: '1.0.0' },
      },
    });
    return;
  }
  if (message.method === 'notifications/initialized' || message.method === 'initialized') return;
  if (message.method === 'tools/list') {
    writeFrame({ jsonrpc: '2.0', id: message.id, result: { tools } });
    return;
  }
  if (message.id !== undefined) {
    writeFrame({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: `Method not found: ${message.method}` },
    });
  }
}

process.stdin.resume();
