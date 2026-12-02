import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteTaskStore } from '../services/agent-runtime/task-store.mjs';
import { createAgentRuntime } from '../services/agent-runtime/runtime.mjs';

const dir = mkdtempSync(join(tmpdir(), 'afa-runtime-persistence-'));
const filename = join(dir, 'state', 'tasks.sqlite');
const executor = async prompt => ({ content: 'completed: ' + prompt });
try {
  const firstStore = createSqliteTaskStore({ filename });
  const first = createAgentRuntime({ executor, store: firstStore });
  const created = first.create({ prompt: 'private task' }, 'account:one');
  await first.waitForIdle();
  assert.equal(first.get(created.id, 'account:one').status, 'completed');
  assert.equal(first.get(created.id, 'account:two'), null, 'another owner cannot read this task');
  assert.deepEqual(first.list('account:two'), [], 'another owner cannot list this task');
  first.close();

  const secondStore = createSqliteTaskStore({ filename });
  const second = createAgentRuntime({ executor, store: secondStore });
  assert.equal(second.get(created.id, 'account:one').result.content, 'completed: private task',
    'completed task result survives runtime recreation');
  assert.equal(second.get(created.id, 'account:two'), null);
  second.close();

  const recoveryStore = createSqliteTaskStore({ filename });
  recoveryStore.save({
    id: 'interrupted-task', ownerId: 'account:one', prompt: 'do not replay writes',
    status: 'awaiting_approval', createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(), startedAt: new Date().toISOString(),
    completedAt: null, result: null, error: null,
    pendingApproval: { id: 'old-approval', tool: 'workspace.write', permission: 'write', summary: 'old approval' },
    permissions: ['write'], events: []
  });
  let replayCount = 0;
  const recovered = createAgentRuntime({
    executor: async () => { replayCount++; return { content: 'must not run' }; },
    store: recoveryStore
  });
  const interrupted = recovered.get('interrupted-task', 'account:one');
  assert.equal(interrupted.status, 'failed', 'in-flight tasks are failed safely after restart');
  assert.equal(interrupted.pendingApproval, null, 'stale approvals are invalidated');
  assert.match(interrupted.error, /not replayed/i);
  assert.equal(recovered.get('interrupted-task', 'account:two'), null);
  await recovered.waitForIdle();
  assert.equal(replayCount, 0, 'in-flight tool actions are never replayed automatically');
  recovered.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('AFA agent runtime persistence and owner isolation tests passed');
