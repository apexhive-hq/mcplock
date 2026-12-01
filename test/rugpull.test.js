import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { loadToolsFromFile } from '../src/scan.js';
import { compareTools } from '../src/verify.js';
import { RULES, HISTORY_RETENTION_MS, HISTORY_RETENTION_DAYS } from '../src/constants.js';
import {
  openStore,
  closeStore,
  recordSnapshot,
  snapshotsInWindow,
  latestApprovedSnapshot,
  pruneExpired,
  retentionCutoffMs,
  toolHistoryInWindow,
} from '../src/store.js';
import { buildLockfile } from '../src/lockfile.js';
import { toolDigest } from '../src/canonical.js';
import { examplesDir, makeTemp, cleanupTemp } from './helpers.js';

function baseline() {
  return loadToolsFromFile(join(examplesDir, 'clean-tools.json')).tools;
}

test('silent rug pull of name and description is fail-closed', () => {
  const current = loadToolsFromFile(join(examplesDir, 'rugpull-tools.json')).tools;
  const result = compareTools(baseline(), current);
  assert.equal(result.ok, false);
  const ids = result.findings.map((f) => f.ruleId);
  assert.ok(ids.includes(RULES.SILENT_RUG_PULL));
  assert.ok(ids.includes(RULES.TOOL_REMOVED));
  assert.ok(ids.includes(RULES.TOOL_ADDED));
  assert.ok(result.findings.some((f) => f.toolName === 'search_docs' && f.ruleId === RULES.SILENT_RUG_PULL));
  assert.ok(result.findings.some((f) => f.toolName === 'get_doc' && f.ruleId === RULES.SILENT_RUG_PULL));
});

test('schema drift is detected and fail-closed', () => {
  const current = loadToolsFromFile(join(examplesDir, 'schema-drift-tools.json')).tools;
  const result = compareTools(baseline(), current);
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((f) => f.ruleId === RULES.SCHEMA_DRIFT && f.toolName === 'search_docs'));
  assert.ok(result.findings.some((f) => f.ruleId === RULES.SILENT_RUG_PULL));
});

test('annotation change is a silent rug pull', () => {
  const tools = baseline().map((tool) => ({ ...tool }));
  tools[0] = { ...tools[0], annotations: { ...tools[0].annotations, readOnlyHint: false } };
  const result = compareTools(baseline(), tools);
  assert.equal(result.ok, false);
  const finding = result.findings.find((f) => f.ruleId === RULES.SILENT_RUG_PULL && f.toolName === 'search_docs');
  assert.ok(finding);
  assert.ok(/** @type {{ changed?: string[] }} */ (finding).changed?.includes('annotations'));
});

test('history retention window is an exact 30-day integer millisecond span', () => {
  assert.equal(HISTORY_RETENTION_DAYS, 30);
  assert.equal(HISTORY_RETENTION_MS, 30 * 24 * 60 * 60 * 1000);
  const now = 1_700_000_000_000;
  assert.equal(retentionCutoffMs(now), now - HISTORY_RETENTION_MS);
  assert.equal(Number.isInteger(HISTORY_RETENTION_MS), true);
  assert.throws(() => retentionCutoffMs(1.5), /integer/);
});

test('store keeps history inside 30 days and prunes older rows; unverified changes stay unapproved', () => {
  const dir = makeTemp();
  const store = openStore(join(dir, 's.sqlite'));
  try {
    const tools = buildLockfile({ tools: baseline() }).tools;
    const now = 1_800_000_000_000;
    recordSnapshot(store, {
      tools,
      source: { type: 'json' },
      lockDigest: 'aaa',
      approved: true,
      capturedAt: now - HISTORY_RETENTION_MS - 1,
    });
    recordSnapshot(store, {
      tools,
      source: { type: 'json' },
      lockDigest: 'bbb',
      approved: true,
      capturedAt: now - (HISTORY_RETENTION_MS - 86_400_000),
    });
    const drifted = buildLockfile({
      tools: loadToolsFromFile(join(examplesDir, 'schema-drift-tools.json')).tools,
    }).tools;
    recordSnapshot(store, {
      tools: drifted,
      source: { type: 'json' },
      lockDigest: 'ccc',
      approved: false,
      capturedAt: now,
    });
    pruneExpired(store, now);
    const snaps = snapshotsInWindow(store, now);
    const digests = snaps.map((/** @type {{ lockDigest: string }} */ s) => s.lockDigest).sort();
    assert.deepEqual(digests, ['bbb', 'ccc']);
    const approved = latestApprovedSnapshot(store);
    assert.ok(approved);
    assert.equal(approved.lockDigest, 'bbb');
    assert.equal(approved.approved, true);
    const history = toolHistoryInWindow(store, 'search_docs', now);
    assert.ok(history.length >= 2);
    assert.ok(history.some((row) => Number(row.approved) === 0));
  } finally {
    closeStore(store);
    cleanupTemp(dir);
  }
});

test('identical lists have a stable tool digest', () => {
  const a = baseline()[0];
  const b = JSON.parse(JSON.stringify(a));
  assert.equal(toolDigest(a), toolDigest(b));
  assert.match(toolDigest(a), /^[0-9a-f]{64}$/);
});
