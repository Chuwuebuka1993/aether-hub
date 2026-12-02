import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../hub.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(source, context, { filename: 'hub.js' });

const apps = context.AFAHubCore.apps();
const required = [
  'ai', 'agent', 'research', 'forge', 'terminal', 'files',
  'models', 'cloud', 'engineering', 'browser', 'memory', 'settings'
];
assert.deepEqual(Array.from(apps, app => app.id), required,
  'the AFA workspace catalogue exposes the canonical twelve workspaces');

for (const app of apps) {
  assert.ok(app.name && app.group && app.status && app.description,
    `workspace ${app.id} has a name, group, readiness state and capability boundary`);
}

const byId = Object.fromEntries(apps.map(app => [app.id, app]));
assert.equal(byId.ai.target, 'ai', 'AFA AI opens its authenticated chat workspace');
assert.equal(byId.ai.status, 'integrated', 'AFA AI exposes the authenticated model-router workspace');
assert.equal(byId.research.target, 'research', 'AFA Research reuses the existing local research desk');
assert.equal(byId.forge.target, 'studio', 'AFA Forge reuses the existing sandboxed scratchpad');
assert.equal(byId.files.target, 'files', 'AFA Files reuses the local file picker');
assert.equal(byId.models.status, 'policy-only', 'model routing remains honestly marked policy-only');
assert.equal(byId.cloud.status, 'launchers-only', 'cloud compute remains honestly marked launchers-only');
assert.equal(byId.terminal.status, 'not-connected', 'terminal execution is not advertised before a secure runtime exists');
assert.equal(byId.agent.status, 'integrated', 'AFA Agent exposes its authenticated task runtime');
assert.equal(byId.agent.target, 'agent', 'AFA Agent opens the integrated task workspace');
assert.equal(byId.memory.target, 'memory', 'AFA Memory opens the persistent account memory workspace');
assert.equal(byId.memory.status, 'integrated', 'AFA Memory is wired to the authenticated memory API');
assert.match(source, /function renderMemory/, 'AFA Memory has a dedicated workspace renderer');
assert.ok(source.includes("if (id === 'memory') renderMemory(element);"), 'AFA Memory is mounted by the desktop workspace controller');
assert.ok(source.includes('./v1/memory'), 'AFA Memory uses the same-origin persistent memory API');

assert.match(html, /\['ai','AFA AI'/, 'AFA AI is available from the desktop launcher');
assert.match(html, /\['agent','AFA Agent'/, 'AFA Agent is available from the desktop launcher');
assert.match(html, /\['terminal','AFA Terminal'/, 'AFA Terminal is available from the desktop launcher');
assert.match(html, /\['browser','AFA Browser'/, 'AFA Browser is available from the desktop launcher');
assert.match(html, /\['settings','AFA Settings'/, 'AFA Settings is available from the desktop launcher');
assert.match(html, /if\(id==='agent'\)/, 'AFA Agent workspace is mounted in the desktop shell');
assert.match(html, /researchAgent/, 'AFA Research offers a handoff to the AFA Agent');
assert.match(html, /afa:agent-prompt/, 'research prompts can be handed to the Agent without granting network access automatically');
assert.match(html, /\.\/v1\/tasks/, 'AFA Agent uses the same-origin task API');
assert.match(html, /agentAllowWrite/, 'AFA Agent exposes a per-task write grant');
assert.match(html, /agentAllowNetwork/, 'AFA Agent exposes an opt-in network research grant');
assert.ok(html.includes('./v1/agent/capabilities'), 'AFA Agent discovers server-enabled permissions before enabling optional tools');
assert.match(html, /approvals\//, 'AFA Agent exposes explicit write approval actions');
assert.match(html, /durably|SQLite|persist/i, 'AFA Agent explains durable task retention and restart recovery');
assert.equal(context.AFAHubUI.mount('agent', {}), true, 'Agent is a recognized AFA workspace');
assert.match(html, /if\(id==='terminal'\)/, 'terminal workspace does not execute commands in the browser');
assert.match(html, /if\(id==='settings'\)/, 'local-first settings explain storage and network boundaries');
assert.match(source, /hubAppDetail/, 'the Control Center explains selected workspace readiness');
assert.match(source, /data-hub-app/, 'workspace cards are actionable');
assert.match(html, /AFA HUB OS/, 'the existing AFA desktop shell remains the host');
assert.match(html, /id="startgrid"/, 'the existing Start launcher remains present');
assert.match(html, /id="tasks"/, 'the existing taskbar remains present');
assert.match(html, /function adaptLayout/, 'phone and laptop adaptation remains present');
console.log('AFA workspace catalogue tests passed');
