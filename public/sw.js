const CACHE_NAME = 'crypticgrid-v9';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      try {
        const freshHtml = await fetch(new Request('./index.html', { cache: 'reload' }));
        if (freshHtml.ok) {
          await cache.put('./index.html', freshHtml.clone());
          await cache.put('./', freshHtml);
        }
      } catch {
        // offline during install
      }
      await cache
        .addAll([
          './manifest.webmanifest',
          './favicon.svg',
          './icon-192.png',
          './icon-512.png',
          './apple-touch-icon.png',
        ])
        .catch(() => undefined);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (
      url.hostname.includes('fonts.googleapis.com') ||
      url.hostname.includes('fonts.gstatic.com')
    ) {
      event.respondWith(
        caches.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request)
            .then((res) => {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(request, copy));
              return res;
            })
            .catch(() => cached);
        })
      );
    }
    return;
  }

  // Always bypass Safari's 10-minute GitHub Pages HTTP cache on page navigation so PWA updates land immediately!
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request.url, { cache: 'no-cache' }))
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => {
              c.put('./index.html', copy.clone());
              c.put('./', copy);
            });
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, copy));
        }
        return res;
      });
    })
  );
});
