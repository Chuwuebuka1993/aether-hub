const PROVIDERS = {
  'cloudflare-ai': { tier: 'free', transport: 'binding' },
  gemini: { tier: 'free', key: 'GEMINI_API_KEY', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' },
  openrouter: { tier: 'free', key: 'OPENROUTER_API_KEY', url: 'https://openrouter.ai/api/v1/chat/completions' },
  deepseek: { tier: 'paid', key: 'DEEPSEEK_API_KEY', url: 'https://api.deepseek.com/chat/completions' },
  kimi: { tier: 'paid', key: 'MOONSHOT_API_KEY', url: 'https://api.moonshot.ai/v1/chat/completions' },
  perplexity: { tier: 'paid', key: 'PERPLEXITY_API_KEY', url: 'https://api.perplexity.ai/chat/completions' }
};
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_MESSAGES = 80;
function json(data, status, origin) {
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'vary': 'Origin' };
  if (origin) { headers['access-control-allow-origin'] = origin; headers['access-control-allow-headers'] = 'authorization,content-type'; headers['access-control-allow-methods'] = 'GET,POST,OPTIONS'; }
  return new Response(JSON.stringify(data), { status, headers });
}
function secureEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function allowedOrigin(request, env) {
  const origin = request.headers.get('origin') || '';
  const configured = String(env.AFA_APP_ORIGIN || '');
  if (!configured || origin !== configured) return '';
  return origin;
}
function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) return false;
  return messages.every((item) => item && ['system', 'user', 'assistant'].includes(item.role) && typeof item.content === 'string' && item.content.length <= 200000);
}
function safeError(status) {
  if (status === 401 || status === 403) return 'Provider authentication or permission failed; check the configured provider credential.';
  if (status === 402) return 'Provider requires payment or has insufficient credit.';
  if (status === 429) return 'Provider quota or rate limit exhausted.';
  if (status >= 500) return 'Provider is temporarily unavailable.';
  return 'Provider rejected the request. Check model ID and request parameters.';
}
async function handle(request, env) {
  const url = new URL(request.url);
  const origin = allowedOrigin(request, env);
  if (request.method === 'OPTIONS') {
    if (!origin) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-max-age': '600', vary: 'Origin' } });
  }
  if (url.pathname === '/health' && request.method === 'GET') return json({ status: 'ok', service: 'afa-model-gateway', version: 1 }, 200, origin);
  if (!['/v1/providers', '/v1/chat/completions'].includes(url.pathname)) return json({ error: 'Not found' }, 404, origin);
  if (request.method !== (url.pathname === '/v1/providers' ? 'GET' : 'POST')) return json({ error: 'Method not allowed' }, 405, origin);
  const expected = env.AFA_GATEWAY_TOKEN;
  const supplied = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!secureEqual(supplied, expected)) return json({ error: 'Unauthorized' }, 401, origin);
  if (url.pathname === '/v1/providers') {
    const status = {};
    for (const [id, provider] of Object.entries(PROVIDERS)) status[id] = { configured: id === 'cloudflare-ai' ? Boolean(env.AI) && Boolean(env.AFA_CLOUDFLARE_FREE_MODELS) : Boolean(env[provider.key]), tier: provider.tier };
    status.ollama = { configured: false, tier: 'free', transport: 'browser-local' };
    status.githubModels = { configured: false, tier: 'unavailable', reason: 'GitHub Models was retired on 30 July 2026.' };
    return json({ providers: status }, 200, origin);
  }
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_BODY_BYTES) return json({ error: 'Request body too large' }, 413, origin);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400, origin); }
  if (JSON.stringify(body).length > MAX_BODY_BYTES) return json({ error: 'Request body too large' }, 413, origin);
  const providerId = body && body.provider;
  const provider = PROVIDERS[providerId];
  if (!provider) return json({ error: 'Unsupported provider. GitHub Models is retired; Ollama connects directly from the browser.' }, 400, origin);
  if (!/^[a-zA-Z0-9@._:/-]{1,160}$/.test(String(body.model || ''))) return json({ error: 'A valid model ID is required.' }, 400, origin);
  if (!validateMessages(body.messages)) return json({ error: 'Messages must contain 1–80 valid user, assistant or system entries.' }, 400, origin);
  if (providerId === 'openrouter' && body.model !== 'openrouter/free' && !String(body.model).endsWith(':free')) {
    return json({ error: 'Free-first routing requires an OpenRouter model ending in :free or openrouter/free.' }, 400, origin);
  }
  if (providerId === 'gemini') {
    const allowed = String(env.AFA_GEMINI_FREE_MODELS || '').split(',').map((item) => item.trim()).filter(Boolean);
    if (!allowed.includes(body.model)) return json({ error: 'Gemini model is not in AFA_GEMINI_FREE_MODELS. Configure only models confirmed eligible for your free-tier project.' }, 400, origin);
  }
  if (provider.tier === 'paid' && !(env.AFA_PAID_ENABLED === 'true' && body.paidApproved === true)) {
    return json({ error: 'Paid provider requires AFA_PAID_ENABLED=true and explicit per-task paidApproved=true.' }, 402, origin);
  }
  if (providerId === 'cloudflare-ai') {
    const allowed = String(env.AFA_CLOUDFLARE_FREE_MODELS || '').split(',').map((item) => item.trim()).filter(Boolean);
    if (!allowed.includes(body.model)) return json({ error: 'Cloudflare AI model is not in AFA_CLOUDFLARE_FREE_MODELS.' }, 400, origin);
    if (!env.AI || typeof env.AI.run !== 'function') return json({ error: 'Cloudflare Workers AI binding is not attached to this Worker.' }, 503, origin);
    let inference;
    try {
      inference = await env.AI.run(body.model, { messages: body.messages, max_tokens: Math.min(Math.max(Number(body.max_tokens) || 2048, 1), 4096) });
    } catch {
      return json({ error: 'Cloudflare Workers AI is unavailable or its free daily allocation is exhausted.', retryable: true }, 503, origin);
    }
    const content = inference && (typeof inference.response === 'string' ? inference.response : inference.choices && inference.choices[0] && inference.choices[0].message && inference.choices[0].message.content) || '';
    if (!content) return json({ error: 'Cloudflare Workers AI returned an empty or unsupported response.', retryable: true }, 502, origin);
    return json({ id: null, provider: providerId, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: inference.usage || null }, 200, origin);
  }
  const apiKey = env[provider.key];
  if (!apiKey) return json({ error: 'Provider is not configured on the gateway.' }, 503, origin);
  const payload = {
    model: body.model,
    messages: body.messages,
    stream: false,
    max_tokens: Math.min(Math.max(Number(body.max_tokens) || 2048, 1), 8192)
  };
  if (Number.isFinite(body.temperature)) payload.temperature = Math.min(Math.max(body.temperature, 0), 2);
  const fetcher = env.FETCH || fetch;
  let upstream;
  try {
    upstream = await fetcher(provider.url, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json', 'http-referer': env.AFA_APP_ORIGIN || '', 'x-title': 'AFA HUB' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90000)
    });
  } catch {
    return json({ error: 'Provider network request failed.' }, 503, origin);
  }
  if (!upstream.ok) {
    const status = [400, 401, 402, 403, 404, 408, 409, 425, 429].includes(upstream.status) || upstream.status >= 500 ? upstream.status : 502;
    return json({ error: safeError(status), provider: providerId, retryable: status === 408 || status === 425 || status === 429 || status >= 500 }, status, origin);
  }
  let result;
  try { result = await upstream.json(); } catch { return json({ error: 'Provider returned invalid JSON.', retryable: true }, 502, origin); }
  if (!result || !Array.isArray(result.choices)) return json({ error: 'Provider response did not contain chat completions.', retryable: true }, 502, origin);
  return json({ id: result.id || null, provider: providerId, model: body.model, choices: result.choices, usage: result.usage || null }, 200, origin);
}
export default { async fetch(request, env) { return handle(request, env); } };
