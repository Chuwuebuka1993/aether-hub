import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteMemoryStore } from '../services/agent-runtime/memory-store.mjs';
import { createRouterServer } from '../services/model-router/router.mjs';

const root = await mkdtemp(join(tmpdir(), 'afa-memory-api-'));
const store = createSqliteMemoryStore({ filename: join(root, 'memory.sqlite') });
const password = 'AFA-memory-api-owner-password';
const salt = randomBytes(16).toString('hex');
const passwordHash = 'scrypt$' + salt + '$' + scryptSync(password, salt, 32).toString('hex');
const token = randomBytes(32).toString('hex');
const origin = 'https://afa.example';
const server = createRouterServer({
  env: {
    AFA_ROUTER_TOKEN: token,
    AFA_LOGIN_PASSWORD_HASH: passwordHash,
    AFA_ALLOWED_ORIGINS: origin,
    AFA_COOKIE_SECURE: 'false'
  },
  memoryStore: store,
  agentExecutor: async prompt => ({ content: 'done: ' + prompt })
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const headers = { origin, 'content-type': 'application/json' };
try {
  const unauthenticated = await fetch(base + '/v1/memory/notes', { headers: { origin } });
  assert.equal(unauthenticated.status, 401);
  const serviceToken = await fetch(base + '/v1/memory/notes', {
    headers: { authorization: 'Bearer ' + token }
  });
  assert.equal(serviceToken.status, 403, 'service-token clients cannot read owner memory');

  const login = await fetch(base + '/v1/session/login', {
    method: 'POST', headers, body: JSON.stringify({ password })
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const auth = { origin, cookie };

  const created = await fetch(base + '/v1/memory/notes', {
    method: 'POST', headers: { ...headers, cookie },
    body: JSON.stringify({ title: 'Machining notes', content: 'Vc and feed observations.', tags: ['machining'] })
  });
  assert.equal(created.status, 201);
  const note = (await created.json()).note;
  assert.match(note.id, /^[0-9a-f-]{36}$/);
  assert.equal(note.ownerId, 'account:primary');

  const listed = await fetch(base + '/v1/memory/notes', { headers: auth });
  assert.equal(listed.status, 200);
  const listData = await listed.json();
  assert.equal(listData.notes.length, 1);
  assert.equal(listData.notes[0].content, undefined, 'list API returns metadata only');
  const detail = await fetch(base + '/v1/memory/notes/' + note.id, { headers: auth });
  assert.equal((await detail.json()).note.content, 'Vc and feed observations.');

  const updated = await fetch(base + '/v1/memory/notes/' + note.id, {
    method: 'PUT', headers: { ...headers, cookie },
    body: JSON.stringify({ title: 'Updated machining notes', content: 'Updated feed observations.', tags: ['turning', 'milling'] })
  });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).note.title, 'Updated machining notes');

  const invalid = await fetch(base + '/v1/memory/notes', {
    method: 'POST', headers: { ...headers, cookie },
    body: JSON.stringify({ title: '', content: 'invalid', tags: [] })
  });
  assert.equal(invalid.status, 400);

  const removed = await fetch(base + '/v1/memory/notes/' + note.id, {
    method: 'DELETE', headers: auth
  });
  assert.equal(removed.status, 200);
  assert.equal((await (await fetch(base + '/v1/memory/notes', { headers: auth })).json()).notes.length, 0);
} finally {
  await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
console.log('AFA authenticated owner-only memory API tests passed');
