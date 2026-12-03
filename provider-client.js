'use strict';
((root) => {
  const PROVIDERS = {
    ollama: { tier: 'free', label: 'Ollama local', transport: 'local' },
    gemini: { tier: 'free', label: 'Gemini API free tier', transport: 'gateway' },
    'cloudflare-ai': { tier: 'free', label: 'Cloudflare Workers AI free allocation', transport: 'gateway' },
    openrouter: { tier: 'free', label: 'OpenRouter free models', transport: 'gateway' },
    deepseek: { tier: 'paid', label: 'DeepSeek API', transport: 'gateway' },
    kimi: { tier: 'paid', label: 'Kimi API', transport: 'gateway' },
    perplexity: { tier: 'paid', label: 'Perplexity API', transport: 'gateway' }
  };
  const DEFAULT_ORDER = ['ollama', 'cloudflare-ai', 'gemini', 'openrouter', 'deepseek', 'kimi', 'perplexity'];
  function eligibleProviders(policy, paidApproved) {
    const input = policy && typeof policy === 'object' ? policy : {};
    const order = Array.isArray(input.providerOrder) ? input.providerOrder : DEFAULT_ORDER;
    const free = [];
    const paid = [];
    for (const id of order) {
      const item = PROVIDERS[id];
      if (!item) continue;
      const target = item.tier === 'free' ? free : paid;
      if (!target.includes(id)) target.push(id);
    }
    return free.concat(input.allowPaidFallback === true && paidApproved === true ? paid : []);
  }
  function isRetryableStatus(status) {
    return status === 0 || status === 404 || status === 408 || status === 425 || status === 429 || status >= 500 && status <= 599;
  }
  async function responseError(response) {
    let detail = '';
    try { const data = await response.json(); detail = data && (data.error && (data.error.message || data.error) || data.message) || ''; }
    catch { try { detail = await response.text(); } catch {} }
    const error = new Error(String(detail || 'Provider request failed (' + response.status + ')').slice(0, 500));
    error.status = response.status;
    return error;
  }
  async function invokeProvider(provider, options) {
    const config = options.config || {};
    const messages = options.messages;
    if (provider === 'ollama') {
      const base = String(config.ollamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
      const model = String(config.ollamaModel || 'qwen2.5:0.5b');
      const response = await (options.fetch || root.fetch)(base + '/api/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: false })
      });
      if (!response.ok) throw await responseError(response);
      const data = await response.json();
      return { provider, model, content: data.message && data.message.content || '', usage: data.prompt_eval_count || data.eval_count ? { prompt_tokens: data.prompt_eval_count || 0, completion_tokens: data.eval_count || 0 } : null, raw: data };
    }
    const endpoint = String(config.gatewayUrl || '').replace(/\/+$/, '');
    const token = String(config.gatewayToken || '');
    if (!endpoint || !token) throw Object.assign(new Error('Configure the AFA gateway URL and session access token first.'), { status: 401 });
    const model = String(config.models && config.models[provider] || '');
    if (!model) throw Object.assign(new Error('Select a model for ' + provider + '.'), { status: 400 });
    const response = await (options.fetch || root.fetch)(endpoint + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ provider, model, messages, paidApproved: options.paidApproved === true, max_tokens: options.maxTokens || 2048 })
    });
    if (!response.ok) throw await responseError(response);
    const data = await response.json();
    return { provider, model, content: data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content || '', usage: data.usage || null, raw: data };
  }
  async function routeChat(options) {
    const providers = eligibleProviders(options.policy, options.paidApproved);
    const invoke = options.invoke || ((provider) => invokeProvider(provider, options));
    const attempts = [];
    for (const provider of providers) {
      try {
        const result = await invoke(provider);
        if (!result || typeof result.content !== 'string') throw Object.assign(new Error('Provider returned an invalid response.'), { status: 502 });
        return { ...result, attempts: attempts.concat(provider) };
      } catch (error) {
        attempts.push(provider);
        if (!isRetryableStatus(Number(error && error.status || 0))) {
          error.attempts = attempts;
          throw error;
        }
      }
    }
    const error = new Error(providers.length ? 'All eligible providers are unavailable or exhausted. No paid provider was used without approval.' : 'No provider is eligible under the current free-first and paid-approval policy.');
    error.attempts = attempts;
    error.status = 503;
    throw error;
  }
  root.AFAProviderClient = {
    providers: () => Object.entries(PROVIDERS).map(([id, value]) => ({ id, ...value })),
    defaultOrder: () => DEFAULT_ORDER.slice(),
    eligibleProviders,
    isRetryableStatus,
    invokeProvider,
    routeChat
  };
})(globalThis);
