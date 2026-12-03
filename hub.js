'use strict';
((root) => {
  const STORAGE_KEY = 'afa.router.policy.v1';
  const PROVIDERS = [
    { id: 'ollama', name: 'Ollama local', tier: 'free', detail: 'Direct browser-to-device inference; local server and CORS permission required.' },
    { id: 'cloudflare-ai', name: 'Cloudflare Workers AI', tier: 'free', detail: 'Uses the Cloudflare AI binding and its daily free neuron allocation; model allowlist enforced.' },
    { id: 'gemini', name: 'Google Gemini API', tier: 'free', detail: 'Free-tier model allowlist enforced by the gateway; quotas remain Google-controlled.' },
    { id: 'openrouter', name: 'OpenRouter free models', tier: 'free', detail: 'Use openrouter/free or model IDs ending in :free; provider rate limits apply.' },
    { id: 'deepseek', name: 'DeepSeek API', tier: 'paid', detail: 'API is pay-as-you-go; free chat app access is not API credit.' },
    { id: 'kimi', name: 'Kimi / Moonshot API', tier: 'paid', detail: 'OpenAI-compatible pay-as-you-go API.' },
    { id: 'perplexity', name: 'Perplexity API', tier: 'paid', detail: 'Optional paid API; use only with explicit per-task approval.' }
  ];
  const APP_CATALOG = [
    { id: 'hub', name: 'AFA Control Center', group: 'System', status: 'local' },
    { id: 'models', name: 'AI Model Router', group: 'Intelligence', status: 'policy-only' },
    { id: 'workflows', name: 'Engineering Workflows', group: 'Engineering', status: 'local-and-links' },
    { id: 'compute', name: 'Compute Fabric', group: 'Infrastructure', status: 'launchers-only' },
    { id: 'files', name: 'Files', group: 'Local tools', status: 'local' },
    { id: 'notes', name: 'Notes', group: 'Local tools', status: 'local' },
    { id: 'calculator', name: 'Engineering Calculator', group: 'Local tools', status: 'local' },
    { id: 'engineering', name: 'Tensile Test Lab', group: 'Engineering', status: 'local' },
    { id: 'studio', name: 'Code Scratchpad', group: 'Development', status: 'local' },
    { id: 'research', name: 'Research Desk', group: 'Research', status: 'external-search' }
  ];
  const WORKFLOWS = [
    { id: 'tensile', name: 'Tensile test analysis', category: 'Mechanical', target: 'engineering', state: 'implemented', detail: 'Calculate engineering stress, strain and secant modulus; save locally or export a report.' },
    { id: 'engineering-calc', name: 'Engineering calculations', category: 'Mechanical', target: 'calculator', state: 'implemented', detail: 'Run local, safe arithmetic and engineering formula calculations.' },
    { id: 'research', name: 'Technical research sprint', category: 'Research', target: 'research', state: 'implemented', detail: 'Search public research sources and keep working notes on this device.' },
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
    return { mode: 'free-first', failoverOnError: true, allowPaidFallback: false, providerOrder: ['ollama', 'cloudflare-ai', 'gemini', 'openrouter', 'deepseek', 'kimi', 'perplexity'] };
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
    if (!element || !['hub', 'models', 'workflows', 'compute'].includes(id)) return false;
    if (id === 'hub') renderControlCenter(element);
    if (id === 'models') renderModelRouter(element);
    if (id === 'workflows') renderWorkflows(element);
    if (id === 'compute') renderCompute(element);
    return true;
  }
  function renderControlCenter(element) {
    element.innerHTML = '<div class="hub-head"><div><p class="hub-kicker">AFA ENGINEERING ECOSYSTEM</p><h2>Control Center</h2><p class="muted">One lightweight desktop for local tools, engineering workflows and future connected services.</p></div><span class="hub-state">LOCAL SHELL</span></div><div class="hub-stats"><div class="hub-stat"><b>Local-first</b><span>Notes, calculator, scratchpad and tensile workflow</span></div><div class="hub-stat"><b>Free-first</b><span>Provider policy prepared; no model dispatch connected</span></div><div class="hub-stat"><b>Remote compute</b><span>Launch links only; no VM or GPU provisioned</span></div></div><h3>Workspaces</h3><div class="hub-cards">' + APP_CATALOG.map((app) => '<button class="hub-card" data-hub-app="' + app.id + '"><b>' + escapeHtml(app.name) + '</b><span>' + escapeHtml(app.group) + ' · ' + escapeHtml(app.status) + '</span></button>').join('') + '</div><p class="hub-note">Connection labels are deliberately conservative. A link opening another website is not an authenticated integration.</p>';
    element.querySelectorAll('[data-hub-app]').forEach((button) => button.addEventListener('click', () => root.dispatchEvent(new CustomEvent('afa:open-app', { detail: button.dataset.hubApp }))));
  }
  function renderModelRouter(element) {
    const policy = loadPolicy(root.localStorage);
    element.innerHTML = '<div class="hub-head"><div><p class="hub-kicker">INTELLIGENCE CONTROL PLANE</p><h2>AI Model Router</h2><p class="muted">Live adapter client with free-first failover. Cloud keys stay in the gateway; this browser stores only a session access token.</p></div><span class="hub-state">ADAPTER CLIENT</span></div><div class="hub-panel"><div class="hub-row"><div><b>Routing strategy</b><p class="muted">Free-first: local/free options are considered before optional paid providers.</p></div><span class="hub-chip">FREE-FIRST</span></div><label class="hub-toggle"><input id="hubFailover" type="checkbox" ' + (policy.failoverOnError ? 'checked' : '') + '> Try the next eligible provider after a connection or provider error</label><label class="hub-toggle"><input id="hubPaid" type="checkbox" ' + (policy.allowPaidFallback ? 'checked' : '') + '> Enable paid providers as a possible fallback (still requires per-task approval)</label><h3>Provider priority</h3><p class="muted">Move providers to define preference within the free-first policy.</p><ol class="hub-provider-list" id="hubProviderList">' + policy.providerOrder.map((id, index) => { const p = PROVIDERS.find((item) => item.id === id); return '<li data-provider="' + p.id + '"><span><b>' + escapeHtml(p.name) + '</b><small>' + escapeHtml(p.detail) + '</small></span><span class="hub-provider-actions"><em>' + (p.tier === 'free' ? 'FREE / LOCAL' : 'OPTIONAL PAID') + '</em><button type="button" data-move="up" aria-label="Move ' + escapeHtml(p.name) + ' up" ' + (index === 0 ? 'disabled' : '') + '>↑</button><button type="button" data-move="down" aria-label="Move ' + escapeHtml(p.name) + ' down" ' + (index === policy.providerOrder.length - 1 ? 'disabled' : '') + '>↓</button></span></li>'; }).join('') + '</ol><div class="hub-actions"><button class="btn" id="hubSavePolicy">Save local policy</button><button class="btn secondary" id="hubPreviewRoute">Preview route</button></div><label class="hub-toggle hub-approval"><input id="hubPaidApproval" type="checkbox"> Approve paid fallback for this preview only</label><p id="hubRouteResult" class="hub-note" aria-live="polite">Configure a gateway and at least one reachable provider to send a test message.</p></div><h3>Provider connection state</h3><div class="hub-cards">' + PROVIDERS.map((p) => '<div class="hub-card"><b>' + escapeHtml(p.name) + '</b><span>' + (p.tier === 'paid' ? 'OPTIONAL PAID' : 'FREE / LOCAL OPTION') + '</span><span class="hub-disconnected">NOT CONNECTED</span></div>').join('') + '</div><p class="hub-note">Cloud API keys are never entered into this page. Configure them as encrypted Worker secrets. GitHub Models has been retired; Cloud Code is an IDE extension, not an inference API.</p>';
    const chatPanel = document.createElement('section');
    chatPanel.className = 'hub-panel';
    chatPanel.innerHTML = '<h3>Live model connection</h3><p class="muted">Cloud providers require the separately deployed AFA gateway. Ollama connects directly to the local device.</p><div class="grid"><label>Gateway URL<input id="afaGatewayUrl" placeholder="https://your-gateway.workers.dev" style="width:100%"></label><label>Gateway access token (session only)<input id="afaGatewayToken" type="password" autocomplete="off" placeholder="Worker access token" style="width:100%"></label><label>Ollama URL<input id="afaOllamaUrl" value="http://127.0.0.1:11434" style="width:100%"></label><label>Ollama model<input id="afaOllamaModel" value="qwen2.5:0.5b" style="width:100%"></label><label>Cloudflare AI model<input id="afaCloudflareModel" value="@cf/meta/llama-3.1-8b-instruct-fast" style="width:100%"></label><label>Gemini model<input id="afaGeminiModel" value="gemini-2.5-flash" style="width:100%"></label><label>OpenRouter free model<input id="afaOpenRouterModel" value="openrouter/free" style="width:100%"></label><label>DeepSeek model<input id="afaDeepSeekModel" value="deepseek-flash" style="width:100%"></label><label>Kimi model<input id="afaKimiModel" value="kimi-k3" style="width:100%"></label><label>Perplexity model<input id="afaPerplexityModel" value="sonar" style="width:100%"></label></div><div class="hub-actions"><button class="btn secondary" id="afaCheckGateway">Check gateway</button><button class="btn secondary" id="afaSaveConnection">Save session settings</button></div><p id="afaConnectionStatus" class="hub-note" aria-live="polite">Gateway not checked. Provider secrets are not stored in the browser.</p><label for="afaPrompt"><b>Message to AFA</b></label><textarea id="afaPrompt" placeholder="Ask a question or describe an engineering task…"></textarea><label class="hub-toggle"><input id="afaPaidTaskApproval" type="checkbox"> I approve trying configured paid APIs for this task after free providers fail. Provider charges may apply.</label><div class="hub-actions"><button class="btn" id="afaSendPrompt">Run free-first route</button><button class="btn secondary" id="afaClearChat">Clear response</button></div><div id="afaModelResponse" class="hub-note" aria-live="polite">No request sent.</div>';
    element.append(chatPanel);
    const byId = (id) => chatPanel.querySelector('#' + id);
    try {
      byId('afaGatewayUrl').value = root.sessionStorage.getItem('afa.gateway.url') || 'https://afa-model-gateway.afa-hub.workers.dev';
      byId('afaGatewayToken').value = root.sessionStorage.getItem('afa.gateway.token') || '';
      byId('afaOllamaUrl').value = root.sessionStorage.getItem('afa.ollama.url') || byId('afaOllamaUrl').value;
      byId('afaOllamaModel').value = root.sessionStorage.getItem('afa.ollama.model') || byId('afaOllamaModel').value;
    } catch {}
    function connectionConfig() {
      return {
        gatewayUrl: byId('afaGatewayUrl').value.trim(),
        gatewayToken: byId('afaGatewayToken').value.trim(),
        ollamaUrl: byId('afaOllamaUrl').value.trim(),
        ollamaModel: byId('afaOllamaModel').value.trim(),
        models: {
          'cloudflare-ai': byId('afaCloudflareModel').value.trim(),
          gemini: byId('afaGeminiModel').value.trim(),
          openrouter: byId('afaOpenRouterModel').value.trim(),
          deepseek: byId('afaDeepSeekModel').value.trim(),
          kimi: byId('afaKimiModel').value.trim(),
          perplexity: byId('afaPerplexityModel').value.trim()
        }
      };
    }
    function saveConnection() {
      const cfg = connectionConfig();
      try {
        root.sessionStorage.setItem('afa.gateway.url', cfg.gatewayUrl);
        root.sessionStorage.setItem('afa.gateway.token', cfg.gatewayToken);
        root.sessionStorage.setItem('afa.ollama.url', cfg.ollamaUrl);
        root.sessionStorage.setItem('afa.ollama.model', cfg.ollamaModel);
      } catch {}
      return cfg;
    }
    byId('afaSaveConnection').addEventListener('click', () => {
      saveConnection();
      byId('afaConnectionStatus').textContent = 'Connection settings saved for this browser session only. Provider API keys remain on the gateway.';
    });
    byId('afaCheckGateway').addEventListener('click', async () => {
      const cfg = saveConnection();
      if (!cfg.gatewayUrl || !cfg.gatewayToken) { byId('afaConnectionStatus').textContent = 'Enter the gateway URL and access token first.'; return; }
      byId('afaConnectionStatus').textContent = 'Checking authenticated gateway…';
      try {
        const response = await root.fetch(cfg.gatewayUrl.replace(/\/+$/, '') + '/v1/providers', { headers: { authorization: 'Bearer ' + cfg.gatewayToken } });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Gateway check failed (' + response.status + ')');
        const ready = Object.entries(data.providers || {}).filter(([, value]) => value.configured).map(([id]) => id);
        byId('afaConnectionStatus').textContent = ready.length ? 'Gateway authenticated. Configured cloud adapters: ' + ready.join(', ') + '. Ollama must be checked from this device.' : 'Gateway authenticated, but no cloud provider secrets are configured.';
      } catch (error) { byId('afaConnectionStatus').textContent = 'Gateway unavailable: ' + error.message; }
    });
    byId('afaSendPrompt').addEventListener('click', async () => {
      const prompt = byId('afaPrompt').value.trim();
      if (!prompt) { byId('afaModelResponse').textContent = 'Enter a message first.'; return; }
      if (!root.AFAProviderClient) { byId('afaModelResponse').textContent = 'Provider client script is missing.'; return; }
      const cfg = saveConnection();
      const runPolicy = readPolicy();
      const paidApproved = byId('afaPaidTaskApproval').checked;
      byId('afaSendPrompt').disabled = true;
      byId('afaModelResponse').textContent = 'Trying eligible providers in free-first order…';
      try {
        const result = await root.AFAProviderClient.routeChat({
          policy: runPolicy,
          paidApproved,
          config: cfg,
          messages: [{ role: 'user', content: prompt }]
        });
        byId('afaModelResponse').textContent = 'Provider: ' + result.provider + ' · Model: ' + result.model + '\\nAttempts: ' + result.attempts.join(' → ') + '\\n\\n' + result.content;
      } catch (error) {
        byId('afaModelResponse').textContent = error.message + (error.attempts ? '\\nAttempted: ' + error.attempts.join(' → ') : '');
      } finally { byId('afaSendPrompt').disabled = false; }
    });
    byId('afaClearChat').addEventListener('click', () => { byId('afaModelResponse').textContent = 'No request sent.'; });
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
      element.querySelector('#hubRouteResult').textContent = 'Policy saved on this device. Provider connections remain NOT CONNECTED; no model request was sent.';
    });
    element.querySelector('#hubPreviewRoute').addEventListener('click', () => {
      current = readPolicy();
      const approved = element.querySelector('#hubPaidApproval').checked;
      const selected = chooseProvider(current, {}, approved);
      element.querySelector('#hubRouteResult').textContent = selected ? 'Preview selected ' + selected.name + '. No request was sent.' : 'No eligible connected provider. This is a policy preview only; no request was sent and no compute or billing was started.';
    });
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
