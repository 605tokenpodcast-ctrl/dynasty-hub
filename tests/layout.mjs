// Every page at the width of three phones, a tablet, a laptop and a big screen, and again with large text: nothing is wider
// than the screen, no table has to be scrolled sideways, no record or name breaks over two lines, no list cuts off the
// choice it shows, no text lies on other text or ends in "…", none is too small or too faint to read, a thumb hits the names on a phone, and every icon, link and
// button leads somewhere. Then the same with everything on the page opened: folded sections, table rows, long lists, and
// the names that open the details panel. Also tries the panel and the tables in ui.js by themselves, and the lists in the
// chat window.
// Run with: npm run test:layout, or for a few pages only: node tests/layout.mjs trades h2h
// (also part of npm run test:page; needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { faintText } from './contrast.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const WIDTHS = [320, 360, 390, 820, 1280, 1440], LARGE = [320, 360, 390, 820, 1024, 1280]; // LARGE: once more with large text
// Your own name is marked. who: also where that is tightest, with the longest name picked, and once with the shortest
const VIEWS = [
  ...WIDTHS.map(width => ({ width, who: width === 320 ? 'longest' : '' })), { width: 360, who: 'longest' }, { width: 360, who: 'shortest' },
  ...LARGE.map(width => ({ width, large: true, who: width < 390 ? 'longest' : '' }))
];
// What opens in the details panel, one of each kind: the ones with the longest names
const PANELS = {
  'a manager': () => openManager('Smokers Haven'),
  'a league': () => openLeague('Hail Mary Jane Congregation'),
  'a team': () => openTeam('Dante\'s league', 2026, 'Wade55720'),
  'a game': () => { const l = buildHubData().lineups.filter(x => x.weekNum === 14 && x.season === 2026).at(-1); openGame(l.league, l.season, l.weekNum, l.owner); },
  'a trade': () => openTrade(5),
  'an award': () => { switchTab('awardcenter'); document.querySelector('#tab-awardcenter [data-open]').click(); },
  'a record': () => { switchTab('records'); document.querySelector('#tab-records [data-open]').click(); },
  'two trade partners': () => { switchTab('synergy'); openTradeModal(0); }
};
const only = process.argv.slice(2), failures = [];
// Two size variants that both look for large text can ask for <html> inside <html>: a rule that never applies
if (/html\.text-large[^,{}]*\s:?[\w-]*\(?html\.text-large\)?[\s.]/.test(readFileSync(join(ROOT, 'styles.css'), 'utf8'))) failures.push('styles.css has a rule for <html> inside <html>, which never applies (see the variants in tailwind.config.js)');

const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, path === '/' ? 'index.html' : path);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0);

// Runs in the browser: what doesn't fit in its box on a page or in the details panel
function cramped(box) {
  const bad = [], range = document.createRange(), walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const lines = () => new Set([...range.getClientRects()].filter(r => r.width > 1).map(r => Math.round(r.top / 4))).size;
  const paragraph = el => getComputedStyle(el).display === 'inline' ? paragraph(el.parentElement) : el;
  // A table at its narrowest has 3px to spare, because text isn't equally wide in every browser
  box.querySelectorAll('[data-table]').forEach(t => {
    const table = t.querySelector('table');
    if (!t.checkVisibility() || !table) return;
    table.style.width = 'min-content';
    const least = Math.ceil(table.getBoundingClientRect().width);
    table.style.width = '';
    if (least + 3 > t.clientWidth) bad.push(`has a table that needs ${least}px in a ${t.clientWidth}px box: ${t.dataset.table}`);
  });
  // The sign after your own name: next to it, and not on top of anything in the same row or paragraph
  box.querySelectorAll('.you').forEach(you => {
    if (!you.checkVisibility()) return;
    const sign = you.querySelector('svg').getBoundingClientRect(), all = document.createTreeWalker(you.closest('tr, p, li, h1, h2, h3, dd') || you.parentElement.parentElement, NodeFilter.SHOW_TEXT);
    const on = (r, by) => r.width > 1 && r.right > sign.left + by && r.left < sign.right - by && r.bottom > sign.top + 2 && r.top < sign.bottom - 2;
    while (all.nextNode()) {
      const el = all.currentNode.parentElement;
      if (!all.currentNode.data.trim() || !el.checkVisibility() || el.closest('.sr-only')) continue;
      range.selectNodeContents(all.currentNode);
      if ([...range.getClientRects()].some(r => on(r, 1))) bad.push(`has the sign after "${you.parentElement.innerText.trim()}" on top of "${all.currentNode.data.trim().slice(0, 30)}"`);
    }
    range.selectNodeContents(you.previousSibling);
    const name = [...range.getClientRects()].pop();
    if (name && (sign.top > name.bottom - 4 || sign.bottom < name.top + 4)) bad.push(`has the sign after "${you.parentElement.innerText.trim()}" on another line`);
  });
  while (walker.nextNode()) {
    const node = walker.currentNode, el = node.parentElement, isName = el.matches('.name-link');
    // A name of one word, or a record
    for (const m of node.data.matchAll(isName ? /^\s*(\S+)\s*$/g : /(?<![\w.,-])\d{1,3}-\d{1,3}(-\d{1,2})?(?![\w-]|\.\d)/g)) {
      if (!el.checkVisibility()) break;
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      if (lines() > 1) bad.push(`breaks "${m[0].trim()}" over two lines`);
      if (isName || getComputedStyle(el).whiteSpace.includes('nowrap')) continue;
      // A line doesn't end at the same spot in every browser, so a record with text before it can break there
      range.setStart(paragraph(el), 0);
      range.setEnd(node, m.index);
      const before = range.toString().trim();
      if (before) bad.push(`has "${m[0]}" after "${before.slice(-30)}" without detailHtml or recordHtml, so it can break over two lines`);
    }
  }
  // A comma or a period that begins a line, because the name before it filled the one above
  const commas = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (commas.nextNode()) {
    const node = commas.currentNode, before = node.previousSibling;
    if (!/^[,.;:)]/.test(node.data) || !before || before.nodeType !== 1 || !before.checkVisibility()) continue;
    range.setStart(node, 0); range.setEnd(node, 1);
    const sign = range.getBoundingClientRect(), name = [...before.getClientRects()].at(-1);
    if (sign.width && name && sign.top > name.bottom - 2) bad.push(`begins a line with "${node.data.slice(0, 20)}" after "${before.textContent.trim().slice(0, 30)}"`);
  }
  return bad;
}

// Runs in the browser: lists that don't have room for the choice they show, so that it ends in "…"
function cutLists(box) {
  const pen = document.createElement('canvas').getContext('2d');
  return [...box.querySelectorAll('select')].filter(s => s.checkVisibility() && s.selectedOptions[0]).flatMap(s => {
    const style = getComputedStyle(s), text = s.selectedOptions[0].text;
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const room = Math.floor(s.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)), needs = Math.ceil(pen.measureText(text).width);
    return needs > room ? [`cuts off "${text}" in the list "${s.id}": ${needs}px of text in ${room}px`] : [];
  });
}

// Runs in the browser: signs that lie on a search box, but below it
const hiddenSigns = box => [...box.querySelectorAll('svg.absolute')].filter(sign => {
  if (!sign.checkVisibility()) return false;
  sign.scrollIntoView({ block: 'center' });
  sign.style.pointerEvents = 'auto'; // a press goes through it, and so would this look
  const r = sign.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  sign.style.pointerEvents = '';
  return !sign.contains(top);
}).map(sign => `hides the sign ${sign.querySelector('use').getAttribute('href')} below something else`);

// Runs in the browser: the bar at the top shows the whole name of the site, and its buttons on one line
function crampedBar() {
  const bad = [], bar = document.querySelector('header'), name = [...bar.querySelectorAll('a[data-go="home"] span')].filter(el => el.checkVisibility())[0];
  if (name && name.scrollWidth > name.clientWidth) bad.push(`cuts off the name of the site: ${name.scrollWidth}px in ${name.clientWidth}px`);
  bar.querySelectorAll('button span').forEach(el => {
    if (el.checkVisibility() && el.offsetWidth > 1 && el.offsetHeight > 1.6 * parseFloat(getComputedStyle(el).lineHeight)) bad.push(`breaks the button "${el.innerText.trim()}" over two lines`);
  });
  return bad;
}

// Runs in the browser: text that lies on other text or on a sign, that ends in "…", or that goes on past the edge of a box
// that hides the rest
function covered(box) {
  const bad = [], items = [], range = document.createRange(), walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), shown = el => el.checkVisibility();
  const say = text => text.trim().replace(/\s+/g, ' ').slice(0, 30);
  // The buttons that stay in view (.section-bar) lie on what scrolls below them. What an edge hides isn't in the way of anything
  // The sign after your own name has 3px to spare, because text isn't equally wide in every browser
  const add = (el, text, r, high) => {
    const area = { el, text, left: r.left + 1, right: r.right + (el.matches('.you > *') ? 3 : -1), top: r.top + r.height * high, bottom: r.bottom - r.height * high };
    for (let p = el; p && p !== box; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') { const edge = p.getBoundingClientRect(); area.left = Math.max(area.left, edge.left); area.right = Math.min(area.right, edge.right); }
    if (area.right > area.left) items.push(area);
  };
  while (walker.nextNode()) {
    const node = walker.currentNode, el = node.parentElement;
    if (!node.data.trim() || el.closest('svg, option, .sr-only, .section-bar') || !shown(el)) continue;
    range.selectNodeContents(node);
    [...range.getClientRects()].forEach(r => add(el, `"${say(node.data)}"`, r, 0.2));
  }
  box.querySelectorAll('svg.icon').forEach(sign => { if (shown(sign) && !sign.closest('.section-bar')) add(sign, `the sign ${sign.querySelector('use').getAttribute('href')}`, sign.getBoundingClientRect(), 0.15); });
  items.sort((a, b) => a.top - b.top);
  items.forEach((a, i) => {
    for (let k = i + 1; k < items.length && items[k].top < a.bottom; k++) {
      const b = items[k], wide = Math.min(a.right, b.right) - Math.max(a.left, b.left), high = Math.min(a.bottom, b.bottom) - b.top;
      if (a.el !== b.el && wide > 1 && high > 1.5) bad.push(`has ${a.text} on top of ${b.text}`);
    }
  });
  box.querySelectorAll('*').forEach(el => {
    if (el.scrollWidth <= el.clientWidth + 1 || el.clientHeight < 2 || !el.clientWidth || el.closest('svg, .sr-only') || el.matches('select, input') || !shown(el)) return;
    const { overflowX, textOverflow } = getComputedStyle(el);
    if (textOverflow === 'ellipsis') bad.push(`cuts off "${say(el.textContent)}": ${el.scrollWidth}px in ${el.clientWidth}px${el.closest('[data-table]') ? ` in the table ${el.closest('[data-table]').dataset.table}` : ''}`);
    else if (['hidden', 'clip'].includes(overflowX) || el.matches('.btn, .seg > button')) bad.push(`hides ${el.scrollWidth - el.clientWidth}px of what is in <${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 50)}"> "${say(el.innerText)}"`);
  });
  return bad;
}

// Runs in the browser, on a phone: names that a thumb misses. A press 14px above or below the middle of a name lands on that
// name, or on another one that is as near. One beside it belongs to the table row, and other buttons keep their own presses.
// scroller: what scrolls the names in view
function missed(box, scroller) {
  const bad = [], names = '.name-link, button.link', left = new Set([...box.querySelectorAll('button, a, select, input')].filter(el => el.checkVisibility()));
  const page = scroller === document.scrollingElement, high = scroller.clientHeight, was = scroller.scrollTop;
  const middle = r => (r.top + r.bottom) / 2, away = (el, y) => Math.max(0, Math.abs(y - middle(el.getBoundingClientRect())) - el.offsetHeight / 2);
  for (let y = 0; left.size && y < scroller.scrollHeight; y += high / 2) {
    scroller.scrollTop = y;
    const from = page ? 0 : scroller.getBoundingClientRect().top, first = !scroller.scrollTop, last = scroller.scrollTop + high >= scroller.scrollHeight - 2;
    for (const el of left) {
      const r = el.getBoundingClientRect(), mid = middle(r), x = (r.left + r.right) / 2;
      // Only what is clear of the bar at the bottom of the screen
      if (scroller.contains(el) && (mid < from + (first ? 15 : high * 0.2) || mid > from + high * (last ? 1 : 0.8))) continue;
      left.delete(el);
      if (!el.matches(names)) { // the room a name takes doesn't come off another button
        for (const y of [r.top + 3, mid]) {
          const over = (document.elementFromPoint(x, y) || box).closest(names);
          if (over && !el.contains(over)) bad.push(`has a name whose touch area lies on another button: "${over.innerText.trim().slice(0, 30)}" on "${(el.innerText || el.getAttribute('aria-label') || el.id).trim().replace(/\s+/g, ' ').slice(0, 30)}"`);
        }
        continue;
      }
      const text = `"${el.innerText.trim().slice(0, 40)}"`, at = (x, y) => (document.elementFromPoint(x, y) || box).closest('button, a, summary, tr, p, div');
      for (const by of [0, -14, 14]) {
        const hit = at(x, mid + by);
        if (hit === el || (by && hit.matches('button, a') && away(hit, mid + by) <= away(el, mid + by) + 1.5)) continue; // 1.5: boxes are rounded to whole pixels
        bad.push(`has a name that a press ${by ? `${Math.abs(by)}px ${by < 0 ? 'above' : 'below'} its middle` : 'on it'} misses: ${text}, it lands on <${hit.tagName.toLowerCase()}> "${hit.innerText.trim().slice(0, 20)}"`);
      }
      const cell = el.closest('tr.opens > td'), sign = el.querySelector('.you > .icon'); // the sign after your own name is part of the name
      const right = Math.max(r.right, sign ? sign.getBoundingClientRect().right : 0);
      if (cell && cell.getBoundingClientRect().right > right + 6 && at(right + 4, mid) === el) bad.push(`has a name that takes a press beside it from its row: ${text}`);
    }
  }
  left.forEach(el => { if (el.matches(names)) bad.push(`has a name that never came on screen: "${el.innerText.trim().slice(0, 40)}"`); });
  scroller.scrollTop = was;
  return bad;
}

// Runs in the browser: what's wrong with the page that is open now
function inspect(tab) {
  const bad = [], box = document.getElementById(`tab-${tab}`), wide = document.documentElement.clientWidth;
  const name = el => `<${el.tagName.toLowerCase()}${el.id ? ` id="${el.id}"` : ''} class="${String(el.className.baseVal ?? el.className).slice(0, 80)}">`;

  if (document.documentElement.scrollWidth > wide) {
    // The outermost elements that stick out, leaving out what scrolls inside its own box
    const clipped = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; };
    const out = [...box.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > wide + 1 && !clipped(el));
    bad.push(`is ${document.documentElement.scrollWidth}px wide: ${out.slice(0, 3).map(name).join(', ') || 'something outside the page'}`);
  }
  bad.push(...cramped(box), ...cutLists(box), ...covered(box));

  bad.push(...faintText(box));

  // Icons, links and buttons
  box.querySelectorAll('use').forEach(u => { if (!document.querySelector(u.getAttribute('href'))) bad.push(`uses an icon that isn't in the sprite: ${u.getAttribute('href')}`); });
  box.querySelectorAll('[data-go]').forEach(a => {
    if (!document.getElementById(`tab-${a.dataset.go}`)) bad.push(`links to a page that doesn't exist: ${a.dataset.go}`);
    if (a.dataset.to && !document.getElementById(a.dataset.to)) bad.push(`links to a section that doesn't exist: ${a.dataset.to}`);
  });
  box.querySelectorAll('[onclick], [onchange], [oninput]').forEach(el => ['onclick', 'onchange', 'oninput'].forEach(on => {
    const fn = ((el.getAttribute(on) || '').match(/^\s*([\w$]+)\(/) || [])[1];
    if (fn && typeof window[fn] !== 'function') bad.push(`calls ${fn}(), which doesn't exist`);
  }));
  box.querySelectorAll('button, a[href], select, input').forEach(el => {
    const label = el.innerText || el.getAttribute('aria-label') || el.title || (el.labels && el.labels.length) || el.placeholder;
    if (el.checkVisibility() && !label) bad.push(`has a control without a name: ${name(el)}`);
  });
  return [...new Set(bad)];
}

// Runs in the browser: opens whatever can be opened on this page, and looks at what comes out
async function openEverything(tab) {
  const pages = { player: 'journey', season: 'review', rivalry: 'h2h' }; // names that open a page, not the details panel
  const bad = [], box = document.getElementById(`tab-${tab}`), panel = document.getElementById('panel');
  const wait = () => new Promise(r => setTimeout(r, 60)), broken = text => (text.match(/.{0,40}(?:\bundefined\b|\bNaN\b|\[object ).{0,20}/) || [])[0];
  const visible = sel => [...box.querySelectorAll(sel)].filter(el => el.checkVisibility());
  visible('details').forEach(d => { d.open = true; });
  await wait();
  visible('[data-more], [data-rows]').forEach(b => b.click());
  visible('[data-table]').forEach(t => [...t.querySelectorAll('tr.opens')].slice(0, 3).forEach(tr => tr.cells[0].click()));
  await wait();
  if (broken(box.innerText)) bad.push(`shows "${broken(box.innerText)}" once everything is open`);
  for (const kind of new Set(visible('[data-open]').map(b => b.dataset.open))) {
    for (const i of [0, 1]) {
      const b = visible(`[data-open="${kind}"]`)[i]; // looked up now: a page that fills in a moment later replaces its buttons
      if (!b) break;
      const what = `"${b.innerText.trim().slice(0, 40)}" (${kind})`;
      b.click(); await wait();
      if (pages[kind]) {
        if (currentActiveTab !== pages[kind]) bad.push(`${what} opens the page "${currentActiveTab}"`);
        switchTab(tab); await wait();
        break;
      }
      const text = panel.open ? document.getElementById('panel-body').innerText : '';
      if (text.trim().length < 20) bad.push(`${what} opens nothing`);
      else if (broken(text)) bad.push(`${what} opens details with "${broken(text)}"`);
      cramped(panel).forEach(problem => bad.push(`${what} opens details that ${problem.replace(/^has/, 'have').replace(/^breaks/, 'break')}`));
      if (innerWidth < 640) missed(panel, document.getElementById('panel-body')).forEach(problem => bad.push(`${what} opens details that ${problem.replace(/^has/, 'have')}`));
      closePanel();
    }
  }
  return bad;
}

// Runs in the browser: the details panel and a table, as someone would use them
async function tryPieces() {
  const bad = [], wait = () => new Promise(r => setTimeout(r, 50)), panel = document.getElementById('panel');
  const title = () => document.getElementById('panel-title').textContent, body = () => document.getElementById('panel-body').innerText;
  const hub = buildHubData(), game = hub.lineups[hub.lineups.length - 1], { league, season, weekNum, owner } = game;
  openManager(owner); await wait();
  if (!panel.open || title() !== owner) bad.push(`openManager opened "${title()}"`);
  openLeague(league); openTeam(league, season, owner); openGame(league, season, weekNum, owner); openTrade(hub.trades.length - 1); await wait();
  if (/undefined|NaN|\[object/.test(body())) bad.push('a trade in the panel shows undefined or NaN');
  panelBack(); await wait();
  if (!title().includes(owner) || !title().includes(' vs ') || !/Lineups/.test(body())) bad.push(`a game's details say "${title()}"`);
  panelBack(); panelBack(); await wait();
  if (title() !== league || !/standings/.test(body())) bad.push(`Back led to "${title()}" instead of the league`);
  if (/undefined|NaN|\[object/.test(body())) bad.push('a league in the panel shows undefined or NaN');
  panelBack(); panelBack(); await wait();
  if (panel.open) bad.push('Back on the first view does not close the panel');

  // The note at the bottom lies beside the menu where that's a column
  appNote('Something is new.', 'Refresh', () => {});
  const note = document.getElementById('app-note'), column = document.getElementById('main-nav').getBoundingClientRect();
  if (innerWidth >= 1280 && note.getBoundingClientRect().left < column.right) bad.push('the note at the bottom lies on the menu');
  note.remove();

  // A table: sorting, the rest of the rows, and a row that opens
  const box = document.createElement('div');
  document.querySelector('main').append(box);
  const rows = Array.from({ length: 12 }, (_, i) => ({ name: `row ${i}`, n: (i * 7) % 12 }));
  box.innerHTML = dataTable({ id: 'test', rows, first: 5, noun: 'rows', detail: r => `<p>more on ${r.name}</p>`, cols: [
    { label: 'Name', value: r => r.name, html: r => r.name }, { label: 'Number', num: true, from: 'lg', value: r => r.n, html: r => String(r.n) }] });
  const names = () => [...box.querySelectorAll('tr[data-row] td:first-child')].map(td => td.innerText);
  if (names().length !== 5) bad.push(`a table that should show 5 rows shows ${names().length}`);
  box.querySelector('[data-rows]').click();
  if (names().length !== 12) bad.push('Show all does not show every row of a table');
  box.querySelector('[data-sort="1"]').click();
  if (names()[0] !== 'row 5' || box.querySelector('[aria-sort]').getAttribute('aria-sort') !== 'descending') bad.push(`sorting a table put "${names()[0]}" first`);
  box.querySelector('tr[data-row] td').click();
  const opened = box.querySelector('tr.detail');
  if (!opened || !opened.innerText.includes('more on row 5')) bad.push('a table row does not open');
  if ((innerWidth < 1024) !== /Number/.test(opened ? opened.innerText : '')) bad.push('an opened row does not show exactly the columns that are hidden at this width');
  box.remove();
  return bad;
}

const browser = await chromium.launch();
try {
  let count = 0;
  await Promise.all(VIEWS.map(async ({ width, large, who }) => {
    const phone = width < 640, context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' });
    const page = await context.newPage(), problem = text => failures.push(`${width}px${large ? ' with large text' : ''}${who ? `, the ${who} name picked` : ''}: ${text}`);
    page.on('pageerror', e => problem(`page error: ${e.message}`));
    await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs or workers
    if (large) await page.addInitScript(() => localStorage.setItem('dh-text', 'large')); // as if it was picked in the menu before
    await page.goto(`http://localhost:${server.address().port}/`);
    await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });
    await page.evaluate(`window.cramped = ${cramped}; window.cutLists = ${cutLists}; window.missed = ${missed}; window.hiddenSigns = ${hiddenSigns}; window.crampedBar = ${crampedBar}; window.covered = ${covered}; window.faintText = ${faintText}`);
    if (!!large !== await page.evaluate(() => document.documentElement.classList.contains('text-large'))) problem('the text has the other size');
    await page.evaluate(() => document.fonts.ready); // text is measured in the site's own font
    if (who) {
      await page.evaluate(who => {
        const names = [...document.getElementById('home-who').options].map(o => o.value).filter(Boolean).sort((a, b) => a.length - b.length);
        const box = document.getElementById('home-who');
        box.value = who === 'shortest' ? names[0] : names.filter(n => !n.includes(' ')).pop(); // of one word: it can't break at a space
        box.dispatchEvent(new Event('change'));
      }, who);
    }
    const tabs = (await page.evaluate(() => [...document.querySelectorAll('[id^="tab-"]')].map(e => e.id.slice(4)))).filter(t => only.length ? only.includes(t) : t !== 'leagues');
    count = tabs.length;
    for (const tab of tabs) {
      await page.evaluate(t => switchTab(t), tab);
      // Player Journey shows nobody by itself: a player who is on your team now, or else the first one
      if (tab === 'journey') await page.evaluate(() => { const all = Object.values(buildJourneyIndex()); goToPlayer((all.find(e => e.rostered.some(r => r.owner === myName()) && e.events.length > 4) || all[0]).name); });
      await page.waitForTimeout(300); // sections that fill in a moment later
      const found = await page.evaluate(inspect, tab);
      found.push(...await page.evaluate(openEverything, tab));
      found.push(...await page.evaluate(t => hiddenSigns(document.getElementById(`tab-${t}`)), tab));
      if (phone) found.push(...await page.evaluate(t => missed(document.getElementById(`tab-${t}`), document.scrollingElement), tab));
      new Set(found.concat(await page.evaluate(inspect, tab))).forEach(text => problem(`${tab} ${text}`));
    }
    if (!only.length || only.includes('ui')) (await page.evaluate(tryPieces)).forEach(problem);
    for (const [what, open] of only.length && !only.includes('panel') ? [] : Object.entries(PANELS)) {
      await page.evaluate(open);
      const found = await page.evaluate(() => { const panel = document.getElementById('panel'); panel.querySelectorAll('details').forEach(d => { d.open = true; }); return [...cramped(panel), ...cutLists(panel), ...covered(panel)]; });
      new Set(found).forEach(text => problem(`the details of ${what} ${text}`));
      await page.evaluate(() => { closePanel(); document.querySelectorAll('dialog[open]').forEach(d => d.close()); });
    }
    if (!only.length || only.includes('bar')) (await page.evaluate(() => crampedBar())).forEach(text => problem(`the bar at the top ${text}`));
    if (!only.length || only.includes('chat')) { // the chat window isn't part of a page
      (await page.evaluate(() => { toggleChat(); const found = cutLists(document.getElementById('chat-panel')); toggleChat(); return found; })).forEach(text => problem(`the chat window ${text}`));
    }
    await context.close();
  }));
  if (!failures.length) console.log(`layout check passed (${count} pages at ${WIDTHS.join(', ')} px, and with large text at ${LARGE.join(', ')} px)`);
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
