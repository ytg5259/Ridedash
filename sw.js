// 네트워크 우선(항상 최신) + 오프라인이면 저장본 사용.
// Cloudflare가 /index.html -> / 로 리다이렉트하므로, 리다이렉트된 응답은 깨끗한 응답으로 바꿔서 사용한다.
const C = 'ridedash-v4';
const FILES = ['./', './app.js', './ble.js', './manifest.webmanifest', './icon.svg'];
async function clean(r) {
  if (!r.redirected) return r;
  return new Response(await r.blob(), { status: r.status, statusText: r.statusText, headers: r.headers });
}
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(C).then(async c => { for (const f of FILES) { try { await c.put(f, await clean(await fetch(f, { cache: 'reload' }))); } catch {} } }));
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(async r => {
    const c = await clean(r);
    if (c.ok) { const k = await caches.open(C); k.put(e.request, c.clone()); }
    return c;
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || (await caches.match('./')) || Response.error()));
});
