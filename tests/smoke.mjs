// Page smoke test: loads index.html against the committed data, opens every tab and fails on any
// page error or empty tab. One manager is renamed to an HTML payload to check that names are escaped.
// Run with: npm run test:page   (needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript' };
const PAYLOAD = '<img src=x onerror="window.__xss=(window.__xss||0)+1">';

// Rename the first manager in the first league everywhere it appears
function withPayload(json) {
  const data = JSON.parse(json);
  const rows = data[Object.keys(data)[0]];
  let inRosters = false, victim = null;
  for (const r of rows) {
    const c0 = String(r[0] || '').trim();
    if (c0.startsWith('---')) { inRosters = c0.includes('ROSTERS'); continue; }
    if (inRosters && c0 && c0 !== 'Team / Manager') { victim = c0; break; }
  }
  if (!victim) return json;
  const enc = s => JSON.stringify(s).slice(1, -1);
  return json.split(enc(victim)).join(enc(`${PAYLOAD} (${victim})`));
}

const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]);
  const file = join(ROOT, path === '/' ? 'index.html' : path);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  let body = readFileSync(file);
  if (path === '/sleeper_leagues_master.json') body = withPayload(body.toString());
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(body);
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

const failures = [];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ serviceWorkers: 'block' }); // the offline copy has its own test (pwa.mjs)
  page.on('pageerror', e => failures.push(`page error: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs, CDNs or workers
  await page.goto(base);
  await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 30000 });
  const tabs = await page.evaluate(() => [...document.querySelectorAll('[id^="tab-"]')].map(e => e.id.slice(4)));
  for (const tab of tabs) {
    await page.evaluate(t => switchTab(t), tab);
    await page.waitForTimeout(200);
    const text = await page.evaluate(t => document.getElementById(`tab-${t}`).innerText.trim(), tab);
    if (text.length < 50) failures.push(`tab "${tab}" is empty`);
    const slip = text.match(/.{0,40}(\bundefined\b|\bNaN\b|\[object ).{0,20}/);
    if (slip) failures.push(`tab "${tab}" shows "${slip[0]}"`);
  }
  // Projected rookie draft order: one row per team in round 1, and a tank watch while the season is on
  const draftOrder = await page.evaluate(() => { switchTab('picks'); return document.querySelectorAll('#draft-order-list > div').length; });
  if (draftOrder < 8) failures.push(`projected draft order shows ${draftOrder} picks`);
  // Overall Best Coach: a ranked table of 3+ league coaches and at least one past winner
  const coach = await page.evaluate(() => { switchTab('awardcenter'); const b = document.getElementById('overall-coach'); return { rows: b.querySelectorAll('tbody tr').length, text: b.textContent }; });
  if (coach.rows < 2) failures.push(`Overall Best Coach shows ${coach.rows} coaches`);
  if (!/Past winners/.test(coach.text)) failures.push('Overall Best Coach shows no past winners');
  const regular = await page.evaluate(() => { const b = document.getElementById('regular-coach'); return { rows: b.querySelectorAll('tbody tr').length, text: b.textContent }; });
  if (regular.rows < 2) failures.push(`Regular Season Coach shows ${regular.rows} coaches`);
  if (!/Past winners/.test(regular.text) || /Playoffs/.test(regular.text.split('Past winners')[0].replace(/no playoff results/, ''))) failures.push('Regular Season Coach is missing past winners or shows playoff columns');
  // Weekly and annual awards are on separate tabs, and an old Awards Center week link still lands on Weekly Awards
  const split = await page.evaluate(() => {
    switchTab('weeklyawards');
    const w = document.getElementById('tab-weeklyawards');
    const weekly = { cards: w.querySelectorAll('#weekly-awards-grid > *').length, annual: !!w.querySelector('#annual-awards-grid, #overall-coach') };
    switchTab('awardcenter');
    const a = document.getElementById('tab-awardcenter');
    return { weekly, annualCards: a.querySelectorAll('#annual-awards-grid > *').length, weekSel: !!a.querySelector('select[id$="-week"]') };
  });
  if (!split.weekly.cards || split.weekly.annual) failures.push(`Weekly Awards tab: ${split.weekly.cards} cards, annual content ${split.weekly.annual}`);
  if (!split.annualCards || split.weekSel) failures.push(`Annual Awards tab: ${split.annualCards} cards, week picker ${split.weekSel}`);
  // Trade Partners pair modal shows a grade for every trade, like the Trade Log
  await page.evaluate(() => { switchTab('synergy'); openTradeModal(0); });
  const modal = await page.evaluate(() => {
    const deals = document.querySelectorAll('#modal-body > div');
    return { deals: deals.length, graded: [...deals].filter(d => /trade grade/i.test(d.innerText)).length };
  });
  if (!modal.deals || modal.graded !== modal.deals) failures.push(`trade partner modal graded ${modal.graded} of ${modal.deals} trades`);
  await page.evaluate(() => closeTradeModal());
  // The Gazette still shows (as plain text) when the Markdown scripts from the CDN don't load
  const gazette = await page.evaluate(async () => {
    switchTab('review');
    window.fetchGazette = async () => [{ week: 3, text: '**Headline**\n\nBody text' }];
    const sel = document.querySelector('#tab-review select');
    await loadGazette(sel ? sel.value : '', '2026');
    return (document.getElementById('review-gazette') || {}).innerText || '';
  });
  if (!/Headline/.test(gazette)) failures.push('Gazette did not render without the Markdown scripts');
  // Podcast show notes: a section per league plus the cross-league one, SFB16 left out, Gazette lead added
  const notes = await page.evaluate(async () => {
    window.fetchGazette = async () => [{ week: Number(document.getElementById('notes-week')?.value || 0), text: '# Big Week Headline\n\nBody' }];
    openShowNotes();
    await new Promise(r => setTimeout(r, 300));
    const text = showNotesText();
    const offseason = podcastLeagues().map(offseasonShowNotes).flat().length;
    closeShowNotes();
    return { sections: showNotesStore.length, text, offseason };
  });
  if (notes.sections < 2) failures.push(`show notes has ${notes.sections} sections`);
  if (/sfb16|mario kart/i.test(notes.text)) failures.push('show notes include SFB16');
  if (!/Big Week Headline/.test(notes.text)) failures.push('show notes are missing the Gazette headline');
  if (!notes.offseason) failures.push('offseason show notes are empty');
  // Median-game leagues (All Flex Zone): records built from the games, plus the weekly game against the
  // league median, match the final standings of every finished season
  const median = await page.evaluate(() => {
    const hub = buildHubData();
    const seasons = Object.values(hub.seasons).filter(st => st.complete && hasMedianGame(st.league, st.season));
    const off = [];
    seasons.forEach(st => hub.standings.filter(s => s.league === st.league && s.season === st.season).forEach(s => {
      const t = st.teams[s.owner];
      if (t && (t.w !== s.w || t.l !== s.l || t.t !== s.t)) off.push(`${st.league} ${st.season} ${s.owner}: ${t.w}-${t.l}-${t.t} vs ${s.w}-${s.l}-${s.t}`);
    }));
    return { seasons: seasons.length, off };
  });
  if (!median.seasons) failures.push('no finished median-game season was checked');
  if (median.off.length) failures.push(`median-game records differ from the standings: ${median.off.slice(0, 3).join('; ')}`);
  // Playoff brackets retraced from the games end the way every finished season was saved: same champion, runner-up
  // and 3rd place. A 5th place game (two first-round losers) never counts as a playoff game.
  const brackets = await page.evaluate(() => {
    const off = [];
    const seasons = Object.values(buildHubData().seasons).filter(st => st.complete);
    seasons.forEach(st => {
      const b = st.bracket, final = b.rounds[b.rounds.length - 1], third = b.third && (b.third.s1 > b.third.s2 ? b.third.t1 : b.third.t2);
      const name = `${st.league} ${st.season}`;
      if (b.alive.join() !== st.champ || !final || final.out.join() !== st.runner) off.push(`${name}: ${b.alive} over ${final && final.out}, saved ${st.champ} over ${st.runner}`);
      if (leagueRules(st.league).third_place_game !== false && third !== st.third) off.push(`${name}: 3rd ${third}, saved ${st.third}`);
      const firstOut = b.rounds.length > 2 ? b.rounds[0].out : [];
      if (st.playoffGames.some(g => firstOut.includes(g.t1) && firstOut.includes(g.t2))) off.push(`${name}: 5th place game counted`);
    });
    return { seasons: seasons.length, off };
  });
  if (brackets.seasons < 40) failures.push(`only ${brackets.seasons} finished playoff brackets were checked`);
  if (brackets.off.length) failures.push(`playoff brackets differ from the saved finishes: ${brackets.off.slice(0, 3).join('; ')}`);
  // Commissioner score corrections from leagues.json replace the saved score of that game
  const fixes = await page.evaluate(async () => {
    const cfg = await (await fetch('leagues.json')).json();
    const bad = [];
    let n = 0;
    (cfg.leagues || []).forEach(lg => (lg.score_corrections || []).forEach(f => {
      n++;
      const who = getMasterOwner(f.team);
      const row = sectionRows(lg.name, 'matchups').find(r => String(r[0]) === String(f.season) && weekNumber(r[1]) === f.week
        && (getMasterOwner(r[3]) === who || getMasterOwner(r[5]) === who));
      const got = row ? parseFloat(getMasterOwner(row[3]) === who ? row[4] : row[6]) : NaN;
      if (got !== f.points) bad.push(`${lg.name} ${f.season} week ${f.week} ${f.team}: ${got} not ${f.points}`);
    }));
    return { n, bad };
  });
  if (fixes.bad.length) failures.push(`score corrections not applied: ${fixes.bad.join('; ')}`);
  // Career comparison (H2H tab), best-ball standings (Analytics) and rookie pick hit rates (Draft History)
  const extras = await page.evaluate(async () => {
    const wait = () => new Promise(r => setTimeout(r, 300));
    switchTab('h2h'); await wait();
    const career = document.querySelectorAll('#h2h-career-box > div').length;
    switchTab('analytics'); await wait();
    const bestBall = document.querySelectorAll('#best-ball h4').length;
    const table = bestBallTable(Object.keys(globalMasterData).find(k => Array.isArray(globalMasterData[k]) && !hasNoBench(k) && !isAwardExcluded(k)),
      document.getElementById('analytics-season').value) || [];
    // Every game has one winner in both versions, so wins and losses balance across the league
    const balanced = table.reduce((a, r) => a + r.bw - r.bl, 0) === 0 && table.every(r => r.bpf >= r.pf - 0.001);
    switchTab('drafts'); await wait();
    const picks = rookieHitPicks();
    return { career, bestBall, balanced, hitRows: document.querySelectorAll('#drafts-hit-rates .border-b').length,
      hitsOk: picks.length > 0 && picks.every(p => !(p.hit && p.miss)) };
  });
  if (extras.career < 15) failures.push(`career comparison shows ${extras.career} rows`);
  if (!extras.bestBall || !extras.balanced) failures.push(`best-ball standings: ${extras.bestBall} leagues, balanced ${extras.balanced}`);
  if (extras.hitRows < 5 || !extras.hitsOk) failures.push(`rookie hit rates: ${extras.hitRows} rows, consistent ${extras.hitsOk}`);
  // Rivalry page: the record, game log, playoff meetings and trades all match the saved data for the busiest pairs
  const rivalry = await page.evaluate(async () => {
    const off = [];
    const pairs = Object.entries(pairIndex()).sort((a, b) => b[1].length - a[1].length).slice(0, 3).map(([k]) => k.split('||'));
    for (const [a, b] of pairs) {
      goToRivalry(a, b);
      const games = pairGames(a, b), s = seriesSummary(games), deals = tradesBetween(a, b);
      for (let i = 0; i < 50 && !(document.getElementById('rivalry-trade-tally') || {}).textContent?.includes('won'); i++) await new Promise(r => setTimeout(r, 100));
      const count = id => document.querySelectorAll(`#${id} > div`).length;
      const got = { wins: [...document.querySelectorAll('#rivalry-hero .text-5xl')].map(e => +e.textContent), log: count('rivalry-log'), playoffs: count('rivalry-playoffs'), bars: document.querySelectorAll('#rivalry-chart path').length,
        trades: +(document.getElementById('rivalry-trades').textContent.match(/between them \((\d+)\)/) || [])[1] || 0 };
      const want = { wins: [s.w, s.l], log: games.length, playoffs: games.filter(g => g.playoff).length, bars: games.length, trades: deals };
      if (JSON.stringify(got) !== JSON.stringify(want)) off.push(`${a} vs ${b}: ${JSON.stringify(got)} not ${JSON.stringify(want)}`);
      if (/\bundefined\b|\bNaN\b/.test(document.getElementById('tab-h2h').innerText)) off.push(`${a} vs ${b} shows undefined or NaN`);
      if (!location.search.includes('m1=')) off.push('the page link does not name the managers');
    }
    // Sleeper and Fleaflicker don't count 0-0 as a game, so it's never part of a series
    if (allGamesData().games.some(g => g.s1 === 0 && g.s2 === 0)) off.push('a 0-0 game was counted');
    return off;
  });
  if (rivalry.length) failures.push(`rivalry page: ${rivalry.join('; ')}`);
  // Bench Regret Hall: every loss listed really had the points on the bench, and the league filter and no-bench note work
  const regret = await page.evaluate(async () => {
    const off = [], wait = () => new Promise(r => setTimeout(r, 200));
    const sel = document.getElementById('records-league-filter'), box = document.getElementById('bench-regret');
    switchTab('records'); sel.value = 'ALL'; renderRecords(); await wait();
    const losses = playoffLosses(), regrets = losses.filter(x => x.regret);
    // Every bracket loss in a league with a bench has its lineup saved
    const expected = allGamesData().games.filter(g => g.playoffCounts && g.s1 !== g.s2 && !hasNoBench(g.league)).length;
    if (losses.length !== expected) off.push(`${losses.length} of ${expected} playoff losses have a lineup`);
    regrets.forEach(x => {
      if (!(x.score < x.target && x.target < x.optimal)) off.push(`${x.loser} ${x.season} ${x.week}: ${x.score}, ${x.target}, best ${x.optimal}`);
      if (x.oneSwap && !(x.score + x.swap.gain > x.target && x.swap.in.pos === x.swap.out.pos)) off.push(`${x.loser} ${x.season} ${x.week}: the swap doesn't win it`);
    });
    if (!regrets.length || !box.textContent.includes(`of ${losses.length}`)) off.push('the totals are missing');
    setRegretView('all');
    const before = document.querySelectorAll('#regret-list > div').length;
    showMoreRegrets();
    if (document.querySelectorAll('#regret-list > div').length <= before) off.push('Show more adds nothing');
    const noBench = [...sel.options].map(o => o.value).find(v => v !== 'ALL' && hasNoBench(v));
    if (noBench) { sel.value = noBench; renderRecords(); await wait(); if (!/has no bench/.test(box.textContent)) off.push(`${noBench} shows bench regrets`); }
    return off.slice(0, 5);
  });
  if (regret.length) failures.push(`Bench Regret Hall: ${regret.join('; ')}`);
  // Title Race replay: every saved season plays out to its real playoff field and champion, and the card works
  const races = await page.evaluate(async () => {
    const off = [], wait = ms => new Promise(r => setTimeout(r, ms));
    for (const st of Object.values(buildHubData().seasons)) {
      const r = titleRace(st.league, st.season, 60), name = `${st.league} ${st.season}`;
      if (!r) { if (st.complete) off.push(`${name}: no race`); continue; }
      if (st.complete && r.points[r.points.length - 1].title[r.owners.indexOf(st.champ)] !== 1) off.push(`${name}: ${st.champ} doesn't end on 100%`);
      if (!r.over) continue;
      const end = r.points.find(p => p.week === r.regularWeeks), made = Object.keys(st.teams).filter(o => st.teams[o].madePlayoffs).sort().join();
      const field = r.owners.filter((o, i) => end.playoff[i] === 1).sort().join();
      if (field !== made) off.push(`${name}: playoff teams ${field} not ${made}`);
    }
    const ready = async () => { for (let i = 0; i < 100 && !document.querySelector('#race-list button'); i++) await wait(50); };
    const league = document.getElementById('playoffs-league').options[0].value;
    const st = Object.values(buildHubData().seasons).filter(x => x.league === league && x.complete).sort((a, b) => b.season - a.season)[0];
    switchTab('dashboard');
    history.pushState({}, '', `?tab=playoffs&league=${encodeURIComponent(league)}&season=${st.season}`);
    dispatchEvent(new PopStateEvent('popstate'));
    await ready();
    const teams = Object.keys(st.teams).length, rows = () => [...document.querySelectorAll('#race-list button')], slider = document.getElementById('race-slider');
    if (race.data.season !== Number(st.season)) off.push(`the ${st.season} link opened ${race.data.season}`);
    if (rows().length !== teams || document.querySelectorAll('#race-chart path').length !== teams * 2) off.push(`${rows().length} teams listed and ${document.querySelectorAll('#race-chart path').length} lines for ${teams} teams`);
    if (rows()[0].dataset.owner !== st.champ || !rows()[0].textContent.includes('🏆')) off.push(`the list ends with ${rows()[0].dataset.owner} on top, not ${st.champ}`);
    if (document.querySelectorAll('#race-stories button').length !== 3) off.push('the three stories are missing');
    if (/\bundefined\b|\bNaN\b/.test(document.getElementById('title-race').innerText)) off.push('it shows undefined or NaN');
    toggleRacePlay();
    await wait(RACE_STEP_MS * 1.6);
    if (!race.playing || race.at !== 1) off.push(`after a step and a half the replay is at ${race.at}`);
    slider.value = 5; slider.dispatchEvent(new Event('input'));
    if (race.playing || race.at !== 5 || document.getElementById('race-when').textContent !== 'After Week 5') off.push('the slider doesn\'t stop the replay on its week');
    rows()[teams - 1].click();
    if (!document.getElementById('race-legend').textContent.includes(rows()[teams - 1].dataset.owner)) off.push('tapping a team doesn\'t follow it');
    setRaceMode('playoff');
    if (+slider.max === +document.getElementById('race-slider').max) off.push('playoff odds don\'t stop at the end of the regular season');
    if (!location.search.includes(`season=${st.season}`)) off.push('the page link does not name the season');
    return off.slice(0, 5);
  });
  if (races.length) failures.push(`Title Race replay: ${races.join('; ')}`);
  // Search box: finds managers, players, leagues, pages and rivalries, and picking a result opens the right place
  const search = await page.evaluate(async () => {
    const off = [];
    const input = document.getElementById('search-input'), titles = () => searchResults.map(r => r.title);
    const type = text => { closeSearch(); openSearch(); input.value = text; renderSearch(); return titles(); };
    const enter = () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    openSearch();
    if (!document.querySelectorAll('#search-results [role="option"]').length) off.push('nothing to tap before typing');
    await new Promise(r => setTimeout(r, 500)); // past players are added a moment after the box opens
    const idx = searchIndex();
    const missing = Object.keys(idx.managers).filter(o => type(o)[0] !== o);
    if (missing.length) off.push(`managers not found first by their own name: ${missing.slice(0, 5).join(', ')}`);
    const players = Object.keys(buildJourneyIndex()).filter(k => !/\(/.test(k) && !idx.players[k]);
    if (players.length > 15) off.push(`${players.length} players can't be found, like ${players.slice(0, 5).join(', ')}`);
    if (type('josh allen')[0] !== 'Josh Allen') off.push(`"josh allen" found ${titles()[0]}`);
    enter();
    if (currentActiveTab !== 'journey' || !/Josh Allen/.test(document.getElementById('journey-content').innerText) || !location.search.includes('player=Josh+Allen')) off.push(`a player opened ${currentActiveTab} ${location.search}`);
    type('kronik'); enter();
    if (currentActiveTab !== 'owners') off.push(`a manager opened ${currentActiveTab}`);
    if (!/^Kronik vs JayLeno$/.test(type('kronik vs jayl')[0])) off.push(`"kronik vs jayl" found ${titles()[0]}`);
    enter();
    if (currentActiveTab !== 'h2h' || document.getElementById('h2h-mgr-2').value !== 'JayLeno') off.push(`a rivalry opened ${currentActiveTab}`);
    if (type('hail mary')[0] !== 'Hail Mary Jane Congregation') off.push(`"hail mary" found ${titles()[0]}`);
    enter();
    if (currentActiveTab !== 'power' || document.getElementById('power-league-selector').value !== 'Hail Mary Jane Congregation') off.push(`a league opened ${currentActiveTab}`);
    // Every page and section it lists exists
    idx.pages.forEach(p => { goToPage(p.tab, p.el); if (p.el && !document.getElementById(p.el)) off.push(`section ${p.el} is missing`); });
    type('zzzz');
    if (!/Nothing matches/.test(document.getElementById('search-results').innerText)) off.push('no message for a search with no match');
    closeSearch();
    return off;
  });
  if (search.length) failures.push(`search: ${search.join('; ')}`);
  // Offseason home: on once the title games are in, off at kickoff, and right about champions, drafts, values and trades
  const spring = await browser.newPage({ serviceWorkers: 'block' });
  spring.on('pageerror', e => failures.push(`offseason page error: ${e.message}`));
  await spring.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await spring.goto(`${base}?offseason=1`);
  await spring.waitForFunction(() => /[▲▼]/.test((document.getElementById('offseason-movers') || {}).textContent) && !/Grading/.test(document.getElementById('offseason-trades').textContent), null, { timeout: 30000 });
  const year = await spring.evaluate(() => currentOffseasonYear(offseasonState()));
  const soon = Date.now() + 10 * 86400000;
  await spring.route('https://api.sleeper.app/v1/league/*/drafts', (r, req) => r.fulfill({ json: [
    { season: String(year), status: 'pre_draft', start_time: req.url().includes('1388685966092296192') ? soon : null },
    { season: String(year - 1), status: 'complete', start_time: Date.UTC(year - 1, 4, 3, 23) }] }));
  const offseason = await spring.evaluate(async year => {
    const off = [], state = offseasonState(), text = id => document.getElementById(id).textContent, box = document.getElementById('offseason-home');
    const played = Object.values(buildHubData().seasons).filter(st => st.ranked.some(t => t.w + t.l > 0)), season = Math.max(...played.map(st => st.season));
    const on = now => { const s = offseasonState(now); return s.on && !s.preview && s.season === season; };
    if (!on(nflWeekSunday(season, 17) + 5 * 86400000)) off.push('not on after the title games');
    if (on(nflDate(season + 1, 'kickoff').ts + 1)) off.push('still on after the next kickoff');
    if (played.some(st => st.season === season && !st.complete) && on(nflWeekSunday(season, 17) - 86400000)) off.push('on before the title games');
    const champs = played.filter(st => st.season === state.season);
    const cards = [...document.querySelectorAll('#offseason-champs > div')];
    if (cards.length !== champs.length) off.push(`${cards.length} champion cards for ${champs.length} leagues`);
    champs.filter(st => st.champ).forEach(st => { if (!cards.some(c => c.textContent.includes(st.league) && c.textContent.includes(st.champ))) off.push(`${st.league}: ${st.champ} is missing`); });
    if (document.querySelectorAll('#offseason-coaches button').length !== 2) off.push('the coach awards are missing');
    const moves = id => [...document.querySelectorAll(`#${id} .font-bold`)].map(e => parseFloat(e.textContent.replace(/[^\d.]/g, '')));
    ['offseason-risers', 'offseason-fallers'].forEach(id => { const v = moves(id); if (!v.length || v.some((x, i) => i && x > v[i - 1])) off.push(`${id} are not in order: ${v}`); });
    if (document.querySelectorAll('#offseason-trades .text-accent.uppercase').length < 1) off.push('no trades');
    if (!/No dates yet/.test(text('offseason-countdown')) && !/On now|days/.test(text('offseason-drafts'))) off.push('the rookie drafts are missing');
    await loadDraftDates();
    renderCountdowns(state);
    const andys = [...document.querySelectorAll('#offseason-drafts > div')].map(e => e.textContent).find(t => t.includes('Andys league')) || '';
    if (!leagueRules('Andys league').rookie_draft_date && !/✅/.test(andys) && !/10\s*days/.test(andys)) off.push(`a draft in 10 days shows "${andys.replace(/\s+/g, ' ').trim()}"`);
    if (!/No date yet\. Last one: May 3, |✅/.test(text('offseason-drafts'))) off.push('a league without a date does not show its last draft');
    if (/\bundefined\b|\bNaN\b|Invalid Date/.test(box.innerText)) off.push('it shows undefined, NaN or Invalid Date');
    if (window.__xss) off.push('an unescaped team name ran script');
    const button = cards.map(c => c.querySelector('button')).find(Boolean), league = button.dataset.league;
    button.click();
    if (currentActiveTab !== 'playoffs' || document.getElementById('playoffs-league').value !== league || document.getElementById('race-season').value !== String(state.season)) off.push(`"How it was won" opened ${currentActiveTab}`);
    return off;
  }, year);
  if (offseason.length) failures.push(`offseason home: ${offseason.join('; ')}`);
  await spring.close();
  // The home-screen manifest and its icons exist
  const manifest = await page.evaluate(async () => {
    const r = await fetch('manifest.json');
    if (!r.ok) return 'manifest.json missing';
    const m = await r.json();
    for (const i of m.icons || []) if (!(await fetch(i.src)).ok) return `icon missing: ${i.src}`;
    return '';
  });
  if (manifest) failures.push(manifest);
  const xss = await page.evaluate(() => window.__xss || 0);
  if (xss) failures.push(`unescaped team name ran script ${xss} time(s)`);
  console.log(`opened ${tabs.length} tabs`);
} finally {
  await browser.close();
  server.close();
}
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('page smoke test passed');
