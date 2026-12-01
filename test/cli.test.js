import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runCli, examplesDir, makeTemp, cleanupTemp } from './helpers.js';
import { isSarif21 } from '../src/sarif.js';
import { packageInfo } from '../src/helptext.js';
import {
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  parseArgs,
  parseTimeoutMs,
  resolveTimeoutMs,
} from '../src/args.js';

const FORBIDDEN = [
  'Free MIT',
  '100% free',
  '100% Free',
  'Open-Core',
  'Open Core',
  'x402',
  'Zero Personal Code Paywalls',
  'Founding Batch',
];

/**
 * @param {string} text
 * @param {string} label
 */
function assertNoForbidden(text, label) {
  for (const phrase of FORBIDDEN) {
    assert.equal(text.includes(phrase), false, `${label} contains forbidden phrase: ${phrase}`);
  }
}

test('--help is real, usable, and free of disallowed marketing language', async () => {
  const result = await runCli(['--help']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Usage:/);
  assert.match(result.stdout, /lock/);
  assert.match(result.stdout, /verify/);
  assert.match(result.stdout, /--ci/);
  assert.match(result.stdout, /--demo/);
  assert.match(result.stdout, /--format/);
  assert.match(result.stdout, /sarif/);
  assertNoForbidden(result.stdout, '--help');
});

test('--version prints the package version', async () => {
  const result = await runCli(['--version']);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trim(), packageInfo().version);
});

test('--timeout rejects 0 and over-max values, and accepts the documented range', async () => {
  assert.throws(() => parseTimeoutMs('0', '--timeout'), /must be an integer from 1 to 300000/);
  assert.throws(() => parseTimeoutMs('300001', '--timeout'), /must be an integer from 1 to 300000/);
  assert.throws(() => parseTimeoutMs('1.5', '--timeout'), /non-negative integer/);
  assert.throws(() => parseTimeoutMs('-1', '--timeout'), /non-negative integer/);
  assert.throws(() => parseTimeoutMs('abc', '--timeout'), /non-negative integer/);
  assert.throws(() => parseTimeoutMs('', '--timeout'), /non-negative integer/);
  assert.throws(() => parseTimeoutMs('15_000', '--timeout'), /non-negative integer/);
  assert.equal(parseTimeoutMs('1', '--timeout'), MIN_TIMEOUT_MS);
  assert.equal(parseTimeoutMs('300000', '--timeout'), MAX_TIMEOUT_MS);
  assert.equal(parseTimeoutMs('15000', '--timeout'), DEFAULT_TIMEOUT_MS);
  assert.equal(parseArgs(['node', 'mcplock']).timeoutMs, DEFAULT_TIMEOUT_MS);
  assert.equal(parseArgs(['node', 'mcplock', '--timeout', '1']).timeoutMs, 1);
  assert.equal(parseArgs(['node', 'mcplock', '--timeout', '300000']).timeoutMs, 300000);
  assert.equal(parseArgs(['node', 'mcplock', '--timeout', '15000']).timeoutMs, 15000);
  assert.throws(() => parseArgs(['node', 'mcplock', '--timeout', '0']), /must be an integer from 1 to 300000/);
  assert.throws(() => parseArgs(['node', 'mcplock', '--timeout', '300001']), /must be an integer from 1 to 300000/);
  assert.throws(() => parseArgs(['node', 'mcplock', '--timeout']), /requires a value/);
  assert.equal(resolveTimeoutMs(undefined), DEFAULT_TIMEOUT_MS);
  assert.equal(resolveTimeoutMs(15000), DEFAULT_TIMEOUT_MS);
  assert.equal(resolveTimeoutMs(1), 1);
  assert.equal(resolveTimeoutMs(300000), 300000);
  assert.throws(() => resolveTimeoutMs(0), /must be an integer from 1 to 300000/);
  assert.throws(() => resolveTimeoutMs(300001), /must be an integer from 1 to 300000/);
  assert.throws(() => resolveTimeoutMs(1.5), /must be an integer from 1 to 300000/);
  assert.throws(() => resolveTimeoutMs(-1), /must be an integer from 1 to 300000/);

  const zero = await runCli(['--timeout', '0']);
  assert.notEqual(zero.code, 0, zero.stdout + zero.stderr);
  assert.match(zero.stderr, /must be an integer from 1 to 300000/);
  const over = await runCli(['--timeout', '300001']);
  assert.notEqual(over.code, 0, over.stdout + over.stderr);
  assert.match(over.stderr, /must be an integer from 1 to 300000/);
  const ok = await runCli(['--timeout', '15000', '--version']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(ok.stdout.trim(), packageInfo().version);
});

test('lock, verify clean, verify findings, --ci, --format json/sarif, and fail-closed unlock', async () => {
  const dir = makeTemp();
  try {
    const lockfile = join(dir, 'mcplock.lock.json');
    const store = join(dir, 's.sqlite');
    const init = await runCli(['init', '--store', store], { cwd: dir });
    assert.equal(init.code, 0, init.stderr);

    const locked = await runCli(
      ['lock', '--input', join(examplesDir, 'clean-tools.json'), '--lockfile', lockfile, '--store', store],
      { cwd: dir },
    );
    assert.equal(locked.code, 0, locked.stderr);
    assert.equal(existsSync(lockfile), true);
    assert.match(locked.stdout, /Locked 2 tool/);

    const clean = await runCli(
      ['verify', '--input', join(examplesDir, 'clean-tools.json'), '--lockfile', lockfile, '--store', store],
      { cwd: dir },
    );
    assert.equal(clean.code, 0, clean.stderr + clean.stdout);
    assert.match(clean.stdout, /PASS/);

    const poisoned = await runCli(
      [
        'verify',
        '--input',
        join(examplesDir, 'poisoned-tools.json'),
        '--lockfile',
        lockfile,
        '--store',
        store,
        '--format',
        'human',
      ],
      { cwd: dir },
    );
    assert.equal(poisoned.code, 1, poisoned.stdout);
    assert.match(poisoned.stdout, /FAIL \(fail-closed\)/);
    assert.match(poisoned.stdout, /description-poisoning/);
    assert.match(poisoned.stdout, /silent-rug-pull/);

    const rug = await runCli(
      [
        'verify',
        '--input',
        join(examplesDir, 'rugpull-tools.json'),
        '--lockfile',
        lockfile,
        '--store',
        store,
        '--ci',
        '--format',
        'json',
      ],
      { cwd: dir },
    );
    assert.equal(rug.code, 1);
    const rugJson = JSON.parse(rug.stdout);
    assert.equal(rugJson.ok, false);
    assert.ok(rugJson.findings.some((/** @type {{ ruleId: string }} */ f) => f.ruleId === 'silent-rug-pull'));

    const sarifPath = join(dir, 'out.sarif');
    const drift = await runCli(
      [
        'verify',
        '--input',
        join(examplesDir, 'schema-drift-tools.json'),
        '--lockfile',
        lockfile,
        '--store',
        store,
        '--format',
        'sarif',
        '--out',
        sarifPath,
        '--ci',
      ],
      { cwd: dir },
    );
    assert.equal(drift.code, 1);
    const sarif = JSON.parse(readFileSync(sarifPath, 'utf8'));
    assert.equal(isSarif21(sarif), true);
    assert.ok(sarif.runs[0].results.some((/** @type {{ ruleId: string }} */ r) => r.ruleId === 'schema-drift'));

    const dangerous = await runCli(
      [
        'verify',
        '--input',
        join(examplesDir, 'dangerous-params-tools.json'),
        '--lockfile',
        lockfile,
        '--store',
        store,
        '--format',
        'json',
      ],
      { cwd: dir },
    );
    assert.equal(dangerous.code, 1);
    const dangerousJson = JSON.parse(dangerous.stdout);
    assert.ok(dangerousJson.findings.some((/** @type {{ ruleId: string }} */ f) => f.ruleId === 'dangerous-parameter-added'));

    const denied = await runCli(
      [
        'unlock',
        '--input',
        join(examplesDir, 'schema-drift-tools.json'),
        '--lockfile',
        lockfile,
        '--store',
        store,
      ],
      { cwd: dir },
    );
    assert.notEqual(denied.code, 0);
    assert.match(denied.stderr, /--approve/);

    const approved = await runCli(
      [
        'unlock',
        '--input',
        join(examplesDir, 'schema-drift-tools.json'),
        '--lockfile',
        lockfile,
        '--store',
        store,
        '--approve',
      ],
      { cwd: dir },
    );
    assert.equal(approved.code, 0, approved.stderr);
    const after = await runCli(
      [
        'verify',
        '--input',
        join(examplesDir, 'schema-drift-tools.json'),
        '--lockfile',
        lockfile,
        '--store',
        store,
      ],
      { cwd: dir },
    );
    assert.equal(after.code, 0, after.stdout + after.stderr);
    assert.match(after.stdout, /PASS/);

    const status = await runCli(['status', '--lockfile', lockfile, '--store', store], { cwd: dir });
    assert.equal(status.code, 0, status.stderr);
    const statusJson = JSON.parse(status.stdout);
    assert.equal(statusJson.lockfilePresent, true);
    assert.equal(statusJson.historyRetentionDays, 30);
    assert.equal(statusJson.toolCount, 2);

    const audit = await runCli(['audit', '--store', store], { cwd: dir });
    assert.equal(audit.code, 0, audit.stderr);
    const rows = JSON.parse(audit.stdout);
    assert.ok(Array.isArray(rows));
    assert.ok(rows.some((r) => r.action === 'lock'));
    assert.ok(rows.some((r) => r.action === 'verify' && r.result === 'fail'));
    assert.ok(rows.some((r) => r.action === 'unlock'));
  } finally {
    cleanupTemp(dir);
  }
});

test('--demo walks through bundled examples and exits 0 when detections match', async () => {
  const result = await runCli(['--demo']);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /description-poisoning: detected as expected/);
  assert.match(result.stdout, /silent-rug-pull: detected as expected/);
  assert.match(result.stdout, /schema-drift: detected as expected/);
  assert.match(result.stdout, /dangerous-parameters: detected as expected/);
  assert.match(result.stdout, /sample SARIF 2\.1\.0/);
  assertNoForbidden(result.stdout, '--demo');
});

test('lock and verify a local stdio MCP server', async () => {
  const dir = makeTemp();
  try {
    const lockfile = join(dir, 'l.json');
    const store = join(dir, 's.sqlite');
    const server = join(examplesDir, 'demo-server.js');
    const stdioCmd = `"${process.execPath}" "${server}"`;
    const lock = await runCli(
      ['lock', '--stdio', stdioCmd, '--lockfile', lockfile, '--store', store],
      { cwd: dir, env: { MCPLOCK_DEMO_PROFILE: 'clean' } },
    );
    assert.equal(lock.code, 0, lock.stderr + lock.stdout);
    const ok = await runCli(
      ['verify', '--stdio', stdioCmd, '--lockfile', lockfile, '--store', store],
      { cwd: dir, env: { MCPLOCK_DEMO_PROFILE: 'clean' } },
    );
    assert.equal(ok.code, 0, ok.stderr + ok.stdout);
    const bad = await runCli(
      ['verify', '--stdio', stdioCmd, '--lockfile', lockfile, '--store', store, '--ci'],
      { cwd: dir, env: { MCPLOCK_DEMO_PROFILE: 'poisoned' } },
    );
    assert.equal(bad.code, 1, bad.stdout + bad.stderr);
    assert.match(bad.stdout, /description-poisoning/);
  } finally {
    cleanupTemp(dir);
  }
});
