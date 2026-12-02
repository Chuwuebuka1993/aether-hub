import assert from 'node:assert/strict';
import { resolveWorkspacePath } from '../services/terminal/workspace-path.mjs';

assert.equal(resolveWorkspacePath('.', 'src'), 'src');
assert.equal(resolveWorkspacePath('src', 'docs'), 'src/docs');
assert.equal(resolveWorkspacePath('src/components', '../docs'), 'src/docs');
assert.equal(resolveWorkspacePath('src/components', '.'), 'src/components');
assert.equal(resolveWorkspacePath('src/components', '..'), 'src');
assert.equal(resolveWorkspacePath('.', ''), '.');

assert.throws(() => resolveWorkspacePath('.', '..'), /above the workspace root/);
assert.throws(() => resolveWorkspacePath('src', '../../outside'), /above the workspace root/);
assert.throws(() => resolveWorkspacePath('.', '/etc/passwd'), /relative/);
assert.throws(() => resolveWorkspacePath('.', 'C:\\Windows'), /relative/);
assert.throws(() => resolveWorkspacePath('.', 'bad\\0name'), /control/);
assert.throws(() => resolveWorkspacePath('.', 'bad\\nname'), /control/);
assert.throws(() => resolveWorkspacePath('.', 'a'.repeat(513)), /512/);
console.log('AFA Terminal workspace path tests passed');
