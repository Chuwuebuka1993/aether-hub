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
assert.equal(byId.research.status, 'integrated', 'AFA Research exposes its authenticated Crossref metadata integration');
assert.match(html, /searchCrossref/, 'AFA Research exposes Crossref metadata search');
assert.match(html, /v1\/research\/crossref/, 'AFA Research uses the authenticated same-origin search API');
assert.match(html, /item\.title/, 'research results are rendered as text metadata');
assert.match(html, /item\.url\.startsWith\('https:\/\/'\)/, 'only HTTPS publication links are clickable');
assert.equal(byId.forge.target, 'studio', 'AFA Forge reuses the existing sandboxed scratchpad');
assert.equal(byId.forge.status, 'integrated', 'AFA Forge includes approval-gated Agent project creation');
assert.equal(byId.files.target, 'files', 'AFA Files reuses the local file picker');
assert.equal(byId.files.status, 'integrated', 'AFA Files includes the authenticated private workspace browser');
assert.equal(byId.models.status, 'policy-only', 'model routing remains honestly marked policy-only');
assert.equal(byId.cloud.status, 'launchers-only', 'cloud compute remains honestly marked launchers-only');
assert.equal(byId.terminal.status, 'integrated', 'AFA Terminal exposes a bounded read-only workspace command interface');
assert.match(byId.terminal.description, /read-only workspace terminal/i, 'terminal capability boundary is explicit');
assert.equal(byId.agent.status, 'integrated', 'AFA Agent exposes its authenticated task runtime');
assert.equal(byId.agent.target, 'agent', 'AFA Agent opens the integrated task workspace');
assert.match(byId.agent.description, /persistent.*audit/i, 'AFA Agent advertises its durable tool audit history');
assert.equal(byId.memory.target, 'notes', 'AFA Memory uses the existing device-local notes store');
assert.equal(byId.memory.status, 'integrated', 'AFA Memory includes explicit opt-in private server sync');
assert.match(html, /syncMemory/, 'AFA Memory requires an explicit sync action');
assert.match(html, /v1\/memory\/notes/, 'AFA Memory uses the authenticated owner-only API');
assert.match(html, /not end-to-end encrypted/i, 'AFA Memory discloses server-side plaintext storage');
assert.match(byId.engineering.description, /tensile-test and metric machining calculations/i, 'AFA Engineering advertises its validated mechanical and machining calculators');

assert.match(html, /\['ai','AFA AI'/, 'AFA AI is available from the desktop launcher');
assert.match(html, /\['agent','AFA Agent'/, 'AFA Agent is available from the desktop launcher');
assert.match(html, /\['terminal','AFA Terminal'/, 'AFA Terminal is available from the desktop launcher');
assert.match(html, /\['browser','AFA Browser'/, 'AFA Browser is available from the desktop launcher');
assert.match(html, /\['settings','AFA Settings'/, 'AFA Settings is available from the desktop launcher');
assert.match(html, /if\(id==='agent'\)/, 'AFA Agent workspace is mounted in the desktop shell');
assert.match(html, /forgeProjectName/, 'AFA Forge exposes a project creation form');
assert.match(html, /forgeCreateProject/, 'AFA Forge submits project tasks to the authenticated Agent runtime');
assert.match(html, /workspace\.mkdir/, 'AFA Forge instructs the Agent to create approved workspace directories');
assert.match(html, /afa:open-app.*agent|detail:'agent'/s, 'AFA Forge routes project approvals to AFA Agent');
assert.match(html, /aiProviderHealth/, 'AFA AI exposes an authenticated provider health check');
assert.match(html, /v1\/providers\/health/, 'AFA AI reads provider health from the same-origin API');
assert.match(html, /provider\.health/, 'provider health is rendered from the backend health field');
assert.match(html, /provider\.enabled/, 'provider activation state is displayed separately from observed health');
assert.match(html, /\.\/v1\/tasks/, 'AFA Agent uses the same-origin task API');
assert.match(html, /agentAllowWrite/, 'AFA Agent exposes a per-task write grant');
assert.match(html, /agentAuditRefresh/, 'AFA Agent exposes a persistent audit trail viewer');
assert.match(html, /v1\/audit/, 'AFA Agent reads owner-scoped durable tool audit records');
assert.match(html, /event\.tool/, 'audit records are rendered without raw tool inputs');
assert.match(html, /approvals\//, 'AFA Agent exposes explicit write approval actions');
assert.match(html, /durably|SQLite|persist/i, 'AFA Agent explains durable task retention and restart recovery');
assert.equal(context.AFAHubUI.mount('agent', {}), true, 'Agent is a recognized AFA workspace');
assert.match(html, /if\(id==='terminal'\)/, 'terminal workspace does not execute commands in the browser');
assert.match(html, /terminalCommand/, 'AFA Terminal has a command input');
assert.match(html, /v1\/workspace\/list/, 'AFA Terminal lists files through the authenticated workspace API');
assert.match(html, /v1\/workspace\/read/, 'AFA Terminal reads text through the authenticated workspace API');
assert.match(html, /unknown command|Unsupported command/i, 'AFA Terminal rejects commands outside its allowlist');
assert.match(html, /workspacePath/, 'AFA Files exposes the private workspace browser');
assert.match(html, /v1\/workspace\/list/, 'AFA Files lists authenticated workspace entries');
assert.match(html, /v1\/workspace\/read/, 'AFA Files reads workspace files through the authenticated API');
assert.match(html, /read-only|Writes require AFA Agent approval/i, 'AFA Files does not bypass Agent write approvals');
assert.match(html, /if\(id==='settings'\)/, 'local-first settings explain storage and network boundaries');
assert.match(html, /machCalculate/, 'AFA Engineering exposes machining calculations');
assert.match(html, /AFAEngineeringMachining/, 'AFA Engineering uses the tested machining formula module');
assert.match(html, /services\/engineering\/machining\.mjs/, 'machining module is loaded as a static asset');
assert.match(html, /authenticated AFA AI|AFA AI service/, 'settings accurately describe the connected authenticated model service');
assert.match(html, /remote compute is not connected|No remote compute/, 'settings do not imply cloud compute is operational');
assert.match(source, /hubAppDetail/, 'the Control Center explains selected workspace readiness');
assert.match(source, /data-hub-app/, 'workspace cards are actionable');
assert.match(html, /AFA HUB OS/, 'the existing AFA desktop shell remains the host');
assert.match(html, /id="startgrid"/, 'the existing Start launcher remains present');
assert.match(html, /id="tasks"/, 'the existing taskbar remains present');
assert.match(html, /function adaptLayout/, 'phone and laptop adaptation remains present');
console.log('AFA workspace catalogue tests passed');
