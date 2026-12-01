/** History retention is an exact integer millisecond window: 30 days. */
export const HISTORY_RETENTION_DAYS = 30;
export const HISTORY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export const LOCKFILE_VERSION = 1;
export const DEFAULT_LOCKFILE = 'mcplock.lock.json';
export const DEFAULT_STORE = '.mcplock/store.sqlite';
export const ALGORITHM = 'sha256';

export const RULES = Object.freeze({
  SILENT_RUG_PULL: 'silent-rug-pull',
  DESCRIPTION_POISONING: 'description-poisoning',
  DANGEROUS_PARAMETER_ADDED: 'dangerous-parameter-added',
  SCHEMA_DRIFT: 'schema-drift',
  STEALTH_UNICODE: 'stealth-unicode',
  TOOL_REMOVED: 'tool-removed',
  TOOL_ADDED: 'tool-added',
});
