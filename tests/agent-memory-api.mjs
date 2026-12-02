import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomBytes, scryptSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRouterServer } from '../services/model-router/router.mjs';
import { createSqliteMemoryStore } from '../services/agent-runtime/memory-store.mjs';

const dir = mkdtempSync(join(tmpdir(), 'afa-memory-api-'));
const memoryStore = createSqliteMemoryStore({ filename: join(dir, 'memory.sqlite') });
const token = 'AFA-memory-api-service-token-minimum-32';
const password = 'AFA-memory-owner-password-for-tests';
const salt = randomBytes(16).toString('hex');
const hash = scryptSync(password, salt, 32).toString('hex');
const origin = 'https://afa.example';
const server = createRouterServer({
  memoryStore,
  env: {
    AFA_ROUTER_TOKEN: token,
    AFA_LOGIN_PASSWORD_HASH: 'scrypt$' + salt + '$' + hash,
    AFA_ALLOWED_ORIGINS: origin,
    AFA_COOKIE_SECURE: 'true',
    AFA_PROVIDER_ORDER: 'ollama'
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const serviceHeaders = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
const originHeaders = { origin, 'content-type': 'application/json' };
try {
  const unauthorized = await fetch(base + '/v1/memory');
  assert.equal(unauthorized.status, 401);

  const created = await fetch(base + '/v1/memory', {
    method: 'POST', headers: serviceHeaders,
    body: JSON.stringify({ title: 'AFA router decision', content: 'Keep the default local-first.', tags: ['AFA', 'decision'] })
  });
  assert.equal(created.status, 201);
  const serviceMemory = (await created.json()).memory;
  assert.equal(serviceMemory.ownerId, undefined, 'API responses do not disclose internal owner identifiers');

  const malformed = await fetch(base + '/v1/memory', {
    method: 'POST', headers: serviceHeaders,
    body: JSON.stringify({ title: 'invalid', content: 'bad', extra: true })
  });
  assert.equal(malformed.status, 400);

  const search = await fetch(base + '/v1/memory?q=local-first', { headers: serviceHeaders });
  assert.equal(search.status, 200);
  assert.deepEqual((await search.json()).memories.map(item => item.id), [serviceMemory.id]);

  const login = await fetch(base + '/v1/session/login', {
    method: 'POST', headers: originHeaders, body: JSON.stringify({ password })
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const accountHeaders = { ...originHeaders, cookie };

  const accountCannotReadService = await fetch(base + '/v1/memory', { headers: accountHeaders });
  assert.deepEqual((await accountCannotReadService.json()).memories, []);

  const accountCreated = await fetch(base + '/v1/memory', {
    method: 'POST', headers: accountHeaders,
    body: JSON.stringify({ title: 'Owner note', content: 'Only the primary account can see this.' })
  });
  assert.equal(accountCreated.status, 201);
  const accountMemory = (await accountCreated.json()).memory;
  assert.equal(accountMemory.ownerId, undefined, 'API responses do not disclose internal owner identifiers');

  const serviceCannotReadAccount = await fetch(base + '/v1/memory', { headers: serviceHeaders });
  assert.deepEqual((await serviceCannotReadAccount.json()).memories.map(item => item.id), [serviceMemory.id]);

  const forbiddenDelete = await fetch(base + '/v1/memory/' + accountMemory.id, {
    method: 'DELETE', headers: serviceHeaders
  });
  assert.equal(forbiddenDelete.status, 404);

  const deleted = await fetch(base + '/v1/memory/' + accountMemory.id, {
    method: 'DELETE', headers: accountHeaders
  });
  assert.equal(deleted.status, 200);
  const stillExists = await fetch(base + '/v1/memory', { headers: accountHeaders });
  assert.deepEqual((await stillExists.json()).memories, []);
} finally {
  await new Promise(resolve => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
}
console.log('AFA authenticated memory API and owner isolation tests passed');
