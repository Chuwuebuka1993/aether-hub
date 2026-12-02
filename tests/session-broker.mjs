import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { createRouterServer } from '../services/model-router/router.mjs';

const password = 'AFA-owner-login-password-for-tests';
const salt = randomBytes(16).toString('hex');
const passwordHash = scryptSync(password, salt, 32).toString('hex');
const token = 'test-router-token-with-at-least-32-characters';
const origin = 'https://hub.example';
const env = {
  AFA_ROUTER_TOKEN: token,
  AFA_LOGIN_PASSWORD_HASH: 'scrypt$' + salt + '$' + passwordHash,
  AFA_ALLOWED_ORIGINS: origin,
  AFA_COOKIE_SECURE: 'true',
  OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
  OLLAMA_MODEL: 'qwen2.5:0.5b',
  AFA_PROVIDER_ORDER: 'ollama'
};
const server = createRouterServer({
  env,
  fetchImpl: async () => new Response(JSON.stringify({ message: { content: 'Authenticated local answer' } }), {
    status: 200, headers: { 'content-type': 'application/json' }
  })
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const headers = { origin, 'content-type': 'application/json' };
try {
  const noSession = await fetch(base + '/v1/session', { headers: { origin } });
  assert.equal(noSession.status, 401, 'session status is private before login');

  const rejectedLogin = await fetch(base + '/v1/session/login', {
    method: 'POST', headers,
    body: JSON.stringify({ password: 'incorrect-password' })
  });
  assert.equal(rejectedLogin.status, 401, 'incorrect owner password is rejected');

  const login = await fetch(base + '/v1/session/login', {
    method: 'POST', headers,
    body: JSON.stringify({ password })
  });
  assert.equal(login.status, 200, 'valid owner password creates a session');
  const setCookie = login.headers.get('set-cookie') || '';
  assert.match(setCookie, /HttpOnly/i, 'session cookie is inaccessible to browser JavaScript');
  assert.match(setCookie, /SameSite=Strict/i, 'session cookie uses strict same-site policy');
  assert.match(setCookie, /Secure/i, 'session cookie is secure by default');
  assert.doesNotMatch(setCookie, new RegExp(token), 'router bearer token is never sent to the browser');
  const cookie = setCookie.split(';')[0];
  assert.ok(cookie.startsWith('afa_session='), 'login sets an opaque session cookie');

  const session = await fetch(base + '/v1/session', { headers: { origin, cookie } });
  assert.equal(session.status, 200);
  assert.deepEqual(await session.json(), { authenticated: true });

  const chat = await fetch(base + '/v1/chat', {
    method: 'POST', headers: { ...headers, cookie },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Test session auth' }] })
  });
  assert.equal(chat.status, 200, 'valid cookie session can call the router');
  assert.equal((await chat.json()).content, 'Authenticated local answer');

  const csrf = await fetch(base + '/v1/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://attacker.example', cookie },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Cross-site request' }] })
  });
  assert.equal(csrf.status, 403, 'cookie-authenticated writes reject unapproved origins');

  const logout = await fetch(base + '/v1/session/logout', {
    method: 'POST', headers: { ...headers, cookie }
  });
  assert.equal(logout.status, 200);
  const afterLogout = await fetch(base + '/v1/session', { headers: { origin, cookie } });
  assert.equal(afterLogout.status, 401, 'logout invalidates the server-side session');

  const wrongOriginLogin = await fetch(base + '/v1/session/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://attacker.example' },
    body: JSON.stringify({ password })
  });
  assert.equal(wrongOriginLogin.status, 403, 'login rejects unapproved origins');
} finally {
  await new Promise(resolve => server.close(resolve));
}
console.log('AFA session broker security tests passed');
