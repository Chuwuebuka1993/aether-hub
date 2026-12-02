import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../provider-client.js', import.meta.url), 'utf8');
const context = vm.createContext({ URL, AbortController, setTimeout, clearTimeout, console });
vm.runInContext(source, context);
const client = context.AFAProviderClient;
assert.ok(client, 'provider client exports a public API');

assert.equal(client.isRetryableStatus(429), true, 'quota and rate limits trigger free-provider failover');
assert.equal(client.isRetryableStatus(0), true, 'network and CORS failures trigger failover');
assert.equal(client.isRetryableStatus(404), true, 'missing local or model IDs allow the next provider to be tried');
assert.equal(client.isRetryableStatus(503), true, 'temporary provider failures trigger failover');
assert.equal(client.isRetryableStatus(401), false, 'authentication failures do not silently fail over');
assert.equal(client.isRetryableStatus(403), false, 'permission failures do not silently fail over');
assert.equal(client.isRetryableStatus(400), false, 'invalid requests do not silently fail over');

const policy = { providerOrder: ['ollama', 'cloudflare-ai', 'gemini', 'openrouter', 'deepseek', 'kimi', 'perplexity'], allowPaidFallback: false };
const free = client.eligibleProviders(policy, false);
assert.deepEqual(Array.from(free), ['ollama', 'cloudflare-ai', 'gemini', 'openrouter']);
const paidApproved = client.eligibleProviders({ ...policy, allowPaidFallback: true }, true);
assert.deepEqual(Array.from(paidApproved), ['ollama', 'cloudflare-ai', 'gemini', 'openrouter', 'deepseek', 'kimi', 'perplexity']);

let calls = [];
const result = await client.routeChat({
  policy,
  paidApproved: false,
  messages: [{ role: 'user', content: 'hello' }],
  invoke: async (provider) => {
    calls.push(provider);
    if (provider === 'ollama') { const error = new Error('quota'); error.status = 429; throw error; }
    if (provider === 'cloudflare-ai') { const error = new Error('unavailable'); error.status = 503; throw error; }
    if (provider === 'gemini') { const error = new Error('unavailable'); error.status = 503; throw error; }
    return { provider, content: 'OK' };
  }
});
assert.equal(result.provider, 'openrouter');
assert.deepEqual(calls, ['ollama', 'cloudflare-ai', 'gemini', 'openrouter']);

calls = [];
await assert.rejects(() => client.routeChat({
  policy, messages: [{ role: 'user', content: 'hello' }],
  invoke: async (provider) => { calls.push(provider); const error = new Error('bad key'); error.status = 401; throw error; }
}), /bad key/);
assert.deepEqual(calls, ['ollama'], 'authentication failures stop routing immediately');

console.log('AFA provider-client tests passed');
