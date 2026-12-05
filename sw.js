const CACHE_NAME = 'kids-piano-v11';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css?v=11',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-maskable.svg',
  './js/musicTheory.js?v=11',
  './js/audioEngine.js?v=11',
  './js/metronome.js?v=11',
  './js/midiParser.js?v=11',
  './js/songs.js?v=11',
  './js/storage.js?v=11',
  './js/pianoKeyboard.js?v=11',
  './js/recorder.js?v=11',
  './js/waterfallPlayer.js?v=11',
  './js/noteQuiz.js?v=11',
  './js/app.js?v=11',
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

// Network-first with cache:'no-cache' so iPad Safari always gets fresh updates on LAN,
// and cleanly falls back to offline cache when disconnected.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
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
