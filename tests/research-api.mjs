import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { createRouterServer } from '../services/model-router/router.mjs';

const password = 'AFA-crossref-owner-password';
const salt = randomBytes(16).toString('hex');
const passwordHash = 'scrypt$' + salt + '$' + scryptSync(password, salt, 32).toString('hex');
const token = randomBytes(32).toString('hex');
const origin = 'https://afa.example';
let calls = 0;
let requestedUrl;
let mode = 'normal';
const researchFetch = async url => {
  calls++;
  requestedUrl = new URL(url);
  if (mode === 'fail') throw new Error('upstream offline');
  if (mode === 'large') return new Response('x'.repeat(300 * 1024), { status: 200 });
  return new Response(JSON.stringify({
    message: {
      items: [
        {
          DOI: '10.1234/afa-materials',
          title: ['AFA materials engineering study'],
          author: [{ given: 'Ada', family: 'Lovelace' }, { given: 'Chukwu', family: 'Madubuike' }],
          published: { 'date-parts': [[2025, 6, 12]] },
          'container-title': ['Journal of Applied Engineering'],
          URL: 'https://doi.org/10.1234/afa-materials',
          type: 'journal-article'
        },
        {
          title: ['Untrusted URL example'],
          URL: 'javascript:alert(1)',
          type: 'posted-content'
        }
      ]
    }
  }), { status: 200, headers: { 'content-type': 'application/vnd.crossref-api-message+json' } });
};
const server = createRouterServer({
  env: {
    AFA_ROUTER_TOKEN: token,
    AFA_LOGIN_PASSWORD_HASH: passwordHash,
    AFA_ALLOWED_ORIGINS: origin,
    AFA_COOKIE_SECURE: 'false',
    AFA_RESEARCH_ENABLED: 'true',
    AFA_RESEARCH_RATE_LIMIT: '3'
  },
  researchFetch,
  agentExecutor: async prompt => ({ content: 'done: ' + prompt })
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const headers = { origin, 'content-type': 'application/json' };
try {
  const unauthenticated = await fetch(base + '/v1/research/crossref?query=materials', { headers: { origin } });
  assert.equal(unauthenticated.status, 401);

  const login = await fetch(base + '/v1/session/login', {
    method: 'POST', headers, body: JSON.stringify({ password })
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const auth = { origin, cookie };

  const shortQuery = await fetch(base + '/v1/research/crossref?query=ab', { headers: auth });
  assert.equal(shortQuery.status, 400);
  assert.equal(calls, 0, 'invalid queries do not reach Crossref');
  const duplicate = await fetch(base + '/v1/research/crossref?query=materials&query=engineering', { headers: auth });
  assert.equal(duplicate.status, 400);

  const result = await fetch(base + '/v1/research/crossref?query=materials%20engineering', { headers: auth });
  assert.equal(result.status, 200);
  assert.equal(requestedUrl.origin, 'https://api.crossref.org');
  assert.equal(requestedUrl.pathname, '/works');
  assert.equal(requestedUrl.searchParams.get('query.bibliographic'), 'materials engineering');
  assert.equal(requestedUrl.searchParams.get('rows'), '10');
  assert.match(requestedUrl.searchParams.get('select'), /DOI,title,author/);
  const data = await result.json();
  assert.equal(data.items.length, 2);
  assert.equal(data.items[0].title, 'AFA materials engineering study');
  assert.equal(data.items[0].authors[0], 'Ada Lovelace');
  assert.equal(data.items[0].published, '2025-6-12');
  assert.equal(data.items[0].url, 'https://doi.org/10.1234/afa-materials');
  assert.equal(data.items[1].url, null, 'non-HTTPS source links are removed');

  mode = 'fail';
  const unavailable = await fetch(base + '/v1/research/crossref?query=network%20failure', { headers: auth });
  assert.equal(unavailable.status, 502);
  mode = 'large';
  const oversized = await fetch(base + '/v1/research/crossref?query=large%20metadata', { headers: auth });
  assert.equal(oversized.status, 502);
  const rateLimited = await fetch(base + '/v1/research/crossref?query=one%20more%20query', { headers: auth });
  assert.equal(rateLimited.status, 429, 'public metadata searches have a bounded per-owner rate limit');
  assert.equal(calls, 3, 'rate-limited requests do not reach the upstream API');
  const write = await fetch(base + '/v1/research/crossref', { method: 'POST', headers: { ...headers, cookie }, body: '{}' });
  assert.equal(write.status, 404, 'research route is read-only');
} finally {
  await new Promise(resolve => server.close(resolve));
}
console.log('AFA authenticated Crossref research API tests passed');
