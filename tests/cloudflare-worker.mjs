import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');
assert.doesNotThrow(
  () => new Function(source.replace(/^export default\\s*/, 'return ')),
  'static Cloudflare Worker must be valid JavaScript'
);
assert.match(source, /provider-client\\.js/, 'static Worker must serve the provider client asset');

console.log('AFA static Cloudflare Worker syntax tests passed');
