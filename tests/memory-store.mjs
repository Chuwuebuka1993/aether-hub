import assert from 'node:assert/strict';
import { lstat, mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteMemoryStore } from '../services/agent-runtime/memory-store.mjs';

const root = await mkdtemp(join(tmpdir(), 'afa-memory-store-'));
const outside = await mkdtemp(join(tmpdir(), 'afa-memory-outside-'));
const filename = join(root, 'private', 'memory.sqlite');
let store;
try {
  store = createSqliteMemoryStore({ filename });
  const directoryMode = (await lstat(join(root, 'private'))).mode & 0o777;
  const fileMode = (await lstat(filename)).mode & 0o777;
  assert.equal(directoryMode, 0o700);
  assert.equal(fileMode, 0o600);

  const note = store.create({
    ownerId: 'account:primary',
    title: 'AFA materials notes',
    content: 'Record the tensile test observations.',
    tags: ['materials', 'testing']
  });
  assert.equal(note.title, 'AFA materials notes');
  assert.deepEqual(note.tags, ['materials', 'testing']);
  assert.equal(store.list('account:primary').length, 1);
  assert.equal(store.list('account:primary')[0].content, undefined, 'list summaries do not return note bodies');
  assert.equal(store.list('account:other').length, 0);
  assert.equal(store.get('account:other', note.id), null);
  assert.equal(store.update('account:other', note.id, { title: 'stolen', content: 'no' }), null);
  assert.equal(store.delete('account:other', note.id), false);

  const updated = store.update('account:primary', note.id, {
    title: 'Updated materials notes', content: 'Updated engineering observations.', tags: ['updated']
  });
  assert.equal(updated.title, 'Updated materials notes');
  assert.deepEqual(updated.tags, ['updated']);
  assert.equal(store.delete('account:primary', note.id), true);
  assert.equal(store.get('account:primary', note.id), null);

  assert.throws(() => store.create({ ownerId: 'account:primary', title: '', content: 'x', tags: [] }), /title/i);
  assert.throws(() => store.create({ ownerId: 'account:primary', title: 'Too large', content: 'x'.repeat(21_000), tags: [] }), /size/i);
  assert.throws(() => store.create({ ownerId: 'account:primary', title: 'Bad tags', content: 'x', tags: ['x'.repeat(40)] }), /tag/i);

  const persisted = store.create({ ownerId: 'account:primary', title: 'Persistent', content: 'Survives restart.', tags: [] });
  store.close(); store = null;
  store = createSqliteMemoryStore({ filename });
  assert.equal(store.get('account:primary', persisted.id).content, 'Survives restart.');
  store.close(); store = null;

  await writeFile(join(outside, 'memory.sqlite'), 'not a database');
  await symlink(join(outside, 'memory.sqlite'), join(root, 'linked.sqlite'));
  assert.throws(() => createSqliteMemoryStore({ filename: join(root, 'linked.sqlite') }), /symbolic link|regular file/i);
} finally {
  store?.close();
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
}
console.log('AFA private SQLite memory store tests passed');
