'use strict';
((root) => {
  const STORAGE_KEY = 'afa.router.policy.v1';
  const PROVIDERS = [
    { id: 'ollama', name: 'Ollama', tier: 'free', detail: 'Local or self-hosted models; requires a reachable, authenticated adapter.' },
    { id: 'gemini', name: 'Google Gemini', tier: 'free', detail: 'Use an available free tier or quota where offered; limits and model access can change.' },
    { id: 'deepseek', name: 'DeepSeek', tier: 'free', detail: 'Free access depends on the selected product and current availability; API use may be paid.' },
    { id: 'openai-compatible', name: 'OpenAI-compatible APIs', tier: 'paid', detail: 'Optional paid provider class; credentials belong in a future secure backend, never this browser UI.' }
  ];
  const APP_CATALOG = [
    { id: 'ai', name: 'AFA AI', group: 'Intelligence', status: 'integrated', description: 'Authenticated same-origin model router with local Ollama and optional approval-gated remote providers.', target: 'ai' },
    { id: 'agent', name: 'AFA Agent', group: 'Intelligence', status: 'integrated', description: 'Authenticated task workspace with structured local Ollama planning, persistent memory, permission grants, explicit write approvals and optional approval-gated Crossref and arXiv research.', target: 'agent' },
    { id: 'research', name: 'AFA Research', group: 'Research', status: 'local-and-external', description: 'Use the local research desk; AFA Agent can search Crossref metadata and arXiv preprints when the server enables network permission and each search is approved.', target: 'research' },
    { id: 'forge', name: 'AFA Forge', group: 'Development', status: 'local-sandbox', description: 'Draft HTML and preview it in the existing sandboxed scratchpad.', target: 'studio' },
    { id: 'terminal', name: 'AFA Terminal', group: 'Execution', status: 'not-connected', description: 'No shell or remote command execution is enabled. A future terminal requires an authenticated sandbox.' },
    { id: 'files', name: 'AFA Files', group: 'Local tools', status: 'device-local', description: 'Open only files and folders explicitly selected through the browser file picker.', target: 'files' },
    { id: 'models', name: 'AFA Models', group: 'Intelligence', status: 'policy-only', description: 'Configure Ollama, Gemini and DeepSeek preference. No model requests are sent in this release.', target: 'models' },
    { id: 'cloud', name: 'AFA Cloud', group: 'Infrastructure', status: 'launchers-only', description: 'Open Colab and Kaggle launch pages. No VM, GPU or paid compute is provisioned.', target: 'compute' },
    { id: 'engineering', name: 'AFA Engineering', group: 'Engineering', status: 'implemented-local', description: 'Run the existing tensile-test workflow and safe engineering calculations.', target: 'engineering' },
    { id: 'browser', name: 'AFA Browser', group: 'Research', status: 'external-launcher', description: 'Open the system browser through a public search page. Managed browsing and automation are not connected.', url: 'https://www.google.com' },
    { id: 'memory', name: 'AFA Memory', group: 'Intelligence', status: 'integrated', description: 'Authenticated, durable project memory with owner-scoped search, save and delete operations; agents can search and save with explicit write approval.', target: 'memory' },
    { id: 'settings', name: 'AFA Settings', group: 'System', status: 'local-info', description: 'Review this shell\'s current local-first boundaries. Account, sync and remote policy settings are not connected.' }
  ];
  const WORKFLOWS = [
    { id: 'tensile', name: 'Tensile test analysis', category: 'Mechanical', target: 'engineering', state: 'implemented', detail: 'Calculate engineering stress, strain and secant modulus; save locally or export a report.' },
    { id: 'engineering-calc', name: 'Engineering calculations', category: 'Mechanical', target: 'calculator', state: 'implemented', detail: 'Run local, safe arithmetic and engineering formula calculations.' },
    { id: 'research', name: 'Technical research sprint', category: 'Research', target: 'research', state: 'implemented', detail: 'Search public research sources and keep working notes locally; optional Crossref agent research requires an explicit network grant and per-search approval.' },
    { id: 'prototype', name: 'Code and prototype', category: 'Development', target: 'studio', state: 'implemented', detail: 'Draft HTML locally and preview it in a sandboxed frame.' },
    { id: 'design', name: 'CAD model design', category: 'CAD', url: 'https://cad.onshape.com', state: 'external', detail: 'Open the Onshape browser CAD service; account and service availability are external.' },
    { id: 'compute-fea', name: 'FEA / simulation workspace', category: 'Simulation', target: 'compute', state: 'planned', detail: 'Remote simulation execution is not connected. Use this as a planning entry only.' },
    { id: 'cam', name: 'CAM and toolpath planning', category: 'Manufacturing', target: 'compute', state: 'planned', detail: 'No CAM engine or remote workstation is provisioned by this release.' },
    { id: 'plc', name: 'PLC / automation development', category: 'Automation', target: 'compute', state: 'planned', detail: 'No PLC runtime, hardware connection or remote execution is connected.' },
    { id: 'browser-agent', name: 'Browser research agent', category: 'Agent tools', target: 'research', state: 'planned', detail: 'Authenticated browser control, crawling and agent execution are not connected to this static shell.' },
    { id: 'linux-workstation', name: 'Secure Linux workstation', category: 'Remote workstation', target: 'compute', state: 'planned', detail: 'No authenticated SSH, terminal session, remote filesystem or personal compute node is connected.' },
    { id: 'windows-desktop', name: 'Remote Windows desktop', category: 'Remote workstation', target: 'compute', state: 'planned', detail: 'No Windows VM, RDP gateway or remote desktop session is provisioned.' },
    { id: 'ai-engineering', name: 'AI-assisted engineering review', category: 'AI workflow', target: 'models', state: 'planned', detail: 'The provider policy UI exists, but model inference, tool execution and agent memory are not connected.' },
    { id: 'report', name: 'Engineering report drafting', category: 'Documentation', target: 'notes', state: 'local', detail: 'Draft and retain report notes locally; document generation/export can be added later.' }
  ];
  const PROVIDER_IDS = PROVIDERS.map((p) => p.id);
  function defaultPolicy() {
    return { mode: 'free-first', failoverOnError: true, allowPaidFallback: false, providerOrder: ['ollama', 'gemini', 'deepseek', 'openai-compatible'] };
  }
  function normalizePolicy(value) {
    const input = value && typeof value === 'object' ? value : {};
    const requested = Array.isArray(input.providerOrder) ? input.providerOrder : [];
    const order = [];
    requested.forEach((id) => { if (PROVIDER_IDS.includes(id) && !order.includes(id)) order.push(id); });
    PROVIDER_IDS.forEach((id) => { if (!order.includes(id)) order.push(id); });
    return {
      mode: 'free-first',
      failoverOnError: input.failoverOnError !== false,
      allowPaidFallback: input.allowPaidFallback === true,
      providerOrder: order
    };
  }
  function chooseProvider(policyInput, states, paidApproved) {
    const policy = normalizePolicy(policyInput);
    const availability = states && typeof states === 'object' ? states : {};
    const ordered = policy.providerOrder.map((id) => PROVIDERS.find((p) => p.id === id)).filter(Boolean);
    const free = ordered.filter((p) => p.tier === 'free');
    const paid = ordered.filter((p) => p.tier === 'paid');
    const eligible = free.concat(policy.allowPaidFallback && paidApproved === true ? paid : []);
    if (!policy.failoverOnError) {
      const first = eligible[0];
      return first && availability[first.id] === 'connected' ? first : null;
    }
    return eligible.find((provider) => availability[provider.id] === 'connected') || null;
  }
  function workflows() { return WORKFLOWS.map((item) => ({ ...item })); }
  function apps() { return APP_CATALOG.map((item) => ({ ...item })); }
  function loadPolicy(storage) {
    try { return normalizePolicy(JSON.parse(storage.getItem(STORAGE_KEY) || 'null')); }
    catch { return defaultPolicy(); }
  }
  function savePolicy(storage, value) {
    const normalized = normalizePolicy(value);
    storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }
  function mount(id, element) {
    if (!element || !['hub', 'models', 'workflows', 'compute', 'agent', 'ai', 'memory'].includes(id)) return false;
    if (id === 'hub') renderControlCenter(element);
    if (id === 'models') renderModelRouter(element);
    if (id === 'workflows') renderWorkflows(element);
    if (id === 'compute') renderCompute(element);
    if (id === 'memory') renderMemory(element);
    return true;
  }
  function renderControlCenter(element) {
    element.innerHTML = '<div class="hub-head"><div><p class="hub-kicker">AFA ENGINEERING ECOSYSTEM</p><h2>Control Center</h2><p class="muted">Twelve AFA workspaces, with implementation state shown explicitly.</p></div><span class="hub-state">LOCAL SHELL</span></div><div class="hub-stats"><div class="hub-stat"><b>12 workspaces</b><span>One consistent catalogue for intelligence, engineering, files and infrastructure</span></div><div class="hub-stat"><b>Free-first intelligence</b><span>Authenticated AFA AI chat and local structured agent execution; remote providers remain separately gated</span></div><div class="hub-stat"><b>Owner-controlled spend</b><span>Paid fallback remains disabled by default and requires per-task approval</span></div></div><h3>Workspaces</h3><div class="hub-cards">' + APP_CATALOG.map((app) => '<button class="hub-card" data-hub-app="' + app.id + '"><b>' + escapeHtml(app.name) + '</b><span>' + escapeHtml(app.group) + ' · ' + escapeHtml(app.status.toUpperCase()) + '</span></button>').join('') + '</div><p id="hubAppDetail" class="hub-note" aria-live="polite">Select a workspace to open its available local tool or inspect its current capability boundary.</p>';
    element.querySelectorAll('[data-hub-app]').forEach((button) => button.addEventListener('click', () => {
      const app = APP_CATALOG.find((item) => item.id === button.dataset.hubApp);
      const detail = element.querySelector('#hubAppDetail');
      detail.textContent = app.name + ' — ' + app.status.toUpperCase() + '. ' + app.description;
      if (app.url) root.open(app.url, '_blank', 'noopener,noreferrer');
      else if (app.target) root.dispatchEvent(new CustomEvent('afa:open-app', { detail: app.target }));
    }));
  }
  function renderModelRouter(element) {
    const policy = loadPolicy(root.localStorage);
    element.innerHTML = '<div class="hub-head"><div><p class="hub-kicker">INTELLIGENCE CONTROL PLANE</p><h2>AI Model Router</h2><p class="muted">Configure the intended provider order. This release stores policy locally; it does not send prompts to any model.</p></div><span class="hub-state">POLICY ONLY</span></div><div class="hub-panel"><div class="hub-row"><div><b>Routing strategy</b><p class="muted">Free-first: local/free options are considered before optional paid providers.</p></div><span class="hub-chip">FREE-FIRST</span></div><label class="hub-toggle"><input id="hubFailover" type="checkbox" ' + (policy.failoverOnError ? 'checked' : '') + '> Try the next eligible provider after a connection or provider error</label><label class="hub-toggle"><input id="hubPaid" type="checkbox" ' + (policy.allowPaidFallback ? 'checked' : '') + '> Enable paid providers as a possible fallback (still requires per-task approval)</label><h3>Provider priority</h3><p class="muted">Move providers to define preference within the free-first policy.</p><ol class="hub-provider-list" id="hubProviderList">' + policy.providerOrder.map((id, index) => { const p = PROVIDERS.find((item) => item.id === id); return '<li data-provider="' + p.id + '"><span><b>' + escapeHtml(p.name) + '</b><small>' + escapeHtml(p.detail) + '</small></span><span class="hub-provider-actions"><em>' + (p.tier === 'free' ? 'FREE / LOCAL' : 'OPTIONAL PAID') + '</em><button type="button" data-move="up" aria-label="Move ' + escapeHtml(p.name) + ' up" ' + (index === 0 ? 'disabled' : '') + '>↑</button><button type="button" data-move="down" aria-label="Move ' + escapeHtml(p.name) + ' down" ' + (index === policy.providerOrder.length - 1 ? 'disabled' : '') + '>↓</button></span></li>'; }).join('') + '</ol><div class="hub-actions"><button class="btn" id="hubSavePolicy">Save local policy</button><button class="btn secondary" id="hubPreviewRoute">Preview route</button></div><label class="hub-toggle hub-approval"><input id="hubPaidApproval" type="checkbox"> Approve paid fallback for this preview only</label><p id="hubRouteResult" class="hub-note" aria-live="polite">This is a local policy preview only. Actual model routing uses the server-side AFA AI configuration.</p></div><h3>Provider routing ownership</h3><div class="hub-cards">' + PROVIDERS.map((p) => '<div class="hub-card"><b>' + escapeHtml(p.name) + '</b><span>' + (p.tier === 'paid' ? 'OPTIONAL PAID' : 'FREE / LOCAL OPTION') + '</span><span class="hub-state">SERVER MANAGED</span></div>').join('') + '</div><p class="hub-note">No API keys are requested or stored here. This panel only saves a local preference preview; it does not override server routing. The AFA AI workspace uses the server-owned credentials, provider order, health checks, quotas, retries, privacy controls and audit logs. Check actual provider reachability in AFA AI. Free-tier availability is provider-controlled and may change.</p>';
    let current = policy;
    const list = element.querySelector('#hubProviderList');
    function readPolicy() {
      return normalizePolicy({ failoverOnError: element.querySelector('#hubFailover').checked, allowPaidFallback: element.querySelector('#hubPaid').checked, providerOrder: Array.from(list.querySelectorAll('[data-provider]')).map((li) => li.dataset.provider) });
    }
    function refreshOrder() {
      current = readPolicy();
      const ordered = current.providerOrder.map((providerId) => '<li data-provider="' + providerId + '"><span><b>' + escapeHtml(PROVIDERS.find((p) => p.id === providerId).name) + '</b><small>' + escapeHtml(PROVIDERS.find((p) => p.id === providerId).detail) + '</small></span><span class="hub-provider-actions"><em>' + (PROVIDERS.find((p) => p.id === providerId).tier === 'free' ? 'FREE / LOCAL' : 'OPTIONAL PAID') + '</em><button type="button" data-move="up">↑</button><button type="button" data-move="down">↓</button></span></li>');
      list.innerHTML = ordered.join('');
      Array.from(list.children).forEach((li, index, all) => { li.querySelector('[data-move="up"]').disabled = index === 0; li.querySelector('[data-move="down"]').disabled = index === all.length - 1; });
    }
    list.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-move]');
      if (!button) return;
      const rows = Array.from(list.querySelectorAll('[data-provider]'));
      const index = rows.indexOf(button.closest('[data-provider]'));
      const target = button.dataset.move === 'up' ? index - 1 : index + 1;
      if (target < 0 || target >= rows.length) return;
      if (target < index) list.insertBefore(rows[index], rows[target]); else list.insertBefore(rows[target], rows[index]);
      refreshOrder();
    });
    element.querySelector('#hubSavePolicy').addEventListener('click', () => {
      current = savePolicy(root.localStorage, readPolicy());
      element.querySelector('#hubRouteResult').textContent = 'Local preview policy saved. This does not change server-side routing; no model request was sent.';
    });
    element.querySelector('#hubPreviewRoute').addEventListener('click', () => {
      current = readPolicy();
      const approved = element.querySelector('#hubPaidApproval').checked;
      const selected = chooseProvider(current, {}, approved);
      element.querySelector('#hubRouteResult').textContent = selected ? 'Preview selected ' + selected.name + '. No request was sent.' : 'No live provider state is available in this local preview. No request was sent and no compute or billing was started.';
    });
  }
  function renderMemory(element) {
    element.innerHTML = '<div class="hub-head"><div><p class="hub-kicker">PERSISTENT KNOWLEDGE</p><h2>AFA Memory</h2><p class="muted">Owner-scoped project facts, engineering decisions and reusable notes.</p></div><span class="hub-state">SERVER MEMORY</span></div><div class="hub-panel"><div class="hub-row"><b>Account session</b><span id="memorySession" class="hub-disconnected">CHECKING</span></div><p id="memoryNotice" class="hub-note" aria-live="polite">Checking the AFA account session…</p><button class="btn secondary" id="memorySignIn">Open AFA AI sign-in</button></div><div class="hub-panel"><label for="memorySearch" class="muted">Search saved memory</label><div class="hub-actions"><input id="memorySearch" maxlength="200" placeholder="Search project decisions, engineering notes…"><button class="btn secondary" id="memorySearchButton">Search</button><button class="btn secondary" id="memoryRefresh">Refresh</button></div><h3>Save a memory</h3><label for="memoryTitle" class="muted">Title</label><input id="memoryTitle" maxlength="120" placeholder="Short descriptive title" style="width:100%;margin:6px 0"><label for="memoryContent" class="muted">Content</label><textarea id="memoryContent" maxlength="20000" placeholder="Record a project fact, engineering decision or reusable note…" style="width:100%;min-height:110px;margin:6px 0"></textarea><label for="memoryTags" class="muted">Tags (comma-separated)</label><input id="memoryTags" maxlength="500" placeholder="AFA, engineering, architecture" style="width:100%;margin:6px 0"><button class="btn" id="memorySave">Save to AFA Memory</button></div><div class="hub-row"><b>Saved records</b><span id="memoryCount" class="muted">0 records</span></div><div id="memoryItems" aria-live="polite"></div>';
    const session = element.querySelector('#memorySession');
    const notice = element.querySelector('#memoryNotice');
    const items = element.querySelector('#memoryItems');
    const count = element.querySelector('#memoryCount');
    let authenticated = false;

    function renderItems(records) {
      items.replaceChildren();
      count.textContent = records.length + ' records';
      if (!records.length) {
        const empty = element.ownerDocument.createElement('p');
        empty.className = 'muted';
        empty.textContent = 'No matching saved memories.';
        items.append(empty);
        return;
      }
      for (const record of records) {
        const card = element.ownerDocument.createElement('article');
        card.className = 'hub-panel';
        const title = element.ownerDocument.createElement('h3');
        title.textContent = record.title;
        const meta = element.ownerDocument.createElement('p');
        meta.className = 'muted';
        meta.textContent = 'Updated ' + new Date(record.updatedAt).toLocaleString() + (record.tags?.length ? ' · ' + record.tags.join(', ') : '');
        const content = element.ownerDocument.createElement('pre');
        content.className = 'hub-note';
        content.style.whiteSpace = 'pre-wrap';
        content.textContent = record.content;
        const remove = element.ownerDocument.createElement('button');
        remove.className = 'btn secondary';
        remove.textContent = 'Delete memory';
        remove.onclick = async () => {
          remove.disabled = true;
          try {
            const response = await fetch('./v1/memory/' + encodeURIComponent(record.id), {
              method: 'DELETE', credentials: 'same-origin'
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Memory could not be deleted.');
            notice.textContent = 'Memory deleted.';
            await refresh();
          } catch (error) {
            notice.textContent = error.message;
            remove.disabled = false;
          }
        };
        card.append(title, meta, content, remove);
        items.append(card);
      }
    }

    async function refresh() {
      try {
        const sessionResponse = await fetch('./v1/session', { credentials: 'same-origin', cache: 'no-store' });
        authenticated = sessionResponse.ok;
        session.textContent = authenticated ? 'AUTHENTICATED' : 'SIGNED OUT';
        session.className = authenticated ? 'hub-ready' : 'hub-disconnected';
        if (!authenticated) {
          notice.textContent = 'Sign in through AFA AI to access your private server-side memory.';
          renderItems([]);
          return;
        }
        const query = element.querySelector('#memorySearch').value.trim();
        const response = await fetch('./v1/memory' + (query ? '?q=' + encodeURIComponent(query) : ''), {
          credentials: 'same-origin', cache: 'no-store'
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'AFA Memory service unavailable.');
        notice.textContent = 'Memory is stored on the configured AFA server, scoped to your account. Agents can search it; saving or deleting through an agent requires explicit approval.';
        renderItems(data.memories || []);
      } catch (error) {
        authenticated = false;
        session.textContent = 'UNAVAILABLE';
        session.className = 'hub-disconnected';
        notice.textContent = error.message;
        renderItems([]);
      }
    }

    element.querySelector('#memorySignIn').onclick = () => root.dispatchEvent(new CustomEvent('afa:open-app', { detail: 'ai' }));
    element.querySelector('#memorySearchButton').onclick = refresh;
    element.querySelector('#memoryRefresh').onclick = refresh;
    element.querySelector('#memorySave').onclick = async () => {
      const title = element.querySelector('#memoryTitle').value.trim();
      const content = element.querySelector('#memoryContent').value.trim();
      const tags = element.querySelector('#memoryTags').value.split(',').map(tag => tag.trim()).filter(Boolean);
      const button = element.querySelector('#memorySave');
      if (!authenticated || !title || !content) {
        notice.textContent = 'Sign in and provide both a title and memory content.';
        return;
      }
      button.disabled = true;
      try {
        const response = await fetch('./v1/memory', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title, content, tags })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Memory could not be saved.');
        element.querySelector('#memoryTitle').value = '';
        element.querySelector('#memoryContent').value = '';
        element.querySelector('#memoryTags').value = '';
        element.querySelector('#memorySearch').value = '';
        notice.textContent = 'Memory saved to your AFA account.';
        await refresh();
      } catch (error) {
        notice.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
    refresh();
  }

  function renderWorkflows(element) {
    element.innerHTML = '<div class="hub-head"><div><p class="hub-kicker">ENGINEERING EXECUTION</p><h2>Workflow Launcher</h2><p class="muted">A practical catalog spanning local engineering tools, research, development and future remote workloads.</p></div><span class="hub-state">MIXED READINESS</span></div><div class="hub-workflows">' + WORKFLOWS.map((item) => '<article class="hub-workflow"><div class="hub-workflow-top"><span class="hub-category">' + escapeHtml(item.category) + '</span><span class="hub-readiness ' + item.state + '">' + item.state.toUpperCase() + '</span></div><h3>' + escapeHtml(item.name) + '</h3><p>' + escapeHtml(item.detail) + '</p><button class="btn secondary" data-workflow="' + item.id + '">' + (item.url ? 'Open external tool' : item.state === 'planned' ? 'View compute options' : 'Open workflow') + '</button></article>').join('') + '</div><p class="hub-note">IMPLEMENTED means the local workflow is present. EXTERNAL means a separate website opens. PLANNED means no execution engine is connected yet.</p>';
    element.querySelectorAll('[data-workflow]').forEach((button) => button.addEventListener('click', () => {
      const item = WORKFLOWS.find((workflow) => workflow.id === button.dataset.workflow);
      if (item.url) root.open(item.url, '_blank', 'noopener,noreferrer');
      else root.dispatchEvent(new CustomEvent('afa:open-app', { detail: item.target }));
    }));
  }
  function renderCompute(element) {
    element.innerHTML = '<div class="hub-head"><div><p class="hub-kicker">DISTRIBUTED COMPUTE CONTROL</p><h2>Compute Fabric</h2><p class="muted">Choose the right execution class without pretending this shell already owns a remote machine.</p></div><span class="hub-state">NO VM CONNECTED</span></div><div class="hub-cards"><article class="hub-card"><b>On-device / browser</b><span>Local calculations, notes and lightweight previews. Available now.</span><strong class="hub-ready">AVAILABLE</strong></article><article class="hub-card"><b>Google Colab</b><span>Free-tier notebook launch; GPU availability and quotas are controlled by Google.</span><button class="btn secondary" data-compute-url="https://colab.research.google.com">Open Colab</button></article><article class="hub-card"><b>Kaggle Notebooks</b><span>Free-tier notebook launch; session, accelerator and quota limits apply.</span><button class="btn secondary" data-compute-url="https://www.kaggle.com/code">Open Kaggle</button></article><article class="hub-card"><b>Ollama / personal node</b><span>Planned connection to a user-controlled local or remote model host. Not connected in this release.</span><strong class="hub-disconnected">NOT CONNECTED</strong></article><article class="hub-card"><b>Optional paid GPU / VM (RunPod)</b><span>RunPod or another approved provider can be evaluated later. No account, VM, GPU or billing is activated here.</span><strong class="hub-blocked">DISABLED · OWNER APPROVAL REQUIRED</strong></article></div><div class="hub-panel"><h3>Workload placement policy</h3><ul class="hub-list"><li><b>Local:</b> notes, calculator, small text tasks and lightweight previews.</li><li><b>Free remote:</b> notebook experiments when free quota and session availability permit.</li><li><b>Personal compute:</b> Ollama or a secured personal Linux workstation after authenticated integration.</li><li><b>Paid remote:</b> GPU/VM workloads only after a cost estimate and explicit per-action approval.</li></ul><p class="hub-note">This is a launch and planning surface, not a cloud orchestrator. It does not provision, start, stop, monitor or connect to a VM.</p></div>';
    element.querySelectorAll('[data-compute-url]').forEach((button) => button.addEventListener('click', () => root.open(button.dataset.computeUrl, '_blank', 'noopener,noreferrer')));
  }
  root.AFAHubCore = { providers: () => PROVIDERS.map((item) => ({ ...item })), defaultPolicy, normalizePolicy, chooseProvider, workflows, apps, loadPolicy, savePolicy };
  root.AFAHubUI = { mount };
})(globalThis);
