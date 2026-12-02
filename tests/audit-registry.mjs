import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteAuditStore } from '../services/agent-runtime/audit-store.mjs';
import { createToolRegistry } from '../services/tool-runtime/registry.mjs';

const root = await mkdtemp(join(tmpdir(), 'afa-audit-registry-'));
const auditStore = createSqliteAuditStore({ filename: join(root, 'audit.sqlite') });
auditStore.append({ ownerId: 'account:primary', tool: 'workspace.write', permission: 'write', outcome: 'denied', taskId: 'manual', at: new Date().toISOString(), detail: 'Permission not granted.' });
let executions = 0;
let observedAuditEvent;
const registry = createToolRegistry({ auditStore, onAudit: event => { observedAuditEvent = event; } });
registry.register({
  name: 'workspace.write',
  description: 'Write a test file.',
  permission: 'write',
  schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
  handler: async () => { executions++; return { ok: true }; }
});
try {
  await assert.rejects(registry.invoke('workspace.write', { path: 'a.txt' }, {
    ownerId: 'account:primary', taskId: 'task-denied', permissions: ['read']
  }), /permission/i);
  assert.equal(observedAuditEvent.ownerId, 'account:primary');
  assert.equal(observedAuditEvent.permission, 'write');
  assert.equal(observedAuditEvent.outcome, 'denied');
  const result = await registry.invoke('workspace.write', { path: 'a.txt' }, {
    ownerId: 'account:primary', taskId: 'task-1', permissions: ['write'], approvals: ['workspace.write']
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(executions, 1);
  const events = auditStore.list('account:primary', { taskId: 'task-1' });
  assert.deepEqual(events.map(event => event.outcome).reverse(), ['started', 'succeeded']);
  assert.equal(events[0].permission, 'write');
  assert.equal(events.some(event => 'input' in event), false);
  assert.equal(auditStore.list('account:other').length, 0);

  let unsafeExecutions = 0;
  const brokenAudit = createToolRegistry({ auditStore: { append: () => { throw new Error('disk full'); } } });
  brokenAudit.register({
    name: 'workspace.write',
    description: 'Write a test file.',
    permission: 'write',
    schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    handler: async () => { unsafeExecutions++; return 'written'; }
  });
  await assert.rejects(brokenAudit.invoke('workspace.write', { path: 'b.txt' }, {
    ownerId: 'account:primary', taskId: 'task-fail', permissions: ['write'], approvals: ['workspace.write']
  }), /audit/i);
  assert.equal(unsafeExecutions, 0, 'tool execution fails closed if the durable start record cannot be written');
} finally {
  auditStore.close();
  await rm(root, { recursive: true, force: true });
}
console.log('AFA tool registry durable audit integration tests passed');
