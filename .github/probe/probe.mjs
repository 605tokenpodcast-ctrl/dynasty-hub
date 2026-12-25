// Temporary, read-only: runs the league bot's own code on the leagues' real playoff brackets and compares the games it
// counts with the games the site counts (expected.json). Nothing is posted or stored, and Claude is a stand-in.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const here = new URL('.', import.meta.url), root = new URL('../../', here);
globalThis.prompts = [];
const SDK = `export default class {
  static AuthenticationError = class extends Error {};
  static PermissionDeniedError = class extends Error {};
  constructor() { this.beta = { messages: { create: async body => { prompts.push(body.messages[0].content); return { content: [{ type: 'text', text: 'x' }] }; } } }; }
}`;
registerHooks({ resolve: (name, context, next) => (name === '@anthropic-ai/sdk' ? { url: `data:text/javascript,${encodeURIComponent(SDK)}`, shortCircuit: true } : next(name, context)) });
const { default: bot } = await import(new URL('workers/league-bot/src/index.js', root));
const expected = JSON.parse(readFileSync(new URL('expected.json', here), 'utf8'));
const LEAGUES = JSON.parse(readFileSync(new URL('workers/league-bot/wrangler.toml', root), 'utf8').match(/LEAGUES = '''([\s\S]*?)'''/)[1]);

// Every address is read once, one at a time, with a generic name
const realFetch = globalThis.fetch, seen = new Map();
let state = null, change = (url, data) => data, line = Promise.resolve();
const read = url => {
  if (!seen.has(url)) {
    const go = line.then(async () => {
      for (let i = 0; ; i++) {
        await new Promise(r => setTimeout(r, url.includes('fleaflicker') ? 400 : 60));
        const r = await realFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(e => ({ ok: false, status: String(e) }));
        if (r.ok) return r.json();
        if (i === 2) throw new Error(`${url}: ${r.status}`);
        await new Promise(res => setTimeout(res, 2000));
      }
    });
    line = go.catch(() => {});
    seen.set(url, go);
  }
  return seen.get(url);
};
globalThis.fetch = async url => {
  url = String(url);
  if (!/^https:\/\/(api\.sleeper\.app|www\.fleaflicker\.com)\//.test(url)) throw new Error(`not read here: ${url}`);
  if (state && url.endsWith('/state/nfl')) return Response.json(state);
  return Response.json(change(url, structuredClone(await read(url))));
};

const run = async (leagues, query) => {
  const env = { LEAGUES: JSON.stringify(leagues), SITE_URL: 'https://site/', CHAT_POSTING: 'off', ADMIN_KEY: 'k', ANTHROPIC_API_KEY: 'k', BOT_KV: { get: async () => null, put: async () => {}, delete: async () => {} } };
  prompts.length = 0;
  return (await bot.fetch(new Request(`https://bot/run?dry=1&${query}`, { headers: { 'X-Admin-Key': 'k' } }), env)).json();
};
// "Semifinal: A 117.00 – 102.00 D" -> "Semifinal|117.00|102.00"
const gameOf = text => {
  const [, round = '', a, b] = text.match(/^(?:(Championship|Semifinal|Quarterfinal|First round|3rd place game): )?.*? (-?[\d.]+) – (-?[\d.]+) /) || [];
  return a === undefined ? text : `${round}|${Math.max(a, b).toFixed(2)}|${Math.min(a, b).toFixed(2)}`;
};

// --- 1. Every season the leagues' own sites still have ---
const jobs = [];
for (const lg of LEAGUES) {
  if (lg.platform === 'sleeper') {
    for (let id = lg.id; id && id !== '0';) {
      const info = await read(`https://api.sleeper.app/v1/league/${id}`);
      jobs.push({ lg: { ...lg, id }, season: Number(info.season), info: `playoffs from Week ${info.settings.playoff_week_start} with ${info.settings.playoff_teams} teams, round type ${info.settings.playoff_round_type}` });
      id = info.previous_league_id;
    }
  } else for (let season = 2015; season <= 2026; season++) jobs.push({ lg, season, info: '' });
}
const old = LEAGUES.find(l => l.name === 'Hail Mary Jane Congregation');
for (let season = 2016; season <= 2020; season++) jobs.push({ lg: { ...old, id: '181202', platform: 'fleaflicker' }, season, info: 'on Fleaflicker' });

let same = 0, differ = 0;
for (const { lg, season, info } of jobs) {
  const want = expected[`${lg.name}||${season}`], out = [];
  if (!want) { console.log(`${lg.name} ${season}: not on the site (${info})`); continue; }
  for (let week = want.start - 1; week <= want.start + 3; week++) {
    state = { season: String(season), week: 18, season_type: 'regular' };
    const r = await run([lg], `job=gazette&week=${week}&league=${encodeURIComponent(lg.name)}`);
    const text = prompts[0], got = text ? text.split('Final scores:\n')[1].split('\n\n')[0].split('\n').map(gameOf).sort() : [];
    const wanted = want.weeks[week] || [];
    if (JSON.stringify(got) === JSON.stringify(wanted)) { same++; out.push(`W${week} ${got.length} ok`); continue; }
    differ++;
    out.push(`W${week} DIFFERENT\n     bot  ${JSON.stringify(got)}\n     site ${JSON.stringify(wanted)}\n     ${r.notes.join('; ')}`);
  }
  console.log(`${lg.name} ${season} (${info}): ${out.join(', ')}`);
}
console.log(`\n${same} weeks the same, ${differ} different`);

// --- 2. Fleaflicker's own marks on every playoff game ---
console.log('\nFleaflicker: P playoffs, C consolation, 3 3rd place game, F final');
for (const [url, data] of seen) {
  if (!url.includes('FetchLeagueScoreboard')) continue;
  const q = new URL(url).searchParams, board = await data;
  const marks = (board.games || []).map(g => `${g.isPlayoffs ? 'P' : '-'}${g.isConsolation ? 'C' : '-'}${g.isThirdPlaceGame ? '3' : '-'}${g.isChampionshipGame ? 'F' : '-'} ${g.awayScore?.score?.formatted ?? '?'}:${g.homeScore?.score?.formatted ?? '?'}`);
  console.log(`${q.get('league_id')} ${q.get('season')} W${q.get('scoring_period')}: ${marks.join('  ')}`);
}

// --- 3. This season's brackets as they are now, and what the bot's jobs do with them ---
console.log('\nBrackets now');
for (const lg of LEAGUES.filter(l => l.platform === 'sleeper')) {
  const rows = await read(`https://api.sleeper.app/v1/league/${lg.id}/winners_bracket`);
  console.log(`${lg.name}: ${rows.map(g => `r${g.r}m${g.m}${g.p ? `p${g.p}` : ''} ${g.t1 ?? '?'}-${g.t2 ?? '?'}${g.w ? ` won ${g.w} lost ${g.l}` : ''}`).join(', ')}`);
}
const show = async (title, query) => { const r = await run(LEAGUES, query); console.log(`\n=== ${title}: week ${r.week}, ${r.requests} requests ===\n${[...r.notes, ...r.messages].join('\n\n')}`); };
state = null;
console.log('\nstate', JSON.stringify(await read('https://api.sleeper.app/v1/state/nfl')));
await show('Recap right now', 'job=recap');
await show('Previews right now', 'job=previews');
state = { season: '2026', week: 15, season_type: 'regular' };
await show('Recap of Week 15', 'job=recap');
for (const week of [16, 17]) {
  state = { season: '2026', week, season_type: 'regular' };
  // As it was before the week's first game
  change = (url, data) => {
    if (url.includes(`/matchups/${week}`)) data.forEach(m => { m.points = 0; });
    if (url.includes(`scoring_period=${week}`)) (data.games || []).forEach(g => { delete g.homeScore; delete g.awayScore; });
    return data;
  };
  await show(`Previews of Week ${week}`, 'job=previews');
}
