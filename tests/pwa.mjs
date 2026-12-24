// The site as an app (sw.js, pwa.js, manifest.json): opens the real page against a server that can go away, be
// slow, or get a new deploy, and checks what a visitor sees.
// Run with: npm run test:pwa   (also part of npm run test:page; needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const read = path => readFileSync(join(ROOT, path), 'utf8');
const failures = [];
const check = (ok, problem) => { if (!ok) failures.push(problem); };

// --- Files that have to agree with each other ---
const dataFiles = eval(read('pwa.js').match(/const DATA_FILES = (\[[^\]]*\])/)[1]);
const scripts = [...readdirSync(ROOT).filter(f => f.endsWith('.js') && f !== 'tailwind.config.js'), ...readdirSync(join(ROOT, 'tabs')).map(f => `tabs/${f}`)];
scripts.forEach(file => [...read(file).matchAll(/fetch\('([^':]+\.json)'/g)].forEach(([, name]) =>
  check(dataFiles.includes(name), `${file} reads ${name}, which is missing from DATA_FILES in pwa.js, so it won't be there offline`)));
dataFiles.forEach(name => check(existsSync(join(ROOT, name)), `DATA_FILES in pwa.js lists ${name}, which doesn't exist`));

const manifest = JSON.parse(read('manifest.json')), html = read('index.html');
manifest.icons.concat(manifest.shortcuts.flatMap(s => s.icons)).forEach(({ src, sizes }) => {
  if (!existsSync(join(ROOT, src))) return failures.push(`manifest.json: ${src} doesn't exist`);
  if (!src.endsWith('.png')) return;
  const png = readFileSync(join(ROOT, src)), size = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
  check(size === sizes, `manifest.json: ${src} is ${size}, not ${sizes}`);
});
manifest.shortcuts.forEach(({ url }) => check(html.includes(`id="tab-${new URL(url, 'https://x/').searchParams.get('tab')}"`), `manifest.json: no tab for the shortcut ${url}`));

// --- A visitor's browser ---
const PATIENCE = 3000; // shorter than the real one in sw.js, to keep this test short
let mode = 'up';   // 'up', 'down' (no connection) or 'slow' (nothing is answered before slowEnds)
let slowEnds = null, busy = 0; // busy: requests still waiting for their answer
let deploy = 1;    // every deploy gives every file a new ETag, like GitHub Pages does
const edits = { 'sw.js': s => s.replace(/PATIENCE = \d+/, `PATIENCE = ${PATIENCE}`) }; // path -> what this deploy changes in the file
const server = createServer(async (req, res) => {
  if (mode === 'down') return req.socket.destroy();
  busy++;
  res.on('close', () => busy--);
  if (mode === 'slow') await slowEnds;
  const path = decodeURIComponent(req.url.split('?')[0]).replace(/^\/hub\/?/, '') || 'index.html', file = join(ROOT, path);
  if (!req.url.startsWith('/hub/') || !file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  const body = edits[path] ? edits[path](read(path)) : readFileSync(file);
  const etag = `W/"${deploy}-${createHash('md5').update(body).digest('hex')}"`;
  const headers = { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', ETag: etag, 'Cache-Control': 'no-cache' };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}).listen(0);
const base = `http://localhost:${server.address().port}/hub/`;
const newVersion = v => { edits['index.html'] = s => s.replace(/\?v=[\w-]+/g, `?v=${v}`); deploy++; };

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
  await context.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs, CDNs or workers
  const page = await context.newPage();
  let pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const opened = (timeout = 30000) => page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout }).then(() => true, () => false);
  const visit = async (query = '') => { await page.goto(base + query); return opened(); };
  // The version of the page that would open without a connection now ('' for none)
  const keptVersion = () => page.evaluate(async scope => {
    const res = await (await caches.open('dynasty-hub-1')).match(scope);
    return res ? ((await res.text()).match(/app\.js\?v=([\w-]+)/) || [])[1] || '' : '';
  }, base);
  const waitForKept = async v => { for (let i = 0; i < 100; i++) { if (await keptVersion() === v) return true; await page.waitForTimeout(100); } return false; };
  const keptFiles = () => page.evaluate(async () => (await (await caches.open('dynasty-hub-1')).keys()).map(r => r.url));
  const banner = () => page.locator('#offline-note').innerText();
  const trophies = async () => { await page.evaluate(() => switchTab('dashboard')); return page.locator('#trophy-room-grid').innerText(); };
  const note = () => page.evaluate(() => (document.getElementById('app-note') || {}).innerText || '');
  const waitForNote = text => page.waitForFunction(t => ((document.getElementById('app-note') || {}).innerText || '').includes(t), text, { timeout: 5000 }).then(() => true, () => false);

  // The first visit keeps the page and everything it loads
  check(await visit(), 'the page did not open');
  const shipped = html.match(/app\.js\?v=([\w-]+)/)[1];
  check(await waitForKept(shipped), 'the first visit did not keep an offline copy');
  const needed = [...html.matchAll(/(?:src|href)="((?!https?:|\?)[^"]+\.(?:js|css|json|svg|png|woff2)[^"]*)"/g)].map(m => m[1]).concat(dataFiles), files = await keptFiles();
  needed.forEach(f => check(files.includes(base + f), `${f} is missing from the offline copy`));
  const online = { banner: await banner(), text: await trophies() };
  check(!online.banner, `the page says it is offline with a connection: "${online.banner}"`);

  // No connection: everything opens and says how old the copy is, straight from a link into the site too
  mode = 'down';
  check(await visit('?tab=trades') && await page.evaluate(() => currentActiveTab) === 'trades', 'a link into the site did not open without a connection');
  check(/No connection|no connection/.test(await banner()) && /saved [A-Z][a-z]{2} \d/.test(await banner()), `offline banner: "${await banner()}"`);
  for (const tab of await page.evaluate(() => [...document.querySelectorAll('[id^="tab-"]')].map(e => e.id.slice(4)))) {
    await page.evaluate(t => switchTab(t), tab);
    await page.waitForTimeout(50);
    check((await page.locator(`#tab-${tab}`).innerText()).trim().length >= 50, `tab "${tab}" is empty without a connection`);
  }
  check(await trophies() === online.text, 'the Trophy Room is different without a connection');

  // The connection comes back: offers to refresh, and the refresh shows the live page again
  mode = 'up';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  check(await waitForNote('connection is back'), `no note once the connection was back: "${await note()}"`);
  await Promise.all([page.waitForEvent('load'), page.locator('#app-note button').first().click()]);
  await opened();
  check(await banner() === online.banner, `banner after refreshing: "${await banner()}"`);

  // A new deploy shows up right away, replaces the kept version and drops its files
  newVersion('two');
  edits['app.js'] = s => `${s}\nwindow.deployed = 'two';`;
  await visit();
  check(await page.evaluate(() => window.deployed) === 'two', 'a new deploy did not show up on the next visit');
  check(await waitForKept('two'), 'a new deploy did not replace the offline copy');
  await page.waitForTimeout(300);
  const stale = (await keptFiles()).filter(u => /\?v=/.test(u) && !u.endsWith('?v=two'));
  check(!stale.length, `${stale.length} files of the old version are still kept`);

  // A deploy that doesn't open never replaces the copy that does
  check(!pageErrors.length, `page errors: ${pageErrors.join(' | ')}`);
  newVersion('three');
  edits['app.js'] = () => 'throw new Error("broken deploy")';
  await page.goto(base);
  check(!await opened(1500), 'the broken deploy opened');
  mode = 'down';
  await visit();
  check(await page.evaluate(() => window.deployed) === 'two', 'after a broken deploy the last working version does not open');
  pageErrors = pageErrors.filter(m => m !== 'broken deploy');

  // A connection that is too slow: the page waits for it once, then takes every file from the kept version. The answers
  // that still come in are from a newer deploy, and must not end up in it.
  newVersion('four');
  edits['app.js'] = s => `${s}\nwindow.deployed = 'four';`;
  slowEnds = new Promise(done => setTimeout(done, PATIENCE + 1500));
  mode = 'slow';
  check(await visit() && await page.evaluate(() => window.deployed) === 'two', 'a slow connection did not open the kept version');
  await slowEnds;
  do await page.waitForTimeout(500); while (busy);
  await page.evaluate(() => keepOffline()); // as if the data had made it in time
  await page.waitForTimeout(500);
  mode = 'down';
  check(await visit() && await page.evaluate(() => window.deployed) === 'two', 'late answers from a newer deploy got into the kept version');
  mode = 'up';
  await visit();
  check(await waitForKept('four'), 'the fixed deploy did not replace the offline copy');

  // Coming back to a page that was left open tells when the site has been updated, and only then
  const comeBack = () => page.evaluate(() => { pwa.checked = 0; return checkForUpdate(); });
  await comeBack();
  check(await note() === '', `a note without an update: "${await note()}"`);
  deploy++;
  await comeBack();
  check(await waitForNote('site has been updated'), 'no note after an update');
  await page.locator('#app-note button').last().click();

  // The install offer: once from the page itself, always from the footer and the search box
  const prompted = () => page.evaluate(() => window.prompted || 0);
  const offer = () => page.evaluate(() => {
    const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: () => { window.prompted = (window.prompted || 0) + 1; }, userChoice: Promise.resolve({ outcome: 'dismissed' }) });
    window.dispatchEvent(e);
    offerInstall();
    return e.defaultPrevented;
  });
  check(await offer() && /as an app/.test(await note()), `no install offer: "${await note()}"`);
  await page.locator('#app-note button').last().click();
  await offer();
  check(await note() === '', 'the install offer came back after it was turned down');
  await page.locator('#install-link button').click();
  check(await prompted() === 1, 'the footer link did not open the install prompt');
  await page.locator('#install-link button').click();
  check(/browser menu|address bar/.test(await note()), `no install steps without a prompt: "${await note()}"`);
  await offer();
  await page.evaluate(() => { openSearch(); document.getElementById('search-input').value = 'install'; renderSearch(); pickSearch(0); });
  check(await prompted() === 2, 'the search box did not open the install prompt');

  // ?nosw starts over
  await visit('?nosw');
  check(await waitForNote('offline copy was removed'), 'nothing said that the offline copy was removed');
  const left = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length + (await caches.keys()).length);
  check(!left, '?nosw left the offline copy in place');
  check(!pageErrors.length, `page errors: ${pageErrors.join(' | ')}`);
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}

if (failures.length) {
  console.error('app and offline test FAILED:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log(`app and offline test passed (${dataFiles.length} data files, ${manifest.shortcuts.length} shortcuts)`);
