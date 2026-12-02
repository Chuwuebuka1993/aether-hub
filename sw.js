'use strict';
const CACHE_NAME = 'afa-hub-shell-v6';
const CORE = ['./', './index.html', './manifest.webmanifest', './icons/afa-icon.svg', './hub.js', './services/engineering/machining.mjs', './services/engineering/tensile.mjs', './services/terminal/workspace-path.mjs'];
const SHELL = new Set(CORE.map(path => new URL(path, self.location.href).pathname));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('afa-hub-shell-') && key !== CACHE_NAME).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put('./', response.clone());
          await cache.put('./index.html', response.clone());
        }
        return response;
      } catch {
        return (await caches.match(request)) || (await caches.match('./index.html')) || new Response('AFA HUB OS is offline and the shell is not cached yet.', {status:503,headers:{'Content-Type':'text/plain;charset=utf-8'}});
      }
    })());
    return;
  }
  if (!SHELL.has(url.pathname)) return;
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok) (await caches.open(CACHE_NAME)).put(request, response.clone());
      return response;
    } catch {
      return new Response('This AFA HUB OS resource is unavailable offline.', {status:503,headers:{'Content-Type':'text/plain;charset=utf-8'}});
    }
  })());
});
