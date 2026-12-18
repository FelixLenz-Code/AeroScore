// Macht die App offline nutzbar. Zwei Speicher: Programmdateien und zuletzt gesehene Wettbewerbe.
const APP = 'aeroscore-app', DATA = 'aeroscore-data';
const FILES = [
  '/index.html', '/welcome.html', '/css/app.css', '/icons.svg', '/qrcode.min.js', '/manifest.json', '/app-icon',
  ...['theme', 'scoring', 'privacy', 'core', 'data', 'rules', 'contests', 'participants', 'entry', 'board', 'print', 'beamer', 'log', 'admin', 'app', 'welcome'].map(f => `/js/${f}.js`),
  '/fonts/fonts.css', ...['barlow-400', 'barlow-500', 'barlow-600', 'barlow-condensed-600', 'barlow-condensed-700'].map(f => `/fonts/${f}.woff2`),
];
// Nur diese Abfragen werden für die Offline-Ansicht aufgehoben. Backups, Benutzer und Passwörter nie.
const KEEP = /^\/api\/(config|contests|contests\/\d+)$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== APP && k !== DATA).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Immer zuerst der Server, damit nach einem Update alle Dateien zueinander passen.
async function networkFirst(request, cacheName, fallback) {
  try {
    const res = await fetch(request);
    if (res.ok && !res.redirected) (await caches.open(cacheName)).put(request, res.clone());
    return res;
  } catch (e) {
    const hit = await caches.match(request, { ignoreSearch: cacheName === APP }) || (fallback && await caches.match(fallback));
    if (hit) return hit;
    throw e;
  }
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (KEEP.test(url.pathname)) e.respondWith(networkFirst(e.request, DATA));
    return;
  }
  // Audio lädt der Browser in Teilen, das verträgt sich nicht mit dem Zwischenspeicher.
  if (/\.(mp3|ogg|wav)$/.test(url.pathname)) return;
  if (e.request.mode === 'navigate') {
    const page = { '/': '/index.html', '/welcome': '/welcome.html' }[url.pathname];
    if (page) e.respondWith(fetch(e.request).catch(() => caches.match(page)));
    return;
  }
  if (FILES.includes(url.pathname)) e.respondWith(networkFirst(e.request, APP));
});
