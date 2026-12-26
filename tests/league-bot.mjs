// The league bot's recap, Gazette and previews leave out consolation games (workers/league-bot). Sleeper, Fleaflicker,
// Claude and the bot's storage are stand-ins; the rest is the real worker, called the way /run calls it.
// Four made-up leagues play the same season: in "Counts" and "Flea" (Fleaflicker) the 3rd place game counts, in "Skips"
// and "Seven" (seven playoff teams) it doesn't. The loudest scores are all in consolation games.
// At the end: the bot starts the site's data update (a workflow on GitHub) at the right Central times.
// Run with: npm run test:bot   (also part of npm run test:page)
import { registerHooks } from 'node:module';

const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}:\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};

// What the bot writes to its log: only the error this test provokes
const log = console.log, logged = [];
console.log = text => logged.push(String(text).split('\n')[0]);

// --- Claude: remembers what it was asked and always writes the same article ---
globalThis.prompts = [];
const SDK = `export default class {
  static AuthenticationError = class extends Error {};
  static PermissionDeniedError = class extends Error {};
  constructor({ fetch }) {
    this.beta = { messages: { create: async body => {
      await fetch('https://claude/');
      prompts.push(body.messages[0].content);
      return { content: [{ type: 'text', text: 'A story' }] };
    } } };
  }
}`;
registerHooks({ resolve: (name, context, next) => (name === '@anthropic-ai/sdk' ? { url: `data:text/javascript,${encodeURIComponent(SDK)}`, shortCircuit: true } : next(name, context)) });
const { default: bot } = await import('../workers/league-bot/src/index.js');

// --- The season: playoffs in Weeks 15 to 17. A and B have a first-round bye ---
const SEASON = 2026;
const GAMES = {
  13: [['A', 120, 80, 'H'], ['B', 110, 85, 'G'], ['C', 105, 90, 'F'], ['D', 100, 95, 'E']],
  14: [['A', 118, 82, 'G'], ['B', 112, 84, 'H'], ['C', 104, 96, 'E'], ['D', 101, 91, 'F']],
  15: [['C', 106, 88, 'F'], ['D', 103, 94, 'E'], ['G', 240, 20, 'H']],                     // quarterfinals; G-H: consolation
  16: [['A', 117, 102, 'D'], ['B', 113, 107, 'C'], ['E', 250, 215, 'F']],                  // semifinals; E-F: 5th place
  17: [['B', 115, 114, 'A'], ['C', 108, 93, 'D'], ['G', 230, 10, 'E'], ['F', 12, 11, 'H']], // final, 3rd place, consolation
  18: [['G', 140, 130, 'H']]                                                               // the season is over
};
// Seven playoff teams: only A has a bye, so three teams lose in Week 15 and two of them (E, F) play on
const SEVEN = {
  15: [['B', 109, 87, 'G'], ['C', 106, 88, 'F'], ['D', 103, 94, 'E']],
  16: [['A', 117, 102, 'D'], ['B', 113, 107, 'C'], ['E', 250, 215, 'F']],
  17: [['B', 115, 114, 'A'], ['C', 208, 93, 'D'], ['G', 230, 10, 'E'], ['F', 12, 11, 'H']]
};
const TEAMS = [...'ABCDEFGH'], idOf = team => TEAMS.indexOf(team) + 1;

// Sleeper's winners bracket: r round, m game, t1/t2 roster ids, w/l once a game is over, t1_from/t2_from the game a team
// comes from, p the place a game decides. The 5th place game has no p in the seven-team bracket
const BRACKET = [
  { r: 1, m: 1, t1: 'C', t2: 'F' }, { r: 1, m: 2, t1: 'D', t2: 'E' },
  { r: 2, m: 3, t1: 'A', t2_from: { w: 2 } }, { r: 2, m: 4, t1: 'B', t2_from: { w: 1 } }, { r: 2, m: 5, t1_from: { l: 2 }, t2_from: { l: 1 }, p: 5 },
  { r: 3, m: 6, t1_from: { w: 4 }, t2_from: { w: 3 }, p: 1 }, { r: 3, m: 7, t1_from: { l: 4 }, t2_from: { l: 3 }, p: 3 }
];
const BRACKET_7 = [
  { r: 1, m: 1, t1: 'B', t2: 'G' }, { r: 1, m: 2, t1: 'C', t2: 'F' }, { r: 1, m: 3, t1: 'D', t2: 'E' },
  { r: 2, m: 4, t1: 'A', t2_from: { w: 3 } }, { r: 2, m: 5, t1_from: { w: 1 }, t2_from: { w: 2 } }, { r: 2, m: 6, t1_from: { l: 3 }, t2_from: { l: 2 } },
  { r: 3, m: 7, t1_from: { w: 5 }, t2_from: { w: 4 }, p: 1 }, { r: 3, m: 8, t1_from: { l: 5 }, t2_from: { l: 4 }, p: 3 }, { r: 3, m: 9, t1_from: { l: 1 }, t2_from: { w: 6 }, p: 5 }
];

const LEAGUES = [
  { name: 'Counts', id: '1', platform: 'sleeper', playoff_start_week: { 2015: 14, 2021: 15 }, playoff_teams: 6, third_place_game: true },
  { name: 'Skips', id: '2', platform: 'sleeper', playoff_start_week: { 2015: 15 }, playoff_teams: 6, third_place_game: false },
  { name: 'Seven', id: '3', platform: 'sleeper', playoff_start_week: { 2015: 15 }, playoff_teams: 7, third_place_game: false },
  { name: 'Flea', id: '4', platform: 'fleaflicker', playoff_start_week: { 2015: 15 }, playoff_teams: 6, third_place_game: true }
];

// What the leagues' sites show at one moment. played: the last week with scores, state: Sleeper's current week (it moves
// on a day or so after the games), brackets: how far the bracket is filled in, change: other scores for one week
let now;
const at = (played, state = played, more = {}) => { now = { played, state, bracket: played, change: {}, ...more }; };
const gamesIn = (league, week) => {
  const games = now.change[week] || (league === 'Seven' && SEVEN[week]) || GAMES[week] || [];
  return games.map(([a, as, bs, b]) => (week <= now.played ? { a, as, b, bs } : { a, as: 0, b, bs: 0 }));
};
const bracketOf = league => {
  if (now.noBracket) return [];
  const out = (league === 'Seven' ? BRACKET_7 : BRACKET).map(g => ({ t1: null, t2: null, w: null, l: null, ...g }));
  const from = f => (f ? out.find(g => g.m === (f.w || f.l))[f.w ? 'w' : 'l'] : null);
  out.forEach(g => {
    g.t1 ||= from(g.t1_from);
    g.t2 ||= from(g.t2_from);
    const week = 14 + g.r, game = week <= now.bracket && gamesIn(league, week).find(x => [x.a, x.b].includes(g.t1) && [x.a, x.b].includes(g.t2));
    if (game) [g.w, g.l] = game.as > game.bs ? [game.a, game.b] : [game.b, game.a];
  });
  return out.map(g => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, TEAMS.includes(v) ? idOf(v) : v])));
};

// Regular season wins and points: A averages 108, B 107 and so on
const record = i => [Math.min(now.played, 14) - i, Math.min(now.played, 14) * (108 - i)];

let asked = [], repo = {}; // repo: the files in the repository on GitHub
const SLEEPER = {
  users: () => TEAMS.map(t => ({ user_id: t, display_name: t, metadata: {} })),
  rosters: () => TEAMS.map((t, i) => ({ roster_id: idOf(t), owner_id: t, settings: { wins: record(i)[0], losses: i, fpts: record(i)[1] } })),
  winners_bracket: bracketOf,
  // Teams without a game that week have no matchup_id
  matchups: (league, week) => TEAMS.map(t => {
    const games = gamesIn(league, week), i = games.findIndex(g => [g.a, g.b].includes(t));
    return { roster_id: idOf(t), matchup_id: i < 0 ? null : i + 1, points: i < 0 ? 77 : games[i][games[i].a === t ? 'as' : 'bs'] };
  })
};
// Fleaflicker marks its consolation bracket, but a 5th place game is only marked as a playoff game here
const fleaGame = (g, week) => {
  const pair = g.a + g.b, consolation = week > 14 && /[GH]/.test(pair);
  return {
    home: { id: idOf(g.a), name: g.a }, away: { id: idOf(g.b), name: g.b }, homeScore: { score: { value: g.as } }, awayScore: { score: { value: g.bs } },
    ...(week > 14 && !consolation ? { isPlayoffs: true } : {}), ...(consolation ? { isConsolation: true } : {}),
    ...(week === 17 && pair === 'BA' ? { isChampionshipGame: true } : {}), ...(week === 17 && pair === 'CD' ? { isThirdPlaceGame: true } : {})
  };
};
globalThis.fetch = async url => {
  const u = new URL(url), json = body => new Response(JSON.stringify(body));
  asked.push(u.pathname + u.search);
  if (u.host === 'claude') return json({});
  if (u.host === 'raw.githubusercontent.com') return u.pathname in repo ? json(repo[u.pathname]) : new Response('404: Not Found', { status: 404 });
  if (u.pathname === `/schedule/nfl/regular/${SEASON}`) return json([15, 16, 17].map(week => ({ week, away: 'GB', home: 'CHI', status: week <= (now.over ?? now.played) ? 'complete' : 'in_game' })));
  if (u.pathname === '/v1/state/nfl') return json({ season: String(SEASON), week: now.state, season_type: now.type || 'regular' });
  const [, id, what, week] = u.pathname.match(/^\/v1\/league\/(\d+)\/(\w+)(?:\/(\d+))?$/) || [];
  if (what) return json(SLEEPER[what](id === '3' ? 'Seven' : '', Number(week)));
  if (u.pathname === '/api/FetchLeagueScoreboard') {
    const wk = Number(u.searchParams.get('scoring_period'));
    return json({ games: gamesIn('Flea', wk).map(g => fleaGame(g, wk)) });
  }
  if (u.pathname === '/api/FetchLeagueStandings') return json({ divisions: [{ teams: TEAMS.map((t, i) => ({ name: t, pointsFor: { value: record(i)[1] }, recordOverall: { wins: record(i)[0], losses: i } })) }] });
  throw new Error(`unexpected request: ${url}`);
};

// --- The bot's storage and one run of a job ---
let kv = new Map();
const ttl = new Map();
const BOT_KV = {
  get: async (key, type) => (kv.has(key) ? (type === 'json' ? JSON.parse(kv.get(key)) : kv.get(key)) : null),
  put: async (key, value, { expirationTtl } = {}) => { kv.set(key, value); ttl.set(key, expirationTtl); },
  delete: async key => { kv.delete(key); }
};
const run = async (query, only = '', leagues = LEAGUES) => {
  asked = [];
  globalThis.prompts.length = 0;
  const env = { LEAGUES: JSON.stringify(leagues), SITE_URL: 'https://site/', CHAT_POSTING: 'off', ADMIN_KEY: 'k', ANTHROPIC_API_KEY: 'a', BOT_KV };
  const r = await bot.fetch(new Request(`https://bot/run?${query}${only && `&league=${only}`}`, { headers: { 'X-Admin-Key': 'k' } }), env);
  return r.json();
};
// The recap's lines between its title and its link
const recap = async league => {
  const { messages, notes } = await run('job=recap&dry=1', league);
  return messages.length ? messages[0].split('\n').slice(0, -1) : notes;
};

// --- Weekly recap ---
at(14);
check('a regular season week counts every game', await recap('Counts'), ['📰 **Counts • Week 14 Recap**', '🥊 High Score Belt: A (118.00)', '🚽 Toilet Bowl: G (82.00)',
  '🚜 Biggest Blowout: A over G, 118.00–82.00', '😰 Nail-Biter: C over E by 8.00']);
check('a regular season week needs no bracket', asked.filter(u => u.includes('bracket')), []);
// A team under 20 points had stopped setting a lineup, so beating it is no blowout. G has 0 and then everyone who loses
at(14, 14, { change: { 14: [['A', 118, 0, 'G'], ['B', 112, 84, 'H'], ['C', 104, 96, 'E'], ['D', 101, 91, 'F']] } });
check('no blowout over a team without a lineup', (await recap('Counts'))[3], '🚜 Biggest Blowout: B over H, 112.00–84.00');
at(14, 14, { change: { 14: [['A', 118, 0, 'G'], ['B', 112, 19.5, 'H']] } });
check('and no line when there was no other win', (await recap('Counts')).map(l => l.split(':')[0]).slice(1), ['🥊 High Score Belt', '🚽 Toilet Bowl', '😰 Nail-Biter']);

at(15);
const QUARTERFINALS = ['🥊 High Score Belt: C (106.00)', '🚽 Toilet Bowl: F (88.00)', '🚜 Biggest Blowout: C over F, 106.00–88.00', '😰 Nail-Biter: D over E by 9.00'];
for (const league of ['Counts', 'Skips', 'Flea']) check(`${league}: quarterfinals only`, await recap(league), [`📰 **${league} • Week 15 Recap**`, ...QUARTERFINALS]);
check('Seven: three first-round games', (await recap('Seven')).slice(1), ['🥊 High Score Belt: B (109.00)', '🚽 Toilet Bowl: G (87.00)', '🚜 Biggest Blowout: B over G, 109.00–87.00', '😰 Nail-Biter: D over E by 9.00']);

at(16);
const SEMIFINALS = ['🥊 High Score Belt: A (117.00)', '🚽 Toilet Bowl: D (102.00)', '🚜 Biggest Blowout: A over D, 117.00–102.00', '😰 Nail-Biter: B over C by 6.00'];
for (const { name } of LEAGUES) check(`${name}: semifinals without the 5th place game`, await recap(name), [`📰 **${name} • Week 16 Recap**`, ...SEMIFINALS]);

at(17);
const CHAMPION = '🏆 Champion: B beat A 115.00–114.00 in the final';
for (const league of ['Counts', 'Flea']) check(`${league}: the final and the 3rd place game`, await recap(league), [`📰 **${league} • Week 17 Recap**`, CHAMPION,
  '🥊 High Score Belt: B (115.00)', '🚽 Toilet Bowl: D (93.00)', '🚜 Biggest Blowout: C over D, 108.00–93.00', '😰 Nail-Biter: B over A by 1.00', '🥷 Robbed: A scored 114.00 (2nd-most) and still lost',
  '🍀 Lucky Win: C won with just 108.00']);
for (const league of ['Skips', 'Seven']) check(`${league}: one game that counts gives no weekly awards`, await recap(league), [`📰 **${league} • Week 17 Recap**`, CHAMPION]);

// --- The week after: Sleeper has moved on, and may not have filled in the next round yet ---
for (const [text, bracket] of [['is known', 15], ['isn\'t known yet', 14]]) {
  at(15, 16, { bracket });
  for (const { name } of LEAGUES) check(`${name}: still recaps Week 15 when the next round ${text}`, (await recap(name))[0], `📰 **${name} • Week 15 Recap**`);
}
at(18);
for (const { name } of LEAGUES) check(`${name}: nothing counts after the final, so Week 17 is the last recap`, (await recap(name))[0], `📰 **${name} • Week 17 Recap**`);
at(18, 19);
check('no recap two weeks after the final', (await run('job=recap&dry=1')).messages, []);

// --- Gazette ---
const gazette = async league => (await run('job=gazette&dry=1', league)).notes.concat(globalThis.prompts);
const story = (league, week, scores, awards, note = '') => `League: ${league}\nSeason ${SEASON}, Week ${week}\n\nFinal scores:\n${scores.join('\n')}${note}\n\nWeekly awards:\n${awards.join('\n')}\n\n`;
const told = ([note, prompt = '']) => [note, prompt.split('This week\'s angle')[0]];
const PLAYOFFS = '\n\nThis is a playoff week. Only the games that count are listed, so leave everyone else out.';
at(14);
check('Gazette in the regular season', told(await gazette('Counts')), ['Counts: written (dry run)', story('Counts', 14, ['A 118.00 – 82.00 G', 'B 112.00 – 84.00 H', 'C 104.00 – 96.00 E', 'D 101.00 – 91.00 F'],
  ['🥊 High Score Belt: A (118.00)', '🚽 Toilet Bowl: G (82.00)', '🚜 Biggest Blowout: A over G, 118.00–82.00', '😰 Nail-Biter: C over E by 8.00'])]);
at(15);
check('Gazette on the quarterfinals', told(await gazette('Counts')), ['Counts: written (dry run)', story('Counts', 15, ['Quarterfinal: C 106.00 – 88.00 F', 'Quarterfinal: D 103.00 – 94.00 E'], QUARTERFINALS, PLAYOFFS)]);
at(17);
check('Gazette on the final, with a 3rd place game', told(await gazette('Flea'))[1].split('\n').slice(4, 6), ['Championship: B 115.00 – 114.00 A', '3rd place game: C 108.00 – 93.00 D']);
check('Gazette on the final, without one', told(await gazette('Skips')), ['Skips: written (dry run)', story('Skips', 17, ['Championship: A 114.00 – 115.00 B'], [CHAMPION], PLAYOFFS)]);

// Teams that are out often stop setting a lineup: only a game that counts can hold up the Gazette
at(15, 15, { change: { 15: [['C', 106, 88, 'F'], ['D', 103, 94, 'E'], ['G', 0, 0, 'H']] } });
for (const league of ['Counts', 'Flea']) check(`${league}: an abandoned consolation game doesn't hold up the Gazette`, (await gazette(league))[0], `${league}: written (dry run)`);
at(15, 15, { change: { 15: [['C', 106, 88, 'F'], ['D', 0, 0, 'E'], ['G', 240, 20, 'H']] } });
for (const league of ['Counts', 'Flea']) check(`${league}: a missing quarterfinal does`, await gazette(league), [`${league}: scores not final yet`]);

// Better no article than one with the wrong awards. The status page says why, for the Gazette Check workflow
at(15, 15, { noBracket: true });
check('no article without a bracket', [(await run('job=gazette', 'Counts')).notes, JSON.parse(kv.get('gazette-status')).leagues.Counts.note], [['Counts: error: week 15: no playoff games found'], 'error: week 15: no playoff games found']);
kv = new Map();

// An article that is already out. This one is from before consolation games were left out, so it has all three games
at(15, 16);
kv.set(`gazette:Counts:${SEASON}`, JSON.stringify([{ week: 14, text: 'Week 14' }, { week: 15, text: 'Old story', board: 'C 106.00 – 88.00 F|D 103.00 – 94.00 E|G 240.00 – 20.00 H' }]));
const byHand = async query => [...(await run(`job=gazette&week=15${query}`, 'Counts')).notes, ...JSON.parse(kv.get(`gazette:Counts:${SEASON}`)).map(a => a.text), prompts.length];
check('a week run by hand leaves its article alone', await byHand(''), ['Counts: week 15 already written', 'Week 14', 'Old story', 0]);
check('with rewrite=1 a dry run saves nothing', await byHand('&rewrite=1&dry=1'), ['Counts: week 15: written (dry run)', 'Week 14', 'Old story', 1]);
check('with rewrite=1 the week gets a new article', await byHand('&rewrite=1'), ['Counts: week 15: written and posted', 'Week 14', 'A story', 1]);
check('from the games that count', told(['', ...prompts])[1], story('Counts', 15, ['Quarterfinal: C 106.00 – 88.00 F', 'Quarterfinal: D 103.00 – 94.00 E'], QUARTERFINALS, PLAYOFFS));
check('and only once', await byHand('&rewrite=1'), ['Counts: week 15 already written from these games', 'Week 14', 'A story', 0]);
kv = new Map();

// --- Previews ---
const preview = async league => ((await run('job=previews&dry=1', league)).messages[0] || '').split('\n');
at(13, 14);
check('previews in the regular season', (await preview('Counts'))[1], '• A (108.0 avg) vs G (102.0 avg) → **A** 57%');
at(15, 16);
for (const { name } of LEAGUES) check(`${name}: previews of the semifinals`, await preview(name), [`🔮 **${name} • Week 16 Preview**`,
  '• Semifinal: A (108.0 avg) vs D (105.0 avg) → **A** 54%', '• Semifinal: B (107.0 avg) vs C (106.0 avg) → **B** 51%']);
at(15, 16, { bracket: 14 });
check('no preview before the pairings are known', await preview('Seven'), ['']);

// --- Cloudflare's free plan allows 50 requests a run ---
const seven = [...LEAGUES, ...['5', '6', '7'].map(id => ({ ...LEAGUES[0], id, name: `Counts ${id}` }))]; // as many as in leagues.json
at(16, 17);
for (const job of ['recap', 'previews', 'gazette']) check(`${job}: seven leagues fit in one run`, (await run(`job=${job}`, '', seven)).requests <= 50, true);
check('and each of them has its Gazette', Object.values(JSON.parse(kv.get('gazette-status')).leagues).map(s => `${s.week} ${s.note}`), seven.map(() => '16 written'));

// --- Claude's articles come from the repository; the bot takes them over and writes only what is missing on Tuesday at 5pm ---
kv = new Map();
at(16, 17);
const FILE = `/o/r/main/gazette/${SEASON}-week-16.json`, SHA = 'a'.repeat(40);
const BOARD = 'Semifinal: A 117.00 – 102.00 D|Semifinal: B 113.00 – 107.00 C';
const env = { LEAGUES: JSON.stringify(LEAGUES), SITE_URL: 'https://site/', CHAT_POSTING: 'off', ADMIN_KEY: 'k', ANTHROPIC_API_KEY: 'a', SYNC_REPO: 'o/r', BOT_KV };
const visit = async path => (await bot.fetch(new Request(`https://bot${path}`, { headers: { 'X-Admin-Key': 'k' } }), env)).json();
const slot = async when => { prompts.length = 0; await bot.scheduled({ scheduledTime: Date.parse(when) }, env); return prompts.length; };
const stands = async () => Object.values((await visit('/gazette-status')).leagues).map(s => (s.ok ? s.note : s.note.replace(/ \(.*/, '')));
const issue = async league => (await visit(`/gazette?league=${league}&season=${SEASON}`)).map(a => [a.week, a.text, a.by]);
const NOT_YET = 'week 16: no article in the repository yet';

check('the brief names the leagues', await visit('/gazette-brief'), { leagues: LEAGUES.map(l => l.name) });
kv.set(`gazette:Skips:${SEASON}`, JSON.stringify([{ week: 16, text: 'Skips 16' }]));
kv.set(`gazette:Counts:${SEASON}`, JSON.stringify([{ week: 13, text: 'Counts 13' }, { week: 14, text: 'Counts 14' }, { week: 15, text: 'Counts 15' }]));
const brief = await visit('/gazette-brief?league=Counts');
check('the brief has the week, its scores and what must not be repeated', [brief.week, brief.final, brief.written, brief.board, brief.earlier],
  [16, true, false, BOARD, ['Skips, week 16:\nSkips 16', 'Counts, week 14:\nCounts 14', 'Counts, week 15:\nCounts 15']]);
prompts.length = 0;
await visit('/run?job=gazette&dry=1&league=Counts');
check('and the prompt the bot itself uses', prompts, [`${brief.prompt}\n\n${brief.avoid}\n\n${brief.earlier.join('\n\n---\n\n')}`]);
at(16, 17, { change: { 16: [['A', 117, 102, 'D'], ['B', 0, 0, 'C']] } });
check('the brief says which game is still open', await visit('/gazette-brief?league=Counts'), { league: 'Counts', season: SEASON, week: 16, final: false, written: false, noPoints: ['B – C'], toPlay: [] });
at(16, 16, { over: 15 });
check('a week whose NFL games aren\'t over isn\'t final, whatever has points', await visit('/gazette-brief?league=Counts'), { league: 'Counts', season: SEASON, week: 16, final: false, written: false, noPoints: [], toPlay: ['GB-CHI'] });
at(18, 19);
check('and that nothing is due after the season', await visit('/gazette-brief?league=Counts'), { league: 'Counts', season: SEASON, week: null, final: false, written: false });

kv = new Map();
at(16, 16);
check('on Tuesday morning the bot writes nothing itself', [await slot('2026-12-29T16:30:00Z'), await stands()], [0, Array(4).fill(NOT_YET)]);
const articles = { Counts: { board: BOARD, text: 'From Claude' }, Skips: { board: 'A 1.00 – 2.00 D', text: 'Other scores' }, Seven: { board: BOARD, text: ' ' } };
repo = { [FILE.replace('main', SHA)]: { season: SEASON, week: 16, articles } };
prompts.length = 0;
const taken = await visit(`/run?job=gazette&take=1&ref=${SHA}`);
check('take=1 takes over what fits the final scores', [prompts.length, await stands(), await issue('Counts'), await issue('Skips')],
  [0, ['written', 'week 16: the article in the repository was written from other scores', NOT_YET, NOT_YET], [[16, 'From Claude', 'repository']], []]);
check('and stays under the request limit', taken.requests <= 50, true);
await visit('/run?job=gazette&take=1&ref=../../evil');
check('only a commit counts as ref', asked.filter(p => p.includes('evil')), []);
// The file has reached main, now with a second article that fits. Sleeper's week has moved on since the morning
at(16, 17);
repo = { [FILE]: { season: SEASON, week: 16, articles: { ...articles, Skips: { board: BOARD, text: 'From Claude too' } } } };
check('a later slot takes over a corrected article', [await slot('2026-12-29T19:00:00Z'), await stands()], [0, ['written', 'written', NOT_YET, NOT_YET]]);
check('from 5pm the bot writes what is missing', [await slot('2026-12-29T23:00:00Z'), await stands()], [2, Array(4).fill('written')]);
check('and leaves Claude\'s alone', [await issue('Counts'), await issue('Skips'), await issue('Seven')], [[[16, 'From Claude', 'repository']], [[16, 'From Claude too', 'repository']], [[16, 'A story', 'bot']]]);
check('Wednesday finds everything done', [await slot('2026-12-30T15:00:00Z'), await slot('2026-12-30T18:00:00Z'), await stands()], [0, 0, Array(4).fill('written')]);
// A mark is gone before the next Tuesday, also when that run still sees the Sleeper week of the one before
const marks = [...kv.keys()].filter(k => k.startsWith('gazette-done:Counts')), ends = marks.map(k => new Date(Date.now() + ttl.get(k) * 1000 + 5000));
check('a mark for the week lasts until early on the next Tuesday', [marks, ...ends.map(d => [d.getUTCDay(), d.getUTCHours(), d - Date.now() <= 8 * 24 * 3600e3])], [[16, 17].map(w => `gazette-done:Counts:${SEASON}:${w}`), [2, 11, true], [2, 11, true]]);
delete env.ANTHROPIC_API_KEY;
kv = new Map();
check('without an API key the bot takes over Claude\'s articles all the same', [await slot('2026-12-29T23:00:00Z'), await stands()], [0, ['written', 'written', 'week 16: no ANTHROPIC_API_KEY secret', 'week 16: no ANTHROPIC_API_KEY secret']]);
repo = {};
kv = new Map();

// --- An RSO league has no live feed: its scores are in the repository, as far as they are copied ---
const RSO = { name: 'Rso', id: 'RSO 9', platform: 'rso', playoff_start_week: { 2015: 15 }, playoff_teams: 6, third_place_game: false };
const rows = (...weeks) => weeks.flatMap(w => GAMES[w].filter(g => w < 15 || !/[GH]|EF|FE/.test(g[0] + g[3])).map(([a, as, bs, b], i) => [String(SEASON), `Week ${w}`, String(i + 1), a, as.toFixed(2), b, bs.toFixed(2)]));
const history = (...games) => ({ Rso: [['--- LEAGUE PROFILE ---', '', '', '', '', '', ''], [String(SEASON), 'A', '9-5', '1500.00', 'Made Playoffs', '', ''], ...games, ['2025', 'Week 16', '1', 'Old', '1.00', 'Older', '2.00']] });
const HISTORY = '/o/r/main/rso_history.json';
env.LEAGUES = JSON.stringify([LEAGUES[0], RSO]);
env.ANTHROPIC_API_KEY = 'a';
const rsoBrief = (query = '') => visit(`/gazette-brief?league=Rso${query}`);
at(16, 17);
repo = { [HISTORY]: history(...rows(1 + 12, 14, 15)) };
check('without Week 1 in the file no season is underway', (await rsoBrief()).week, null);
const FIRST = [String(SEASON), 'Week 1', '1', 'A', '100.00', 'B', '90.00'];
repo = { [HISTORY]: history(FIRST, ...rows(13, 14, 15)), [HISTORY.replace('main', SHA)]: history(FIRST, ...rows(13, 14, 15, 16)) };
check('a week that is not copied yet', await rsoBrief(), { league: 'Rso', season: SEASON, week: 16, final: false, written: false, noScores: true });
check('the commit to read the scores from', [(await rsoBrief(`&ref=${SHA}`)).board, (await rsoBrief(`&ref=${SHA}`)).final], [BOARD, true]);
check('an earlier week', (await rsoBrief('&week=15')).board, 'Quarterfinal: C 106.00 – 88.00 F|Quarterfinal: D 103.00 – 94.00 E');
check('the bot waits for the scores', [await slot('2026-12-29T23:00:00Z'), await stands()], [1, ['written', 'week 16: no scores from Reality Sports Online yet']]);
check('and takes an article over with the scores of the same commit', [await visit(`/run?job=gazette&take=1&ref=${SHA}`).then(r => r.notes[1]), await stands()], ['Rso: week 16: no article in the repository yet (the bot writes it Tuesday from 5pm)', ['written', NOT_YET]]);
repo[FILE.replace('main', SHA)] = { season: SEASON, week: 16, articles: { Rso: { board: BOARD, text: 'From Claude' } } };
await visit(`/run?job=gazette&take=1&ref=${SHA}`);
check('here it is', [await issue('Rso'), await stands()], [[[16, 'From Claude', 'repository']], ['written', 'written']]);
at(17, 18);
repo[HISTORY] = history(FIRST, ...rows(13, 14, 15, 16, 17));
check('only the final counts in its last week', (await rsoBrief()).board, 'Championship: B 115.00 – 114.00 A');
at(18, 19);
check('and nothing after it', (await rsoBrief()).week, null);
asked = [];
for (const job of ['recap', 'previews', 'alerts']) await visit(`/run?job=${job}&league=Rso&dry=1`);
check('no recap, previews or trade alerts for it', asked, Array(3).fill('/v1/state/nfl'));
// A tie in the playoffs: nobody won it, so nobody is out yet as far as the scores tell
repo = { [HISTORY]: history(FIRST, [String(SEASON), 'Week 15', '1', 'C', '93.00', 'F', '93.00'], [String(SEASON), 'Week 15', '2', 'D', '94.00', 'E', '67.00'], [String(SEASON), 'Week 16', '1', 'A', '117.00', 'D', '102.00'], [String(SEASON), 'Week 16', '2', 'B', '113.00', 'F', '107.00']) };
at(16, 17);
check('a tie is called one', (await rsoBrief('&week=15')).prompt.includes('Nail-Biter: C and F tied at 93.00'), true);
check('and either team can play on', (await rsoBrief()).board, 'Semifinal: A 117.00 – 102.00 D|Semifinal: B 113.00 – 107.00 F');
// In the NFL's playoffs and preseason Sleeper's week starts again at 1
at(17, 1, { type: 'post' });
kv = new Map();
check('no Week 1 article in January', [await slot('2027-01-19T23:00:00Z'), await stands()], [0, ['no games, nothing due', 'no games, nothing due']]);
at(17, 1, { type: 'pre' });
check('or in August', [await slot('2027-08-17T22:00:00Z'), await stands()], [0, ['no games, nothing due', 'no games, nothing due']]);
repo = {};
kv = new Map();

// --- The site's data update is a workflow on GitHub. GitHub's own timer starts it hours late, so the bot starts it ---
const github = { asked: [], answer: 200 }, upstream = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  if (new URL(url).host !== 'api.github.com') return upstream(url, init);
  github.asked.push([init.method, new URL(url).pathname, init.headers.Authorization, init.body]);
  if (!github.answer) throw new Error('connection lost');
  if (github.answer === 200) return new Response(JSON.stringify({ html_url: 'https://github.com/o/r/actions/runs/1' }));
  return new Response(github.answer === 204 ? null : 'Bad credentials', { status: github.answer });
};
const START = ['POST', '/repos/o/r/actions/workflows/sync_values.yml/dispatches', 'Bearer t', '{"ref":"main"}'];
// One run of the bot's timer at a UTC time. Without leagues its own job asks for nothing but the NFL week
const tick = async (when, more = {}) => {
  github.asked = [];
  asked = [];
  await bot.scheduled({ scheduledTime: Date.parse(when) }, { LEAGUES: '[]', BOT_KV, SYNC_REPO: 'o/r', SYNC_TRIGGER_TOKEN: 't', ...more });
  return github.asked;
};
const syncStatus = async (env = { SYNC_TRIGGER_TOKEN: 't' }) => {
  const text = await (await bot.fetch(new Request('https://bot/sync-status'), { BOT_KV, ...env })).text();
  try { return JSON.parse(text); } catch { return { answer: text }; }
};
kv = new Map();
// The day the bot gets its token, or a morning it was down: an update it could not start on time starts late
check('an update the bot could not start on time starts late that day', await tick('2026-12-25T18:45:00Z'), [START]);
check('once', await tick('2026-12-25T19:00:00Z'), []);
check('8:00am Central on a Saturday in December', await tick('2026-12-26T14:00:00Z'), [START]);
check('the status page says so', await syncStatus(), { token: true, last: { due: '2026-12-26 08:00', at: '2026-12-26T14:00:00.000Z', tries: 1, ok: true, note: 'started', run: 'https://github.com/o/r/actions/runs/1' } });
check('once a morning, and not again later that day', [await tick('2026-12-26T14:15:00Z'), await tick('2026-12-26T21:00:00Z')], [[], []]);
check('not at 7:00am, which is 8:00am in summer time', await tick('2026-12-27T13:00:00Z'), []);
check('8:00am in summer time', await tick('2026-09-15T13:00:00Z'), [START]);
check('January is still the season', await tick('2027-01-31T14:00:00Z'), [START]);
check('from February to August not on a Tuesday, at 8:00am or later', [await tick('2027-07-13T13:00:00Z'), await tick('2027-07-13T20:00:00Z')], [[], []]);
check('but on a Wednesday', await tick('2027-07-14T13:00:00Z'), [START]);
check('and again at 11:15am on a Wednesday', await tick('2027-07-14T16:15:00Z'), [START]);
check('in winter too', await tick('2026-12-23T17:15:00Z'), [START]);
check('not at 11:15am on a Thursday', [await tick('2026-12-24T14:00:00Z'), await tick('2026-12-24T17:15:00Z')], [[START], []]);
check('without a token GitHub is not asked', [await tick('2026-12-28T14:00:00Z', { SYNC_TRIGGER_TOKEN: '' }), (await syncStatus({})).token], [[], false]);
github.answer = 204; // what GitHub answered before it sent the run back
check('an answer without a run counts as started', [await tick('2026-12-28T14:15:00Z'), (await syncStatus()).last], [[START], { due: '2026-12-28 08:00', at: '2026-12-28T14:15:00.000Z', tries: 1, ok: true, note: 'started' }]);
github.answer = 200;
check('a token saved with a space or a line break around it works', await tick('2026-12-30T14:00:00Z', { SYNC_TRIGGER_TOKEN: ' t\n' }), [START]);
// GitHub refuses (the token was deleted) or is down: the bot's own job still runs, and the start is tried again
github.answer = 401;
check('a refused start is tried again a quarter of an hour later', [await tick('2026-12-29T14:00:00Z'), asked, await tick('2026-12-29T14:15:00Z')], [[START], ['/v1/state/nfl'], [START]]);
check('and shows on the status page', (await syncStatus()).last, { due: '2026-12-29 08:00', at: '2026-12-29T14:15:00.000Z', tries: 2, ok: false, note: 'GitHub answered 401: Bad credentials' });
github.answer = 200;
check('until it works', [await tick('2026-12-29T14:30:00Z'), await tick('2026-12-29T14:45:00Z')], [[START], []]);
github.answer = 500;
const tries = [], late = [];
for (const time of ['14:00', '14:15', '14:30', '14:45', '15:00', '22:00']) tries.push((await tick(`2026-12-31T${time}:00Z`)).length);
check('four tries, then the day is left to GitHub\'s own timer', tries, [1, 1, 1, 1, 0, 0]);
for (const time of ['18:45', '19:00', '19:15', '19:30', '19:45']) late.push((await tick(`2027-01-01T${time}:00Z`)).length);
check('a late start gets its four tries too', late, [1, 1, 1, 1, 0]);
github.answer = 0; // GitHub can't be reached at all
check('no connection is a failed start like any other', [await tick('2027-01-02T14:00:00Z'), asked, (await syncStatus()).last.note], [[START], ['/v1/state/nfl'], 'couldn\'t reach GitHub: connection lost']);
globalThis.fetch = upstream;
kv = new Map();

check('the bot\'s log', logged, ['gazette Counts: Error: week 15: no playoff games found', ...['2026-12-29', '2026-12-29'].map(day => `data sync ${day} 08:00: GitHub answered 401: Bad credentials`),
  ...['2026-12-31', '2027-01-01'].flatMap(day => Array(4).fill(`data sync ${day} 08:00: GitHub answered 500: Bad credentials`)), 'data sync 2027-01-02 08:00: couldn\'t reach GitHub: connection lost']);
console.log = log;
if (failures.length) {
  console.error(`FAILED (${failures.length}):\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('The recap, the Gazette and the previews leave out consolation games, and the data update starts on time.');
