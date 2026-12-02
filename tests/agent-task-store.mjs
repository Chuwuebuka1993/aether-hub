import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteTaskStore } from '../services/agent-runtime/task-store.mjs';

const dir = mkdtempSync(join(tmpdir(), 'afa-task-store-'));
const filename = join(dir, 'state', 'tasks.sqlite');
try {
  const first = createSqliteTaskStore({ filename });
  const record = {
    id: 'task-1', ownerId: 'owner-a', prompt: 'Persist a task',
    status: 'completed', createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-02T00:01:00.000Z',
    result: { content: 'durable result' }, events: []
  };
  first.save(record);
  assert.deepEqual(first.getAll(), [record]);
  first.close();

  const reopened = createSqliteTaskStore({ filename });
  assert.deepEqual(reopened.getAll(), [record], 'task records survive process/store recreation');
  reopened.save({ ...record, status: 'failed', error: 'interrupted' });
  assert.equal(reopened.getAll()[0].status, 'failed', 'task updates replace the durable record');
  reopened.delete('task-1');
  assert.deepEqual(reopened.getAll(), [], 'deleted records do not return after restart');
  reopened.close();

  if (process.platform !== 'win32') {
    assert.equal(statSync(filename).mode & 0o777, 0o600, 'database file is owner-readable only');
    assert.equal(statSync(join(dir, 'state')).mode & 0o777, 0o700, 'database directory is owner-accessible only');
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('AFA durable task store tests passed');
