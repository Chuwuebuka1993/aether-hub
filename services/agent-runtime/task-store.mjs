import { constants as fsConstants } from 'node:fs';
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MAX_RECORD_BYTES = 2 * 1024 * 1024;

export function createSqliteTaskStore(options = {}) {
  if (typeof options.filename !== 'string' || !options.filename.trim()) {
    throw new TypeError('A task database filename is required.');
  }
  const filename = resolve(options.filename);
  const directory = dirname(filename);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const realDirectory = realpathSync(directory);
  const directoryStat = lstatSync(directory);
  if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory() || realDirectory !== directory) {
    throw new Error('Task database directory must be a real, canonical directory.');
  }
  chmodSync(directory, 0o700);

  let fd;
  try {
    fd = openSync(filename, fsConstants.O_CREAT | fsConstants.O_RDWR | (fsConstants.O_NOFOLLOW || 0), 0o600);
    const fileStat = lstatSync(filename);
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      throw new Error('Task database must be a regular file, not a symbolic link.');
    }
    chmodSync(filename, 0o600);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }

  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS agent_tasks (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      record_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_tasks_owner_created
      ON agent_tasks(owner_id, created_at DESC);
  `);
  const upsert = db.prepare(`
    INSERT INTO agent_tasks (id, owner_id, status, created_at, updated_at, record_json)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      owner_id = excluded.owner_id,
      status = excluded.status,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at,
      record_json = excluded.record_json
  `);
  const selectAll = db.prepare('SELECT record_json FROM agent_tasks ORDER BY created_at ASC, id ASC');
  const deleteOne = db.prepare('DELETE FROM agent_tasks WHERE id = ?');

  function save(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.id !== 'string' || !record.id ||
        typeof record.ownerId !== 'string' || !record.ownerId ||
        typeof record.status !== 'string' ||
        typeof record.createdAt !== 'string' || typeof record.updatedAt !== 'string') {
      throw new TypeError('Task record is invalid.');
    }
    const json = JSON.stringify(record);
    if (Buffer.byteLength(json, 'utf8') > MAX_RECORD_BYTES) {
      throw new Error('Task record exceeds the durable storage limit.');
    }
    upsert.run(record.id, record.ownerId, record.status, record.createdAt, record.updatedAt, json);
  }

  function getAll() {
    return selectAll.all().map(row => {
      try { return JSON.parse(row.record_json); }
      catch { throw new Error('A durable task record is corrupt; startup has been stopped.'); }
    });
  }

  function deleteTask(id) {
    deleteOne.run(id);
  }

  return Object.freeze({
    save,
    getAll,
    delete: deleteTask,
    close: () => db.close()
  });
}
