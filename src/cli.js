import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from './args.js';
import { helpText, packageInfo, versionText } from './helptext.js';
import { enableUtf8, writeStderr, writeStdout } from './utf8.js';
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
import { HISTORY_RETENTION_DAYS } from './constants.js';
import { runDemo } from './demo.js';
import { toolDigest } from './canonical.js';

/**
 * @param {string[]} [argv]
 * @returns {Promise<number>}
 */
export async function runCli(argv = process.argv) {
  enableUtf8();
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    writeStderr(`mcplock: ${err.message}`);
    writeStderr("Run 'mcplock --help' for usage.");
    return 2;
  }

  if (opts.help) {
    writeStdout(helpText());
    return 0;
  }
  if (opts.version) {
    writeStdout(versionText());
    return 0;
  }
  if (!opts.command) {
    writeStderr("mcplock: missing command. Run 'mcplock --help' for usage.");
    return 2;
  }

  try {
    switch (opts.command) {
      case 'init':
        return commandInit(opts);
      case 'lock':
        return await commandLock(opts, { approved: true, action: 'lock' });
      case 'unlock':
        return await commandUnlock(opts);
      case 'verify':
        return await commandVerify(opts);
      case 'status':
        return commandStatus(opts);
      case 'audit':
        return commandAudit(opts);
      case 'demo':
        return await runDemo(opts);
      case 'mcp': {
        const { runMcpServer } = await import('./mcp.js');
        await runMcpServer();
        return 0;
      }
      default:
        writeStderr(`mcplock: unknown command ${opts.command}`);
        return 2;
    }
  } catch (err) {
    writeStderr(`mcplock: ${err.message}`);
    return opts.ci ? 1 : 2;
  }
}

/**
 * @param {import('./typedefs.js').CliOptions} opts
 * @returns {Promise<import('./typedefs.js').LoadedTools & { label: string }>}
 */
async function loadCurrent(opts) {
  if (opts.input && opts.stdio) {
    throw new Error('Use only one of --input or --stdio');
  }
  if (opts.input) {
    const loaded = loadToolsFromFile(opts.input);
    return { ...loaded, label: opts.input };
  }
  if (opts.stdio) {
    const loaded = await loadToolsFromStdio(opts.stdio, {
      cwd: opts.cwd ?? undefined,
      timeoutMs: opts.timeoutMs,
      version: packageInfo().version,
    });
    return { ...loaded, label: `stdio:${opts.stdio}` };
  }
  throw new Error('Provide --input <path> or --stdio <command>');
}

/**
 * @param {import('./typedefs.js').NormalizedTool[]} tools
 * @returns {Array<import('./typedefs.js').NormalizedTool & { digest: string }>}
 */
function withDigests(tools) {
  return tools.map((tool) => ({ ...tool, digest: toolDigest(tool) }));
}

/** @param {import('./typedefs.js').CliOptions} opts @returns {number} */
function commandInit(opts) {
  const store = openStore(opts.store);
  appendAudit(store, { action: 'init', result: 'ok', detail: { store: store.path } });
  closeStore(store);
  writeStdout(`Initialized store at ${store.path}`);
  return 0;
}

/**
 * @param {import('./typedefs.js').CliOptions} opts
 * @param {{ approved: boolean, action: string }} flags
 * @returns {Promise<number>}
 */
async function commandLock(opts, { approved, action }) {
  const current = await loadCurrent(opts);
  const tools = withDigests(current.tools);
  const lock = buildLockfile({ tools, source: current.source });
  const path = writeLockfile(opts.lockfile, lock);
  const store = openStore(opts.store);
  try {
    recordSnapshot(store, {
      tools: lock.tools,
      source: current.source,
      lockDigest: lock.lockDigest,
      approved,
      lockfilePath: path,
    });
    appendAudit(store, {
      action,
      result: 'ok',
      detail: {
        lockfile: path,
        lockDigest: lock.lockDigest,
        toolCount: lock.tools.length,
        approved,
      },
    });
  } finally {
    closeStore(store);
  }
  writeStdout(
    approved
      ? `Locked ${lock.tools.length} tool(s). lockDigest=${lock.lockDigest}\nWrote ${path}`
      : `Recorded ${lock.tools.length} tool(s) without approval. lockDigest=${lock.lockDigest}`,
  );
  return 0;
}

/** @param {import('./typedefs.js').CliOptions} opts @returns {Promise<number>} */
async function commandUnlock(opts) {
  if (!opts.approve) {
    throw new Error('unlock is fail-closed: pass --approve after you have reviewed the new tool list');
  }
  return commandLock(opts, { approved: true, action: 'unlock' });
}

/**
 * @param {import('./typedefs.js').CompareResult} report
 * @param {string} format
 * @returns {string}
 */
function formatReport(report, format) {
  if (format === 'json') return `${JSON.stringify(jsonReport(report), null, 2)}\n`;
  if (format === 'sarif') return `${JSON.stringify(toSarif(report), null, 2)}\n`;
  return `${formatHuman(report)}\n`;
}

/** @param {import('./typedefs.js').CompareResult} report */
function jsonReport(report) {
  const counts = summarize(report);
  return {
    ok: report.ok,
    lockedDigest: report.lockedDigest,
    currentDigest: report.currentDigest,
    lockfile: report.lockfile,
    source: report.sourceLabel,
    counts,
    findings: report.findings,
  };
}

/** @param {import('./typedefs.js').CliOptions} opts @returns {Promise<number>} */
async function commandVerify(opts) {
  const current = await loadCurrent(opts);
  if (!existsSync(resolve(opts.lockfile))) {
    throw new Error(`Lockfile not found: ${opts.lockfile}. Run 'mcplock lock' first.`);
  }
  const lock = readLockfile(opts.lockfile);
  const compared = compareTools(lock.tools, current.tools);
  const report = {
    ...compared,
    lockfile: resolve(opts.lockfile),
    sourceLabel: current.label,
  };
  const body = formatReport(report, opts.format);
  if (opts.out) {
    const outPath = resolve(opts.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, body, 'utf8');
  } else {
    writeStdout(body);
  }
  const store = openStore(opts.store);
  try {
    recordSnapshot(store, {
      tools: withDigests(current.tools),
      source: current.source,
      lockDigest: report.currentDigest,
      approved: false,
      lockfilePath: resolve(opts.lockfile),
    });
    appendAudit(store, {
      action: 'verify',
      result: report.ok ? 'pass' : 'fail',
      detail: {
        lockDigest: report.lockedDigest,
        currentDigest: report.currentDigest,
        counts: summarize(report),
        findingCount: report.findings.length,
      },
    });
  } finally {
    closeStore(store);
  }
  if (opts.ci && !report.ok) return 1;
  if (!report.ok && !opts.ci) return 1;
  return 0;
}

/** @param {import('./typedefs.js').CliOptions} opts @returns {number} */
function commandStatus(opts) {
  const lockPath = resolve(opts.lockfile);
  const hasLock = existsSync(lockPath);
  const store = openStore(opts.store);
  try {
    const approved = latestApprovedSnapshot(store);
    const history = snapshotsInWindow(store);
    /** @type {{ lockfile: string, lockfilePresent: boolean, lockDigest: string | null, toolCount: number, store: string, historyRetentionDays: number, approvedSnapshot: { id: number, capturedAt: number, lockDigest: string } | null, snapshotsInWindow: number, warning?: string }} */
    const payload = {
      lockfile: lockPath,
      lockfilePresent: hasLock,
      lockDigest: hasLock ? readLockfile(lockPath).lockDigest : null,
      toolCount: hasLock ? readLockfile(lockPath).tools.length : 0,
      store: store.path,
      historyRetentionDays: HISTORY_RETENTION_DAYS,
      approvedSnapshot: approved
        ? { id: approved.id, capturedAt: approved.capturedAt, lockDigest: approved.lockDigest }
        : null,
      snapshotsInWindow: history.length,
    };
    if (hasLock && approved && approved.lockDigest !== payload.lockDigest) {
      payload.warning = 'Lockfile digest does not match the latest approved store snapshot';
    }
    writeStdout(JSON.stringify(payload, null, 2));
  } finally {
    closeStore(store);
  }
  return 0;
}

/** @param {import('./typedefs.js').CliOptions} opts @returns {number} */
function commandAudit(opts) {
  const store = openStore(opts.store);
  try {
    const rows = listAudit(store);
    writeStdout(JSON.stringify(rows, null, 2));
  } finally {
    closeStore(store);
  }
  return 0;
}

export { formatReport, jsonReport, loadCurrent };
