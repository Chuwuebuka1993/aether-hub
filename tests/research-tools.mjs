import assert from 'node:assert/strict';
import { createToolRegistry } from '../services/tool-runtime/registry.mjs';
import { createResearchTools } from '../services/tool-runtime/research.mjs';

const calls = [];
const payload = {
  message: {
    items: [{
      title: ['AFA computational models for engineering'],
      author: [{ given: 'Ada', family: 'Lovelace' }],
      'published-print': { 'date-parts': [[2024, 3, 2]] },
      DOI: '10.1234/afa.1',
      URL: 'https://doi.org/10.1234/afa.1',
      'container-title': ['Journal of Engineering Systems'],
      abstract: '<jats:p>Bounded research abstract.</jats:p>'
    }]
  }
};
const tools = createResearchTools({
  fetchImpl: async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  }
});
const registry = createToolRegistry();
for (const tool of tools) registry.register(tool);
const search = tools.find(tool => tool.name === 'research.crossref.search');
const input = { query: 'AFA computational models', limit: 3 };
const signal = new AbortController().signal;

assert.equal(search.permission, 'network');
await assert.rejects(registry.invoke(search.name, input, {
  ownerId: 'account:one', permissions: ['read']
}), /permission/i);
await assert.rejects(registry.invoke(search.name, input, {
  ownerId: 'account:one', permissions: ['network']
}), /approval/i);

const result = await registry.invoke(search.name, input, {
  ownerId: 'account:one', permissions: ['network'], approvals: [search.name], signal
});
assert.equal(calls.length, 1);
assert.match(calls[0].url, /^https:\/\/api\.crossref\.org\/works\?/);
assert.match(calls[0].url, /query=AFA\+computational\+models/);
assert.equal(calls[0].options.redirect, 'error', 'research fetch does not follow redirects');
assert.ok(calls[0].options.signal && !calls[0].options.signal.aborted, 'research request is bound to a bounded abort signal');
assert.equal(result.items[0].title, 'AFA computational models for engineering');
assert.equal(result.items[0].authors[0], 'Ada Lovelace');
assert.equal(result.items[0].doi, '10.1234/afa.1');
assert.equal(result.items[0].abstract, 'Bounded research abstract.');
assert.equal(result.items[0].published, '2024-03-02');

{
  const oversized = createResearchTools({
    fetchImpl: async () => new Response('x'.repeat(1024 * 1024 + 1), { status: 200 })
  })[0];
  const localRegistry = createToolRegistry();
  localRegistry.register(oversized);
  await assert.rejects(localRegistry.invoke(oversized.name, input, {
    permissions: ['network'], approvals: [oversized.name], signal
  }), /execution failed/i);
}
{
  const failed = createResearchTools({
    fetchImpl: async () => new Response('not-json', { status: 200 })
  })[0];
  const localRegistry = createToolRegistry();
  localRegistry.register(failed);
  await assert.rejects(localRegistry.invoke(failed.name, input, {
    permissions: ['network'], approvals: [failed.name], signal
  }), /execution failed/i);
}

console.log('AFA bounded Crossref research tool tests passed');
