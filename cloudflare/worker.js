export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const file = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\\/+/, '');
    const types = {
      'index.html': 'text/html; charset=utf-8',
      'sw.js': 'application/javascript; charset=utf-8',
      'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
      'icons/afa-icon.svg': 'image/svg+xml'
    };

    if (!Object.prototype.hasOwnProperty.call(types, file)) {
      return new Response('Not found', { status: 404 });
    }

    const cacheKey = new Request(new URL('/_afa_cache/' + file, request.url).toString());
    const cache = caches.default;
    let response = await cache.match(cacheKey);

    if (!response) {
      const upstream = await fetch(
        'https://raw.githubusercontent.com/Chuwuebuka1993/aether-hub/main/' + file
      );

      if (!upstream.ok) {
        return new Response('AFA HUB source is temporarily unavailable', { status: 502 });
      }

      const headers = new Headers(upstream.headers);
      headers.set('Content-Type', types[file]);
      headers.set('Cache-Control', file === 'index.html' ? 'public, max-age=60' : 'public, max-age=300');
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Content-Security-Policy', "default-src 'self' https: data: blob:; object-src 'none'; base-uri 'self'; frame-src 'self' https: data: blob:");
      headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');

      response = new Response(upstream.body, { status: 200, headers });
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
    }

    return response;
  }
};