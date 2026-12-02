import { constants as fsConstants } from 'node:fs';
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const MAX_NOTE_BYTES = 20 * 1024;
const MAX_NOTES_PER_OWNER = 500;
const MAX_LIST_NOTES = 200;

function normalizeNote(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Memory note is invalid.');
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const content = typeof input.content === 'string' ? input.content : '';
  const tags = input.tags === undefined ? [] : input.tags;
  if (!title || title.length > 120) throw new TypeError('Memory note title must contain 1–120 characters.');
  if (typeof content !== 'string' || !content.trim() || Buffer.byteLength(content, 'utf8') > MAX_NOTE_BYTES) {
    throw new TypeError('Memory note content must be non-empty and within the storage size limit.');
  }
  if (!Array.isArray(tags) || tags.length > 10) throw new TypeError('Memory note tags are invalid.');
  const normalizedTags = tags.map(tag => {
    if (typeof tag !== 'string' || !tag.trim() || tag.trim().length > 32) {
      throw new TypeError('Each memory tag must contain 1–32 characters.');
    }
    return tag.trim();
  });
  return { title, content, tags: [...new Set(normalizedTags)] };
}

function mapRow(row) {
  if (!row) return null;
  let tags;
  try { tags = JSON.parse(row.tags_json); }
  catch { throw new Error('A durable memory note is corrupt.'); }
  if (!Array.isArray(tags)) throw new Error('A durable memory note has invalid tags.');
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    content: row.content,
    tags,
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
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS memory_notes (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memory_notes_owner_updated
      ON memory_notes(owner_id, updated_at DESC);
  `);

  const insert = db.prepare('INSERT INTO memory_notes (id, owner_id, title, content, tags_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const selectOne = db.prepare('SELECT * FROM memory_notes WHERE owner_id = ? AND id = ?');
  const selectAll = db.prepare('SELECT id, owner_id, title, tags_json, created_at, updated_at FROM memory_notes WHERE owner_id = ? ORDER BY updated_at DESC, id ASC LIMIT ?');
  const countOwner = db.prepare('SELECT COUNT(*) AS count FROM memory_notes WHERE owner_id = ?');
  const updateOne = db.prepare('UPDATE memory_notes SET title = ?, content = ?, tags_json = ?, updated_at = ? WHERE owner_id = ? AND id = ?');
  const deleteOne = db.prepare('DELETE FROM memory_notes WHERE owner_id = ? AND id = ?');

  function assertOwner(ownerId) {
    if (typeof ownerId !== 'string' || !ownerId || ownerId.length > 128) throw new TypeError('Memory owner is invalid.');
  }

  function create({ ownerId, ...input }) {
    assertOwner(ownerId);
    const note = normalizeNote(input);
    if (countOwner.get(ownerId).count >= MAX_NOTES_PER_OWNER) throw new Error('Memory note limit reached.');
    const now = new Date().toISOString();
    const id = randomUUID();
    insert.run(id, ownerId, note.title, note.content, JSON.stringify(note.tags), now, now);
    return mapRow(selectOne.get(ownerId, id));
  }

  function get(ownerId, id) {
    assertOwner(ownerId);
    if (typeof id !== 'string' || !id) return null;
    return mapRow(selectOne.get(ownerId, id));
  }

  function list(ownerId) {
    assertOwner(ownerId);
    return selectAll.all(ownerId, MAX_LIST_NOTES).map(row => {
      let tags;
      try { tags = JSON.parse(row.tags_json); }
      catch { throw new Error('A durable memory note is corrupt.'); }
      if (!Array.isArray(tags)) throw new Error('A durable memory note has invalid tags.');
      return {
        id: row.id,
        ownerId: row.owner_id,
        title: row.title,
        tags,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      };
    });
  }

  function update(ownerId, id, input) {
    assertOwner(ownerId);
    const existing = get(ownerId, id);
    if (!existing) return null;
    const note = normalizeNote(input);
    const updatedAt = new Date().toISOString();
    updateOne.run(note.title, note.content, JSON.stringify(note.tags), updatedAt, ownerId, id);
    return get(ownerId, id);
  }

  function remove(ownerId, id) {
    assertOwner(ownerId);
    return deleteOne.run(ownerId, id).changes > 0;
  }

  return Object.freeze({ create, get, list, update, delete: remove, close: () => db.close() });
}
