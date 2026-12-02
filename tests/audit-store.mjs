import assert from 'node:assert/strict';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteAuditStore } from '../services/agent-runtime/audit-store.mjs';

const root = await mkdtemp(join(tmpdir(), 'afa-audit-store-'));
const filename = join(root, 'private', 'audit.sqlite');
let store;
try {
  store = createSqliteAuditStore({ filename, maxRecords: 3 });
  assert.equal((await lstat(join(root, 'private'))).mode & 0o777, 0o700);
  assert.equal((await lstat(filename)).mode & 0o777, 0o600);
  const base = { ownerId: 'account:primary', tool: 'workspace.write', permission: 'write', taskId: 'task-1', at: new Date().toISOString() };
  store.append({ ...base, outcome: 'started', input: 'must never persist' });
  store.append({ ...base, outcome: 'succeeded' });
  store.append({ ...base, outcome: 'denied', detail: 'Approval required.' });
  store.append({ ...base, outcome: 'failed', taskId: 'task-2', detail: 'Tool execution failed.' });
  const records = store.list('account:primary', { limit: 10 });
  assert.equal(records.length, 3, 'audit retention is bounded');
  assert.equal(records[0].outcome, 'failed');
  assert.equal(records[0].taskId, 'task-2');
  assert.equal(records.some(record => 'input' in record), false, 'raw tool inputs are never persisted');
  assert.equal(store.list('account:other').length, 0);
  assert.equal(store.list('account:primary', { taskId: 'task-1' }).length, 2);
  assert.throws(() => store.append({ ...base, outcome: 'unknown' }), /audit event/i);
  store.close(); store = null;
  store = createSqliteAuditStore({ filename, maxRecords: 3 });
  assert.equal(store.list('account:primary').length, 3, 'audit history survives service restart');
} finally {
  store?.close();
  await rm(root, { recursive: true, force: true });
}
console.log('AFA durable owner-scoped tool audit store tests passed');
