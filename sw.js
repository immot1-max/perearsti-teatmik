/* Võrguta töö: rakenduse kest ja andmed vahemällu.
   Kest: võrgust (uusim versioon), võrguta või aeglase võrgu korral vahemälust.
   Andmed: vahemälust; app.js kontrollib version.json kaudu uut versiooni.
   Uue versiooni aktiveerimisel laaditakse avatud aknad automaatselt uuesti. */
const SHELL = 'teatmik-shell-v46';
const NET_TIMEOUT = 3500;
const DATA = 'teatmik-data-v1';
const ASSETS = ['./', 'index.html', 'app.js', 'style.css', 'fonts.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/ibm-plex-mono-latin-400-normal.woff2',
  'fonts/ibm-plex-mono-latin-500-normal.woff2',
  'fonts/ibm-plex-mono-latin-ext-400-normal.woff2',
  'fonts/ibm-plex-mono-latin-ext-500-normal.woff2',
  'fonts/ibm-plex-sans-condensed-latin-600-normal.woff2',
  'fonts/ibm-plex-sans-condensed-latin-ext-600-normal.woff2',
  'fonts/ibm-plex-sans-latin-400-normal.woff2',
  'fonts/ibm-plex-sans-latin-500-normal.woff2',
  'fonts/ibm-plex-sans-latin-600-normal.woff2',
  'fonts/ibm-plex-sans-latin-ext-400-normal.woff2',
  'fonts/ibm-plex-sans-latin-ext-500-normal.woff2',
  'fonts/ibm-plex-sans-latin-ext-600-normal.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await c.addAll(ASSETS);
    const d = await caches.open(DATA);
    // Kesta uuendamine ei tohi asendada juba kontrollitud andmefaili.
    if (!(await d.match('data/data.json'))) {
      try { const r = await fetch('data/data.json', { cache: 'no-store' }); if (r.ok) await d.put('data/data.json', r); } catch (err) { /* hiljem */ }
    }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keep = [SHELL, DATA];
    let hadOld = false;
    for (const k of await caches.keys()) {
      if (/^teatmik-(shell|data)-v\d+$/.test(k) && !keep.includes(k)) { await caches.delete(k); if (k.startsWith('teatmik-shell')) hadOld = true; }
    }
    await self.clients.claim();
    if (hadOld) {
      // Ei oota navigeerimise lõppu: aktiveerimine peab enne lõppema, muidu jääks navigeerimise päring ootama.
      const wins = await self.clients.matchAll({ type: 'window' });
      for (const w of wins) {
        const url = new URL(w.url);
        if (!url.href.startsWith(self.registration.scope)) continue;
        url.searchParams.delete('q');
        w.navigate(url.href).catch(() => {});
      }
    }
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin !== location.origin) return;

  if (url.pathname.endsWith('/data/version.json')) {
    e.respondWith(fetch(req).catch(() => new Response('{}', { headers: { 'Content-Type': 'application/json' } })));
    return;
  }
  if (url.pathname.endsWith('/data/data.json')) {
    e.respondWith((async () => {
      const c = await caches.open(DATA);
      if (url.search) {
        // Uus rakendus kinnitab versiooni ja kuvamise enne vahemällu kirjutamist.
        if (url.searchParams.has('verify')) return fetch(req, { cache: 'no-store' });
        // Varasema rakenduse päring.
        const r = await fetch(req, { cache: 'no-store' });
        if (r.ok) await c.put('data/data.json', r.clone());
        return r;
      }
      const hit = await c.match('data/data.json');
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok) await c.put('data/data.json', r.clone());
      return r;
    })());
    return;
  }
  e.respondWith(networkFirst(SHELL, req));
});

async function networkFirst(name, req) {
  const c = await caches.open(name);
  // Rakenduse avamine on alati sama index.html, olgu aadressis otsing (?q=), vaheleht (?tab=) või kirje võti (?k=):
  // vahemälus hoitakse seda ühe võtme all, mitte iga aadressi kohta eraldi koopiana. Uues aknas avatud pilt või muu
  // fail on samuti navigeerimine, kuid jääb oma aadressi alla.
  const url = new URL(req.url);
  const page = req.mode === 'navigate' && /\/(index\.html)?$/.test(url.pathname);
  // Ära saada vana otsingulingi teksti uuesti võrku ega talleta seda vastuse URL-is.
  if (page && url.searchParams.has('q')) url.searchParams.delete('q');
  try {
    const r = await Promise.race([
      fetch(page ? url.href : req, { cache: 'no-cache', referrerPolicy: 'no-referrer' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), NET_TIMEOUT)),
    ]);
    if (r && r.ok) { c.put(page ? './' : req, r.clone()); return r; }
    if (r) return r;
  } catch (err) { /* võrguta või aeglane: vahemälust */ }
  const hit = page ? null : await c.match(req, { ignoreSearch: true });
  if (hit) return hit;
  if (req.mode === 'navigate') return (await c.match('./')) || (await c.match('index.html')) || Response.error();
  return Response.error();
}
