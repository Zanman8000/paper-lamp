// Keeps the empty page on the phone, so that it opens without a connection too. The newest one wins whenever there is one. Never touches the data.
'use strict';
const KEEP = 'shell-1', FILES = ['./', 'app.js', 'style.css', 'icon-180.png', 'icon-192.png', 'manifest.json'], own = f => new URL(f, registration.scope).pathname;
addEventListener('install', e => e.waitUntil(caches.open(KEEP).then(c => c.addAll(FILES)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  const at = new URL(e.request.url);
  if (e.request.method !== 'GET' || at.origin !== location.origin || !FILES.some(f => own(f) === at.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(KEEP), old = await c.match(at.pathname), late = new Promise((_, no) => old && setTimeout(no, 4000));
    try {
      const r = await Promise.race([fetch(at.pathname, { cache: 'no-cache' }), late]);
      if (!r.ok) throw r.status;
      await c.put(at.pathname, r.clone());      // the path only: the part after # never gets in here
      return r;
    } catch { return old || Response.error(); }
  })());
});
