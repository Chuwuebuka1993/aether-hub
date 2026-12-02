import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { createRouterServer } from '../services/model-router/router.mjs';

const password = 'AFA-owner-isolation-test-password';
const salt = randomBytes(16).toString('hex');
const hash = scryptSync(password, salt, 32).toString('hex');
const token = 'AFA-owner-isolation-service-token-minimum-32';
const origin = 'https://afa.example';
const server = createRouterServer({
  env: {
    AFA_ROUTER_TOKEN: token,
    AFA_LOGIN_PASSWORD_HASH: 'scrypt$' + salt + '$' + hash,
    AFA_ALLOWED_ORIGINS: origin,
    AFA_COOKIE_SECURE: 'true',
    AFA_PROVIDER_ORDER: 'ollama'
  },
  agentExecutor: async prompt => ({ content: 'done: ' + prompt })
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const originHeaders = { origin, 'content-type': 'application/json' };
async function login() {
  const response = await fetch(base + '/v1/session/login', {
    method: 'POST', headers: originHeaders, body: JSON.stringify({ password })
  });
  assert.equal(response.status, 200);
  return (response.headers.get('set-cookie') || '').split(';')[0];
}
async function createTask(headers, prompt) {
  const response = await fetch(base + '/v1/tasks', {
    method: 'POST', headers, body: JSON.stringify({ prompt })
  });
  assert.equal(response.status, 202);
  return (await response.json()).task;
}
try {
  const cookieA = await login();
  const cookieB = await login();
  const cookieHeaders = { ...originHeaders, cookie: cookieA };
  const accountTask = await createTask(cookieHeaders, 'account-owned');
  const serviceHeaders = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const serviceTask = await createTask(serviceHeaders, 'service-owned');

  const serviceCannotReadAccountTask = await fetch(base + '/v1/tasks/' + accountTask.id, { headers: serviceHeaders });
  assert.equal(serviceCannotReadAccountTask.status, 404);
  const accountCannotReadServiceTask = await fetch(base + '/v1/tasks/' + serviceTask.id, { headers: cookieHeaders });
  assert.equal(accountCannotReadServiceTask.status, 404);

  const accountList = await fetch(base + '/v1/tasks', { headers: cookieHeaders });
  assert.deepEqual((await accountList.json()).tasks.map(task => task.id), [accountTask.id]);
  const serviceList = await fetch(base + '/v1/tasks', { headers: serviceHeaders });
  assert.deepEqual((await serviceList.json()).tasks.map(task => task.id), [serviceTask.id]);

  const secondSessionHeaders = { ...originHeaders, cookie: cookieB };
  const sameAccount = await fetch(base + '/v1/tasks/' + accountTask.id, { headers: secondSessionHeaders });
  assert.equal(sameAccount.status, 200, 'new login sessions retain the same account task ownership');
} finally {
  await new Promise(resolve => server.close(resolve));
}
console.log('AFA task API principal isolation tests passed');
