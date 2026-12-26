// Every page at the width of two phones, a tablet, a laptop and a big screen: nothing is wider than the screen, no table
// has to be scrolled sideways, no record or name breaks over two lines, no list cuts off the choice it shows, no text is
// too small or too faint to read, and every icon, link and button leads somewhere. Then the same with everything on the
// page opened: folded sections, table rows, long lists, and the names that open the details panel. Also tries the panel
// and the tables in ui.js by themselves, and the lists in the chat window.
// Run with: npm run test:layout, or for a few pages only: node tests/layout.mjs trades h2h
// (also part of npm run test:page; needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const WIDTHS = [360, 390, 820, 1280, 1440];
// Also the narrow phone of the manager with the longest name, and of the one with the shortest: their name is marked
const VIEWS = [...WIDTHS.map(width => ({ width })), { width: 360, who: 'longest' }, { width: 360, who: 'shortest' }];
const only = process.argv.slice(2), failures = [];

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
  box.querySelectorAll('[data-table]').forEach(t => {
    if (t.checkVisibility() && t.scrollWidth > t.clientWidth + 1) bad.push(`has a table that is ${t.scrollWidth}px wide in a ${t.clientWidth}px box: ${t.dataset.table}`);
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
  bad.push(...cramped(box), ...cutLists(box));

  // Text: at least 11px, and enough contrast with what's behind it (4.5:1, or 3:1 for large text)
  const rgba = c => { const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]));
  const light = c => { const [r, g, b] = c.map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const backs = new Map(), page = rgba(getComputedStyle(document.body).backgroundColor);
  const back = el => { // the color behind an element, or null where it's a picture or a gradient
    if (!el || el === document.body) return page;
    if (!backs.has(el)) {
      const s = getComputedStyle(el), under = back(el.parentElement);
      backs.set(el, s.backgroundImage !== 'none' && el.tagName !== 'SELECT' ? null : under && over(rgba(s.backgroundColor), under));
    }
    return backs.get(el);
  };
  const seen = new Set(), walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.data.trim(), el = walker.currentNode.parentElement;
    if (!/[\p{L}\p{N}]/u.test(text) || el.closest('script, style, option, svg, .sr-only, :disabled') || !el.checkVisibility()) continue;
    const s = getComputedStyle(el), size = parseFloat(s.fontSize), key = `${s.color}|${size}|${s.fontWeight}|${el.className}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (size < 11) bad.push(`has ${size}px text: "${text.slice(0, 40)}" in ${name(el)}`);
    const behind = back(el);
    if (!behind) continue;
    const a = light(over(rgba(s.color), behind)), b = light(behind.slice(0, 3)), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < (size >= 24 || (size >= 18.6 && s.fontWeight >= 700) ? 3 : 4.5)) bad.push(`has faint text (${ratio.toFixed(1)}:1): "${text.slice(0, 40)}" in ${name(el)}`);
  }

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
  await Promise.all(VIEWS.map(async ({ width, who }) => {
    const phone = width < 640, context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' });
    const page = await context.newPage(), problem = text => failures.push(`${width}px${who ? `, the ${who} name picked` : ''}: ${text}`);
    page.on('pageerror', e => problem(`page error: ${e.message}`));
    await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs or workers
    await page.goto(`http://localhost:${server.address().port}/`);
    await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });
    await page.evaluate(`window.cramped = ${cramped}; window.cutLists = ${cutLists}`);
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
      await page.waitForTimeout(300); // sections that fill in a moment later
      const found = await page.evaluate(inspect, tab);
      found.push(...await page.evaluate(openEverything, tab));
      new Set(found.concat(await page.evaluate(inspect, tab))).forEach(text => problem(`${tab} ${text}`));
    }
    if (!only.length || only.includes('ui')) (await page.evaluate(tryPieces)).forEach(problem);
    if (!only.length || only.includes('chat')) { // the chat window isn't part of a page
      (await page.evaluate(() => { toggleChat(); const found = cutLists(document.getElementById('chat-panel')); toggleChat(); return found; })).forEach(text => problem(`the chat window ${text}`));
    }
    await context.close();
  }));
  if (!failures.length) console.log(`layout check passed (${count} pages at ${WIDTHS.join(', ')} px)`);
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
