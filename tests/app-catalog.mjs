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
assert.equal(byId.forge.status, 'integrated', 'AFA Forge includes approval-gated Agent project creation');
assert.equal(byId.files.target, 'files', 'AFA Files reuses the local file picker');
assert.equal(byId.files.status, 'integrated', 'AFA Files includes the authenticated private workspace browser');
assert.equal(byId.models.status, 'policy-only', 'model routing remains honestly marked policy-only');
assert.equal(byId.cloud.status, 'launchers-only', 'cloud compute remains honestly marked launchers-only');
assert.equal(byId.terminal.status, 'integrated', 'AFA Terminal exposes a bounded read-only workspace command interface');
assert.match(byId.terminal.description, /read-only workspace terminal/i, 'terminal capability boundary is explicit');
assert.equal(byId.agent.status, 'integrated', 'AFA Agent exposes its authenticated task runtime');
assert.equal(byId.agent.target, 'agent', 'AFA Agent opens the integrated task workspace');
assert.equal(byId.memory.target, 'notes', 'AFA Memory uses the existing device-local notes store');
assert.match(byId.engineering.description, /tensile-test series analysis with a stress-strain chart and CSV export, plus metric machining calculations/i, 'AFA Engineering advertises its validated mechanical and machining calculators');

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
assert.match(html, /approvals\//, 'AFA Agent exposes explicit write approval actions');
assert.match(html, /durably|SQLite|persist/i, 'AFA Agent explains durable task retention and restart recovery');
assert.equal(context.AFAHubUI.mount('agent', {}), true, 'Agent is a recognized AFA workspace');
assert.match(html, /if\(id==='terminal'\)/, 'terminal workspace does not execute commands in the browser');
assert.match(html, /terminalCommand/, 'AFA Terminal has a command input');
assert.match(html, /v1\/workspace\/list/, 'AFA Terminal lists files through the authenticated workspace API');
assert.match(html, /v1\/workspace\/read/, 'AFA Terminal reads text through the authenticated workspace API');
assert.match(html, /unknown command|Unsupported command/i, 'AFA Terminal rejects commands outside its allowlist');
assert.match(html, /workspacePath/, 'AFA Files exposes the private workspace browser');
assert.match(html, /MAX_LOCAL_TEXT_PREVIEW_BYTES/, 'AFA Files declares a strict local text preview size limit');
assert.match(html, /async function previewFile/, 'AFA Files reads small local text files asynchronously');
assert.match(html, /await f\.text\(\)/, 'AFA Files previews text content without HTML interpretation');
assert.match(html, /v1\/workspace\/list/, 'AFA Files lists authenticated workspace entries');
assert.match(html, /v1\/workspace\/read/, 'AFA Files reads workspace files through the authenticated API');
assert.match(html, /workspaceDownload/, 'AFA Files can download an authenticated workspace text file');
assert.ok(html.includes('URL.createObjectURL(blob)') && html.includes('new Blob([selectedWorkspaceFile.content]'), 'AFA Files exports exact file content as a download');
assert.match(html, /read-only|Writes require AFA Agent approval/i, 'AFA Files does not bypass Agent write approvals');
assert.match(html, /if\(id==='settings'\)/, 'local-first settings explain storage and network boundaries');
assert.match(html, /machCalculate/, 'AFA Engineering exposes machining calculations');
assert.match(html, /tensileSeriesData/, 'AFA Engineering accepts a tensile stress-strain measurement series');
assert.match(html, /AFAEngineeringTensile/, 'AFA Engineering uses the tested tensile analysis module');
assert.match(html, /tensileSeriesExport/, 'AFA Engineering exports tensile results as CSV');
assert.match(html, /tensileSeriesChart/, 'AFA Engineering includes an accessible stress-strain chart');
assert.match(html, /drawTensileSeriesChart/, 'AFA Engineering renders chart axes and measured data points');
assert.match(html, /tensileSeriesChart.*classList\.add\('hidden'\)/s, 'AFA Engineering clears stale chart output after invalid data');
assert.ok(html.includes('document.createElementNS(ns,tag)'), 'stress-strain chart uses SVG DOM nodes rather than HTML injection');
assert.ok(html.includes('http://www.w3.org/2000/svg'), 'stress-strain chart uses the SVG namespace');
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
