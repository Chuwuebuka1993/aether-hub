import assert from 'node:assert/strict';
import { chmod, link, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createToolRegistry } from '../services/tool-runtime/registry.mjs';
import { createWorkspaceTools } from '../services/tool-runtime/workspace.mjs';

const root = await mkdtemp(join(tmpdir(), 'afa-private-workspace-'));
const outside = await mkdtemp(join(tmpdir(), 'afa-workspace-outside-'));
try {
  await chmod(root, 0o755);
  const tools = await createWorkspaceTools({ rootDir: root, maxTotalBytes: 8, maxEntries: 20 });
  const rootMode = (await stat(root)).mode & 0o777;
  assert.equal(rootMode, 0o700, 'workspace root is private to the service account');

  const registry = createToolRegistry();
  for (const tool of tools) registry.register(tool);
  const read = tools.find(tool => tool.name === 'workspace.read');
  const write = tools.find(tool => tool.name === 'workspace.write');

  await registry.invoke(write.name, { path: 'first.txt', content: '12345678' }, {
    permissions: ['write'], approvals: [write.name]
  });
  assert.equal(await readFile(join(root, 'first.txt'), 'utf8'), '12345678');
  await assert.rejects(registry.invoke(write.name, { path: 'second.txt', content: 'x' }, {
    permissions: ['write'], approvals: [write.name]
  }), /execution failed/i, 'workspace-wide byte quota prevents additional writes');

  await writeFile(join(outside, 'outside-secret.txt'), 'secret');
  await link(join(outside, 'outside-secret.txt'), join(root, 'hardlink.txt'));
  await assert.rejects(registry.invoke(read.name, { path: 'hardlink.txt' }, {
    permissions: ['read']
  }), /execution failed/i, 'hard-linked files are rejected to prevent access outside the workspace');
  await assert.rejects(registry.invoke(write.name, { path: 'hardlink.txt', content: 'mutated' }, {
    permissions: ['write'], approvals: [write.name]
  }), /execution failed/i, 'hard-linked files cannot be modified through the workspace');

  assert.equal(await readFile(join(outside, 'outside-secret.txt'), 'utf8'), 'secret');
} finally {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
}

{
  const concurrentRoot = await mkdtemp(join(tmpdir(), 'afa-workspace-concurrent-'));
  try {
    const concurrentTools = await createWorkspaceTools({ rootDir: concurrentRoot, maxTotalBytes: 8 });
    const concurrentRegistry = createToolRegistry();
    for (const tool of concurrentTools) concurrentRegistry.register(tool);
    const concurrentWrite = concurrentTools.find(tool => tool.name === 'workspace.write');
    const outcomes = await Promise.allSettled([
      concurrentRegistry.invoke(concurrentWrite.name, { path: 'a.txt', content: '12345' }, {
        permissions: ['write'], approvals: [concurrentWrite.name]
      }),
      concurrentRegistry.invoke(concurrentWrite.name, { path: 'b.txt', content: '67890' }, {
        permissions: ['write'], approvals: [concurrentWrite.name]
      })
    ]);
    assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1,
      'concurrent writes cannot exceed the aggregate workspace quota');
  } finally {
    await rm(concurrentRoot, { recursive: true, force: true });
  }
}

console.log('AFA workspace hardening and quota tests passed');
