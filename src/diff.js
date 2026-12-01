import { canonicalStringify } from './canonical.js';
import { summarize } from './verify.js';

/** @param {unknown} value @returns {string} */
function jsonBlock(value) {
  if (value === null || value === undefined) return '(absent)';
  try {
    return JSON.stringify(JSON.parse(canonicalStringify(value)), null, 2);
  } catch {
    return String(value);
  }
}

/**
 * @param {unknown} before
 * @param {unknown} after
 * @param {number} [context]
 * @returns {string}
 */
function unifiedDiff(before, after, context = 3) {
  const a = jsonBlock(before).split('\n');
  const b = jsonBlock(after).split('\n');
  const m = a.length;
  const n = b.length;
  const lcs = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ t: ' ', line: a[i] });
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      ops.push({ t: '-', line: a[i] });
      i += 1;
    } else {
      ops.push({ t: '+', line: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ t: '-', line: a[i] });
    i += 1;
  }
  while (j < n) {
    ops.push({ t: '+', line: b[j] });
    j += 1;
  }
  const interesting = new Set();
  for (let k = 0; k < ops.length; k += 1) {
    if (ops[k].t !== ' ') {
      for (let c = Math.max(0, k - context); c <= Math.min(ops.length - 1, k + context); c += 1) {
        interesting.add(c);
      }
    }
  }
  if (interesting.size === 0) return '(no textual difference)';
  const lines = [];
  let last = -2;
  for (let k = 0; k < ops.length; k += 1) {
    if (!interesting.has(k)) continue;
    if (k !== last + 1 && last >= 0) lines.push('  ...');
    lines.push(`${ops[k].t} ${ops[k].line}`);
    last = k;
  }
  return lines.join('\n');
}

/**
 * @param {import('./typedefs.js').CompareResult} report
 * @returns {string}
 */
export function formatHuman(report) {
  const counts = summarize(report);
  const status = report.ok ? 'PASS' : 'FAIL (fail-closed)';
  const lines = [];
  lines.push(`mcplock verify: ${status}`);
  lines.push('');
  if (report.lockfile) lines.push(`Lockfile: ${report.lockfile}`);
  if (report.sourceLabel) lines.push(`Current:  ${report.sourceLabel}`);
  lines.push(`Lock digest:    ${report.lockedDigest}`);
  lines.push(`Current digest: ${report.currentDigest}`);
  lines.push(`Findings: ${report.findings.length}  errors=${counts.error}  warnings=${counts.warning}`);
  lines.push('');
  if (report.findings.length === 0) {
    lines.push('No changes or policy findings.');
    return lines.join('\n');
  }
  let index = 1;
  for (const finding of report.findings) {
    lines.push(`${index}. [${finding.level}] ${finding.ruleId}  tool: ${finding.toolName}`);
    lines.push(`   ${finding.message}`);
    if (finding.evidence && finding.evidence.length > 0) {
      lines.push(`   evidence: ${finding.evidence.join(', ')}`);
    }
    if (finding.locked || finding.current) {
      const left = finding.locked
        ? {
            name: finding.locked.name,
            description: finding.locked.description,
            inputSchema: finding.locked.inputSchema,
            annotations: finding.locked.annotations,
          }
        : null;
      const right = finding.current
        ? {
            name: finding.current.name,
            description: finding.current.description,
            inputSchema: finding.current.inputSchema,
            annotations: finding.current.annotations,
          }
        : null;
      const diff = unifiedDiff(left, right);
      for (const row of diff.split('\n')) lines.push(`   ${row}`);
    }
    lines.push('');
    index += 1;
  }
  if (!report.ok) {
    lines.push('Verification is fail-closed. Review the diff and run `mcplock unlock --approve` only after you accept a new baseline.');
  }
  return lines.join('\n');
}

export { unifiedDiff, jsonBlock };
