import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteMemoryStore } from '../services/agent-runtime/memory-store.mjs';
import { createToolRegistry } from '../services/tool-runtime/registry.mjs';
import { createMemoryTools } from '../services/tool-runtime/memory.mjs';

const dir = mkdtempSync(join(tmpdir(), 'afa-memory-tools-'));
const store = createSqliteMemoryStore({ filename: join(dir, 'memory.sqlite') });
try {
  const registry = createToolRegistry();
  const tools = createMemoryTools(store);
  for (const tool of tools) registry.register(tool);
  const search = tools.find(tool => tool.name === 'memory.search');
  const save = tools.find(tool => tool.name === 'memory.save');
  const remove = tools.find(tool => tool.name === 'memory.delete');

  const initial = store.create({
    ownerId: 'account:one', title: 'AFA compute policy',
    content: 'Free-first local Ollama is the default.', tags: ['AFA', 'compute']
  });
  const found = await registry.invoke(search.name, { query: 'ollama' }, {
    ownerId: 'account:one', permissions: ['read']
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].id, initial.id);
  assert.deepEqual(await registry.invoke(search.name, {}, {
    ownerId: 'account:two', permissions: ['read']
  }), [], 'memory search is isolated by task owner');

  const input = { title: 'Approved project decision', content: 'Use durable owner-scoped memory.', tags: ['decision'] };
  assert.match(registry.preview(save.name, input).summary, /Approved project decision/);
  await assert.rejects(registry.invoke(save.name, input, {
    ownerId: 'account:one', permissions: ['write']
  }), /approval/i);
  const saved = await registry.invoke(save.name, input, {
    ownerId: 'account:one', permissions: ['write'], approvals: [save.name]
  });
  assert.ok(store.get(saved.id, 'account:one'));

  await assert.rejects(registry.invoke(remove.name, { id: saved.id }, {
    ownerId: 'account:one', permissions: ['write']
  }), /approval/i);
  await assert.rejects(registry.invoke(remove.name, { id: saved.id }, {
    ownerId: 'account:two', permissions: ['write'], approvals: [remove.name]
  }), /execution failed/i, 'another owner cannot delete the memory');
  const deleted = await registry.invoke(remove.name, { id: saved.id }, {
    ownerId: 'account:one', permissions: ['write'], approvals: [remove.name]
  });
  assert.equal(deleted.deleted, true);
  assert.equal(store.get(saved.id, 'account:one'), null);
} finally {
  store.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log('AFA owner-scoped memory tool tests passed');
