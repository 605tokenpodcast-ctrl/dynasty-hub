// The buttons that jump to the sections of a long page: they stay on screen while the page scrolls, mark the section you
// are in, and lead back to the top.
// Run with: node tests/sections.mjs (also part of npm run test:page; needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const failures = [];

// The pages that have the buttons, and what is on them. Trophy Room shows its four sections two by two on a wide screen, without buttons
const SECTIONS = {
  home: ['Your teams', 'Leagues', 'Awards', 'Trades', 'Best coach', 'More'],
  analytics: ['Elo ratings', 'Schedule swap', 'Consistency', 'Contender or rebuilder', 'Lineup IQ', 'Best ball', 'Waiver wire'],
  h2h: ['Game by game', 'Playoffs', 'Leagues', 'Trades', 'Every game', 'Careers'],
  drafts: ['Drafts', 'Best drafters', 'Steals and busts', 'Rookie hit rates'],
  dashboard: ['Most titles', 'Champions by league', 'Title Belts', 'The Sacko'],
  awardcenter: ['Season', 'Best coach', 'Past winners', 'Career'],
  records: ['Record watch', 'Single games', 'Seasons', 'Streaks', 'Titles', 'Rivalries', 'Bench regrets'],
  review: ['Playoffs', 'Standings', 'Awards', 'Weeks', 'Trades', 'Gazette']
};
const OFFSEASON = ['Champions', 'Rookie drafts', 'Risers and fallers', 'Trades', 'Best coaches', 'Your teams', 'Leagues', 'More'];

const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, path === '/' ? 'index.html' : path);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0);

const browser = await chromium.launch();
// The site in a window of this size, loaded and ready. what: how the failures name it
async function openSite(what, width, height, query = '') {
  const phone = width < 640;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror', e => failures.push(`${what}: page error: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs or workers
  await page.goto(`http://localhost:${server.address().port}/${query}`);
  await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  // Everything a page draws a moment later is there too. One Gazette, so that Season Review has all of its sections
  const show = async id => {
    await page.evaluate(t => {
      fetchGazette = async () => [{ week: 15, text: 'A headline\nAnd a story.' }];
      switchTab(t);
      window.scrollTo(0, 0);
    }, id);
    await page.waitForFunction(() => !document.querySelector('.page-loading') && !/Grading|Adding up/.test(document.getElementById(`tab-${currentActiveTab}`).innerText), null, { timeout: 20000 });
    await settle(page);
  };
  return { page, show, problem: text => failures.push(`${what}: ${text}`) };
}
// Until everything that waits for the next frame is done
const settle = page => page.evaluate(() => new Promise(done => { let n = 6; const next = () => n-- ? requestAnimationFrame(next) : done(); next(); }));

// A press on a section's button, or on Top. Playwright's own click scrolls the page to a button that stays in view (it's
// sticky), and on a slow computer the row of buttons moves away under the pointer then
async function press(page, id, name) {
  // Further down than the first screen: someone scrolls to the buttons first
  await page.evaluate(t => { const { top, bottom } = document.querySelector(`#tab-${t} .section-bar`).getBoundingClientRect(); if (bottom > window.innerHeight * 0.8) window.scrollBy(0, top - window.innerHeight / 2); }, id);
  await settle(page);
  const at = await page.evaluate(([t, text]) => {
    const btn = [...document.querySelectorAll(`#tab-${t} .section-bar button`)].find(b => b.checkVisibility() && b.textContent.trim() === text), row = btn && btn.parentElement;
    if (!btn) return null;
    if (btn.dataset.section) row.scrollLeft = btn.offsetLeft - (row.clientWidth - btn.offsetWidth) / 2; // as a thumb does it
    const r = btn.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2, hit = document.elementFromPoint(x, y);
    return btn.contains(hit) ? { x, y } : null;
  }, [id, name]);
  if (at) await page.mouse.click(at.x, at.y);
  return !!at;
}

// Runs in the browser: where the buttons are, and which one is marked. null: this page shows none
function theBar() {
  const box = document.getElementById(`tab-${currentActiveTab}`), bars = [...box.querySelectorAll('.section-bar')].filter(b => b.getClientRects().length);
  if (!bars.length) return null;
  const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
  const bar = bars[0], all = [...bar.querySelectorAll('button')].filter(b => b.getClientRects().length), up = all.find(b => b.textContent.trim() === 'Top'), pills = all.filter(b => b !== up);
  const at = rect(bar), row = pills.length ? rect(pills[0].parentElement) : at, header = document.querySelector('header'), text = el => el.textContent.replace(/\s+/g, ' ').trim();
  const hit = document.elementFromPoint((row.left + row.right) / 2, (at.top + at.bottom) / 2);
  return {
    bars: bars.length, label: bar.getAttribute('aria-label'), ...at, screen: document.documentElement.clientWidth, wide: document.documentElement.scrollWidth,
    header: header.getClientRects().length ? Math.max(0, rect(header).bottom) : 0, scrolled: window.scrollY,
    atEnd: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2,
    covered: at.bottom > 0 && at.top < window.innerHeight && !(hit && bar.contains(hit)),
    up: up && { ...rect(up), name: up.getAttribute('aria-label') || text(up) },
    pills: pills.map(b => {
      const el = document.getElementById(b.dataset.section), r = rect(b);
      return { name: text(b), marked: b.hasAttribute('aria-current'), height: r.height, seen: r.left >= row.left - 1 && r.right <= row.right + 1, section: el && el.getClientRects().length ? rect(el) : null, own: !!el && box.contains(el) };
    })
  };
}
const barOf = page => page.evaluate(theBar);
const marked = at => at.pills.filter(p => p.marked).map(p => p.name).join(' and ');
const names = at => at ? at.pills.map(p => p.name).join() : '';

// One page from the top to the end and back
async function checkPage(page, show, id, want, problem) {
  await show(id);
  const top = await barOf(page);
  if (!top) return problem(`${id}: has no buttons for its sections`);
  const say = text => problem(`${id}: ${text}`);
  if (top.bars > 1) say(`has ${top.bars} rows of buttons for its sections`);
  if (!top.label) say('the buttons for its sections have no name for screen readers');
  if (names(top) !== want.join()) return say(`its buttons are "${names(top)}"`);
  const lost = top.pills.filter(p => !p.section || !p.own);
  if (lost.length) return say(`${lost.map(p => `"${p.name}"`).join(', ')} leads nowhere`);
  top.pills.forEach((p, i) => {
    if (p.height < 36) say(`the button "${p.name}" is ${p.height}px high`);
    if (i && p.section.top < top.pills[i - 1].section.top - 1) say(`"${p.name}" comes after "${top.pills[i - 1].name}" in the buttons, but before it on the page`);
  });
  if (top.up) say('has a Top button at the top of the page');
  if (marked(top)) say(`marks "${marked(top)}" at the top of the page`);

  // Each button leads to its section, which starts right below the buttons, and is marked and on screen itself
  for (const { name } of top.pills) {
    if (!await press(page, id, name)) say(`"${name}" can't be picked`);
    await settle(page);
    const at = await barOf(page), pill = at.pills.find(p => p.name === name), gap = pill.section.top - at.bottom;
    if (at.covered) say(`after "${name}", something covers the buttons`);
    if (at.scrolled && Math.abs(at.top - at.header) > 1.5 && at.top < at.header) say(`after "${name}", the buttons are at ${Math.round(at.top)}px and the header ends at ${Math.round(at.header)}px`);
    if (gap < 0 || (gap > 40 && !at.atEnd)) say(`"${name}" leads to ${Math.round(gap)}px below the buttons`);
    if (marked(at) !== name) say(`after "${name}", "${marked(at)}" is marked`);
    if (!pill.seen) say(`after "${name}", that button is partly outside of its row`);
    if (at.wide > at.screen) say(`is ${at.wide}px wide on a ${at.screen}px screen`);
  }

  // Scrolling by hand marks the section that has reached the buttons: the first one where two are side by side
  for (const name of [...want].reverse()) {
    const now = await barOf(page), i = want.indexOf(name), spot = now.pills[i].section.top, first = now.pills.findIndex(p => Math.abs(p.section.top - spot) < 2);
    await page.evaluate(by => window.scrollBy(0, by), spot - now.bottom - 6);
    await settle(page);
    const at = await barOf(page);
    if (at.atEnd) continue; // the last sections can be too short to get there
    if (Math.abs(at.top - at.header) > 1.5) say(`while scrolling, the buttons are at ${Math.round(at.top)}px and the header ends at ${Math.round(at.header)}px`);
    if (marked(at) !== want[first]) say(`with "${name}" right below the buttons, "${marked(at)}" is marked`);
    if (at.height > 60) say(`the buttons take ${Math.round(at.height)}px of the screen`);
    if (!at.up) say('has no Top button while scrolling');
    else if (at.up.height < 36 || at.up.left < 0 || at.up.right > at.screen) say(`its Top button is ${at.up.height}px high, from ${Math.round(at.up.left)} to ${Math.round(at.up.right)}px`);
  }
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settle(page);
  const end = await barOf(page), last = end.pills[want.length - 1], side = end.pills.filter(p => Math.abs(p.section.top - last.section.top) < 2).map(p => p.name);
  if (!side.includes(marked(end))) say(`at the end of the page, "${marked(end)}" is marked instead of "${last.name}"`);

  // Something further up that gets the focus isn't left behind the buttons
  const hidden = await page.evaluate(t => {
    const bar = document.querySelector(`#tab-${t} .section-bar`), all = [...document.querySelectorAll(`#tab-${t} :is(button, a, select)`)].filter(el => el.checkVisibility() && bar.compareDocumentPosition(el) & 4 && !bar.contains(el));
    const el = all[Math.floor(all.length / 2)];
    el.focus();
    const by = el.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
    return by < 0 ? `"${el.textContent.trim().slice(0, 30)}" is ${Math.round(-by)}px behind the buttons when it gets the focus` : '';
  }, id);
  if (hidden) say(hidden);

  // Back to the top, where a keyboard and a screen reader carry on from the title
  if (!await press(page, id, 'Top')) say('Top can\'t be picked');
  await settle(page);
  const back = await barOf(page);
  if (back.scrolled) say(`Top leads to ${back.scrolled}px below the top`);
  if (back.up) say('keeps its Top button at the top of the page');
  if (!await page.evaluate(() => document.activeElement === document.querySelector(`#tab-${currentActiveTab} h1`))) say('Top doesn\'t give the focus to the title');
}

async function everyPage(what, width, height) {
  const { page, show, problem } = await openSite(what, width, height);
  for (const [id, want] of Object.entries(SECTIONS)) {
    if (id === 'dashboard' && width >= 1024) {
      await show(id);
      if (await barOf(page)) problem('dashboard: has buttons for sections that are all in view');
    } else await checkPage(page, show, id, want, problem);
  }
  await page.context().close();
}

// What a page doesn't have gets no button, and two or fewer are not worth a row
async function changingPages() {
  const { page, show, problem } = await openSite('390px', 390, 844);
  await show('h2h');
  const pairs = await page.evaluate(() => {
    const all = [...document.getElementById('h2h-mgr-1').options].map(o => o.value), met = {};
    for (const a of all) for (const b of all) {
      if (a >= b) continue;
      const games = pairGames(a, b), finals = games.some(g => g.playoff), leagues = new Set(games.map(g => g.league)).size;
      if (games.length > 2 && !finals && leagues > 1) met.noPlayoffs = met.noPlayoffs || [a, b];
      if (!games.length) met.never = met.never || [a, b];
    }
    return met;
  });
  for (const [what, want] of [['noPlayoffs', 'Game by game,Leagues,Trades,Every game,Careers'], ['never', '']]) {
    if (!pairs[what]) { problem(`h2h: no two managers to check "${what}" with`); continue; }
    await page.evaluate(([a, b]) => { pickOption('h2h-mgr-1', a); pickRival(b); }, pairs[what]);
    await settle(page);
    const got = names(await barOf(page));
    if (got !== want) problem(`h2h: ${pairs[what].join(' and ')} (${what}) get the buttons "${got}" instead of "${want}"`);
  }
  // A season without the Gazette, then the paper arrives
  await page.evaluate(() => { fetchGazette = async () => []; switchTab('review'); });
  await settle(page);
  const before = names(await barOf(page));
  if (before !== SECTIONS.review.slice(0, -1).join()) problem(`review: without a Gazette its buttons are "${before}"`);
  await show('review');
  const after = names(await barOf(page));
  if (after !== SECTIONS.review.join()) problem(`review: once the Gazette is there its buttons are "${after}"`);

  // Broadcast Mode shows the page itself: the buttons scroll away with it
  await show('records');
  await page.evaluate(() => { toggleBroadcastMode(); window.scrollTo(0, 1500); });
  await settle(page);
  const cast = await barOf(page);
  if (cast && cast.bottom > 0) problem('records: the buttons stay on screen in Broadcast Mode');
  await page.context().close();
}

// A link on another page, or the search, leads to a section of a page that wasn't open yet
async function linksToSections() {
  const { page, problem } = await openSite('390px', 390, 844, '?tab=luck');
  for (const [tab, id, name] of [['home', 'home-latest', 'Trades'], ['records', 'records-streaks', 'Streaks'], ['analytics', 'lineup-iq', 'Lineup IQ']]) {
    await page.evaluate(([t, el]) => goToPage(t, el), [tab, id]);
    await settle(page);
    const at = await barOf(page), pill = at && at.pills.find(p => p.name === name && p.section), gap = pill && pill.section.top - at.bottom;
    if (!pill) problem(`a link to "${name}" on the page "${tab}" shows no button for it`);
    else if (gap < 0 || gap > 40) problem(`a link to "${name}" on the page "${tab}" leads to ${Math.round(gap)}px below the buttons`);
    else if (marked(at) !== name) problem(`after a link to "${name}" on the page "${tab}", "${marked(at)}" is marked`);
  }
  await page.context().close();
}

// Home between two seasons has other sections
async function offseason() {
  for (const [what, width, height] of [['390px in the offseason', 390, 844], ['1280px in the offseason', 1280, 800]]) {
    const { page, show, problem } = await openSite(what, width, height, '?offseason=1');
    await page.waitForFunction(() => /[▲▼]/.test(document.getElementById('offseason-movers').textContent), null, { timeout: 20000 });
    await checkPage(page, show, 'home', OFFSEASON, problem);
    // The search for it leads to the page from the top
    await page.evaluate(() => { window.scrollTo(0, 2000); searchFor('offseason home').flatMap(g => g.items)[0].go(); });
    await settle(page);
    if (await page.evaluate(() => window.scrollY)) problem('the search for "offseason home" doesn\'t lead to the top of the page');
    await page.context().close();
  }
}

try {
  await Promise.all([everyPage('390px', 390, 844), everyPage('1280px', 1280, 800), changingPages(), linksToSections(), offseason()]);
  if (!failures.length) console.log('sections check passed');
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
