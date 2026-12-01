import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES } from './constants.js';

const RULE_DOCS = {
  [RULES.SILENT_RUG_PULL]: {
    shortDescription: { text: 'Silent rug pull of a locked MCP tool' },
    fullDescription: {
      text: 'A previously approved tool name, description, inputSchema, or annotation set changed without an explicit unlock/re-approval.',
    },
    defaultConfiguration: { level: 'error' },
  },
  [RULES.DESCRIPTION_POISONING]: {
    shortDescription: { text: 'Tool description or schema text contains prompt-injection language' },
    fullDescription: {
      text: 'Hidden instruction, policy override, or prompt-hijack language was found in tool text.',
    },
    defaultConfiguration: { level: 'error' },
  },
  [RULES.DANGEROUS_PARAMETER_ADDED]: {
    shortDescription: { text: 'New dangerous parameter added to a tool schema' },
    fullDescription: {
      text: 'A parameter associated with shell execution, credentials, or write-path control was added after the lock was approved.',
    },
    defaultConfiguration: { level: 'error' },
  },
  [RULES.SCHEMA_DRIFT]: {
    shortDescription: { text: 'inputSchema drifted from the approved lockfile' },
    fullDescription: {
      text: 'The tool inputSchema is not identical to the locked snapshot.',
    },
    defaultConfiguration: { level: 'error' },
  },
  [RULES.STEALTH_UNICODE]: {
    shortDescription: { text: 'Stealth or bidirectional Unicode in tool text' },
    fullDescription: {
      text: 'Zero-width or bidirectional override characters can hide instructions from human reviewers.',
    },
    defaultConfiguration: { level: 'error' },
  },
  [RULES.TOOL_REMOVED]: {
    shortDescription: { text: 'A locked tool was removed' },
    fullDescription: { text: 'A tool present in the approved lockfile is missing from the current list.' },
    defaultConfiguration: { level: 'error' },
  },
  [RULES.TOOL_ADDED]: {
    shortDescription: { text: 'A new tool was added since the lockfile' },
    fullDescription: { text: 'The current list includes a tool that is not in the approved lockfile.' },
    defaultConfiguration: { level: 'warning' },
  },
};

function packageVersion() {
  const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  if (typeof pkg.version !== 'string' || pkg.version.length === 0) {
    throw new Error('package.json is missing a version');
  }
  return pkg.version;
}

/**
 * @param {string | undefined} level
 * @returns {'error' | 'warning' | 'note'}
 */
function toSarifLevel(level) {
  if (level === 'error') return 'error';
  if (level === 'warning') return 'warning';
  return 'note';
}

/**
 * @param {import('./typedefs.js').CompareResult} report
 */
export function toSarif(report) {
  const version = packageVersion();
  const rules = Object.entries(RULE_DOCS).map(([id, def]) => ({
    id,
    name: id,
    ...def,
    helpUri: 'https://modelcontextprotocol.io',
  }));
  const results = report.findings.map((/** @type {import('./typedefs.js').Finding} */ finding) => {
    /** @type {{ ruleId: string, level: string, message: { text: string }, locations: Array<{ logicalLocations: Array<{ name: string, kind: string, fullyQualifiedName: string, decoratedName?: string }> }> }} */
    const result = {
      ruleId: finding.ruleId,
      level: toSarifLevel(finding.level),
      message: { text: finding.message },
      locations: [
        {
          logicalLocations: [
            {
              name: finding.toolName ?? 'unknown',
              kind: 'tool',
              fullyQualifiedName: `mcp.tool.${finding.toolName ?? 'unknown'}`,
            },
          ],
        },
      ],
    };
    if (finding.path) {
      result.locations[0].logicalLocations[0].decoratedName = finding.path;
    }
    return result;
  });
  return {
    version: '2.1.0',
    // "schema" is the SARIF 2.1.0 identifier key ($schema). Written via a computed key
    // so tooling that rewrites dollar-prefixed identifiers cannot break the output.
    ['$schema']: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [
      {
        tool: {
          driver: {
            name: 'mcplock',
            version,
            semanticVersion: version,
            informationUri: 'https://modelcontextprotocol.io',
            rules,
          },
        },
        invocations: [
          {
            executionSuccessful: true,
            exitCode: report.ok ? 0 : 1,
          },
        ],
        results,
      },
    ],
  };
}

/**
 * @param {unknown} doc
 * @returns {boolean}
 */
export function isSarif21(doc) {
  const record = /** @type {{ version?: unknown, '$schema'?: unknown, runs?: unknown }} */ (doc);
  return Boolean(
    doc &&
      record.version === '2.1.0' &&
      record['$schema'] &&
      String(record['$schema']).includes('sarif-2.1.0') &&
      Array.isArray(record.runs),
  );
}
