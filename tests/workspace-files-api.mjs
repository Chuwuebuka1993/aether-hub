import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRouterServer } from '../services/model-router/router.mjs';

const root = await mkdtemp(join(tmpdir(), 'afa-workspace-api-'));
const outside = await mkdtemp(join(tmpdir(), 'afa-workspace-api-outside-'));
const password = 'AFA-workspace-api-owner-password';
const salt = randomBytes(16).toString('hex');
const passwordHash = 'scrypt$' + salt + '$' + scryptSync(password, salt, 32).toString('hex');
const token = randomBytes(32).toString('hex');
const origin = 'https://afa.example';
await mkdir(join(root, 'projects'));
await writeFile(join(root, 'notes.txt'), 'private workspace note');
await writeFile(join(root, 'projects', 'design.txt'), 'AFA design record');
await writeFile(join(outside, 'secret.txt'), 'outside secret');
await symlink(join(outside, 'secret.txt'), join(root, 'outside-link.txt'));

const server = createRouterServer({
  env: {
    AFA_ROUTER_TOKEN: token,
    AFA_LOGIN_PASSWORD_HASH: passwordHash,
    AFA_ALLOWED_ORIGINS: origin,
    AFA_COOKIE_SECURE: 'false',
    AFA_WORKSPACE_ROOT: root,
    AFA_AGENT_TOOL_PERMISSIONS: 'read,write'
  },
  agentExecutor: async prompt => ({ content: 'done: ' + prompt })
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const headers = { origin, 'content-type': 'application/json' };
try {
  const unauthenticated = await fetch(base + '/v1/workspace/list', { headers: { origin } });
  assert.equal(unauthenticated.status, 401);

  const login = await fetch(base + '/v1/session/login', {
    method: 'POST', headers, body: JSON.stringify({ password })
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const auth = { origin, cookie };

  const listing = await fetch(base + '/v1/workspace/list', { headers: auth });
  assert.equal(listing.status, 200);
  assert.deepEqual((await listing.json()).entries, [{ name: 'notes.txt', type: 'file' }, { name: 'projects', type: 'directory' }]);

  const nested = await fetch(base + '/v1/workspace/list?path=projects', { headers: auth });
  assert.equal(nested.status, 200);
  assert.deepEqual((await nested.json()).entries, [{ name: 'design.txt', type: 'file' }]);

  const read = await fetch(base + '/v1/workspace/read?path=notes.txt', { headers: auth });
  assert.equal(read.status, 200);
  assert.equal((await read.json()).content, 'private workspace note');

  const traversal = await fetch(base + '/v1/workspace/read?path=..%2Fsecret.txt', { headers: auth });
  assert.equal(traversal.status, 400);
  const symlinkRead = await fetch(base + '/v1/workspace/read?path=outside-link.txt', { headers: auth });
  assert.equal(symlinkRead.status, 400);
  const write = await fetch(base + '/v1/workspace/write', {
    method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify({ path: 'notes.txt', content: 'changed' })
  });
  assert.equal(write.status, 404, 'the read-only Files API does not expose a direct write route');
} finally {
  await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
}
console.log('AFA authenticated read-only workspace API security tests passed');
