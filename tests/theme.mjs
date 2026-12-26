// The two choices at the end of the menu: a dark or a light theme, and normal or large text. A pick shows right away and on
// every later visit, before anything is drawn. In the light theme every text and every dot in a chart is as readable as in
// the dark one, and the dark one looks as it always has.
// Run with: npm run test:theme (also part of npm run test:page; needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { faintText } from './contrast.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const failures = [], only = process.argv.slice(2); // node tests/theme.mjs analytics: only this page in the light theme

const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, path === '/' ? 'index.html' : path);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0);

const browser = await chromium.launch();
async function openSite(what, { width = 390, height = 844, saved = {}, query = '', forgets = false } = {}) {
  const phone = width < 640, context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' });
  const page = await context.newPage(), problem = text => failures.push(`${what}: ${text}`);
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => problem(`page error: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs or workers
  // forgets: a browser that doesn't let the site remember anything
  if (forgets) await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Not allowed', 'SecurityError'); } }));
  else await page.addInitScript(items => {
    if (!sessionStorage.seeded) Object.entries(items).forEach(([key, value]) => localStorage.setItem(key, value));
    sessionStorage.seeded = 1;
    // What <html> looks like once there is something to draw
    new MutationObserver((_, seen) => { if (document.body) { window.firstClasses = document.documentElement.className; window.firstBar = document.querySelector('meta[name="theme-color"]').content; seen.disconnect(); } }).observe(document, { childList: true, subtree: true });
  }, saved);
  const load = async () => {
    await page.goto(`http://localhost:${server.address().port}/${query}`);
    await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });
    await page.evaluate(`window.faintText = ${faintText}`);
  };
  await load();
  const looks = () => page.evaluate(() => {
    const on = id => document.querySelector(`#${id} [aria-pressed="true"]`)?.textContent.trim();
    return { light: document.documentElement.classList.contains('light'), large: document.documentElement.classList.contains('text-large'), page: getComputedStyle(document.body).backgroundColor, size: getComputedStyle(document.documentElement).fontSize,
      bar: document.querySelector('meta[name="theme-color"]').content, theme: on('theme-choice'), text: on('text-choice'), first: window.firstClasses, firstBar: window.firstBar };
  });
  return { page, load, looks, problem };
}

// Picking in the menu
async function choices() {
  const { page, load, looks, problem } = await openSite('the choices in the menu');
  const expect = async (when, want) => {
    const now = await looks();
    Object.entries(want).forEach(([key, value]) => { if (now[key] !== value) problem(`${when}, ${key} is ${now[key]} instead of ${value}`); });
    return now;
  };
  const dark = { light: false, page: 'rgb(11, 18, 32)', bar: '#0b1220', theme: 'Dark' }, normal = { large: false, size: '16px', text: 'Normal' };
  await expect('with nothing picked', { ...dark, ...normal });
  const pick = async (box, label) => {
    await page.locator('#phone-bar button', { hasText: 'Menu' }).click();
    await page.locator(`#${box} button`, { hasText: label }).click();
    if (!await page.locator(`#${box}`).isVisible()) problem(`the menu closes after a pick of "${label}"`);
    // Large text makes the menu longer, and it doesn't push the choice out of view
    const inView = await page.waitForFunction(id => { const all = document.getElementById('main-nav').getBoundingClientRect(), r = document.getElementById(id).getBoundingClientRect(); return r.top >= all.top && r.bottom <= Math.min(all.bottom, innerHeight); }, box, { timeout: 2000 }).catch(() => false);
    if (!inView) problem(`the choice is out of view after a pick of "${label}"`);
    await page.locator('#main-nav button[aria-label="Close the menu"]').click();
  };
  await pick('theme-choice', 'Light');
  const light = await expect('after "Light"', { light: true, theme: 'Light', ...normal });
  if (light.page === dark.page || light.bar === dark.bar) problem(`"Light" leaves the page ${light.page} and the browser's bar ${light.bar}`);
  await pick('text-choice', 'Large');
  await expect('after "Large"', { light: true, large: true, size: '18.4px', text: 'Large' });
  await load();
  const later = await expect('on the next visit', { light: true, large: true, page: light.page, bar: light.bar, theme: 'Light', text: 'Large', size: '18.4px' });
  if (!/\blight\b/.test(later.first) || !/\btext-large\b/.test(later.first)) problem(`on the next visit the page starts as "${later.first}"`);
  if (later.firstBar !== light.bar) problem(`on the next visit the browser's bar starts as ${later.firstBar}`);
  await pick('theme-choice', 'Dark');
  await pick('text-choice', 'Normal');
  await expect('after "Dark" and "Normal"', { ...dark, ...normal });
  await load();
  await expect('on the visit after that', { ...dark, ...normal });
  await page.context().close();
  // The link at the end of every page leads to them. A phone with little room still has all pages of the menu in view first
  for (const [width, height] of [[360, 640], [1280, 640]]) {
    const { page, problem } = await openSite(`the link to the choices at ${width}px`, { width, height });
    if (width < 640) {
      await page.locator('#phone-bar button', { hasText: 'Menu' }).click();
      await page.waitForFunction(() => Math.abs(document.getElementById('main-nav').getBoundingClientRect().bottom - innerHeight) < 1); // it slides in
      const below = await page.evaluate(() => [...document.querySelectorAll('.nav-list .nav-item')].filter(a => a.getBoundingClientRect().bottom > innerHeight).map(a => a.textContent.trim()));
      if (below.length) problem(`the menu starts with ${below.join(', ')} out of view`);
      await page.locator('#main-nav button[aria-label="Close the menu"]').click();
    }
    await page.locator('footer button', { hasText: 'Theme and text size' }).click();
    const at = await page.waitForFunction(() => { const r = document.getElementById('text-choice').getBoundingClientRect(); return r.top > 0 && r.bottom <= innerHeight && r.left >= 0; }, null, { timeout: 2000 }).then(() => page.evaluate(() => document.activeElement.textContent.trim()), () => 'nothing in view');
    if (at !== 'Dark') problem(`it leads to ${at}`);
    if (!await page.evaluate(() => getComputedStyle(document.querySelector('.nav-look')).animationName !== 'none')) problem('the choices don\'t light up');
    await page.waitForFunction(() => !document.querySelector('.nav-look').classList.contains('found'), null, { timeout: 4000 }).catch(() => problem('the choices stay lit up'));
    await page.locator('#theme-choice button', { hasText: 'Light' }).click();
    if (!await page.evaluate(() => document.documentElement.classList.contains('light'))) problem('a pick there does nothing');
    if (width < 640) {
      await page.keyboard.press('Escape');
      const back = await page.evaluate(() => document.activeElement.textContent.trim());
      if (back !== 'Theme and text size') problem(`after Escape the focus is on "${back.slice(0, 40)}"`);
    }
    await page.context().close();
  }
  // Nothing can be remembered: a pick still counts until the page closes
  const forgetful = await openSite('a browser that blocks the storage', { forgets: true });
  await forgetful.page.evaluate(() => { setTheme('light'); setTextSize('large'); setTheme('light'); });
  const kept = await forgetful.looks();
  if (!kept.light || !kept.large || kept.theme !== 'Light' || kept.text !== 'Large') forgetful.problem(`a pick doesn't show: ${JSON.stringify(kept)}`);
  await forgetful.page.context().close();
  // Two windows of the same site
  const a = await openSite('a second window'), b = await a.page.context().newPage();
  await b.goto(a.page.url());
  await b.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });
  for (const [pick, value, cls] of [['setTheme', 'light', 'light'], ['setTextSize', 'large', 'text-large']]) {
    await b.evaluate(([name, v]) => window[name](v), [pick, value]);
    await a.page.waitForFunction(c => document.documentElement.classList.contains(c), cls, { timeout: 2000 }).catch(() => a.problem(`it doesn't follow "${value}" in the first one`));
  }
  await a.page.context().close();
}

// A chart is drawn in colors, so it has to follow as well. Every line, dot and text of it changes with the theme or stands out in both
async function chartsFollow() {
  const { page, problem } = await openSite('charts', { width: 1280 });
  for (const tab of ['analytics', 'power', 'playoffs', 'h2h']) {
    await page.evaluate(t => { switchTab(t); if (t === 'power') goToValueTrend(); }, tab);
    await page.waitForFunction(t => document.querySelector(`#tab-${t} svg:not(.icon) path, #tab-${t} svg:not(.icon) line`), tab, { timeout: 15000 });
    await page.waitForTimeout(300);
    if (tab === 'playoffs') await page.evaluate(() => document.querySelector('#race-list [data-team]:last-child button').click()); // a picked team has a color of its own
    const { charts, stuck } = await page.evaluate(async t => {
      const box = document.getElementById(`tab-${t}`), marks = [...box.querySelectorAll('svg:not(.icon) :is(text, circle, path, line, rect)')];
      const colors = () => marks.map(m => { const s = getComputedStyle(m); return `${s.fill} ${s.stroke}`; });
      const dark = colors(); setTheme('light'); const light = colors(); setTheme('dark');
      const series = SERIES_COLORS.map(c => `rgb(${[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).join(', ')})`), plain = c => ['none', 'rgb(0, 0, 0)', 'rgb(100, 116, 139)'].includes(c) || series.includes(c); // the middle gray stands out in both
      const parts = c => c.match(/none|rgba?\([^)]*\)/g);
      return { charts: marks.length, stuck: [...new Set(marks.flatMap((m, i) => parts(dark[i]).filter((c, k) => !plain(c) && c === parts(light[i])[k]).map(c => `<${m.tagName}> ${c}`)))] };
    }, tab);
    if (!charts) problem(`"${tab}" has no chart to look at`);
    // Large text makes the numbers of a chart larger, so it's drawn again with more room for them
    const chart = `#tab-${tab} svg:not(.icon):has(text)`, size = () => page.evaluate(sel => { const s = document.querySelector(sel), t = s.querySelector('text'); return { room: s.getAttribute('viewBox'), text: parseFloat(getComputedStyle(t).fontSize) * s.getBoundingClientRect().width / s.viewBox.baseVal.width }; }, chart);
    const normal = await size();
    await page.evaluate(() => setTextSize('large')); await page.waitForTimeout(500);
    const large = await size();
    await page.evaluate(() => setTextSize('normal')); await page.waitForTimeout(500);
    if (large.room === normal.room || large.text < normal.text * 1.1) problem(`"${tab}" keeps its size with large text: ${JSON.stringify({ normal, large })}`);
    if (stuck.length) problem(`"${tab}" keeps the colors of the dark theme: ${stuck.slice(0, 5).join(', ')}`);
  }
  await page.context().close();
}

// Everything can be read in the light theme: each page with all of it open, the details, the search, the chat and the menu
async function readable(width) {
  const { page, problem } = await openSite(`light theme at ${width}px`, { width, saved: { 'dh-theme': 'light' } });
  const faint = async (what, sel) => (await page.evaluate(s => faintText(document.querySelector(s)), sel)).forEach(text => problem(`${what} ${text}`));
  for (const tab of (await page.evaluate(() => PAGES)).filter(t => !only.length || only.includes(t))) {
    await page.evaluate(async t => {
      const wait = ms => new Promise(r => setTimeout(r, ms)), box = document.getElementById(`tab-${t}`), visible = sel => [...box.querySelectorAll(sel)].filter(el => el.checkVisibility());
      switchTab(t);
      if (t === 'power') goToValueTrend();
      await wait(t === 'playoffs' ? 1200 : 300);
      visible('details').forEach(d => { d.open = true; }); await wait(60);
      visible('[data-more], [data-rows]').forEach(b => b.click());
      visible('[data-table]').forEach(table => [...table.querySelectorAll('tr.opens')].slice(0, 3).forEach(tr => tr.cells[0].click())); await wait(60);
    }, tab);
    await faint(`"${tab}"`, `#tab-${tab}`);
  }
  if (!only.length) {
    const hub = `buildHubData()`;
    for (const [what, open] of [['a manager', `openManager('Kronik')`], ['a league', `openLeague("Dante's league")`], ['a game', `(g => openGame(g.league, g.season, g.weekNum, g.owner))(${hub}.lineups.at(-1))`], ['a trade', `openTrade(${hub}.trades.length - 1)`]]) {
      await page.evaluate(open); await page.waitForTimeout(80);
      await faint(`the details of ${what}`, '#panel');
      await page.evaluate(() => closePanel());
    }
    await page.evaluate(() => { openSearch(); const input = document.querySelector('#search-modal input'); input.value = 'kro'; input.dispatchEvent(new Event('input', { bubbles: true })); }); await page.waitForTimeout(200);
    await faint('the search', '#search-modal');
    await page.evaluate(() => { closeSearch(); openShowNotes(); }); await page.waitForTimeout(1500);
    await page.evaluate(() => document.querySelectorAll('#notes-modal details').forEach(d => { d.open = true; }));
    await faint('the show notes', '#notes-modal');
    await page.evaluate(() => { closeShowNotes(); toggleChat(); addChatBubble('user', 'Who wins?'); addChatBubble('assistant', 'Not **you**.'); }); await page.waitForTimeout(100);
    await faint('the chat', '#chat-panel');
    await page.evaluate(() => { toggleChat(); toggleNavMenu(true); appNote('Something is <strong>new</strong>.', 'Refresh', () => {}); document.getElementById('offline-note').hidden = false; document.getElementById('offline-note').textContent = 'No connection'; });
    for (const [what, sel] of [['the menu', '#main-nav'], ['the note at the bottom', '#app-note'], ['the header', 'header'], ['the offline note', '#page > p']]) await faint(what, sel);
  }
  await page.context().close();
  if (only.length && !only.includes('home')) return;
  const summer = await openSite(`light theme at ${width}px, offseason`, { width, saved: { 'dh-theme': 'light' }, query: '?offseason=1' });
  await summer.page.waitForTimeout(600);
  (await summer.page.evaluate(() => { document.querySelectorAll('#tab-home details').forEach(d => { d.open = true; }); return faintText(document.getElementById('tab-home')); })).forEach(text => summer.problem(`"home" ${text}`));
  await summer.page.context().close();
}

// The colors that text and pages use, in both themes: each text on each surface it can lie on. The dark ones are fixed
async function palette() {
  const { page, problem } = await openSite('the palette');
  const DARK = { darkbg: '11 18 32', cardbg: '19 28 46', well: '13 21 36', raised: '28 40 64', line: '38 52 77', field: '61 79 112', accent: '107 166 255', white: '255 255 255', 'slate-100': '241 245 249', 'slate-200': '226 232 240', 'slate-300': '203 213 225', 'slate-400': '148 163 184' };
  const read = () => page.evaluate(names => Object.fromEntries(names.map(n => [n, getComputedStyle(document.documentElement).getPropertyValue(`--${n}`).trim()])), [...Object.keys(DARK), 'emerald-200', 'emerald-300', 'rose-200', 'rose-300', 'amber-200', 'amber-300', 'sky-200']);
  const dark = await read();
  Object.entries(DARK).forEach(([n, want]) => { if (dark[n] !== want) problem(`"${n}" is ${dark[n]} in the dark theme instead of ${want}`); });
  // The bars of the titles in the Trophy Room are gold and not blue like others
  const bars = () => page.evaluate(() => { switchTab('dashboard'); return getComputedStyle(document.querySelector('#tab-dashboard .meter > span')).backgroundColor; });
  const gold = [await bars()];
  await page.evaluate(() => setTheme('light'));
  gold.push(await bars());
  if (gold.join() !== 'rgb(252, 211, 77),rgb(183, 121, 31)') problem(`the bars of the titles are ${gold.join(' and ')}`);
  const luminance = c => { const [r, g, b] = c.split(' ').map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const [theme, colors] of [['dark', dark], ['light', await read()]]) {
    for (const text of Object.keys(colors).filter(n => /^(white|accent|slate|emerald|rose|amber|sky)/.test(n))) {
      for (const back of ['darkbg', 'cardbg', 'well', 'raised']) {
        const [a, b] = [colors[text], colors[back]].map(luminance), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (!(ratio >= 4.5)) problem(`in the ${theme} theme "${text}" on "${back}" has a contrast of ${ratio.toFixed(1)}:1`);
      }
    }
  }
  await page.context().close();
}

try {
  const checks = only.length ? [] : [choices, chartsFollow, palette];
  await Promise.all([...checks, () => readable(390), () => readable(1280)].map(check => check().catch(e => failures.push(`${check.name || 'light theme'}: ${e.message.split('\n')[0]}`))));
  if (!failures.length) console.log('theme check passed');
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error([...new Set(failures)].join('\n'));
  process.exit(1);
}
