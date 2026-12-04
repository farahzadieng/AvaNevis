const SHELL_CACHE = 'avanevis-shell-v2.1.0';
const MODEL_CACHE = 'avanevis-tinyasr-58acbfdf';
const SHELL = [
  './', './index.html', './styles.css', './AradVF.woff2', './main.js', './audio-utils.js',
  './audio.worklet.js', './inference.worker.js', './rewrite.js', './glass.js',
  './manifest.webmanifest', './icon-32.png', './icon-180.png', './icon-192.png',
  './icon-512.png', './icon-maskable-512.png'
];
const MODELS = ['tinyasr.wasm', 'en-fa.tzf.gz', 'silero_vad.onnx.gz']
  .map(file => new URL(`./models/tinyasr/${file}`, self.location).href);
const shellPaths = new Set(SHELL.map(path => new URL(path, self.location).pathname));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key =>
      key !== SHELL_CACHE && key !== MODEL_CACHE &&
      (key.startsWith('avanevis-') || key.startsWith('ava-shell-') || key === 'transformers-cache')
    ).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (MODELS.includes(url.href)) {
    const response = (async () => {
      const cache = await caches.open(MODEL_CACHE);
      const found = await cache.match(request);
      if (found) return { reply: found };
      const reply = await fetch(request);
      const saved = reply.ok ? cache.put(request, reply.clone()).catch(console.warn) : null;
      return { reply, saved };
    })();
    event.respondWith(response.then(result => result.reply));
    event.waitUntil(response.then(result => result.saved).catch(() => {}));
  } else if (url.origin === self.location.origin && shellPaths.has(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try { return await fetch(request); }
      catch (error) {
        const cached = await cache.match(url.pathname);
        if (cached) return cached;
        throw error;
      }
    })());
  }
});
