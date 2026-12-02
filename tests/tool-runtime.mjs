import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createToolRegistry } from '../services/tool-runtime/registry.mjs';
import { createWorkspaceTools } from '../services/tool-runtime/workspace.mjs';

{
  const audit = [];
  const registry = createToolRegistry({ auditLimit: 3, onAudit: event => audit.push(event) });
  registry.register({
    name: 'echo',
    description: 'Return supplied text.',
    permission: 'read',
    schema: { type: 'object', properties: { text: { type: 'string', maxLength: 20 } }, required: ['text'], additionalProperties: false },
    handler: async ({ text }) => text
  });
  assert.deepEqual(registry.list().map(tool => tool.name), ['echo']);
  assert.deepEqual(registry.preview('echo', { text: 'hello' }), {
    name: 'echo', permission: 'read', summary: 'Return supplied text.'
  });
  assert.equal(await registry.invoke('echo', { text: 'hello' }, { permissions: ['read'] }), 'hello');
  await assert.rejects(registry.invoke('echo', { text: 'hello' }, {}), /permission/i);
  await assert.rejects(registry.invoke('echo', { text: 'x'.repeat(21) }, { permissions: ['read'] }), /schema|input/i);
  await assert.rejects(registry.invoke('echo', { text: 'hello', extra: true }, { permissions: ['read'] }), /schema|input/i);
  assert.equal(registry.audit().length, 3, 'audit history is bounded');
  assert.equal(registry.audit()[1].outcome, 'denied');
  assert.equal(audit.length, 4, 'audit observer receives each event without changing the bounded internal history');
}

{
  const registry = createToolRegistry();
  registry.register({
    name: 'mutate',
    description: 'A write operation.',
    permission: 'write',
    schema: { type: 'object', properties: { value: { type: 'string', maxLength: 10 } }, required: ['value'], additionalProperties: false },
    approvalSummary: ({ value }) => 'Write value (' + value.length + ' characters)',
    handler: async ({ value }) => value
  });
  assert.deepEqual(registry.preview('mutate', { value: 'secret' }), {
    name: 'mutate', permission: 'write', summary: 'Write value (6 characters)'
  });
  await assert.rejects(registry.invoke('mutate', { value: 'ok' }, { permissions: ['write'] }), /approval/i);
  assert.equal(await registry.invoke('mutate', { value: 'ok' }, {
    permissions: ['write'], approvals: ['mutate']
  }), 'ok');
  await assert.rejects(registry.invoke('mutate', { value: 'ok' }, {
    permissions: ['read'], approvals: ['mutate']
  }), /permission/i);
}

{
  const root = await mkdtemp(join(tmpdir(), 'afa-workspace-'));
  const outside = await mkdtemp(join(tmpdir(), 'afa-outside-'));
  try {
    await mkdir(join(root, 'docs'));
    await import('node:fs/promises').then(fs => fs.writeFile(join(root, 'docs', 'note.txt'), 'original'));
    const tools = await createWorkspaceTools({ rootDir: root });
    const read = tools.find(tool => tool.name === 'workspace.read');
    const write = tools.find(tool => tool.name === 'workspace.write');
    const list = tools.find(tool => tool.name === 'workspace.list');
    const makeDirectory = tools.find(tool => tool.name === 'workspace.mkdir');
    const registry = createToolRegistry();
    for (const tool of tools) registry.register(tool);
    assert.equal(await registry.invoke(read.name, { path: 'docs/note.txt' }, { permissions: ['read'] }), 'original');
    await assert.rejects(registry.invoke(write.name, { path: 'docs/note.txt', content: 'changed' }, {
      permissions: ['write']
    }), /approval/i);
    assert.equal(await readFile(join(root, 'docs', 'note.txt'), 'utf8'), 'original');
    await assert.rejects(registry.invoke(makeDirectory.name, { path: 'docs/generated' }, {
      permissions: ['write']
    }), /approval/i, 'directory creation requires a separate write approval');
    const createdDirectory = await registry.invoke(makeDirectory.name, { path: 'docs/generated' }, {
      permissions: ['write'], approvals: [makeDirectory.name]
    });
    assert.deepEqual(createdDirectory, { path: 'docs/generated', created: true });
    assert.equal((await stat(join(root, 'docs', 'generated'))).mode & 0o777, 0o700);
    assert.deepEqual(await registry.invoke(makeDirectory.name, { path: 'docs/generated' }, {
      permissions: ['write'], approvals: [makeDirectory.name]
    }), { path: 'docs/generated', created: false }, 'creating an existing directory is idempotent');
    await assert.rejects(registry.invoke(makeDirectory.name, { path: 'docs/note.txt' }, {
      permissions: ['write'], approvals: [makeDirectory.name]
    }), /execution failed/i, 'directory creation cannot replace a file');
    await registry.invoke(write.name, { path: 'docs/new.txt', content: 'created' }, {
      permissions: ['write'], approvals: [write.name]
    });
    assert.equal(await readFile(join(root, 'docs', 'new.txt'), 'utf8'), 'created');
    await assert.rejects(registry.invoke(write.name, { path: 'docs/oversized.txt', content: '😀'.repeat(262145) }, {
      permissions: ['write'], approvals: [write.name]
    }), /execution failed/i, 'UTF-8 byte size is bounded even when character count is below the limit');
    assert.deepEqual(await registry.invoke(list.name, { path: 'docs' }, { permissions: ['read'] }), [{ name: 'generated', type: 'directory' }, { name: 'new.txt', type: 'file' }, { name: 'note.txt', type: 'file' }]);
    await assert.rejects(registry.invoke(read.name, { path: '../outside/secret.txt' }, { permissions: ['read'] }), /execution failed/i);
    await import('node:fs/promises').then(fs => fs.writeFile(join(outside, 'secret.txt'), 'secret'));
    await symlink(outside, join(root, 'escape'));
    await assert.rejects(registry.invoke(read.name, { path: 'escape/secret.txt' }, { permissions: ['read'] }), /execution failed/i);
    await assert.rejects(registry.invoke(write.name, { path: '/tmp/escape.txt', content: 'no' }, {
      permissions: ['write'], approvals: [write.name]
    }), /execution failed/i);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
}


{
  const registry = createToolRegistry();
  registry.register({
    name: 'read.note', description: 'Read a note.', permission: 'read',
    schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    handler: async () => 'ok'
  });
  await registry.invoke('read.note', {}, { permissions: ['read'], taskId: 'task-audit-42' });
  assert.equal(registry.audit()[0].taskId, 'task-audit-42', 'audit events are attributable to their task');
}


{
  const registry = createToolRegistry();
  registry.register({
    name: 'describe.schema', description: 'Schema visibility.', permission: 'read',
    schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    handler: async () => 'ok'
  });
  const descriptors = registry.describe();
  assert.equal(descriptors[0].schema.properties.path.type, 'string');
  descriptors[0].schema.properties.path.type = 'number';
  assert.equal(registry.describe()[0].schema.properties.path.type, 'string', 'planner schema copies cannot mutate the registry');
}

console.log('AFA tool registry and workspace security tests passed');
