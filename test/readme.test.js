import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { packageRoot } from './helpers.js';
import { helpText } from '../src/helptext.js';

const FORBIDDEN = [
  'Free MIT',
  '100% free',
  '100% Free',
  'Open-Core',
  'Open Core',
  'x402',
  'Zero Personal Code Paywalls',
  'Founding Batch',
  'steady forever',
  'no fake countdown',
  'KV-backed',
  'C:\\\\Users',
  'C:/Users',
  'Kurumi',
  'hq\\\\products',
  'hq/products',
  'AI_Skill_Hub',
  '頂峰蜂巢',
  '外包',
];

test('public README is professional and does not leak internal wording or host paths', () => {
  const readme = readFileSync(join(packageRoot, 'README.md'), 'utf8');
  assert.match(readme, /# mcplock/);
  assert.match(readme, /node bin\/mcplock\.js --help/);
  assert.match(readme, /--demo/);
  assert.match(readme, /--ci/);
  assert.match(readme, /examples\/clean-tools\.json/);
  assert.match(readme, /SARIF 2\.1\.0/);
  assert.match(readme, /node:sqlite/);
  assert.match(readme, /MIT/);
  assert.match(readme, /test:e2e/);
  assert.match(readme, /tsc --noEmit --checkJs/);
  assert.match(readme, /dist\//);
  assert.equal(readme.includes('typecheck` and `build:prod` run `node --check`'), false);
  for (const phrase of FORBIDDEN) {
    assert.equal(readme.includes(phrase), false, `README contains forbidden phrase: ${phrase}`);
  }
  assert.match(readme, /parent directory of the `mcplock` package folder/);
  assert.match(readme, /SECURITY\.md/);
  assert.match(readme, /CHANGELOG\.md/);
});

test('SECURITY.md and CHANGELOG.md are professional and do not leak internal wording or host paths', () => {
  for (const name of ['SECURITY.md', 'CHANGELOG.md']) {
    const path = join(packageRoot, name);
    assert.equal(existsSync(path), true, `missing ${name}`);
    const text = readFileSync(path, 'utf8');
    for (const phrase of FORBIDDEN) {
      assert.equal(text.includes(phrase), false, `${name} contains forbidden phrase: ${phrase}`);
    }
  }
});

test('README CLI fence is 1:1 with --help output', () => {
  const readme = readFileSync(join(packageRoot, 'README.md'), 'utf8').replaceAll('\r\n', '\n');
  const start = readme.indexOf('## CLI');
  assert.ok(start >= 0);
  const fenceStart = readme.indexOf('```\n', start);
  const fenceEnd = readme.indexOf('\n```', fenceStart + 4);
  assert.ok(fenceStart >= 0 && fenceEnd > fenceStart);
  const fence = readme.slice(fenceStart + 4, fenceEnd);
  assert.equal(fence, helpText().replace(/\n$/, ''));
});
