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
  }))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then(async (ks) => {
      const old = ks.filter((k) => k.startsWith('nova-shell-') && k !== SHELL);
      await self.clients.claim();
      if (old.length) for (const c of await self.clients.matchAll({ type: 'window' })) await hand(c);
      await Promise.all(old.map((k) => caches.delete(k)));
    }));
});

/** Pages from before this existed do not restart by themselves, so they are restarted here. */
async function hand(client) {
  const ch = new MessageChannel();
  const knows = new Promise((ok) => { ch.port1.onmessage = () => ok(true); setTimeout(() => ok(false), 1500); });
  client.postMessage('updated', [ch.port2]);
  // Not waited for: the page can only load once this version has finished starting.
  if (!(await knows)) void client.navigate?.(client.url).catch(() => {});
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const path = url.href.split(/[?#]/)[0].slice(self.registration.scope.length);
  if (!url.href.startsWith(self.registration.scope) || path.startsWith('models/')) return; // models have their own store
  const name = path === '' || path === 'index.html' ? './' : path;
  if (!FILES.includes(name)) return;
  // A page that has not restarted yet may still ask for a file of the version before.
  e.respondWith(caches.open(SHELL).then((c) => c.match(name)).then((r) => r ?? fetch(e.request)));
});
