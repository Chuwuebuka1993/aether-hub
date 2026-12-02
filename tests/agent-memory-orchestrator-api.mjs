import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRouterServer } from '../services/model-router/router.mjs';
import { createSqliteMemoryStore } from '../services/agent-runtime/memory-store.mjs';

const dir = mkdtempSync(join(tmpdir(), 'afa-memory-agent-'));
const memoryStore = createSqliteMemoryStore({ filename: join(dir, 'memory.sqlite') });
memoryStore.create({
  ownerId: 'service:token',
  title: 'AFA local-first architecture',
  content: 'AFA uses a local-first model router and durable SQLite task storage.',
  tags: ['AFA', 'architecture']
});
const token = 'AFA-memory-agent-test-service-token-minimum-32';
const replies = [
  { message: { tool_calls: [{ function: { name: 'memory.search', arguments: { query: 'local-first', limit: 5 } } }] } },
  { message: { content: 'AFA memory confirms the local-first architecture.' } }
];
const requests = [];
const server = createRouterServer({
  memoryStore,
  env: {
    AFA_ROUTER_TOKEN: token,
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
    OLLAMA_MODEL: 'memory-test-model',
    AFA_AGENT_MAX_STEPS: '4'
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
  const created = await fetch(base + '/v1/tasks', {
    method: 'POST', headers, body: JSON.stringify({ prompt: 'Search AFA memory for the local-first decision.' })
  });
  assert.equal(created.status, 202);
  const { task } = await created.json();
  let current;
  for (let i = 0; i < 60; i++) {
    const response = await fetch(base + '/v1/tasks/' + task.id, { headers });
    current = (await response.json()).task;
    if (['completed', 'failed'].includes(current.status)) break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(current.status, 'completed');
  assert.match(current.result.content, /local-first architecture/i);
  assert.ok(requests[0].body.tools.some(tool => tool.function.name === 'memory.search'),
    'AFA Memory tools are included in the model planner tool catalogue');
  const toolResult = requests[1].body.messages.at(-1);
  assert.equal(toolResult.role, 'tool');
  assert.equal(toolResult.tool_name, 'memory.search');
  assert.match(toolResult.content, /AFA local-first architecture/);
} finally {
  await new Promise(resolve => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
}
console.log('AFA agent-to-memory end-to-end integration tests passed');
