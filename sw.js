// Service worker de HoshiPocket: la app abre aunque no haya internet.
// Al publicar cambios, sube VERSION para que los usuarios reciban la versión nueva.
const VERSION = 'hoshipocket-v11';
const RUNTIME = `${VERSION}-runtime`;

// Lo mínimo para abrir la app sin conexión
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/config.js',
  './js/store.js',
  './js/history.js',
  './js/verify.js',
  './js/cloud.js',
  './js/account.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// Borra cachés de versiones anteriores
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(k => k.startsWith('hoshipocket-') && k !== VERSION && k !== RUNTIME)
          .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  // Datos privados de la cuenta: nunca se guardan en caché
  if (req.headers.has('apikey') || req.headers.has('authorization')) return;
  const url = new URL(req.url);

  // Página: primero la red (para recibir actualizaciones), si no hay conexión, la copia guardada
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(VERSION).then(cache => cache.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Código propio: primero la red, para que los cambios (y la configuración) lleguen
  if (url.origin === self.location.origin && url.pathname.endsWith('.js')) {
    event.respondWith(
      fetch(req).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(cache => cache.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // Archivos propios (CSS, íconos): primero la caché, son estables
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(cache => cache.put(req, copy));
        }
        return res;
      }))
    );
    return;
  }

  // Externos (fuentes de Google, fotos de metas): muestra lo guardado y actualiza por detrás
  event.respondWith(
    caches.open(RUNTIME).then(async cache => {
      const hit = await cache.match(req);
      const network = fetch(req)
        .then(res => {
          if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
          return res;
        })
        .catch(() => hit);
      return hit || network;
    })
  );
});
