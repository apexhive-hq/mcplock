import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(root, 'bin', 'mcplock.js');
const work = mkdtempSync(join(tmpdir(), 'mcl-e2e-'));
const lockfile = join(work, 'mcplock.lock.json');
const store = join(work, 'store.sqlite');
const sarifOut = join(work, 'verify.sarif');
let failed = 0;

/**
 * @param {string[]} args
 * @param {number} expectedStatus
 */
function run(args, expectedStatus) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  const status = result.status;
  const ok = status === expectedStatus;
  const label = `node bin/mcplock.js ${args.join(' ')}`;
  if (!ok) {
    failed += 1;
    process.stderr.write(
      `FAIL ${label}\n  expected exit ${expectedStatus}, got ${status}\n  stdout: ${result.stdout}\n  stderr: ${result.stderr}\n`,
    );
  } else {
    process.stdout.write(`PASS exit ${status}: ${label}\n`);
  }
  return result;
}

try {
  run(['--help'], 0);
  run(['--version'], 0);
  run(['--timeout', '0'], 2);
  run(['--timeout', '300001'], 2);
  run(['lock', '--input', 'examples/clean-tools.json', '--lockfile', lockfile, '--store', store], 0);
  run(['verify', '--input', 'examples/clean-tools.json', '--ci', '--lockfile', lockfile, '--store', store], 0);
  run(['verify', '--input', 'examples/poisoned-tools.json', '--lockfile', lockfile, '--store', store], 1);
  run(['verify', '--input', 'examples/rugpull-tools.json', '--format', 'json', '--lockfile', lockfile, '--store', store], 1);
  run(
    [
      'verify',
      '--input',
      'examples/schema-drift-tools.json',
      '--format',
      'sarif',
      '--out',
      sarifOut,
      '--lockfile',
      lockfile,
      '--store',
      store,
    ],
    1,
  );
  run(['verify', '--input', 'examples/rugpull-tools.json', '--ci', '--format', 'json', '--lockfile', lockfile, '--store', store], 1);
  run(['verify', '--input', 'examples/dangerous-params-tools.json', '--ci', '--format', 'json', '--lockfile', lockfile, '--store', store], 1);
  run(['verify', '--input', 'examples/stealth-unicode-tools.json', '--ci', '--format', 'json', '--lockfile', lockfile, '--store', store], 1);
  run(['lock', '--stdio', 'node examples/demo-server.js', '--lockfile', lockfile, '--store', store], 0);
  run(['verify', '--stdio', 'node examples/demo-server.js', '--lockfile', lockfile, '--store', store], 0);
  run(['unlock', '--input', 'examples/schema-drift-tools.json', '--lockfile', lockfile, '--store', store], 2);
  run(['unlock', '--input', 'examples/schema-drift-tools.json', '--approve', '--lockfile', lockfile, '--store', store], 0);
  run(['status', '--lockfile', lockfile, '--store', store], 0);
  run(['audit', '--store', store], 0);
  run(['--demo'], 0);
  run(['demo'], 0);

  if (!existsSync(sarifOut)) {
    failed += 1;
    process.stderr.write('FAIL expected SARIF output was not written\n');
  }
  if (existsSync(join(root, '.tmp'))) {
    failed += 1;
    process.stderr.write('FAIL e2e/--demo left a .tmp directory in the project root\n');
  }

  if (failed > 0) {
    process.stderr.write(`test:e2e failed ${failed} check(s)\n`);
    process.exit(1);
  }
  process.stdout.write('test:e2e passed\n');
} finally {
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {
    // ignore
  }
}
