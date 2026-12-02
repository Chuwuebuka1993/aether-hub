import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteMemoryStore } from '../services/agent-runtime/memory-store.mjs';

const dir = mkdtempSync(join(tmpdir(), 'afa-memory-store-'));
const filename = join(dir, 'private', 'memory.sqlite');
try {
  const first = createSqliteMemoryStore({ filename });
  const one = first.create({
    ownerId: 'account:one',
    title: 'AFA workspace architecture',
    content: 'The task runtime uses SQLite and a local-first model router.',
    tags: ['AFA', 'architecture']
  });
  first.create({
    ownerId: 'account:two',
    title: 'Private second account note',
    content: 'This content must not leak across owners.',
    tags: ['private']
  });
  assert.equal(one.id.length > 10, true);
  assert.deepEqual(first.list('account:one').map(item => item.id), [one.id]);
  assert.deepEqual(first.list('account:two').map(item => item.title), ['Private second account note']);
  assert.equal(first.list('account:one', { query: 'SQLite' }).length, 1);
  assert.equal(first.list('account:one', { query: 'not-present' }).length, 0);
  assert.equal(first.get(one.id, 'account:two'), null, 'memory records are owner-scoped');
  first.close();

  const reopened = createSqliteMemoryStore({ filename });
  assert.equal(reopened.get(one.id, 'account:one').content.includes('local-first'), true,
    'memory records survive store recreation');
  assert.equal(reopened.delete(one.id, 'account:two'), false, 'a different owner cannot delete the record');
  assert.equal(reopened.delete(one.id, 'account:one'), true);
  assert.equal(reopened.get(one.id, 'account:one'), null);
  assert.throws(() => reopened.create({
    ownerId: 'account:one', title: '', content: 'invalid', tags: []
  }), /invalid/i);
  reopened.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('AFA persistent memory store tests passed');
