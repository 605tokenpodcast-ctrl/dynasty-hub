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
  const page = await browser.newPage();
  page.on('pageerror', e => failures.push(`page error: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs, CDNs or workers
  await page.goto(base);
  await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 30000 });
  const tabs = await page.evaluate(() => [...document.querySelectorAll('[id^="tab-"]')].map(e => e.id.slice(4)));
  for (const tab of tabs) {
    await page.evaluate(t => switchTab(t), tab);
    await page.waitForTimeout(200);
    const len = await page.evaluate(t => document.getElementById(`tab-${t}`).innerText.trim().length, tab);
    if (len < 50) failures.push(`tab "${tab}" is empty`);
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
  // Reality Sports Online leagues (rso_history.json, "history_only" in leagues.json): every saved game counts, and the
  // finishes are the ones in the file, not the top six by record
  const rso = await page.evaluate(() => {
    const names = Object.keys(globalMasterData).filter(isHistoryOnly);
    const hub = buildHubData(), off = [];
    names.forEach(lg => {
      const saved = sectionRows(lg, 'matchups').length;
      const counted = hub.games.filter(g => g.league === lg).length, final = matchupGames.filter(g => g.league === lg && isFinal(g)).length;
      if (counted !== saved || final !== saved) off.push(`${lg}: ${saved} games saved, ${counted} in the records, ${final} in the matchups`);
    });
    const seasons = Object.values(hub.seasons).filter(st => names.includes(st.league));
    seasons.forEach(st => {
      const id = `${st.league} ${st.season}`;
      hub.standings.filter(x => x.league === st.league && x.season === st.season).forEach(x => {
        const t = st.teams[x.owner];
        if (t.w !== x.w || t.l !== x.l || t.t !== x.t) off.push(`${id} ${x.owner}: ${t.w}-${t.l}-${t.t} from the games, ${x.w}-${x.l}-${x.t} in the standings`);
        if (!!t.madePlayoffs !== !/missed/i.test(x.placement)) off.push(`${id} ${x.owner}: playoffs ${t.madePlayoffs}, finish "${x.placement}"`);
      });
      if (st.complete && st.playoffGames.length !== 6) off.push(`${id}: ${st.playoffGames.length} playoff games`);
    });
    return { names, seasons: seasons.length, finished: seasons.filter(st => st.champ && st.runner && st.third && st.sacko).length, off };
  });
  if (rso.names.length !== 3 || rso.seasons < 18 || rso.finished < 15) failures.push(`RSO history: ${rso.names.length} leagues, ${rso.seasons} seasons, ${rso.finished} finished`);
  if (rso.off.length) failures.push(`RSO history doesn't add up: ${rso.off.slice(0, 5).join('; ')} (${rso.off.length} in all)`);
  // They have no live data, rosters, lineups or trades, so they stay off the tabs about those and say so on the rest
  const historyOnly = await page.evaluate(async () => {
    const names = Object.keys(globalMasterData).filter(isHistoryOnly), lg = names[0], bad = [];
    const listed = id => names.filter(n => [...document.getElementById(id).options].some(o => o.value === n)).length;
    const wait = () => new Promise(r => setTimeout(r, 200));
    const text = id => document.getElementById(id).innerText;
    ['power-league-selector', 'awards-league-filter', 'playoffs-league'].forEach(id => { if (listed(id)) bad.push(`listed in ${id}`); });
    ['league-selector', 'luck-league-filter', 'records-league-filter', 'review-league', 'awardcenter-league', 'weeklyawards-league', 'analytics-league']
      .forEach(id => { if (listed(id) !== names.length) bad.push(`missing from ${id}`); });
    if (podcastLeagues().some(isHistoryOnly)) bad.push('in the podcast show notes');
    if (!/7 Active Leagues/.test(text('sync-banner')) || !/3 RSO/.test(text('sync-banner'))) bad.push(`banner says "${text('sync-banner')}"`);
    document.getElementById('power-mode').value = 'weekly';
    switchTab('power'); onPowerModeChange(); await wait();
    if (text('power-rankings-container').includes(lg)) bad.push('in the weekly power rankings');
    document.getElementById('records-league-filter').value = 'ALL';
    switchTab('records'); renderRecords(); await wait();
    if (text('records-watch').includes(lg)) bad.push('in the all-league Record Watch');
    // Dashboard card: opens the league's Season in Review, the page with its standings
    switchTab('dashboard'); await wait();
    [...document.querySelectorAll('#dashboard-leagues-grid > div')].find(c => c.innerText.includes(lg)).click(); await wait();
    if (currentActiveTab !== 'review' || document.getElementById('review-league').value !== lg) bad.push(`dashboard card opened ${currentActiveTab} for ${document.getElementById('review-league').value}`);
    if (/Coach of the Year|Season MVP|Trades \(/.test(text('review-content'))) bad.push('season review shows lineup or trade sections');
    if (!/🎟️ Playoffs/.test(text('review-content'))) bad.push('season review does not show who made the playoffs');
    if (!/last playoff spot goes to the most points/.test(text('review-content'))) bad.push('season review does not explain the last playoff spot');
    openSeasonReview('Sioux Falls Fantasy Addicts'); // 2026: one team without a point all season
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
    const consistency = document.getElementById('consistency-chart').innerHTML + document.getElementById('consistency-list').innerHTML;
    return {
      coach: names.slice(0, 2).every(n => coach.rows.some(r => r.leagues.some(l => l.league === n))),
      belts: names.filter(n => weekly.belt.some(e => e.detail.endsWith(n))).length,
      annual: names.slice(0, 2).every(n => annualAwards('ALL', 2025).sacko.some(e => e.detail.endsWith(n))),
      cinderella: ['South Dakota Auction League', "Branden's League"].map(lg => annualAwards(lg, 2022).cinderella.map(e => `${e.value}: ${e.detail}`).join()).join(' | '),
      empty: empty.length, bowl: empty.filter(({ st, owner }) => weeklyAwards(st.league, st.season, 5).toilet[0].name === owner).length,
      waiting: String(open.waiting) === String(names) && !open.complete && document.getElementById('overall-coach').innerText.includes(`Waiting for a champion in ${names.join(', ')}`),
      consistency: empty.some(({ st, owner }) => consistency.includes(`${owner} (${st.league} ${st.season})`))
    };
  });
  if (!rsoAwards.coach || rsoAwards.belts !== 3 || !rsoAwards.annual) failures.push(`RSO leagues in the all-league awards: ${JSON.stringify(rsoAwards)}`);
  if (!rsoAwards.empty || rsoAwards.bowl || rsoAwards.consistency) failures.push(`team without a point all season: ${JSON.stringify(rsoAwards)}`);
  // RSO saves its last playoff spots for the most points, so a champion's place in the standings isn't a playoff seed there
  if (!/^9th place: Finished 9th in the standings and won the title • South Dakota Auction League \| #\d seed: /.test(rsoAwards.cinderella)) failures.push(`Cinderella 2022: ${rsoAwards.cinderella}`);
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
