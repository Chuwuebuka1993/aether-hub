import assert from 'node:assert/strict';
import { createRouterServer } from '../services/model-router/router.mjs';

const token = 'agent-runtime-test-router-token-minimum-32';
const toolRegistry = {
  preview(name, input) {
    assert.equal(name, 'workspace.write');
    return { name, permission: 'write', summary: 'Write ' + input.path + ' (' + input.content.length + ' characters)' };
  },
  async invoke(name, input, context) {
    return { path: input.path, bytes: input.content.length, approved: context.approvals.includes(name) };
  }
};
const server = createRouterServer({
  toolRegistry,
  agentExecutor: async (prompt, context) => {
    if (prompt.startsWith('tool:')) {
      const outcome = await context.requestTool('workspace.write', { path: 'reports/result.txt', content: 'confidential payload' });
      return { content: 'Tool result: ' + outcome.path, provider: 'test', model: 'tool-fixture' };
    }
    return { content: 'Agent task result', provider: 'test', model: 'task-fixture' };
  },
  env: {
    AFA_ROUTER_TOKEN: token,
    AFA_PROVIDER_ORDER: 'ollama',
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
    OLLAMA_MODEL: 'test-model',
    AFA_AGENT_TOOL_PERMISSIONS: 'read,write'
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

  const permissionDenied = await fetch(base + '/v1/tasks', {
    method: 'POST', headers: auth, body: JSON.stringify({ prompt: 'Request network access', permissions: ['network'] })
  });
  assert.equal(permissionDenied.status, 400, 'tasks cannot request permissions disabled by server policy');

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


  const toolTaskResponse = await fetch(base + '/v1/tasks', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ prompt: 'tool: approval required', permissions: ['write'] })
  });
  assert.equal(toolTaskResponse.status, 202);
  const toolTask = (await toolTaskResponse.json()).task;
  let pending;
  for (let i = 0; i < 30; i++) {
    const response = await fetch(base + '/v1/tasks/' + toolTask.id, { headers: auth });
    pending = (await response.json()).task;
    if (pending.status === 'awaiting_approval') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(pending.status, 'awaiting_approval');
  assert.equal(pending.pendingApproval.tool, 'workspace.write');
  assert.ok(pending.pendingApproval.summary.includes('reports/result.txt'));
  assert.equal(JSON.stringify(pending).includes('confidential payload'), false, 'approval response must not expose tool input content');
  const malformedApproval = await fetch(base + '/v1/tasks/' + toolTask.id + '/approvals/' + pending.pendingApproval.id, {
    method: 'POST', headers: auth, body: JSON.stringify({ approved: true, extra: true })
  });
  assert.equal(malformedApproval.status, 400);
  const approved = await fetch(base + '/v1/tasks/' + toolTask.id + '/approvals/' + pending.pendingApproval.id, {
    method: 'POST', headers: auth, body: JSON.stringify({ approved: true })
  });
  assert.equal(approved.status, 200);
  let approvedTask;
  for (let i = 0; i < 30; i++) {
    const response = await fetch(base + '/v1/tasks/' + toolTask.id, { headers: auth });
    approvedTask = (await response.json()).task;
    if (approvedTask.status === 'completed' || approvedTask.status === 'failed') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(approvedTask.status, 'completed');
  assert.equal(approvedTask.result.content, 'Tool result: reports/result.txt');

  const deniedToolTaskResponse = await fetch(base + '/v1/tasks', {
    method: 'POST', headers: auth,
    body: JSON.stringify({ prompt: 'tool: deny approval', permissions: ['write'] })
  });
  const deniedToolTask = (await deniedToolTaskResponse.json()).task;
  let deniedPending;
  for (let i = 0; i < 30; i++) {
    const response = await fetch(base + '/v1/tasks/' + deniedToolTask.id, { headers: auth });
    deniedPending = (await response.json()).task;
    if (deniedPending.status === 'awaiting_approval') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const deniedApproval = await fetch(base + '/v1/tasks/' + deniedToolTask.id + '/approvals/' + deniedPending.pendingApproval.id, {
    method: 'POST', headers: auth, body: JSON.stringify({ approved: false })
  });
  assert.equal(deniedApproval.status, 200);
  let deniedFinal;
  for (let i = 0; i < 30; i++) {
    const response = await fetch(base + '/v1/tasks/' + deniedToolTask.id, { headers: auth });
    deniedFinal = (await response.json()).task;
    if (deniedFinal.status === 'failed' || deniedFinal.status === 'completed') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(deniedFinal.status, 'failed', 'denied tools must not execute');

  const list = await fetch(base + '/v1/tasks', { headers: auth });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).tasks.length, 3, 'completed, approved and denied tasks remain visible');

  for (let i = 0; i < 7; i++) {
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
