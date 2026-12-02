import assert from 'node:assert/strict';
import { createAgentOrchestrator } from '../services/agent-runtime/orchestrator.mjs';

const tools = [{ name: 'workspace.read', description: 'Read a text file.', permission: 'read',
  schema: { type: 'object', properties: { path: { type: 'string', maxLength: 200 } }, required: ['path'], additionalProperties: false } }];

{
  const calls = [];
  let step = 0;
  const execute = createAgentOrchestrator({
    tools,
    maxSteps: 4,
    maxToolCalls: 3,
    plan: async ({ history }) => {
      step++;
      if (step === 1) return { type: 'tool_calls', toolCalls: [{ id: 'call-1', name: 'workspace.read', arguments: { path: 'notes.txt' } }] };
      assert.equal(history.at(-1).type, 'tool_result');
      assert.equal(history.at(-1).toolCallId, 'call-1');
      assert.equal(history.at(-1).result, '"engineering note"');
      return { type: 'final', content: 'The note says: engineering note' };
    }
  });
  const result = await execute('Read notes.txt', {
    signal: new AbortController().signal,
    requestTool: async (name, input) => { calls.push({ name, input }); return 'engineering note'; }
  });
  assert.equal(result.content, 'The note says: engineering note');
  assert.equal(step, 2);
  assert.deepEqual(calls, [{ name: 'workspace.read', input: { path: 'notes.txt' } }]);
}

{
  const execute = createAgentOrchestrator({
    tools, plan: async () => ({ type: 'tool_calls', toolCalls: [{ id: 'bad', name: 'workspace.read', arguments: { path: 'x' }, extra: true }] })
  });
  await assert.rejects(execute('bad shape', { signal: new AbortController().signal, requestTool: async () => 'never' }), /protocol/i);
}

{
  const execute = createAgentOrchestrator({
    tools, plan: async () => ({ type: 'tool_calls', toolCalls: [
      { id: 'same', name: 'workspace.read', arguments: { path: 'a' } },
      { id: 'same', name: 'workspace.read', arguments: { path: 'b' } }
    ] })
  });
  await assert.rejects(execute('duplicate IDs', { signal: new AbortController().signal, requestTool: async () => 'never' }), /duplicate/i);
}

{
  let calls = 0;
  const execute = createAgentOrchestrator({
    tools, maxToolCalls: 1,
    plan: async () => ({ type: 'tool_calls', toolCalls: [
      { id: 'one', name: 'workspace.read', arguments: { path: 'a' } },
      { id: 'two', name: 'workspace.read', arguments: { path: 'b' } }
    ] })
  });
  await assert.rejects(execute('too many', { signal: new AbortController().signal, requestTool: async () => { calls++; return 'x'; } }), /budget|limit/i);
  assert.equal(calls, 0, 'the complete proposal is checked before any tool executes');
}

{
  let calls = 0;
  const execute = createAgentOrchestrator({
    tools, maxSteps: 3,
    plan: async ({ step }) => ({ type: 'tool_calls', toolCalls: [{ id: 'loop-' + step, name: 'workspace.read', arguments: { path: 'a' } }] })
  });
  await assert.rejects(execute('loop forever', { signal: new AbortController().signal, requestTool: async () => { calls++; return 'x'; } }), /step limit/i);
  assert.equal(calls, 2);
}

{
  const controller = new AbortController();
  controller.abort();
  const execute = createAgentOrchestrator({ tools, plan: async () => ({ type: 'final', content: 'should not run' }) });
  await assert.rejects(execute('cancelled', { signal: controller.signal, requestTool: async () => 'never' }), /cancel/i);
}


{
  const execute = createAgentOrchestrator({
    tools, maxSteps: 3,
    plan: async ({ history }) => history.length
      ? { type: 'final', content: 'received bounded result' }
      : { type: 'tool_calls', toolCalls: [{ id: 'large-result', name: 'workspace.read', arguments: { path: 'large.txt' } }] }
  });
  const result = await execute('bound result size', {
    signal: new AbortController().signal,
    requestTool: async () => 'x'.repeat(20_000)
  });
  assert.equal(result.content, 'received bounded result');
}


{
  let step = 0;
  const execute = createAgentOrchestrator({
    tools, maxSteps: 4,
    plan: async () => {
      step++;
      if (step === 1) return { type: 'tool_calls', toolCalls: [{ id: 'reused', name: 'workspace.read', arguments: { path: 'a' } }] };
      if (step === 2) return { type: 'tool_calls', toolCalls: [{ id: 'reused', name: 'workspace.read', arguments: { path: 'b' } }] };
      return { type: 'final', content: 'unexpected' };
    }
  });
  let calls = 0;
  await assert.rejects(execute('reused ID', {
    signal: new AbortController().signal,
    requestTool: async () => { calls++; return 'ok'; }
  }), /reused/i);
  assert.equal(calls, 1, 'a repeated call ID is rejected before its second execution');
}

console.log('AFA intelligence orchestrator protocol tests passed');
