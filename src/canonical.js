import { createHash } from 'node:crypto';

/**
 * Deterministic JSON encoding: sorted object keys, stable arrays,
 * no insignificant whitespace. Used for SHA-256 tool and lock digests.
 */
/**
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalStringify(value) {
  if (value === null) return 'null';
  const typ = typeof value;
  if (typ === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('canonicalStringify: non-finite numbers are not allowed');
    }
    return JSON.stringify(value);
  }
  if (typ === 'boolean' || typ === 'string') return JSON.stringify(value);
  if (typ !== 'object') {
    throw new Error(`canonicalStringify: unsupported type ${typ}`);
  }
  if (Array.isArray(value)) {
    const parts = [];
    for (const item of value) parts.push(canonicalStringify(item));
    return `[${parts.join(',')}]`;
  }
  const record = /** @type {Record<string, unknown>} */ (value);
  const keys = Object.keys(record).sort();
  const parts = [];
  for (const key of keys) {
    const item = record[key];
    if (item === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonicalStringify(item)}`);
  }
  return `{${parts.join(',')}}`;
}

/**
 * @param {string} text
 * @returns {string}
 */
export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function digestCanonical(value) {
  return sha256Hex(canonicalStringify(value));
}

/**
 * @param {unknown} tool
 * @returns {import('./typedefs.js').NormalizedTool}
 */
export function normalizeTool(tool) {
  if (!tool || typeof tool !== 'object' || Array.isArray(tool)) {
    throw new Error('Each tool must be an object');
  }
  const record = /** @type {Record<string, unknown>} */ (tool);
  const name = record.name;
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('Each tool must have a non-empty string name');
  }
  return {
    name,
    description: typeof record.description === 'string' ? record.description : '',
    inputSchema:
      record.inputSchema && typeof record.inputSchema === 'object'
        ? record.inputSchema
        : {},
    annotations:
      record.annotations && typeof record.annotations === 'object' && !Array.isArray(record.annotations)
        ? record.annotations
        : {},
  };
}

/**
 * @param {unknown} tool
 * @returns {string}
 */
export function toolDigest(tool) {
  const normalized = normalizeTool(tool);
  return digestCanonical({
    name: normalized.name,
    description: normalized.description,
    inputSchema: normalized.inputSchema,
    annotations: normalized.annotations,
  });
}

/**
 * @param {unknown[]} tools
 * @returns {string}
 */
export function lockDigestFromTools(tools) {
  const digests = tools.map((/** @type {unknown} */ tool) => ({
    name: normalizeTool(tool).name,
    digest: toolDigest(tool),
  }));
  digests.sort((/** @type {{ name: string }} */ a, /** @type {{ name: string }} */ b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return digestCanonical(digests);
}
