/* Build-versioned offline PWA Service Worker for Super Mango Whimsy 3D Diorama. */
const CACHE_NAME = 'super-mango-whimsy-__BUILD_HASH__';

const CORE_ASSETS = [
  './',
  './index.html',
  './editor/',
  './editor/index.html',
  './manifest.webmanifest',
  './fonts/fredoka-latin.woff2',
  './ui/icon_heart.svg',
  './draco/draco_decoder.wasm',
  './draco/draco_wasm_wrapper.js',
];

const CACHEABLE_EXT = /\.(glb|webp|png|jpg|ogg|mp3|json|wasm|js|css|svg|woff2)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.searchParams.has('shot')) return;

  // Navigations: network-first so new deploys never serve stale HTML pointing at deleted chunks,
  // keeping /editor/ cached separately from ./index.html with offline fallback.
  if (req.mode === 'navigate') {
    const isEditorNav = /\/editor(?:\/(?:index\.html)?)?$/i.test(url.pathname);
    const navCacheKey = isEditorNav ? './editor/index.html' : './index.html';
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              cache.put(navCacheKey, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() =>
            cache
              .match(navCacheKey, { ignoreSearch: true })
              .then((fallback) => fallback || cache.match(req, { ignoreSearch: true })),
          ),
      ),
    );
    return;
  }

  // Immutable Vite hashed bundles under ./assets/*: cache-first.
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && res.ok && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          });
        }),
      ),
    );
    return;
  }

  const isAsset = CACHEABLE_EXT.test(url.pathname) || url.pathname.includes('/audio/');
  if (!isAsset) return;

  // Non-hashed static assets (GLBs, textures, audio, Draco): stale-while-revalidate.
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req).then((cached) => {
        const netPromise = fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);

        return cached || netPromise;
      }),
    ),
  );
});
