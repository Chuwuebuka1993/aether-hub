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
  runtime.create({ prompt: 'one' });
  runtime.create({ prompt: 'two' });
  assert.throws(() => runtime.create({ prompt: 'three' }), /capacity/i);
  await runtime.waitForIdle();
  assert.equal(runtime.list().length, 2);
  const third = runtime.create({ prompt: 'three after completion' });
  await runtime.waitForIdle();
  assert.equal(runtime.get('' + 'nonexistent'), null);
  assert.equal(runtime.list().length, 2, 'oldest terminal task is pruned to keep retention bounded');
  assert.equal(runtime.get(firstTaskId), null);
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

console.log('AFA agent runtime lifecycle tests passed');
