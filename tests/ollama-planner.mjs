import assert from 'node:assert/strict';
import { createOllamaToolPlanner } from '../services/agent-runtime/ollama-planner.mjs';

const tools = [{
  name: 'workspace.read', description: 'Read a text file.', permission: 'read',
  schema: { type: 'object', properties: { path: { type: 'string', maxLength: 200 } }, required: ['path'], additionalProperties: false }
}];
const signal = new AbortController().signal;

{
  const requests = [];
  const replies = [
    { message: { tool_calls: [{ function: { name: 'workspace.read', arguments: { path: 'docs/a.txt' } } }] } },
    { message: { content: 'The document is ready.' } }
  ];
  const planner = createOllamaToolPlanner({
    baseUrl: 'http://127.0.0.1:11434/', model: 'qwen-test',
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), body: JSON.parse(options.body), signal: options.signal });
      return new Response(JSON.stringify(replies.shift()), { status: 200, headers: { 'content-type': 'application/json' } });
    }
  });
  const first = await planner({ prompt: 'Read a file', history: [], tools, step: 1, signal });
  assert.deepEqual(first, { type: 'tool_calls', toolCalls: [
    { id: 'ollama-1-0', name: 'workspace.read', arguments: { path: 'docs/a.txt' } }
  ] });
  const second = await planner({
    prompt: 'Read a file',
    history: [
      { type: 'assistant_tool_calls', toolCalls: first.toolCalls },
      { type: 'tool_result', toolCallId: first.toolCalls[0].id, name: 'workspace.read', result: '"contents"' }
    ],
    tools, step: 2, signal
  });
  assert.deepEqual(second, { type: 'final', content: 'The document is ready.' });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(requests[0].body.tools[0].function.name, 'workspace.read');
  assert.deepEqual(requests[1].body.messages.at(-1), { role: 'tool', tool_name: 'workspace.read', content: '"contents"' });
}

{
  const planner = createOllamaToolPlanner({
    fetchImpl: async () => new Response(JSON.stringify({
      message: { tool_calls: [{ function: { name: 'workspace.read', arguments: '{invalid' } }] }
    }), { status: 200 })
  });
  await assert.rejects(planner({ prompt: 'bad args', history: [], tools, step: 1, signal }), /malformed tool arguments/i);
}

{
  const planner = createOllamaToolPlanner({
    fetchImpl: async () => new Response(JSON.stringify({ message: { content: '' } }), { status: 200 })
  });
  await assert.rejects(planner({ prompt: 'empty', history: [], tools, step: 1, signal }), /did not return/i);
}

{
  const planner = createOllamaToolPlanner({
    fetchImpl: async () => new Response('x'.repeat(128 * 1024 + 1), { status: 200 })
  });
  await assert.rejects(planner({ prompt: 'oversized', history: [], tools, step: 1, signal }), /size limit/i);
}

console.log('AFA Ollama structured tool planner adapter tests passed');
