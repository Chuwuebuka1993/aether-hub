import { constants as fsConstants } from 'node:fs';
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_MAX_RECORDS = 10_000;
const VALID_OUTCOMES = new Set(['started', 'succeeded', 'failed', 'denied']);
const VALID_PERMISSIONS = new Set(['read', 'write', 'network', 'compute']);

export function createSqliteAuditStore(options = {}) {
  if (typeof options.filename !== 'string' || !options.filename.trim()) {
    throw new TypeError('An audit database filename is required.');
  }
  const filename = resolve(options.filename);
  const directory = dirname(filename);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const realDirectory = realpathSync(directory);
  const directoryStat = lstatSync(directory);
  if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory() || realDirectory !== directory) {
    throw new Error('Audit database directory must be a real, canonical directory.');
  }
  chmodSync(directory, 0o700);

  let fd;
  try {
    fd = openSync(filename, fsConstants.O_CREAT | fsConstants.O_RDWR | (fsConstants.O_NOFOLLOW || 0), 0o600);
    const fileStat = lstatSync(filename);
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      throw new Error('Audit database must be a regular file, not a symbolic link.');
    }
    chmodSync(filename, 0o600);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }

  const db = new DatabaseSync(filename);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS tool_audit_events (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id TEXT NOT NULL, tool TEXT NOT NULL, permission TEXT, outcome TEXT NOT NULL, task_id TEXT, at TEXT NOT NULL, detail TEXT); CREATE INDEX IF NOT EXISTS idx_tool_audit_owner_id ON tool_audit_events(owner_id, id DESC); CREATE INDEX IF NOT EXISTS idx_tool_audit_task_id ON tool_audit_events(owner_id, task_id, id DESC);');

  const insert = db.prepare('INSERT INTO tool_audit_events (owner_id, tool, permission, outcome, task_id, at, detail) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const prune = db.prepare('DELETE FROM tool_audit_events WHERE id NOT IN (SELECT id FROM tool_audit_events ORDER BY id DESC LIMIT ?)');
  const selectAll = db.prepare('SELECT id, owner_id, tool, permission, outcome, task_id, at, detail FROM tool_audit_events WHERE owner_id = ? ORDER BY id DESC LIMIT ?');
  const selectTask = db.prepare('SELECT id, owner_id, tool, permission, outcome, task_id, at, detail FROM tool_audit_events WHERE owner_id = ? AND task_id = ? ORDER BY id DESC LIMIT ?');
  const maxRecords = Math.max(1, Math.min(100_000, Math.floor(Number(options.maxRecords) || DEFAULT_MAX_RECORDS)));

  function append(event) {
    if (!event || typeof event !== 'object' || Array.isArray(event) ||
        typeof event.ownerId !== 'string' || !event.ownerId || event.ownerId.length > 128 ||
        typeof event.tool !== 'string' || !event.tool || event.tool.length > 64 ||
        (event.permission != null && !VALID_PERMISSIONS.has(event.permission)) ||
        !VALID_OUTCOMES.has(event.outcome) ||
        (event.taskId != null && (typeof event.taskId !== 'string' || event.taskId.length > 80)) ||
        typeof event.at !== 'string' || event.at.length > 40 ||
        (event.detail != null && (typeof event.detail !== 'string' || event.detail.length > 240))) {
      throw new TypeError('Tool audit event is invalid.');
    }
    const result = insert.run(
      event.ownerId,
      event.tool,
      event.permission || null,
      event.outcome,
      event.taskId || null,
      event.at,
      event.detail || null
    );
    prune.run(maxRecords);
    return Number(result.lastInsertRowid);
  }

  function list(ownerId, options = {}) {
    if (typeof ownerId !== 'string' || !ownerId || ownerId.length > 128) throw new TypeError('Audit owner is invalid.');
    const limit = Math.max(1, Math.min(500, Math.floor(Number(options.limit) || 100)));
    const rows = typeof options.taskId === 'string' && options.taskId
      ? selectTask.all(ownerId, options.taskId.slice(0, 80), limit)
      : selectAll.all(ownerId, limit);
    return rows.map(row => ({
      id: Number(row.id),
      ownerId: row.owner_id,
      tool: row.tool,
      permission: row.permission,
      outcome: row.outcome,
      taskId: row.task_id,
      at: row.at,
      detail: row.detail
    }));
  }

  return Object.freeze({ append, list, close: () => db.close() });
}
