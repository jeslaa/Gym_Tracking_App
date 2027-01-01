const CACHE = 'gymlogg-v156';
const PRECACHE = ['./', 'index.html', 'styles.css?v=156', 'mobile.css?v=156', 'auth.css?v=156', 'language.css?v=156', 'i18n.js?v=156', 'analysis-engine.js?v=156', 'phase2.css?v=156', 'phase2-details.css?v=156', 'phase2-volume.css?v=156', 'analysis-phase2-engine.js?v=156', 'analysis-overview.js?v=156', 'phase2-details.js?v=156', 'phase2-volume.js?v=156', 'destructive.css?v=156', 'training-phases.css?v=156', 'training-phases.js?v=156', 'cardio.css?v=156', 'cardio.js?v=156', 'training-period-engine.js?v=156', 'period-compare.css?v=156', 'period-compare.js?v=156', 'cardio-plans.js?v=156', 'cardio-plans.css?v=156', 'template-cardio.js?v=156', 'template-cardio.css?v=156', 'actions.css?v=156', 'body-weight.css?v=156', 'body-weight-engine.js?v=156', 'exercise-polish.css?v=156', 'app.js?v=156', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

// Install only a complete offline shell. Small batches avoid opening dozens
// of connections simultaneously; retry transient failures without replacing
// the previous working service worker with an incomplete cache.
async function precacheShell() {
  const cache=await caches.open(CACHE);
  const add=async url=>{
    let lastError;
    for(let attempt=0;attempt<3;attempt++){
      try { await cache.add(new Request(new URL(url,self.location.href),{cache:'reload'}));return; }
      catch(error){lastError=error;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,200*(attempt+1)));}
    }
    throw lastError;
  };
  for(let i=0;i<PRECACHE.length;i+=4)await Promise.all(PRECACHE.slice(i,i+4).map(add));
}
self.addEventListener('install', (e) => {
  // Kontrollerad uppdatering: vänta tills appen ber den nya versionen ta över.
  e.waitUntil(precacheShell());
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
