import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteAuditStore } from '../services/agent-runtime/audit-store.mjs';
import { createRouterServer } from '../services/model-router/router.mjs';

const root = await mkdtemp(join(tmpdir(), 'afa-audit-api-'));
const auditStore = createSqliteAuditStore({ filename: join(root, 'audit.sqlite') });
const password = 'AFA-audit-api-owner-password';
const salt = randomBytes(16).toString('hex');
const passwordHash = 'scrypt$' + salt + '$' + scryptSync(password, salt, 32).toString('hex');
const token = randomBytes(32).toString('hex');
const origin = 'https://afa.example';
auditStore.append({
  ownerId: 'account:primary', tool: 'workspace.write', permission: 'write',
  outcome: 'succeeded', taskId: 'task-owner', at: new Date().toISOString(), detail: null
});
auditStore.append({
  ownerId: 'service:token', tool: 'workspace.read', permission: 'read',
  outcome: 'succeeded', taskId: 'task-service', at: new Date().toISOString(), detail: null
});
const server = createRouterServer({
  env: {
    AFA_ROUTER_TOKEN: token,
    AFA_LOGIN_PASSWORD_HASH: passwordHash,
    AFA_ALLOWED_ORIGINS: origin,
    AFA_COOKIE_SECURE: 'false'
  },
  auditStore,
  agentExecutor: async prompt => ({ content: 'done: ' + prompt })
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const headers = { origin, 'content-type': 'application/json' };
try {
  const unauthenticated = await fetch(base + '/v1/audit', { headers: { origin } });
  assert.equal(unauthenticated.status, 401);
  const serviceToken = await fetch(base + '/v1/audit', { headers: { authorization: 'Bearer ' + token } });
  assert.equal(serviceToken.status, 403, 'service tokens cannot inspect owner audit history');

  const login = await fetch(base + '/v1/session/login', {
    method: 'POST', headers, body: JSON.stringify({ password })
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const auth = { origin, cookie };

  const list = await fetch(base + '/v1/audit?limit=10', { headers: auth });
  assert.equal(list.status, 200);
  const events = (await list.json()).events;
  assert.equal(events.length, 1);
  assert.equal(events[0].taskId, 'task-owner');
  assert.equal(events[0].tool, 'workspace.write');
  assert.equal('input' in events[0], false);

  const byTask = await fetch(base + '/v1/audit?taskId=task-owner', { headers: auth });
  assert.equal((await byTask.json()).events.length, 1);
  const invalid = await fetch(base + '/v1/audit?limit=9999', { headers: auth });
  assert.equal(invalid.status, 400);
  const write = await fetch(base + '/v1/audit', { method: 'POST', headers: { ...headers, cookie }, body: '{}' });
  assert.equal(write.status, 404);
} finally {
  await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
console.log('AFA authenticated owner-only persistent audit API tests passed');
