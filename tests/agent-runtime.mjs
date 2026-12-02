import assert from 'node:assert/strict';
import { createAgentRuntime } from '../services/agent-runtime/runtime.mjs';

const pause = () => new Promise(resolve => setTimeout(resolve, 0));

{
  const runtime = createAgentRuntime({ executor: async prompt => ({ content: 'Completed: ' + prompt, provider: 'ollama', model: 'test' }) });
  const task = runtime.create({ prompt: 'Calculate 2 + 2' });
  assert.equal(task.status, 'queued');
  await runtime.waitForIdle();
  const completed = runtime.get(task.id);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.result.content, 'Completed: Calculate 2 + 2');
  assert.ok(completed.completedAt);
  assert.ok(completed.events.some(event => event.type === 'task.completed'));
}

{
  const runtime = createAgentRuntime({ executor: async () => ({ content: 'ok' }) });
  assert.throws(() => runtime.create({ prompt: '' }), /prompt/i);
  assert.throws(() => runtime.create({ prompt: 'x'.repeat(12001) }), /prompt/i);
  assert.throws(() => runtime.create({ prompt: 'valid', paidApproval: true }), /prompt/i);
  assert.throws(() => runtime.create({ prompt: 'valid', permissions: ['write'] }), /permissions/i);
}

{
  let release;
  let executionSignal;
  const runtime = createAgentRuntime({
    concurrency: 1,
    executor: (_prompt, { signal }) => new Promise(resolve => { release = resolve; executionSignal = signal; })
  });
  const first = runtime.create({ prompt: 'first' });
  const second = runtime.create({ prompt: 'second' });
  await pause();
  assert.equal(runtime.get(first.id).status, 'running');
  assert.equal(second.status, 'queued');
  assert.equal(runtime.cancel(second.id).status, 'cancelled');
  assert.equal(runtime.cancel(first.id).status, 'cancelling');
  await pause();
  assert.equal(executionSignal.aborted, true, 'cancellation aborts the active provider signal');
  release({ content: 'late result' });
  await runtime.waitForIdle();
  assert.equal(runtime.get(first.id).status, 'cancelled');
  assert.equal(runtime.get(first.id).result, null, 'cancelled tasks must not publish late results');
}

{
  const runtime = createAgentRuntime({ maxTasks: 2, executor: async prompt => ({ content: prompt }) });
  const first = runtime.create({ prompt: 'one' });
  runtime.create({ prompt: 'two' });
  assert.throws(() => runtime.create({ prompt: 'three' }), /capacity/i);
  await runtime.waitForIdle();
  assert.equal(runtime.list().length, 2);
  runtime.create({ prompt: 'three after completion' });
  await runtime.waitForIdle();
  assert.equal(runtime.list().length, 2, 'oldest terminal task is pruned to keep retention bounded');
  assert.equal(runtime.get(first.id), null);
}

{
  const runtime = createAgentRuntime({ executor: async () => { throw new Error('secret provider response'); } });
  const task = runtime.create({ prompt: 'trigger failure' });
  await runtime.waitForIdle();
  const failed = runtime.get(task.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Task execution failed.');
  assert.equal(JSON.stringify(failed).includes('secret provider response'), false);
}


{
  const calls = [];
  const toolRegistry = {
    preview(name, input) {
      if (name !== 'workspace.write') throw new Error('Unknown tool');
      return { name, permission: 'write', summary: 'Write ' + input.path + ' (' + input.content.length + ' characters)' };
    },
    async invoke(name, input, context) {
      calls.push({ name, input, context });
      return { path: input.path, bytes: input.content.length };
    }
  };
  let requestTool;
  const runtime = createAgentRuntime({
    toolRegistry,
    permissions: ['read', 'write'],
    executor: async (_prompt, context) => {
      requestTool = context.requestTool;
      const result = await requestTool('workspace.write', { path: 'notes/test.txt', content: 'private file contents' });
      return { content: 'Tool completed: ' + result.path };
    }
  });
  const task = runtime.create({ prompt: 'Write a note', permissions: ['read', 'write'] });
  await pause();
  let current = runtime.get(task.id);
  assert.equal(current.status, 'awaiting_approval');
  assert.equal(current.pendingApproval.tool, 'workspace.write');
  assert.equal(current.pendingApproval.permission, 'write');
  assert.ok(current.pendingApproval.summary.includes('notes/test.txt'));
  assert.equal(JSON.stringify(current).includes('private file contents'), false, 'approval preview never exposes file contents');
  assert.equal(calls.length, 0, 'tool cannot run before approval');
  assert.equal(runtime.approveTool(task.id, 'wrong-approval-id', true), null);
  const approved = runtime.approveTool(task.id, current.pendingApproval.id, true);
  assert.equal(approved.status, 'running');
  await runtime.waitForIdle();
  current = runtime.get(task.id);
  assert.equal(current.status, 'completed');
  assert.equal(current.result.content, 'Tool completed: notes/test.txt');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].context.permissions, ['read', 'write']);
  assert.deepEqual(calls[0].context.approvals, ['workspace.write']);
}

{
  const toolRegistry = {
    preview: () => ({ name: 'workspace.write', permission: 'write', summary: 'Write a file' }),
    invoke: async () => { throw new Error('must not run'); }
  };
  const runtime = createAgentRuntime({
    toolRegistry,
    permissions: ['read'],
    executor: async (_prompt, context) => {
      await context.requestTool('workspace.write', { path: 'x', content: 'y' });
      return { content: 'unexpected' };
    }
  });
  const task = runtime.create({ prompt: 'Attempt ungranted write' });
  await runtime.waitForIdle();
  assert.equal(runtime.get(task.id).status, 'failed', 'ungranted permissions must fail closed');
  assert.equal(runtime.get(task.id).pendingApproval, null);
}

{
  const toolRegistry = {
    preview: () => ({ name: 'workspace.write', permission: 'write', summary: 'Write a file' }),
    invoke: async () => { throw new Error('must not run'); }
  };
  const runtime = createAgentRuntime({
    toolRegistry,
    permissions: ['write'],
    executor: async (_prompt, context) => {
      await context.requestTool('workspace.write', { path: 'x', content: 'y' });
      return { content: 'unexpected' };
    }
  });
  const task = runtime.create({ prompt: 'Reject a write', permissions: ['write'] });
  await pause();
  const approval = runtime.get(task.id).pendingApproval;
  assert.ok(approval);
  assert.equal(runtime.approveTool(task.id, approval.id, false).status, 'running');
  await runtime.waitForIdle();
  assert.equal(runtime.get(task.id).status, 'failed', 'denied tools cannot be invoked');
}


{
  const toolRegistry = {
    preview: () => ({ name: 'workspace.write', permission: 'write', summary: 'Write a file' }),
    invoke: async () => ({ ok: true })
  };
  const runtime = createAgentRuntime({
    toolRegistry, permissions: ['write'], approvalTimeoutMs: 20,
    executor: async (_prompt, context) => {
      await context.requestTool('workspace.write', { path: 'x', content: 'y' });
      return { content: 'unexpected' };
    }
  });
  const task = runtime.create({ prompt: 'Approval timeout', permissions: ['write'] });
  await runtime.waitForIdle();
  const expired = runtime.get(task.id);
  assert.equal(expired.status, 'failed');
  assert.equal(expired.pendingApproval, null);
  assert.ok(expired.events.some(event => event.type === 'tool.approval_expired'));
}

console.log('AFA agent runtime lifecycle tests passed');
