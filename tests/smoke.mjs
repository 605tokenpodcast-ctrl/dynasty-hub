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
  // The Trade Baron's line says how many of the trades were won, by the same record as on Trade Partners
  const barons = await page.evaluate(() => {
    const hub = buildHubData(), off = [];
    let n = 0;
    Object.values(hub.seasons).forEach(({ league, season }) => annualAwards(league, season).baron.forEach(e => {
      const trades = hub.trades.filter(t => t.league === league && t.season === season && t.sides.some(s => s.owner === e.name)), { w, l, t, open } = tradeRecordOf(e.name, trades);
      const want = trades.length === 1 || open === trades.length ? /^(Won that trade|Lost that trade|An even trade|Not graded yet)$/ : new RegExp(`^Won ${w || 'none'} of ${w + l + t + open} trades(, ${t} even)?(, ${open} not graded yet)?$`);
      n++;
      if (!want.test(e.detail)) off.push(`${e.name} in ${league} ${season}: ${e.detail}`);
    }));
    return { n, off };
  });
  if (barons.n < 150 || barons.off.length) failures.push(`Trade Baron: ${barons.off.length} of ${barons.n} lines don't match the trades, like ${barons.off.slice(0, 3).join('; ')}`);
  // Annual Awards and the Trash Talk Bot say that bye weeks don't count
  const byeNotes = await page.evaluate(() => [document.getElementById('annual-awards-note').textContent, buildStaticSummary().split('\n')[0]]);
  if (!/Consolation games and bye weeks never count\./.test(byeNotes[0]) || !/A team's bye week doesn't count either\./.test(byeNotes[1])) failures.push(`the notes about bye weeks: ${byeNotes.join(' | ')}`);
  // Trade Partners: a pair opens every trade between the two, each with both of its grades (or its contracts, in an RSO league), like the Trade Log
  await page.evaluate(() => { switchTab('synergy'); openTradeModal(0); });
  const modal = await page.evaluate(() => {
    const deals = [...document.querySelectorAll('#modal-body > div')];
    return { count: Number(document.querySelector('#trade-pairs tbody .num').textContent), deals: deals.length, graded: deals.filter(d => /Deal grade.*Outcome grade|What each player costs|Only picks changed hands/s.test(d.textContent)).length };
  });
  if (!modal.count || modal.deals !== modal.count || modal.graded !== modal.count) failures.push(`the first pair has ${modal.count} trades, its panel shows ${modal.deals}, ${modal.graded} with grades`);
  await page.evaluate(() => closePanel());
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
  // Playoff brackets retraced from the games end the way every finished season was saved: same champion and runner-up,
  // and the same 3rd place in the leagues whose 3rd place game counts. No consolation game counts for anything: a field
  // of six plays five bracket games, and every other game of the playoff weeks stays out, as do the lineups of teams
  // without one of those five, in a bye week too.
  const THIRD_PLACE_COUNTS = ['Andys league', "Branden's League", "Dante's league", "Fish's League", 'Hail Mary Jane Congregation'];
  const brackets = await page.evaluate(THIRD_PLACE_COUNTS => {
    const off = [], hub = buildHubData();
    const seasons = Object.values(hub.seasons).filter(st => st.complete);
    seasons.forEach(st => {
      const b = st.bracket, final = b.rounds[b.rounds.length - 1], third = b.third && (b.third.s1 > b.third.s2 ? b.third.t1 : b.third.t2);
      const name = `${st.league} ${st.season}`, counts = THIRD_PLACE_COUNTS.includes(st.league), inPlayoffs = x => x.league === st.league && x.season === st.season && x.weekNum >= playoffStartWeek(st.league, st.season);
      if (b.alive.join() !== st.champ || !final || final.out.join() !== st.runner) off.push(`${name}: ${b.alive} over ${final && final.out}, saved ${st.champ} over ${st.runner}`);
      if (counts ? !third || third !== st.third : third || st.third) off.push(`${name}: 3rd ${third}, saved ${st.third}`);
      const played = hub.games.filter(inPlayoffs), want = b.field.length - 1 + counts;
      if (played.length !== want || st.playoffGames.length !== want) off.push(`${name}: ${played.length} games count in the playoff weeks, not ${want}`);
      const teams = new Set(played.flatMap(g => [`${g.weekNum} ${g.t1}`, `${g.weekNum} ${g.t2}`])), extra = hub.lineups.filter(inPlayoffs).filter(l => !teams.has(`${l.weekNum} ${l.owner}`));
      if (extra.length) off.push(`${name}: ${extra.length} lineups count without a playoff game, like ${extra[0].owner} in ${extra[0].week}`);
    });
    return { seasons: seasons.length, off, left: hub.uncounted.games.length };
  }, THIRD_PLACE_COUNTS);
  if (brackets.seasons < 40) failures.push(`only ${brackets.seasons} finished playoff brackets were checked`);
  if (brackets.left < 300) failures.push(`only ${brackets.left} consolation games were left out`);
  if (brackets.off.length) failures.push(`playoff brackets and what counts in them: ${brackets.off.slice(0, 3).join('; ')} (${brackets.off.length} in all)`);
  // Weekly Awards says when it leaves consolation games out. In Roundhouse only the final counts in Week 17, which is not
  // enough for awards, so the page opens on the semifinals
  const awardWeeks = await page.evaluate(() => {
    const el = id => document.getElementById(id), week = () => `Week ${el('weeklyawards-week').value}: ${el('weekly-awards-grid').querySelectorAll('.card').length > 5 ? 'awards' : el('weekly-awards-grid').innerText.trim()}. ${el('weekly-awards-note').textContent}`;
    switchTab('weeklyawards');
    el('weeklyawards-league').value = 'Roundhouse'; onWeeklyAwardsLeagueChange();
    el('weeklyawards-season').value = '2025'; onWeeklyAwardsSeasonChange();
    const shown = [week()];
    stepAwardWeek(1); shown.push(week());
    el('weeklyawards-week').value = '14'; renderWeeklyAwardsTab(); shown.push(week());
    el('weeklyawards-league').value = 'ALL'; onWeeklyAwardsLeagueChange();
    return shown;
  });
  if (awardWeeks.join(' | ') !== ['Week 16: awards. 2 games. Consolation games don\'t count.',
    'Week 17: Only the final counts this week, and awards need at least two games.. 1 game. Consolation games don\'t count.', 'Week 14: awards. 6 games.'].join(' | ')) failures.push(`Weekly Awards in the playoffs: ${awardWeeks.join(' | ')}`);
  // A week has one top score: High Scores & Bench names the same team as Weekly Awards, in the playoffs too
  const tops = await page.evaluate(() => {
    const off = [], all = ['ALL', ...Object.keys(globalMasterData).filter(l => Array.isArray(globalMasterData[l]) && !isAwardExcluded(l))];
    let n = 0, playoffs = 0;
    all.forEach(lg => {
      const { season, weeks } = seasonWeeks(lg);
      weekRows(weeks, lg === 'ALL').forEach(({ week, teams: [t] }) => {
        const [belt] = weeklyAwards(lg, season, week).belt;
        if (!belt) return;
        n++; playoffs += week >= playoffStartWeek(t.league, season);
        if (belt.name !== t.owner || belt.value !== `${t.score.toFixed(2)} pts`) off.push(`${lg} Week ${week}: ${t.owner} ${t.score.toFixed(2)}, not ${belt.name} ${belt.value}`);
      });
    });
    return { n, playoffs, off };
  });
  if (tops.n < 80 || tops.playoffs < 6) failures.push(`only ${tops.n} top scores were compared, ${tops.playoffs} of them in the playoffs`);
  if (tops.off.length) failures.push(`the top score of a week differs from Weekly Awards: ${tops.off.join('; ')}`);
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
    const career = document.querySelectorAll('#h2h-career-box [data-compare]').length;
    switchTab('analytics'); await wait();
    const bestBall = document.querySelectorAll('#best-ball tr[data-row]').length;
    const table = bestBallTable(Object.keys(globalMasterData).find(k => Array.isArray(globalMasterData[k]) && !hasNoBench(k) && !isAwardExcluded(k)),
      document.getElementById('analytics-season').value) || [];
    // Every game has one winner in both versions, so wins and losses balance across the league
    const balanced = table.reduce((a, r) => a + r.bw - r.bl, 0) === 0 && table.every(r => r.bpf >= r.pf - 0.001);
    switchTab('drafts'); await wait();
    const picks = rookieHitPicks();
    return { career, bestBall, balanced, hitRows: document.querySelectorAll('#drafts-hit-rates tr[data-row]').length,
      hitsOk: picks.length > 0 && picks.every(p => !(p.hit && p.miss)) };
  });
  if (extras.career < 15) failures.push(`career comparison shows ${extras.career} rows`);
  if (!extras.bestBall || !extras.balanced) failures.push(`best-ball standings: ${extras.bestBall} leagues, balanced ${extras.balanced}`);
  if (extras.hitRows < 5 || !extras.hitsOk) failures.push(`rookie hit rates: ${extras.hitRows} rows, consistent ${extras.hitsOk}`);
  // Rivalry page: the record, game log, playoff meetings and trades all match the saved data for the busiest pairs
  const rivalry = await page.evaluate(async () => {
    const off = [], opened = () => new Promise(r => requestAnimationFrame(() => setTimeout(r))); // a link draws its page after the next paint
    const pairs = Object.entries(pairIndex()).sort((a, b) => b[1].length - a[1].length).slice(0, 3).map(([k]) => k.split('||'));
    for (const [a, b] of pairs) {
      goToRivalry(a, b); await opened();
      const games = pairGames(a, b), s = seriesSummary(games), deals = tradesBetween(a, b);
      for (let i = 0; i < 50 && !(document.getElementById('rivalry-trade-tally') || {}).textContent?.includes('won'); i++) await new Promise(r => setTimeout(r, 100));
      const count = id => { // every row, also the ones behind "Show all"
        const more = document.querySelector(`#${id} [data-rows][aria-expanded="false"]`);
        if (more) more.click();
        return document.querySelectorAll(`#${id} tr[data-row]`).length;
      };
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
  // A Matchups link names the Nail-Biters view in plain letters: a chat app reads "__word__" as bold or underlined text,
  // which breaks the link. A link copied before that still opens Nail-Biters, whatever the page showed last
  const matchupLink = await page.evaluate(async () => {
    const off = [], wait = () => new Promise(r => setTimeout(r, 80)), list = document.getElementById('matchups-owner');
    const named = () => new URLSearchParams(location.search).get('owner');
    switchTab('matchups'); setMatchupView('close'); await wait();
    if (!named() || !/^[a-z-]+$/.test(named())) off.push(`the Nail-Biters view is owner=${named()} in the address`);
    const manager = [...list.options].map(o => o.value).find(v => v && v !== NAIL_BITERS);
    for (const owner of ['__nailbiters__', named()]) {
      pickOption('matchups-owner', manager); pickMatchups(); await wait();
      pickFromLink('matchups', new URLSearchParams({ owner })); switchTab('matchups'); await wait();
      if (list.value !== NAIL_BITERS) off.push(`a link with owner=${owner} opens ${list.value || 'no view'}`);
    }
    return off;
  });
  if (matchupLink.length) failures.push(`Matchups link: ${matchupLink.join('; ')}`);
  // Matchups in a live week: every league asks for the week's projections at the same moment, and that file is 2 MB.
  // One request serves them all, and its answer is kept for the leagues that ask later
  let projectionRequests = 0;
  await page.route('https://api.sleeper.com/projections/**', async r => {
    projectionRequests++;
    await new Promise(done => setTimeout(done, 150));
    await r.fulfill({ json: [{ player_id: '1', stats: { pts_half_ppr: 12.5 } }], headers: { 'access-control-allow-origin': '*' } });
  });
  const projections = await page.evaluate(async () => {
    const together = await Promise.all([1, 2, 3, 4, 5, 6].map(() => getMatchupProjections(2031, 7)));
    return [...together, await getMatchupProjections(2031, 7)].map(byPlayer => (byPlayer['1'] || {}).pts_half_ppr);
  });
  if (projectionRequests !== 1 || projections.some(points => points !== 12.5)) {
    failures.push(`Matchups projections: six leagues and a later one asked Sleeper ${projectionRequests} times for one week's file, and got ${JSON.stringify(projections)}`);
  }
  await page.unroute('https://api.sleeper.com/projections/**');
  // Sleeper's projections are an unofficial file. When it can't be loaded, the page goes on without projections
  const unloaded = await page.evaluate(() => getMatchupProjections(2031, 8).then(JSON.stringify, error => `the error "${error.message}"`));
  if (unloaded !== '{}') failures.push(`Matchups projections: a week whose file can't be loaded gave ${unloaded}, not an empty list`);
  // Bench Regret Hall: every loss listed really had the points on the bench, and the league filter and no-bench note work
  const regret = await page.evaluate(async () => {
    const off = [], wait = () => new Promise(r => setTimeout(r, 200));
    const sel = document.getElementById('records-league-filter'), box = document.getElementById('bench-regret');
    switchTab('records'); sel.value = 'ALL'; renderRecords(); await wait();
    const losses = playoffLosses(), regrets = losses.filter(x => x.regret);
    // Every bracket loss in a league with a bench has its lineup saved (RSO leagues have no lineups at all)
    const expected = allGamesData().games.filter(g => g.playoffCounts && g.s1 !== g.s2 && !hasNoBench(g.league) && !isHistoryOnly(g.league)).length;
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
      if (isHistoryOnly(st.league)) continue;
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
    // The newest finished season before the current one: only an older season is named in the page link
    const st = Object.values(buildHubData().seasons).filter(x => x.league === league && x.complete && String(x.season) !== matchupCurrentSeason()).sort((a, b) => b.season - a.season)[0];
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
  // Managers tab: only managers in a league now, until the button (or a search for someone who left) shows the rest
  const owners = await page.evaluate(() => {
    const off = [], btn = document.getElementById('owners-inactive-toggle');
    switchTab('owners');
    const all = [...document.getElementById('owners-grid').children], seen = () => all.filter(c => c.offsetParent).map(c => c.dataset.owner);
    const active = Object.values(searchIndex().managers).filter(m => m.now.size).map(m => m.owner);
    const onlyActive = when => { if (seen().sort().join() !== active.sort().join()) off.push(`${when}: ${seen().length} cards for ${active.length} active managers`); };
    onlyActive('at first');
    if (seen().includes('Keith')) off.push('a manager who left in 2020 shows at first');
    btn.click();
    if (seen().length !== all.length || all.length <= active.length) off.push(`the button shows ${seen().length} of ${all.length} managers`);
    btn.click();
    onlyActive('after hiding again');
    goToManager('Keith');
    if (!seen().includes('Keith')) off.push('a search for a manager who left does not show their card');
    toggleInactiveOwners(false);
    return off;
  });
  if (owners.length) failures.push(`Managers tab: ${owners.join('; ')}`);
  // Search box: finds managers, players, leagues, pages and rivalries, and picking a result opens the right place
  const search = await page.evaluate(async () => {
    const off = [];
    const input = document.getElementById('search-input'), titles = () => searchResults.map(r => r.title);
    const type = text => { closeSearch(); openSearch(); input.value = text; renderSearch(); return titles(); };
    const opened = () => new Promise(r => requestAnimationFrame(() => setTimeout(r))); // a page is drawn after the next paint
    const enter = () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return opened(); };
    openSearch();
    if (!document.querySelectorAll('#search-results [role="option"]').length) off.push('nothing to tap before typing');
    await new Promise(r => setTimeout(r, 500)); // past players are added a moment after the box opens
    const idx = searchIndex();
    const missing = Object.keys(idx.managers).filter(o => type(o)[0] !== o);
    if (missing.length) off.push(`managers not found first by their own name: ${missing.slice(0, 5).join(', ')}`);
    const players = Object.keys(buildJourneyIndex()).filter(k => !/\(/.test(k) && !idx.players[k]);
    if (players.length > 15) off.push(`${players.length} players can't be found, like ${players.slice(0, 5).join(', ')}`);
    if (type('josh allen')[0] !== 'Josh Allen') off.push(`"josh allen" found ${titles()[0]}`);
    await enter();
    if (currentActiveTab !== 'journey' || !/Josh Allen/.test(document.getElementById('journey-content').innerText) || !location.search.includes('player=Josh+Allen')) off.push(`a player opened ${currentActiveTab} ${location.search}`);
    type('kronik'); await enter();
    if (currentActiveTab !== 'owners') off.push(`a manager opened ${currentActiveTab}`);
    if (!/^Kronik vs JayLeno$/.test(type('kronik vs jayl')[0])) off.push(`"kronik vs jayl" found ${titles()[0]}`);
    await enter();
    if (currentActiveTab !== 'h2h' || document.getElementById('h2h-mgr-2').value !== 'JayLeno') off.push(`a rivalry opened ${currentActiveTab}`);
    if (type('hail mary')[0] !== 'Hail Mary Jane Congregation') off.push(`"hail mary" found ${titles()[0]}`);
    await enter();
    if (currentActiveTab !== 'power' || document.getElementById('power-league-selector').value !== 'Hail Mary Jane Congregation') off.push(`a league opened ${currentActiveTab}`);
    // Every page and section it lists exists
    for (const p of idx.pages.filter(p => !p.go)) { goToPage(p.tab, p.el); await opened(); if (p.el && !document.getElementById(p.el)) off.push(`section ${p.el} is missing`); }
    type('zzzz');
    if (!/Nothing matches/.test(document.getElementById('search-results').innerText)) off.push('no message for a search with no match');
    closeSearch();
    return off;
  });
  if (search.length) failures.push(`search: ${search.join('; ')}`);
  // Power Rankings, Luck & All-Play and Player Exposure: an opened row adds up to the number in it
  const rankings = await page.evaluate(async () => {
    const off = [], el = id => document.getElementById(id), wait = ms => new Promise(r => setTimeout(r, ms));
    const rows = box => [...box.querySelectorAll('tr[data-row]')], open = row => { row.querySelector('.chev button').click(); return row.nextElementSibling; };
    switchTab('power'); el('power-league-selector').value = 'ALL'; setPowerMode('weekly');
    const leagues = Object.values(weeklyPowerCache).filter(r => r.now), tables = [...document.querySelectorAll('#power-rankings-container [data-table]')];
    if (tables.length !== leagues.length) off.push(`${tables.length} rankings for ${leagues.length} leagues`);
    leagues.forEach(({ league, now }) => {
      const parts = [...open(rows(tables.find(t => t.dataset.table === `power-${league}`))[0]).querySelectorAll('li')].map(li => parseFloat(li.lastElementChild.textContent));
      if (Math.abs(parts.reduce((a, b) => a + b, 0) - now.rows[0].score) > 0.3) off.push(`${league}: ${parts.join(' + ')} is not the score of ${now.rows[0].score}`);
    });
    setPowerMode('trend');
    for (let i = 0; i < 50 && !document.querySelector('[data-chart] svg'); i++) await wait(100);
    const card = document.querySelector('[data-trend]'), names = [...card.querySelectorAll('tbody [data-pick]')], last = names[names.length - 1];
    last.click();
    if (!card.querySelector('[data-readout]').textContent.includes(last.dataset.pick) || card.querySelectorAll('tbody [aria-pressed="true"]').length !== 1) off.push('picking a team does not follow its line');
    if (document.querySelector('#power-modes [aria-pressed="true"]').dataset.value !== 'trend') off.push('the picked view is not marked');
    setPowerMode('value');
    if (rows(el('power-rankings-container')).length < 10 || /ktc/i.test(el('tab-power').innerText)) off.push('trade values are missing or called KTC');
    setPowerMode('weekly');
    // Every win, also in all-play, is another team's loss
    Object.values(buildHubData().seasons).forEach(st => {
      const all = luckRows(st.league, String(st.season)), sum = key => all.reduce((n, r) => n + r[key], 0);
      if (sum('w') !== sum('l') || sum('apW') !== sum('apL')) off.push(`${st.league} ${st.season}: ${sum('w')}-${sum('l')}, all-play ${sum('apW')}-${sum('apL')}`);
    });
    switchTab('luck'); el('luck-league-filter').value = 'ALL'; el('luck-season-filter').value = 'ALL'; renderLuckIndex();
    const game = rows(el('luck-content')).map(row => open(row).querySelector('[data-open="game"]')).find(Boolean), other = game.nextElementSibling.textContent.replace('against ', '');
    game.click(); await wait(200);
    if (![game.dataset.owner, other].every(name => el('panel-title').textContent.includes(name))) off.push(`a game against ${other} opened "${el('panel-title').textContent}"`);
    closePanel();
    switchTab('exposure'); el('exposure-mgr-filter').value = 'ALL'; el('exposure-search').value = ''; renderPlayerExposure();
    const top = rows(el('exposure-content'))[0], teams = Number(top.cells[3].textContent), owners = [...open(top).querySelectorAll('[data-open="manager"]')].map(b => b.dataset.owner);
    if (teams < 2 || owners.length !== teams) off.push(`a player on ${teams} teams opens a list of ${owners.length}`);
    el('exposure-mgr-filter').value = owners[0]; renderPlayerExposure();
    if (!el('exposure-content').textContent.includes(owners[0])) off.push('the manager filter does nothing');
    el('exposure-mgr-filter').value = 'ALL';
    return off.slice(0, 5);
  });
  if (rankings.length) failures.push(`Power Rankings, Luck and Exposure: ${rankings.join('; ')}`);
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
    const off = [], state = offseasonState(), text = id => document.getElementById(id).textContent, box = document.getElementById('tab-home');
    // RSO leagues: their results are added by hand, so they never hold the page back and only show up with a champion
    const played = Object.values(buildHubData().seasons).filter(st => st.ranked.some(t => t.w + t.l > 0) && (st.champ || !isHistoryOnly(st.league))), season = Math.max(...played.map(st => st.season));
    const on = now => { const s = offseasonState(now); return s.on && !s.preview && s.season === season; };
    if (!on(nflWeekSunday(season, 17) + 5 * 86400000)) off.push('not on after the title games');
    if (on(nflDate(season + 1, 'kickoff').ts + 1)) off.push('still on after the next kickoff');
    if (played.some(st => st.season === season && !st.complete) && on(nflWeekSunday(season, 17) - 86400000)) off.push('on before the title games');
    const synced = played.filter(st => st.season === season && !isHistoryOnly(st.league)), saved = synced.map(st => st.complete);
    synced.forEach(st => { st.complete = true; });
    if (!on(nflWeekSunday(season, 17))) off.push('not on once every synced league has its champion');
    synced.forEach((st, i) => { st.complete = saved[i]; });
    const champs = played.filter(st => st.season === state.season);
    const cards = [...document.querySelectorAll('#offseason-champs > div')];
    if (cards.length !== champs.length) off.push(`${cards.length} champion cards for ${champs.length} leagues`);
    champs.filter(st => st.champ).forEach(st => { if (!cards.some(c => c.textContent.includes(st.league) && c.textContent.includes(st.champ))) off.push(`${st.league}: ${st.champ} is missing`); });
    if (document.querySelectorAll('#offseason-coaches h3').length !== 2) off.push('the coach awards are missing');
    const moves = id => [...document.querySelectorAll(`#${id} .font-bold`)].map(e => parseFloat(e.textContent.replace(/[^\d.]/g, '')));
    ['offseason-risers', 'offseason-fallers'].forEach(id => { const v = moves(id); if (!v.length || v.some((x, i) => i && x > v[i - 1])) off.push(`${id} are not in order: ${v}`); });
    if (!document.querySelector('#offseason-trades [data-open="trade"]')) off.push('no trades');
    if (!/No dates yet|All done/.test(text('offseason-countdown')) && !/On now|days|Today/.test(text('offseason-drafts'))) off.push('the rookie drafts are missing');
    await loadDraftDates();
    renderCountdowns(state);
    const andys = [...document.querySelectorAll('#offseason-drafts tr[data-row]')].map(e => e.textContent).find(t => t.includes('Andys league')) || '';
    if (!leagueRules('Andys league').rookie_draft_date && !/Done/.test(andys) && !/10\s*days/.test(andys)) off.push(`a draft in 10 days shows "${andys.replace(/\s+/g, ' ').trim()}"`);
    if (!/No date yet\. Last one: May 3, |Done/.test(text('offseason-drafts'))) off.push('a league without a date does not show its last draft');
    if (/\bundefined\b|\bNaN\b|Invalid Date/.test(box.innerText)) off.push('it shows undefined, NaN or Invalid Date');
    if (window.__xss) off.push('an unescaped team name ran script');
    const button = cards.map(c => c.querySelector('button')).find(Boolean), league = button.dataset.league;
    button.click();
    await new Promise(r => requestAnimationFrame(() => setTimeout(r))); // the page is drawn after the next paint
    if (currentActiveTab !== 'playoffs' || document.getElementById('playoffs-league').value !== league || document.getElementById('race-season').value !== String(state.season)) off.push(`"How it was won" opened ${currentActiveTab}`);
    return off;
  }, year);
  if (offseason.length) failures.push(`offseason home: ${offseason.join('; ')}`);
  await spring.close();
  // Season tables (awards, reviews, head-to-head) follow each league's own final standings. Sleeper rescored some old
  // weeks after the fact, so in Fish's League 2018 and 2019 the saved games add up to slightly different records.
  const tables = await page.evaluate(() => {
    const hub = buildHubData(), off = [];
    hub.standings.forEach(x => {
      const t = hub.seasons[`${x.league}||${x.season}`].teams[x.owner];
      if (t.w + t.l + t.t === x.w + x.l + x.t && (t.w !== x.w || t.l !== x.l || Math.abs(t.pf - x.pf) > 0.01)) off.push(`${x.league} ${x.season} ${x.owner}: ${t.w}-${t.l}, ${t.pf.toFixed(2)} (standings ${x.w}-${x.l}, ${x.pf})`);
    });
    const fish = hub.seasons["Fish's League||2019"];
    return { off, field: fish.ranked.slice(0, 6).map(t => t.owner).join(', '), sacko: hub.seasons["Fish's League||2018"].sacko };
  });
  if (tables.off.length) failures.push(`season tables don't match the standings: ${tables.off.slice(0, 3).join('; ')} (${tables.off.length} in all)`);
  // Week 14 of 2019: Wade55720 (#4) played bandito26 (#5), Smokers Haven (#3) played KillerCards (#6)
  if (tables.field !== 'lilfishy, austin143, Smokers Haven, Wade55720, bandito26, KillerCards') failures.push(`Fish's League 2019 playoff seeds: ${tables.field}`);
  if (tables.sacko !== 'DerrickFish') failures.push(`Fish's League 2018 last place: ${tables.sacko}`);
  // Reality Sports Online leagues (rso_history.json, "history_only" in leagues.json): every saved game counts or is a
  // consolation game, and the finishes are the ones in the file, not the top six by record
  const rso = await page.evaluate(() => {
    const names = Object.keys(globalMasterData).filter(isHistoryOnly);
    const hub = buildHubData(), off = [];
    names.forEach(lg => {
      const saved = sectionRows(lg, 'matchups').length, inLeague = g => g.league === lg;
      const counted = hub.games.filter(inLeague).length, left = hub.uncounted.games.filter(inLeague).length, final = matchupGames.filter(g => inLeague(g) && isFinal(g)).length;
      if (counted + left !== saved || final !== saved) off.push(`${lg}: ${saved} games saved, ${counted} in the records and ${left} left out, ${final} in the matchups`);
    });
    const seasons = Object.values(hub.seasons).filter(st => names.includes(st.league));
    seasons.forEach(st => {
      const id = `${st.league} ${st.season}`;
      hub.standings.filter(x => x.league === st.league && x.season === st.season).forEach(x => {
        const t = st.teams[x.owner];
        if (t.w !== x.w || t.l !== x.l || t.t !== x.t) off.push(`${id} ${x.owner}: ${t.w}-${t.l}-${t.t} from the games, ${x.w}-${x.l}-${x.t} in the standings`);
        if (!!t.madePlayoffs !== !/missed/i.test(x.placement)) off.push(`${id} ${x.owner}: playoffs ${t.madePlayoffs}, finish "${x.placement}"`);
      });
    });
    return { names, seasons: seasons.length, finished: seasons.filter(st => st.champ && st.runner && st.sacko).length, off };
  });
  if (rso.names.length !== 3 || rso.seasons < 18 || rso.finished < 15) failures.push(`RSO history: ${rso.names.length} leagues, ${rso.seasons} seasons, ${rso.finished} finished`);
  if (rso.off.length) failures.push(`RSO history doesn't add up: ${rso.off.slice(0, 5).join('; ')} (${rso.off.length} in all)`);
  // They have no live data, rosters or lineups, so they stay off the tabs about those and say so on the rest
  const historyOnly = await page.evaluate(async () => {
    const names = Object.keys(globalMasterData).filter(isHistoryOnly), lg = names[0], bad = [];
    const listed = id => names.filter(n => [...document.getElementById(id).options].some(o => o.value === n)).length;
    const wait = () => new Promise(r => setTimeout(r, 200));
    const text = id => document.getElementById(id).innerText;
    ['power-league-selector', 'awards-league-filter', 'playoffs-league'].forEach(id => { if (listed(id)) bad.push(`listed in ${id}`); });
    ['league-selector', 'luck-league-filter', 'records-league-filter', 'review-league', 'awardcenter-league', 'weeklyawards-league', 'analytics-league']
      .forEach(id => { if (listed(id) !== names.length) bad.push(`missing from ${id}`); });
    if (podcastLeagues().filter(isHistoryOnly).length !== names.length) bad.push('missing from the podcast show notes');
    if (!/7 active leagues/i.test(text('sync-banner')) || !/3 RSO/.test(text('sync-banner'))) bad.push(`banner says "${text('sync-banner')}"`);
    document.getElementById('power-mode').value = 'weekly';
    switchTab('power'); onPowerModeChange(); await wait();
    if (text('power-rankings-container').includes(lg)) bad.push('in the weekly power rankings');
    document.getElementById('records-league-filter').value = 'ALL';
    switchTab('records'); renderRecords(); await wait();
    if (text('records-watch').includes(lg)) bad.push('in the all-league Record Watch');
    // Home: a league's card opens its details, and from there its Season Review
    switchTab('home'); await wait();
    const panel = document.getElementById('panel'), button = (box, label) => [...box.querySelectorAll('button')].find(b => b.innerText.includes(label));
    button(document.getElementById('dashboard-leagues-grid'), lg).click(); await wait();
    if (!panel.open || text('panel-title') !== lg || !/standings/.test(text('panel-body'))) bad.push(`the card on Home opened "${text('panel-title')}"`);
    if (button(panel, 'Power Rankings') || button(panel, 'Playoff Odds')) bad.push('its details link to pages it is not on');
    button(panel, 'Season Review').click(); await wait();
    if (panel.open || currentActiveTab !== 'review' || document.getElementById('review-league').value !== lg) bad.push(`its Season Review button opened ${currentActiveTab} for ${document.getElementById('review-league').value}`);
    if (/Coach of the Year|Season MVP/.test(text('review-content'))) bad.push('season review shows lineup awards');
    if (!document.querySelector('#review-trades [data-open="trade"]') || /Not graded/.test(text('review-trades'))) bad.push('season review does not show the trades');
    if (!/Champion|Still alive|Lost in/.test(text('review-content'))) bad.push('season review does not show who made the playoffs');
    if (!/last playoff spot goes to the most points/.test(text('review-content'))) bad.push('season review does not explain the last playoff spot');
    openSeasonReview('Sioux Falls Fantasy Addicts'); await wait(); // 2026: one team without a point all season
    const worst = (text('review-content').match(/WORST WEEK\s+([\d.]+)/i) || [])[1];
    if (!(parseFloat(worst) > 0)) bad.push(`season review's worst week is ${worst}`);
    const keith = [...document.querySelectorAll('#trophy-room-grid > div')].find(c => c.textContent.trim().startsWith('Keith'));
    if (!keith || /Active/.test(keith.textContent)) bad.push(`Trophy Room for a manager who left in 2020: ${keith && keith.textContent.replace(/\s+/g, ' ')}`);
    const pick = (sel, fn) => { document.getElementById(sel).value = lg; fn(); };
    switchTab('analytics'); pick('analytics-league', onAnalyticsLeagueChange); await wait();
    if (/next data sync/i.test(text('tab-analytics'))) bad.push('analytics promises data from the next sync');
    switchTab('weeklyawards'); pick('weeklyawards-league', onWeeklyAwardsLeagueChange); await wait();
    switchTab('awardcenter'); pick('awardcenter-league', onAwardsLeagueChange); await wait();
    if (/from the sync/i.test(text('weekly-awards-grid') + text('annual-awards-grid') + text('career-awards-grid'))) bad.push('awards wait for data from the sync');
    ['analytics', 'weeklyawards', 'awardcenter'].forEach(t => { document.getElementById(`${t}-league`).value = 'ALL'; });
    return bad;
  });
  if (historyOnly.length) failures.push(`RSO leagues: ${historyOnly.join('; ')}`);
  // Awards count them like any league, except that a team without a point all season can't win the Toilet Bowl
  const rsoAwards = await page.evaluate(() => {
    const names = Object.keys(globalMasterData).filter(isHistoryOnly);
    const coach = overallCoachStandings(2025);
    const weekly = weeklyAwards('ALL', 2026, 5);
    const empty = Object.values(buildHubData().seasons).filter(st => names.includes(st.league))
      .flatMap(st => Object.values(st.teams).filter(t => !t.pf).map(t => ({ st, owner: t.owner })));
    // As after week 17: every synced league has a champion, the RSO ones wait for their results
    const synced = Object.values(buildHubData().seasons).filter(st => st.season === 2026 && !names.includes(st.league));
    const was = synced.map(st => st.complete);
    synced.forEach(st => { st.complete = true; });
    const open = overallCoachStandings(2026);
    renderOverallCoach(2026);
    synced.forEach((st, i) => { st.complete = was[i]; });
    document.getElementById('analytics-season').value = '2026';
    renderAnalytics();
    const consistency = dotCharts['consistency-dots'].dots; // the teams in the chart and its table
    return {
      coach: names.slice(0, 2).every(n => coach.rows.some(r => r.leagues.some(l => l.league === n))),
      belts: names.filter(n => weekly.belt.some(e => e.detail.endsWith(n))).length,
      annual: names.slice(0, 2).every(n => annualAwards('ALL', 2025).sacko.some(e => e.detail.endsWith(n))),
      cinderella: ['South Dakota Auction League', "Branden's League"].map(lg => annualAwards(lg, 2022).cinderella.map(e => `${e.value}: ${e.detail}`).join()).join(' | '),
      empty: empty.length, bowl: empty.filter(({ st, owner }) => weeklyAwards(st.league, st.season, 5).toilet[0].name === owner).length,
      waiting: String(open.waiting) === String(names) && !open.complete && document.getElementById('overall-coach').innerText.includes(`Waiting for a champion in ${nameList(names)}.`),
      consistency: !consistency.length || empty.some(({ st, owner }) => consistency.some(d => d.owner === owner && d.league === st.league && d.season === st.season))
    };
  });
  if (!rsoAwards.coach || rsoAwards.belts !== 3 || !rsoAwards.annual) failures.push(`RSO leagues in the all-league awards: ${JSON.stringify(rsoAwards)}`);
  if (!rsoAwards.empty || rsoAwards.bowl || rsoAwards.consistency) failures.push(`team without a point all season: ${JSON.stringify(rsoAwards)}`);
  // RSO saves its last playoff spots for the most points, so a champion's place in the standings isn't a playoff seed there
  if (!/^9th place: Went [\d-]+ and won the title \| #\d seed: /.test(rsoAwards.cinderella)) failures.push(`Cinderella 2022: ${rsoAwards.cinderella}`);
  // One Cinderella a season across every league, whatever the league filter says: lowest seed, then worse record (2021), then fewer points (2025)
  const cinderella = await page.evaluate(() => {
    const wins = awardHistoryRows('cinderella', "Branden's League").filter(r => r.season >= 2021 && r.season <= 2025);
    const card = document.createElement('div');
    card.innerHTML = annualAwardCards("Branden's League", 2025).find(c => c.includes('Cinderella'));
    return { wins: wins.map(r => `${r.season} ${r.winners.map(w => w.name).join('+')}`).join(), card: card.textContent.includes('Kolbilly') };
  });
  if (cinderella.wins !== '2025 Kolbilly,2024 tokenwhiteguy,2023 InsideInsightt,2022 Smokers Haven,2021 tokenwhiteguy' || !cinderella.card) failures.push(`one Cinderella per season: ${JSON.stringify(cinderella)}`);
  if (!rsoAwards.waiting) failures.push('Overall Best Coach does not say which leagues still need a champion');
  // Season Wrapped takes the best and worst week from the games when a league has no lineups (Keith only played on RSO)
  const wrapped = await page.evaluate(() => { const d = wrappedData('Keith', 2018); return d && d.best && d.worst ? `${d.best.score} ${d.worst.score}` : 'missing'; });
  if (wrapped !== '170.08 91.46') failures.push(`Season Wrapped for an RSO-only manager: best and worst week ${wrapped}`);
  // The chatbot knows them too, within the worker's limit
  const chat = await page.evaluate(() => { const t = buildStaticSummary(); return { size: t.length, rso: /South Dakota Auction League[^\n]*\n[^\n]*Reality Sports Online/.test(t) }; });
  if (!chat.rso || chat.size > 180000) failures.push(`chatbot context: RSO leagues explained ${chat.rso}, ${chat.size} characters`);
  // A data file uploaded by hand still gets them added
  const uploaded = await page.evaluate(() => {
    globalMasterData = Object.fromEntries(Object.entries(globalMasterData).filter(([k]) => !isHistoryOnly(k)));
    initApp();
    return Object.keys(globalMasterData).filter(isHistoryOnly).length;
  });
  if (uploaded !== 3) failures.push(`uploaded data file has ${uploaded} RSO leagues`);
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
