import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { createServer } from 'node:http';
import { createRouterServer } from '../services/model-router/router.mjs';
import { createLocalGatewayServer } from '../services/local-gateway/server.mjs';

const password = 'AFA-local-e2e-owner-password';
const salt = randomBytes(16).toString('hex');
const passwordHash = 'scrypt$' + salt + '$' + scryptSync(password, salt, 32).toString('hex');
const token = randomBytes(32).toString('hex');
const portReservation = createServer();
await new Promise(resolve => portReservation.listen(0, '127.0.0.1', resolve));
const gatewayPort = portReservation.address().port;
await new Promise(resolve => portReservation.close(resolve));

const router = createRouterServer({
  env: {
    AFA_ROUTER_TOKEN: token,
    AFA_LOGIN_PASSWORD_HASH: passwordHash,
    AFA_ALLOWED_ORIGINS: 'http://127.0.0.1:' + gatewayPort,
    AFA_COOKIE_SECURE: 'false',
    AFA_PROVIDER_ORDER: 'ollama',
    AFA_AGENT_TOOL_PERMISSIONS: 'read'
  },
  agentExecutor: async prompt => ({ content: 'AFA local task completed: ' + prompt, provider: 'fixture', model: 'fixture' })
});
await new Promise(resolve => router.listen(0, '127.0.0.1', resolve));
const gateway = createLocalGatewayServer({
  routerOrigin: 'http://127.0.0.1:' + router.address().port
});
await new Promise(resolve => gateway.listen(gatewayPort, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + gatewayPort;
const headers = { origin: base, 'content-type': 'application/json' };
try {
  const login = await fetch(base + '/v1/session/login', {
    method: 'POST', headers, body: JSON.stringify({ password })
  });
  assert.equal(login.status, 200, 'browser login traverses the local same-origin gateway');
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.startsWith('afa_session='));

  const session = await fetch(base + '/v1/session', { headers: { origin: base, cookie } });
  assert.equal(session.status, 200);

  const created = await fetch(base + '/v1/tasks', {
    method: 'POST', headers: { ...headers, cookie },
    body: JSON.stringify({ prompt: 'verify local task execution', permissions: ['read'] })
  });
  assert.equal(created.status, 202);
  const { task } = await created.json();
  let current;
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(base + '/v1/tasks/' + task.id, { headers: { origin: base, cookie } });
    assert.equal(response.status, 200);
    current = (await response.json()).task;
    if (['completed', 'failed'].includes(current.status)) break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(current.status, 'completed');
  assert.equal(current.result.content, 'AFA local task completed: verify local task execution');
} finally {
  await new Promise(resolve => gateway.close(resolve));
  await new Promise(resolve => router.close(resolve));
}
console.log('AFA local gateway to authenticated router end-to-end tests passed');
