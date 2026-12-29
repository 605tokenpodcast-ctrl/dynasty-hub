// One league for the whole site: a league picked on one page is the one every other page opens on, until another one is
// picked. An address or a link that names a league wins, for that view only.
// Run with: npm run test:league (also part of npm run test:page; needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const failures = [];

// Every page with a League list, and what its lists show for "Andys league", which all of them have
const PICKED = 'Andys league', OTHER = 'Fish\'s League', RSO = 'South Dakota Auction League';
const PAGES = { matchups: 1, power: 1, playoffs: 1, weeklyawards: 1, awardcenter: 1, awards: 1, analytics: 1, luck: 1, trades: 1, picks: 2, drafts: 2, records: 1, review: 1, leagues: 1 };
const ONE_ONLY = ['playoffs', 'review', 'leagues']; // no "All leagues" in their list
// Schedule swap on Analytics compares the teams of one league, so it has a list of its own while the page shows all of them
const listsWithAll = tab => PAGES[tab] + (tab === 'analytics');

const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, path === '/' ? 'index.html' : path);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0);

const browser = await chromium.launch();
// The site on a device that has nothing saved. what: how the failures name it
async function openSite(what, query = '') {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000); // a busy test machine takes a while for seven of these at once
  const problem = text => failures.push(`${what}: ${text}`);
  page.on('pageerror', e => problem(`page error: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs or workers
  const drawn = () => page.waitForFunction(() => !document.querySelector('.page-loading'), null, { timeout: 20000 });
  const load = async q => {
    await page.goto(`http://localhost:${server.address().port}/${q}`);
    await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });
    await drawn();
  };
  await load(query);
  // A page from the menu, a page tab or the line at the bottom. Matchups has its League list among the closest games
  const open = async tab => {
    await page.evaluate(t => document.querySelector(`a[data-go="${t}"]`).click(), tab);
    await page.waitForFunction(t => currentActiveTab === t, tab);
    await drawn();
    if (tab === 'matchups') await page.locator('#matchups-view [data-value="close"]').click();
  };
  // What the League lists of the open page show, and what its address names
  const shown = () => page.evaluate(() => ({
    lists: [...document.querySelectorAll(`#tab-${currentActiveTab} label.field`)].filter(f => f.firstElementChild.textContent === 'League' && f.checkVisibility()).map(f => f.querySelector('select').value),
    address: new URLSearchParams(location.search).get('league')
  }));
  // Every League list of a page shows this league, and so does its address
  const expect = async (tab, league, when) => {
    const at = await shown();
    if (at.lists.length !== PAGES[tab] || at.lists.some(l => l !== league)) problem(`${when}, the page "${tab}" shows ${at.lists.join(' and ') || 'no League list'} instead of ${league}`);
    if (at.address !== league) problem(`${when}, the address of "${tab}" names ${at.address} instead of ${league}`);
  };
  // What is drawn is about the league in the list: drawing it again changes nothing
  const fresh = (tab, when) => page.evaluate(async t => {
    const box = document.getElementById(`tab-${t}`), quiet = async () => { for (let last = '', n = 0; n < 60 && last !== box.innerText; n++) { last = box.innerText; await new Promise(r => setTimeout(r, 120)); } return box.innerText; };
    const before = await quiet();
    [...box.querySelectorAll('label.field select')].filter(sel => sel.checkVisibility() && sel.closest('.field').firstElementChild.textContent === 'League').forEach(sel => sel.onchange());
    return before === await quiet();
  }, tab).then(same => { if (!same) problem(`${when}, the page "${tab}" was not drawn for the league in its list`); });
  return { page, load, open, drawn, shown, expect, fresh, problem };
}

// Nothing picked yet: all leagues wherever there is that choice, and looking around doesn't pick one
async function beforeAPick() {
  const { page, load, open, shown, problem } = await openSite('nothing picked');
  for (const tab of Object.keys(PAGES)) {
    await open(tab);
    const { lists } = await shown();
    if (lists.length !== listsWithAll(tab)) problem(`the page "${tab}" has ${lists.length} League lists instead of ${listsWithAll(tab)}`);
    if (!ONE_ONLY.includes(tab) && !lists.includes('ALL')) problem(`the page "${tab}" opens on ${lists.join(' and ')}`);
    if (lists.some(l => !l)) problem(`a League list on the page "${tab}" shows nothing`);
    const mixed = await page.evaluate(() => {
      const order = Object.keys(globalMasterData), leagues = sel => [...sel.options].map(o => o.value).filter(l => l !== 'ALL');
      return [...document.querySelectorAll(`#tab-${currentActiveTab} label.field`)].filter(f => f.firstElementChild.textContent === 'League').map(f => leagues(f.querySelector('select')))
        .filter(list => list.some((l, i) => i && order.indexOf(l) < order.indexOf(list[i - 1]))).map(list => list.join(', '));
    });
    if (mixed.length) problem(`a League list on the page "${tab}" has an order of its own: ${mixed.join(' and ')}`);
  }
  // A link inside the site and an address name a league, which picks nothing
  await page.evaluate(l => goToLeague(l, 'records'), OTHER);
  await load(`?tab=luck&league=${encodeURIComponent(OTHER)}`);
  await open('records');
  const at = await shown();
  if (at.lists.join() !== 'ALL') problem(`after links to ${OTHER}, the Hall of Records opens on ${at.lists.join()}`);
  if (await page.locator('#app-note').count()) problem(`a link to a league shows the note "${await page.locator('#app-note').innerText()}"`);
  await page.context().close();
}

// The note about the other pages doesn't take the place of one that is still up
async function oneNoteAtATime() {
  const { page, open, problem } = await openSite('a note that was there first');
  await open('luck');
  await page.evaluate(() => appNote('The site has been updated.', 'Refresh', () => {}));
  await page.selectOption('#luck-league-filter', PICKED);
  const text = await page.locator('#app-note').innerText();
  if (!text.includes('updated')) problem(`it's replaced by "${text.split('\n')[0]}"`);
  await page.context().close();
}

// Picked on one page, on screen on every other one, also later
async function everyPageFollows() {
  const { page, load, open, expect, fresh, problem } = await openSite('one pick');
  await open('records'); // one that is already drawn, for all leagues
  await open('trades');
  await open('drafts');
  await open('luck');
  await page.selectOption('#luck-league-filter', PICKED);
  const note = page.locator('#app-note');
  if (!await note.count() || !(await note.innerText()).includes(PICKED)) problem('nothing says that the other pages follow');
  else await note.locator('button').last().click();
  for (const tab of Object.keys(PAGES)) {
    await open(tab);
    await expect(tab, PICKED, `after a pick on Luck Index`);
    await fresh(tab, 'after a pick on Luck Index');
  }
  // The next visit, on a page that isn't built before it opens, and on one whose list is there from the start
  for (const tab of ['trades', 'analytics', 'power']) {
    await load(`?tab=${tab}`);
    await expect(tab, PICKED, 'on the next visit');
    await fresh(tab, 'on the next visit');
  }
  // Another pick, on a page that can only show one league
  await open('review');
  await page.selectOption('#review-league', OTHER);
  if (await note.count()) problem('the note about the other pages comes back with every pick');
  for (const tab of ['records', 'analytics', 'weeklyawards', 'playoffs', 'picks']) {
    await open(tab);
    await expect(tab, OTHER, 'after a pick on Season Review');
  }
  await page.context().close();
}

// A league in an address or a link is for that view
async function linksWin() {
  const { page, load, open, drawn, expect, fresh, shown, problem } = await openSite('a link to another league');
  await open('luck');
  await page.selectOption('#luck-league-filter', PICKED);
  await page.evaluate(() => document.getElementById('app-note')?.remove());
  for (const tab of Object.keys(PAGES)) {
    await load(`?tab=${tab}${tab === 'matchups' ? '&owner=nail-biters' : ''}&league=${encodeURIComponent(OTHER)}`);
    await expect(tab, OTHER, 'opened by an address that names it');
  }
  await fresh('leagues', 'opened by an address that names it');
  await open('luck');
  await expect('luck', PICKED, `after links to ${OTHER}`);
  // Inside the site: from a league's details to a page about it
  for (const [label, tab] of [['Power Rankings', 'power'], ['Playoff Odds', 'playoffs'], ['Season Review', 'review'], ['Records', 'records']]) {
    await page.evaluate(l => openLeague(l), OTHER);
    await page.locator('#panel button', { hasText: new RegExp(`^\\s*${label}`) }).last().click();
    await page.waitForFunction(t => currentActiveTab === t, tab); await drawn();
    await expect(tab, OTHER, `from the details of ${OTHER}`);
    await fresh(tab, `from the details of ${OTHER}`);
    await open('luck');
    await expect('luck', PICKED, `after a link to ${label}`);
    await open(tab);
    await expect(tab, PICKED, 'opened from the menu after a link');
    await fresh(tab, 'opened from the menu after a link');
  }
  // Back shows what was there: the Hall of Records for the other league
  await page.evaluate(l => goToLeague(l, 'records'), OTHER);
  await open('luck');
  await page.goBack();
  await page.waitForFunction(() => currentActiveTab === 'records');
  await expect('records', OTHER, 'with Back');
  // An address without a league, or with one that doesn't exist
  await load(`?tab=records&league=${encodeURIComponent('No such league')}`);
  if (![PICKED, 'ALL'].includes((await shown()).lists.join())) problem(`an address with an unknown league shows ${(await shown()).lists.join()}`);
  await page.context().close();
}

// All leagues, and a league that a page doesn't have
async function whatAPageCannotShow() {
  const { page, load, open, drawn, shown, problem } = await openSite('what a page can\'t show'), at = async (tab, want, when) => {
    await open(tab);
    const { lists } = await shown();
    if (lists.join() !== want) problem(`${when}, the page "${tab}" shows ${lists.join(' and ')} instead of ${want}`);
  };
  await open('luck');
  await page.selectOption('#luck-league-filter', PICKED);
  await page.evaluate(() => document.getElementById('app-note')?.remove());
  await open('records');
  await page.selectOption('#records-league-filter', 'ALL');
  for (const visit of ['after "All leagues"', 'on the visit after "All leagues"']) {
    await at('luck', 'ALL', visit);
    await at('weeklyawards', 'ALL', visit);
    await at('trades', 'ALL', visit);
    await at('picks', `${PICKED},ALL`, visit); // the draft order has one league at a time
    await at('playoffs', PICKED, visit); // so these stay on the last one with a name
    await at('review', PICKED, visit);
    await at('analytics', `ALL,${PICKED}`, visit); // and Schedule swap
    await load('');
  }
  // A pick in Schedule swap is for what shows one league at a time. The page around it still shows all of them
  await open('analytics');
  await page.selectOption('#swap-league', OTHER);
  await at('review', OTHER, 'after a pick in Schedule swap');
  await at('playoffs', OTHER, 'after a pick in Schedule swap');
  await at('luck', 'ALL', 'after a pick in Schedule swap');
  await at('analytics', `ALL,${OTHER}`, 'after a pick in Schedule swap');
  await open('luck');
  for (const league of [PICKED, 'ALL']) await page.selectOption('#luck-league-filter', league);
  await at('analytics', `ALL,${PICKED}`, `after ${PICKED} and then all leagues on another page`);
  // The search leads to a section that the picked league doesn't have: with all leagues, it's there
  await page.selectOption('#analytics-league', RSO);
  await page.evaluate(() => goToPage('weeklyawards', 'sleeper-posts')); await drawn();
  if (!await page.locator('#sleeper-posts').isVisible()) problem(`with ${RSO} picked, the way to "Post the awards to Sleeper" leads nowhere`);
  await page.selectOption('#weeklyawards-league', OTHER);
  // An RSO league has its trades, but no rosters, lineups or odds
  await open('luck');
  await page.selectOption('#luck-league-filter', RSO);
  await at('review', RSO, `after ${RSO}`);
  await at('records', RSO, `after ${RSO}`);
  await at('power', 'ALL', `after ${RSO}`);
  await at('trades', RSO, `after ${RSO}`);
  await at('playoffs', OTHER, `after ${RSO}`); // the one it showed before
  await page.context().close();
}

// Draft History has a view for one league and one for a manager. Its address names what it shows, and Back leaves it as it was
async function draftHistory() {
  const { page, open, drawn, shown, problem } = await openSite('Draft History');
  const at = () => page.evaluate(() => ({ mode: draftMode, league: document.getElementById('drafts-league').value, owner: document.getElementById('drafts-owner').value, season: document.getElementById('drafts-season').value, address: location.search, rows: document.querySelectorAll('#tab-drafts [aria-expanded="true"]').length }));
  await open('drafts');
  await page.selectOption('#drafts-league', PICKED);
  await page.evaluate(() => document.getElementById('app-note')?.remove());
  const older = await page.evaluate(() => [...document.getElementById('drafts-season').options][1].value);
  await page.selectOption('#drafts-season', older);
  await page.locator('#drafts-view tr.opens .chev button').first().click();
  for (const [what, prepare] of [['one league', async () => {}], ['one manager', async () => {
    await page.locator('#drafts-mode [data-value="owner"]').click();
    await page.selectOption('#drafts-owner', 'Kronik');
  }]]) {
    await prepare();
    const before = await at();
    await open('luck');
    await page.goBack();
    await page.waitForFunction(() => currentActiveTab === 'drafts');
    if (JSON.stringify(await at()) !== JSON.stringify(before)) problem(`with ${what} on screen, Back brings ${JSON.stringify(await at())} instead of ${JSON.stringify(before)}`);
    // The same address on a device with another pick
    const { context, elsewhere } = await (async () => { const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }); return { context, elsewhere: await context.newPage() }; })();
    await elsewhere.route(/^https?:\/\/(?!localhost)/, r => r.abort());
    await elsewhere.addInitScript(l => { localStorage.setItem('siteLeague', l); localStorage.setItem('siteLeagueNamed', l); }, OTHER);
    await elsewhere.goto(`http://localhost:${server.address().port}/${before.address}`);
    await elsewhere.waitForFunction(() => currentActiveTab === 'drafts' && document.querySelector('#drafts-view .card'), null, { timeout: 60000 });
    const there = await elsewhere.evaluate(() => ({ mode: draftMode, who: document.getElementById(`drafts-${draftMode}`).value, season: document.getElementById('drafts-season').value }));
    if (there.mode !== before.mode || there.who !== before[before.mode] || there.season !== before.season) problem(`its address with ${what}, ${before.address}, shows ${JSON.stringify(there)} on another device`);
    await context.close();
  }
  // From a manager's drafts to those of the league in the list: with a link, and with Back
  const drafts = () => page.evaluate(() => ({ league: document.getElementById('drafts-league').value, season: document.getElementById('drafts-season').value, title: document.querySelector('#drafts-view h2, #drafts-view h3').innerText.trim() }));
  await page.evaluate(l => goToLeague(l, 'drafts'), PICKED); await drawn();
  const board = await drafts();
  await page.evaluate(() => { pickOption('drafts-owner', 'Kronik'); setDraftMode('owner'); });
  await page.evaluate(l => goToLeague(l, 'drafts'), PICKED); await drawn();
  if (JSON.stringify(await drafts()) !== JSON.stringify(board)) problem(`a link from a manager's drafts to the league in the list shows ${JSON.stringify(await drafts())} instead of ${JSON.stringify(board)}`);
  await page.selectOption('#drafts-season', older);
  const past = await drafts();
  await open('luck'); await open('drafts');
  await page.locator('#drafts-mode [data-value="owner"]').click();
  await page.selectOption('#drafts-season', older);
  await page.goBack(); await page.goBack();
  await page.waitForFunction(() => currentActiveTab === 'drafts' && draftMode === 'league');
  if (JSON.stringify(await drafts()) !== JSON.stringify(past)) problem(`Back from a manager's year to a league's shows ${JSON.stringify(await drafts())} instead of ${JSON.stringify(past)}`);
  // A link to a league's drafts leaves the manager's view, and opens the newest one
  await page.evaluate(l => goToLeague(l, 'drafts'), OTHER); await drawn();
  const now = await at(), newest = await page.evaluate(() => document.getElementById('drafts-season').options[0].value);
  if (now.mode !== 'league' || now.league !== OTHER || now.season !== newest) problem(`a link to the drafts of ${OTHER} opens ${JSON.stringify(now)}`);
  await page.context().close();
}

// Two League lists on one page: the other one follows right away, and what is on screen doesn't jump
async function twoLists() {
  const { page, open, shown, fresh, problem } = await openSite('two lists on a page');
  for (const [tab, lower] of [['picks', 'picks-league'], ['drafts', 'drafts-hit-league']]) {
    await open(tab);
    await page.evaluate(() => document.getElementById('app-note')?.remove());
    for (const league of [PICKED, OTHER, 'Dante\'s league']) {
      const list = page.locator(`#${lower}`);
      await list.scrollIntoViewIfNeeded();
      const before = (await list.boundingBox()).y;
      await list.selectOption(league);
      await page.waitForTimeout(150);
      const after = (await list.boundingBox()).y, { lists } = await shown();
      if (lists.join() !== `${league},${league}`) problem(`${league} picked in the lower list of "${tab}" leaves the lists at ${lists.join(' and ')}`);
      if (Math.abs(after - before) > 2) problem(`a pick in the lower list of "${tab}" moves it by ${Math.round(after - before)}px`);
      await page.evaluate(() => document.getElementById('app-note')?.remove());
    }
    await fresh(tab, 'after a pick in its lower list');
    await page.locator(`#${lower}`).selectOption('ALL');
    if ((await shown()).lists.join() !== 'Dante\'s league,ALL') problem(`"All leagues" in the lower list of "${tab}" leaves the lists at ${(await shown()).lists.join(' and ')}`);
  }
  await page.context().close();
}

// The lower list of a page can show something else than the upper one. Back, another visit and a copied link bring both back
async function twoListsLater() {
  const DEFAULT = 'Dante\'s league', { page, load, open, drawn, shown, problem } = await openSite('two lists on a page, later');
  const want = async (tab, lists, when) => { const now = (await shown()).lists.join(); if (now !== lists) problem(`${when}, "${tab}" shows ${now} instead of ${lists}`); };
  for (const tab of ['picks', 'drafts']) {
    for (const [site, expected] of [['', `${DEFAULT},ALL`], ['ALL', `${PICKED},ALL`]]) {
      const as = site ? `after ${PICKED} and then all leagues` : 'with nothing picked';
      await page.evaluate(([one, last]) => { ['siteLeague', 'siteLeagueNamed'].forEach((k, i) => { const v = [one, last][i]; v ? localStorage.setItem(k, v) : localStorage.removeItem(k); }); }, [site, site && PICKED]);
      await load('');
      await open(tab); await want(tab, expected, as);
      const address = await page.evaluate(() => location.search);
      await open('luck'); await page.goBack(); await page.waitForFunction(t => currentActiveTab === t, tab);
      await want(tab, expected, `${as}, with Back`);
      await load(address); await want(tab, expected, `${as}, on another visit`);
      await open('luck'); await open(tab); await want(tab, expected, `${as}, from the menu after that`);
    }
  }
  // A league that the lower list doesn't have, in an address and in a link inside the site
  await page.evaluate(l => { localStorage.setItem('siteLeague', l); localStorage.setItem('siteLeagueNamed', l); }, OTHER);
  await load('?tab=drafts&league=Roundhouse'); await want('drafts', 'Roundhouse,ALL', 'opened by an address with a league that has no rookie drafts');
  await load(''); await open('drafts'); await open('luck');
  await page.evaluate(() => goToLeague('Roundhouse', 'drafts')); await drawn();
  await want('drafts', 'Roundhouse,ALL', 'from a link to a league that has no rookie drafts');
  await page.context().close();
}

try {
  await Promise.all([beforeAPick, oneNoteAtATime, everyPageFollows, linksWin, whatAPageCannotShow, twoLists, twoListsLater, draftHistory].map(check => check().catch(e => failures.push(`${check.name}: ${e.message.split('\n')[0]}`))));
  if (!failures.length) console.log('one league check passed');
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
