import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');
let captured;
const fakeFetch = async (request) => {
  captured = request;
  return new Response(JSON.stringify({ authenticated: true }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'set-cookie': 'afa_session=test; HttpOnly; Secure; SameSite=Strict' }
  });
};
const worker = new Function('fetch', source.replace('export default', 'return'))(fakeFetch);
const ctx = { waitUntil() {} };

{
  const request = new Request('https://hub.example/v1/session/login', {
    method: 'POST',
    headers: {
      origin: 'https://hub.example',
      cookie: 'existing=session',
      'content-type': 'application/json',
      authorization: 'Bearer must-not-forward'
    },
    body: JSON.stringify({ password: 'owner-password' })
  });
  const response = await worker.fetch(request, { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  assert.equal(captured.url, 'https://router.internal.example/v1/session/login');
  assert.equal(captured.headers.get('origin'), 'https://hub.example');
  assert.equal(captured.headers.get('cookie'), 'existing=session');
  assert.equal(captured.headers.get('authorization'), null, 'browser proxy never forwards bearer credentials');
  assert.equal(await captured.text(), JSON.stringify({ password: 'owner-password' }));
}

{
  const response = await worker.fetch(new Request('https://hub.example/v1/admin/secrets'), {
    AFA_ROUTER_ORIGIN: 'https://router.internal.example'
  }, ctx);
  assert.equal(response.status, 404, 'proxy exposes only the explicit API allowlist');
}

{
  const response = await worker.fetch(new Request('https://hub.example/v1/chat', {
    method: 'POST', body: '{}'
  }), {}, ctx);
  assert.equal(response.status, 503, 'API stays unavailable until a router origin is configured');
}

{
  const response = await worker.fetch(new Request('https://hub.example/v1/chat', {
    method: 'POST', body: '{}'
  }), { AFA_ROUTER_ORIGIN: 'http://router.internal.example' }, ctx);
  assert.equal(response.status, 503, 'proxy rejects non-TLS router origins');
}

{
  const response = await worker.fetch(new Request('https://hub.example/v1/tasks/123e4567-e89b-12d3-a456-426614174000', {
    headers: { origin: 'https://hub.example' }
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 200, 'valid agent task detail routes are proxied');
  assert.equal(captured.url, 'https://router.internal.example/v1/tasks/123e4567-e89b-12d3-a456-426614174000');
}
{
  const response = await worker.fetch(new Request('https://hub.example/v1/tasks/not-a-task-id', {
    headers: { origin: 'https://hub.example' }
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 404, 'invalid task identifiers are not proxied');
}

{
  const response = await worker.fetch(new Request('https://hub.example/v1/tasks/123e4567-e89b-12d3-a456-426614174000/approvals/123e4567-e89b-12d3-a456-426614174001', {
    method: 'POST', headers: { origin: 'https://hub.example', 'content-type': 'application/json' }, body: JSON.stringify({ approved: true })
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 200, 'task approval routes are proxied through the explicit allowlist');
  assert.equal(captured.url, 'https://router.internal.example/v1/tasks/123e4567-e89b-12d3-a456-426614174000/approvals/123e4567-e89b-12d3-a456-426614174001');
}
{
  const response = await worker.fetch(new Request('https://hub.example/v1/tasks/123e4567-e89b-12d3-a456-426614174000/approvals/not-an-id', {
    method: 'POST', headers: { origin: 'https://hub.example', 'content-type': 'application/json' }, body: JSON.stringify({ approved: true })
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 404, 'malformed approval identifiers are not proxied');
}

{
  const response = await worker.fetch(new Request('https://hub.example/v1/workspace/list?path=projects', {
    headers: { origin: 'https://hub.example' }
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 200, 'authenticated workspace list endpoint is in the proxy allowlist');
  assert.equal(captured.url, 'https://router.internal.example/v1/workspace/list?path=projects');
}
{
  const response = await worker.fetch(new Request('https://hub.example/v1/workspace/write', {
    method: 'POST', headers: { origin: 'https://hub.example', 'content-type': 'application/json' }, body: '{}'
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 404, 'direct workspace writes remain unavailable');
}

{
  const response = await worker.fetch(new Request('https://hub.example/v1/research/crossref?query=materials', {
    headers: { origin: 'https://hub.example', cookie: 'afa_session=owner' }
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 200, 'authenticated Crossref metadata search is allowlisted');
  assert.equal(captured.url, 'https://router.internal.example/v1/research/crossref?query=materials');
}
{
  const response = await worker.fetch(new Request('https://hub.example/v1/research/arbitrary?url=https://evil.example', {
    headers: { origin: 'https://hub.example' }
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 404, 'arbitrary research proxy destinations are not exposed');
}

{
  const id = '123e4567-e89b-42d3-a456-426614174000';
  for (const [method, path] of [
    ['GET', '/v1/memory/notes'],
    ['POST', '/v1/memory/notes'],
    ['GET', '/v1/memory/notes/' + id],
    ['PUT', '/v1/memory/notes/' + id],
    ['DELETE', '/v1/memory/notes/' + id]
  ]) {
    const response = await worker.fetch(new Request('https://hub.example' + path, {
      method, headers: { origin: 'https://hub.example', cookie: 'afa_session=owner', 'content-type': 'application/json' },
      body: ['POST', 'PUT'].includes(method) ? JSON.stringify({ title: 'Note', content: 'Text' }) : undefined
    }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
    assert.equal(response.status, 200, method + ' memory route is allowlisted');
  }
  const forbidden = await worker.fetch(new Request('https://hub.example/v1/memory/notes/' + id, {
    method: 'PATCH', headers: { origin: 'https://hub.example' }
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(forbidden.status, 404);
}

{
  const response = await worker.fetch(new Request('https://hub.example/v1/audit?limit=20', {
    headers: { origin: 'https://hub.example', cookie: 'afa_session=owner' }
  }), { AFA_ROUTER_ORIGIN: 'https://router.internal.example' }, ctx);
  assert.equal(response.status, 200, 'owner audit read route is allowlisted');
  assert.equal(captured.url, 'https://router.internal.example/v1/audit?limit=20');
}
console.log('AFA same-origin API proxy tests passed');
