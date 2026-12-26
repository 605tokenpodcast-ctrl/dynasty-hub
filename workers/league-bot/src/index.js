// Cloudflare Worker: the Dynasty Hub league bot.
//
// Runs on Cron Triggers (see wrangler.toml) and posts to your group chat:
//   - every 15 minutes: TRADE ALERTS for new trades in any league, with today's value swing
//   - Tuesday 10am CT:  WEEKLY RECAP per league (high score belt, toilet bowl, blowout, nail-biter,
//                       robbed, lucky win)
//   - Tuesday:          a "Dynasty Gazette" article per league, stored for the site's Season Review tab and
//                       posted to the chat. Claude writes them on Tuesday morning from GET /gazette-brief and puts
//                       them in the repository (gazette/, see the README there); the bot takes them over from there.
//                       The bot is the backup: with an Anthropic API key it writes what is still missing Tuesday
//                       from 5pm and Wednesday 9am and noon CT. A run that runs low on the free plan's 50 outbound
//                       requests leaves the rest for the next slot. How each league stands is kept for
//                       GET /gazette-status, which the "Gazette Check" GitHub workflow reads to open an issue when
//                       one is missing. The Reality Sports Online (RSO) leagues only get the Gazette: they have no
//                       live feed, so their scores come from rso_history.json in the repository.
// Each chat message goes out about 30 seconds after the one before, so a busy run doesn't arrive
// as one wall of text.
//   - Thursday 6pm CT:  MATCHUP PREVIEWS with season averages and win odds
// In the playoffs all three leave out consolation games, and the 3rd place game where a league doesn't count it.
//
// With a SYNC_TRIGGER_TOKEN it also starts the site's data update (the Auto-Sync workflow on GitHub) at 8:00am CT,
// because GitHub's own timer starts it hours late. See "the site's data update" below.
//
// HTTP routes (CORS-enabled for the site):
//   GET /gazette?league=<name>&season=<yyyy>  -> [{ week, text }] for the Season Review tab
//   GET /gazette-status  -> how each league's Gazette stands this week (ok, week, note), for the Gazette Check workflow
//   GET /gazette-brief?league=<name>[&week=<n>][&ref=<commit>]  -> what an article is written from: the scores and awards, the writing
//       instructions, this week's angle and the articles whose jokes are used up. Without a league, the leagues' names.
//       ref: the commit to read an RSO league's scores from (they can be on a branch still)
//   GET /sync-status  -> whether the bot has a token for the site's data update, and how its last start went
//   GET /run?job=alerts|recap|gazette|previews[&dry=1] with header X-Admin-Key: <ADMIN_KEY>  -> run a job by hand
//       job=gazette&week=<n>[&league=<name>] writes a missed week's article (one that already exists is left alone).
//       With &rewrite=1 it also replaces an article whose games or scores have changed since, such as after a correction
//       With &take=1 it only takes over articles from the repository and writes none itself; &ref=<commit> says which
//       commit to read them from (the "Gazette Publish" workflow uses both)
//       (?key=<ADMIN_KEY> also works, but the key then shows up in Cloudflare's request logs)
//
// Settings: LEAGUES (from leagues.json, see scripts/worker_config.py), SITE_URL and CHAT_POSTING (on/off) are vars in
// wrangler.toml, and so is SYNC_REPO (the repository the Gazette articles and the data update are in). Secrets (wrangler secret put, or the dashboard): DISCORD_WEBHOOK_URL and/or
// GROUPME_BOT_ID, ANTHROPIC_API_KEY (optional), ADMIN_KEY, SYNC_TRIGGER_TOKEN (optional).
import Anthropic from '@anthropic-ai/sdk';

const SLEEPER = 'https://api.sleeper.app/v1';
const FLEA = 'https://www.fleaflicker.com/api';

export default {
  async scheduled(event, env) {
    // Awaited rather than waitUntil: the spacing between chat posts keeps a run going for minutes,
    // which Cron Triggers allow (15 minutes of wall time; waiting doesn't count as CPU time)
    const slot = slotAt(event.scheduledTime);
    // First and on its own: whatever happens to the bot's job, the site gets its update on time
    const spent = await startSync(event.scheduledTime, env).catch(e => (console.log(`data sync: ${e.stack || e}`), 1));
    await runJob(WEEKLY[slot] || 'alerts', env, false, { slot, spent });
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
    if (url.pathname === '/gazette') {
      const league = url.searchParams.get('league') || '';
      const season = url.searchParams.get('season') || '';
      const list = (await env.BOT_KV.get(gazetteKey(league, season), 'json')) || [];
      return new Response(JSON.stringify(list), { headers: { ...cors, 'Cache-Control': 'public, max-age=300' } });
    }
    if (url.pathname === '/gazette-status') {
      const status = await env.BOT_KV.get(STATUS_KEY, 'json');
      return new Response(JSON.stringify(status || { updated: null, leagues: {} }, null, 2), { headers: { ...cors, 'Cache-Control': 'no-store' } });
    }
    if (url.pathname === '/gazette-brief') {
      const brief = await gazetteBrief(env, url.searchParams.get('league') || '', Number(url.searchParams.get('week')) || 0, commit(url))
        .catch(e => (console.log(`gazette brief: ${e.stack || e}`), { error: String(e.message || e) }));
      return new Response(JSON.stringify(brief, null, 2), { status: brief.error ? 502 : 200, headers: { ...cors, 'Cache-Control': 'no-store' } });
    }
    if (url.pathname === '/sync-status') {
      const last = await env.BOT_KV.get(SYNC_KEY, 'json');
      return new Response(JSON.stringify({ token: !!env.SYNC_TRIGGER_TOKEN, last }, null, 2), { headers: { ...cors, 'Cache-Control': 'no-store' } });
    }
    if (url.pathname === '/run') {
      // The X-Admin-Key header keeps the key out of Cloudflare's request logs; ?key= still works from a browser
      const key = request.headers.get('X-Admin-Key') || url.searchParams.get('key');
      if (!env.ADMIN_KEY || key !== env.ADMIN_KEY) return new Response('Forbidden', { status: 403 });
      const job = url.searchParams.get('job');
      if (!['alerts', 'recap', 'gazette', 'previews'].includes(job)) return new Response('Unknown job', { status: 400 });
      // job=gazette&week=9 writes that week's missing articles (add &league=<name> for one league)
      const week = Number(url.searchParams.get('week')) || 0;
      const only = url.searchParams.get('league') || '';
      const rewrite = url.searchParams.get('rewrite') === '1';
      const takeOnly = url.searchParams.get('take') === '1';
      const out = await runJob(job, env, url.searchParams.get('dry') === '1', { week, only, rewrite, takeOnly, ref: commit(url) });
      return new Response(JSON.stringify(out, null, 2), { headers: cors });
    }
    return new Response('Dynasty Hub league bot', { headers: { 'Content-Type': 'text/plain' } });
  },
};

// The commit in ?ref=, or '' for main
function commit(url) {
  const ref = url.searchParams.get('ref') || '';
  return /^[0-9a-f]{40}$/.test(ref) ? ref : '';
}
const repoFile = (env, file, ref) => `https://raw.githubusercontent.com/${env.SYNC_REPO}/${ref || 'main'}/${file}`;

// The leagues, an RSO league with the address of its scores
function leagueList(env, ref) {
  return JSON.parse(env.LEAGUES || '[]').map(lg => (lg.platform === 'rso' ? { ...lg, history: repoFile(env, 'rso_history.json', ref) } : lg));
}

// Sleeper's NFL week, on past the regular season: Sleeper starts counting again in the NFL's playoffs and preseason,
// when no league has games
const nflWeek = state => ({ regular: Number(state.week), post: 19 })[state.season_type] || 0;

// Weekly jobs by Central time (Cron Triggers only know UTC). A weekly job takes the place of that
// quarter hour's trade alerts, which keeps each run under the free plan's request limit.
// The Gazette's slots before Tuesday 5pm only take over articles from the repository. In GAZETTE_WRITES the bot
// also writes the ones still missing: each run does what fits in its request budget, and leagues already posted this
// week cost nothing in the later slots. GAZETTE_LAST_SLOT is the last try before the week counts as missed (the
// Gazette Check workflow looks right after it).
const GAZETTE_LAST_SLOT = 'Wed 12:00';
const GAZETTE_WRITES = ['Tue 17:00', 'Tue 17:15', 'Wed 09:00', GAZETTE_LAST_SLOT];
const WEEKLY = {
  'Tue 10:00': 'recap',
  'Tue 10:30': 'gazette', 'Tue 10:45': 'gazette', 'Tue 11:00': 'gazette', 'Tue 11:15': 'gazette',
  'Tue 13:00': 'gazette', ...Object.fromEntries(GAZETTE_WRITES.map(slot => [slot, 'gazette'])),
  'Thu 18:00': 'previews',
};
// "Tue 10:30" style label for a cron time, in Central time
function slotAt(time) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(time)).map(p => [p.type, p.value]));
  return `${parts.weekday} ${parts.hour}:${parts.minute}`;
}

// Per-run caches: Workers on the free plan get 50 outbound requests per run, so nothing is fetched twice
let memo = new Map();
// Outbound requests made by this run (data, Claude and chat posts), checked against the limit
let used = 0;
const REQUEST_LIMIT = 50;
function counted(url, init) {
  used++;
  return fetch(url, init);
}
function once(key, fn) {
  if (!memo.has(key)) memo.set(key, fn());
  return memo.get(key);
}

async function runJob(job, env, dry, opts = {}) {
  memo = new Map();
  used = opts.spent || 0;
  lastPost = 0;
  const leagues = leagueList(env, opts.ref);
  const state = await getJson(`${SLEEPER}/state/nfl`);
  const season = Number(state.season), week = nflWeek(state);
  const messages = [];
  const notes = [];
  const say = text => messages.push(text);
  const statuses = {};
  if (opts.slot && !GAZETTE_WRITES.includes(opts.slot)) opts = { ...opts, takeOnly: true };
  for (const lg of leagues) {
    if (opts.only && lg.name !== opts.only) continue;
    if (lg.platform === 'rso' && job !== 'gazette') continue;
    try {
      if (job === 'alerts') await tradeAlerts(lg, state, env, say, dry);
      if (job === 'recap') await weeklyRecap(lg, season, week, env, say);
      if (job === 'gazette' && opts.week) {
        notes.push(`${lg.name}: ${await backfillGazette(lg, leagues, season, week, env, say, dry, opts)}`);
      } else if (job === 'gazette') {
        const g = await weeklyGazette(lg, leagues, season, week, env, say, dry, opts);
        notes.push(`${lg.name}: ${g.note}`);
        if (g.status) statuses[lg.name] = g.status;
      }
      if (job === 'previews' && state.season_type === 'regular') await previews(lg, season, Number(state.week), say);
    } catch (e) {
      console.log(`${job} ${lg.name}: ${e.stack || e}`);
      notes.push(`${lg.name}: error: ${e.message || e}`);
      if (job === 'gazette' && !opts.week) statuses[lg.name] = { ok: false, note: `error: ${e.message || e}` };
    }
  }
  if (job === 'gazette' && !dry) await saveGazetteStatus(env, leagues, season, Number(state.week), statuses, opts).catch(e => console.log(`gazette status: ${e.stack || e}`));
  // One chat message per league (or per trade), spaced out by post(). The Gazette posts its own
  // articles as it writes them, so it isn't collected here.
  if (!dry && job !== 'gazette') {
    for (const text of messages) await post(env, text);
  }
  return { job, season, week: state.week, requests: used, notes, messages };
}

// ---------- the site's data update ----------
// The site's data comes from the Auto-Sync workflow on GitHub (.github/workflows/sync_values.yml). GitHub's own timer
// starts it hours late and now and then not at all, so the bot starts it at the times that workflow names: 8:00am
// Central every day from September to January and on Wednesdays the rest of the year, plus Wednesdays at 11:15am.
// The workflow keeps its own timer, so a morning the bot misses is late, not lost.
const SYNC_WORKFLOW = 'sync_values.yml';
const SYNC_KEY = 'sync-status'; // { due, at, tries, ok, note, run }: the last start, for GET /sync-status
const SYNC_TRIES = 4;           // a start that fails is tried again in the next three quarter hours

// The update a cron time belongs to, like "2026-12-26 08:00", or '' on a day without one and before the day's first.
// An update stays due for the rest of its day: one the bot could not start on time (the bot was down, or got its
// token that day) starts late, at the bot's next run
function syncDue(time) {
  const at = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(time)).map(p => [p.type, p.value]));
  const minute = Number(at.hour) * 60 + Number(at.minute), month = Number(at.month), wednesday = at.weekday === 'Wed';
  const starts = [...(wednesday || month >= 9 || month === 1 ? [8 * 60] : []), ...(wednesday ? [11 * 60 + 15] : [])];
  const start = starts.filter(s => minute >= s).pop();
  if (start === undefined) return '';
  return `${at.year}-${at.month}-${at.day} ${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`;
}

// Starts the update that is due, unless it was started already. Answers with the requests it made (0 or 1), which
// count toward the run's limit
async function startSync(time, env) {
  // Trimmed: a token pasted into the secret with a space or a line break after it is still the token
  const due = syncDue(time), token = String(env.SYNC_TRIGGER_TOKEN || '').trim();
  if (!due || !token || !env.SYNC_REPO) return 0;
  const last = (await env.BOT_KV.get(SYNC_KEY, 'json')) || {};
  const tries = last.due === due ? last.tries || 1 : 0;
  if (tries && (last.ok || tries >= SYNC_TRIES)) return 0;
  const status = { due, at: new Date(time).toISOString(), tries: tries + 1, ok: false, note: '' };
  try {
    const res = await fetch(`https://api.github.com/repos/${env.SYNC_REPO}/actions/workflows/${SYNC_WORKFLOW}/dispatches`, {
      method: 'POST',
      // No X-GitHub-Api-Version: GitHub then answers with the oldest version it still supports, so none can run out here
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'dynasty-hub league bot' },
      body: JSON.stringify({ ref: 'main' }),
    });
    const text = await res.text();
    status.ok = res.ok;
    status.note = res.ok ? 'started' : `GitHub answered ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 200)}`;
    // GitHub sends the new run back, or nothing at all, depending on the API version
    const run = res.ok && text ? (JSON.parse(text) || {}).html_url : '';
    if (run) status.run = run;
  } catch (e) {
    status.note = status.ok ? 'started' : `couldn't reach GitHub: ${e.message || e}`;
  }
  if (!status.ok) console.log(`data sync ${due}: ${status.note}`);
  await env.BOT_KV.put(SYNC_KEY, JSON.stringify(status));
  return 1;
}

// ---------- data helpers ----------
async function getJson(url) {
  const r = await counted(url, { headers: { 'User-Agent': 'dynasty-hub league bot' } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

const num = x => {
  if (x && typeof x === 'object') x = x.value ?? x.formatted;
  const n = parseFloat(String(x ?? '').replace(/,/g, ''));
  return isNaN(n) ? 0 : n;
};

function sleeperRosters(leagueId) {
  return once(`rosters:${leagueId}`, () => getJson(`${SLEEPER}/league/${leagueId}/rosters`));
}

async function sleeperLabels(leagueId) {
  const [users, rosters] = await Promise.all([once(`users:${leagueId}`, () => getJson(`${SLEEPER}/league/${leagueId}/users`)), sleeperRosters(leagueId)]);
  const byUser = {};
  users.forEach(u => {
    const team = ((u.metadata || {}).team_name || '').trim();
    byUser[u.user_id] = team && team.toLowerCase() !== (u.display_name || '').toLowerCase() ? `${team} (${u.display_name})` : u.display_name;
  });
  const out = {};
  rosters.forEach(r => { out[r.roster_id] = byUser[r.owner_id] || `Team ${r.roster_id}`; });
  return out;
}

// The games of a week that count, as [{ a, as, b, bs, round }] with team labels. round is '' in the regular season.
// Consolation games never count, so nobody gets an award for one, and after the final there is nothing left to count.
const ROUNDS = ['Championship', 'Semifinal', 'Quarterfinal', 'First round']; // from the final back
const scored = g => g.as > 0 || g.bs > 0;
// playoff_start_week is keyed by the first season it applies to: the latest one so far wins
function playoffStart(lg, season) {
  const from = Object.keys(lg.playoff_start_week).map(Number).filter(y => y <= season).sort((a, b) => b - a)[0];
  return lg.playoff_start_week[from] ?? 15;
}
const playoffRounds = lg => Math.ceil(Math.log2(lg.playoff_teams));
async function weekGames(lg, season, week) {
  const round = week - playoffStart(lg, season) + 1; // 1 is the first playoff week
  const last = playoffRounds(lg);
  if (round > last) return [];
  const { games, rounds } = await (lg.platform === 'fleaflicker' ? fleaWeek(lg, season, week, round) : lg.platform === 'rso' ? rsoWeek(lg, season, week, round) : sleeperWeek(lg, week, round));
  if (round < 1) return games.map(g => ({ ...g, round: '' }));
  const counted = playoffGames(rounds, last, lg.third_place_game);
  // Better an error (it shows up in /gazette-status) than awards for the wrong games
  if (!counted.length && games.some(scored)) throw new Error(`week ${week}: no playoff games found`);
  return counted;
}

// The newest round's games that count: those between teams that haven't lost a bracket game yet, and the semifinal losers'
// 3rd place game where the league counts it. rounds: the bracket's games round by round, each with its two teams (ids)
// and the one that lost
function playoffGames(rounds, last, thirdPlaceGame) {
  const out = new Set();
  const alive = g => !g.ids.some(id => out.has(id));
  let beaten = []; // in the round before
  rounds.slice(0, -1).forEach(games => {
    beaten = games.filter(alive).map(g => g.lost).filter(Boolean);
    beaten.forEach(id => out.add(id));
  });
  const games = rounds[rounds.length - 1];
  const third = thirdPlaceGame && rounds.length === last ? games.filter(g => g.ids.every(id => beaten.includes(id))) : [];
  return [...games.filter(alive).map(g => ({ ...g, round: ROUNDS[last - rounds.length] })), ...third.map(g => ({ ...g, round: '3rd place game' }))];
}

// A week's games, and in the playoffs (round 1 and up) also the bracket's rounds so far
async function sleeperWeek(lg, week, round) {
  const [labels, matchups, bracket] = await Promise.all([
    sleeperLabels(lg.id),
    getJson(`${SLEEPER}/league/${lg.id}/matchups/${week}`),
    round < 1 ? [] : once(`bracket:${lg.id}`, () => getJson(`${SLEEPER}/league/${lg.id}/winners_bracket`)),
  ]);
  const pairs = {};
  matchups.forEach(m => { if (m.matchup_id) (pairs[m.matchup_id] = pairs[m.matchup_id] || []).push(m); });
  const games = Object.values(pairs).filter(p => p.length === 2).map(([x, y]) => ({
    ids: [x.roster_id, y.roster_id], a: labels[x.roster_id], as: Number(x.points) || 0, b: labels[y.roster_id], bs: Number(y.points) || 0,
  }));
  // The bracket's games: r is the round, t1 and t2 the teams (once they're known) and l the one that lost. A game
  // that isn't on the week's schedule yet is still 0-0
  const played = g => games.find(x => x.ids.includes(g.t1) && x.ids.includes(g.t2)) || { ids: [g.t1, g.t2], a: labels[g.t1], as: 0, b: labels[g.t2], bs: 0 };
  const rounds = Array.from({ length: Math.max(round, 0) }, (_, i) => (bracket || []).filter(g => g.r === i + 1).map(g => ({ ...played(g), lost: g.l })));
  return { games, rounds };
}

async function fleaWeek(lg, season, week, round) {
  const board = async w => {
    const data = await once(`board:${lg.id}:${w}`, () => getJson(`${FLEA}/FetchLeagueScoreboard?sport=NFL&league_id=${lg.id}&season=${season}&scoring_period=${w}`));
    return (data.games || []).filter(g => g.home && g.away).map(g => {
      const as = num((g.homeScore || {}).score), bs = num((g.awayScore || {}).score);
      return {
        ids: [g.home.id, g.away.id], a: g.home.name, as, b: g.away.name, bs,
        lost: as === bs ? null : as > bs ? g.away.id : g.home.id,
        bracket: g.isThirdPlaceGame || (g.isPlayoffs && !g.isConsolation),
      };
    });
  };
  // The playoff weeks before this one show who is out
  const weeks = [];
  for (let w = week - Math.max(round, 1) + 1; w <= week; w++) weeks.push(await board(w));
  return { games: weeks[weeks.length - 1], rounds: weeks.map(games => games.filter(g => g.bracket)) };
}

// An RSO league's games are rows in rso_history.json: season, "Week 15", number, team, score, team, score. A playoff week
// has only bracket games there. A week that isn't copied yet has none
async function rsoWeek(lg, season, week, round) {
  const rows = ((await once(lg.history, () => getJson(lg.history)))[lg.name] || []).filter(r => r[0] === String(season) && /^Week \d+$/.test(r[1]));
  const board = w => rows.filter(r => r[1] === `Week ${w}`).map(([, , , a, as, b, bs]) => ({
    ids: [a, b], a, as: num(as), b, bs: num(bs), lost: num(as) === num(bs) ? null : num(as) > num(bs) ? b : a,
  }));
  return { games: board(week), rounds: Array.from({ length: Math.max(round, 0) }, (_, i) => board(week - round + 1 + i)) };
}

function siteJson(env, file) {
  return once(`site:${file}`, () => getJson(new URL(file, env.SITE_URL).toString()).catch(() => null));
}

// Same rules as the site: the league's own FantasyCalc format, picks valued by their draft year
async function valueOf(env, leagueName) {
  const data = (await siteJson(env, 'ktc_values.json')) || {};
  const formats = data.formats || {};
  const fmtKey = Object.entries(data.league_formats || {})
    .find(([name]) => name.trim().toLowerCase() === String(leagueName || '').trim().toLowerCase());
  const players = (fmtKey && formats[fmtKey[1]] && formats[fmtKey[1]].players) || data.players || {};
  const norm = s => String(s).toLowerCase().replace(/[.']/g, '').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/\s+/g, ' ').trim();
  const byNorm = {};
  Object.entries(players).forEach(([k, v]) => { byNorm[norm(k)] = v; });
  const picks = data.picks || {};
  const ord = r => (r === '1' ? '1st' : r === '2' ? '2nd' : r === '3' ? '3rd' : `${r}th`);
  const pickValue = (year, round) => {
    // Redraft formats have no picks; borrow the default (dynasty) table, then the nearest listed year
    const pools = [players, data.players || {}];
    for (const pool of pools) {
      const years = [...new Set(Object.keys(pool).filter(k => new RegExp(`^20\\d\\d ${ord(round)}( |$)`).test(k)).map(k => Number(k.slice(0, 4))))];
      if (!years.length) continue;
      const best = years.reduce((a, b) => (Math.abs(b - year) < Math.abs(a - year) ? b : a));
      const v = pool[`${best} ${ord(round)} (Mid)`] || pool[`${best} ${ord(round)}`];
      if (v) return v;
    }
    return picks[round] || 0;
  };
  return item => {
    const pick = item.match(/^(\d{4}) Round (\d+)/);
    if (pick) return pickValue(Number(pick[1]), pick[2]);
    const name = item.replace(/\s*\([^)]*\)\s*$/, '');
    return players[name] || byNorm[norm(name)] || 0;
  };
}

// ---------- trade alerts ----------
async function tradeAlerts(lg, state, env, say, dry) {
  const seenKey = `seen:${lg.id}`;
  const seen = (await env.BOT_KV.get(seenKey, 'json')) || null;
  const trades = lg.platform === 'fleaflicker' ? await fleaTrades(lg) : await sleeperTrades(lg, state, env);
  if (seen === null) {
    // First run for this league: remember what exists without announcing old trades
    if (!dry) await env.BOT_KV.put(seenKey, JSON.stringify(trades.map(t => t.id).slice(0, 300)));
    return;
  }
  const fresh = trades.filter(t => !seen.includes(t.id));
  if (!fresh.length) return;
  const value = await valueOf(env, lg.name);
  fresh.forEach(t => {
    const lines = t.sides.map(s => {
      const v = s.items.reduce((a, i) => a + value(i), 0);
      const items = s.items.length ? s.items.map(i => `• ${i}`).join('\n') : '• nothing';
      return { text: `**${s.team}** gets (value ${Math.round(v).toLocaleString()}):\n${items}`, v };
    });
    const top = [...lines].sort((x, y) => y.v - x.v);
    const swing = top.length > 1 && top[0].v ? ` Value swing: ${Math.round(top[0].v - top[1].v).toLocaleString()}.` : '';
    say(`🚨 **TRADE ALERT** • ${lg.name}\n\n${lines.map(l => l.text).join('\n\n')}\n\n${swing.trim()} ${env.SITE_URL}?tab=trades`);
  });
  if (!dry) await env.BOT_KV.put(seenKey, JSON.stringify([...fresh.map(t => t.id), ...seen].slice(0, 300)));
}

async function sleeperTrades(lg, state, env) {
  const meta = await siteJson(env, 'player_meta.json');
  const names = (meta && meta.ids) || {};
  const week = Math.max(1, Number(state.leg || state.week) || 1);
  const [labels, ...lists] = await Promise.all([
    sleeperLabels(lg.id),
    getJson(`${SLEEPER}/league/${lg.id}/transactions/${week}`),
    week > 1 ? getJson(`${SLEEPER}/league/${lg.id}/transactions/${week - 1}`) : Promise.resolve([]),
  ]);
  return lists.flat().filter(t => t.type === 'trade' && t.status === 'complete').map(t => ({
    id: String(t.transaction_id),
    sides: (t.roster_ids || []).map(rid => ({
      team: labels[rid] || `Team ${rid}`,
      items: [
        ...Object.entries(t.adds || {}).filter(([, r]) => r === rid).map(([pid]) => names[pid] || (/^[A-Z]{2,3}$/.test(pid) ? `${pid} (DEF)` : `Player ${pid}`)),
        ...(t.draft_picks || []).filter(p => p.owner_id === rid).map(p => `${p.season} Round ${p.round} Pick`),
      ],
    })),
  }));
}

async function fleaTrades(lg) {
  const data = await getJson(`${FLEA}/FetchTrades?sport=NFL&league_id=${lg.id}&filter=TRADES_COMPLETED`);
  return (data.trades || []).map(t => ({
    id: String(t.id),
    sides: (t.teams || []).map(s => ({
      team: (s.team || {}).name || 'Team',
      items: [
        ...(s.playersObtained || []).map(p => {
          const pro = p.proPlayer || (p.leaguePlayer || {}).proPlayer || p;
          return `${pro.nameFull || 'Player'} (${pro.position || ''})`;
        }),
        ...(s.picksObtained || []).map(pk => `${pk.season} Round ${((pk.slot || {}).round) || pk.round || 1} Pick`),
      ],
    })),
  }));
}

// ---------- weekly recap + gazette ----------
function gazetteKey(league, season) {
  return `gazette:${league}:${season}`;
}

// Facts for the latest week that has final scores (the NFL state may or may not have rolled over yet).
// With exactWeek, facts for that week only (used to fill in a week the Gazette missed).
// A week counts as played when every game has points on at least one side: a manager who leaves an
// empty lineup scores 0, and that must not hold up the whole league's recap and Gazette.
async function weeklyFacts(lg, season, stateWeek, exactWeek) {
  const { week, games, final } = await latestWeek(lg, season, stateWeek, exactWeek);
  return final ? factsFor(week, games) : null;
}

// The week the Gazette is due for, its games, and whether every game is final. No games means nothing is
// due (the offseason, a bye, or a league whose season has ended).
async function latestWeek(lg, season, stateWeek, exactWeek) {
  let week = exactWeek || stateWeek, games = week > 0 ? await weekGames(lg, season, week) : [];
  if (!exactWeek && !games.some(scored) && week > 1) { week--; games = await weekGames(lg, season, week); }
  return { week, games, final: games.length > 0 && games.every(scored) };
}

const pts = n => n.toFixed(2);
// A team under this had stopped setting a lineup, so beating it is no blowout (the same rule as on the site, in config.js)
const ABANDONED_SCORE = 20;
function factsFor(week, games) {
  const facts = [], final = games.find(g => g.round === 'Championship');
  if (final && final.as !== final.bs) {
    const [champion, runnerUp] = final.as > final.bs ? [final.a, final.b] : [final.b, final.a];
    facts.push(`🏆 Champion: ${champion} beat ${runnerUp} ${pts(Math.max(final.as, final.bs))}–${pts(Math.min(final.as, final.bs))} in the final`);
  }
  // A single game (the final, where the 3rd place game doesn't count) gives no weekly awards, same as on the site
  if (games.length > 1) facts.push(...weeklyAwards(games));
  return { week, facts, playoffs: games.some(g => g.round), scoreboard: games.map(g => `${g.round && `${g.round}: `}${g.a} ${pts(g.as)} – ${pts(g.bs)} ${g.b}`) };
}

function weeklyAwards(games) {
  const sides = games.flatMap(g => [{ t: g.a, s: g.as, o: g.b, os: g.bs }, { t: g.b, s: g.bs, o: g.a, os: g.as }]).sort((x, y) => y.s - x.s);
  const margins = games.map(g => ({ w: g.as >= g.bs ? g.a : g.b, l: g.as >= g.bs ? g.b : g.a, ws: Math.max(g.as, g.bs), ls: Math.min(g.as, g.bs) }))
    .map(m => ({ ...m, m: m.ws - m.ls })).sort((x, y) => y.m - x.m);
  const blowout = margins.find(m => m.m > 0 && m.ls >= ABANDONED_SCORE), closest = margins[margins.length - 1];
  const awards = [
    `🥊 High Score Belt: ${sides[0].t} (${pts(sides[0].s)})`,
    `🚽 Toilet Bowl: ${sides[sides.length - 1].t} (${pts(sides[sides.length - 1].s)})`,
    blowout && `🚜 Biggest Blowout: ${blowout.w} over ${blowout.l}, ${pts(blowout.ws)}–${pts(blowout.ls)}`,
    closest.m ? `😰 Nail-Biter: ${closest.w} over ${closest.l} by ${pts(closest.m)}` : `😰 Nail-Biter: ${closest.w} and ${closest.l} tied at ${pts(closest.ws)}`,
  ].filter(Boolean);
  if (sides[1].s < sides[1].os) awards.push(`🥷 Robbed: ${sides[1].t} scored ${pts(sides[1].s)} (2nd-most) and still lost`);
  // A win with one of the three lowest scores (with only two games, one of the two lowest)
  sides.slice(-Math.min(3, sides.length / 2)).filter(x => x.s > x.os).forEach(x => awards.push(`🍀 Lucky Win: ${x.t} won with just ${pts(x.s)}`));
  return awards;
}

async function weeklyRecap(lg, season, stateWeek, env, say) {
  const r = await weeklyFacts(lg, season, stateWeek);
  if (r) say(`📰 **${lg.name} • Week ${r.week} Recap**\n${r.facts.join('\n')}\n${env.SITE_URL}?tab=weeklyawards`);
}

// Writes and posts one article per league per week, and says what it did (shown by /run).
// A dry run returns the article instead of storing or posting it.
// Worst case for one league: 5 data requests, 2 Claude attempts and 3 chat posts. (The articles from the repository are
// one request for all leagues.)
const GAZETTE_REQUESTS = 10;
// Filling in a missed week: 4 data requests, 2 Claude attempts and 3 chat posts
const BACKFILL_REQUESTS = 9;
// How far back a missed week still gets its article
const BACKFILL_WEEKS = 3;
// How long a league counts as done for the week, in seconds: until the next Tuesday at 11:00 UTC, 5 or 6am Central
function markTtl(now = Date.now()) {
  const next = new Date(now);
  next.setUTCHours(11, 0, 0, 0);
  while (next.getUTCDay() !== 2 || next - now < 3600e3) next.setUTCDate(next.getUTCDate() + 1);
  return Math.round((next - now) / 1000);
}
// Returns { note, status }: the note is shown by /run, the status (ok, week, note) goes to /gazette-status.
// status is left out when this run learned nothing new about the league (it keeps its last one).
async function weeklyGazette(lg, leagues, season, stateWeek, env, say, dry, opts) {
  const current = await currentGazette(lg, leagues, season, stateWeek, env, say, dry, opts);
  const missed = await backfillGazette(lg, leagues, season, stateWeek, env, say, dry, { takeOnly: opts.takeOnly, ref: opts.ref });
  return { note: missed ? `${current.note}; ${missed}` : current.note, status: current.status };
}

async function currentGazette(lg, leagues, season, stateWeek, env, say, dry, opts) {
  // Marks a league as posted (or being written) for this week, so later slots and overlapping runs skip it.
  // Sleeper's week moves on some time on Tuesday, before or after a run, so a mark for one can be about the week before
  // it. It is gone again before the next Tuesday's runs (markTtl); the finished week itself is marked for good (weekKey).
  const postedKey = `gazette-done:${lg.name}:${season}:${stateWeek}`;
  if (!dry && await env.BOT_KV.get(postedKey)) return { note: 'already posted this week' };
  if (used + GAZETTE_REQUESTS > REQUEST_LIMIT) return { note: 'left for the next run (request limit)', status: { ok: false, note: 'waiting for room in a later run (request limit)' } };
  const { week, games, final } = await latestWeek(lg, season, stateWeek);
  if (!games.length && await rsoBehind(lg, season, week)) {
    const note = `week ${week}: no scores from Reality Sports Online yet`;
    return { note, status: { ok: false, week, note } };
  }
  if (!games.length) return { note: 'no games this week', status: { ok: true, week: null, note: 'no games, nothing due' } };
  if (!final) return { note: 'scores not final yet', status: { ok: false, week, note: `week ${week} scores not final (a game shows 0-0)` } };
  const weekKey = `gazette-posted:${lg.name}:${season}:w${week}`;
  if (!dry && await env.BOT_KV.get(weekKey) === 'posted') {
    await env.BOT_KV.put(postedKey, 'posted', { expirationTtl: markTtl() });
    return { note: `week ${week} already posted`, status: { ok: true, week, note: 'written' } };
  }
  const r = factsFor(week, games);
  const waiting = opts.takeOnly && (await repoArticle(env, lg.name, season, r, opts.ref)).missing;
  if (waiting) return { note: `week ${week}: ${waiting}`, status: { ok: false, week, note: `week ${week}: ${waiting}` } };
  if (!dry) await env.BOT_KV.put(postedKey, 'writing', { expirationTtl: 1800 });
  const result = await writeAndPost(lg, leagues, season, r, env, say, dry, opts);
  const failed = !dry && !result.startsWith('written');
  if (!dry) {
    if (failed) await env.BOT_KV.delete(postedKey);
    else {
      await env.BOT_KV.put(postedKey, 'posted', { expirationTtl: markTtl() });
      // Kept for good (a few keys a season) so a finished week is never posted twice, even in the offseason
      await env.BOT_KV.put(weekKey, 'posted');
    }
  }
  return { note: result, status: failed ? { ok: false, week, note: `week ${week}: ${result}` } : { ok: true, week, note: 'written' } };
}

// Whether an RSO league, with its season underway, has a week to play or played that isn't in the repository
async function rsoBehind(lg, season, week) {
  if (lg.platform !== 'rso' || week < 1 || !(await rsoWeek(lg, season, 1, 0)).games.length) return false;
  return week <= playoffStart(lg, season) + playoffRounds(lg) - 1;
}

// ---------- gazette status (read by the Gazette Check workflow) ----------
const STATUS_KEY = 'gazette-status';
// One record for every league: { updated, season, stateWeek, lastSlot, leagues: { name: { ok, week, note, holes, at } } }.
// lastSlot is true once GAZETTE_LAST_SLOT has run for the week, so anything still not ok is really missing.
// holes are earlier weeks with no article, looking back HOLE_WEEKS from the league's newest one.
async function saveGazetteStatus(env, leagues, season, stateWeek, statuses, opts) {
  const prev = (await env.BOT_KV.get(STATUS_KEY, 'json')) || {};
  const sameSeason = prev.season === season;
  const out = { updated: new Date().toISOString(), season, stateWeek, lastSlot: false, leagues: {} };
  // A Tuesday slot starts a new week; a run by hand keeps whatever the last scheduled run said
  const slot = opts.slot || '';
  out.lastSlot = slot === GAZETTE_LAST_SLOT ? true : slot.startsWith('Tue') ? false : sameSeason && !!prev.lastSlot;
  for (const lg of leagues) {
    const old = (sameSeason && prev.leagues && prev.leagues[lg.name]) || {};
    const fresh = statuses[lg.name];
    const entry = fresh ? { ...fresh, at: out.updated } : { ok: old.ok ?? true, week: old.week ?? null, note: old.note || 'not checked yet', at: old.at || null };
    const list = (await env.BOT_KV.get(gazetteKey(lg.name, season), 'json')) || [];
    entry.holes = gazetteHoles(list, entry.ok && entry.week ? entry.week : null);
    out.leagues[lg.name] = entry;
  }
  await env.BOT_KV.put(STATUS_KEY, JSON.stringify(out));
}

// Weeks with no article in the HOLE_WEEKS before the newest one (or upToWeek), never before the
// league's first article this season. Older gaps are old news and would nag every week.
const HOLE_WEEKS = 4;
function gazetteHoles(list, upToWeek) {
  const have = new Set(list.map(a => a.week));
  if (!have.size) return [];
  const top = Math.max(upToWeek || 0, ...have);
  const holes = [];
  for (let w = Math.max(Math.min(...have) + 1, top - HOLE_WEEKS); w < top; w++) if (!have.has(w)) holes.push(w);
  return holes;
}

// A week can be skipped (scores not ready in every slot, Claude down all morning). A hole between the
// league's articles, up to BACKFILL_WEEKS behind the newest, gets written in a later run: one week per
// run, and only when the request budget has room. With onlyWeek, just that week (from /run), and with rewrite
// also when it has an article that was written from other games or scores.
async function backfillGazette(lg, leagues, season, stateWeek, env, say, dry, { week: onlyWeek, rewrite, takeOnly, ref } = {}) {
  const list = (await env.BOT_KV.get(gazetteKey(lg.name, season), 'json')) || [];
  const have = new Set(list.map(a => a.week));
  let weeks = [];
  if (onlyWeek) weeks = have.has(onlyWeek) && !rewrite ? [] : [onlyWeek];
  else if (have.size) {
    const newest = Math.max(...have), oldest = Math.min(...have);
    for (let w = newest - 1; w > Math.max(oldest, newest - BACKFILL_WEEKS - 1); w--) if (!have.has(w)) weeks.push(w);
  }
  if (!weeks.length) return onlyWeek ? `week ${onlyWeek} already written` : '';
  for (const week of weeks) {
    if (used + BACKFILL_REQUESTS > REQUEST_LIMIT) return `week ${week} left for the next run (request limit)`;
    const r = await weeklyFacts(lg, season, stateWeek, week);
    if (r && list.some(a => a.week === week && a.board === boardOf(r))) return `week ${week} already written from these games`;
    const waiting = r && takeOnly && (await repoArticle(env, lg.name, season, r, ref)).missing;
    if (r) return `week ${week}: ${waiting || await writeAndPost(lg, leagues, season, r, env, say, dry, { ref })}`;
  }
  return `week ${weeks.join('/')} has no final scores`;
}

// The games and scores an article was written from, kept with it to see whether it's still right
const boardOf = r => r.scoreboard.join('|');

// ---------- articles from the repository ----------
// The week's articles are in gazette/<season>-week-<week>.json: { season, week, articles: { <league>: { board, text } } }.
// Answers with the league's { text }, or with { missing: why } when there is none that fits the final scores
async function repoArticle(env, league, season, r, ref) {
  if (!env.SYNC_REPO) return { missing: 'no repository to read articles from' };
  const file = `gazette/${season}-week-${r.week}.json`;
  const issue = await once(file, () => getJson(repoFile(env, file, ref))
    .catch(e => { if (!/HTTP 404$/.test(e.message)) console.log(`gazette file: ${e.message || e}`); return null; }));
  const article = ((issue || {}).articles || {})[league], text = String((article || {}).text || '').trim();
  if (!text) return { missing: 'no article in the repository yet (the bot writes it Tuesday from 5pm)' };
  if (article.board !== boardOf(r)) return { missing: 'the article in the repository was written from other scores' };
  return { text };
}

// Everything an article is written from, for whoever writes it: see gazette/README.md
async function gazetteBrief(env, league, onlyWeek, ref) {
  memo = new Map(); // scores from an earlier run in this worker could be old
  const leagues = leagueList(env, ref), lg = leagues.find(l => l.name === league);
  if (!lg) return { leagues: leagues.map(l => l.name) };
  const state = await getJson(`${SLEEPER}/state/nfl`), season = Number(state.season);
  const { week, games, final: allScored } = await latestWeek(lg, season, nflWeek(state), onlyWeek);
  if (!games.length && await rsoBehind(lg, season, week)) return { league, season, week, final: false, written: false, noScores: true };
  if (!games.length) return { league, season, week: null, final: false, written: false }; // nothing due
  // The bot's own slots come after Monday night's game. A brief can be asked for on any day, and one player who has
  // played gives a game points, so here the week's NFL games must be over too
  const nfl = (await getJson(`https://api.sleeper.com/schedule/nfl/regular/${season}`)).filter(g => g.week === week);
  const toPlay = nfl.filter(g => g.status !== 'complete').map(g => `${g.away}-${g.home}`);
  const final = allScored && nfl.length > 0 && !toPlay.length;
  const list = (await env.BOT_KV.get(gazetteKey(league, season), 'json')) || [];
  const brief = { league, season, week, final, written: list.some(a => a.week === week) };
  if (!final) return { ...brief, noPoints: games.filter(g => !scored(g)).map(g => `${g.a} – ${g.b}`), toPlay };
  const r = factsFor(week, games);
  return { ...brief, board: boardOf(r), system: GAZETTE_SYSTEM, prompt: gazettePrompt(league, season, r, angleOf(leagues, lg, week)), avoid: GAZETTE_AVOID, earlier: await recentGazettes(env, leagues, lg, season, week, list) };
}

async function writeAndPost(lg, leagues, season, r, env, say, dry, { ref } = {}) {
  const key = gazetteKey(lg.name, season);
  const list = (await env.BOT_KV.get(key, 'json')) || [];
  // Already written from these final scores (e.g. stored but not yet posted); an article written
  // before the week finished gets rewritten
  const board = boardOf(r);
  let saved = list.find(a => a.week === r.week && a.board === board);
  if (!saved) {
    const { text } = await repoArticle(env, lg.name, season, r, ref);
    let article = text;
    if (!article) {
      if (!env.ANTHROPIC_API_KEY) return 'no ANTHROPIC_API_KEY secret';
      const earlier = await recentGazettes(env, leagues, lg, season, r.week, list);
      let keyRejected = false;
      article = await writeGazette(env, lg.name, season, r, angleOf(leagues, lg, r.week), earlier).catch(e => {
        console.log(`gazette ${lg.name}: ${e.stack || e}`);
        // A wrong, deleted or out-of-credit key: say so, so the Gazette Check issue points at the key
        if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) keyRejected = true;
        return null;
      });
      if (keyRejected) return 'Claude rejected the ANTHROPIC_API_KEY (update the GitHub secret, then run Deploy Cloudflare Workers)';
      if (!article) return 'Claude returned no article';
    }
    if (dry) { say(`📰 ${lg.name} Week ${r.week} Gazette (dry run, not saved):\n${article}`); return 'written (dry run)'; }
    saved = { week: r.week, text: article, at: Date.now(), board, by: text ? 'repository' : 'bot' };
    await env.BOT_KV.put(key, JSON.stringify([...list.filter(a => a.week !== r.week), saved].sort((a, b) => a.week - b.week)));
  } else if (dry) {
    say(`📰 ${lg.name} Week ${r.week} Gazette (dry run, already saved):\n${saved.text}`);
    return 'already written (dry run)';
  }
  const link = `${env.SITE_URL}?${new URLSearchParams({ tab: 'review', league: lg.name, season })}`;
  await post(env, `🗞️ **THE DYNASTY GAZETTE** • ${lg.name} Week ${r.week}\n\n${plainText(saved.text)}\n\nEvery issue: ${link}`);
  return 'written and posted';
}

// The chats show plain text, so drop the Markdown the Gazette is written in (same rules as the site)
function plainText(md) {
  return String(md || '').replace(/\r/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(\S[^*]*?)\*/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Each league gets a different angle each week (a league's index plus the week number, so no two
// leagues share one in the same week and a league's angle rotates). The angle changes the framing,
// not the voice.
const GAZETTE_ANGLES = [
  'a war correspondent filing a dispatch from the front lines of a massacre',
  'a nature documentary narrator watching the weak get eaten',
  'a police blotter and crime-scene report',
  'the obituary page, with eulogies for the dead rosters',
  'a courtroom: charges read, evidence presented, sentences handed down',
  'a trashy celebrity gossip column full of scandal and leaked texts',
  'an unhinged sports talk radio host taking calls',
  'a horror movie, with the losers as the idiots who split up',
  'a hostage negotiation and ransom note',
  'a doctor delivering terminal diagnoses at an underfunded hospital',
];
const angleOf = (leagues, lg, week) => GAZETTE_ANGLES[(leagues.indexOf(lg) + week) % GAZETTE_ANGLES.length];

// This week's articles from the other leagues (written earlier in this run or an earlier slot) and
// this league's last two weeks, so jokes, insults and headlines aren't repeated
async function recentGazettes(env, leagues, lg, season, week, ownList) {
  const out = [];
  for (const other of leagues) {
    if (other === lg) continue;
    const list = (await env.BOT_KV.get(gazetteKey(other.name, season), 'json')) || [];
    const a = list.find(x => x.week === week);
    if (a) out.push(`${other.name}, week ${week}:\n${a.text}`);
  }
  ownList.filter(a => a.week < week && a.week >= week - 2).forEach(a => out.push(`${lg.name}, week ${a.week}:\n${a.text}`));
  return out;
}

// The instructions, the same for the bot and for the articles in the repository
const GAZETTE_SYSTEM = 'You write "The Dynasty Gazette", a weekly tabloid column for a group of friends in a fantasy football league. ' +
  'They have a dark, twisted sense of humor and want it rude and crude: swear freely, be filthy, use gallows humor and ' +
  'absurd, disturbing comparisons, and never soften a burn. Write in Markdown: a bold headline, then 3-4 short paragraphs ' +
  '(about 250 words). Savage the losers, grudgingly hype the winners, and only use the facts given. No player stats beyond ' +
  'what is listed. Aim the cruelty at their fantasy football, not at who they are: no slurs, and no jokes about anyone\'s ' +
  'real race, religion, sexuality, gender, disability, appearance, health or family.';
// Many managers play in several leagues, so a recycled insult lands on the same people twice
const GAZETTE_AVOID = 'The same friends read every league\'s Gazette. These columns already ran; do not reuse their jokes, insults, ' +
  'comparisons, metaphors, headline structure or punchlines. Every burn here must be new:';

function gazettePrompt(league, season, { week, facts, scoreboard, playoffs }, angle) {
  return `League: ${league}\nSeason ${season}, Week ${week}\n\nFinal scores:\n${scoreboard.join('\n')}` +
    (playoffs ? '\n\nThis is a playoff week. Only the games that count are listed, so leave everyone else out.' : '') +
    `\n\nWeekly awards:\n${facts.join('\n')}` +
    `\n\nThis week's angle: write it as ${angle}. Keep the Gazette's voice; the angle is the framing.`;
}

async function writeGazette(env, league, season, r, angle, earlier) {
  const avoid = earlier.length ? `\n\n${GAZETTE_AVOID}\n\n${earlier.join('\n\n---\n\n')}` : '';
  // One retry at most, and through counted() so the request budget stays honest
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, fetch: counted });
  const response = await client.beta.messages.create({
    model: 'claude-opus-5-6',
    max_tokens: 4000,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: GAZETTE_SYSTEM,
    messages: [{ role: 'user', content: gazettePrompt(league, season, r, angle) + avoid }],
  });
  if (response.stop_reason === 'refusal') return null;
  return response.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim() || null;
}

// ---------- matchup previews ----------
async function previews(lg, season, week, say) {
  const games = (await weekGames(lg, season, week)).filter(g => g.a && g.b); // in the playoffs a pairing can still be open
  if (!games.length || games.some(scored)) return; // already underway or no schedule
  // Season averages from the standings (one request), with a typical weekly spread of 25 points
  const avg = {};
  if (lg.platform === 'fleaflicker') {
    const data = await getJson(`${FLEA}/FetchLeagueStandings?sport=NFL&league_id=${lg.id}&season=${season}`);
    (data.divisions || []).flatMap(d => d.teams || []).concat(data.teams || []).forEach(t => {
      const rec = t.recordOverall || {};
      const gp = num(rec.wins) + num(rec.losses) + num(rec.ties);
      if (gp) avg[t.name] = num(t.pointsFor ?? rec.pointsFor) / gp;
    });
  } else {
    const [labels, rosters] = await Promise.all([sleeperLabels(lg.id), sleeperRosters(lg.id)]);
    rosters.forEach(r => {
      const s = r.settings || {};
      // A league that also plays the weekly median has two results per week, so its record counts
      // twice the games actually played (more results than weeks so far gives it away)
      const results = (s.wins || 0) + (s.losses || 0) + (s.ties || 0);
      const gp = results > week - 1 ? results / 2 : results;
      if (gp) avg[labels[r.roster_id]] = ((s.fpts || 0) + (s.fpts_decimal || 0) / 100) / gp;
    });
  }
  const SD = 25;
  const lines = games.map(g => {
    const a = avg[g.a] || 0, b = avg[g.b] || 0;
    const z = (a - b) / Math.sqrt(2 * SD * SD);
    const pA = 1 / (1 + Math.exp(-1.702 * z)); // logistic approximation of the normal CDF
    const fav = pA >= 0.5 ? g.a : g.b;
    return `• ${g.round && `${g.round}: `}${g.a} (${a.toFixed(1)} avg) vs ${g.b} (${b.toFixed(1)} avg) → **${fav}** ${Math.round(Math.max(pA, 1 - pA) * 100)}%`;
  });
  say(`🔮 **${lg.name} • Week ${week} Preview**\n${lines.join('\n')}`);
}

// ---------- posting ----------
// Separate messages go out about 30 seconds apart; the parts of one long message follow 3 seconds
// apart so they stay together and in order.
const MESSAGE_GAP_MS = 30000;
const PART_GAP_MS = 3000;
let lastPost = 0;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function send(gap, url, body) {
  const wait = lastPost + gap - Date.now();
  if (lastPost && wait > 0) await sleep(wait);
  await counted(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .catch(e => console.log(`post failed: ${e}`));
  lastPost = Date.now();
}

async function post(env, text) {
  // CHAT_POSTING = "off" in wrangler.toml pauses the chat without stopping the Gazette for the site
  if (String(env.CHAT_POSTING || 'on').toLowerCase() === 'off') return;
  // Discord and GroupMe each get the message; the first part waits out the gap from the last message
  if (env.DISCORD_WEBHOOK_URL) {
    let gap = MESSAGE_GAP_MS;
    for (const chunk of split(text, 1900)) { await send(gap, env.DISCORD_WEBHOOK_URL, { content: chunk }); gap = PART_GAP_MS; }
  }
  if (env.GROUPME_BOT_ID) {
    // GroupMe has no Markdown and a 1000-character limit
    let gap = env.DISCORD_WEBHOOK_URL ? 0 : MESSAGE_GAP_MS;
    for (const chunk of split(text.replace(/\*\*|_/g, ''), 950)) {
      await send(gap, 'https://api.groupme.com/v3/bots/post', { bot_id: env.GROUPME_BOT_ID, text: chunk });
      gap = PART_GAP_MS;
    }
  }
}

// Splits at line breaks, and inside a line too long to fit on its own (at a space where possible)
function split(text, max) {
  const out = [];
  let cur = '';
  text.split('\n').forEach(line => {
    while (line.length > max) {
      const cut = line.lastIndexOf(' ', max) > max / 2 ? line.lastIndexOf(' ', max) : max;
      if (cur) { out.push(cur); cur = ''; }
      out.push(line.slice(0, cut));
      line = line.slice(cut).trimStart();
    }
    if ((cur + '\n' + line).length > max && cur) { out.push(cur); cur = line; }
    else cur = cur ? `${cur}\n${line}` : line;
  });
  if (cur) out.push(cur);
  return out;
}
