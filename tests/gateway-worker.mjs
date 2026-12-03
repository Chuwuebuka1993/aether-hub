import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../gateway/worker.js', import.meta.url), 'utf8');
const context = vm.createContext({ URL, Response, Request, Headers, AbortSignal, JSON, Object, String, Number, Math, Date, fetch: async () => new Response('{}') });
vm.runInContext(source.replace('export default', 'globalThis.worker ='), context);
const worker = context.worker;
assert.ok(worker && typeof worker.fetch === 'function', 'gateway exports a Worker fetch handler');

async function call(path, body, env = {}, token = 'secret') {
  return worker.fetch(new Request('https://gateway.test' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, origin: 'https://app.test' },
    body: JSON.stringify(body)
  }), { AFA_GATEWAY_TOKEN: 'secret', AFA_APP_ORIGIN: 'https://app.test', ...env }, { waitUntil() {} });
}
let response = await call('/v1/chat/completions', { provider: 'gemini', model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] }, {}, 'wrong');
assert.equal(response.status, 401, 'gateway rejects invalid bearer tokens');

response = await call('/v1/chat/completions', { provider: 'github-models', model: 'x', messages: [{ role: 'user', content: 'hi' }] });
assert.equal(response.status, 400, 'retired GitHub Models provider is rejected');

response = await call('/v1/chat/completions', { provider: 'deepseek', model: 'deepseek-flash', messages: [{ role: 'user', content: 'hi' }] }, { DEEPSEEK_API_KEY: 'test-key' });
assert.equal(response.status, 402, 'paid provider requires explicit paid authorization and gateway enablement');

response = await call('/v1/chat/completions', { provider: 'gemini', model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] }, { AFA_GEMINI_FREE_MODELS: 'gemini-2.5-flash' });
assert.equal(response.status, 503, 'unconfigured provider returns a safe unavailable response');

let upstream;
response = await call('/v1/chat/completions', { provider: 'gemini', model: 'gemini-test', messages: [{ role: 'user', content: 'hi' }] }, {
  GEMINI_API_KEY: 'test-key', AFA_GEMINI_FREE_MODELS: 'gemini-test',
  FETCH: async (url, init) => { upstream = { url, init }; return new Response(JSON.stringify({ choices: [{ message: { content: 'hello' } }] }), { status: 200, headers: { 'content-type': 'application/json' } }); }
});
assert.equal(response.status, 200);
assert.match(upstream.url, /generativelanguage\.googleapis\.com/);
assert.match(upstream.init.headers.authorization, /^Bearer /);

let paidUpstream;
response = await call('/v1/chat/completions', { provider: 'deepseek', model: 'deepseek-flash', paidApproved: true, messages: [{ role: 'user', content: 'hi' }] }, {
  DEEPSEEK_API_KEY: 'test-key', AFA_PAID_ENABLED: 'true',
  FETCH: async (url, init) => { paidUpstream = { url, init }; return new Response(JSON.stringify({ choices: [{ message: { content: 'paid path approved' } }] }), { status: 200 }); }
});
assert.equal(response.status, 200, 'paid provider works only when both gateway and task approvals are present');
assert.match(paidUpstream.url, /api\.deepseek\.com/);

let cloudflareCalls = 0;
response = await call('/v1/chat/completions', { provider: 'cloudflare-ai', model: '@cf/meta/llama-3.1-8b-instruct-fast', messages: [{ role: 'user', content: 'hi' }] }, {
  AFA_CLOUDFLARE_FREE_MODELS: '@cf/meta/llama-3.1-8b-instruct-fast',
  AI: { run: async (model, input) => { cloudflareCalls++; return { response: 'Cloudflare AI response' }; } }
});
assert.equal(response.status, 200, 'Cloudflare Workers AI binding is available as a free-tier provider');
assert.equal(cloudflareCalls, 1);

console.log('AFA gateway worker tests passed');
