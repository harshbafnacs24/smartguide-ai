// SmartGuide AI Offline Service Worker
// Caches app shell, local AI libraries, and local model weights for offline obstacle detection.
// Online-only APIs (/api/geocode, /api/route) are never falsely cached as live results.

const CACHE_NAME = 'smartguide-offline-v13';
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/styles.css',
  '/logo.svg',
  '/manifest.webmanifest',
  '/js/app.js',
  '/js/storageSettings.js',
  '/js/wakeWord.js',
  '/js/audioVoice.js',
  '/js/riskEngine.js',
  '/js/motionDetector.js',
  '/js/wallDetector.js',
  '/js/sceneSegmentation.js',
  '/js/navigation.js',
  '/vendor/tfjs/tf.min.js',
  '/vendor/coco-ssd/coco-ssd.min.js',
  '/vendor/ort/ort.min.js',
  '/vendor/ort/ort-wasm-simd-threaded.mjs',
  '/vendor/ort/ort-wasm-simd-threaded.wasm',
  '/models/lite_mobilenet_v2/model.json',
  '/models/lite_mobilenet_v2/group1-shard1of5',
  '/models/lite_mobilenet_v2/group1-shard2of5',
  '/models/lite_mobilenet_v2/group1-shard3of5',
  '/models/lite_mobilenet_v2/group1-shard4of5',
  '/models/lite_mobilenet_v2/group1-shard5of5',
  '/models/segformer_ade20k/config.json',
  '/models/segformer_ade20k/model_quantized.onnx'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Never serve cached geocoding/routing as live online results
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  if (url.origin === self.location.origin) {
    const isImmutableBundle = url.pathname.startsWith('/vendor/') || url.pathname.startsWith('/models/');
    if (isImmutableBundle) {
      event.respondWith(
        caches.match(event.request).then((cached) => {
          if (cached) return cached;
          return fetch(event.request).then((res) => {
            if (res && res.ok && event.request.method === 'GET') {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
            }
            return res;
          });
        })
      );
      return;
    }

    // Network-first (bypassing browser HTTP cache) for app shell & JS/CSS so updates apply immediately when online
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then((res) => {
          if (res && res.ok && event.request.method === 'GET') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => caches.match(event.request))
    );
  }
});
