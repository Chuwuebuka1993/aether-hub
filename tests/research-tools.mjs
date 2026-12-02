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


{
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <id>https://arxiv.org/abs/2401.01234</id>
      <title>Advanced Materials Fatigue Analysis</title>
      <summary>Study of fatigue in advanced engineering materials.</summary>
      <published>2024-01-03T12:00:00Z</published>
      <author><name>Grace Hopper</name></author>
      <author><name>Alan Turing</name></author>
    </entry>
  </feed>`;
  let requested;
  const arxiv = createResearchTools({
    fetchImpl: async (url, options) => {
      requested = { url: String(url), options };
      return new Response(xml, { status: 200, headers: { 'content-type': 'application/atom+xml' } });
    }
  }).find(tool => tool.name === 'research.arxiv.search');
  assert.ok(arxiv, 'the arXiv scholarly search tool is registered');
  const localRegistry = createToolRegistry();
  localRegistry.register(arxiv);
  const results = await localRegistry.invoke(arxiv.name, {
    query: 'advanced materials fatigue', limit: 4
  }, { permissions: ['network'], approvals: [arxiv.name], signal });
  assert.match(requested.url, /^https:\/\/export\.arxiv\.org\/api\/query\?/);
  assert.equal(requested.options.redirect, 'error');
  assert.equal(results.count, 1);
  assert.equal(results.items[0].title, 'Advanced Materials Fatigue Analysis');
  assert.equal(results.items[0].authors.join(', '), 'Grace Hopper, Alan Turing');
  assert.equal(results.items[0].published, '2024-01-03');
  assert.equal(results.items[0].url, 'https://arxiv.org/abs/2401.01234');
  assert.match(results.items[0].summary, /fatigue in advanced engineering materials/i);

  await assert.rejects(localRegistry.invoke(arxiv.name, {
    query: 'site:malicious.example OR (x)', limit: 3
  }, { permissions: ['network'], approvals: [arxiv.name], signal }), /execution failed/i,
  'arXiv search query syntax is constrained to prevent arbitrary query operators');
}

console.log('AFA bounded Crossref and arXiv research tool tests passed');
