const CACHE_NAME = 'crt-challenge-v7';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/css/styles.css',
  '/manifest.webmanifest',
  '/assets/images/logo-crt.png',
  '/assets/sprites/car-green.svg',
  '/assets/sprites/car-blue.svg',
  '/assets/sprites/car-red.svg',
  '/js/ui/validation.js',
  '/js/audio/sound-engine.js',
  '/js/engine/track.js',
  '/js/engine/physics.js',
  '/js/engine/ghost.js',
  '/js/engine/race-session.js',
  '/js/engine/car-sprites.js',
  '/js/engine/renderer.js',
  '/js/net/ws-client.js',
  '/js/ui/controls.js',
  '/js/ui/hud.js',
  '/js/ui/garage.js',
  '/js/ui/local-mode.js',
  '/js/main.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/') || url.pathname === '/health' || url.pathname === '/ws') {
    return;
  }

  // Estrategia network-first: siempre sirve la última versión si hay red,
  // y usa la caché local si no hay conexión (modo emergencia).
  event.respondWith(
    fetch(req).then((resp) => {
      if (resp && resp.status === 200 && url.origin === self.location.origin) {
        const copy = resp.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
      }
      return resp;
    }).catch(() => caches.match(req).then((cached) => cached || caches.match('/index.html')))
  );
});
