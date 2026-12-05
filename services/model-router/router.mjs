import { createServer } from 'node:http';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { createAgentRuntime } from '../agent-runtime/runtime.mjs';
import { createAgentOrchestrator } from '../agent-runtime/orchestrator.mjs';
import { createOllamaToolPlanner } from '../agent-runtime/ollama-planner.mjs';
import { createToolRegistry } from '../tool-runtime/registry.mjs';
import { createWorkspaceTools } from '../tool-runtime/workspace.mjs';
import { createSqliteTaskStore } from '../agent-runtime/task-store.mjs';
import { createSqliteMemoryStore } from '../agent-runtime/memory-store.mjs';
import { createSqliteAuditStore } from '../agent-runtime/audit-store.mjs';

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

async function requestWithTimeout(fetchImpl, url, options, timeoutMs, externalSignal) {
  // The signal remains attached while the caller consumes the response body.
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = externalSignal ? AbortSignal.any([timeoutSignal, externalSignal]) : timeoutSignal;
  return fetchImpl(url, { ...options, signal });
}

async function invokeProvider(provider, messages, fetchImpl, timeoutMs, maxTokens, signal) {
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
  }, timeoutMs, signal);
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
  if (options.signal?.aborted) throw Object.assign(new Error('Task was cancelled.'), { name: 'AbortError' });

  for (const id of order) {
    const provider = byId.get(id);
    if (!provider?.configured) { failures.push(safeError(id)); continue; }
    if (REMOTE_IDS.has(id) && !paidApproved) {
      failures.push(id + ' requires server enablement and explicit per-request approval');
      continue;
    }
    try {
      return await invokeProvider(provider, messages, fetchImpl, timeoutMs, maxTokens, options.signal);
    } catch (error) {
      if (options.signal?.aborted) throw Object.assign(new Error('Task was cancelled.'), { name: 'AbortError' });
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


function parsePasswordHash(value) {
  if (!value) return null;
  const match = /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{64})$/i.exec(value);
  if (!match) throw new Error('AFA_LOGIN_PASSWORD_HASH must use scrypt$<32-hex-salt>$<64-hex-hash>.');
  return { salt: match[1], hash: Buffer.from(match[2], 'hex') };
}

function verifyLoginPassword(password, stored) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024 || !stored) return false;
  const candidate = scryptSync(password, stored.salt, stored.hash.length);
  return candidate.length === stored.hash.length && timingSafeEqual(candidate, stored.hash);
}

function cookieValue(header, name) {
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return '';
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
  const researchFetch = options.researchFetch || fetch;
  const memoryStore = options.memoryStore || null;
  const token = env.AFA_ROUTER_TOKEN;
  if (typeof token !== 'string' || token.length < 32) {
    throw new Error('AFA_ROUTER_TOKEN must be configured with at least 32 characters.');
  }
  providerConfig(env);
  const loginPassword = parsePasswordHash(env.AFA_LOGIN_PASSWORD_HASH);
  const allowedOrigins = new Set(String(env.AFA_ALLOWED_ORIGINS || '').split(',').map(item => item.trim()).filter(Boolean));
  const cookieSecure = env.AFA_COOKIE_SECURE !== 'false';
  const sessionTtlMs = 8 * 60 * 60 * 1000;
  const sessions = new Map();
  const rateState = new Map();
  const loginState = new Map();
  const researchRateState = new Map();
  const taskCreateState = new Map();
  const cookieName = 'afa_session';
  const auditStore = options.auditStore || null;
  const toolRegistry = options.toolRegistry || createToolRegistry({ auditStore });
  const taskStore = options.taskStore || (options.env ? null : createSqliteTaskStore({
    filename: env.AFA_TASK_DB_PATH || './data/afa-tasks.sqlite'
  }));
  const agentPermissions = String(env.AFA_AGENT_TOOL_PERMISSIONS || 'read,write')
    .split(',').map(value => value.trim()).filter((value, index, all) =>
      ['read', 'write'].includes(value) && all.indexOf(value) === index);
  const workspaceToolsReady = env.AFA_WORKSPACE_ROOT
    ? createWorkspaceTools({
      rootDir: env.AFA_WORKSPACE_ROOT,
      maxTotalBytes: Number(env.AFA_WORKSPACE_MAX_BYTES) || 100 * 1024 * 1024,
      maxEntries: Number(env.AFA_WORKSPACE_MAX_ENTRIES) || 10_000
    })
      .then(tools => { for (const tool of tools) toolRegistry.register(tool); return null; })
      .catch(() => new Error('AFA workspace tools could not be initialized.'))
    : Promise.resolve(null);
  const agentExecutor = options.agentExecutor || ((prompt, context) => {
    const planner = createOllamaToolPlanner({
      baseUrl: env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
      model: env.OLLAMA_MODEL || 'qwen2.5:0.5b',
      fetchImpl,
      timeoutMs: Number(env.AFA_PROVIDER_TIMEOUT_MS) || 45_000,
      maxTokens: Number(env.AFA_MAX_OUTPUT_TOKENS) || 1024
    });
    const orchestrator = createAgentOrchestrator({
      tools: toolRegistry.describe(),
      plan: planner,
      maxSteps: Number(env.AFA_AGENT_MAX_STEPS) || 6,
      maxToolCalls: Number(env.AFA_AGENT_MAX_TOOL_CALLS) || 8
    });
    return orchestrator(prompt, context);
  });
  const agentRuntime = createAgentRuntime({
    concurrency: Number(env.AFA_AGENT_CONCURRENCY) || 1,
    maxTasks: Number(env.AFA_AGENT_MAX_TASKS) || 100,
    approvalTimeoutMs: Number(env.AFA_AGENT_APPROVAL_TIMEOUT_MS) || 5 * 60_000,
    permissions: agentPermissions,
    toolRegistry,
    store: taskStore,
    executor: async (prompt, context) => {
      const workspaceError = await workspaceToolsReady;
      if (workspaceError) throw workspaceError;
      return agentExecutor(prompt, { ...context, toolRegistry });
    }
  });

  function originAllowed(origin) {
    return Boolean(origin && allowedOrigins.has(origin));
  }
  function issueCookie(sessionId) {
    return cookieName + '=' + sessionId + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800' + (cookieSecure ? '; Secure' : '');
  }
  function clearCookie() {
    return cookieName + '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' + (cookieSecure ? '; Secure' : '');
  }
  function sessionFor(request) {
    const id = cookieValue(request.headers.cookie, cookieName);
    if (!id) return null;
    const session = sessions.get(id);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(id);
      return null;
    }
    return { id, session };
  }
  function isAuthenticated(request) {
    const authorization = request.headers.authorization || '';
    const provided = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    return safeTokenEqual(provided, token) || Boolean(sessionFor(request));
  }
  function principalFor(request) {
    return sessionFor(request) ? 'account:primary' : 'service:token';
  }

  const server = createServer(async (request, response) => {
    const origin = request.headers.origin;
    const corsHeaders = {};
    if (originAllowed(origin)) {
      corsHeaders['access-control-allow-origin'] = origin;
      corsHeaders.vary = 'Origin';
      corsHeaders['access-control-allow-headers'] = 'authorization,content-type';
      corsHeaders['access-control-allow-methods'] = 'GET,POST,OPTIONS';
      corsHeaders['access-control-allow-credentials'] = 'true';
    }
    if (request.method === 'OPTIONS') {
      if (origin && !originAllowed(origin)) return json(response, 403, { error: 'Origin not allowed.' });
      response.writeHead(204, corsHeaders);
      return response.end();
    }

    const url = new URL(request.url, 'http://localhost');
    const sessionRoute = url.pathname === '/v1/session' || url.pathname === '/v1/session/login' || url.pathname === '/v1/session/logout';
    if (sessionRoute && origin && !originAllowed(origin)) {
      return json(response, 403, { error: 'Origin not allowed.' }, corsHeaders);
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      return json(response, 200, { service: 'afa-model-router', status: 'ready', providers: safeProviderSummary(env) }, corsHeaders);
    }

    if (request.method === 'POST' && url.pathname === '/v1/session/login') {
      if (!originAllowed(origin)) return json(response, 403, { error: 'An approved Origin is required.' }, corsHeaders);
      if (!loginPassword) return json(response, 503, { error: 'Browser session login is not configured.' }, corsHeaders);
      const now = Date.now();
      const ip = request.headers['cf-connecting-ip'] || request.socket.remoteAddress || 'unknown';
      const recent = (loginState.get(ip) || []).filter(time => now - time < 15 * RATE_WINDOW_MS);
      if (recent.length >= 5) return json(response, 429, { error: 'Login rate limit exceeded.' }, corsHeaders);
      recent.push(now);
      loginState.set(ip, recent);
      try {
        const body = await readRequestBody(request);
        if (!verifyLoginPassword(body?.password, loginPassword)) {
          return json(response, 401, { error: 'Invalid login.' }, corsHeaders);
        }
        const id = randomBytes(32).toString('base64url');
        sessions.set(id, { createdAt: now, expiresAt: now + sessionTtlMs });
        return json(response, 200, { authenticated: true }, { ...corsHeaders, 'set-cookie': issueCookie(id) });
      } catch (error) {
        return json(response, error.status || 400, { error: error.message }, corsHeaders);
      }
    }

    if (request.method === 'GET' && url.pathname === '/v1/session') {
      return sessionFor(request)
        ? json(response, 200, { authenticated: true }, corsHeaders)
        : json(response, 401, { authenticated: false }, corsHeaders);
    }

    if (request.method === 'POST' && url.pathname === '/v1/session/logout') {
      if (!originAllowed(origin)) return json(response, 403, { error: 'An approved Origin is required.' }, corsHeaders);
      const session = sessionFor(request);
      if (session) sessions.delete(session.id);
      return json(response, 200, { authenticated: false }, { ...corsHeaders, 'set-cookie': clearCookie() });
    }

    if (request.method === 'GET' && ['/v1/workspace/list', '/v1/workspace/read'].includes(url.pathname)) {
      if (!isAuthenticated(request)) return json(response, 401, { error: 'Unauthorized.' }, corsHeaders);
      if (cookieValue(request.headers.cookie, cookieName) && !originAllowed(origin)) {
        return json(response, 403, { error: 'An approved Origin is required for cookie sessions.' }, corsHeaders);
      }
      const workspaceError = await workspaceToolsReady;
      if (workspaceError) return json(response, 503, { error: 'AFA workspace storage is not available.' }, corsHeaders);
      const paths = url.searchParams.getAll('path');
      if (paths.length > 1 || (paths[0] && paths[0].length > 512)) {
        return json(response, 400, { error: 'Workspace path is invalid.' }, corsHeaders);
      }
      const listing = url.pathname === '/v1/workspace/list';
      const path = paths.length ? paths[0] : (listing ? '.' : '');
      if (!path && !listing) return json(response, 400, { error: 'A workspace file path is required.' }, corsHeaders);
      const toolName = listing ? 'workspace.list' : 'workspace.read';
      if (!toolRegistry.list().some(tool => tool.name === toolName)) {
        return json(response, 503, { error: 'AFA workspace storage is not configured.' }, corsHeaders);
      }
      try {
        const result = await toolRegistry.invoke(toolName, { path }, { permissions: ['read'], ownerId: principalFor(request) });
        return json(response, 200, listing ? { path, entries: result } : { path, content: result }, corsHeaders);
      } catch {
        return json(response, 400, { error: 'Workspace path is invalid or cannot be read.' }, corsHeaders);
      }
    }

    if (request.method === 'GET' && url.pathname === '/v1/research/crossref') {
      if (!isAuthenticated(request)) return json(response, 401, { error: 'Unauthorized.' }, corsHeaders);
      if (cookieValue(request.headers.cookie, cookieName) && !originAllowed(origin)) {
        return json(response, 403, { error: 'An approved Origin is required for cookie sessions.' }, corsHeaders);
      }
      if (env.AFA_RESEARCH_ENABLED === 'false') {
        return json(response, 503, { error: 'AFA public research search is disabled by the service operator.' }, corsHeaders);
      }
      const queries = url.searchParams.getAll('query');
      if (queries.length !== 1 || queries[0].trim().length < 3 || queries[0].length > 200) {
        return json(response, 400, { error: 'Provide one research query between 3 and 200 characters.' }, corsHeaders);
      }

      const query = queries[0].trim();
      const rateLimit = Math.max(1, Math.min(60, Math.floor(Number(env.AFA_RESEARCH_RATE_LIMIT) || 10)));
      const principal = principalFor(request);
      const now = Date.now();
      let rateBucket = researchRateState.get(principal);
      if (!rateBucket || now - rateBucket.startedAt >= 60_000) {
        rateBucket = { startedAt: now, count: 1 };
        researchRateState.set(principal, rateBucket);
      } else if (rateBucket.count >= rateLimit) {
        return json(response, 429, { error: 'Crossref search rate limit reached. Wait before searching again.' }, corsHeaders);
      } else {
        rateBucket.count++;
      }
      const endpoint = new URL('https://api.crossref.org/works');
      endpoint.searchParams.set('query.bibliographic', query);
      endpoint.searchParams.set('rows', '10');
      endpoint.searchParams.set('select', 'DOI,title,author,published,container-title,URL,type');
      let upstream;
      try {
        upstream = await researchFetch(endpoint.toString(), {
          headers: {
            accept: 'application/vnd.crossref-api-message+json',
            'user-agent': 'AFA-HUB/1.0 (public metadata search)'
          },
          signal: AbortSignal.timeout(10_000)
        });
      } catch {
        return json(response, 502, { error: 'Crossref is unavailable. Try again later.' }, corsHeaders);
      }
      if (!upstream.ok) return json(response, 502, { error: 'Crossref returned an unsuccessful response.' }, corsHeaders);
      let raw;
      try {
        raw = await readJson(upstream);
      } catch {
        return json(response, 502, { error: 'Crossref returned invalid or oversized metadata.' }, corsHeaders);
      }
      const clean = (value, limit) => {
        const text = Array.from(String(value || ''), character => {
          const code = character.charCodeAt(0);
          return code < 32 || code === 127 ? ' ' : character;
        }).join('');
        return text.split(' ').filter(Boolean).join(' ').trim().slice(0, limit);
      };
      const items = (Array.isArray(raw?.message?.items) ? raw.message.items : []).slice(0, 10).map(item => {
        const doi = clean(item?.DOI, 200);
        let safeUrl = null;
        try {
          const parsed = new URL(String(item?.URL || ''));
          if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) safeUrl = parsed.href.slice(0, 2048);
        } catch {}
        if (!safeUrl && doi.startsWith('10.') && doi.includes('/') && !doi.includes(' ') && !doi.includes('<') && !doi.includes('>')) safeUrl = 'https://doi.org/' + doi;
        const dateParts = item?.published?.['date-parts']?.[0];
        return {
          title: clean(Array.isArray(item?.title) ? item.title[0] : item?.title, 500) || 'Untitled research record',
          doi,
          authors: (Array.isArray(item?.author) ? item.author : []).slice(0, 5)
            .map(author => clean([author?.given, author?.family].filter(Boolean).join(' '), 120))
            .filter(Boolean),
          published: Array.isArray(dateParts) ? dateParts.slice(0, 3).join('-') : '',
          journal: clean(Array.isArray(item?.['container-title']) ? item['container-title'][0] : '', 200),
          type: clean(item?.type, 80),
          url: safeUrl
        };
      });
      return json(response, 200, { query, count: items.length, items }, corsHeaders);
    }

    const memoryPrefix = '/v1/memory/notes';
    const memorySuffix = url.pathname.startsWith(memoryPrefix + '/') ? url.pathname.slice(memoryPrefix.length + 1) : null;
    const noteId = memorySuffix && /^[0-9a-f-]{36}$/i.test(memorySuffix) ? memorySuffix : null;
    const memoryRoute = url.pathname === memoryPrefix || Boolean(noteId);
    if (memoryRoute) {
      if (!isAuthenticated(request)) return json(response, 401, { error: 'Unauthorized.' }, corsHeaders);
      if (principalFor(request) !== 'account:primary') {
        return json(response, 403, { error: 'Private AFA Memory is available only to the owner account.' }, corsHeaders);
      }
      if (!originAllowed(origin)) return json(response, 403, { error: 'An approved Origin is required for memory access.' }, corsHeaders);
      if (!memoryStore) return json(response, 503, { error: 'Private AFA Memory storage is disabled.' }, corsHeaders);
      try {
        if (request.method === 'GET' && !noteId) {
          return json(response, 200, { notes: memoryStore.list('account:primary') }, corsHeaders);
        }
        if (request.method === 'GET' && noteId) {
          const note = memoryStore.get('account:primary', noteId);
          return note
            ? json(response, 200, { note }, corsHeaders)
            : json(response, 404, { error: 'Memory note not found.' }, corsHeaders);
        }
        if (request.method === 'POST' && !noteId) {
          const body = await readRequestBody(request);
          const note = memoryStore.create({ ownerId: 'account:primary', title: body?.title, content: body?.content, tags: body?.tags });
          return json(response, 201, { note }, corsHeaders);
        }
        if (request.method === 'PUT' && noteId) {
          const body = await readRequestBody(request);
          const note = memoryStore.update('account:primary', noteId, {
            title: body?.title, content: body?.content, tags: body?.tags
          });
          return note
            ? json(response, 200, { note }, corsHeaders)
            : json(response, 404, { error: 'Memory note not found.' }, corsHeaders);
        }
        if (request.method === 'DELETE' && noteId) {
          const deleted = memoryStore.delete('account:primary', noteId);
          return deleted
            ? json(response, 200, { deleted: true }, corsHeaders)
            : json(response, 404, { error: 'Memory note not found.' }, corsHeaders);
        }
        return json(response, 404, { error: 'Not found.' }, corsHeaders);
      } catch (error) {
        return json(response, error.status || 400, { error: error.message || 'Memory request failed.' }, corsHeaders);
      }
    }

    if (request.method === 'GET' && url.pathname === '/v1/audit') {
      if (!isAuthenticated(request)) return json(response, 401, { error: 'Unauthorized.' }, corsHeaders);
      if (principalFor(request) !== 'account:primary') {
        return json(response, 403, { error: 'Private audit history is available only to the owner account.' }, corsHeaders);
      }
      if (!originAllowed(origin)) return json(response, 403, { error: 'An approved Origin is required for audit access.' }, corsHeaders);
      if (!auditStore) return json(response, 503, { error: 'Durable audit storage is disabled.' }, corsHeaders);
      const limits = url.searchParams.getAll('limit');
      const taskIds = url.searchParams.getAll('taskId');
      const limit = limits.length ? Number(limits[0]) : 100;
      if (limits.length > 1 || !Number.isInteger(limit) || limit < 1 || limit > 500 ||
          taskIds.length > 1 || (taskIds[0] && taskIds[0].length > 80)) {
        return json(response, 400, { error: 'Audit query parameters are invalid.' }, corsHeaders);
      }
      return json(response, 200, {
        events: auditStore.list('account:primary', { limit, taskId: taskIds[0] || undefined })
      }, corsHeaders);
    }

    const taskApprovalPath = /^\/v1\/tasks\/([a-f0-9-]+)\/approvals\/([a-f0-9-]+)$/.exec(url.pathname);
    const taskPath = /^\/v1\/tasks(?:\/([a-f0-9-]+)(?:\/(cancel))?)?$/.exec(url.pathname);
    if ((taskPath || taskApprovalPath) && ['GET', 'POST'].includes(request.method)) {
      if (!isAuthenticated(request)) return json(response, 401, { error: 'Unauthorized.' }, corsHeaders);
      if (cookieValue(request.headers.cookie, cookieName) && !originAllowed(origin)) {
        return json(response, 403, { error: 'An approved Origin is required for cookie sessions.' }, corsHeaders);
      }
      const ownerId = principalFor(request);
      if (request.method === 'POST' && taskApprovalPath) {
        try {
          const body = await readRequestBody(request);
          if (!body || typeof body !== 'object' || Array.isArray(body) ||
              Object.keys(body).length !== 1 || typeof body.approved !== 'boolean') {
            return json(response, 400, { error: 'Approval body must contain only a boolean approved field.' }, corsHeaders);
          }
          const task = agentRuntime.approveTool(taskApprovalPath[1], taskApprovalPath[2], body.approved, ownerId);
          return task ? json(response, 200, { task }, corsHeaders) :
            json(response, 409, { error: 'Approval is no longer pending or does not match this task.' }, corsHeaders);
        } catch (error) {
          return json(response, error.status || 400, { error: error.message }, corsHeaders);
        }
      }
      if (request.method === 'GET' && !taskPath[1]) {
        return json(response, 200, { tasks: agentRuntime.list(ownerId) }, corsHeaders);
      }
      if (request.method === 'POST' && !taskPath[1]) {
        const now = Date.now();
        const ip = request.headers['cf-connecting-ip'] || request.socket.remoteAddress || 'unknown';
        const recent = (taskCreateState.get(ip) || []).filter(time => now - time < RATE_WINDOW_MS);
        if (recent.length >= 10) return json(response, 429, { error: 'Task creation rate limit exceeded.' }, corsHeaders);
        recent.push(now);
        taskCreateState.set(ip, recent);
        try {
          const body = await readRequestBody(request);
          const task = agentRuntime.create(body, ownerId);
          return json(response, 202, { task }, corsHeaders);
        } catch (error) {
          return json(response, 400, { error: error.message }, corsHeaders);
        }
      }
      if (request.method === 'GET' && taskPath[1] && !taskPath[2]) {
        const task = agentRuntime.get(taskPath[1], ownerId);
        return task ? json(response, 200, { task }, corsHeaders) : json(response, 404, { error: 'Task not found.' }, corsHeaders);
      }
      if (request.method === 'POST' && taskPath[1] && taskPath[2] === 'cancel') {
        const task = agentRuntime.cancel(taskPath[1], ownerId);
        return task ? json(response, 200, { task }, corsHeaders) : json(response, 404, { error: 'Task not found.' }, corsHeaders);
      }
    }

    if (request.method === 'GET' && url.pathname === '/v1/providers/health') {
      if (!isAuthenticated(request)) return json(response, 401, { error: 'Unauthorized.' }, corsHeaders);
      if (cookieValue(request.headers.cookie, cookieName) && !originAllowed(origin)) {
        return json(response, 403, { error: 'An approved Origin is required for cookie sessions.' }, corsHeaders);
      }
      const providers = await probeProviderHealth(env, fetchImpl);
      return json(response, 200, { providers }, corsHeaders);
    }
    if (request.method !== 'POST' || url.pathname !== '/v1/chat') {
      return json(response, 404, { error: 'Not found.' }, corsHeaders);
    }

    const cookieSession = Boolean(sessionFor(request));
    if (cookieSession && !originAllowed(origin)) {
      return json(response, 403, { error: 'An approved Origin is required for cookie sessions.' }, corsHeaders);
    }
    if (!isAuthenticated(request)) return json(response, 401, { error: 'Unauthorized.' }, corsHeaders);

    const now = Date.now();
    if (rateState.size > 10000) {
      for (const [key, times] of rateState) if (!times.some(time => now - time < RATE_WINDOW_MS)) rateState.delete(key);
    }
    const ip = request.headers['cf-connecting-ip'] || request.socket.remoteAddress || 'unknown';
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
  server.on('close', () => { agentRuntime.close(); memoryStore?.close?.(); auditStore?.close?.(); });
  return server;
}

if (import.meta.url === new URL(process.argv[1] || '', 'file:').href) {
  const env = process.env;
  const memoryStore = env.AFA_MEMORY_ENABLED === 'false' ? null : createSqliteMemoryStore({
    filename: env.AFA_MEMORY_DB_PATH || './data/afa-memory.sqlite'
  });
  const auditStore = env.AFA_AUDIT_ENABLED === 'false' ? null : createSqliteAuditStore({
    filename: env.AFA_AUDIT_DB_PATH || './data/afa-audit.sqlite'
  });
  const server = createRouterServer({ env, memoryStore, auditStore });
  const port = Number(process.env.PORT) || 8787;
  const host = process.env.HOST || '127.0.0.1';
  server.listen(port, host, () => {
    process.stdout.write('AFA model router listening on ' + host + ':' + port + '\n');
  });
}
