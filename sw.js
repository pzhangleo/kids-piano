const CACHE_NAME = 'kids-piano-v9';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css?v=9',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-maskable.svg',
  './js/musicTheory.js?v=9',
  './js/audioEngine.js?v=9',
  './js/metronome.js?v=9',
  './js/midiParser.js?v=9',
  './js/songs.js?v=9',
  './js/storage.js?v=9',
  './js/pianoKeyboard.js?v=9',
  './js/recorder.js?v=9',
  './js/waterfallPlayer.js?v=9',
  './js/noteQuiz.js?v=9',
  './js/app.js?v=9',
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
