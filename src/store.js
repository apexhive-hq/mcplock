import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HISTORY_RETENTION_MS } from './constants.js';

function nowMs() {
  return Date.now();
}

export function retentionCutoffMs(now = nowMs()) {
  if (!Number.isInteger(now)) {
    throw new Error('timestamp must be an integer millisecond value');
  }
  return now - HISTORY_RETENTION_MS;
}

/**
 * @param {string} storePath
 * @returns {import('./typedefs.js').StoreHandle}
 */
export function openStore(storePath) {
  const resolved = resolve(storePath);
  mkdirSync(dirname(resolved), { recursive: true });
  const db = new DatabaseSync(resolved);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      captured_at INTEGER NOT NULL,
      approved INTEGER NOT NULL,
      lock_digest TEXT NOT NULL,
      source_json TEXT NOT NULL,
      tools_json TEXT NOT NULL,
      lockfile_path TEXT
    );
    CREATE TABLE IF NOT EXISTS tool_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER NOT NULL,
      tool_name TEXT NOT NULL,
      digest TEXT NOT NULL,
      captured_at INTEGER NOT NULL,
      approved INTEGER NOT NULL,
      tool_json TEXT NOT NULL,
      FOREIGN KEY (snapshot_id) REFERENCES snapshots(id)
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      action TEXT NOT NULL,
      result TEXT NOT NULL,
      detail TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tool_history_time ON tool_history(captured_at);
    CREATE INDEX IF NOT EXISTS idx_snapshots_time ON snapshots(captured_at);
  `);
  const insertMeta = db.prepare(
    'INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO NOTHING',
  );
  insertMeta.run('created_at', String(nowMs()));
  insertMeta.run('history_retention_ms', String(HISTORY_RETENTION_MS));
  return { db, path: resolved };
}

/** @param {import('./typedefs.js').StoreHandle | { db?: import('node:sqlite').DatabaseSync } | null | undefined} store */
export function closeStore(store) {
  if (store?.db) store.db.close();
}

/**
 * @param {import('./typedefs.js').StoreHandle} store
 * @param {import('./typedefs.js').SnapshotInput} snapshot
 * @returns {number}
 */
export function recordSnapshot(store, { tools, source, lockDigest, approved, lockfilePath = null, capturedAt = undefined }) {
  const at = capturedAt ?? nowMs();
  if (!Number.isInteger(at)) throw new Error('capturedAt must be an integer millisecond value');
  const approvedFlag = approved ? 1 : 0;
  const insertSnap = store.db.prepare(
    `INSERT INTO snapshots(captured_at, approved, lock_digest, source_json, tools_json, lockfile_path)
     VALUES(?, ?, ?, ?, ?, ?)`,
  );
  const insertTool = store.db.prepare(
    `INSERT INTO tool_history(snapshot_id, tool_name, digest, captured_at, approved, tool_json)
     VALUES(?, ?, ?, ?, ?, ?)`,
  );
  let snapshotId;
  store.db.exec('BEGIN');
  try {
    const info = insertSnap.run(
      at,
      approvedFlag,
      lockDigest,
      JSON.stringify(source ?? {}),
      JSON.stringify(tools),
      lockfilePath ?? null,
    );
    snapshotId = Number(info.lastInsertRowid);
    for (const tool of tools) {
      insertTool.run(
        snapshotId,
        tool.name,
        tool.digest ?? '',
        at,
        approvedFlag,
        JSON.stringify(tool),
      );
    }
    store.db.exec('COMMIT');
  } catch (err) {
    try {
      store.db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
  pruneExpired(store, at);
  return snapshotId;
}

/**
 * @param {import('./typedefs.js').StoreHandle} store
 * @param {number} [now]
 */
export function pruneExpired(store, now = nowMs()) {
  const cutoff = retentionCutoffMs(now);
  store.db.prepare('DELETE FROM tool_history WHERE captured_at < ?').run(cutoff);
  store.db.prepare('DELETE FROM snapshots WHERE captured_at < ?').run(cutoff);
  store.db.prepare('DELETE FROM audit WHERE at < ?').run(cutoff);
}

/**
 * @param {import('./typedefs.js').StoreHandle} store
 * @returns {import('./typedefs.js').SnapshotRecord | null}
 */
export function latestApprovedSnapshot(store) {
  const row = store.db
    .prepare(
      `SELECT id, captured_at, approved, lock_digest, source_json, tools_json, lockfile_path
       FROM snapshots WHERE approved = 1 ORDER BY captured_at DESC, id DESC LIMIT 1`,
    )
    .get();
  return row ? mapSnapshot(row) : null;
}

/**
 * @param {import('./typedefs.js').StoreHandle} store
 * @param {number} [now]
 * @returns {import('./typedefs.js').SnapshotRecord[]}
 */
export function snapshotsInWindow(store, now = nowMs()) {
  const cutoff = retentionCutoffMs(now);
  const rows = store.db
    .prepare(
      `SELECT id, captured_at, approved, lock_digest, source_json, tools_json, lockfile_path
       FROM snapshots WHERE captured_at >= ? ORDER BY captured_at DESC, id DESC`,
    )
    .all(cutoff);
  return rows.map(mapSnapshot);
}

/**
 * @param {import('./typedefs.js').StoreHandle} store
 * @param {string} toolName
 * @param {number} [now]
 * @returns {Array<Record<string, import('node:sqlite').SQLOutputValue>>}
 */
export function toolHistoryInWindow(store, toolName, now = nowMs()) {
  const cutoff = retentionCutoffMs(now);
  return store.db
    .prepare(
      `SELECT id, snapshot_id, tool_name, digest, captured_at, approved, tool_json
       FROM tool_history
       WHERE tool_name = ? AND captured_at >= ?
       ORDER BY captured_at DESC, id DESC`,
    )
    .all(toolName, cutoff);
}

/**
 * @param {import('./typedefs.js').StoreHandle} store
 * @param {import('./typedefs.js').AuditInput} entry
 */
export function appendAudit(store, { action, result, detail, at = undefined }) {
  const when = at ?? nowMs();
  if (!Number.isInteger(when)) throw new Error('audit timestamp must be an integer millisecond value');
  store.db
    .prepare('INSERT INTO audit(at, action, result, detail) VALUES(?, ?, ?, ?)')
    .run(when, action, result, typeof detail === 'string' ? detail : JSON.stringify(detail));
}

/**
 * @param {import('./typedefs.js').StoreHandle} store
 * @param {number} [now]
 */
export function listAudit(store, now = nowMs()) {
  const cutoff = retentionCutoffMs(now);
  return store.db
    .prepare('SELECT id, at, action, result, detail FROM audit WHERE at >= ? ORDER BY at DESC, id DESC')
    .all(cutoff);
}

/**
 * @param {Record<string, import('node:sqlite').SQLOutputValue>} row
 * @returns {import('./typedefs.js').SnapshotRecord}
 */
function mapSnapshot(row) {
  const sourceJson = String(row.source_json ?? '{}');
  const toolsJson = String(row.tools_json ?? '[]');
  return {
    id: Number(row.id),
    capturedAt: Number(row.captured_at),
    approved: Number(row.approved) === 1,
    lockDigest: String(row.lock_digest ?? ''),
    source: JSON.parse(sourceJson),
    tools: JSON.parse(toolsJson),
    lockfilePath: row.lockfile_path == null ? null : String(row.lockfile_path),
  };
}
