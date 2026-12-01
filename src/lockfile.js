import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  ALGORITHM,
  LOCKFILE_VERSION,
} from './constants.js';
import {
  canonicalStringify,
  lockDigestFromTools,
  normalizeTool,
  toolDigest,
} from './canonical.js';

/**
 * @param {{ tools: Array<import('./typedefs.js').Tool | object>, source?: import('./typedefs.js').ToolSource, generatedAt?: string }} input
 * @returns {import('./typedefs.js').LockfileDocument}
 */
export function buildLockfile({ tools, source = {}, generatedAt = new Date().toISOString() }) {
  const normalized = tools.map((/** @type {import('./typedefs.js').Tool | object} */ tool) => {
    const n = normalizeTool(tool);
    return {
      name: n.name,
      description: n.description,
      inputSchema: n.inputSchema,
      annotations: n.annotations,
      digest: toolDigest(n),
    };
  });
  const lock = {
    version: LOCKFILE_VERSION,
    algorithm: ALGORITHM,
    canonical: 'sorted-keys',
    generatedAt,
    source: source ?? { type: 'json' },
    tools: normalized,
    lockDigest: lockDigestFromTools(normalized),
  };
  return lock;
}

/**
 * @param {import('./typedefs.js').LockfileDocument | object} lock
 * @returns {string}
 */
export function serializeLockfile(lock) {
  return `${canonicalPretty(lock)}\n`;
}

/**
 * @param {unknown} value
 * @param {number} [indent]
 * @returns {string}
 */
function canonicalPretty(value, indent = 0) {
  // Pretty-printed JSON with sorted keys for stable files, 2-space indent.
  const pad = '  '.repeat(indent);
  const inner = '  '.repeat(indent + 1);
  if (value === null) return 'null';
  const typ = typeof value;
  if (typ === 'number' || typ === 'boolean' || typ === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const parts = value.map((item) => `${inner}${canonicalPretty(item, indent + 1)}`);
    return `[\n${parts.join(',\n')}\n${pad}]`;
  }
  const record = /** @type {Record<string, unknown>} */ (value);
  const keys = Object.keys(record).sort();
  if (keys.length === 0) return '{}';
  const parts = [];
  for (const key of keys) {
    if (record[key] === undefined) continue;
    parts.push(`${inner}${JSON.stringify(key)}: ${canonicalPretty(record[key], indent + 1)}`);
  }
  return `{\n${parts.join(',\n')}\n${pad}}`;
}

/**
 * @param {string} text
 * @param {string} [filePath]
 * @returns {import('./typedefs.js').LockfileDocument}
 */
export function parseLockfile(text, filePath = 'mcplock.lock.json') {
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`Invalid lockfile JSON at ${filePath}: ${err.message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`Invalid lockfile: expected an object in ${filePath}`);
  }
  if (data.version !== LOCKFILE_VERSION) {
    throw new Error(`Unsupported lockfile version: ${String(data.version)}`);
  }
  if (!Array.isArray(data.tools)) {
    throw new Error(`Invalid lockfile: missing tools array in ${filePath}`);
  }
  const expected = lockDigestFromTools(data.tools);
  if (typeof data.lockDigest !== 'string' || data.lockDigest !== expected) {
    throw new Error(
      `Lockfile digest mismatch in ${filePath}: expected ${expected}, found ${String(data.lockDigest)}`,
    );
  }
  for (const tool of data.tools) {
    const expectedTool = toolDigest(tool);
    if (tool.digest !== expectedTool) {
      throw new Error(
        `Lockfile tool digest mismatch for ${tool.name}: expected ${expectedTool}, found ${String(tool.digest)}`,
      );
    }
  }
  return data;
}

/**
 * @param {string} filePath
 * @returns {import('./typedefs.js').LockfileDocument}
 */
export function readLockfile(filePath) {
  const resolved = resolve(filePath);
  const text = readFileSync(resolved, 'utf8');
  return parseLockfile(text, resolved);
}

/**
 * @param {string} filePath
 * @param {import('./typedefs.js').LockfileDocument} lock
 * @returns {string}
 */
export function writeLockfile(filePath, lock) {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  writeFileSync(resolved, serializeLockfile(lock), 'utf8');
  return resolved;
}

export { canonicalStringify };
