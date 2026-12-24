// sw.js: keeps an offline copy of the site, for the installed app and for spotty connections. Registered by pwa.js.
//
// The network always comes first, so with a connection the site behaves exactly as it would without this file: a new
// deploy or data sync shows up right away. Whatever a visit loads is kept. When the network is gone, or takes too long,
// the kept copy answers instead, with an x-saved header (when it was saved) so the page can say how old it is.
//
// The page itself (index.html) only counts as kept once it has opened and everything it needs is kept too: pwa.js then
// sends "keep". So a broken or half-finished deploy can't replace an offline copy that works.
//
// To start over in one browser, open the site once with ?nosw. To turn this off for everyone, make these two lines the
// whole file (deleting the file would leave it running for people who already have it):
//   self.addEventListener('install', () => self.skipWaiting());
//   self.addEventListener('activate', () => self.registration.unregister());

const CACHE = 'dynasty-hub-1';
const PATIENCE = 6000;   // how long the network may take to answer when there is a kept copy
const SLOW_FOR = 20000;  // once it took longer, the rest of that visit goes to the kept copy right away for this long
const PAGE = self.registration.scope;  // index.html, whatever ?tab= the link has
const NEXT = `${PAGE}index.html?next`; // the newest index.html, until the page says it opened fine
let slowUntil = 0;

// Files with a version in their link (app.js?v=20261224a) are kept per version, everything else once
const hasVersion = url => url.searchParams.has('v');
const keyOf = url => hasVersion(url) ? url.href : url.origin + url.pathname;
const isPage = url => url.origin + url.pathname === PAGE || url.origin + url.pathname === `${PAGE}index.html`;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('dynasty-hub-') && name !== CACHE) await caches.delete(name);
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
    await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
    const req = event.request, url = new URL(req.url), page = req.mode === 'navigate';
    if (req.method !== 'GET' || !url.href.startsWith(PAGE) || req.headers.has('range') || (page && !isPage(url))) return;
    if (page) slowUntil = 0; // every visit gives the network a new chance
    const key = page ? PAGE : keyOf(url);
    const network = page ? Promise.resolve(event.preloadResponse).then(res => res || fetch(req)) : fetch(req);
    const kept = caches.open(CACHE).then(cache => cache.match(key)).catch(() => null); // no storage: just the network
    let saving = null, late = false;
    const answer = Promise.all([network, kept]).then(([res, old]) => {
        const tag = res.headers.get('etag'), same = tag && old && old.headers.get('etag') === tag;
        // A script that arrives after its kept copy was used may already belong to a newer version of the page
        if (res.ok && !same && !(late && hasVersion(url))) saving = save(page ? NEXT : key, res.clone());
        return res;
    });
    event.waitUntil(answer.then(() => saving).catch(() => {}));
    event.respondWith(kept.then(async old => {
        if (!old) return answer;
        const res = await inTime(answer);
        late = !res;
        return res || old;
    }));
});

// The network's answer, or nothing when it failed, broke or ran out of time
async function inTime(answer) {
    const wait = Date.now() < slowUntil ? 0 : PATIENCE;
    let timer;
    const res = await Promise.race([answer.catch(() => null), new Promise(done => { timer = setTimeout(done, wait, 'late'); })]);
    clearTimeout(timer);
    if (res === 'late' && wait) slowUntil = Date.now() + SLOW_FOR;
    return res && res !== 'late' && res.status < 500 ? res : null;
}

async function save(key, res) {
    const headers = new Headers(res.headers);
    ['content-encoding', 'content-length'].forEach(h => headers.delete(h)); // the body is unpacked by now
    headers.set('x-saved', String(Date.now()));
    const cache = await caches.open(CACHE);
    await cache.put(key, new Response(res.body, { status: res.status, headers }));
}

self.addEventListener('message', event => {
    if (event.data && event.data.type === 'keep') event.waitUntil(keepPage(event.data.files).catch(() => {}));
});

// files: every file the open page uses. Fetches what isn't kept yet (all of it on a first visit), then makes this
// version of the page the one that opens offline and drops the files of older versions.
async function keepPage(files) {
    const cache = await caches.open(CACHE);
    const get = async url => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${res.status} for ${url}`);
        return res;
    };
    const keys = files.map(f => keyOf(new URL(f)));
    await Promise.all(keys.map(async (key, i) => { if (!await cache.match(key)) await save(key, await get(files[i])); }));
    const res = await cache.match(NEXT) || (await cache.match(PAGE) ? null : await get(PAGE));
    if (!res) return; // unchanged since it was kept
    const html = await res.clone().text(), versioned = keys.filter(k => hasVersion(new URL(k)));
    if (!versioned.every(k => html.includes(k.slice(PAGE.length)))) return; // not the version that is open now
    await save(PAGE, res);
    await cache.delete(NEXT);
    for (const { url } of await cache.keys()) if (hasVersion(new URL(url)) && !versioned.includes(url)) await cache.delete(url);
}
