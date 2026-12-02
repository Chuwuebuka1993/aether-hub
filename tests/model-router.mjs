import assert from 'node:assert/strict';
import { createRouterServer, probeProviderHealth, routeChat, safeProviderSummary } from '../services/model-router/router.mjs';

const token = 'test-router-token-with-at-least-32-characters';
const baseEnv = {
  AFA_ROUTER_TOKEN: token,
  AFA_PROVIDER_ORDER: 'ollama,gemini,deepseek',
  OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
  OLLAMA_MODEL: 'qwen2.5:0.5b',
  GEMINI_API_KEY: 'gemini-secret-never-return-this',
  GEMINI_MODEL: 'gemini-2.5-flash',
  DEEPSEEK_API_KEY: 'deepseek-secret-never-return-this',
  DEEPSEEK_MODEL: 'deepseek-chat',
  AFA_ALLOW_PAID: 'false'
};
const messages = [{ role: 'user', content: 'Explain tensile stress briefly.' }];

{
  const calls = [];
  const result = await routeChat({ messages, paidApproval: false }, {
    env: baseEnv,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response(JSON.stringify({ message: { content: 'Local answer' } }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
  });
  assert.equal(result.provider, 'ollama');
  assert.equal(result.content, 'Local answer');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/api\/chat$/);
  assert.equal(calls[0].options.headers.Authorization, undefined);
  assert.equal(JSON.stringify(result).includes('gemini-secret'), false);
}

{
  let calls = 0;
  await assert.rejects(() => routeChat({ messages, paidApproval: false }, {
    env: { ...baseEnv, AFA_ENABLE_OLLAMA: 'false' },
    fetchImpl: async () => { calls++; throw new Error('must not call remote'); }
  }), /No eligible provider|not enabled/i);
  assert.equal(calls, 0, 'remote providers are never called without per-request approval');
}

{
  const calls = [];
  const result = await routeChat({ messages, paidApproval: true }, {
    env: { ...baseEnv, AFA_ALLOW_PAID: 'true' },
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).includes('11434')) return new Response('offline', { status: 503 });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Gemini answer' }] } }] }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
  });
  assert.equal(result.provider, 'gemini');
  assert.equal(result.content, 'Gemini answer');
  assert.equal(calls.length, 2, 'failed local provider falls through to approved remote provider');
  assert.equal(calls[1].options.headers['x-goog-api-key'], baseEnv.GEMINI_API_KEY);
  assert.equal(JSON.stringify(result).includes(baseEnv.GEMINI_API_KEY), false);
}

{
  const result = await routeChat({ messages, paidApproval: true }, {
    env: { ...baseEnv, AFA_ENABLE_OLLAMA: 'false', AFA_ALLOW_PAID: 'true', AFA_PROVIDER_ORDER: 'deepseek' },
    fetchImpl: async (url, options) => {
      assert.match(String(url), /api\.deepseek\.com\/chat\/completions$/);
      assert.equal(options.headers.authorization, 'Bearer ' + baseEnv.DEEPSEEK_API_KEY);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'DeepSeek answer' } }] }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
  });
  assert.equal(result.provider, 'deepseek');
  assert.equal(result.content, 'DeepSeek answer');
}

{
  await assert.rejects(() => routeChat({ messages: [{ role: 'tool', content: 'invalid' }] }, {
    env: baseEnv, fetchImpl: async () => { throw new Error('must not call provider'); }
  }), error => error.status === 400);
}

{
  let calls = 0;
  await assert.rejects(() => routeChat({ messages, paidApproval: true }, {
    env: { ...baseEnv, AFA_ENABLE_OLLAMA: 'false' },
    fetchImpl: async () => { calls++; throw new Error('must not call'); }
  }), /server enablement|disabled|not enabled/i);
  assert.equal(calls, 0, 'client approval cannot override server-side paid-provider disablement');
}

{
  const calls = [];
  const health = await probeProviderHealth({ ...baseEnv, AFA_ALLOW_PAID: 'true' }, async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ models: [] }), { status: 200 });
  });
  assert.equal(health.find(item => item.id === 'ollama').health, 'reachable');
  assert.equal(health.find(item => item.id === 'gemini').health, 'configured-not-probed');
  assert.equal(health.find(item => item.id === 'deepseek').health, 'configured-not-probed');
  assert.equal(calls.length, 1, 'health checks do not send remote requests that may incur charges');
  assert.match(calls[0].url, /\/api\/tags$/);
}

{
  const summary = safeProviderSummary(baseEnv);
  assert.equal(summary.find(item => item.id === 'gemini').configured, true);
  assert.equal(summary.find(item => item.id === 'ollama').configured, true);
  assert.equal(JSON.stringify(summary).includes('gemini-secret'), false);
  assert.equal(JSON.stringify(summary).includes('deepseek-secret'), false);
}

{
  const server = createRouterServer({ env: baseEnv, fetchImpl: async () => new Response('{}') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    const health = await fetch(origin + '/health');
    assert.equal(health.status, 200);
    const denied = await fetch(origin + '/v1/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages })
    });
    assert.equal(denied.status, 401);
    const healthDenied = await fetch(origin + '/v1/providers/health');
    assert.equal(healthDenied.status, 401);
    const providerHealth = await fetch(origin + '/v1/providers/health', {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(providerHealth.status, 200);
    const accepted = await fetch(origin + '/v1/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ messages })
    });
    assert.notEqual(accepted.status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

{
  const server = createRouterServer({ env: { ...baseEnv, AFA_ALLOWED_ORIGINS: 'https://hub.example' } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/health`, {
      headers: { origin: 'https://attacker.example' }
    });
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

console.log('AFA model-router security and adapter tests passed');
