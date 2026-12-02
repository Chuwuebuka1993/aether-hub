import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalGatewayServer } from '../services/local-gateway/server.mjs';

const root = await mkdtemp(join(tmpdir(), 'afa-local-gateway-'));
const upstream = createServer((req, res) => {
  if (req.url === '/v1/session') {
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'afa_session=test; HttpOnly; SameSite=Strict' });
    res.end(JSON.stringify({ authenticated: true, origin: req.headers.origin, cookie: req.headers.cookie, authorization: req.headers.authorization || null }));
    return;
  }
  if (req.url.startsWith('/v1/audit')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ events: [] }));
    return;
  }
  if (req.url.startsWith('/v1/memory/notes')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ notes: [] }));
    return;
  }
  if (req.url.startsWith('/v1/research/crossref')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ items: [{ title: 'AFA metadata result' }] }));
    return;
  }
  if (req.url.startsWith('/v1/workspace/list')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ entries: ['notes.txt'] }));
    return;
  }
  if (req.url === '/v1/tasks') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      res.writeHead(202, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ body, origin: req.headers.origin }));
    });
    return;
  }
  res.writeHead(404); res.end();
});
await mkdir(join(root, 'icons'), { recursive: true });
await mkdir(join(root, 'services', 'engineering'), { recursive: true });
await writeFile(join(root, 'index.html'), '<h1>AFA local</h1>');
await writeFile(join(root, 'hub.js'), 'window.AFA = true;');
await writeFile(join(root, 'services', 'engineering', 'machining.mjs'), 'export const rpm = 42;');
await writeFile(join(root, 'sw.js'), 'self.skipWaiting();');
await writeFile(join(root, 'manifest.webmanifest'), '{}');
await writeFile(join(root, 'icons', 'afa-icon.svg'), '<svg/>');
await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
const routerOrigin = 'http://127.0.0.1:' + upstream.address().port;
assert.throws(() => createLocalGatewayServer({ staticRoot: root, routerOrigin: 'https://example.com' }), /loopback HTTP origin/);
const gateway = createLocalGatewayServer({ staticRoot: root, routerOrigin });
await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + gateway.address().port;
try {
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /AFA local/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  const machining = await fetch(base + '/services/engineering/machining.mjs');
  assert.equal(machining.status, 200);
  assert.equal(machining.headers.get('content-type'), 'application/javascript; charset=utf-8');
  assert.match(await machining.text(), /rpm = 42/);
  const asset = await fetch(base + '/icons/afa-icon.svg');
  assert.equal(asset.headers.get('content-type'), 'image/svg+xml');
  assert.equal((await fetch(base + '/missing.js')).status, 404);
  assert.equal((await fetch(base + '/../../etc/passwd')).status, 404);
  assert.equal((await fetch(base + '/v1/admin/secrets')).status, 404);
  assert.equal((await fetch(base + '/v1/session', { method: 'POST' })).status, 404);

  const session = await fetch(base + '/v1/session', {
    headers: { origin: base, cookie: 'afa_session=browser', authorization: 'Bearer must-not-forward' }
  });
  assert.equal(session.status, 200);
  assert.equal(session.headers.get('set-cookie').includes('HttpOnly'), true);
  assert.deepEqual(await session.json(), {
    authenticated: true, origin: base, cookie: 'afa_session=browser', authorization: null
  });

  const noteId = '123e4567-e89b-42d3-a456-426614174000';
  assert.equal((await fetch(base + '/v1/memory/notes', { headers: { origin: base } })).status, 200);
  assert.equal((await fetch(base + '/v1/memory/notes', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Note', content: 'Text' })
  })).status, 200);
  assert.equal((await fetch(base + '/v1/memory/notes/' + noteId, { method: 'PUT', headers: { origin: base, 'content-type': 'application/json' }, body: '{}' })).status, 200);
  assert.equal((await fetch(base + '/v1/memory/notes/' + noteId, { method: 'DELETE', headers: { origin: base } })).status, 200);

  const audit = await fetch(base + '/v1/audit?limit=20', { headers: { origin: base, cookie: 'afa_session=browser' } });
  assert.equal(audit.status, 200);
  assert.deepEqual(await audit.json(), { events: [] });

  const research = await fetch(base + '/v1/research/crossref?query=materials', {
    headers: { origin: base, cookie: 'afa_session=browser' }
  });
  assert.equal(research.status, 200);
  assert.deepEqual(await research.json(), { items: [{ title: 'AFA metadata result' }] });
  assert.equal((await fetch(base + '/v1/research/arbitrary')).status, 404);

  const workspace = await fetch(base + '/v1/workspace/list?path=projects', {
    headers: { origin: base, cookie: 'afa_session=browser' }
  });
  assert.equal(workspace.status, 200);
  assert.deepEqual(await workspace.json(), { entries: ['notes.txt'] });
  const workspaceWrite = await fetch(base + '/v1/workspace/write', { method: 'POST' });
  assert.equal(workspaceWrite.status, 404);

  const task = await fetch(base + '/v1/tasks', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'inspect project', permissions: ['read'] })
  });
  assert.equal(task.status, 202);
  const oversized = await fetch(base + '/v1/chat', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'x'.repeat(40 * 1024) })
  });
  assert.equal(oversized.status, 413, 'oversized request bodies are rejected without forwarding');
  assert.deepEqual(await task.json(), {
    body: JSON.stringify({ prompt: 'inspect project', permissions: ['read'] }),
    origin: base
  });
} finally {
  await new Promise(resolve => gateway.close(resolve));
  await new Promise(resolve => upstream.close(resolve));
  await rm(root, { recursive: true, force: true });
}
console.log('AFA local gateway same-origin and static asset tests passed');
