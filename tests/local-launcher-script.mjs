import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const script = new URL('../scripts/afa-local-start.sh', import.meta.url);
const source = readFileSync(script, 'utf8');
execFileSync('sh', ['-n', script.pathname]);
assert.match(source, /AFA_ROUTER_TOKEN/);
assert.match(source, /AFA_LOGIN_PASSWORD_HASH/);
assert.match(source, /AFA_MEMORY_ENABLED/);
assert.match(source, /AFA_MEMORY_DB_PATH/);
assert.match(source, /127\.0\.0\.1/);
assert.match(source, /AFA_ALLOWED_ORIGINS/);
assert.match(source, /AFA_COOKIE_SECURE/);
assert.match(source, /services\/model-router\/router\.mjs/);
assert.match(source, /services\/local-gateway\/server\.mjs/);
assert.match(source, /trap .*cleanup/);
assert.doesNotMatch(source, /0\.0\.0\.0/);
console.log('AFA local startup script syntax and safety checks passed');
