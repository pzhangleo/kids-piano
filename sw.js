const CACHE_NAME = 'kids-piano-v8';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css?v=8',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-maskable.svg',
  './js/musicTheory.js?v=8',
  './js/audioEngine.js?v=8',
  './js/metronome.js?v=8',
  './js/midiParser.js?v=8',
  './js/songs.js?v=8',
  './js/storage.js?v=8',
  './js/pianoKeyboard.js?v=8',
  './js/waterfallPlayer.js?v=8',
  './js/noteQuiz.js?v=8',
  './js/app.js?v=8',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Network-first strategy: always get latest files on LAN/online, fallback to cache when offline
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((cached) => cached || caches.match('./index.html'))
      )
  );
});
