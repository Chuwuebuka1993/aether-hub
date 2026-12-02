import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const MAX_BODY_BYTES = 32 * 1024;
const MAX_MESSAGES = 24;
const MAX_MESSAGE_CHARS = 12000;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 20;
const REMOTE_IDS = new Set(['gemini', 'deepseek']);

function truthy(value) {
  return value === true || value === 'true' || value === '1';
}

function safeBaseUrl(value, fallback) {
  const raw = value || fallback;
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Provider URL must be an HTTP(S) URL without embedded credentials.');
  }
  return url.toString().replace(/\/$/, '');
}

function providerConfig(env) {
  const ollamaUrl = safeBaseUrl(env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434', 'http://127.0.0.1:11434');
  const deepseekUrl = safeBaseUrl(env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com', 'https://api.deepseek.com');
  return [
    {
      id: 'ollama', name: 'Ollama', costClass: 'local', configured: env.AFA_ENABLE_OLLAMA !== 'false' && Boolean(ollamaUrl),
      baseUrl: ollamaUrl, model: env.OLLAMA_MODEL || 'qwen2.5:0.5b'
    },
    {
      id: 'gemini', name: 'Google Gemini', costClass: 'potentially-billable',
      configured: Boolean(env.GEMINI_API_KEY), apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || 'gemini-2.5-flash'
    },
    {
      id: 'deepseek', name: 'DeepSeek', costClass: 'potentially-billable',
      configured: Boolean(env.DEEPSEEK_API_KEY), apiKey: env.DEEPSEEK_API_KEY,
      baseUrl: deepseekUrl, model: env.DEEPSEEK_MODEL || 'deepseek-chat'
    }
  ];
}

function providerOrder(env, providers) {
  const availableIds = new Set(providers.map(item => item.id));
  const requested = String(env.AFA_PROVIDER_ORDER || 'ollama,gemini,deepseek')
    .split(',').map(item => item.trim()).filter((id, index, all) => availableIds.has(id) && all.indexOf(id) === index);
  for (const provider of providers) if (!requested.includes(provider.id)) requested.push(provider.id);
  return requested;
}

export function safeProviderSummary(env = process.env) {
  return providerConfig(env).map(({ id, name, costClass, configured }) => ({
    id, name, costClass, configured,
    enabled: configured && (!REMOTE_IDS.has(id) || truthy(env.AFA_ALLOW_PAID))
  }));
}

export async function probeProviderHealth(env = process.env, fetchImpl = fetch) {
  const summary = safeProviderSummary(env);
  const ollama = providerConfig(env).find(item => item.id === 'ollama');
  return Promise.all(summary.map(async item => {
    if (item.id === 'ollama') {
      if (!item.configured) return { ...item, health: 'disabled' };
      try {
        const response = await requestWithTimeout(fetchImpl, ollama.baseUrl + '/api/tags', { method: 'GET' }, 4000);
        return { ...item, health: response.ok ? 'reachable' : 'unreachable' };
      } catch {
        return { ...item, health: 'unreachable' };
      }
    }
    if (!item.configured) return { ...item, health: 'not-configured' };
    return { ...item, health: item.enabled ? 'configured-not-probed' : 'approval-gated' };
  }));
}

function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) {
    throw Object.assign(new Error('messages must contain between 1 and 24 entries.'), { status: 400 });
  }
  let total = 0;
  const clean = messages.map((message) => {
    if (!message || !['system', 'user', 'assistant'].includes(message.role) || typeof message.content !== 'string') {
      throw Object.assign(new Error('Each message needs a supported role and string content.'), { status: 400 });
    }
    const content = message.content.trim();
    if (!content || content.length > MAX_MESSAGE_CHARS) throw Object.assign(new Error('Message content is empty or too long.'), { status: 400 });
    total += content.length;
    return { role: message.role, content };
  });
  if (total > 24_000) throw Object.assign(new Error('Combined message content is too large.'), { status: 400 });
  return clean;
}

function safeError(providerId, status) {
  return status ? providerId + ' returned HTTP ' + status : providerId + ' did not respond';
}

async function readJson(response) {
  const limit = 128 * 1024;
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > limit) throw new Error('Provider response exceeded the size limit.');
  if (!response.body?.getReader) {
    const text = await response.text();
    if (text.length > limit) throw new Error('Provider response exceeded the size limit.');
    try { return JSON.parse(text); }
    catch { throw new Error('Provider returned an invalid response.'); }
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Provider response exceeded the size limit.');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new Error('Provider returned an invalid response.'); }
}

async function requestWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetchImpl(url, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

async function invokeProvider(provider, messages, fetchImpl, timeoutMs, maxTokens) {
  let url;
  let headers = { 'content-type': 'application/json' };
  let body;

  if (provider.id === 'ollama') {
    url = provider.baseUrl + '/api/chat';
    body = { model: provider.model, messages, stream: false, options: { num_predict: maxTokens } };
  } else if (provider.id === 'gemini') {
    url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(provider.model) + ':generateContent';
    headers['x-goog-api-key'] = provider.apiKey;
    const system = messages.filter(item => item.role === 'system').map(item => item.content).join('\n\n');
    body = {
      contents: messages.filter(item => item.role !== 'system').map(item => ({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: item.content }]
      })),
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      generationConfig: { maxOutputTokens: maxTokens }
    };
  } else if (provider.id === 'deepseek') {
    url = provider.baseUrl + '/chat/completions';
    headers.authorization = 'Bearer ' + provider.apiKey;
    body = { model: provider.model, messages, stream: false, max_tokens: maxTokens };
  } else {
    throw new Error('Unsupported provider.');
  }

  const response = await requestWithTimeout(fetchImpl, url, {
    method: 'POST', headers, body: JSON.stringify(body)
  }, timeoutMs);
  if (!response.ok) {
    const error = new Error('Provider request failed.');
    error.status = response.status;
    throw error;
  }
  const data = await readJson(response);
  let content;
  if (provider.id === 'ollama') content = data?.message?.content;
  else if (provider.id === 'gemini') content = data?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('');
  else content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('Provider returned no text content.');
  return { provider: provider.id, model: provider.model, content: content.trim() };
}

export async function routeChat(input, options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const messages = validateMessages(input?.messages);
  const providers = providerConfig(env);
  const byId = new Map(providers.map(item => [item.id, item]));
  const order = providerOrder(env, providers);
  const paidApproved = input?.paidApproval === true && truthy(env.AFA_ALLOW_PAID);
  const timeoutMs = Math.min(120_000, Math.max(2_000, Number(env.AFA_PROVIDER_TIMEOUT_MS) || 45_000));
  const maxTokens = Math.min(4096, Math.max(64, Number(env.AFA_MAX_OUTPUT_TOKENS) || 1024));
  const failures = [];

  for (const id of order) {
    const provider = byId.get(id);
    if (!provider?.configured) { failures.push(safeError(id)); continue; }
    if (REMOTE_IDS.has(id) && !paidApproved) {
      failures.push(id + ' requires server enablement and explicit per-request approval');
      continue;
    }
    try {
      return await invokeProvider(provider, messages, fetchImpl, timeoutMs, maxTokens);
    } catch (error) {
      failures.push(safeError(id, error.status));
    }
  }
  const error = new Error('No eligible provider completed the request. ' + failures.join('; '));
  error.status = 503;
  throw error;
}

function json(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders
  });
  response.end(JSON.stringify(payload));
}

function safeTokenEqual(provided, expected) {
  if (!provided || !expected) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    request.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    request.on('end', () => {
      if (tooLarge) return reject(Object.assign(new Error('Request body is too large.'), { status: 413 }));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('Request body must be valid JSON.'), { status: 400 })); }
    });
    request.on('error', reject);
  });
}

export function createRouterServer(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const token = env.AFA_ROUTER_TOKEN;
  if (typeof token !== 'string' || token.length < 32) {
    throw new Error('AFA_ROUTER_TOKEN must be configured with at least 32 characters.');
  }
  providerConfig(env); // Fail fast on malformed provider URLs before accepting requests.\n  const allowedOrigins = new Set(String(env.AFA_ALLOWED_ORIGINS || '').split(',').map(item => item.trim()).filter(Boolean));
  const rateState = new Map();

  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    const corsHeaders = {};
    if (origin && allowedOrigins.has(origin)) {
      corsHeaders['access-control-allow-origin'] = origin;
      corsHeaders.vary = 'Origin';
      corsHeaders['access-control-allow-headers'] = 'authorization,content-type';
      corsHeaders['access-control-allow-methods'] = 'GET,POST,OPTIONS';
    }
    if (request.method === 'OPTIONS') {
      if (origin && !allowedOrigins.has(origin)) return json(response, 403, { error: 'Origin not allowed.' });
      response.writeHead(204, corsHeaders);
      return response.end();
    }

    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/health') {
      return json(response, 200, { service: 'afa-model-router', status: 'ready', providers: safeProviderSummary(env) }, corsHeaders);
    }

    const authorization = request.headers.authorization || '';
    const provided = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    const authenticated = safeTokenEqual(provided, token);

    if (request.method === 'GET' && url.pathname === '/v1/providers/health') {
      if (!authenticated) return json(response, 401, { error: 'Unauthorized.' }, corsHeaders);
      const providers = await probeProviderHealth(env, fetchImpl);
      return json(response, 200, { providers }, corsHeaders);
    }
    if (request.method !== 'POST' || url.pathname !== '/v1/chat') {
      return json(response, 404, { error: 'Not found.' }, corsHeaders);
    }
    if (!authenticated) return json(response, 401, { error: 'Unauthorized.' }, corsHeaders);

    const now = Date.now();
    if (rateState.size > 10000) { for (const [key, times] of rateState) if (!times.some(time => now - time < RATE_WINDOW_MS)) rateState.delete(key); }
    const ip = request.socket.remoteAddress || 'unknown';
    const recent = (rateState.get(ip) || []).filter(time => now - time < RATE_WINDOW_MS);
    if (recent.length >= RATE_LIMIT) return json(response, 429, { error: 'Rate limit exceeded.' }, corsHeaders);
    recent.push(now);
    rateState.set(ip, recent);

    try {
      const body = await readRequestBody(request);
      const result = await routeChat(body, { env, fetchImpl });
      return json(response, 200, result, corsHeaders);
    } catch (error) {
      const status = error.status || 503;
      return json(response, status, { error: error.message }, corsHeaders);
    }
  });
}

if (import.meta.url === new URL(process.argv[1] || '', 'file:').href) {
  const server = createRouterServer();
  const port = Number(process.env.PORT) || 8787;
  const host = process.env.HOST || '127.0.0.1';
  server.listen(port, host, () => {
    process.stdout.write('AFA model router listening on ' + host + ':' + port + '\n');
  });
}
