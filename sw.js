const CACHE_NAME = 'kids-piano-v20';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css?v=20',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-maskable.svg',
  './js/musicTheory.js?v=20',
  './js/audioEngine.js?v=20',
  './js/metronome.js?v=20',
  './js/midiParser.js?v=20',
  './js/songs.js?v=20',
  './js/storage.js?v=20',
  './js/pianoKeyboard.js?v=20',
  './js/staffView.js?v=20',
  './js/recorder.js?v=20',
  './js/waterfallPlayer.js?v=20',
  './js/noteQuiz.js?v=20',
  './js/app.js?v=20',
  './audio/piano/C2.mp3',
  './audio/piano/Ds2.mp3',
  './audio/piano/Fs2.mp3',
  './audio/piano/A2.mp3',
  './audio/piano/C3.mp3',
  './audio/piano/Ds3.mp3',
  './audio/piano/Fs3.mp3',
  './audio/piano/A3.mp3',
  './audio/piano/C4.mp3',
  './audio/piano/Ds4.mp3',
  './audio/piano/Fs4.mp3',
  './audio/piano/A4.mp3',
  './audio/piano/C5.mp3',
  './audio/piano/Ds5.mp3',
  './audio/piano/Fs5.mp3',
  './audio/piano/A5.mp3',
  './audio/piano/C6.mp3',
  './audio/piano/Ds6.mp3',
  './audio/piano/Fs6.mp3',
  './audio/piano/A6.mp3',
  './audio/piano/C7.mp3',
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

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // Immutable audio samples: Cache-first for instant 0ms load after initial cache
  if (event.request.url.indexOf('/audio/piano/') !== -1) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  // App code (HTML/CSS/JS): Network-first with no-cache so updates apply immediately on LAN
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
