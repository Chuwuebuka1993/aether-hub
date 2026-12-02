import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { realpath } from 'node:fs/promises';
import { resolve, relative, sep, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_BODY_BYTES = 32 * 1024;
const MAX_RESPONSE_BYTES = 256 * 1024;
const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STATIC_TYPES = Object.freeze({
  'index.html': 'text/html; charset=utf-8',
  'hub.js': 'application/javascript; charset=utf-8',
  'services/engineering/machining.mjs': 'application/javascript; charset=utf-8',
  'sw.js': 'application/javascript; charset=utf-8',
  'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
  'icons/afa-icon.svg': 'image/svg+xml'
});

function loopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

function validateRouterOrigin(value) {
  const url = new URL(value || 'http://127.0.0.1:8787');
  if (url.protocol !== 'http:' || !loopbackHost(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Local gateway router origin must be a loopback HTTP origin without credentials or a path.');
  }
  return url.origin;
}

function allowedApiRoute(method, pathname) {
  const fixed = new Set([
    'GET /v1/session',
    'POST /v1/session/login',
    'POST /v1/session/logout',
    'GET /v1/providers/health',
    'GET /v1/workspace/list',
    'GET /v1/workspace/read',
    'GET /v1/research/crossref',
    'GET /v1/audit',
    'GET /v1/memory/notes',
    'POST /v1/memory/notes',
    'POST /v1/chat',
    'GET /v1/tasks',
    'POST /v1/tasks'
  ]);
  if (fixed.has(method + ' ' + pathname)) return true;
  const memoryPrefix = '/v1/memory/notes';
  const memoryId = pathname.startsWith(memoryPrefix + '/') ? pathname.slice(memoryPrefix.length + 1) : '';
  const memoryIdValid = memoryId.length === 36 && memoryId.split('').every(character => '0123456789abcdef-'.includes(character.toLowerCase()));
  if (pathname === memoryPrefix && ['GET', 'POST'].includes(method)) return true;
  if (memoryIdValid && ['GET', 'PUT', 'DELETE'].includes(method)) return true;
  const task = pathname.match(/^\/v1\/tasks\/([a-f0-9-]{1,64})(?:\/cancel|\/approvals\/([a-f0-9-]{1,64}))?$/);
  if (!task) return false;
  if (method === 'GET') return !pathname.endsWith('/cancel') && !pathname.includes('/approvals/');
  return method === 'POST' && (pathname.endsWith('/cancel') || pathname.includes('/approvals/'));
}

async function readRequestBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Request body too large.'), { statusCode: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function securityHeaders(response, cacheControl = 'no-store') {
  response.setHeader('Cache-Control', cacheControl);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

export function createLocalGatewayServer(options = {}) {
  const staticRoot = resolve(options.staticRoot || DEFAULT_ROOT);
  const routerOrigin = validateRouterOrigin(options.routerOrigin || process.env.AFA_ROUTER_ORIGIN);
  const fetchImpl = options.fetchImpl || fetch;

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      if (url.pathname.startsWith('/v1/')) {
        if (!allowedApiRoute(request.method, url.pathname)) {
          securityHeaders(response);
          response.writeHead(404).end('Not found');
          return;
        }
        if (!['GET', 'POST', 'PUT', 'DELETE'].includes(request.method)) {
          securityHeaders(response);
          response.writeHead(405, { Allow: 'GET, POST, PUT, DELETE' }).end('Method not allowed');
          return;
        }
        let body;
        if (request.method !== 'GET') body = await readRequestBody(request);
        const headers = new Headers();
        for (const name of ['accept', 'content-type', 'cookie', 'origin']) {
          const value = request.headers[name];
          if (typeof value === 'string') headers.set(name, value);
        }
        const upstream = await fetchImpl(new URL(url.pathname + url.search, routerOrigin), {
          method: request.method,
          headers,
          body: request.method === 'GET' ? undefined : body,
          redirect: 'manual',
          signal: AbortSignal.timeout(15_000)
        });
        const payload = Buffer.from(await upstream.arrayBuffer());
        if (payload.byteLength > MAX_RESPONSE_BYTES) {
          securityHeaders(response);
          response.writeHead(502).end('AFA router response exceeded the gateway limit.');
          return;
        }
        securityHeaders(response);
        const contentType = upstream.headers.get('content-type');
        if (contentType) response.setHeader('Content-Type', contentType);
        const setCookies = upstream.headers.getSetCookie?.() || [];
        if (setCookies.length) response.setHeader('Set-Cookie', setCookies);
        response.writeHead(upstream.status);
        if (request.method === 'HEAD') response.end();
        else response.end(payload);
        return;
      }

      if (!['GET', 'HEAD'].includes(request.method)) {
        securityHeaders(response);
        response.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
        return;
      }
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); }
      catch {
        securityHeaders(response);
        response.writeHead(400).end('Invalid path');
        return;
      }
      const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      if (!Object.hasOwn(STATIC_TYPES, relativePath)) {
        securityHeaders(response);
        response.writeHead(404).end('Not found');
        return;
      }
      const target = resolve(staticRoot, relativePath);
      const rel = relative(staticRoot, target);
      if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
        securityHeaders(response);
        response.writeHead(404).end('Not found');
        return;
      }
      const [rootReal, targetReal] = await Promise.all([realpath(staticRoot), realpath(target)]);
      if (targetReal !== target || !targetReal.startsWith(rootReal + sep)) {
        securityHeaders(response);
        response.writeHead(404).end('Not found');
        return;
      }
      const payload = await readFile(targetReal);
      response.setHeader('Content-Type', STATIC_TYPES[relativePath]);
      securityHeaders(response, relativePath === 'index.html' ? 'no-cache' : 'public, max-age=300');
      response.writeHead(200);
      if (request.method === 'HEAD') response.end();
      else response.end(payload);
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      securityHeaders(response);
      const status = Number.isInteger(error.statusCode) ? error.statusCode : 502;
      response.writeHead(status).end(status === 413 ? 'Request body too large.' : 'AFA local gateway could not complete the request.');
    }
  });
}

async function main() {
  const host = process.env.AFA_GATEWAY_HOST || '127.0.0.1';
  if (!loopbackHost(host)) throw new Error('AFA local gateway must bind to loopback only.');
  const port = Number(process.env.AFA_GATEWAY_PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('AFA_GATEWAY_PORT must be between 1 and 65535.');
  const server = createLocalGatewayServer();
  server.listen(port, host, () => {
    process.stdout.write('AFA local gateway ready at http://' + host + ':' + port + '\\n');
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    process.stderr.write('AFA local gateway startup failed: ' + error.message + '\\n');
    process.exitCode = 1;
  });
}
