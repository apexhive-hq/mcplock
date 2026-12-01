import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { loadToolsFromFile } from './scan.js';
import { buildLockfile, writeLockfile } from './lockfile.js';
import { compareTools } from './verify.js';
import { formatHuman } from './diff.js';
import { toSarif } from './sarif.js';
import { openStore, closeStore, recordSnapshot, appendAudit } from './store.js';
import { RULES } from './constants.js';
import { writeStdout, writeStderr } from './utf8.js';

function packageRoot() {
  return join(dirname(fileURLToPath(import.meta.url)), '..');
}

function shortTempDir() {
  return mkdtempSync(join(tmpdir(), 'mcl-demo-'));
}

const SCENARIOS = [
  {
    name: 'clean',
    file: 'examples/clean-tools.json',
    expectFail: false,
    mustInclude: [],
  },
  {
    name: 'description-poisoning',
    file: 'examples/poisoned-tools.json',
    expectFail: true,
    mustInclude: [RULES.DESCRIPTION_POISONING, RULES.SILENT_RUG_PULL],
  },
  {
    name: 'silent-rug-pull',
    file: 'examples/rugpull-tools.json',
    expectFail: true,
    mustInclude: [RULES.SILENT_RUG_PULL],
  },
  {
    name: 'schema-drift',
    file: 'examples/schema-drift-tools.json',
    expectFail: true,
    mustInclude: [RULES.SCHEMA_DRIFT, RULES.SILENT_RUG_PULL],
  },
  {
    name: 'dangerous-parameters',
    file: 'examples/dangerous-params-tools.json',
    expectFail: true,
    mustInclude: [RULES.DANGEROUS_PARAMETER_ADDED, RULES.SCHEMA_DRIFT],
  },
];

/**
 * @param {Partial<import('./typedefs.js').CliOptions> | Record<string, unknown>} [_opts]
 * @returns {Promise<number>}
 */
export async function runDemo(_opts = {}) {
  const root = packageRoot();
  const work = shortTempDir();
  const lockfile = join(work, 'lock.json');
  const storePath = join(work, 's.sqlite');
  const lines = [];
  const failures = [];
  try {
    const baseline = loadToolsFromFile(join(root, 'examples/clean-tools.json'));
    const lock = buildLockfile({ tools: baseline.tools, source: baseline.source });
    writeLockfile(lockfile, lock);
    const store = openStore(storePath);
    recordSnapshot(store, {
      tools: lock.tools,
      source: baseline.source,
      lockDigest: lock.lockDigest,
      approved: true,
      lockfilePath: lockfile,
    });
    appendAudit(store, { action: 'demo-lock', result: 'ok', detail: { lockDigest: lock.lockDigest } });
    closeStore(store);

    lines.push('mcplock demo');
    lines.push(`Locked clean baseline (${lock.tools.length} tools). digest=${lock.lockDigest}`);
    lines.push('');

    for (const scenario of SCENARIOS) {
      const loaded = loadToolsFromFile(join(root, scenario.file));
      const result = compareTools(lock.tools, loaded.tools);
      const ids = new Set(result.findings.map((f) => f.ruleId));
      const missing = scenario.mustInclude.filter((id) => !ids.has(id));
      const unexpectedPass = scenario.expectFail && result.ok;
      const unexpectedFail = !scenario.expectFail && !result.ok;
      const ok = missing.length === 0 && !unexpectedPass && !unexpectedFail;
      if (!ok) {
        failures.push({
          scenario: scenario.name,
          missing,
          ok: result.ok,
          findings: result.findings.map((f) => f.ruleId),
        });
      }
      lines.push(`## ${scenario.name}: ${ok ? 'detected as expected' : 'UNEXPECTED RESULT'}`);
      lines.push(`input: ${scenario.file}`);
      lines.push(formatHuman({ ...result, lockfile, sourceLabel: scenario.file }));
      lines.push('');
    }

    const poisoned = compareTools(
      lock.tools,
      loadToolsFromFile(join(root, 'examples/poisoned-tools.json')).tools,
    );
    const sarif = toSarif({ ...poisoned, ok: poisoned.ok });
    lines.push('## sample SARIF 2.1.0 (poisoned tools)');
    lines.push(JSON.stringify({ version: sarif.version, schema: sarif['$schema'], resultCount: sarif.runs[0].results.length }, null, 2));
    lines.push('');

    if (failures.length > 0) {
      writeStderr(`mcplock demo failed ${failures.length} scenario(s)`);
      writeStdout(lines.join('\n'));
      writeStderr(JSON.stringify(failures, null, 2));
      return 1;
    }
    lines.push('Demo complete: clean list passed; poisoning, rug pull, schema drift, and dangerous parameters were all detected.');
    writeStdout(lines.join('\n'));
    return 0;
  } finally {
    try {
      rmSync(work, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}
