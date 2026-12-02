import assert from 'node:assert/strict';
import { createRouterServer } from '../services/model-router/router.mjs';

const token = 'AFA-research-agent-test-service-token-minimum-32';
const crossrefPayload = {
  message: { items: [{
    title: ['Public scholarly result'],
    author: [{ given: 'Grace', family: 'Hopper' }],
    DOI: '10.5555/research.1',
    URL: 'https://doi.org/10.5555/research.1',
    abstract: '<p>Public abstract for the research tool.</p>'
  }] }
};
let crossrefCalls = 0;
const plannerReplies = [
  { message: { tool_calls: [{ function: { name: 'research.crossref.search', arguments: { query: 'engineering materials fatigue', limit: 3 } } }] } },
  { message: { content: 'Crossref returned a public scholarly result about materials fatigue.' } }
];
const server = createRouterServer({
  env: {
    AFA_ROUTER_TOKEN: token,
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
    OLLAMA_MODEL: 'research-test-model',
    AFA_AGENT_TOOL_PERMISSIONS: 'read,write,network'
  },
  fetchImpl: async (url, options) => {
    if (String(url).startsWith('https://api.crossref.org/works')) {
      crossrefCalls++;
      assert.equal(options.method, 'GET');
      return new Response(JSON.stringify(crossrefPayload), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(plannerReplies.shift()), { status: 200, headers: { 'content-type': 'application/json' } });
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
try {
  const capabilities = await fetch(base + '/v1/agent/capabilities', { headers });
  assert.equal(capabilities.status, 200);
  const capabilityData = await capabilities.json();
  assert.ok(capabilityData.permissions.includes('network'));
  assert.ok(capabilityData.tools.some(tool => tool.name === 'research.crossref.search' && tool.permission === 'network'));
  assert.ok(capabilityData.tools.some(tool => tool.name === 'research.arxiv.search' && tool.permission === 'network'));

  const created = await fetch(base + '/v1/tasks', {
    method: 'POST', headers,
    body: JSON.stringify({ prompt: 'Research engineering materials fatigue.', permissions: ['read', 'network'] })
  });
  assert.equal(created.status, 202);
  const { task } = await created.json();
  let current;
  for (let i = 0; i < 60; i++) {
    const response = await fetch(base + '/v1/tasks/' + task.id, { headers });
    current = (await response.json()).task;
    if (current.status === 'awaiting_approval') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(current.status, 'awaiting_approval');
  assert.equal(current.pendingApproval.permission, 'network');
  assert.equal(crossrefCalls, 0, 'network access does not begin before explicit approval');

  const approval = await fetch(base + '/v1/tasks/' + task.id + '/approvals/' + current.pendingApproval.id, {
    method: 'POST', headers, body: JSON.stringify({ approved: true })
  });
  assert.equal(approval.status, 200);
  for (let i = 0; i < 60; i++) {
    const response = await fetch(base + '/v1/tasks/' + task.id, { headers });
    current = (await response.json()).task;
    if (['completed', 'failed'].includes(current.status)) break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(current.status, 'completed');
  assert.match(current.result.content, /scholarly result/i);
  assert.equal(crossrefCalls, 1);
} finally {
  await new Promise(resolve => server.close(resolve));
}

{
  const disabledToken = 'AFA-network-disabled-test-token-minimum-32';
  const disabledServer = createRouterServer({
    env: { AFA_ROUTER_TOKEN: disabledToken },
    agentExecutor: async () => ({ content: 'unused' })
  });
  await new Promise(resolve => disabledServer.listen(0, '127.0.0.1', resolve));
  const disabledBase = 'http://127.0.0.1:' + disabledServer.address().port;
  const disabledHeaders = { authorization: 'Bearer ' + disabledToken, 'content-type': 'application/json' };
  try {
    const capabilities = await fetch(disabledBase + '/v1/agent/capabilities', { headers: disabledHeaders });
    const data = await capabilities.json();
    assert.equal(data.permissions.includes('network'), false, 'network permission is disabled by default');
    assert.equal(data.tools.some(tool => tool.name === 'research.crossref.search'), false);
    const denied = await fetch(disabledBase + '/v1/tasks', {
      method: 'POST', headers: disabledHeaders,
      body: JSON.stringify({ prompt: 'Try network research', permissions: ['read', 'network'] })
    });
    assert.equal(denied.status, 400, 'server rejects a network grant unless the operator enables it');
  } finally {
    await new Promise(resolve => disabledServer.close(resolve));
  }
}

console.log('AFA network research permission and approval integration tests passed');
