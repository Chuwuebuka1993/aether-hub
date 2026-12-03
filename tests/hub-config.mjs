import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../hub.js', import.meta.url), 'utf8');
assert.match(html, /<script src="\.\/hub\.js"><\/script>/, 'OS loads the AFA hub integration');
assert.match(html, /\['hub','AFA Control Center'/, 'control center is in the desktop app catalog');
assert.match(html, /\['models','AI Model Router'/, 'model router is in the desktop app catalog');
assert.match(html, /\['workflows','Engineering Workflows'/, 'workflow launcher is in the desktop app catalog');

const context = vm.createContext({});
vm.runInContext(source, context, { filename: 'hub.js' });
const core = context.AFAHubCore;
assert.ok(core, 'hub core exports policy functions');

const defaults = core.defaultPolicy();
assert.equal(defaults.mode, 'free-first');
assert.match(source, /value="@cf\/meta\/llama-3\.1-8b-instruct-fast"/, 'Cloudflare default must use a currently supported model');
assert.equal(defaults.allowPaidFallback, false);
assert.equal(defaults.failoverOnError, true);
assert.deepEqual(Array.from(defaults.providerOrder), ['ollama', 'cloudflare-ai', 'gemini', 'openrouter', 'deepseek', 'kimi', 'perplexity']);

const connected = { ollama: 'connected', 'cloudflare-ai': 'connected', gemini: 'connected', openrouter: 'connected', deepseek: 'connected', kimi: 'connected', perplexity: 'connected' };
assert.equal(core.chooseProvider(defaults, connected, false).id, 'ollama', 'free-first prefers local Ollama');
const cloudFirst = core.normalizePolicy({ providerOrder: ['gemini', 'ollama', 'cloudflare-ai', 'openrouter', 'deepseek'] });
assert.equal(core.chooseProvider(cloudFirst, connected, false).id, 'gemini', 'provider priority is configurable');
const failover = core.chooseProvider(defaults, { ollama: 'error', gemini: 'connected' }, false);
assert.equal(failover.id, 'gemini', 'failed free provider falls through to next connected free provider');
assert.equal(core.chooseProvider({ failoverOnError: false }, { ollama: 'error', gemini: 'connected' }, false), null, 'disabled failover does not advance after a provider error');
assert.equal(core.chooseProvider(defaults, { deepseek: 'connected' }, false), null, 'paid provider is blocked by default');
const paidEnabled = core.normalizePolicy({ allowPaidFallback: true });
assert.equal(core.chooseProvider(paidEnabled, { deepseek: 'connected' }, false), null, 'paid provider still requires per-task approval');
assert.equal(core.chooseProvider(paidEnabled, { deepseek: 'connected' }, true).id, 'deepseek', 'paid fallback requires policy enablement and per-task approval');
const sanitized = core.normalizePolicy({ providerOrder: ['unknown', 'gemini', 'gemini'], allowPaidFallback: 'yes' });
assert.deepEqual(Array.from(sanitized.providerOrder), ['gemini', 'ollama', 'cloudflare-ai', 'openrouter', 'deepseek', 'kimi', 'perplexity']);
assert.equal(sanitized.allowPaidFallback, false, 'untrusted persisted settings are normalized strictly');

assert.ok(core.workflows().length >= 10, 'engineering workflow catalog is populated');
assert.ok(core.workflows().some(item => item.id === 'linux-workstation' && item.state === 'planned'));
assert.ok(core.workflows().some(item => item.id === 'windows-desktop' && item.state === 'planned'));
assert.ok(core.workflows().some(item => item.id === 'browser-agent' && item.state === 'planned'));
assert.ok(core.apps().some(app => app.id === 'compute'), 'compute launchers remain discoverable');
console.log('AFA HUB integration tests passed');
