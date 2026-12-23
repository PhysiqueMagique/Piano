/* Keeps the whole app on the tablet so it opens without Internet. */
const CACHE = 'piano-7e7783132d', FILES = ["./", "audio/p102.mp3", "audio/p105.mp3", "audio/p108.mp3", "audio/p21.mp3", "audio/p24.mp3", "audio/p27.mp3", "audio/p30.mp3", "audio/p33.mp3", "audio/p36.mp3", "audio/p39.mp3", "audio/p42.mp3", "audio/p45.mp3", "audio/p48.mp3", "audio/p51.mp3", "audio/p54.mp3", "audio/p57.mp3", "audio/p60.mp3", "audio/p63.mp3", "audio/p66.mp3", "audio/p69.mp3", "audio/p72.mp3", "audio/p75.mp3", "audio/p78.mp3", "audio/p81.mp3", "audio/p84.mp3", "audio/p87.mp3", "audio/p90.mp3", "audio/p93.mp3", "audio/p96.mp3", "audio/p99.mp3", "fonts/alegreya-sans-latin-500-normal.woff2", "fonts/alegreya-sans-latin-700-normal.woff2", "fonts/alegreya-sans-latin-800-normal.woff2", "icon-192.png", "icon-512.png", "import.js", "index.html", "manifest.webmanifest", "songs/clair-de-lune-1.json", "songs/clair-de-lune-2.json", "songs/clair-de-lune-3.json", "songs/pathetique-1.json", "songs/pathetique-2.json", "songs/pathetique-3.json", "songs/tempete-1.json", "songs/tempete-2.json", "songs/tempete-3.json"];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('piano-') && n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const fixed = /\.(mp3|woff2|png)$/.test(u.pathname);
  const kept = () => caches.match(e.request, {ignoreSearch: true}).then(r => r || (e.request.mode === 'navigate' ? caches.match('./index.html') : undefined));
  const fresh = () => fetch(u.href, {cache: 'no-cache'}).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(k => k.put(e.request, c)) } return r });
  // sounds, fonts and icons come from the tablet; the page itself is refreshed when there is a connection
  e.respondWith(fixed ? kept().then(r => r || fresh()) : fresh().catch(() => kept().then(r => r || Response.error())));
});
