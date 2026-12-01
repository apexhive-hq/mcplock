import { RULES } from './constants.js';
import { lockDigestFromTools, normalizeTool, toolDigest } from './canonical.js';
import {
  dangerousParamsInSchema,
  scanToolPoison,
} from './poison.js';
import { canonicalStringify } from './canonical.js';

/**
 * @param {unknown[]} tools
 * @returns {Map<string, import('./typedefs.js').NormalizedTool & { digest: string }>}
 */
function toolMap(tools) {
  const map = new Map();
  for (const raw of tools) {
    const record = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
    const tool = {
      ...normalizeTool(raw),
      digest: typeof record.digest === 'string' ? record.digest : toolDigest(raw),
    };
    map.set(tool.name, tool);
  }
  return map;
}

/** @param {unknown} schema @returns {string} */
function schemaFingerprint(schema) {
  return canonicalStringify(schema ?? {});
}

/**
 * @param {unknown[]} lockedTools
 * @param {unknown[]} currentTools
 * @returns {import('./typedefs.js').CompareResult}
 */
export function compareTools(lockedTools, currentTools) {
  /** @type {import('./typedefs.js').Finding[]} */
  const findings = [];
  const locked = toolMap(lockedTools);
  const current = toolMap(currentTools);

  for (const [name, currentTool] of current.entries()) {
    findings.push(...scanToolPoison(currentTool));
    const lockedTool = locked.get(name);
    if (!lockedTool) {
      findings.push({
        ruleId: RULES.TOOL_ADDED,
        level: 'warning',
        toolName: name,
        message: `New tool added since the lockfile: ${name}`,
        locked: null,
        current: currentTool,
      });
      const dangerous = dangerousParamsInSchema(currentTool.inputSchema);
      if (dangerous.length > 0) {
        findings.push({
          ruleId: RULES.DANGEROUS_PARAMETER_ADDED,
          level: 'error',
          toolName: name,
          message: `New tool ${name} introduces dangerous parameter(s): ${dangerous.map((/** @type {import('./typedefs.js').SchemaProperty} */ d) => d.path).join(', ')}`,
          evidence: dangerous.map((/** @type {import('./typedefs.js').SchemaProperty} */ d) => d.path),
        });
      }
      continue;
    }

    const digestChanged = lockedTool.digest !== currentTool.digest;
    const descChanged = lockedTool.description !== currentTool.description;
    const schemaChanged = schemaFingerprint(lockedTool.inputSchema) !== schemaFingerprint(currentTool.inputSchema);
    const annotationsChanged =
      canonicalStringify(lockedTool.annotations) !== canonicalStringify(currentTool.annotations);

    if (digestChanged) {
      const parts = [];
      if (descChanged) parts.push('description');
      if (schemaChanged) parts.push('inputSchema');
      if (annotationsChanged) parts.push('annotations');
      if (lockedTool.name !== currentTool.name) parts.push('name');
      findings.push({
        ruleId: RULES.SILENT_RUG_PULL,
        level: 'error',
        toolName: name,
        message: `Silent rug pull: trusted tool ${name} changed (${parts.join(', ') || 'digest'}) without re-approval`,
        locked: lockedTool,
        current: currentTool,
        changed: parts,
      });
    }

    if (schemaChanged) {
      findings.push({
        ruleId: RULES.SCHEMA_DRIFT,
        level: 'error',
        toolName: name,
        message: `Schema drift in tool ${name}`,
        locked: lockedTool,
        current: currentTool,
      });
      const lockedParams = new Set(dangerousParamsInSchema(lockedTool.inputSchema).map((/** @type {import('./typedefs.js').SchemaProperty} */ d) => d.path));
      const addedDangerous = dangerousParamsInSchema(currentTool.inputSchema).filter(
        (/** @type {import('./typedefs.js').SchemaProperty} */ d) => !lockedParams.has(d.path),
      );
      if (addedDangerous.length > 0) {
        findings.push({
          ruleId: RULES.DANGEROUS_PARAMETER_ADDED,
          level: 'error',
          toolName: name,
          message: `New dangerous parameter(s) on ${name}: ${addedDangerous.map((/** @type {import('./typedefs.js').SchemaProperty} */ d) => d.path).join(', ')}`,
          evidence: addedDangerous.map((/** @type {import('./typedefs.js').SchemaProperty} */ d) => d.path),
          locked: lockedTool,
          current: currentTool,
        });
      }
    }
  }

  for (const [name, lockedTool] of locked.entries()) {
    if (!current.has(name)) {
      findings.push({
        ruleId: RULES.TOOL_REMOVED,
        level: 'error',
        toolName: name,
        message: `Trusted tool removed: ${name}`,
        locked: lockedTool,
        current: null,
      });
      findings.push({
        ruleId: RULES.SILENT_RUG_PULL,
        level: 'error',
        toolName: name,
        message: `Silent rug pull: trusted tool ${name} was removed without re-approval`,
        locked: lockedTool,
        current: null,
      });
    }
  }

  // Detect rename-style rug pulls: same-count swap where a locked name disappeared
  // and a new name appeared with a related schema. Already covered by removed+added,
  // but if the digest of the whole lock changed we also record a lock-level finding.
  const lockedDigest = lockDigestFromTools(lockedTools);
  const currentDigest = lockDigestFromTools(currentTools);
  if (lockedDigest !== currentDigest && !findings.some((f) => f.ruleId === RULES.SILENT_RUG_PULL)) {
    findings.push({
      ruleId: RULES.SILENT_RUG_PULL,
      level: 'error',
      toolName: '*',
      message: 'Silent rug pull: overall lock digest changed without re-approval',
      lockedDigest,
      currentDigest,
    });
  }

  return {
    ok: findings.every((f) => f.level !== 'error'),
    lockedDigest,
    currentDigest,
    findings,
  };
}

/**
 * @param {import('./typedefs.js').CompareResult} result
 * @returns {{ error: number, warning: number, note: number }}
 */
export function summarize(result) {
  const counts = { error: 0, warning: 0, note: 0 };
  for (const finding of result.findings) {
    if (finding.level === 'error' || finding.level === 'warning' || finding.level === 'note') {
      counts[finding.level] += 1;
    }
  }
  return counts;
}
