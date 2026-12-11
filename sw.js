/* Service worker: offline app shell + cached sura audio */
'use strict';

const SHELL_CACHE = 'quran-shell-v10';
const AUDIO_CACHE = 'quran-audio-v1';

const SHELL_ASSETS = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './manifest.webmanifest',
  './quran.json',
  './amiri-quran.woff2',
  './cairo-400.woff2',
  './icon-192.png',
  './icon-maskable-192.png',
  './icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL_ASSETS.map(async (url) => {
      try {
        const res = await fetch(url, { cache: 'reload' });
        if (res.ok) await cache.put(url, res);
      } catch (e) { /* keep installing */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => {
      if (k !== SHELL_CACHE && k !== AUDIO_CACHE) return caches.delete(k);
      return null;
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = req.url;

  // Sura audio from the CDN: cache first, with byte-range support for <audio>.
  if (url.indexOf('/audio/mishary-alafasy/') !== -1) {
    event.respondWith(handleAudio(req));
    return;
  }

  // Same-origin app files.
  if (new URL(url).origin === self.location.origin) {
    if (req.mode === 'navigate') {
      event.respondWith(handleNavigation(req));
      return;
    }
    event.respondWith(handleAsset(req));
  }
});

async function handleAudio(req) {
  const cache = await caches.open(AUDIO_CACHE);
  const cached = await cache.match(req.url, { ignoreVary: true });
  if (!cached) return fetch(req);

  const range = req.headers.get('range');
  if (!range) return cached;

  try {
    const blob = await cached.blob();
    const size = blob.size;
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (!m) return cached;
    let start = m[1] ? parseInt(m[1], 10) : 0;
    let end = m[2] ? parseInt(m[2], 10) : size - 1;
    if (isNaN(start)) start = 0;
    if (isNaN(end) || end >= size) end = size - 1;
    if (start >= size) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': 'bytes */' + size },
      });
    }
    const slice = blob.slice(start, end + 1);
    return new Response(slice, {
      status: 206,
      statusText: 'Partial Content',
      headers: {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(slice.size),
        'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
        'Accept-Ranges': 'bytes',
      },
    });
  } catch (e) {
    return cached;
  }
}

async function handleNavigation(req) {
  // Network first, so a new build shows up on the very next open.
  // The cached shell is only the offline fallback, and only the app's own
  // entry page may ever overwrite it.
  const cache = await caches.open(SHELL_CACHE);
  const scopePath = new URL(self.registration.scope).pathname;
  const reqPath = new URL(req.url).pathname;
  const isShell = reqPath === scopePath || reqPath === scopePath + 'index.html';
  try {
    const res = await fetch(req, { cache: 'no-store' });
    if (res && res.ok) {
      if (isShell) cache.put('./index.html', res.clone()).catch(() => {});
      return res;
    }
    throw new Error('bad status ' + (res && res.status));
  } catch (e) {
    if (isShell) {
      const cached = await cache.match('./index.html');
      if (cached) return cached;
    }
    return new Response('offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

async function handleAsset(req) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(req, { ignoreVary: true });
  if (cached) {
    // Refresh in the background so updates land on the next open.
    fetch(req).then((res) => {
      if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
    }).catch(() => {});
    return cached;
  }
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    return new Response('', { status: 504 });
  }
}
