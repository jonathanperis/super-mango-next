/* Stale-while-revalidate offline PWA cache for Super Mango Whimsy 3D Diorama. */
const CACHE_NAME = 'super-mango-whimsy-v1';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './draco/draco_decoder.wasm',
  './draco/draco_wasm_wrapper.js',
  './audio/bgm_rhythm_bass.ogg',
  './audio/bgm_melody_flute.ogg',
  './audio/bgm_sparkle_perc.ogg',
  './audio/amb_meadow_breeze.ogg',
];

const CACHEABLE_EXT = /\.(glb|webp|ogg|mp3|json|wasm|js|css|svg)$/i;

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

  const isNav = req.mode === 'navigate';
  const isAsset = CACHEABLE_EXT.test(url.pathname) || url.pathname.includes('/audio/');
  if (!isNav && !isAsset) return;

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
