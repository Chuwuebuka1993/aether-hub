import assert from 'node:assert/strict';
import { createRouterServer } from '../services/model-router/router.mjs';
import { createToolRegistry } from '../services/tool-runtime/registry.mjs';

const token = 'agent-orchestrator-api-test-token-minimum-32';
const registry = createToolRegistry();
const invoked = [];
registry.register({
  name: 'notes.read',
  description: 'Read an engineering note.',
  permission: 'read',
  schema: { type: 'object', properties: { path: { type: 'string', maxLength: 100 } }, required: ['path'], additionalProperties: false },
  handler: async input => {
    invoked.push(input.path);
    return 'AFA engineering note';
  }
});
const requests = [];
const replies = [
  { message: { tool_calls: [{ function: { name: 'notes.read', arguments: { path: 'design.txt' } } }] } },
  { message: { content: 'The note contains AFA engineering note.' } }
];
const server = createRouterServer({
  toolRegistry: registry,
  env: {
    AFA_ROUTER_TOKEN: token,
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
    OLLAMA_MODEL: 'local-tool-model',
    AFA_PROVIDER_ORDER: 'ollama',
    AFA_AGENT_MAX_STEPS: '4',
    AFA_AGENT_MAX_TOOL_CALLS: '3'
  },
  fetchImpl: async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(JSON.stringify(replies.shift()), { status: 200, headers: { 'content-type': 'application/json' } });
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
try {
  const response = await fetch(base + '/v1/tasks', {
    method: 'POST', headers, body: JSON.stringify({ prompt: 'Read design.txt' })
  });
  assert.equal(response.status, 202);
  const { task } = await response.json();
  let current;
  for (let i = 0; i < 60; i++) {
    const status = await fetch(base + '/v1/tasks/' + task.id, { headers });
    current = (await status.json()).task;
    if (['completed', 'failed'].includes(current.status)) break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(current.status, 'completed');
  assert.equal(current.result.content, 'The note contains AFA engineering note.');
  assert.deepEqual(invoked, ['design.txt']);
  for (const event of ['agent.plan.started', 'agent.plan.accepted', 'agent.tool.proposed', 'agent.tool.result', 'agent.plan.completed']) {
    assert.ok(current.events.some(item => item.type === event), 'task event history records ' + event);
  }
  assert.equal(JSON.stringify(current.events).includes('design.txt'), false, 'planner audit events do not expose tool arguments');
  assert.equal(requests.length, 2, 'the planner is called once to request a tool and once to produce the final response');
  assert.equal(requests[0].body.tools[0].function.name, 'notes.read');
  assert.deepEqual(requests[1].body.messages.at(-1), {
    role: 'tool', tool_name: 'notes.read', content: '"AFA engineering note"'
  });
  assert.equal(JSON.stringify(current).includes(token), false);
} finally {
  await new Promise(resolve => server.close(resolve));
}
console.log('AFA orchestrator task API integration tests passed');
