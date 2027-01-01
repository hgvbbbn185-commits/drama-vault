const CACHE_NAME = 'drama-vault-v11';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './storage.js',
  './sync.js',
  './search.js',
  './daily.js',
  './canvas.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
        )
      )
    )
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
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (
    url.hostname === 'api.github.com' ||
    url.hostname === 'api.bgm.tv' ||
    url.hostname === 'api.themoviedb.org' ||
    url.hostname === 'image.tmdb.org' ||
    url.hostname === 'itunes.apple.com' ||
    url.hostname === 'movie.douban.com' ||
    url.hostname === 'm.douban.com' ||
    url.hostname === 'suggest.video.iqiyi.com' ||
    url.hostname === 'm.maoyan.com' ||
    url.hostname === 'api.tvmaze.com'
  ) {
    return;
  }
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
  }
});
