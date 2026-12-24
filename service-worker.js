const CACHE = 'gear360-v3';
const ASSETS = [
  './', './index.html', './converter.html', './style.css', './studio.css', './player.css',
  './converter.js', './js/fisheye.js', './js/studio.js', './js/viewer.js', './js/demo.js',
  './player.html', './js/player-main.js', './manifest.json', './icons/icon-192.png', './icons/icon-512.png',
  './vendor/three.module.min.js', './vendor/three.core.min.js', './vendor/fflate.js',
  './vendor/psv-core.js', './vendor/psv-core.css', './vendor/psv-markers.js',
  './vendor/psv-markers.css', './vendor/psv-gyroscope.js', './vendor/psv-autorotate.js',
  './vendor/LICENSES.txt',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k.startsWith('gear360-') && k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// Network first, so a new release is never hidden by an old cache.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request))
  );
});
