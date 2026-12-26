// Opening a page: the menu, the title and a loading line answer right away, and the page itself is drawn after they're on
// the screen. A page that was drawn before is there at once. The tables the heavy pages need are built in the background.
// Run with: npm run test:opening (also part of npm run test:page; needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const failures = [];

const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, path === '/' ? 'index.html' : path);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0);

const browser = await chromium.launch();
// The site on a device that has nothing saved. what: how the failures name it. before: runs ahead of the site's own scripts
async function openSite(what, { query = '', before } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const problem = text => failures.push(`${what}: ${text}`);
  page.on('pageerror', e => problem(`page error: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs or workers
  if (before) await page.addInitScript(before);
  await page.goto(`http://localhost:${server.address().port}/${query}`);
  await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });
  // What someone sees of a page. rest: everything below its title and the loading line
  await page.evaluate(() => {
    window.look = tab => {
      const page = document.getElementById(`tab-${tab}`), title = page.querySelector('h1'), line = page.querySelector(':scope > .page-loading');
      const seen = el => !!el && el.checkVisibility(), below = line ? line.getBoundingClientRect().bottom : 0;
      return {
        open: seen(page), title: seen(title) && title.textContent.trim(), line: seen(line) && line.textContent.trim(),
        rest: [...page.children].filter(el => el !== line && !el.contains(title) && !el.matches('.page-tabs') && seen(el) && el.innerText.trim()).length,
        inOrder: !line || !title || title.getBoundingClientRect().bottom <= line.getBoundingClientRect().top, onScreen: !line || below <= innerHeight,
        menu: [...document.querySelectorAll('.nav-item[aria-current]')].map(a => a.dataset.go).join(), scroll: Math.round(scrollY), address: new URLSearchParams(location.search).get('tab') || 'home',
        focus: document.activeElement.id || document.activeElement.tagName
      };
    };
    // Every drawing of a page: what was on the screen until then, and how many frames after the last tap
    window.drawings = []; window.frames = 0; window.lines = 0;
    let until = null;
    const draw = drawPage;
    drawPage = () => { until = look(currentActiveTab); draw(); };
    Object.keys(TAB_RENDERERS).forEach(tab => {
      const render = TAB_RENDERERS[tab];
      TAB_RENDERERS[tab] = () => { drawings.push({ tab, frames, line: until.line }); render(); };
    });
    // A tap on whatever leads there, or a call of the site's own function for it
    let taps = 0;
    window.tap = go => {
      const no = ++taps;
      frames = 0;
      if (typeof go === 'string') document.querySelector(`a[data-go="${go}"]:not([data-to])`).click(); else go();
      const count = () => { if (no === taps) { frames++; requestAnimationFrame(count); } };
      requestAnimationFrame(count);
    };
    new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(n => { if (n.classList && n.classList.contains('page-loading')) lines++; })))
      .observe(document.getElementById('app-container'), { childList: true, subtree: true });
  });
  const drawn = () => page.waitForFunction(() => drawings.length && !document.querySelector('.page-loading'));
  // Until whatever waits for the next paint has had its turn, however slow the machine is
  const settled = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => setTimeout(() => requestAnimationFrame(() => setTimeout(done))))));
  // What ok says about the page: true, or what's still wrong after a few seconds
  const reaches = async ok => {
    await settled();
    await page.waitForFunction(f => (0, eval)(f)() === true, `(${ok})`, { timeout: 5000 }).catch(() => {});
    return page.evaluate(ok);
  };
  return { page, drawn, settled, reaches, problem };
}

const ALWAYS_DRAWN = ['matchups', 'playoffs', 'weeklyawards', 'review']; // each time they open: scores, odds and articles can be newer
const pagesOf = page => page.evaluate(() => PAGES.filter(tab => tab !== 'home'));

// The first time a page opens: its title and the loading line, one frame before it's drawn
async function answersFirst() {
  const { page, drawn, problem } = await openSite('first opening');
  for (const tab of await pagesOf(page)) {
    const now = await page.evaluate(t => { window.scrollTo(0, 600); drawings.length = 0; tap(t); return look(t); }, tab);
    await drawn();
    const [first, ...more] = await page.evaluate(() => drawings), after = await page.evaluate(t => look(t), tab);
    const name = `"${tab}"`, entry = await page.evaluate(t => menuEntry(t)?.dataset.go || '', tab);
    if (!now.open || !now.title || !now.line) problem(`a tap on ${name} shows title "${now.title}" and line "${now.line}"`);
    if (now.rest) problem(`${name} shows ${now.rest} empty parts below the loading line`);
    if (now.menu !== entry || now.address !== tab) problem(`a tap on ${name} marks "${now.menu}" in the menu, with ${now.address} in the address`);
    if (now.scroll || !now.inOrder || !now.onScreen) problem(`the loading line of ${name} isn't below its title at the top of the page (${JSON.stringify(now)})`);
    if (!first || first.tab !== tab || more.length) problem(`a tap on ${name} draws ${[first, ...more].map(d => d && d.tab).join() || 'nothing'}`);
    else if (first.frames < 1 || !first.line) problem(`${name} is drawn ${first.frames} frames after the tap, with the line "${first.line}"`);
    if (after.line || !after.rest || after.scroll || after.focus !== 'H1') problem(`${name} ends up with line "${after.line}", ${after.rest} parts, scrolled to ${after.scroll}, focus on ${after.focus}`);
  }
  await page.context().close();
}

// Every later time: all there in the same moment, without a loading line. The pages with news are drawn again after that
async function thereAtOnce() {
  const { page, settled, problem } = await openSite('second opening');
  for (const tab of await pagesOf(page)) {
    await page.evaluate(t => switchTab(t), tab);
    await page.evaluate(() => { switchTab('home'); drawings.length = 0; lines = 0; window.scrollTo(0, 600); });
    const now = await page.evaluate(t => { tap(t); return look(t); }, tab);
    await settled();
    const { again, line } = await page.evaluate(() => ({ again: drawings.map(d => d.tab).join(), line: lines }));
    if (!now.rest || now.scroll || line) problem(`"${tab}" shows ${now.rest} parts, scrolled to ${now.scroll}, with ${line} loading lines`);
    if (again !== (ALWAYS_DRAWN.includes(tab) ? tab : '')) problem(`"${tab}" is drawn again: ${again || 'no'}`);
    if (!again && now.focus !== 'H1') problem(`the focus of "${tab}" is on ${now.focus}`);
  }
  // The same goes for a part of such a page: it's there in the first frame
  const { focus, scroll } = await page.evaluate(() => new Promise(done => { tap(() => goToPage('awardcenter', 'career-awards')); requestAnimationFrame(() => done(look('awardcenter'))); }));
  if (focus !== 'career-awards' || !scroll) problem(`a link to a section shows ${focus} at ${scroll}px first`);
  await page.context().close();
}

// Someone who taps on before a page is drawn: it isn't drawn for nothing, and it's fine later on
async function quickTaps() {
  const { page, drawn, settled, problem } = await openSite('two quick taps');
  await page.evaluate(() => { tap('records'); tap('drafts'); });
  await drawn();
  const first = await page.evaluate(() => ({ drawn: drawings.map(d => d.tab).join(), at: look('drafts'), records: look('records').open }));
  if (first.drawn !== 'drafts' || !first.at.rest || first.records) problem(`draws ${first.drawn}, with ${first.at.rest} parts of the second page`);
  await page.evaluate(() => { drawings.length = 0; lines = 0; tap('records'); });
  await drawn();
  const later = await page.evaluate(() => ({ drawn: drawings.map(d => d.tab).join(), at: look('records'), line: document.querySelectorAll('.page-loading').length }));
  if (later.drawn !== 'records' || !later.at.rest || later.line) problem(`the page that was left comes up with ${later.at.rest} parts and ${later.line} loading lines`);
  await page.evaluate(() => { tap(() => goToManager('Kronik')); tap('picks'); });
  await drawn();
  const on = await page.evaluate(() => look('picks'));
  if (on.focus !== 'H1' || on.scroll) problem(`a manager who was picked first moves the page after it: the focus is on ${on.focus}, at ${on.scroll}px`);
  // A page that a script opens is drawn in the same moment, also while another one waits
  const direct = await page.evaluate(() => { drawings.length = 0; tap('trades'); switchTab('luck'); return look('luck'); });
  await settled();
  const all = await page.evaluate(() => drawings.map(d => d.tab).join());
  if (!direct.rest || direct.line || all !== 'luck') problem(`a page opened by a script shows ${direct.rest} parts right away, and draws ${all}`);
  await page.context().close();
}

// What leads to a part of a page, or changes something on it, still does when the page had yet to be drawn
async function leadsThere() {
  const { page, drawn, settled, reaches, problem } = await openSite('links to a part of a page');
  const go = async (what, call, ok) => {
    await page.evaluate(f => { drawings.length = 0; tap((0, eval)(f)); }, call);
    await drawn();
    const got = await reaches(ok);
    if (got !== true) problem(`${what}: ${got}`);
  };
  await go('a section', `() => goToPage('awardcenter', 'career-awards')`, () => {
    const el = document.getElementById('career-awards'), top = Math.round(el.getBoundingClientRect().top);
    return (document.activeElement === el && top > 0 && top < 120) || `it sits at ${top}px, with the focus on ${document.activeElement.id || document.activeElement.tagName}`;
  });
  await go('a manager\'s card', `() => goToManager('Kronik')`, () => {
    const card = document.querySelector('#owners-grid > [data-owner="Kronik"]'), top = card && Math.round(card.getBoundingClientRect().top);
    return (!!card && card.open && top > 0 && top < innerHeight) || `open: ${card && card.open}, at ${top}px`;
  });
  await go('the value trend', `() => goToValueTrend()`, () => (currentActiveTab === 'power' && document.getElementById('power-mode').value === 'trend' && !!document.querySelector('#power-rankings-container svg')) || 'it isn\'t on the chart');
  await go('a season', `() => openSeasonReview("Dante's league", 2024)`, () => {
    const at = [document.getElementById('review-league').value, document.getElementById('review-season').value, location.search].join(' ');
    return at === 'Dante\'s league 2024 ?tab=review&league=Dante%27s+league&season=2024' || at;
  });
  // Back to where someone was on the page before
  await page.evaluate(() => tap('records')); await drawn();
  const was = await page.evaluate(() => { window.scrollTo(0, 1500); return Math.round(scrollY); });
  await settled();
  await page.evaluate(() => { drawings.length = 0; tap('luck'); }); await drawn();
  await page.goBack();
  await page.waitForFunction(y => currentActiveTab === 'records' && Math.abs(scrollY - y) <= 60, was, { timeout: 5000 }).catch(() => {});
  const at = await page.evaluate(() => ({ tab: currentActiveTab, y: Math.round(scrollY) }));
  if (at.tab !== 'records' || Math.abs(at.y - was) > 60) problem(`Back leads to "${at.tab}" at ${at.y}px instead of "records" at ${was}px`);
  await page.context().close();
}

// A page that was drawn before still takes in what has changed since
async function staysCurrent() {
  const { page, drawn, settled, problem } = await openSite('what changes between two visits');
  // The charts on Analytics start on the manager this device belongs to
  const starts = () => page.evaluate(() => Object.values(dotCharts).map(c => c.dots[c.at].owner).join());
  await page.evaluate(() => tap('analytics')); await drawn();
  const before = await starts();
  await page.evaluate(() => { switchTab('home'); setMyName('Kronik'); drawings.length = 0; tap('analytics'); }); await drawn();
  const after = await starts();
  if (before.includes('Kronik') || !after || after.split(',').some(o => o !== 'Kronik')) problem(`with a name picked after the first visit, the charts on Analytics start on ${after}`);
  // A Gazette that couldn't be read is asked for again
  const gazettes = async works => {
    await page.evaluate(ok => {
      window.asked = 0;
      window.chatFetchJson = async url => { if (!url.includes('/gazette')) throw new Error('offline'); asked++; if (!ok) throw new Error('offline'); return [{ week: Number(document.getElementById('weeklyawards-week').value), text: 'A title\nA story' }]; };
      switchTab('home'); drawings.length = 0; tap('weeklyawards');
    }, works);
    await settled();
    if (works) await page.waitForSelector('[id^="sleeper-gazette-"] button', { timeout: 5000 }).catch(() => {});
    return page.evaluate(() => ({ asked, buttons: document.querySelectorAll('[id^="sleeper-gazette-"] button').length }));
  };
  const off = await gazettes(false), on = await gazettes(true), again = await gazettes(true);
  if (!off.asked || off.buttons) problem(`without a connection, Weekly Awards asks for ${off.asked} Gazettes and shows ${off.buttons} buttons`);
  if (on.asked !== off.asked || !on.buttons) problem(`with the connection back, Weekly Awards asks for ${on.asked} Gazettes and shows ${on.buttons} buttons`);
  if (again.asked || again.buttons !== on.buttons) problem(`on the visit after that, Weekly Awards asks for ${again.asked} Gazettes again and shows ${again.buttons} buttons`);
  // A league that was renewed has a new season without games. The award pages don't offer it, also not after Back
  const years = async tab => {
    await page.evaluate(t => { const seasons = buildHubData().seasons, [key, one] = Object.entries(seasons)[0]; seasons[`${key}|new`] = { ...one, season: 2099 }; renderedTabs.delete(t); switchTab(t); }, tab);
    const first = await page.evaluate(t => document.getElementById(`${t}-season`).options[0].value, tab);
    await page.evaluate(() => goToPage('luck')); await drawn();
    await page.goBack(); await page.waitForFunction(t => currentActiveTab === t, tab);
    const back = await page.evaluate(t => document.getElementById(`${t}-season`).options[0].value, tab);
    if (first === '2099' || back !== first) problem(`"${tab}" offers ${first} first, and after Back ${back}`);
  };
  await years('awardcenter');
  await years('weeklyawards');
  await page.context().close();
}

// While nobody does anything, the site gets everything ready that the heavy pages share, in small steps
const isReady = () => Object.keys(tradeStartsCache).length === Object.values(globalMasterData).filter(Array.isArray).length && !!draftGradeCache && !!hitRateCache && !!journeyIndex && !journeyIndex.todo.length;
async function inTheBackground(what, before) {
  const { page, problem } = await openSite(what, { before });
  if (before === withoutIdle && await page.evaluate(isReady)) problem('everything is built before the first page is up'); // its steps are so far apart that there's time to look
  await page.waitForFunction(isReady, null, { timeout: 30000 }).catch(() => problem('the tables for the heavy pages aren\'t ready after 30 seconds'));
  const steps = await page.evaluate(() => window.steps || []), total = steps.reduce((a, b) => a + b, 0);
  if (steps.length && Math.max(...steps) > total / 4) problem(`one of ${steps.length} steps takes ${Math.round(Math.max(...steps))} of ${Math.round(total)} ms`);
  await page.context().close();
}
// The time each step takes
const timed = () => {
  const real = window.requestIdleCallback.bind(window);
  window.steps = [];
  window.requestIdleCallback = run => real(deadline => { const start = performance.now(); run(deadline); window.steps.push(performance.now() - start); });
};
const withoutIdle = () => { delete window.requestIdleCallback; window.requestIdleCallback = undefined; }; // Safari

try {
  const run = check => check().catch(e => failures.push(`${check.name}: ${e.message.split('\n')[0]}`));
  await Promise.all([answersFirst, thereAtOnce, quickTaps, leadsThere, staysCurrent, () => inTheBackground('in the background on an iPhone', withoutIdle)].map(run));
  await run(() => inTheBackground('in the background', timed)); // alone: it measures
  if (!failures.length) console.log('page opening check passed');
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
