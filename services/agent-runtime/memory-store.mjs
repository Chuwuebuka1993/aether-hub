import { constants as fsConstants, chmodSync, closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';

const MAX_MEMORIES_PER_OWNER = 500;
const MAX_CONTENT_CHARS = 20_000;

function toMemory(row) {
  if (!row) return null;
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    content: row.content,
    tags: JSON.parse(row.tags_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function createSqliteMemoryStore(options = {}) {
  if (typeof options.filename !== 'string' || !options.filename.trim()) {
    throw new TypeError('A memory database filename is required.');
  }
  const filename = resolve(options.filename);
  const directory = dirname(filename);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const realDirectory = realpathSync(directory);
  const directoryStat = lstatSync(directory);
  if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory() || realDirectory !== directory) {
    throw new Error('Memory database directory must be a real, canonical directory.');
  }
  chmodSync(directory, 0o700);

  let fd;
  try {
    fd = openSync(filename, fsConstants.O_CREAT | fsConstants.O_RDWR | (fsConstants.O_NOFOLLOW || 0), 0o600);
    const fileStat = lstatSync(filename);
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      throw new Error('Memory database must be a regular file, not a symbolic link.');
    }
    chmodSync(filename, 0o600);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }

  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS agent_memories (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_memories_owner_updated
      ON agent_memories(owner_id, updated_at DESC);
  `);
  const countForOwner = db.prepare('SELECT COUNT(*) AS count FROM agent_memories WHERE owner_id = ?');
  const insert = db.prepare(`
    INSERT INTO agent_memories (id, owner_id, title, content, tags_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const selectOne = db.prepare('SELECT * FROM agent_memories WHERE id = ? AND owner_id = ?');
  const selectRecent = db.prepare('SELECT * FROM agent_memories WHERE owner_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?');
  const search = db.prepare(`
    SELECT * FROM agent_memories
    WHERE owner_id = ? AND (
      instr(lower(title), lower(?)) > 0 OR
      instr(lower(content), lower(?)) > 0 OR
      instr(lower(tags_json), lower(?)) > 0
    )
    ORDER BY updated_at DESC, id DESC LIMIT ?
  `);
  const remove = db.prepare('DELETE FROM agent_memories WHERE id = ? AND owner_id = ?');

  function validate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        typeof input.ownerId !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(input.ownerId) ||
        typeof input.title !== 'string' || !input.title.trim() || input.title.trim().length > 120 ||
        typeof input.content !== 'string' || !input.content.trim() || input.content.length > MAX_CONTENT_CHARS ||
        !Array.isArray(input.tags) || input.tags.length > 12 ||
        input.tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.trim().length > 40)) {
      throw new TypeError('Memory record is invalid.');
    }
    const tags = [...new Set(input.tags.map(tag => tag.trim().toLowerCase()))];
    return { ownerId: input.ownerId, title: input.title.trim(), content: input.content.trim(), tags };
  }

  function create(input) {
    const value = validate(input);
    const now = new Date().toISOString();
    const record = {
      id: randomUUID(), ownerId: value.ownerId, title: value.title,
      content: value.content, tags: value.tags, createdAt: now, updatedAt: now
    };
    db.exec('BEGIN IMMEDIATE');
    try {
      if (countForOwner.get(value.ownerId).count >= MAX_MEMORIES_PER_OWNER) {
        throw new Error('Memory capacity has been reached for this owner.');
      }
      insert.run(record.id, record.ownerId, record.title, record.content,
        JSON.stringify(record.tags), record.createdAt, record.updatedAt);
      db.exec('COMMIT');
      return record;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function get(id, ownerId) {
    if (typeof id !== 'string' || typeof ownerId !== 'string') return null;
    return toMemory(selectOne.get(id, ownerId));
  }

  function list(ownerId, options = {}) {
    if (typeof ownerId !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(ownerId)) return [];
    const query = typeof options.query === 'string' ? options.query.trim().slice(0, 200) : '';
    const limit = Math.max(1, Math.min(50, Math.floor(Number(options.limit) || 20)));
    const rows = query
      ? search.all(ownerId, query, query, query, limit)
      : selectRecent.all(ownerId, limit);
    return rows.map(toMemory);
  }

  function deleteMemory(id, ownerId) {
    if (typeof id !== 'string' || typeof ownerId !== 'string') return false;
    return remove.run(id, ownerId).changes > 0;
  }

  return Object.freeze({
    create,
    get,
    list,
    delete: deleteMemory,
    close: () => db.close()
  });
}
