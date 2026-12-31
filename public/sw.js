// Keeps Nova's own files on the phone so she opens without internet.
// Only files from this site are ever stored: no weather, tasks, email or sign-in pages.
const VERSION = '__VERSION__';
const FILES = __FILES__;
const SHELL = `nova-shell-${VERSION}`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => Promise.all(FILES.map(async (f) => {
    // Hashed files never change, so an update reuses the ones already here.
    const hit = f.startsWith('assets/') ? await caches.match(f) : undefined;
    const res = hit ?? (await fetch(f, { cache: 'reload' }));
    if (!res.ok) throw new Error(`${f}: ${res.status}`);
    await c.put(f, res);
  }))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('nova-shell-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => { if (e.data === 'update') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const path = url.href.split(/[?#]/)[0].slice(self.registration.scope.length);
  if (!url.href.startsWith(self.registration.scope) || path.startsWith('models/')) return; // models have their own store
  const name = path === '' || path === 'index.html' ? './' : path;
  if (!FILES.includes(name)) return;
  e.respondWith(caches.open(SHELL).then((c) => c.match(name)).then((r) => r ?? fetch(e.request)));
});
