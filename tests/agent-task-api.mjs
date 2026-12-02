import assert from 'node:assert/strict';
import { createRouterServer } from '../services/model-router/router.mjs';

const token = 'agent-runtime-test-router-token-minimum-32';
const server = createRouterServer({
  env: {
    AFA_ROUTER_TOKEN: token,
    AFA_PROVIDER_ORDER: 'ollama',
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
    OLLAMA_MODEL: 'test-model'
  },
  fetchImpl: async () => new Response(JSON.stringify({ message: { content: 'Agent task result' } }), {
    status: 200, headers: { 'content-type': 'application/json' }
  })
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const auth = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
try {
  const denied = await fetch(base + '/v1/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'unauthorized' }) });
  assert.equal(denied.status, 401);

  const created = await fetch(base + '/v1/tasks', {
    method: 'POST', headers: auth, body: JSON.stringify({ prompt: 'Run a bounded test task' })
  });
  assert.equal(created.status, 202);
  const { task } = await created.json();
  assert.ok(task.id);
  assert.equal(task.status, 'queued');

  const forbidden = await fetch(base + '/v1/tasks', {
    method: 'POST', headers: auth, body: JSON.stringify({ prompt: 'Do paid work', paidApproval: true })
  });
  assert.equal(forbidden.status, 400, 'agent tasks cannot elevate paid-provider approval');

  let current;
  for (let i = 0; i < 30; i++) {
    const response = await fetch(base + '/v1/tasks/' + task.id, { headers: auth });
    assert.equal(response.status, 200);
    current = (await response.json()).task;
    if (current.status === 'completed' || current.status === 'failed') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(current.status, 'completed');
  assert.equal(current.result.content, 'Agent task result');

  const list = await fetch(base + '/v1/tasks', { headers: auth });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).tasks.length, 1);

  for (let i = 0; i < 8; i++) {
    const extra = await fetch(base + '/v1/tasks', { method: 'POST', headers: auth, body: JSON.stringify({ prompt: 'queued task ' + i }) });
    assert.equal(extra.status, 202);
  }
  const throttled = await fetch(base + '/v1/tasks', { method: 'POST', headers: auth, body: JSON.stringify({ prompt: 'one too many' }) });
  assert.equal(throttled.status, 429, 'task creation is rate limited per client');

  const missing = await fetch(base + '/v1/tasks/00000000-0000-0000-0000-000000000000', { headers: auth });
  assert.equal(missing.status, 404);
} finally {
  await new Promise(resolve => server.close(resolve));
}
console.log('AFA agent task API security tests passed');
