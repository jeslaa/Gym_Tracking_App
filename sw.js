const CACHE = 'gymlogg-v132';
const PRECACHE = ['./', 'index.html', 'styles.css?v=132', 'mobile.css?v=132', 'auth.css?v=132', 'language.css?v=132', 'i18n.js?v=132', 'analysis-engine.js?v=132', 'phase2.css?v=132', 'phase2-details.css?v=132', 'phase2-volume.css?v=132', 'analysis-phase2-engine.js?v=132', 'phase2-details.js?v=132', 'phase2-volume.js?v=132', 'destructive.css?v=132', 'training-phases.css?v=132', 'training-phases.js?v=132', 'cardio.css?v=132', 'cardio.js?v=132', 'training-period-engine.js?v=132', 'period-compare.css?v=132', 'period-compare.js?v=132', 'cardio-plans.js?v=132', 'cardio-plans.css?v=132', 'template-cardio.js?v=132', 'template-cardio.css?v=132', 'app.js?v=132', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  // Kontrollerad uppdatering: vänta tills appen ber den nya versionen ta över.
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.allSettled(PRECACHE.map((u) => c.add(u))))
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    e.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('index.html', copy));
          return res;
        })
        .catch(() => caches.match('index.html'))
    );
    return;
  }

  e.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
