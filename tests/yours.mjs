// The site for whoever this device belongs to: their leagues come first on Home, their own name is marked on every page,
// and a Share button next to every Copy button passes on the same thing.
// Run with: npm run test:yours (also part of npm run test:page; needs `npx playwright install chromium` once)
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
// share: with a stand-in for the share menu of a phone, which keeps what it was given. name: already picked on this device
async function openSite({ share = false, name = '', width = 360 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, isMobile: width < 640, hasTouch: width < 640, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.on('pageerror', e => failures.push(`page error: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs or workers
  await page.addInitScript(({ share, name }) => {
    if (name) localStorage.setItem('chatWho', name);
    window.copied = [];
    window.shared = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied.push(text); } } });
    Object.defineProperty(navigator, 'share', { configurable: true, writable: true, value: share ? async what => { window.shared.push(what); } : undefined });
  }, { share, name });
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });
  return page;
}

// --- Home: your leagues first ---
async function checkHome() {
  const page = await openSite();
  const home = () => page.evaluate(() => {
    const names = box => box ? [...box.querySelectorAll('article h3')].map(h => h.innerText.trim() || h.textContent.trim()) : [];
    const fold = document.getElementById('home-other-leagues');
    return { first: names(document.getElementById('dashboard-leagues-grid')), fold: !!fold, open: !!fold && fold.open, title: fold ? fold.querySelector('summary').textContent.trim() : '', rest: names(fold) };
  });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // Every manager, with the leagues they play in, in today's order. The one with the fewest and the one with the most
  const { all, managers } = await page.evaluate(() => {
    const all = homeSeasons().map(st => st.league), names = [...document.getElementById('home-who').options].map(o => o.value).filter(Boolean);
    return { all, managers: names.map(name => ({ name, leagues: homeSeasons().filter(st => st.teams[name]).map(st => st.league) })).sort((a, b) => a.leagues.length - b.leagues.length) };
  });
  const before = await home();
  if (!same(before.first, all) || before.fold) failures.push(`Home without a name shows ${before.first.length} of ${all.length} leagues first${before.fold ? ', and folds some' : ''}`);
  for (const { name, leagues } of [managers[0], managers[managers.length - 1]]) {
    await page.selectOption('#home-who', name);
    const now = await home(), rest = all.filter(l => !leagues.includes(l));
    if (!same(now.first, leagues)) failures.push(`Home for ${name} starts with ${now.first.join(', ')} instead of ${leagues.join(', ')}`);
    if (now.fold !== rest.length > 0 || !same(now.rest, rest)) failures.push(`Home for ${name} folds ${now.rest.length} leagues instead of ${rest.length}`);
    if (now.fold && (now.open || now.title !== 'Other leagues')) failures.push(`the fold on Home is ${now.open ? 'open' : 'closed'} and says "${now.title}"`);
    if (await page.evaluate(() => document.activeElement.id) !== 'home-who') failures.push('picking a name on Home moves the focus away from the list');
  }
  if (await page.evaluate(name => { const mine = homeSeasons().filter(st => st.teams[name]); return homeLeaguesHtml(mine, name).includes('Other leagues'); }, managers[0].name)) failures.push('a manager who is in every league gets "Other leagues"');
  await page.selectOption('#home-who', '');
  if (!same(await home(), before)) failures.push('Home without the name again is not the same as before');
  // The chat asks for the same name
  await page.evaluate(name => { toggleChat(); toggleChat(); const s = document.getElementById('chat-who'); s.value = name; s.dispatchEvent(new Event('change')); }, managers[0].name);
  if (!same((await home()).first, managers[0].leagues)) failures.push('picking a name in the chat leaves Home as it was');
  await page.context().close();
}

// --- Your own name, marked wherever it is ---
// Runs in the browser. What a button would say without the sign, split where it names two managers
function marks(me) {
  const bad = [], kinds = ['manager', 'team', 'rivalry', 'pair'];
  let right = 0;
  document.querySelectorAll('[data-open]').forEach(b => {
    const names = b.innerText.trim() ? b.innerText : b.textContent, mine = !!me && kinds.includes(b.dataset.open) && names.trim().split(/ vs | and /).includes(me);
    const signs = b.querySelectorAll('.you');
    if (signs.length !== (mine ? 1 : 0)) bad.push(`${signs.length} signs at "${names.trim()}" (${b.dataset.open})`);
    else if (mine) right++;
    signs.forEach(x => { if (!/you/.test(x.querySelector('[role="img"]').getAttribute('aria-label'))) bad.push('a sign without words for a screen reader'); });
  });
  return { bad: [...new Set(bad)], right };
}

async function checkMarks() {
  const page = await openSite();
  await page.evaluate(`window.marks = ${marks}`);
  // The longest name, and a short one
  const [long, short] = await page.evaluate(() => {
    const names = [...document.getElementById('home-who').options].map(o => o.value).filter(Boolean).sort((a, b) => b.length - a.length);
    return [names.find(n => !n.includes(' ')), names[names.length - 1]];
  });
  const tabs = await page.evaluate(() => [...document.querySelectorAll('[id^="tab-"]')].map(e => e.id.slice(4)));
  const report = async (me, when) => { const { bad, right } = await page.evaluate(m => marks(m), me); bad.slice(0, 5).forEach(text => failures.push(`${when}: ${text}`)); return right; };
  // Every page drawn without a name, then the name picked: nothing is drawn again, only marked
  for (const me of [long, short]) {
    await page.evaluate(() => switchTab('home'));
    await page.selectOption('#home-who', ''); // the pages drawn for the first name fold others away
    for (const tab of tabs) { await page.evaluate(t => { renderedTabs.delete(t); switchTab(t); }, tab); await page.waitForTimeout(150); }
    await report('', 'without a name');
    await page.evaluate(() => { switchTab('home'); document.querySelectorAll('[data-rows][aria-expanded="false"]').forEach(b => b.click()); });
    await page.selectOption('#home-who', me);
    if (await report(me, `after picking ${me}`) < 5) failures.push(`${me} is marked in few places`);
    for (const tab of tabs) { // and drawn anew
      await page.evaluate(t => { renderedTabs.delete(t); switchTab(t); }, tab);
      await page.waitForTimeout(150);
      await report(me, `${tab} for ${me}`);
    }
    // The row about them looks different from the others, and so does the details panel's
    const rows = await page.evaluate(me => {
      switchTab('luck');
      const color = tr => getComputedStyle(tr.cells[1]).backgroundColor, all = [...document.querySelectorAll('#tab-luck tr[data-row]')];
      const mine = all.filter(tr => tr.innerText.includes(me)), others = all.filter(tr => !mine.includes(tr));
      return { mine: mine.length, marked: mine.every(tr => color(tr) !== color(others[0])), plain: others.every(tr => color(tr) === color(others[0])) };
    }, me);
    if (!rows.mine || !rows.marked || !rows.plain) failures.push(`the row of ${me} in a table: ${JSON.stringify(rows)}`);
    await page.evaluate(me => openLeague(homeSeasons().find(st => st.teams[me]).league), me);
    if (!await report(me, `a league's details for ${me}`)) failures.push('the details panel marks nobody');
    await page.evaluate(() => closePanel());
  }
  await page.evaluate(() => switchTab('home'));
  await page.selectOption('#home-who', '');
  await report('', 'after clearing the name');
  // Names are other people's text, and a pair names two
  const odd = await page.evaluate(() => {
    const box = document.createElement('div'), name = `<b>O'Neil & "co"</b>`;
    document.body.append(box);
    box.innerHTML = managerLink(name) + rivalryLink(name, 'x', escHtml(`x vs ${name}`)) + playerLink(name) + managerLink(name, { label: 'Your career' });
    const plain = box.innerHTML;
    setMyName(name);
    const later = box.innerHTML;
    box.innerHTML = managerLink(name) + rivalryLink(name, 'x', escHtml(`x vs ${name}`)) + playerLink(name) + managerLink(name, { label: 'Your career' });
    const drawn = box.innerHTML, tags = box.querySelectorAll('b').length, signs = box.querySelectorAll('.you').length;
    setMyName('');
    const cleared = box.innerHTML === plain;
    box.remove();
    return { same: later === drawn, tags, signs, cleared };
  });
  if (!odd.same || odd.tags || odd.signs !== 2 || !odd.cleared) failures.push(`a name with markup in it: ${JSON.stringify(odd)}`);
  await page.context().close();
}

// --- Share, next to Copy ---
async function checkShare() {
  // Without a share menu there is no Share button anywhere, and with one it's next to each Copy button
  for (const share of [false, true]) {
    const page = await openSite({ share });
    // The league's bot isn't there in a test, so its paper is written here
    await page.evaluate(() => { window.fetchGazette = async () => [{ week: showNotesWeeks(showNotesSeason())[0], text: '**A headline**\n\nAnd the news.' }]; });
    // where: a box on the screen. Picks every Copy button in it and the Share button after it, and compares what they pass on
    const compare = async (where, least) => {
      const got = await page.evaluate(async where => {
        const bad = [], copies = [...document.querySelectorAll(`${where} button`)].filter(b => /cop(y|ied)/i.test(b.getAttribute('onclick') || '') && b.checkVisibility());
        for (const b of copies) {
          const next = b.nextElementSibling, isShare = !!next && next.matches('.share') && next.checkVisibility(), what = b.innerText.trim() || b.title;
          if (isShare !== !!navigator.share) { bad.push(`"${what}" ${isShare ? 'has' : 'has no'} Share button next to it`); continue; }
          if (!isShare) continue;
          if (!(next.innerText.trim() || next.getAttribute('aria-label'))) bad.push(`the Share button next to "${what}" has no name`);
          window.copied.length = window.shared.length = 0;
          b.click(); next.click();
          await new Promise(r => setTimeout(r, 20));
          const [text] = window.copied, [sent] = window.shared, field = /^https?:\/\/\S+$/.test(text) ? 'url' : 'text';
          if (!text || !sent || JSON.stringify(sent) !== JSON.stringify({ [field]: text })) bad.push(`Share next to "${what}" passes on ${JSON.stringify(sent)} instead of ${JSON.stringify(text)}`);
        }
        return { bad, count: copies.length };
      }, where);
      got.bad.forEach(text => failures.push(text));
      if (got.count < least) failures.push(`${where} has ${got.count} Copy buttons to try`);
      if (!share && await page.evaluate(() => [...document.querySelectorAll('.share')].some(b => b.checkVisibility()))) failures.push(`${where} shows a Share button without a share menu`);
    };
    const open = async tab => { await page.evaluate(t => switchTab(t), tab); await page.waitForTimeout(400); };
    await compare('header', 1);
    await open('power');
    await compare('#tab-power', 2);
    await open('wrapped');
    await compare('#tab-wrapped', 2);
    await open('weeklyawards');
    await page.evaluate(() => document.querySelectorAll('#sleeper-posts details').forEach(d => { d.open = true; }));
    await compare('#sleeper-posts', 4);
    await page.evaluate(() => openAwardModal(awardDetailStore.findIndex(a => a.entries.length)));
    await compare('#panel', 1);
    await page.evaluate(() => closePanel());
    await page.evaluate(() => openTrade(buildHubData().trades.length - 1));
    await compare('#panel', 1);
    // A trade as text: the league, the day, what each side got, and who is ahead
    const texts = await page.evaluate(() => [false, true].map(rso => {
      const { trades } = buildHubData(), idx = trades.findLastIndex(t => isHistoryOnly(t.league) === rso), t = trades[idx];
      return { lines: typeof tradeText === 'function' ? tradeText(idx).split('\n') : [], league: t.league, owners: t.sides.map(s => s.owner) };
    }));
    for (const { lines, league, owners } of texts) {
      if (lines.length !== owners.length + 2 || !lines[0].includes(league) || owners.some((o, i) => !lines[i + 1].startsWith(`${o} got `))) failures.push(`a trade as text reads ${JSON.stringify(lines)}`);
    }
    await page.evaluate(() => closePanel());
    await open('review');
    await page.evaluate(() => document.querySelectorAll('#review-gazette details').forEach(d => { d.open = true; }));
    await compare('#review-gazette', 1);
    await page.evaluate(() => openShowNotes());
    await page.waitForTimeout(300);
    await compare('#notes-modal', 3);
    await page.evaluate(() => closeShowNotes());
    if (share) {
      // Closing the share menu is a choice, not an error. If it can't open, the text is there to copy by hand
      const asked = await page.evaluate(async () => {
        const asked = [], fail = name => Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { throw new DOMException('no', name); } });
        window.prompt = (_, text) => { asked.push(text); };
        fail('AbortError');
        await shareText('one');
        fail('NotAllowedError');
        await shareText('two');
        return asked;
      });
      if (asked.join() !== 'two') failures.push(`a share that was closed or refused asks for "${asked.join()}"`);
    }
    // The header fits, with every word of the site's name
    for (const width of [360, 390, 640, 820, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      const cut = await page.evaluate(() => {
        const bar = document.querySelector('header > div'), name = bar.querySelector('a span');
        return bar.scrollWidth > bar.clientWidth || document.documentElement.scrollWidth > innerWidth || (name.checkVisibility() && name.scrollWidth > name.clientWidth);
      });
      if (cut) failures.push(`the header doesn't fit at ${width}px${share ? ' with a Share button' : ''}`);
    }
    await page.context().close();
  }
}

try {
  await checkHome();
  await checkMarks();
  await checkShare();
  if (!failures.length) console.log('yours check passed');
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
