const COMMANDS = new Set(['init', 'lock', 'verify', 'status', 'audit', 'unlock', 'demo', 'mcp']);

/** Default stdio handshake timeout in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 15_000;
/** Minimum accepted stdio handshake timeout in milliseconds. */
export const MIN_TIMEOUT_MS = 1;
/**
 * Maximum accepted stdio handshake timeout in milliseconds (5 minutes).
 * This is a product ceiling inside the Node.js v24 setTimeout delay range
 * of 1..2147483647; see SECURITY.md for the documented basis.
 */
export const MAX_TIMEOUT_MS = 300_000;

/**
 * @param {string} raw
 * @param {string} flag
 * @returns {number}
 */
export function parseIntegerToken(raw, flag) {
  if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw)) {
    throw new Error(`${flag} requires a non-negative integer`);
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${flag} requires a non-negative integer`);
  }
  return value;
}

/**
 * Parse a CLI `--timeout` token and reject values outside the documented range.
 * Zero is rejected: it is not unbounded, and Node.js v24 would clamp it to 1 ms.
 *
 * @param {string} raw
 * @param {string} [flag]
 * @returns {number}
 */
export function parseTimeoutMs(raw, flag = '--timeout') {
  const value = parseIntegerToken(raw, flag);
  if (value < MIN_TIMEOUT_MS || value > MAX_TIMEOUT_MS) {
    throw new Error(`${flag} must be an integer from ${MIN_TIMEOUT_MS} to ${MAX_TIMEOUT_MS}`);
  }
  return value;
}

/**
 * Resolve a programmatic timeout, defaulting when omitted and failing closed
 * when the value is present but out of range. Does not clamp.
 *
 * @param {unknown} [value]
 * @returns {number}
 */
export function resolveTimeoutMs(value) {
  if (value === undefined || value === null) {
    return DEFAULT_TIMEOUT_MS;
  }
  if (typeof value === 'string') {
    return parseTimeoutMs(value, 'timeout');
  }
  if (!Number.isInteger(value) || Number(value) < MIN_TIMEOUT_MS || Number(value) > MAX_TIMEOUT_MS) {
    throw new Error(`timeout must be an integer from ${MIN_TIMEOUT_MS} to ${MAX_TIMEOUT_MS}`);
  }
  return Number(value);
}

/**
 * @param {string[]} argv
 * @returns {import('./typedefs.js').CliOptions}
 */
export function parseArgs(argv) {
  const args = argv.slice(2);
  /** @type {import('./typedefs.js').CliOptions} */
  const opts = {
    command: null,
    input: null,
    stdio: null,
    cwd: null,
    format: 'human',
    out: null,
    ci: false,
    lockfile: 'mcplock.lock.json',
    store: '.mcplock/store.sqlite',
    approve: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    help: false,
    version: false,
    demo: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--help' || token === '-h') {
      opts.help = true;
      continue;
    }
    if (token === '--version' || token === '-v') {
      opts.version = true;
      continue;
    }
    if (token === '--demo') {
      opts.demo = true;
      continue;
    }
    if (token === '--ci') {
      opts.ci = true;
      continue;
    }
    if (token === '--approve') {
      opts.approve = true;
      continue;
    }
    if (token === '--input' || token === '-i') {
      opts.input = needValue(args, i, token);
      i += 1;
      continue;
    }
    if (token === '--stdio') {
      opts.stdio = needValue(args, i, token);
      i += 1;
      continue;
    }
    if (token === '--cwd') {
      opts.cwd = needValue(args, i, token);
      i += 1;
      continue;
    }
    if (token === '--format' || token === '-f') {
      const value = needValue(args, i, token);
      if (value !== 'human' && value !== 'json' && value !== 'sarif') {
        throw new Error('--format must be human, json, or sarif');
      }
      opts.format = value;
      i += 1;
      continue;
    }
    if (token === '--out' || token === '-o') {
      opts.out = needValue(args, i, token);
      i += 1;
      continue;
    }
    if (token === '--lockfile') {
      opts.lockfile = needValue(args, i, token);
      i += 1;
      continue;
    }
    if (token === '--store') {
      opts.store = needValue(args, i, token);
      i += 1;
      continue;
    }
    if (token === '--timeout') {
      opts.timeoutMs = parseTimeoutMs(needValue(args, i, token), '--timeout');
      i += 1;
      continue;
    }
    if (token.startsWith('-')) {
      throw new Error(`Unknown option: ${token}`);
    }
    if (!opts.command && COMMANDS.has(token)) {
      opts.command = token;
      continue;
    }
    throw new Error(`Unexpected argument: ${token}`);
  }

  if (opts.demo && !opts.command) opts.command = 'demo';
  return opts;
}

/**
 * @param {string[]} args
 * @param {number} i
 * @param {string} token
 * @returns {string}
 */
function needValue(args, i, token) {
  const value = args[i + 1];
  if (value === undefined || value.startsWith('-')) {
    throw new Error(`${token} requires a value`);
  }
  return value;
}
