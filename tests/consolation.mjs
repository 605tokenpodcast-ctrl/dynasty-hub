// Consolation games and bye weeks never count (no browser needed). Four made-up leagues play the same season: in "Counts"
// the 3rd place game counts, in "Skips" and "Auction" it doesn't. "Auction" has scores and standings only, like the RSO
// leagues, and "Live" is a year later and hasn't played its final yet.
// The loudest scores are all in consolation games and in a bye, so anything that counts one of them picks the wrong team.
// tests/smoke.mjs checks the same rule against every saved season.
// Run with: npm run test:consolation   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({ document: { addEventListener() {} } }); // all that ui.js asks for while it loads
const scripts = [...readFileSync(join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="([^"?]+)/g)].map(m => m[1]);
for (const f of scripts.filter(f => f !== 'app.js')) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// --- The season: eight teams, six playoff spots, playoffs in Weeks 4 to 6 ---
const SEASON = 2025, TEAMS = [...'ABCDEFGH'];
const GAMES = {
  1: [['A', 120, 80, 'H'], ['B', 110, 85, 'G'], ['C', 105, 90, 'F'], ['D', 100, 95, 'E']],
  2: [['A', 118, 82, 'G'], ['B', 112, 84, 'H'], ['C', 104, 96, 'E'], ['D', 101, 91, 'F']],
  3: [['A', 116, 99, 'C'], ['B', 111, 98, 'D'], ['E', 97, 79, 'H'], ['F', 92, 83, 'G']],
  4: [['C', 106, 88, 'F'], ['D', 103, 94, 'E'], ['G', 240, 20, 'H']],                     // quarterfinals; G-H: consolation
  5: [['A', 117, 102, 'D'], ['B', 113, 107, 'C'], ['E', 250, 215, 'F']],                  // semifinals; E-F: 5th place
  6: [['B', 115, 114, 'A'], ['C', 108, 93, 'D'], ['G', 230, 10, 'E'], ['F', 12, 11, 'H']] // final, 3rd place, consolation
};
const PODIUM = { A: '🥈 Runner-Up', B: '🏆 League Champion', C: '🥉 3rd Place' };
const SYNCED = o => PODIUM[o] || 'Regular Season', RSO = o => PODIUM[o] || { D: '4th Place', G: 'Missed Playoffs', H: 'Missed Playoffs' }[o] || 'Made Playoffs';
// Weeks without a game: A and B have a bye in Week 4, G and H are out in Week 5. Their lineups are saved all the same,
// and A's best score of the season is one of them
const IDLE = { 4: { A: 300, B: 91 }, 5: { G: 260, H: 5 } };
const scoreOf = (week, owner) => {
  const g = GAMES[week].find(([t1, , , t2]) => [t1, t2].includes(owner));
  return g ? g[g[0] === owner ? 1 : 2] : IDLE[week][owner];
};
// G picks up Hot Hand in Week 4 and C picks up Fill In. Both start him from then on, and E does the same with Trade Bait.
// A starts Day Off in its bye only, the one week in which its lineup was perfect
const EXTRA = { A: ['Day Off', 70, 4], G: ['Hot Hand', 60], C: ['Fill In', 10], E: ['Trade Bait', 12] };
const extraIn = (week, owner) => { const [name, pts, last = 6] = EXTRA[owner] || []; return name && week >= 4 && week <= last ? [name, pts] : [`${owner} Back`, 5]; };
const lineup = (week, owner) => {
  const score = scoreOf(week, owner), [name, pts] = extraIn(week, owner), best = week === 4 && owner === 'A' ? score : score + 50;
  return [String(SEASON), `Week ${week}`, owner, score.toFixed(2), best.toFixed(2), `${owner} Passer (QB) ${(score - pts).toFixed(2)}; ${name} (RB) ${pts.toFixed(2)}`, `${owner} Bench (RB) ${(pts + 50).toFixed(2)}`];
};
const weeks = Object.keys(GAMES).map(Number);
const record = o => GAMES[1].concat(GAMES[2], GAMES[3]).reduce((r, [t1, s1, s2, t2]) => { if ([t1, t2].includes(o)) r[(s1 > s2) === (t1 === o) ? 0 : 1]++; return r; }, [0, 0]).join('-');
const pointsFor = o => [1, 2, 3].reduce((sum, w) => sum + scoreOf(w, o), 0).toFixed(2);
const history = (place, season = SEASON, through = 6) => [
  ['--- PAST SEASONS STANDINGS & CHAMPIONS ---'],
  ['Season', 'Team / Manager', 'Record', 'Points For (PF)', 'Playoff Finish / Placement'],
  ...TEAMS.map(o => [String(season), o, record(o), pointsFor(o), place(o)]),
  ['--- ALL-TIME MATCHUPS & SCHEDULE (ALL SEASONS) ---'],
  ['Season', 'Week', 'Matchup ID', 'Team 1', 'Team 1 Score', 'Team 2', 'Team 2 Score'],
  ...weeks.flatMap(w => GAMES[w].map(([t1, s1, s2, t2], i) => [String(season), `Week ${w}`, String(i + 1), t1, (w <= through ? s1 : 0).toFixed(2), t2, (w <= through ? s2 : 0).toFixed(2)]))
];
const synced = () => [
  ...history(SYNCED),
  ['--- TRADE HISTORY (ALL-TIME & ALL SEASONS) ---'],
  ['Season', 'Date', 'Week', 'Teams Involved', 'Trade Breakdown'],
  [String(SEASON), '2025-09-24', 'Week 4', 'E, D', 'E received: [Trade Bait (RB)] <---> D received: [E Back (RB)]'],
  ['--- WEEKLY LINEUPS & OPTIMAL SCORES (ALL SEASONS) ---'],
  ['Season', 'Week', 'Team / Manager', 'Score', 'Optimal Score', 'Starters (Name (Pos) Pts)', 'Bench (Name (Pos) Pts)'],
  ...weeks.flatMap(w => TEAMS.map(o => lineup(w, o))),
  [String(SEASON), 'Week 1', 'I', '400.00', '400.00', 'I Back (RB) 400.00', ''], // a ninth team, which had nobody to play
  ['--- DRAFT HISTORY (ALL SEASONS) ---'],
  ['Season', 'Draft', 'Round', 'Pick', 'Team / Manager', 'Player', 'Original Owner', 'Notes'],
  [String(SEASON), 'Rookie', '1', '1', 'D', 'Trade Bait (RB)', '', ''],
  [String(SEASON), 'Rookie', '1', '2', 'C', 'Fill In (RB)', '', ''],
  [String(SEASON), 'Rookie', '1', '3', 'A', 'Day Off (RB)', '', ''],
  ['--- WAIVER & FREE AGENT MOVES (ALL SEASONS) ---'],
  ['Season', 'Week', 'Date', 'Team / Manager', 'Type', 'Added', 'Dropped', 'FAAB Bid'],
  [String(SEASON), 'Week 4', '2025-09-24', 'G', 'Waiver', 'Hot Hand (RB)', '', '10'],
  [String(SEASON), 'Week 4', '2025-09-24', 'C', 'Waiver', 'Fill In (RB)', '', '10'],
  [String(SEASON), 'Week 4', '2025-09-24', 'A', 'Waiver', 'Day Off (RB)', '', '10']
];
const rules = { platform: 'sleeper', type: 'dynasty', playoff_start_week: { 2015: 4 }, playoff_teams: 6 };
ctx.loadLeagueConfig({ leagues: [
  { ...rules, name: 'Counts', third_place_game: true }, { ...rules, name: 'Skips', third_place_game: false },
  { ...rules, name: 'Auction', third_place_game: false, platform: 'rso', history_only: true }, { ...rules, name: 'Live', third_place_game: true }
] });
ctx.globalMasterData = { Counts: synced(), Skips: synced(), Auction: history(RSO), Live: history(() => 'Regular Season', SEASON + 1, 5) }; // Live is about to play its final
ctx.playerMeta = {};
ctx.playerMetaIds = {};

ctx.dropUncountedPlaces();
ctx.dropUncountedPlaces(); // the page can load its data twice

// --- The games ---
const data = ctx.allGamesData(), hub = ctx.buildHubData();
const game = g => `Wk ${g.weekNum} ${g.t1}-${g.t2}`;
const of = (list = [], lg) => list.filter(x => x.league === lg);
const COUNTED = ['Wk 4 C-F', 'Wk 4 D-E', 'Wk 5 A-D', 'Wk 5 B-C', 'Wk 6 B-A'];
const playoffWeeks = lg => of(data.games, lg).filter(g => g.weekNum >= 4).map(game);
check('every regular season game counts', ['Counts', 'Skips', 'Auction'].map(lg => of(data.games, lg).filter(g => g.weekNum < 4).length), [12, 12, 12]);
check('playoffs: the bracket and the 3rd place game', playoffWeeks('Counts'), [...COUNTED, 'Wk 6 C-D']);
check('playoffs: only the bracket where the 3rd place game doesn\'t count', ['Skips', 'Auction'].map(playoffWeeks), [COUNTED, COUNTED]);
check('the other games are kept apart', ['Counts', 'Skips'].map(lg => of(data.consolation, lg).map(game)),
  [['Wk 4 G-H', 'Wk 5 E-F', 'Wk 6 G-E', 'Wk 6 F-H'], ['Wk 4 G-H', 'Wk 5 E-F', 'Wk 6 C-D', 'Wk 6 G-E', 'Wk 6 F-H']]);
check('rounds', of(data.games, 'Counts').filter(g => g.weekNum === 6).map(g => g.round), ['Championship', '3rd place']);

// --- Which weeks count for a team ---
const counting = (lg, year) => [3, 4, 5, 6].map(w => TEAMS.filter(o => ctx.weekCounts(lg, year, w, o)).join(''));
check('weeks that count, with a 3rd place game', counting('Counts', SEASON), ['ABCDEFGH', 'CDEF', 'ABCD', 'ABCD']);
check('weeks that count without one', counting('Skips', SEASON), ['ABCDEFGH', 'CDEF', 'ABCD', 'AB']);
check('no week counts after the final, not even for the champion', TEAMS.filter(o => ctx.weekCounts('Counts', SEASON, 7, o)), []);
check('a week that is still being played counts for the teams that can win the title', counting('Live', SEASON + 1), ['ABCDEFGH', 'CDEF', 'ABCD', 'AB']);
// No game of a first round is saved while it is being played, so there the seeds say who has a bye
const firstRound = field => { data.brackets['New||2026'] = { field, ...ctx.retraceBracket(field, [], true) }; return field.filter(o => ctx.weekCounts('New', 2026, 15, o)).join(''); };
check('byes in a first round that is still being played', ['ABCDEF', 'ABCDEFG', 'ABCD'].map(field => firstRound([...field])), ['CDEF', 'BCDEFG', 'ABCD']);

// --- Head-to-head ---
const met = (a, b) => ctx.pairGames(a, b).map(g => `${g.league} Wk ${g.weekNum}`);
check('two teams that only met in consolation games never met', met('G', 'H'), []);
check('the 3rd place game is a meeting where it counts', met('C', 'D'), ['Counts Wk 6']);
check('a consolation game is no meeting', met('E', 'F'), []);
check('bracket games are meetings', met('B', 'C'), ['Counts Wk 5', 'Skips Wk 5', 'Auction Wk 5', 'Live Wk 5']);

// --- Lineups and what is counted from them ---
const lineupsIn = (lg, week) => of(hub.lineups, lg).filter(l => l.weekNum === week).map(l => l.owner).join('');
check('regular season lineups', [1, 2, 3].map(w => lineupsIn('Skips', w)), ['ABCDEFGH', 'ABCDEFGH', 'ABCDEFGH']);
check('playoff lineups: the bracket and the 3rd place game, no byes', [4, 5, 6].map(w => lineupsIn('Counts', w)), ['CDEF', 'ABCD', 'ABCD']);
check('playoff lineups without a 3rd place game', [4, 5, 6].map(w => lineupsIn('Skips', w)), ['CDEF', 'ABCD', 'AB']);
check('waiver pickups score nothing in consolation games or a bye', ['Counts', 'Skips'].map(lg => of(hub.pickups, lg).map(p => [p.owner, p.pts, p.starts, p.best && p.best.weekNum])),
  [[['G', 0, 0, null], ['C', 30, 3, 4], ['A', 0, 0, null]], [['G', 0, 0, null], ['C', 20, 2, 4], ['A', 0, 0, null]]]);

// --- Weekly awards: every one of them would go to a consolation team or to one with a bye if those weeks counted ---
const awards = (lg, week) => Object.fromEntries(Object.entries(ctx.weeklyAwards(lg, SEASON, week)).map(([k, list]) => [k, list.map(e => e.name).sort().join(', ')]));
check('awards in Week 1, without the team that had no game', awards('Counts', 1), { belt: 'A', toilet: 'H', robbed: '', lucky: '', upset: '', army: 'A, B, C, D, E, F, G, H', perfect: '', blunder: 'E, F, G, H', hero: '' });
check('awards in Week 4', awards('Counts', 4), { belt: 'C', toilet: 'F', robbed: '', lucky: '', upset: '', army: 'C, D, E, F', perfect: '', blunder: 'E, F', hero: 'C' });
check('awards in Week 5', awards('Counts', 5), { belt: 'A', toilet: 'D', robbed: '', lucky: '', upset: '', army: 'A, B, C, D', perfect: '', blunder: 'C, D', hero: 'C' });
check('awards in Week 6, with the 3rd place game', awards('Counts', 6), { belt: 'B', toilet: 'D', robbed: 'A', lucky: 'C', upset: 'B over A', army: 'A, B, C, D', perfect: '', blunder: 'A, D', hero: 'C' });
check('no awards in a week with only the final', Object.values(awards('Skips', 6)).join(''), '');

// --- Places: a 3rd place that was won in a game that doesn't count is a semifinal loss, like 4th place ---
const season = lg => hub.seasons[`${lg}||${SEASON}`], places = lg => Object.fromEntries(season(lg).ranked.map(t => [t.owner, t.placement]));
check('a 3rd place that counts stays', [places('Counts').C, season('Counts').third], [PODIUM.C, 'C']);
check('one that doesn\'t count is gone', [places('Skips'), season('Skips').third ?? null], [{ A: PODIUM.A, B: PODIUM.B, C: 'Regular Season', D: 'Regular Season', E: 'Regular Season', F: 'Regular Season', G: 'Regular Season', H: 'Regular Season' }, null]);
check('4th place goes with it', [places('Auction'), season('Auction').third ?? null], [{ A: PODIUM.A, B: PODIUM.B, C: 'Made Playoffs', D: 'Made Playoffs', E: 'Made Playoffs', F: 'Made Playoffs', G: 'Missed Playoffs', H: 'Missed Playoffs' }, null]);
check('they still made the playoffs', ['Skips', 'Auction'].map(lg => season(lg).ranked.filter(t => t.madePlayoffs).map(t => t.owner).join('')), ['ABCDEF', 'ABCDEF']);
check('how their season ended', ['Counts', 'Skips', 'Auction'].map(lg => ['C', 'D'].map(o => ctx.teamFinish(season(lg), o).text)),
  [['🥉 3rd place', '4th place'], ['Lost in the semifinals', 'Lost in the semifinals'], ['Lost in the semifinals', 'Lost in the semifinals']]);

// --- Starts in the trade grades, the rookie hit rates and the Player Journey. The weeks on a roster all stay ---
const PLAYED = { Counts: { 4: 'CDEF', 5: 'ABCD', 6: 'ABCD' }, Skips: { 4: 'CDEF', 5: 'ABCD', 6: 'AB' } };
const passer = (week, o) => scoreOf(week, o) - extraIn(week, o)[1];
['Counts', 'Skips'].forEach(lg => {
  const idx = ctx.tradeStartsIndex(lg), key = 'E||n:trade bait';
  check(`${lg}: starts after a trade`, [idx.starts[key].map(w => w.pts), idx.seen[key].length, idx.ownerWeeks.E.length], [[12], 3, 6]);
  const counted = weeks.flatMap(w => [...(PLAYED[lg][w] || 'ABCDEFGH')].map(o => passer(w, o)));
  check(`${lg}: replacement level for a trade`, idx.repl[`${SEASON}|QB`].toFixed(2), ctx.percentileOf(counted, 0.25).toFixed(2));
});
check('starts of a rookie class', ctx.rookieHitPicks().map(p => [p.league, p.name, p.starts]).sort(), [['Counts', 'Day Off', 0], ['Counts', 'Fill In', 3], ['Counts', 'Trade Bait', 1], ['Skips', 'Day Off', 0], ['Skips', 'Fill In', 2], ['Skips', 'Trade Bait', 1]]);
const journeyTotals = vm.runInContext('journeyTotals', ctx); // a const, so not on ctx
const journey = (name, lg, owner) => {
  const e = ctx.buildJourneyIndex()[name], s = e.starts[`${lg}||${SEASON}||${owner}`], t = journeyTotals(ctx.journeyWeeks(e).filter(w => w.league === lg && w.who === owner));
  return { starts: s.starts, pts: s.pts, weeks: s.weeks, page: [t.starts, t.pts, t.bench, t.best && t.best.week] };
};
check('Player Journey: only games that count', [journey('fill in', 'Counts', 'C'), journey('fill in', 'Skips', 'C')],
  [{ starts: 3, pts: 30, weeks: 3, page: [3, 30, 0, 4] }, { starts: 2, pts: 20, weeks: 3, page: [2, 20, 0, 4] }]);
check('Player Journey: a start or a week on the bench of a team that was out', [journey('g passer', 'Counts', 'G'), journey('g bench', 'Counts', 'G')],
  [{ starts: 3, pts: 235, weeks: 6, page: [3, 235, 0, 1] }, { starts: 0, pts: 0, weeks: 6, page: [0, 0, 3, null] }]);
check('Player Journey: a start in a bye week', journey('day off', 'Counts', 'A'), { starts: 0, pts: 0, weeks: 1, page: [0, 0, 0, null] });

// --- Matchups and the Title Race: averages, win odds and records of the season ---
ctx.buildMatchupGames();
const inPlay = (lg, owner) => { const { table, allScores } = ctx.seasonTable(lg, String(SEASON)), t = table[owner]; return [t.w, t.l, t.scores, allScores.length]; };
check('Matchups: a season without its consolation games', [inPlay('Counts', 'C'), inPlay('Skips', 'C'), inPlay('Counts', 'G')],
  [[4, 2, [105, 104, 99, 106, 107, 108], 36], [3, 2, [105, 104, 99, 106, 107], 34], [0, 3, [85, 82, 83], 36]]);
const cards = (week, owner) => vm.runInContext('matchupGames', ctx).filter(g => g.season === String(SEASON) && g.week === week && [g.o1, g.o2].includes(owner)).map(g => ctx.matchupView(g, owner));
const says = list => ctx.managerGamesText(list).replace(/<[^>]+>/g, '');
check('Matchups: a manager\'s week', [says(cards(6, 'C')), says(cards(6, 'G')), says(cards(6, 'B'))],
  ['1 third-place game and 2 consolation games. Went 1-0. Consolation games don\'t count.', '3 consolation games. Consolation games don\'t count.', '3 title games. Went 3-0.']);
check('Matchups: no nail-biter in a consolation game', [cards(6, 'F').map(m => m.nail), cards(6, 'B').map(m => m.nail)], [[false, false, false], [true, true, true]]);
const story = (a, b) => ctx.matchupStory(a, b, { league: 'Counts', season: String(SEASON) }, ctx.pairGames(a, b));
check('Matchups: two teams that never really met', [story('G', 'H'), story('B', 'E')], ['G and H have only met in consolation games.', 'B and E have never played each other.']);
let race = null;
ctx.titleRaceOdds = input => { race = input; return []; };
check('Title Race: averages without consolation games', ['Counts', 'Skips'].map(lg => { ctx.titleRace(lg, SEASON, 10); return race.later.map(g => g.week); }), [[4, 4, 5, 5, 6, 6], [4, 4, 5, 5, 6]]);

// --- A rivalry, a team's season and a single game: consolation games are named, but not counted ---
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const has = (name, got, ...parts) => parts.forEach(part => { if (part instanceof RegExp ? !part.test(got) : !got.includes(part)) failures.push(`${name}: no ${part} in "${got}"`); });
ctx.searchIndex = () => ({ managers: Object.fromEntries(TEAMS.map(o => [o, { now: new Set(['Live']), seasons: [SEASON, SEASON + 1] }])) }); // the real one reads the page's menu
const hero = (a, b) => text(ctx.rivalryHeroHtml(a, b, ctx.pairGames(a, b)));
has('a rivalry of consolation games', hero('G', 'H'), 'G and H have only met in consolation games');
has('a rivalry with some', hero('C', 'D'), 'C won their only game that counts', '1 game in Counts in 2025. 2 consolation games left out.');
check('a rivalry without any says nothing about them', /onsolation/.test(hero('B', 'C')), false);
check('the next game of a rivalry says what it is for', [['A', 'B'], ['C', 'D'], ['G', 'E']].map(([a, b]) => ctx.rivalryNext(a, b).text), ['Live, championship', 'Live, 3rd place game', 'Live, consolation game']);
let panel = null;
ctx.openPanel = view => { panel = view; };
ctx.openTeam('Counts', SEASON, 'G');
has('a team\'s season lists every game', text(panel.body), 'Record 0-3', /Wk 4 H Consolation game, doesn't count 240\.0 – 20\.0 – Wk 6 E Consolation game, doesn't count 230\.0 – 10\.0 –/);
const upNext = o => { ctx.openTeam('Live', SEASON + 1, o); return text(panel.body).match(/Wk 6 .*? Up next/)[0]; };
check('a team\'s next game says what it is for', ['B', 'D', 'G'].map(upNext), ['Wk 6 A Championship Up next', 'Wk 6 C 3rd place game Up next', 'Wk 6 E Consolation game, doesn\'t count Up next']);
ctx.openGame('Counts', SEASON, 4, 'G');
has('a consolation game', `${panel.title} ${text(panel.sub)} ${text(panel.body)}`, 'G vs H', 'Week 4 · Consolation game, doesn\'t count', 'Hot Hand', 'G and H have only met in consolation games.');
ctx.openGame('Skips', SEASON, 6, 'C');
has('a 3rd place game that doesn\'t count', `${text(panel.sub)} ${text(panel.body)}`, 'Week 6 · Consolation game, doesn\'t count', 'C won their only game that counts.');
ctx.openGame('Counts', SEASON, 6, 'C');
has('a 3rd place game that counts', `${text(panel.sub)} ${text(panel.body)}`, 'Week 6 · 3rd place');

// --- Player Journey: a player who only ever started in consolation games or in a bye didn't score for anyone ---
const asStarter = name => text(ctx.journeyPlayerHtml(ctx.buildJourneyIndex()[name])).match(/Points as a starter (.*?) League by league/)[1];
check('Player Journey: points as a starter', ['hot hand', 'day off', 'g bench', 'fill in'].map(n => asStarter(n).replace(/ (Best week|Not on a team).*/, '')), ['– only in weeks that don\'t count', '– only in weeks that don\'t count', '– never started', '50.0 in 5 starts']);

// --- Season Review: a week that is opened lists its consolation games below the ones that count ---
const reviewWeek = (lg, week) => text(ctx.reviewWeekHtml(season(lg), week)).replace(/ All Week.*/, '');
check('Season Review: a week with a consolation game', reviewWeek('Counts', 4), 'C beat F (quarterfinal) 106.00 – 88.00 D beat E (quarterfinal) 103.00 – 94.00 This consolation game doesn\'t count: G beat H 240.00 – 20.00');
check('Season Review: the 3rd place game where it doesn\'t count', reviewWeek('Skips', 6), 'B beat A (final) 115.00 – 114.00 These consolation games don\'t count: G beat E 230.00 – 10.00 C beat D 108.00 – 93.00 F beat H 12.00 – 11.00');
check('Season Review: a week of the regular season', /onsolation/.test(reviewWeek('Counts', 1)), false);

// --- High Scores & Bench: every finished week, with the teams it counts for ---
const benchWeeks = lg => ctx.seasonWeeks(lg).weeks.map(list => `Wk ${list[0].weekNum} ${list.map(t => t.owner).join('')}`);
check('High Scores: the teams of every week', [benchWeeks('Counts'), benchWeeks('Skips')],
  [['Wk 1 ABCDEFGH', 'Wk 2 ABCDEFGH', 'Wk 3 ABCDEFGH', 'Wk 4 CDEF', 'Wk 5 ABCD', 'Wk 6 ABCD'], ['Wk 1 ABCDEFGH', 'Wk 2 ABCDEFGH', 'Wk 3 ABCDEFGH', 'Wk 4 CDEF', 'Wk 5 ABCD', 'Wk 6 AB']]);

// --- Podcast show notes: a consolation game is no game to watch, wherever it is in the schedule ---
const watch = () => ctx.leagueShowNotes('Live', SEASON + 1, 5, { values: {}, season: SEASON + 1 }).find(l => l.includes('Game to watch')).match(/Week 6: (.*?)\./)[1];
const inOrder = watch();
vm.runInContext('matchupGames.reverse()', ctx);
check('show notes: the game to watch', [inOrder, watch()], ['B vs A', 'C vs D']);
vm.runInContext('matchupGames.reverse()', ctx);

// --- Coaches, MVPs and Season Wrapped: a team's bye week is no part of its season ---
const iq = lg => Object.fromEntries(ctx.lineupIqRows(lg, SEASON).map(r => [r.owner, [r.weeks, r.perfect]]));
check('Lineup IQ: weeks and perfect weeks', [iq('Counts'), iq('Skips')].map(x => [x.A, x.C, x.G]), [[[5, 0], [6, 0], [3, 0]], [[5, 0], [5, 0], [3, 0]]]);
const wrapped = ctx.wrappedMoments(ctx.wrappedData('A', SEASON)).good.find(m => m.label === 'Best week');
check('Season Wrapped: the best week', [wrapped.value, wrapped.detail], ['120.00 points', 'Week 1 against H in Counts']);

// --- The rule in words, and what the Trash Talk Bot reads: the rule, and which games to come are consolation games ---
check('the rule in words', [undefined, 'Counts', 'Skips'].map(lg => ctx.consolationRule(lg)), ['Consolation games never count. 3rd place games only count in Counts and Live.',
  'Consolation games never count, but the 3rd place game does.', 'Consolation games never count, and neither does the 3rd place game.']);
has('Hall of Records explains it', text(ctx.recordRulesHtml({ games: hub.games, all: true })), ctx.consolationRule());
check('Trash Talk Bot: all-time head-to-head', ctx.chatHeadToHeadLines().filter(l => /^[CEG]:/.test(l)), ['C: vs F 8-0 (PO 4-0) last 2026 [4 leagues]; vs E 4-0 last 2026 [4 leagues]; vs D 1-0 (PO 1-0) last 2025', 'E: vs H 4-0 last 2026 [4 leagues]']);
check('Trash Talk Bot: the games to come', ctx.chatNextWeekLines(5).filter(l => / vs /.test(l)).map(l => l.trim().split(':')[0]),
  ['B (3-0) vs A (3-0), championship', 'C (2-1) vs D (2-1), 3rd place game', 'G (0-3) vs E (1-2), consolation game that counts for nothing', 'F (1-2) vs H (0-3), consolation game that counts for nothing']);
const live = { name: 'Live', id: '1' }, rosters = Object.fromEntries(TEAMS.map((o, i) => [i + 1, o]));
ctx.liveSnapshot = async () => ({ sleeper: { 1: { labels: rosters, matchups: [[1, 1], [1, 2], [2, 7], [2, 5]].map(([matchup_id, roster_id]) => ({ matchup_id, roster_id, points: 0 })) } } });
ctx.loadLiveLeague = async () => {};
const rounds = async lines => (await lines).split('\n').map(l => l.match(/^\[(.+?)\]/)).filter(Boolean).map(m => m[1]);
check('Trash Talk Bot: the games of this week', [await rounds(ctx.getLeagueLiveText(live, String(SEASON + 1), 6, {}, {})), await rounds(ctx.getFleaLiveText(live, String(SEASON + 1), 6))],
  [['championship', 'consolation game that counts for nothing'], ['championship', '3rd place game', 'consolation game that counts for nothing', 'consolation game that counts for nothing']]);

if (failures.length) { console.error('consolation games FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('consolation games passed');
