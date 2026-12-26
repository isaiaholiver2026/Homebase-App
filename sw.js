/* Offline copy for the website (registered by js/pwa.js; the Chrome extension never uses this).
   - The page itself always comes from the network first, so every device runs the newest version.
     The saved copy is used only when there's no connection (or it's very slow).
   - A new version replaces the saved one only after ALL its scripts and styles are saved, so the
     offline copy is never a mix of two versions.
   - Your data isn't kept here: that's localStorage plus sync (js/sync.js). */
const CACHE = 'home-base-site-1';
const ROOT = new URL('./', self.location).href;
const SLOW = 3000;   // ms to wait for the network before showing the saved page

const partsOf = html => [...new Set([...html.matchAll(/(?:src|href)="((?:js|css|images)\/[^"]+|site\.webmanifest)"/g)].map(m => new URL(m[1], ROOT).href))];

// Save a new index.html together with everything it needs, then drop the old version's files
async function savePage(res) {
  const html = await res.clone().text(), parts = partsOf(html), c = await caches.open(CACHE);
  await Promise.all(parts.map(async u => {
    if (await c.match(u)) return;
    const r = await fetch(u, { cache: 'no-cache' });
    if (!r.ok) throw new Error('missing ' + u);
    await c.put(u, r);
  }));
  await c.put(ROOT, res);
  const keep = new Set(parts);
  for (const k of await c.keys()) if (/\/(js|css)\//.test(k.url) && k.url.startsWith(ROOT) && !keep.has(k.url)) await c.delete(k);
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(fetch(ROOT, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('page'); return savePage(r); }));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('home-base-site-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function page(e) {
  const fresh = fetch(ROOT, { cache: 'no-cache' }).then(r => {
    if (!r.ok) throw new Error('page');
    e.waitUntil(savePage(r.clone()).catch(() => {}));
    return r;
  });
  e.waitUntil(fresh.catch(() => {}));
  const saved = await caches.match(ROOT);
  if (!saved) return fresh;
  return Promise.race([fresh, new Promise(ok => setTimeout(ok, SLOW, saved))]).catch(() => saved);
}
// Scripts, styles, images, fonts: the saved copy right away, refreshed quietly for next time
async function part(e, url, opts) {
  const c = await caches.open(CACHE), saved = await c.match(url);
  const fresh = fetch(url, opts).then(async r => { if (r.ok) await c.put(url, r.clone()); return r; });
  if (!saved) return fresh;
  e.waitUntil(fresh.catch(() => {}));
  return saved;
}

self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url), here = u.origin + u.pathname;
  if (r.mode === 'navigate') { if (here === ROOT || here === ROOT + 'index.html') e.respondWith(page(e)); return; }
  if (here.startsWith(ROOT) && /^(js|css|images)\/|^site\.webmanifest$/.test(here.slice(ROOT.length))) e.respondWith(part(e, r.url, { cache: 'no-cache' }));
  else if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') e.respondWith(part(e, r.url));
});
