import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadToolsFromFile } from '../src/scan.js';
import {
  buildLockfile,
  parseLockfile,
  writeLockfile,
  readLockfile,
} from '../src/lockfile.js';
import { compareTools } from '../src/verify.js';
import { toSarif, isSarif21 } from '../src/sarif.js';
import { canonicalStringify, toolDigest, lockDigestFromTools } from '../src/canonical.js';
import { examplesDir, makeTemp, cleanupTemp } from './helpers.js';

test('canonical encoding is key-order invariant', () => {
  const a = canonicalStringify({ b: 1, a: { d: 2, c: [2, 1] } });
  const b = canonicalStringify({ a: { c: [2, 1], d: 2 }, b: 1 });
  assert.equal(a, b);
});

test('lockfile digests are reproducible and self-validating', () => {
  const tools = loadToolsFromFile(join(examplesDir, 'clean-tools.json')).tools;
  const first = buildLockfile({ tools, source: { type: 'json', path: 'examples/clean-tools.json' }, generatedAt: '2026-11-29T00:00:00.000Z' });
  const second = buildLockfile({ tools: tools.slice().reverse(), source: { type: 'json', path: 'examples/clean-tools.json' }, generatedAt: '2026-11-29T00:00:00.000Z' });
  assert.equal(first.lockDigest, second.lockDigest);
  assert.equal(first.lockDigest, lockDigestFromTools(first.tools));
  for (const tool of first.tools) {
    assert.equal(tool.digest, toolDigest(tool));
  }
  const dir = makeTemp();
  try {
    const path = join(dir, 'mcplock.lock.json');
    writeLockfile(path, first);
    const text = readFileSync(path, 'utf8');
    const parsed = parseLockfile(text, path);
    assert.equal(parsed.lockDigest, first.lockDigest);
    const reread = readLockfile(path);
    assert.equal(reread.lockDigest, first.lockDigest);
  } finally {
    cleanupTemp(dir);
  }
});

test('tampered lockfile digest is rejected', () => {
  const tools = loadToolsFromFile(join(examplesDir, 'clean-tools.json')).tools;
  const lock = buildLockfile({ tools, generatedAt: '2026-11-29T00:00:00.000Z' });
  lock.lockDigest = '0'.repeat(64);
  const text = `${JSON.stringify(lock)}\n`;
  assert.throws(() => parseLockfile(text, 'lock.json'), /digest mismatch/i);
});

test('SARIF 2.1.0 document is emitted for verify findings', () => {
  const locked = loadToolsFromFile(join(examplesDir, 'clean-tools.json')).tools;
  const current = loadToolsFromFile(join(examplesDir, 'poisoned-tools.json')).tools;
  const result = compareTools(locked, current);
  const sarif = toSarif(result);
  assert.equal(isSarif21(sarif), true);
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif['$schema'], 'https://json.schemastore.org/sarif-2.1.0.json');
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.name, 'mcplock');
  assert.ok(Array.isArray(sarif.runs[0].tool.driver.rules));
  assert.ok(sarif.runs[0].tool.driver.rules.some((/** @type {{ id: string }} */ r) => r.id === 'silent-rug-pull'));
  assert.ok(sarif.runs[0].results.length > 0);
  assert.ok(sarif.runs[0].results.every((/** @type {{ ruleId?: string, message?: { text?: string } }} */ r) => r.ruleId && r.message && r.message.text));
  assert.equal(sarif.runs[0].invocations[0].exitCode, 1);
});
