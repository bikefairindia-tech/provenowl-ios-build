/* ProvenOwl service worker.
 * 1. Opens instantly: pages come from the saved app shell first, and a fresh copy is fetched in the background
 *    (stale-while-revalidate). The next open uses the new version, so a deploy still reaches every phone.
 * 2. Every screen is saved ahead of time: after an update, all build files listed in /sw-manifest.json are
 *    downloaded once (hashed names, so they never go stale). Files of the previous build are kept, so a screen
 *    that is still open can lazy-load its parts; older ones are removed.
 * 3. Fonts, icons and sounds are cache-first. API calls are never cached here (the app caches its own data).
 * 4. Shows push notifications (Firebase Cloud Messaging data messages).
 * Inside the Android app, page responses come through Capacitor, which adds its native bridge to the HTML;
 * only those page responses are saved, never a plain fetch of /index.html.
 */
const V = 'v2';
const HTML = 'po-html-' + V;
const ASSETS = 'po-assets';
const STATIC = 'po-static-' + V;
const KEEP = [HTML, ASSETS, STATIC];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(STATIC).then((c) => c.addAll(['/offline.html', '/icon.svg'])).catch(() => {}));
});

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (!KEEP.includes(k)) await caches.delete(k);
  await self.clients.claim();
  precache();
})()));

let precaching = null;
function precache() {
  if (precaching) return precaching;
  precaching = (async () => {
    const res = await fetch('/sw-manifest.json', { cache: 'no-store' });
    if (!res.ok) return;
    const m = await res.json();
    const c = await caches.open(ASSETS);
    const cur = await caches.match('/__manifest', { cacheName: STATIC }).then((r) => (r ? r.json() : null)).catch(() => null);
    if (cur && cur.build === m.build) { await fill(c, m.files); return; }
    await fill(c, m.files);
    const st = await caches.open(STATIC);
    await st.put('/__manifest', new Response(JSON.stringify(m)));
    // Keep this build and the one before it; drop anything older.
    const keep = new Set([...(m.all || m.files), ...((cur && (cur.all || cur.files)) || [])]);
    for (const req of await c.keys()) { const p = new URL(req.url).pathname; if (p.startsWith('/assets/') && !keep.has(p)) await c.delete(req); }
  })().catch(() => {}).finally(() => { precaching = null; });
  return precaching;
}
async function fill(c, files) {
  const have = new Set((await c.keys()).map((r) => new URL(r.url).pathname));
  const need = files.filter((f) => !have.has(f));
  // A few at a time, so the first screen's own requests are not starved.
  for (let i = 0; i < need.length; i += 4) {
    await Promise.all(need.slice(i, i + 4).map((f) => fetch(f).then((r) => (r.ok ? c.put(f, r) : null)).catch(() => null)));
  }
}

self.addEventListener('message', (e) => {
  if (e.data === 'po-precache') e.waitUntil(precache());
});

const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

// Share target: text or a link shared to ProvenOwl from any app goes to Owl Immune. Kept on the phone only
// (Cache Storage), never put in a URL, so it never reaches a server log.
async function shareIn(r) {
  try {
    const f = await r.formData();
    const text = [f.get('title'), f.get('text'), f.get('url')].filter((x) => typeof x === 'string' && x.trim()).join('\n');
    const c = await caches.open('po-share');
    await c.put('/__shared', new Response(text.slice(0, 8000)));
  } catch (_) { /* ignore */ }
  return Response.redirect('/immune?shared=1', 303);
}

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method === 'POST' && new URL(r.url).pathname === '/share-in') { e.respondWith(shareIn(r)); return; }
  if (r.method !== 'GET') return;
  const u = new URL(r.url);

  if (FONT_HOSTS.includes(u.hostname)) { e.respondWith(cacheFirst(r, STATIC)); return; }
  if (u.origin !== self.location.origin) return;

  // Real files (offline.html, the APK link, auth helpers) are not app screens: let them through.
  if (r.mode === 'navigate') { if (!/\.[a-z0-9]+$/i.test(u.pathname) && !u.pathname.startsWith('/__/') && !u.pathname.startsWith('/.well-known/')) e.respondWith(page(e)); return; }
  if (u.pathname.startsWith('/assets/')) { e.respondWith(cacheFirst(r, ASSETS)); return; }
  if (/^\/(sounds\/|icon|og\.png)/.test(u.pathname)) { e.respondWith(cacheFirst(r, STATIC)); return; }
});

async function cacheFirst(r, name) {
  const hit = await caches.match(r, { cacheName: name });
  if (hit) return hit;
  const res = await fetch(r);
  if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(name).then((c) => c.put(r, copy)).catch(() => {}); }
  return res;
}

const scriptOf = (html) => (html.match(/\/assets\/index-[\w-]+\.js/) || [''])[0];

const SW_BUILD = '2026-12-01a';
// Website pages carry readable text for Google inside #root; the app never needs it, so drop it from saved copies.
const clean = (html) => html.replace(/<div id="root">[\s\S]*?<\/main><\/div>/, '<div id="root"></div>');
// Inside the Android app the plain navigation fetch often fails ("Failed to fetch" through Capacitor), so a
// second, explicit HTML request is made; without it the app kept showing an old version after every deploy.
const diag = () => {};

// A fresh copy of the app page. Inside the Android app this request goes through Capacitor, which only adds its
// native bridge to requests that ask for HTML, so ask for HTML explicitly and never accept a cached reply.
const freshReq = () => new Request('/', { headers: { Accept: 'text/html,application/xhtml+xml' }, cache: 'no-store', credentials: 'include' });

async function grab(req, tag, log) {
  const res = await fetch(req);
  let body = '';
  const ct = res.headers.get('content-type') || '';
  if (res.ok && (ct.includes('text/html') || !ct)) body = clean(await res.clone().text());
  log[tag] = { st: res.status, ct: ct.slice(0, 30), len: body.length, js: scriptOf(body) };
  return { res, body };
}

async function page(e) {
  const c = await caches.open(HTML);
  const saved = await c.match('/');
  // Read the saved copy's version now: once it is handed to the page its body can't be read again.
  const old = saved ? scriptOf(await saved.clone().text()) : '';
  const log = { old };
  const fresh = (async () => {
    let got = await grab(e.request, 'nav', log).catch((x) => { log.navErr = String(x).slice(0, 80); return null; });
    // If the navigation reply wasn't a usable app page (e.g. an empty "not modified"), ask again, uncached.
    if (!got || !scriptOf(got.body)) got = await grab(freshReq(), 'retry', log).catch((x) => { log.retryErr = String(x).slice(0, 80); return got; });
    if (got && scriptOf(got.body)) {
      await c.put('/', new Response(got.body, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
      log.saved = scriptOf(got.body);
      if (old && old !== log.saved) {
        for (const cl of await self.clients.matchAll({ type: 'window' })) cl.postMessage({ t: 'po-update' });
        precache();
      }
    }
    diag(log);
    if (!got) throw new Error('offline');
    // Hand the page a fresh Response built from the body (a body that was read can't be streamed twice).
    return got.body ? new Response(got.body, { status: got.res.status, headers: { 'content-type': 'text/html; charset=utf-8' } }) : got.res;
  })();
  if (saved) {
    e.waitUntil(fresh.catch(() => {}));
    return saved;
  }
  try { return await fresh; } catch {
    return (await caches.match('/offline.html', { cacheName: STATIC })) || Response.error();
  }
}

self.addEventListener('push', (e) => {
  let d = {};
  try { const j = e.data ? e.data.json() : {}; d = j.data || j; } catch (_) { d = { title: 'ProvenOwl', body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'ProvenOwl';
  e.waitUntil(self.registration.showNotification(title, { body: d.body || '', icon: '/icon.svg', badge: '/icon.svg', tag: d.tag || undefined, renotify: false, data: { url: d.url || '/feed' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/feed', self.location.origin);
  if (url.origin !== self.location.origin) return;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { await c.focus(); if ('navigate' in c) await c.navigate(url.href); return; } }
    await self.clients.openWindow(url.href);
  })());
});
