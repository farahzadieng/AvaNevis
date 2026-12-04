const SHELL_CACHE = 'avanevis-shell-v2.0.0';
const RUNTIME_CACHE = 'avanevis-runtime-v3.8.1';
const RUNTIME_PREFIX = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const SHELL = [
  '/', '/index.html', '/styles.css', '/AradVF.woff2', '/main.js', '/audio-utils.js',
  '/audio.worklet.js', '/inference.worker.js', '/model-registry.js', '/model-cache.js',
  '/model-startup.js', '/transcription-quality.js', '/manifest.webmanifest', '/icon-32.png',
  '/icon-180.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => (key.startsWith('ava-shell-') || key.startsWith('avanevis-shell-'))
      && key !== SHELL_CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (request.url === RUNTIME_PREFIX || request.url.startsWith(RUNTIME_PREFIX + '/dist/')) {
    event.respondWith((async () => {
      const cache = await caches.open(RUNTIME_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone()).catch(console.warn);
      return response;
    })());
    return;
  }

  if (url.origin !== self.location.origin || !SHELL.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone()).catch(console.warn);
      return response;
    } catch (error) {
      const cached = await cache.match(url.pathname);
      if (cached) return cached;
      throw error;
    }
  })());
});
