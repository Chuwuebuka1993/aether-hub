import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const match = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(match, 'application script exists');
new Function(match[1]);
new Function(worker.replace('export default', 'return'));
JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
console.log('Inline JavaScript and manifest parse checks passed');
