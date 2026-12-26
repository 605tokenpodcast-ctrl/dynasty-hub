// Getting around the site: the menu and the pages that share one entry of it, with their page tabs.
// Run with: node tests/pages.mjs (also part of npm run test:page; needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const failures = [];

// What the menu shows, and the pages behind the entries that stand for several, in the order of their tabs
const MENU = ['Home', 'Matchups', 'Power Rankings', 'Playoff Odds', 'Awards', 'Analytics', 'Managers', 'Head-to-Head', 'Season Wrapped', 'Players',
  'Trades', 'Drafts', 'Trophy Room', 'Hall of Records', 'Season Review'];
const GROUPS = { Awards: ['weeklyawards', 'awardcenter', 'awards'], Analytics: ['analytics', 'luck'], Players: ['journey', 'exposure'], Trades: ['trades', 'synergy'], Drafts: ['picks', 'drafts'] };
const groupOf = id => Object.keys(GROUPS).find(g => GROUPS[g].includes(id));

const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, path === '/' ? 'index.html' : path);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch();
// The site in a window of this size, loaded and ready. what: how the failures name it
async function openSite(what, width, height, query = '') {
  const phone = width < 640, context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror', e => failures.push(`${what}: page error: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs or workers
  const load = async q => {
    await page.goto(base + q);
    await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });
    await page.evaluate(() => document.fonts.ready);
  };
  await load(query);
  // Once a page is open and drawn
  const opened = id => page.waitForFunction(t => currentActiveTab === t && !document.querySelector('.page-loading'), id, { timeout: 4000 })
    .catch(() => failures.push(`${what}: the page "${id}" did not open`));
  return { page, load, opened, problem: text => failures.push(`${what}: ${text}`) };
}

// Runs in the browser: where the site says it is
function whereAmI() {
  const text = el => el.textContent.replace(/\s+/g, ' ').trim(), box = document.getElementById(`tab-${currentActiveTab}`);
  const first = box.firstElementChild, tabs = first.matches('nav.page-tabs') ? first : null, title = box.querySelector('h1');
  const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
  return {
    page: currentActiveTab,
    shown: [...document.querySelectorAll('[id^="tab-"]')].filter(el => !el.classList.contains('hidden')).map(el => el.id.slice(4)),
    name: title ? text(title) : '', browserTab: document.title, address: location.search,
    current: [...document.querySelectorAll('#main-nav .nav-item[aria-current]')].map(a => `${text(a)} (${a.getAttribute('aria-current')})`),
    bar: [...document.querySelectorAll('#phone-bar [aria-current]')].map(text),
    otherTabs: box.querySelectorAll('.page-tabs').length - (tabs ? 1 : 0),
    tabs: tabs && [...tabs.children].map(a => ({ name: text(a), link: a.matches('a') && a.getAttribute('href'), go: a.dataset.go, current: a.getAttribute('aria-current'), ...rect(a) })),
    tabsLabel: tabs && tabs.getAttribute('aria-label'), titleTop: title ? rect(title).top : 0,
    focus: document.activeElement === title ? 'title' : document.activeElement.id || document.activeElement.tagName,
    wide: document.documentElement.scrollWidth, screen: document.documentElement.clientWidth
  };
}

// What a page of a group, or a page of its own, has to say about itself. names: page id -> name
function checkPlace(at, id, names, problem) {
  const group = groupOf(id), entry = id === 'home' ? 'Home' : group || names[id], own = !group || GROUPS[group][0] === id;
  const marked = id === 'leagues' ? '' : `${entry} (${own ? 'page' : 'true'})`; // "true": the entry leads to another page of the same group. Raw Data Sheets has none
  if (at.page !== id || at.shown.join() !== id) problem(`${id}: shows "${at.shown.join()}" (the open page is "${at.page}")`);
  if (at.browserTab !== (id === 'home' ? 'Dynasty Hub' : `${names[id]} · Dynasty Hub`)) problem(`${id}: the browser tab says "${at.browserTab}"`);
  if (at.current.join() !== marked) problem(`${id}: the menu marks "${at.current.join()}" instead of "${marked}"`);
  if (at.otherTabs) problem(`${id}: has page tabs that aren't at its very top`);
  if (!group) { if (at.tabs) problem(`${id}: has page tabs without being part of a group`); return; }
  if (!at.tabs) return problem(`${id}: has no page tabs at its very top`);
  const want = GROUPS[group];
  if (at.tabs.map(t => t.name).join() !== want.map(t => names[t]).join()) problem(`${id}: its page tabs are "${at.tabs.map(t => t.name).join(', ')}"`);
  if (at.tabs.map(t => `${t.link}|${t.go}`).join() !== want.map(t => `?tab=${t}|${t}`).join()) problem(`${id}: its page tabs lead to "${at.tabs.map(t => t.link).join(', ')}"`);
  if (at.tabs.map(t => t.current || '').join() !== want.map(t => t === id ? 'page' : '').join()) problem(`${id}: its page tabs mark "${at.tabs.filter(t => t.current).map(t => t.name).join(', ')}" as open`);
  if (!at.tabsLabel) problem(`${id}: its page tabs have no name for screen readers`);
  at.tabs.forEach(t => {
    if (t.height < 44) problem(`${id}: the page tab "${t.name}" is ${t.height}px high`);
    if (t.left < 0 || t.right > at.screen + 0.5) problem(`${id}: the page tab "${t.name}" is partly outside the screen (${Math.round(t.left)} to ${Math.round(t.right)} of ${at.screen}px)`);
    if (t.bottom > at.titleTop + 0.5) problem(`${id}: the page tab "${t.name}" isn't above the title`);
  });
  if (at.wide > at.screen) problem(`${id}: is ${at.wide}px wide on a ${at.screen}px screen`);
}

const named = page => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[id^="tab-"]')].map(e => [e.id.slice(4), (e.querySelector('h1.page-title') || { textContent: '' }).textContent.trim()])));
const menuOf = page => page.evaluate(() => [...document.querySelectorAll('#main-nav .nav-list .nav-item')].filter(a => a.checkVisibility()).map(a => a.textContent.trim()));

// An old link to any page still opens that page, with the right entry and page tab marked
async function addresses() {
  const { page, load, problem } = await openSite('1440px', 1440, 900), names = await named(page);
  if (Object.values(GROUPS).flat().some(id => !(id in names))) problem('a group names a page that does not exist');
  for (const id of Object.keys(names)) {
    await load(id === 'home' ? '' : `?tab=${id}`);
    checkPlace(await page.evaluate(whereAmI), id, names, text => problem(`the address ?tab=${text}`));
  }
  await page.context().close();
}

// A computer: the menu is a column on the left. An entry that stands for a group opens its first page, and a page tab its page
async function menuAndTabs() {
  const { page, opened, problem } = await openSite('1440px', 1440, 900), names = await named(page), menu = await menuOf(page);
  if (menu.join() !== MENU.join()) problem(`the menu shows ${menu.length} entries: ${menu.join(', ')}`);
  for (const [group, pages] of Object.entries(GROUPS)) {
    if (!menu.includes(group)) continue; // said above
    await page.locator('#main-nav .nav-item', { hasText: new RegExp(`^\\s*${group}\\s*$`) }).click();
    await opened(pages[0]);
    checkPlace(await page.evaluate(whereAmI), pages[0], names, text => problem(`the menu's "${group}" opens ${text}`));
    for (const next of [...pages.slice(1), pages[0]]) {
      await page.locator(`#tab-${await page.evaluate(() => currentActiveTab)} > .page-tabs a`, { hasText: names[next] }).click().catch(() => problem(`no page tab for "${names[next]}" to pick`));
      await opened(next);
      const at = await page.evaluate(whereAmI);
      checkPlace(at, next, names, text => problem(`the page tab opens ${text}`));
      if (new URLSearchParams(at.address).get('tab') !== next) problem(`the page tab "${names[next]}" leaves the address at "${at.address}"`);
      if (at.focus !== 'title') problem(`after the page tab "${names[next]}", the focus is on "${at.focus}" instead of the page's title`);
    }
  }
  if (menu.includes('Drafts')) {
    await page.goBack();
    await opened(GROUPS.Drafts[1]);
    checkPlace(await page.evaluate(whereAmI), GROUPS.Drafts[1], names, text => problem(`Back after a page tab opens ${text}`));
  }

  // The search finds every page by its own name, and the pages of a group by the group's name
  (await page.evaluate(groups => {
    const off = [], found = text => ((searchFor(text).find(g => g.name === 'Pages') || {}).items || []);
    document.querySelectorAll('[id^="tab-"]').forEach(box => {
      const id = box.id.slice(4), name = id === 'home' ? 'Home' : box.querySelector('h1.page-title').textContent.trim(), first = found(name)[0];
      if (!first || first.title !== name || first.ref !== `page:${id}:`) off.push(`"${name}" finds "${first ? first.title : 'nothing'}" first`);
    });
    Object.entries(groups).forEach(([group, pages]) => {
      const refs = found(group).map(r => r.ref), missing = pages.filter(id => !refs.includes(`page:${id}:`));
      if (missing.length) off.push(`"${group}" doesn't find ${missing.join(', ')}`);
    });
    return off;
  }, GROUPS)).forEach(text => problem(`the search: ${text}`));
  await page.context().close();
}

// A phone: the menu is a sheet, and the page tabs have 360px
async function onAPhone() {
  const { page, opened, problem } = await openSite('360px', 360, 740), names = await named(page);
  for (const pages of Object.values(GROUPS)) {
    const tops = [];
    for (const id of pages) {
      await page.evaluate(t => switchTab(t), id);
      const at = await page.evaluate(whereAmI);
      checkPlace(at, id, names, problem);
      tops.push(Math.round(at.titleTop));
    }
    if (new Set(tops).size > 1) problem(`the titles of ${pages.join(', ')} are at ${tops.join(', ')}px, so they jump from one page tab to the next`);
  }
  await page.evaluate(() => { switchTab('awards'); window.scrollTo(0, 0); });
  await page.locator('#nav-toggle-phone').click();
  const entries = await menuOf(page), focus = await page.evaluate(() => document.activeElement.textContent.trim());
  if (entries.join() !== MENU.join()) problem(`the menu shows ${entries.length} entries: ${entries.join(', ')}`);
  if (focus !== 'Awards') problem(`the menu opens with the focus on "${focus}" while High Scores & Bench is open`);
  if (entries.includes('Players')) {
    await page.locator('#main-nav .nav-item', { hasText: /^\s*Players\s*$/ }).click();
    await opened('journey');
    if (await page.evaluate(() => document.getElementById('main-nav').classList.contains('open'))) problem('the menu stays open after a pick');
  }
  // The bar at the bottom marks its own two pages only
  for (const [id, want] of [['journey', ''], ['home', 'Home'], ['matchups', 'Matchups'], ['luck', '']]) {
    const bar = (await page.evaluate(t => { switchTab(t); return [...document.querySelectorAll('#phone-bar [aria-current]')].map(a => a.textContent.trim()); }, id)).join();
    if (bar !== want) problem(`the bar at the bottom marks "${bar}" on the page "${id}"`);
  }
  await page.context().close();
}

try {
  await Promise.all([addresses(), menuAndTabs(), onAPhone()]);
  if (!failures.length) console.log('pages check passed');
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
