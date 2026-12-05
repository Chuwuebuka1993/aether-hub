import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRouterServer } from '../services/model-router/router.mjs';
import { createLocalGatewayServer } from '../services/local-gateway/server.mjs';
import { createSqliteMemoryStore } from '../services/agent-runtime/memory-store.mjs';
import { createSqliteAuditStore } from '../services/agent-runtime/audit-store.mjs';

const password = 'AFA-local-e2e-owner-password';
const salt = randomBytes(16).toString('hex');
const passwordHash = 'scrypt$' + salt + '$' + scryptSync(password, salt, 32).toString('hex');
const token = randomBytes(32).toString('hex');
const workspaceRoot = await mkdtemp(join(tmpdir(), 'afa-gateway-e2e-workspace-'));
const memoryRoot = await mkdtemp(join(tmpdir(), 'afa-gateway-e2e-memory-'));
const auditRoot = await mkdtemp(join(tmpdir(), 'afa-gateway-e2e-audit-'));
const memoryStore = createSqliteMemoryStore({ filename: join(memoryRoot, 'memory.sqlite') });
const auditStore = createSqliteAuditStore({ filename: join(auditRoot, 'audit.sqlite') });
await writeFile(join(workspaceRoot, 'project-note.txt'), 'workspace file reached through local gateway');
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
    AFA_AGENT_TOOL_PERMISSIONS: 'read',
    AFA_WORKSPACE_ROOT: workspaceRoot
  },
  agentExecutor: async prompt => ({ content: 'AFA local task completed: ' + prompt, provider: 'fixture', model: 'fixture' }),
  memoryStore,
  auditStore,
  researchFetch: async () => new Response(JSON.stringify({ message: { items: [{
    DOI: '10.1234/local-research', title: ['Local gateway research result'], URL: 'https://doi.org/10.1234/local-research'
  }] } }), { status: 200, headers: { 'content-type': 'application/json' } })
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

  const workspaceList = await fetch(base + '/v1/workspace/list', { headers: { origin: base, cookie } });
  const workspaceListBody = await workspaceList.text();
  assert.equal(workspaceList.status, 200, 'workspace listing should succeed: ' + workspaceListBody);
  assert.deepEqual(JSON.parse(workspaceListBody).entries, [{ name: 'project-note.txt', type: 'file' }]);
  const workspaceRead = await fetch(base + '/v1/workspace/read?path=project-note.txt', {
    headers: { origin: base, cookie }
  });
  assert.equal(workspaceRead.status, 200);
  assert.equal((await workspaceRead.json()).content, 'workspace file reached through local gateway');

  const research = await fetch(base + '/v1/research/crossref?query=materials', {
    headers: { origin: base, cookie }
  });
  assert.equal(research.status, 200);
  assert.equal((await research.json()).items[0].title, 'Local gateway research result');

  auditStore.append({
    ownerId: 'account:primary', tool: 'workspace.read', permission: 'read',
    outcome: 'succeeded', taskId: 'gateway-audit-task', at: new Date().toISOString()
  });
  const auditResponse = await fetch(base + '/v1/audit?limit=10', { headers: { origin: base, cookie } });
  assert.equal(auditResponse.status, 200);
  assert.equal((await auditResponse.json()).events[0].taskId, 'gateway-audit-task');

  const memoryCreated = await fetch(base + '/v1/memory/notes', {
    method: 'POST', headers: { ...headers, cookie },
    body: JSON.stringify({ title: 'AFA e2e memory', content: 'Memory sync crossed the local gateway.', tags: ['e2e'] })
  });
  assert.equal(memoryCreated.status, 201);
  const memoryNote = (await memoryCreated.json()).note;
  const memoryListed = await fetch(base + '/v1/memory/notes', { headers: { origin: base, cookie } });
  assert.equal((await memoryListed.json()).notes[0].id, memoryNote.id);
  const memoryUpdated = await fetch(base + '/v1/memory/notes/' + memoryNote.id, {
    method: 'PUT', headers: { ...headers, cookie },
    body: JSON.stringify({ title: 'Updated e2e memory', content: 'Updated memory text.', tags: ['updated'] })
  });
  assert.equal((await memoryUpdated.json()).note.title, 'Updated e2e memory');
  const memoryDeleted = await fetch(base + '/v1/memory/notes/' + memoryNote.id, {
    method: 'DELETE', headers: { origin: base, cookie }
  });
  assert.equal(memoryDeleted.status, 200);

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
  await rm(workspaceRoot, { recursive: true, force: true });
  await rm(memoryRoot, { recursive: true, force: true });
  await rm(auditRoot, { recursive: true, force: true });
}
console.log('AFA local gateway to authenticated router end-to-end tests passed');
