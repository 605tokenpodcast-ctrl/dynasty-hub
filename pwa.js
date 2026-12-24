// pwa.js: the site as an app: the offline copy (sw.js does the work), the install offer, and a note when there's something newer to load.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into other scripts happen at runtime, after every script has loaded.

// Every data file the site reads. The offline copy keeps them all (tests/pwa.mjs checks that none is missing).
const DATA_FILES = ['sleeper_leagues_master.json', 'ktc_values.json', 'managers_config.json', 'player_meta.json', 'leagues.json', 'trade_values.json', 'value_history.json', 'rso_history.json'];
const UPDATE_CHECK_EVERY = 30 * 60000; // coming back to a page older than this looks for something newer
const INSTALL_OFFER_AFTER = 20000;     // let people look around first

const pwa = {
    installEvent: null, // Chrome's and Edge's install prompt, once they offer it
    tag: '',            // which version of the league data is on screen (its ETag, new with every deploy)
    kept: false,        // whether that is the offline copy
    checked: 0          // when it was last compared with the server
};

const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const etagOf = res => (res.headers.get('etag') || '').replace(/^W\//, '');

// Called once the page is up, with the response the league data came in
function onDataLoaded(res) {
    const saved = Number(res.headers.get('x-saved'));
    Object.assign(pwa, { tag: etagOf(res), kept: saved > 0, checked: saved ? 0 : Date.now() });
    document.getElementById('install-link').classList.toggle('hidden', isInstalled());
    if (saved) {
        const when = new Date(saved).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        const banner = document.getElementById('sync-banner');
        banner.textContent = `📴 Slow or no connection. Showing the copy saved ${when}.`;
        banner.classList.replace('text-slate-400', 'text-amber-300');
        setTimeout(checkForUpdate, 30000); // it may only have been slow
    } else keepOffline();
    if (isIos()) setTimeout(offerInstall, INSTALL_OFFER_AFTER); // iPhones have no install prompt that could start this
}

// Registers sw.js and has it keep this version of the page, now that it's known to open
async function keepOffline() {
    if (!('serviceWorker' in navigator)) return;
    if (new URLSearchParams(window.location.search).has('nosw')) return dropOffline();
    try {
        await navigator.serviceWorker.register('sw.js');
        const { active } = await navigator.serviceWorker.ready;
        const own = [...document.querySelectorAll('script[src], link[href]')].map(e => new URL(e.src || e.href)).filter(u => u.origin === window.location.origin);
        const data = DATA_FILES.map(f => new URL(f, window.location.href));
        active.postMessage({ type: 'keep', files: [...new Set(own.concat(data).map(u => u.href))] });
    } catch (e) { console.warn('No offline copy:', e); }
}

// ?nosw: removes the offline copy and the worker behind it from this browser
async function dropOffline() {
    const scope = new URL('./', window.location.href).href;
    for (const reg of await navigator.serviceWorker.getRegistrations()) if (reg.scope === scope) await reg.unregister();
    for (const name of await caches.keys()) if (name.startsWith('dynasty-hub-')) await caches.delete(name);
    appNote('The offline copy was removed from this browser.');
}

// An installed app can stay open for days, or be opened without a connection. Coming back to it, or getting the
// connection back, looks for something newer.
async function checkForUpdate() {
    if (document.hidden || !pwa.tag || Date.now() - pwa.checked < UPDATE_CHECK_EVERY) return;
    try {
        const res = await fetch(DATA_FILES[0], { method: 'HEAD', cache: 'no-store' });
        if (!res.ok) return;
        pwa.checked = Date.now();
        const reload = () => window.location.reload();
        if (pwa.kept) appNote('📶 The connection is back.', 'Refresh', reload);
        else if (etagOf(res) !== pwa.tag) appNote('🔄 The site was updated since you opened it.', 'Refresh', reload);
    } catch (e) { /* still no connection: next time */ }
}

// The offer shows by itself until it's turned down once; the link at the bottom of the page always works
function offerInstall() {
    if (isInstalled() || chatStore('installOffer') === 'no') return;
    appNote('📲 <strong>Get Dynasty Hub as an app.</strong> It opens full screen from your home screen and still works without a connection.', 'Install', installApp, () => chatStore('installOffer', 'no'));
}

async function installApp() {
    if (!pwa.installEvent) {
        appNote(isIos() ? '📲 Tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>.'
            : /Android/.test(navigator.userAgent) ? '📲 Open the browser menu <strong>⋮</strong>, then tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.'
                : '📲 In Chrome or Edge, click the install icon at the right end of the address bar. In Safari on a Mac, pick <strong>File</strong>, then <strong>Add to Dock</strong>.');
        return;
    }
    const offer = pwa.installEvent;
    pwa.installEvent = null; // it can only be used once
    offer.prompt();
    await offer.userChoice;
    chatStore('installOffer', 'no'); // either way they've seen it
}

// A small note at the bottom of the screen, beside the chat button. html is always text from this file.
function appNote(html, action = '', run = null, dismissed = null) {
    let box = document.getElementById('app-note');
    if (!box) {
        box = document.createElement('div');
        box.id = 'app-note';
        box.setAttribute('role', 'status');
        box.className = 'hide-on-broadcast fixed bottom-4 left-4 right-20 sm:right-auto sm:max-w-sm z-40 bg-slate-900 border border-accent rounded-xl shadow-2xl p-3 text-sm text-slate-200 space-y-2';
        document.body.appendChild(box);
    }
    box.innerHTML = `<p>${html}</p><div class="flex gap-2">${action ? `<button type="button" class="bg-accent hover:opacity-90 text-white rounded-lg px-4 py-2 text-xs font-bold">${action}</button>` : ''}<button type="button" class="border border-slate-700 hover:border-accent rounded-lg px-4 py-2 text-xs font-semibold text-slate-300">${action ? 'Not now' : 'OK'}</button></div>`;
    const buttons = box.querySelectorAll('button');
    if (action) buttons[0].onclick = () => { box.remove(); run(); };
    buttons[buttons.length - 1].onclick = () => { box.remove(); if (dismissed) dismissed(); };
}
