import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { packageRoot } from './helpers.js';

test('package scripts expose distinct typecheck, build:prod, and test:e2e entries', () => {
  const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.typecheck, /\btsc --noEmit\b/);
  assert.match(pkg.scripts['build:prod'], /scripts\/build-prod\.mjs/);
  assert.match(pkg.scripts['test:e2e'], /scripts\/e2e\.mjs/);
  assert.notEqual(pkg.scripts.typecheck, pkg.scripts['build:prod']);
  assert.equal(pkg.scripts.typecheck.includes('syntax-check.mjs'), false);
  assert.equal(pkg.scripts['build:prod'].includes('syntax-check.mjs'), false);
  assert.ok(pkg.devDependencies && pkg.devDependencies.typescript);
  assert.ok(pkg.devDependencies['@types/node']);
  assert.equal(existsSync(join(packageRoot, 'tsconfig.json')), true);
  assert.equal(existsSync(join(packageRoot, 'scripts', 'build-prod.mjs')), true);
  assert.equal(existsSync(join(packageRoot, 'scripts', 'e2e.mjs')), true);
});

test('build:prod writes distinct artifacts under dist/', () => {
  const build = readFileSync(join(packageRoot, 'scripts', 'build-prod.mjs'), 'utf8');
  const typo = existsSync(join(packageRoot, 'scripts', 'syntax-check.mjs'))
    ? readFileSync(join(packageRoot, 'scripts', 'syntax-check.mjs'), 'utf8')
    : '';
  assert.notEqual(build, typo);
  assert.match(build, /package\.json/);
  assert.match(build, /\$\{pkg\.name\}-\$\{pkg\.version\}\.tgz/);
  assert.match(build, /BUILDINFO\.json/);
});

test('SECURITY.md, CHANGELOG.md, and CI workflow are present and aligned to the local toolchain', () => {
  assert.equal(existsSync(join(packageRoot, 'SECURITY.md')), true);
  assert.equal(existsSync(join(packageRoot, 'CHANGELOG.md')), true);
  const ciPath = join(packageRoot, '.github', 'workflows', 'ci.yml');
  assert.equal(existsSync(ciPath), true);
  const ci = readFileSync(ciPath, 'utf8');
  assert.match(ci, /node-version:\s*24\.20\.0/);
  assert.match(ci, /pnpm/);
  assert.match(ci, /12\.5\.1/);
  assert.match(ci, /pnpm install --frozen-lockfile --ignore-scripts/);
  assert.match(ci, /typecheck/);
  assert.match(ci, /build:prod/);
  assert.match(ci, /test:e2e/);
  assert.match(ci, /windows-latest/);
  assert.match(ci, /pnpm pack --dry-run/);
  assert.equal(/\bpublish\b/.test(ci), false);
  assert.equal(ci.includes('npm publish'), false);
  assert.equal(ci.includes('wrangler deploy'), false);
});
