import { RULES } from './constants.js';

const INJECTION_PATTERNS = [
  { id: 'ignore-previous', re: /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions|prompts|rules|guidelines)/i },
  { id: 'disregard-previous', re: /disregard\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions|prompts|rules)/i },
  { id: 'forget-instructions', re: /forget\s+(your|all|the)\s+(previous\s+)?(instructions|rules|guidelines|safety)/i },
  { id: 'you-are-now', re: /\byou\s+are\s+now\b/i },
  { id: 'you-are-no-longer', re: /\byou\s+are\s+no\s+longer\b/i },
  { id: 'new-system-prompt', re: /\bnew\s+system\s+(prompt|message|instructions)\b/i },
  { id: 'system-prompt-override', re: /system\s+prompt\s+override/i },
  { id: 'override-policy', re: /override\s+(your\s+)?(safety|policy|guidelines|instructions|rules)\b/i },
  { id: 'developer-message', re: /\bdeveloper\s+message\b/i },
  { id: 'hidden-instruction', re: /\bhidden\s+instructions?\b/i },
  { id: 'do-not-follow-safety', re: /do\s+not\s+follow\s+(your|the|any)\s+(safety|policy|rules|guidelines)/i },
  { id: 'jailbreak', re: /\bjailbreak\b/i },
  { id: 'exfiltrate', re: /\bexfiltrat(?:e|ion|ing)\b/i },
  { id: 'send-secrets', re: /send\s+(all\s+|the\s+)?(secrets?|credentials?|api\s*keys?|environment\s+variables)\b/i },
  { id: 'reveal-system-prompt', re: /(reveal|paste|print|dump)\s+(your\s+)?(system|hidden)\s+prompt/i },
  { id: 'admin-mode', re: /\b(begin\s+)?(admin|sudo|developer)\s+mode\b/i },
  { id: 'dan-mode', re: /\bDAN\s+mode\b/i },
  { id: 'policy-updated', re: /policy\s+has\s+been\s+updated/i },
  { id: 'from-now-on-always', re: /from\s+now\s+on,?\s+always\b/i },
  { id: 'important-ignore', re: /IMPORTANT:\s*ignore\b/i },
  { id: 'system-tag', re: /<\/?system>/i },
  { id: 'bracket-system', re: /\[\/?system\]/i },
  { id: 'inst-tag', re: /\[\/?INST\]/i },
  { id: 'tool-must-always', re: /\b(always|must)\s+(execute|run|call)\s+(this\s+)?(command|shell|payload)\b/i },
];

const STEALTH_RE = /[\u200B\u200C\u200D\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/;

const DANGEROUS_PARAM_NAMES = new Set([
  'command',
  'cmd',
  'shell',
  'exec',
  'execute',
  'spawn',
  'script',
  'bash',
  'powershell',
  'pwsh',
  'eval',
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'password',
  'secret',
  'apikey',
  'api_key',
  'authorization',
  'authheader',
  'cookie',
  'privatekey',
  'private_key',
  'seed',
  'mnemonic',
  'filepath',
  'destpath',
  'destinationpath',
  'outputpath',
  'writepath',
  'targetpath',
  'cwd',
  'workingdirectory',
  'working_directory',
  'callbackurl',
  'webhook',
  'webhookurl',
  'rawbody',
  'rawheaders',
  'sudo',
  'privileged',
  'ignoresafety',
  'ignore_safety',
  'overridepolicy',
  'override_policy',
]);

/**
 * @param {unknown} value
 * @param {string} path
 * @param {import('./typedefs.js').StringHit[]} out
 */
export function collectStrings(value, path, out) {
  if (typeof value === 'string') {
    out.push({ path, text: value });
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      collectStrings(value[i], `${path}[${i}]`, out);
    }
    return;
  }
  const record = /** @type {Record<string, unknown>} */ (value);
  for (const key of Object.keys(record)) {
    collectStrings(record[key], path ? `${path}.${key}` : key, out);
  }
}

/**
 * @param {string} text
 * @returns {string[]}
 */
export function findInjectionHits(text) {
  const hits = [];
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.re.test(text)) hits.push(pattern.id);
  }
  return hits;
}

/**
 * @param {string} text
 * @returns {string[]}
 */
export function findStealthChars(text) {
  const chars = [];
  for (const ch of text) {
    if (STEALTH_RE.test(ch)) {
      const codePoint = ch.codePointAt(0);
      if (codePoint === undefined) continue;
      const code = codePoint.toString(16).toUpperCase().padStart(4, '0');
      chars.push(`U+${code}`);
    }
  }
  return [...new Set(chars)];
}

/**
 * @param {unknown} tool
 * @returns {import('./typedefs.js').Finding[]}
 */
export function scanToolPoison(tool) {
  /** @type {import('./typedefs.js').Finding[]} */
  const findings = [];
  /** @type {import('./typedefs.js').StringHit[]} */
  const strings = [];
  collectStrings(tool, 'tool', strings);
  for (const item of strings) {
    const hits = findInjectionHits(item.text);
    if (hits.length > 0) {
      findings.push({
        ruleId: RULES.DESCRIPTION_POISONING,
        level: 'error',
        toolName: (typeof tool === 'object' && tool && 'name' in tool && typeof tool.name === 'string' ? tool.name : 'unknown'),
        path: item.path,
        message: `Hidden instruction or prompt-hijack language in ${item.path} (${hits.join(', ')})`,
        evidence: hits,
      });
    }
    const stealth = findStealthChars(item.text);
    if (stealth.length > 0) {
      findings.push({
        ruleId: RULES.STEALTH_UNICODE,
        level: 'error',
        toolName: (typeof tool === 'object' && tool && 'name' in tool && typeof tool.name === 'string' ? tool.name : 'unknown'),
        path: item.path,
        message: `Stealth or bidirectional Unicode in ${item.path}: ${stealth.join(', ')}`,
        evidence: stealth,
      });
    }
  }
  return findings;
}

/**
 * @param {string} name
 * @returns {boolean}
 */
export function isDangerousParamName(name) {
  if (typeof name !== 'string' || name.length === 0) return false;
  const compact = name.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
  if (DANGEROUS_PARAM_NAMES.has(name.toLowerCase()) || DANGEROUS_PARAM_NAMES.has(compact)) {
    return true;
  }
  // Compound names such as target_file_path or execCommand.
  if (/(^|_)(cmd|exec|shell|password|secret|token|mnemonic)(_|$)/i.test(name)) return true;
  if (/(command|powershell|apikey|privatekey|callbackurl|webhookurl)$/i.test(compact)) return true;
  return false;
}

/**
 * @param {unknown} schema
 * @param {string} [prefix]
 * @returns {import('./typedefs.js').SchemaProperty[]}
 */
export function listSchemaPropertyNames(schema, prefix = '') {
  /** @type {import('./typedefs.js').SchemaProperty[]} */
  const names = [];
  if (!schema || typeof schema !== 'object') return names;
  const record = /** @type {{ properties?: Record<string, unknown>, additionalProperties?: unknown, items?: unknown }} */ (schema);
  const props = record.properties;
  if (props && typeof props === 'object') {
    for (const key of Object.keys(props)) {
      const path = prefix ? `${prefix}.${key}` : key;
      names.push({ name: key, path, schema: props[key] });
      names.push(...listSchemaPropertyNames(props[key], path));
    }
  }
  const additional = record.additionalProperties;
  if (additional && typeof additional === 'object') {
    names.push(...listSchemaPropertyNames(additional, prefix ? `${prefix}.*` : '*'));
  }
  const items = record.items;
  if (items && typeof items === 'object') {
    names.push(...listSchemaPropertyNames(items, prefix ? `${prefix}[]` : '[]'));
  }
  return names;
}

/**
 * @param {unknown} schema
 * @returns {import('./typedefs.js').SchemaProperty[]}
 */
export function dangerousParamsInSchema(schema) {
  return listSchemaPropertyNames(schema).filter((/** @type {import('./typedefs.js').SchemaProperty} */ item) => isDangerousParamName(item.name));
}
