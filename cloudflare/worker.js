export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const apiRoutes = new Set([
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
    const memoryPrefix = '/v1/memory/notes';
    const memoryId = url.pathname.startsWith(memoryPrefix + '/') ? url.pathname.slice(memoryPrefix.length + 1) : '';
    const memoryIdValid = memoryId.length === 36 && memoryId.split('').every(character => '0123456789abcdef-'.includes(character.toLowerCase()));
    const memoryApiRoute = (url.pathname === memoryPrefix && ['GET', 'POST'].includes(request.method)) ||
      (memoryIdValid && ['GET', 'PUT', 'DELETE'].includes(request.method));
    const taskApiRoute = /^\/v1\/tasks\/[a-f0-9-]+(?:\/cancel|\/approvals\/[a-f0-9-]+)?$/.test(url.pathname) &&
      ((request.method === 'GET' && !url.pathname.endsWith('/cancel') && !url.pathname.includes('/approvals/')) ||
       (request.method === 'POST' && (url.pathname.endsWith('/cancel') || url.pathname.includes('/approvals/'))));
    if (url.pathname.startsWith('/v1/')) {
      if (!apiRoutes.has(request.method + ' ' + url.pathname) && !taskApiRoute && !memoryApiRoute) {
        return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
      }
      let routerOrigin;
      try {
        routerOrigin = new URL(env.AFA_ROUTER_ORIGIN || '');
        if (routerOrigin.protocol !== 'https:' || routerOrigin.username || routerOrigin.password ||
            routerOrigin.pathname !== '/' || routerOrigin.search || routerOrigin.hash) throw new Error('invalid');
      } catch {
        return new Response('AFA router API is not configured for HTTPS', {
          status: 503, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
        });
      }
      const body = request.method === 'GET' ? undefined : await request.arrayBuffer();
      if (body && body.byteLength > 32 * 1024) {
        return new Response('Request body too large', { status: 413, headers: { 'Cache-Control': 'no-store' } });
      }
      const headers = new Headers();
      for (const name of ['accept', 'content-type', 'cookie', 'origin', 'cf-connecting-ip']) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      const target = new URL(url.pathname + url.search, routerOrigin);
      const upstream = await fetch(new Request(target, {
        method: request.method,
        headers,
        body,
        redirect: 'manual'
      }));
      const responseHeaders = new Headers(upstream.headers);
      responseHeaders.set('Cache-Control', 'no-store');
      responseHeaders.set('X-Content-Type-Options', 'nosniff');
      responseHeaders.set('Referrer-Policy', 'strict-origin-when-cross-origin');
      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    }
    const file = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const types = {
      'index.html': 'text/html; charset=utf-8',
      'sw.js': 'application/javascript; charset=utf-8',
      'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
      'icons/afa-icon.svg': 'image/svg+xml',
      'hub.js': 'application/javascript; charset=utf-8',
      'services/engineering/machining.mjs': 'application/javascript; charset=utf-8'
    };

    if (!Object.prototype.hasOwnProperty.call(types, file)) {
      return new Response('Not found', { status: 404 });
    }

    const cacheKey = new Request(new URL('/_afa_cache/v3/' + file, request.url).toString());
    const cache = caches.default;
    let response = await cache.match(cacheKey);

    if (!response) {
      const upstream = await fetch(
        'https://raw.githubusercontent.com/Chuwuebuka1993/afa-hub-os/main/' + file
      );

      if (!upstream.ok) {
        return new Response('AFA HUB source is temporarily unavailable', { status: 502 });
      }

      const headers = new Headers(upstream.headers);
      headers.set('Content-Type', types[file]);
      headers.set('Cache-Control', file === 'index.html' ? 'public, max-age=60' : 'public, max-age=300');
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');

      response = new Response(upstream.body, { status: 200, headers });
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
    }

    return response;
  }
};