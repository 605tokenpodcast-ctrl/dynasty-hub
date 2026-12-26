// matchups.js: the Matchups page (one manager's games, or Nail-Biters: the closest games anywhere) with live scores from Sleeper and Fleaflicker (through the live-scores worker and proxy, every minute while the page is open), and the playoff simulation (simulateLeague, playoffSimCache) shared with Power Rankings, the draft order, Playoff Odds and the chatbot.
// Classic script, loaded after awards.js and before tabs/*.js and app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- Games: every real game across all leagues, built once from the master JSON ---
let matchupGames = null;
let matchupLiveState = null; // Sleeper /state/nfl, or null when unavailable

function matchupCurrentSeason() {
    return matchupGames.reduce((mx, g) => (g.season > mx ? g.season : mx), '');
}

function isLiveWeek(season, week) {
    const st = matchupLiveState;
    return !!st && String(st.season) === season && st.season_type === 'regular' && Number(st.week) === week;
}

function buildMatchupGames() {
    const games = [];
    Object.keys(globalMasterData).forEach(league => {
        const rows = globalMasterData[league];
        if (!Array.isArray(rows)) return;
        let section = '', leagueId = '';
        const raw = [];
        rows.forEach(r => {
            const col0 = String(r[0] || '').trim();
            if (col0 === 'League ID') leagueId = String(r[1] || '').trim();
            const sec = getSectionType(col0);
            if (sec) { section = sec; return; }
            if (section !== 'matchups' || isColumnHeaderRow(col0) || r.length < 7) return;
            const matchupId = String(r[2]).trim();
            if (!matchupId || matchupId === '0') return; // ID 0 = playoff byes / eliminated teams, not real games
            const s1 = parseFloat(r[4]), s2 = parseFloat(r[6]);
            raw.push({
                league, leagueId, season: col0, week: weekNumber(r[1]),
                team1: String(r[3] || '').trim(), team2: String(r[5] || '').trim(),
                s1: isNaN(s1) ? 0 : s1, s2: isNaN(s2) ? 0 : s2
            });
        });

        const weekStats = {}, lastScored = {}, current = latestSeason();
        const crowned = new Set(sectionRows(league, 'standings').filter(r => /league champion/i.test(r[4])).map(r => String(r[0]).trim()));
        raw.forEach(g => {
            const k = `${g.season}|${g.week}`;
            const st = weekStats[k] = weekStats[k] || { teams: 0, scored: 0 };
            st.teams += 2;
            st.scored += (g.s1 > 0) + (g.s2 > 0);
            if (g.s1 > 0 || g.s2 > 0) lastScored[g.season] = Math.max(lastScored[g.season] || 0, g.week);
        });
        raw.forEach(g => {
            if (g.week > LAST_PLAYOFF_WEEK) return; // no league uses week 18
            const st = weekStats[`${g.season}|${g.week}`];
            // Played = the season is over or the sync's Open Week is already past it (Sleeper has closed the week), a
            // later week already has scores, or every team in the week has scored. The latest week can be
            // half-played (e.g. only Thursday night), so without the Open Week it needs all teams;
            // a team that really scored 0 (empty lineup) would otherwise hold the week open forever.
            const later = g.week < (lastScored[g.season] || 0);
            const closed = (g.season < current || crowned.has(g.season) || openWeek(g.season) > g.week) && (g.s1 > 0 || g.s2 > 0 || st.scored > 0);
            g.played = (closed || (later ? st.scored / st.teams >= 0.75 : st.scored === st.teams)) && !isOpenWeek(g.season, g.week);
            // Playoff-week pairings exist before the bracket is set; they only become real once the
            // regular season is over, so hide unplayed ones until the week before has scores
            if (!g.played && g.week >= playoffStartWeek(league, g.season) && g.week > (lastScored[g.season] || 0) + 1) return;
            g.o1 = getMasterOwner(g.team1);
            g.o2 = getMasterOwner(g.team2);
            games.push(g);
        });
    });
    matchupGames = games;
}

// A game counts toward records and odds only once it is final
function isFinal(g) {
    return g.played && !isLiveWeek(g.season, g.week);
}

function defaultMatchupWeek(season) {
    const weeks = matchupGames.filter(g => g.season === season).map(g => g.week);
    if (!weeks.length) return 1;
    if (matchupLiveState && String(matchupLiveState.season) === season && matchupLiveState.season_type === 'regular') {
        const w = Number(matchupLiveState.week);
        if (weeks.includes(w)) return w;
    }
    const open = matchupGames.filter(g => g.season === season && !isFinal(g)).map(g => g.week);
    return open.length ? Math.min(...open) : Math.max(...weeks);
}

// Every team's season so far, which the win odds learn from: playoff games are in it, consolation games never
function seasonTable(league, season) {
    const table = {};
    const allScores = [];
    matchupGames.filter(g => g.league === league && g.season === season && isFinal(g) && matchupCounts(g))
        .sort((a, b) => a.week - b.week)
        .forEach(g => {
            [[g.o1, g.team1, g.s1, g.s2], [g.o2, g.team2, g.s2, g.s1]].forEach(([o, team, pf, pa]) => {
                const t = table[o] = table[o] || { owner: o, team, w: 0, l: 0, t: 0, pf: 0, scores: [], results: [] };
                t.team = team;
                t.pf += pf;
                t.scores.push(pf);
                allScores.push(pf);
                const res = pf > pa ? 'W' : pf < pa ? 'L' : 'T';
                t[res.toLowerCase()]++;
                t.results.push(res);
            });
        });
    if (hasMedianGame(league, season)) {
        const regularEnd = playoffStartWeek(league, season), byWeek = {};
        matchupGames.filter(g => g.league === league && g.season === season && isFinal(g) && g.week < regularEnd)
            .forEach(g => { (byWeek[g.week] = byWeek[g.week] || []).push([g.o1, g.s1], [g.o2, g.s2]); });
        Object.values(byWeek).forEach(list => medianResults(list).forEach(([o, res]) => { table[o][res]++; }));
    }
    const ranked = Object.values(table).sort((a, b) => (b.w + b.t / 2) - (a.w + a.t / 2) || b.pf - a.pf);
    ranked.forEach((t, i) => { t.rank = i + 1; });
    return { table, size: ranked.length, allScores };
}

// a's chance to beat b: from both live projections once they're in, before that from this season's scores
function winOdds(league, season, a, b, liveA, liveB) {
    const live = !!(liveA && liveB && liveA.hasProj && liveB.hasProj), { table, allScores } = seasonTable(league, season);
    const [ma, mb] = live ? [{ mean: liveA.projected, sd: liveA.sd }, { mean: liveB.projected, sd: liveB.sd }] : [scoreModel(table[a], allScores), scoreModel(table[b], allScores)];
    const mu = ma.mean - mb.mean, sigma = Math.hypot(ma.sd, mb.sd);
    return { p: sigma < 0.5 ? (mu > 0 ? 1 : mu < 0 ? 0 : 0.5) : normalCdf(mu / sigma), live };
}

// All-time record between two managers from a's side (one league, or all of them), and their last meeting
function headToHead(a, b, league) {
    const games = pairGames(a, b).filter(g => !league || g.league === league);
    const { w, l, t } = seriesSummary(games), last = games[games.length - 1];
    return { w, l, t, last: last ? { season: last.season, week: last.weekNum, mine: last.mine, theirs: last.theirs, league: last.league } : null };
}

// Trades between two managers, all leagues: "a||b" (sorted) -> count
let tradePairCounts = null;
function tradesBetween(a, b) {
    if (!tradePairCounts) {
        tradePairCounts = {};
        Object.keys(globalMasterData).forEach(league => {
            if (!Array.isArray(globalMasterData[league])) return;
            sectionRows(league, 'trades').forEach(r => {
                const owners = [...new Set(String(r[3] || '').split('&').map(t => getMasterOwner(t.trim())).filter(Boolean))];
                for (let i = 0; i < owners.length; i++) for (let j = i + 1; j < owners.length; j++) {
                    const k = [owners[i], owners[j]].sort().join('||');
                    tradePairCounts[k] = (tradePairCounts[k] || 0) + 1;
                }
            });
        });
    }
    return tradePairCounts[[a, b].sort().join('||')] || 0;
}

// --- Live scores: this week's points and projections, from the live-scores worker or straight from each site ---
// Kept for less than the minute between two refreshes, so that each of those asks for new scores
const isScoreFresh = hit => !!hit && Date.now() - hit.ts < MATCHUP_LIVE_TTL / 2;
const matchupLiveCache = {};   // `${leagueId}|${week}` -> { ts, sides: { owner: { points, projected, sd, left, hasProj, starters } } }
const matchupLeagueCache = {}; // leagueId -> { ts, labelByRoster }
const matchupProjCache = {};   // `${season}|${week}` -> { ts, byPlayer }, where byPlayer is the request itself
let matchupRefreshTimer = null, matchupRefreshGames = [];
let matchupLiveNote = '';      // says so on the page when live scores can't be loaded
let nflWeekRequest = null;

// The NFL week Sleeper is on, which tells a game being played from a finished one. If it fails, the next call asks again
function loadNflWeek() {
    nflWeekRequest = nflWeekRequest || chatFetchJson('https://api.sleeper.app/v1/state/nfl').then(state => {
        matchupLiveState = state;
        fillMatchupWeeks();
        if (currentActiveTab === 'matchups') renderMatchups();
    }).catch(() => { nflWeekRequest = null; });
    return nflWeekRequest;
}

function projectionField(league) {
    const fmt = leagueValueFormats[String(league).trim().toLowerCase()] || '';
    if (/_ppr1_/.test(fmt)) return 'pts_ppr';
    if (/_ppr0_/.test(fmt)) return 'pts_std';
    return 'pts_half_ppr';
}

// The week's projections for every player: a 2 MB file. The leagues of a live week all ask at the same moment, so the
// request itself is kept and they share it
function getMatchupProjections(season, week) {
    const key = `${season}|${week}`;
    const hit = matchupProjCache[key];
    if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.byPlayer;
    const qs = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map(p => `position[]=${p}`).join('&');
    const byPlayer = chatFetchJson(`https://api.sleeper.com/projections/nfl/${season}/${week}?season_type=regular&${qs}`)
        .then(arr => Object.fromEntries(arr.filter(x => x && x.stats).map(x => [x.player_id, x.stats])))
        .catch(() => ({})); // unofficial endpoint; odds fall back to the season model
    matchupProjCache[key] = { ts: Date.now(), byPlayer };
    return byPlayer;
}

async function getRosterLabels(leagueId) {
    const hit = matchupLeagueCache[leagueId];
    if (hit && Date.now() - hit.ts < 60 * 60 * 1000) return hit.labelByRoster;
    const base = `https://api.sleeper.app/v1/league/${leagueId}`;
    const [users, rosters] = await Promise.all([chatFetchJson(`${base}/users`), chatFetchJson(`${base}/rosters`)]);
    const userLabel = {};
    users.forEach(u => {
        const display = String(u.display_name || 'Unknown').trim();
        const teamName = String((u.metadata || {}).team_name || '').trim();
        // Same label format the sync script writes, so getMasterOwner resolves it identically
        userLabel[u.user_id] = teamName && teamName.toLowerCase() !== display.toLowerCase() ? `${teamName} (${display})` : display;
    });
    const labelByRoster = {};
    rosters.forEach(r => { labelByRoster[r.roster_id] = userLabel[r.owner_id] || `Team ${r.roster_id}`; });
    matchupLeagueCache[leagueId] = { ts: Date.now(), labelByRoster };
    return labelByRoster;
}

function fleaFetch(endpoint, params) {
    const qs = new URLSearchParams({ endpoint, ...params });
    return chatFetchJson(`${FLEA_PROXY}?${qs}`);
}

// Every league's live scores in one answer, from the live-scores worker. Null when it can't be reached
const liveSnapshotCache = {};
async function liveSnapshot(season, week) {
    if (!LIVE_SCORES_ENDPOINT) return null;
    const key = `${season}|${week}`;
    const hit = liveSnapshotCache[key];
    if (isScoreFresh(hit)) return hit.promise;
    const promise = chatFetchJson(`${LIVE_SCORES_ENDPOINT}?season=${season}&week=${week}`).catch(() => null);
    liveSnapshotCache[key] = { ts: Date.now(), promise };
    return promise;
}

// Live Fleaflicker scores + Fleaflicker's own projections (computed with the league's real scoring)
async function loadFleaLiveLeague(game) {
    const base = { league_id: game.leagueId, season: game.season, scoring_period: game.week };
    const snap = await liveSnapshot(game.season, game.week);
    const cached = snap && snap.flea && snap.flea[game.leagueId];
    const board = cached ? { games: cached.games } : await fleaFetch('FetchLeagueScoreboard', base);
    const games = board.games || [];
    const boxes = cached
        ? games.map(g => ({ status: 'fulfilled', value: { game: { homeScore: { projected: g.projected.home }, awayScore: { projected: g.projected.away } } } }))
        // No season: Fleaflicker answers FetchLeagueBoxscore with HTTP 400 when it's given one
        : await Promise.allSettled(games.map(g => fleaFetch('FetchLeagueBoxscore', { league_id: game.leagueId, scoring_period: game.week, fantasy_game_id: g.id })
            .catch(() => fleaFetch('FetchLeagueBoxscore', { league_id: game.leagueId, fantasy_game_id: g.id }))));

    // Fleaflicker gives team names; the JSON labels are "Team Name (Owner)" or just the name
    const ownerByTeamName = {};
    matchupGames.filter(g => g.league === game.league && g.season === game.season && g.week === game.week).forEach(g => {
        [[g.team1, g.o1], [g.team2, g.o2]].forEach(([label, owner]) => {
            ownerByTeamName[label.toLowerCase()] = owner;
            ownerByTeamName[label.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase()] = owner;
        });
    });

    const sides = {};
    games.forEach((g, i) => {
        const box = boxes[i].status === 'fulfilled' ? (boxes[i].value.game || {}) : {};
        ['home', 'away'].forEach(side => {
            const team = g[side] || {};
            const owner = ownerByTeamName[String(team.name || '').trim().toLowerCase()];
            if (!owner) return;
            const score = g[`${side}Score`] || {};
            const points = fleaNum(score.score);
            const left = Number(score.yetToPlay) || 0;
            const projectedRaw = fleaNum(((box[`${side}Score`] || {}).projected));
            const hasProj = projectedRaw > 0;
            const projected = hasProj ? Math.max(projectedRaw, points) : points;
            // Spread of what's left: ~half of each remaining player's projection, summed in quadrature
            const sd = left ? 0.5 * Math.max(0, projected - points) / Math.sqrt(left) : 0;
            sides[owner] = { points, projected, sd, left, hasProj };
        });
    });
    matchupLiveCache[`${game.leagueId}|${game.week}`] = { ts: Date.now(), sides };
}

async function loadLiveLeague(game) {
    const key = `${game.leagueId}|${game.week}`;
    if (isScoreFresh(matchupLiveCache[key])) return;
    if (isFleaLeagueId(game.leagueId)) return loadFleaLiveLeague(game);
    const snap = await liveSnapshot(game.season, game.week);
    const cached = snap && snap.sleeper && snap.sleeper[game.leagueId];
    const [labels, matchups, proj] = await Promise.all([
        cached ? cached.labels : getRosterLabels(game.leagueId),
        cached ? cached.matchups : chatFetchJson(`https://api.sleeper.app/v1/league/${game.leagueId}/matchups/${game.week}`),
        getMatchupProjections(game.season, game.week)
    ]);
    const field = projectionField(game.league);
    const sides = {};
    matchups.forEach(m => {
        const owner = getMasterOwner(labels[m.roster_id] || '');
        const pts = m.players_points || {};
        const starters = [];
        let remaining = 0, remainingVar = 0, left = 0, hasProj = false;
        (m.starters || []).filter(p => p && p !== '0').forEach(pid => {
            const st = proj[pid];
            const pr = st ? (st[field] ?? st.pts_half_ppr ?? st.pts_ppr ?? 0) : 0;
            if (st) hasProj = true;
            starters.push({ id: pid, points: pts[pid] || 0, projected: pr });
            // Approximation: a starter still on 0 points is treated as yet to play
            if (!(pts[pid] > 0) && pr > 0) {
                left++;
                remaining += pr;
                remainingVar += (0.5 * pr) ** 2; // single-player weekly sd ~ half the projection
            }
        });
        const points = Number(m.points) || 0;
        sides[owner] = { points, projected: points + remaining, sd: Math.sqrt(remainingVar), left, hasProj, starters };
    });
    matchupLiveCache[key] = { ts: Date.now(), sides };
}

function stopMatchupRefresh() {
    if (matchupRefreshTimer) clearInterval(matchupRefreshTimer);
    matchupRefreshTimer = null;
}

// Now, every minute while a week with open games is on screen, and when someone comes back to the page (initMatchupsTab)
function scheduleMatchupRefresh(games) {
    stopMatchupRefresh();
    if (games.every(isFinal)) return;
    matchupRefreshGames = games;
    matchupRefreshTimer = setInterval(refreshMatchupLive, MATCHUP_LIVE_TTL);
    refreshMatchupLive();
}

// What doesn't load now is tried again a minute later. Another timer means the page has moved on to other games
async function refreshMatchupLive() {
    const timer = matchupRefreshTimer, games = matchupRefreshGames;
    if (!timer || document.hidden) return;
    if (!matchupLiveState) {
        await loadNflWeek(); // draws the page again when it works
        if (!matchupLiveState && timer === matchupRefreshTimer) showMatchupNote('Live scores can\'t be loaded right now. Until they can, a game that has started looks like one that hasn\'t.');
        return;
    }
    const live = games.filter(g => isLiveWeek(g.season, g.week) && (isSleeperLeagueId(g.leagueId) || (FLEA_PROXY && isFleaLeagueId(g.leagueId))));
    const leagues = [...new Map(live.map(g => [g.leagueId, g])).values()]; // one game stands for its league
    if (!leagues.length) return;
    const results = await Promise.allSettled(leagues.map(loadLiveLeague)), failed = leagues.filter((g, i) => results[i].status === 'rejected').map(g => g.league);
    if (timer !== matchupRefreshTimer) return;
    showMatchupNote(!failed.length ? '' : `Live scores ${failed.length === leagues.length ? '' : `from ${nameList(failed)} `}can't be loaded right now. The page keeps trying.`);
    if (failed.length < leagues.length) renderMatchups(true);
}

function showMatchupNote(text) {
    matchupLiveNote = text;
    document.getElementById('matchups-note').textContent = text;
}

// --- The page ---
const MATCHUPS_FIRST = 12; // Nail-Biters: this many games of a regular season week, with a button for the rest
const MATCHUPS_GRID = 'grid grid-cols-1 gap-4 has-[details[open]]:items-start md:grid-cols-2 min-[1366px]:grid-cols-3 stacked:md:grid-cols-2'; // 3 from where the longest names fit
const CONSOLATION = 'Consolation game';
const MATCHUP_ROUNDS = ['Championship', 'Semifinal', 'Quarterfinal', 'First round', '3rd place game', '', CONSOLATION]; // what matters most first
let matchupAuto = '';    // the manager (or Nail-Biters) the page picked by itself, until someone picks another
let matchupManager = ''; // the last manager on screen, for the way back from Nail-Biters

function initMatchupsTab(ownerParam) {
    buildMatchupGames();
    const season = matchupCurrentSeason(), games = matchupGames.filter(g => g.season === season), names = list => [...new Set(list)].filter(Boolean).sort((a, b) => a.localeCompare(b));
    const fill = (id, options) => document.getElementById(id).replaceChildren(...options.map(([label, value]) => new Option(label, value)));
    fill('matchups-owner', [['Pick a manager', ''], ['Nail-Biters', NAIL_BITERS], ...names(games.flatMap(g => [g.o1, g.o2])).map(o => [o, o])]);
    fillLeagueList('matchups-league', new Set(games.map(g => g.league)));
    matchupAuto = '';
    pickMatchupOwner(ownerParam);
    fillMatchupWeeks();
    document.getElementById('matchups-help').innerHTML = expander('How the win odds work', `
        <p>Before kickoff, the odds compare how the two teams have scored this season, so there are none until Week 1 is over. Early on every average is pulled toward the league's, so one big week doesn't decide everything.</p>
        <p>During the games they compare the points so far plus the projections of everyone who hasn't played yet. Sleeper leagues use Sleeper's projections, and a starter who still has 0 points counts as yet to play. Fleaflicker leagues use Fleaflicker's own projections. Scores and odds refresh every minute.</p>
        <p>A <strong class="text-white">toss-up</strong> hasn't started yet and gives both teams between ${pct(TOSSUP_ODDS[0])} and ${pct(TOSSUP_ODDS[1])}. A <strong class="text-white">nail-biter</strong> is a game being played with both between ${pct(NAIL_ODDS[0])} and ${pct(NAIL_ODDS[1])}, or a finished one decided by less than ${NAIL_MARGIN} points.</p>
        <p>Records and places are from the regular season. The odds, averages and last five results count playoff games too. Consolation games never count.</p>`);
    document.addEventListener('visibilitychange', refreshMatchupLive);
    loadNflWeek();
}

// Opens on the week being played. A week someone picked stays when the NFL week comes in a moment later
function fillMatchupWeeks() {
    const sel = document.getElementById('matchups-week'), season = matchupCurrentSeason(), games = matchupGames.filter(g => g.season === season);
    const now = defaultMatchupWeek(season), picked = sel.value !== sel.dataset.now && sel.value, open = games.some(g => g.week === now && !isFinal(g));
    const weeks = [...new Set(games.map(g => g.week))].sort((a, b) => a - b);
    sel.replaceChildren(...weeks.map(w => new Option(`Week ${w}${open && w === now ? ' (now)' : ''}`, w)));
    sel.dataset.now = now;
    sel.value = picked || now;
}

// A manager that a link or a button names, before the page is drawn
function pickMatchupOwner(owner) {
    if (pickOption('matchups-owner', owner === NAIL_BITERS_OLD ? NAIL_BITERS : owner)) matchupAuto = null;
}

function setMatchupView(view) {
    const manager = matchupManager || chatStore('chatWho');
    if (!pickOption('matchups-owner', view === 'close' ? NAIL_BITERS : manager)) document.getElementById('matchups-owner').value = '';
    pickMatchups();
}

function pickMatchups() {
    matchupAuto = null;
    renderMatchups();
}

// fromLive: new scores came in. Those go into the cards on screen, so nothing someone opened closes or moves
function renderMatchups(fromLive = false) {
    if (!matchupGames) return;
    const sel = document.getElementById('matchups-owner'), box = document.getElementById('matchups-grid');
    // Whoever this device belongs to, or the last one looked at here
    if (!fromLive && sel.value === matchupAuto) matchupAuto = [chatStore('chatWho'), chatStore('matchupsOwner'), NAIL_BITERS].find(o => o && pickOption('matchups-owner', o));
    const owner = sel.value, close = owner === NAIL_BITERS, league = close ? document.getElementById('matchups-league').value : 'ALL';
    const season = matchupCurrentSeason(), week = Number(document.getElementById('matchups-week').value);
    const games = matchupGames.filter(g => g.season === season && g.week === week && (close ? league === 'ALL' || g.league === league : g.o1 === owner || g.o2 === owner));
    const views = games.map(g => matchupView(g, owner)).sort((a, b) => MATCHUP_ROUNDS.indexOf(a.round) - MATCHUP_ROUNDS.indexOf(b.round));
    const counts = views.filter(m => m.round !== CONSOLATION), rest = views.filter(m => m.round === CONSOLATION), { on, preview } = offseasonState();
    const text = `${on && !preview ? `The ${season} season is over. ` : ''}${!owner ? '' : close ? closeGamesText(counts.length ? counts : rest) : managerGamesText(views)}`;
    document.getElementById('matchups-summary').innerHTML = `
        <h2 class="section-title flex flex-wrap items-center gap-x-3 gap-y-1">${close || !owner ? '' : `${escHtml(owner)}, `}Week ${week || 1}${views.some(m => m.started && !m.final) ? '<span class="tag tag-live">Live</span>' : ''}</h2>
        ${text ? `<p class="section-sub">${text}</p>` : ''}`;
    if (fromLive && !(close && isListUntouched(box))) return refreshMatchupCards(box, games, owner);

    chatStore('matchupsOwner', owner);
    if (owner && !close) matchupManager = owner;
    pickSegment('matchups-view', close ? 'close' : 'manager');
    document.getElementById('matchups-owner-field').hidden = close;
    document.getElementById('matchups-league-field').hidden = !close;
    showMatchupNote(games.every(isFinal) ? '' : matchupLiveNote);
    if (!fromLive) updateUrlParams();
    const list = (id, items, first, noun) => moreList(id, items.map(m => m.g), g => matchupCardHtml(matchupView(g, owner)), { first, noun, cls: MATCHUPS_GRID });
    const byCloseness = m => (m.final ? 200 : m.started ? 0 : 100) + m.gap;
    if (close) [counts, rest].forEach(part => part.sort((a, b) => byCloseness(a) - byCloseness(b)));
    box.innerHTML = !owner ? emptyNote('Pick a manager to see their games.')
        : !close ? `${views.length ? list('matchups', views, views.length) : ''}${idleLeaguesHtml(owner, season, week, games)}`
            : !views.length ? emptyNote(`No games in Week ${week || 1}${league === 'ALL' ? '' : ` of ${league}`}.${league !== 'ALL' && isHistoryOnly(league) ? ' Its scores are added after the games.' : ''}`)
                : `${counts.length ? list('matchups', counts, counts[0].round ? counts.length : MATCHUPS_FIRST, 'games') : ''}
                ${rest.length ? `<div class="space-y-4 ${counts.length ? 'pt-10' : ''}">
                    <div><h2 class="section-title">Consolation games</h2><p class="section-sub">Teams that are out of the title race play on for pride. These games don't count for any record or award.</p></div>
                    <div>${list('consolation', rest, 0, 'consolation games')}</div>
                </div>` : ''}`;
    if (!fromLive) scheduleMatchupRefresh(games);
    if (owner && !close) fillMatchupStakes(owner);
}

// Someone looking at the list, or with something open in it, keeps the order they have. Otherwise it's sorted again
const isListUntouched = box => box.getBoundingClientRect().top > 0 && !box.contains(document.activeElement)
    && !box.querySelector('details[open], [aria-expanded="true"]') && !document.querySelector('dialog[open]');

function refreshMatchupCards(box, games, owner) {
    const fresh = document.createElement('template');
    fresh.innerHTML = games.map(g => matchupCardHtml(matchupView(g, owner))).join('');
    const cards = new Map([...fresh.content.children].map(card => [card.dataset.game, card]));
    box.querySelectorAll('[data-game]').forEach(card => {
        const parts = cards.get(card.dataset.game).querySelectorAll('[data-live]');
        card.querySelectorAll('[data-live]').forEach((el, i) => { if (el.outerHTML !== parts[i].outerHTML) el.replaceWith(parts[i]); });
    });
}

// "4 semifinals and 2 consolation games", or "6 games" in the regular season
function gamesText(views) {
    const words = { '': 'game', Championship: 'title game', 'First round': 'first-round game', '3rd place game': 'third-place game' }, count = {};
    views.forEach(m => { count[m.round] = (count[m.round] || 0) + 1; });
    return nameList(Object.entries(count).map(([round, n]) => plural(n, words[round] || round.toLowerCase())));
}

function managerGamesText(views) {
    if (!views.length) return 'No games this week.';
    const counts = views.filter(m => m.round !== CONSOLATION), ahead = ({ sides: [a, b] }) => a.score > b.score;
    const finals = counts.filter(m => m.final), open = counts.filter(m => m.odds), live = open.filter(m => m.started);
    const w = finals.filter(ahead).length, t = finals.filter(m => !m.gap).length;
    return [
        `${gamesText(views)}.`,
        finals.length ? `Went ${recordHtml({ w, l: finals.length - w - t, t })}${finals.length < counts.length ? ' so far' : ''}.` : '',
        lateText(views),
        live.length ? `Ahead in ${live.filter(ahead).length} of ${live.length}.` : '',
        open.length > 1 ? `The odds add up to ${open.reduce((sum, m) => sum + m.odds.p, 0).toFixed(1)} wins.` : '',
        counts.length < views.length ? 'Consolation games don\'t count.' : ''
    ].filter(Boolean).join(' ');
}

function closeGamesText(views) {
    if (!views.length) return '';
    const [is, are] = views.every(m => m.final) ? ['was', 'were'] : ['is', 'are'], leagues = new Set(views.map(m => m.g.league)).size, late = lateText(views);
    const what = `${gamesText(views)}${leagues > 1 ? ` in ${leagues} leagues` : ''}`;
    if (late) return `${what}. ${late}`;
    const say = (n, word) => n && (n === 1 ? `1 ${is} a ${word}` : `${n} ${are} ${word}s`);
    const close = [say(views.filter(m => m.nail).length, 'nail-biter'), say(views.filter(m => m.tossup).length, 'toss-up')].filter(Boolean);
    return `${what}, ${views.some(m => m.started && !m.final) ? 'live games' : 'closest'} first.${close.length ? ` ${nameList(close)}.` : ''}`;
}

const lateText = views => views.some(m => m.late) ? 'The games are over, and the final scores are on their way.' : '';

// Leagues the manager is in without a game this week, and why
function idleLeaguesHtml(owner, season, week, games) {
    const idle = Object.values(buildHubData().seasons).filter(st => st.season === Number(season) && st.teams[owner] && !games.some(g => g.league === st.league));
    const why = st => {
        const { field, rounds } = st.bracket, lost = rounds.find(r => r.week < week && r.out.includes(owner));
        if (week < playoffStartWeek(st.league, season)) return isHistoryOnly(st.league) ? 'Scores are added after the games' : 'No game this week';
        if (!field.includes(owner)) return 'Missed the playoffs';
        if (lost) return `Lost in the ${roundWords(lost.name)}`;
        return rounds.some(r => r.week === week) ? 'First-round bye' : 'Still alive, scores to follow';
    };
    return !idle.length ? '' : `
        <div class="space-y-4 ${games.length ? 'pt-10' : ''}">
            <h2 class="section-title">${games.length ? 'Their other leagues' : 'Their leagues'}</h2>
            <ul class="card divided">${idle.map(st => `
                <li class="px-4 py-3 text-sm sm:flex sm:items-baseline sm:justify-between sm:gap-4">
                    ${teamLink(st.league, st.season, owner, { label: escHtml(st.league) })}<span class="block text-slate-400">${why(st)}</span>
                </li>`).join('')}</ul>
        </div>`;
}

// --- One game ---

// What a playoff week's game is for: 'Semifinal', 'Championship', '3rd place game', CONSOLATION. '' in the regular season
function matchupRound(g) {
    const st = seasonOf(g.league, g.season);
    if (!st || g.week < playoffStartWeek(g.league, g.season)) return '';
    const { rounds, alive, third } = st.bracket, both = list => list.includes(g.o1) && list.includes(g.o2);
    const played = rounds.find(r => r.week === g.week), semis = rounds.find(r => r.name === 'Semifinal');
    if (played ? played.games.some(x => both([x.t1, x.t2])) : both(alive)) return played ? played.name : playoffRoundName(alive.length);
    if (third ? third.weekNum === g.week && both([third.t1, third.t2]) : !played && semis && both(semis.out) && leagueRules(g.league).third_place_game !== false) return '3rd place game';
    return CONSOLATION;
}
const matchupCounts = g => matchupRound(g) !== CONSOLATION; // toward a record, an average or the odds
const roundWords = name => ({ Championship: 'final', Semifinal: 'semifinals', Quarterfinal: 'quarterfinals', '3rd place': '3rd place game' }[name] || 'first round');

// A game as the page shows it, the manager whose page it is first. gap: how close it is, in points once it's final and
// from even odds before that. late: the week is over, but its scores aren't final here yet
function matchupView(g, owner) {
    const now = isLiveWeek(g.season, g.week) ? (matchupLiveCache[`${g.leagueId}|${g.week}`] || {}).sides || {} : {}, final = isFinal(g), nfl = matchupLiveState;
    const sides = [[g.o1, g.team1, g.s1], [g.o2, g.team2, g.s2]].map(([o, team, score]) => ({ owner: o, team, now: now[o], score: now[o] ? now[o].points : score }));
    if (owner === g.o2) sides.reverse();
    const [a, b] = sides, started = final || a.score > 0 || b.score > 0;
    const late = !final && !!nfl && String(nfl.season) === g.season && (nfl.season_type === 'post' || (nfl.season_type === 'regular' && Number(nfl.week) > g.week));
    const odds = !final && !late && seasonTable(g.league, g.season).allScores.length ? winOdds(g.league, g.season, a.owner, b.owner, a.now, b.now) : null;
    if (odds) Object.assign(a, { odds: odds.p }), Object.assign(b, { odds: 1 - odds.p });
    const gap = final ? Math.abs(a.score - b.score) : odds ? Math.abs(odds.p - 0.5) : 0.5, within = ([low, high]) => !!odds && odds.p >= low && odds.p <= high;
    const round = matchupRound(g), counts = round !== CONSOLATION, stakes = a.owner === owner && !final && !late && !round && !isHistoryOnly(g.league);
    return { g, round, final, started, late, sides, odds, gap, stakes, nail: counts && (final ? gap < NAIL_MARGIN : started && within(NAIL_ODDS)), tossup: counts && !started && within(TOSSUP_ODDS) };
}

// The parts marked data-live are the ones refreshMatchupCards swaps when new scores come in
function matchupCardHtml(m) {
    const { g, sides: [a, b] } = m;
    const tag = m.final ? (m.nail ? '<span class="tag">Nail-biter</span>' : '') : m.started ? `<span class="tag tag-live">${m.nail ? 'Live nail-biter' : 'Live'}</span>` : m.tossup ? '<span class="tag">Toss-up</span>' : '';
    const label = m.final || m.late ? 'Result' : m.started && m.odds && !m.odds.live ? 'At kickoff' : 'To win';
    return `
        <article class="card relative ${m.final ? 'card-link' : ''}" data-game="${escHtml(`${g.league}|${g.week}|${a.owner}`)}">
            <h3 class="relative z-10 px-4 pt-3.5 text-sm">${leagueLink(g.league, { cls: 'name-link font-medium text-slate-300' })}</h3>
            <div class="grid grid-cols-[minmax(0,1fr)_auto_3.75rem] items-center gap-x-4 gap-y-3 px-4 pb-4 stacked:gap-x-2 tight:grid-cols-[minmax(0,1fr)_auto_3.5rem] tight:gap-x-1.5 tight:px-3">
                <p data-live class="note flex flex-wrap items-center gap-x-2">${tag}${m.round}</p>
                <span class="eyebrow text-right">Points</span>
                <span data-live class="eyebrow text-right">${label}</span>
                ${matchupRowHtml(m, a, b)}${matchupRowHtml(m, b, a)}
            </div>
            ${m.final ? `
            <p class="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-slate-300">
                <span>${m.gap ? `Decided by ${m.gap.toFixed(2)}` : escHtml(tieText(m))}</span>
                ${gameLink(g.league, g.season, g.week, a.owner, `${isHistoryOnly(g.league) ? 'Details' : 'Both lineups'}${icon('arrow-right')}`, { cls: 'link-row stretch' })}
            </p>` : `${m.stakes ? `<p data-stakes="${escHtml(g.league)}" class="note -mt-1 px-4 pb-4">Playing out the season for the playoff odds.</p>` : ''}${matchupHistoryHtml(m)}`}
        </article>`;
}

// In the playoffs a tie still sends one team on, usually the better seed (retraceBracket)
function tieText({ g, sides }) {
    const st = seasonOf(g.league, g.season), round = st && st.bracket.rounds.find(r => r.week === g.week && sides.some(s => r.out.includes(s.owner)));
    return round ? `A tie. ${sides.find(s => !round.out.includes(s.owner)).owner} moved on` : 'A tie';
}

function matchupRowHtml(m, s, other) {
    const { g, final, started } = m, t = (seasonOf(g.league, g.season) || { teams: {} }).teams[s.owner], behind = s.score < other.score;
    const record = t && t.w + t.l + t.t ? `${fmtRecord(t)}, ${ordinalSuffix(t.seed)}` : '', now = s.now && s.now.hasProj ? s.now : null;
    const line = !now ? record : started ? `${now.projected.toFixed(1)} projected, ${now.left} left` : [record, `${now.projected.toFixed(1)} projected`].filter(Boolean).join(' · ');
    const last = final ? resultTag(behind ? 'L' : s.score > other.score ? 'W' : 'T')
        : s.odds === undefined ? '<span class="text-slate-400">–</span>' : `<span class="font-semibold tabular-nums ${s.odds < 0.5 ? 'text-slate-400' : 'text-white'}">${pct(s.odds)}</span>${meter(s.odds, s.odds < 0.5 ? '!bg-slate-500' : '')}`;
    return `
        <div class="min-w-0">
            <p class="name-line relative z-10 break-words leading-snug">${managerLink(s.owner, { cls: `name-link ${final && behind ? 'text-slate-400' : ''}` })}</p>
            <p data-live class="note">${line}</p>
        </div>
        <span data-live class="text-right tabular-nums ${started && !behind ? 'text-white' : 'text-slate-400'} ${started ? 'font-display text-2xl font-bold leading-none stacked:tight:text-xl' : ''}">${started ? s.score.toFixed(2) : '–'}</span>
        <span data-live class="text-right text-sm">${last}</span>`;
}

// What a regular season week means for the manager's playoff spot. Simulating a league takes a moment, so they come in one by one
function fillMatchupStakes(owner) {
    const boxes = [...document.querySelectorAll('#matchups-grid [data-stakes]')];
    const next = () => {
        const box = boxes.shift();
        if (!box || !box.isConnected) return;
        const sim = simulateLeague(box.dataset.stakes), r = sim && sim.rows.find(x => x.owner === owner);
        if (r) box.textContent = playoffStakes(sim, r); else box.remove();
        setTimeout(next);
    };
    setTimeout(next, 60);
}

// "Playoff odds: 64%. With a win 81%, with a loss 47%. Clinches with a win and a Kronik loss."
function playoffStakes(sim, r) {
    if (r.playoff >= 0.9995 || r.playoff <= 0.0005) return r.scenario;
    return [`Playoff odds: ${pct(r.playoff)}.`, r.ifW !== null && r.ifL !== null && `With a win ${pct(r.ifW)}, with a loss ${pct(r.ifL)}.`, r.clinch].filter(Boolean).join(' ');
}

// What the two have behind them: the best line stays in view, the rest opens
function matchupHistoryHtml(m) {
    const { g, sides: [a, b] } = m, games = pairGames(a.owner, b.owner);
    return `
        <details class="fold border-t border-line px-4 py-1">
            <summary class="w-full justify-between"><span class="py-1.5 font-normal text-slate-300">${detailHtml(matchupStory(a.owner, b.owner, g, games))}</span></summary>
            <div class="space-y-4 pb-3 pt-2 text-[0.8125rem] leading-relaxed"><div data-live class="empty:hidden">${matchupStartersHtml(m)}</div>${matchupSeasonsHtml(m)}${matchupSeriesHtml(a.owner, b.owner, g, games)}</div>
        </details>`;
}

// games: every meeting that counts, in any league, oldest first and from a's side (pairGames)
function matchupStory(a, b, g, games) {
    const s = seriesSummary(games), last = games[games.length - 1];
    if (!last) return `${a} and ${b} have ${consolationMeetings(a, b) ? 'only met in consolation games' : 'never played each other'}.`;
    const names = x => x.res === 'W' ? [a, b] : [b, a], [won, lost] = names(last), margin = Math.abs(last.margin);
    const recent = games.filter(x => x.playoff && x.res !== 'T' && x.season >= Number(g.season) - 1).pop();
    if (recent) {
        const [winner, loser] = names(recent), when = `the ${recent.season} ${roundWords(recent.round)}${recent.league === g.league ? '' : ` of ${recent.league}`}`;
        return recent.round === 'Championship' ? `A rematch of ${when}, won by ${winner}.` : `${winner} ${recent.round === '3rd place' ? 'beat' : 'knocked'} ${loser} ${recent.round === '3rd place' ? 'in' : 'out in'} ${when}.`;
    }
    if (s.run.n >= 3 && s.run.res !== 'T') return `${won} has won ${s.run.n} straight against ${lost}.`;
    if (s.n >= 6 && Math.max(s.w, s.l) / s.n >= 0.75) return `${seriesLead(a, b, s)} all time.`;
    if (last.res === 'T') return 'Their last meeting was a tie.';
    if (margin >= 3 && margin < 40 && s.n >= 6 && Math.abs(s.w - s.l) <= 1) return s.w === s.l ? `Dead even: ${fmtRecord(s)} in ${s.n} games.` : `A close series: ${seriesLead(a, b, s)}.`;
    return `${won} won their last meeting by ${margin < 3 ? `only ${margin.toFixed(2)}` : margin.toFixed(1)}.`;
}

// Both lineups while the week is on, in Sleeper leagues
function matchupStartersHtml({ sides }) {
    if (!sides.every(s => s.now && (s.now.starters || []).length)) return '';
    const player = p => {
        const [, name, pos] = String(playerMetaIds[p.id] || '').match(/^(.*) \((.*)\)$/) || ['', 'Unknown player', ''];
        return `<li class="flex items-start gap-1.5 py-1">
            <span class="w-7 shrink-0 text-xs leading-5 text-slate-400">${escHtml(pos)}</span>
            <span class="min-w-0 flex-1 break-words">${pos ? playerLink(name, { cls: 'text-left text-slate-200 hover:text-accent' }) : name}</span>
            <span class="tabular-nums ${p.points ? 'font-semibold text-white' : 'text-slate-400'}">${(p.points || p.projected).toFixed(1)}</span>
        </li>`;
    };
    return `<p class="text-slate-400">Points so far. A gray number is the projection of a player who hasn't played yet.</p>
        <div class="mt-1 grid grid-cols-2 gap-x-4">${sides.map(s => `<div class="min-w-0"><p class="break-words font-semibold text-slate-200">${escHtml(s.owner)}</p><ul>${s.now.starters.map(player).join('')}</ul></div>`).join('')}</div>`;
}

const bareTeamName = label => label.replace(/\s*\([^()]*\)$/, ''); // "Princess VanEps (DerrickFish)" is the label of a team

// This season, side by side
function matchupSeasonsHtml({ g, sides }) {
    const { table } = seasonTable(g.league, g.season), st = seasonOf(g.league, g.season), team = s => bareTeamName(s.team);
    const played = s => table[s.owner], tones = { W: 'text-emerald-300', L: 'text-rose-300', T: 'text-slate-300' };
    const rows = [
        sides.some(s => team(s) !== s.owner) && ['Team', s => escHtml(team(s))],
        st && sides.some(played) && ['Record', s => played(s) ? `${fmtRecord(st.teams[s.owner])}, ${ordinalSuffix(st.teams[s.owner].seed)} of ${st.ranked.length}` : '–'],
        sides.some(played) && ['Average', s => played(s) ? (played(s).pf / played(s).scores.length).toFixed(1) : '–'],
        sides.some(played) && ['Last five', s => played(s) ? played(s).results.slice(-5).map(r => `<span class="font-semibold ${tones[r]}">${r}</span>`).join(' ') : '–']
    ].filter(Boolean);
    return !rows.length ? '' : `
        <table class="w-full table-fixed text-left">
            <thead><tr><td class="w-20 pb-1 pl-0 align-bottom text-slate-400">This season</td>${sides.map(s => `<th scope="col" class="break-words pb-1 pl-0 pr-2 align-bottom font-semibold text-slate-200 max-[379px]:text-xs">${escHtml(s.owner)}</th>`).join('')}</tr></thead>
            <tbody>${rows.map(([label, cell]) => `<tr class="align-top"><th scope="row" class="px-0 py-0.5 font-normal text-slate-400">${label}</th>${sides.map(s => `<td class="break-words py-0.5 pl-0 pr-2 tabular-nums text-slate-300">${cell(s)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>`;
}

// Everything between the two, in any league
function matchupSeriesHtml(a, b, g, games) {
    const s = seriesSummary(games), here = games.filter(x => x.league === g.league), last = games[games.length - 1], lastHere = here[here.length - 1], playoffs = games.filter(x => x.playoff), deals = tradesBetween(a, b);
    const meeting = x => `${x.res === 'T' ? 'A tie' : `${escHtml(x.res === 'W' ? a : b)} won`}, ${gameLink(x.league, x.season, x.weekNum, a, `${Math.max(x.mine, x.theirs).toFixed(1)} – ${Math.min(x.mine, x.theirs).toFixed(1)}`, { cls: 'name-link whitespace-nowrap' })} in Week ${x.weekNum} of ${x.season}`;
    const po = seriesSummary(playoffs), series = (x, word) => `${detailHtml(seriesLead(a, b, x))}${x.n > 1 ? ` in ${x.n} ${word}` : ''}`, rows = [
        ['All time', last ? series(s, 'games') : consolationMeetings(a, b) ? 'Only consolation games' : 'Never played each other'],
        here.length < games.length && ['This league', here.length ? detailHtml(seriesLead(a, b, seriesSummary(here))) : 'Never met here'],
        last && ['Last game', `${meeting(last)}${last === lastHere ? '' : `, ${escHtml(last.league)}`}`],
        lastHere && last !== lastHere && ['Last here', meeting(lastHere)],
        s.run.n > 1 && s.run.res !== 'T' && ['Streak', `${escHtml(s.run.res === 'W' ? a : b)} has won ${s.run.n} straight`],
        po.n && ['Playoffs', series(po, 'games')],
        deals && ['Trades', `${deals} together`]
    ].filter(Boolean);
    return `
        <dl class="grid grid-cols-[5rem_minmax(0,1fr)] gap-y-1">${rows.map(([label, value]) => `<dt class="text-slate-400">${label}</dt><dd class="text-slate-300">${value}</dd>`).join('')}</dl>
        ${last ? `<p>${rivalryLink(a, b, `Their full rivalry${icon('arrow-right')}`, { cls: 'link-row' })}</p>` : ''}`;
}

// --- TAB: PLAYOFF ODDS SIMULATOR ---
const playoffSimCache = {}; // league -> simulation result

// Same rules as Records / Luck: playoffStartWeek() and playoffTeamCount()
function playoffConfig(league, season) {
    return { start: playoffStartWeek(league, season), teams: playoffTeamCount(league, season) };
}

function gaussian() {
    let u = 0;
    while (u === 0) u = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

function simulateLeague(league) {
    const season = matchupCurrentSeason();
    const cfg = playoffConfig(league, season);
    const cacheKey = `${season}|${cfg.start}|${cfg.teams}|${matchupLiveState ? matchupLiveState.week : ''}`;
    const hit = playoffSimCache[league];
    if (hit && hit.cacheKey === cacheKey) return hit;

    const regular = matchupGames.filter(g => g.league === league && g.season === season && g.week < cfg.start);
    const remaining = regular.filter(g => !isFinal(g));
    if (!regular.length || !remaining.length) return null; // regular season over
    // Fleaflicker leagues only store played weeks; simulating a partial schedule would be meaningless
    if (Math.max(...regular.map(g => g.week)) < cfg.start - 1) return null;

    const { table, allScores } = seasonTable(league, season);
    const owners = [...new Set(regular.flatMap(g => [g.o1, g.o2]))];
    const idx = {};
    owners.forEach((o, i) => { idx[o] = i; });
    const n = owners.length;
    const teamName = {};
    regular.forEach(g => { teamName[g.o1] = g.team1; teamName[g.o2] = g.team2; });
    const teams = owners.map(o => {
        const t = table[o];
        return {
            owner: o, team: teamName[o],
            w: t ? t.w + t.t / 2 : 0, pf: t ? t.pf : 0,
            rec: t ? fmtRecord(t) : '0-0',
            model: scoreModel(t, allScores)
        };
    });

    const nextWeek = Math.min(...remaining.map(g => g.week));
    // Next week's games get an index so the scenarios below can ask "and if that game goes this way"
    const nextGames = remaining.filter(g => g.week === nextWeek).map(g => [idx[g.o1], idx[g.o2]]);
    let nextJ = 0;
    const games = remaining.map(g => [idx[g.o1], idx[g.o2], g.week, g.week === nextWeek ? nextJ++ : -1]).sort((a, b) => a[2] - b[2]);
    // Median-game leagues: each simulated week also hands out a win or loss against that week's median score
    const median = hasMedianGame(league, season);
    const wkTeams = [], wkScore = new Float64Array(n);
    const medianWeek = () => {
        medianResults(wkTeams.map(i => [i, wkScore[i]])).forEach(([i, res]) => { wins[i] += res === 'w' ? 1 : res === 't' ? 0.5 : 0; });
        wkTeams.length = 0;
    };
    const G = nextGames.length;
    // [team][next-week game][own result L/W][which side of that game won] -> sims, sims in the playoffs
    const scenN = new Float64Array(n * G * 4), scenIn = new Float64Array(n * G * 4);
    const nextWin = new Int8Array(G);
    const playoffTeams = Math.min(cfg.teams, n);
    let bracket = 1;
    while (bracket < playoffTeams) bracket *= 2;
    const byes = playoffTeams > 2 ? bracket - playoffTeams : 0; // 6 teams -> top 2 get byes

    const made = new Float64Array(n), bye = new Float64Array(n), top = new Float64Array(n), last = new Float64Array(n);
    const winsSum = new Float64Array(n);
    const seedCounts = owners.map(() => new Float64Array(n));
    const ifW = new Float64Array(n), ifWn = new Float64Array(n), ifL = new Float64Array(n), ifLn = new Float64Array(n);
    const wins = new Float64Array(n), pf = new Float64Array(n), nextRes = new Int8Array(n);
    const order = owners.map((_, i) => i);
    const seedOf = new Int32Array(n);
    const strength = new Float64Array(n);
    // Projected rookie draft: the bracket is played out too, so the podium order rules can apply
    const draftRule = rookieDraftRule(league);
    const thirdGame = leagueRules(league).third_place_game !== false;
    const draftCounts = owners.map(() => new Float64Array(n));
    const champ = new Float64Array(n);
    const playGame = (a, b) => (strength[a] + teams[a].model.sd * gaussian()) >= (strength[b] + teams[b].model.sd * gaussian()) ? [a, b] : [b, a];

    for (let s = 0; s < PLAYOFF_SIMS; s++) {
        for (let i = 0; i < n; i++) {
            wins[i] = teams[i].w; pf[i] = teams[i].pf; nextRes[i] = 0;
            // Each simulated season draws the team's true average, so a few games of data aren't treated as certain
            strength[i] = teams[i].model.mean + teams[i].model.se * gaussian();
        }
        let simWeek = -1;
        for (const [a, b, week, j] of games) {
            const sa = strength[a] + teams[a].model.sd * gaussian(), sb = strength[b] + teams[b].model.sd * gaussian();
            pf[a] += sa; pf[b] += sb;
            if (median) {
                if (week !== simWeek) { if (wkTeams.length) medianWeek(); simWeek = week; }
                wkScore[a] = sa; wkScore[b] = sb; wkTeams.push(a, b);
            }
            if (sa > sb) wins[a]++; else if (sb > sa) wins[b]++; else { wins[a] += 0.5; wins[b] += 0.5; }
            if (week === nextWeek) { nextRes[a] = sa > sb ? 1 : -1; nextRes[b] = sb > sa ? 1 : -1; nextWin[j] = sa > sb ? 0 : sb > sa ? 1 : -1; }
        }
        if (median && wkTeams.length) medianWeek();
        // Sleeper's default tiebreak: record, then points for
        order.sort((x, y) => wins[y] - wins[x] || pf[y] - pf[x]);
        for (let seed = 0; seed < n; seed++) {
            const t = order[seed];
            seedOf[t] = seed;
            seedCounts[t][seed]++;
            if (seed < playoffTeams) made[t]++;
            if (seed < byes) bye[t]++;
        }
        top[order[0]]++;
        last[order[n - 1]]++;
        const fin = simulateBracket(order.slice(0, playoffTeams), playGame, thirdGame);
        if (fin.champ !== undefined) champ[fin.champ]++;
        rookieDraftOrder(order, fin, draftRule).forEach((t, slot) => { draftCounts[t][slot]++; });
        for (let i = 0; i < n; i++) {
            winsSum[i] += wins[i];
            const inPlayoffs = seedOf[i] < playoffTeams ? 1 : 0;
            if (nextRes[i] === 1) { ifWn[i]++; ifW[i] += inPlayoffs; }
            else if (nextRes[i] === -1) { ifLn[i]++; ifL[i] += inPlayoffs; }
            if (!nextRes[i]) continue;
            const r = nextRes[i] === 1 ? 1 : 0;
            for (let j = 0; j < G; j++) {
                if (nextWin[j] < 0 || nextGames[j][0] === i || nextGames[j][1] === i) continue;
                const k = ((i * G + j) * 2 + r) * 2 + nextWin[j];
                scenN[k]++; scenIn[k] += inPlayoffs;
            }
        }
    }

    const N = PLAYOFF_SIMS;
    const SURE = 0.9995, NONE = 0.0005;
    // The other next-week result that does the most for (or to) team i given its own result r:
    // { odds, winner, loser } of that game
    const bestHelp = (i, r, want) => {
        let best = null;
        for (let j = 0; j < G; j++) for (let w = 0; w < 2; w++) {
            const k = ((i * G + j) * 2 + r) * 2 + w;
            if (scenN[k] < 50) continue;
            const odds = scenIn[k] / scenN[k];
            if (!best || (want === 'max' ? odds > best.odds : odds < best.odds)) best = { odds, winner: teams[nextGames[j][w]].owner, loser: teams[nextGames[j][1 - w]].owner };
        }
        return best;
    };
    // The team's week in plain words. clinch: what would settle its playoff spot. scenario: that, or what a win or loss does
    const playoffScenario = (i, p, pW, pL) => {
        if (p >= SURE) return { scenario: 'In the playoffs in every simulation.', clinch: '' };
        if (p <= NONE) return { scenario: 'Out of the playoffs in every simulation.', clinch: '' };
        if (pW === null || pL === null) return { scenario: '', clinch: '' };
        const parts = [];
        if (pW >= SURE) parts.push('Clinches a spot with a win.');
        else {
            const h = bestHelp(i, 1, 'max');
            if (h && h.odds >= SURE) parts.push(`Clinches a spot with a win if ${h.loser} loses.`);
        }
        if (pL <= NONE) parts.push('Eliminated with a loss.');
        else {
            const h = bestHelp(i, 0, 'min');
            if (h && h.odds <= NONE) parts.push(`Eliminated with a loss if ${h.winner} wins.`);
        }
        const clinch = parts.join(' ');
        if (parts.length < 2) {
            const swing = pW - pL;
            if (swing >= 0.25) parts.push(`Huge week: a win means ${pct(pW)}, a loss ${pct(pL)}.`);
            else if (parts.length) { /* the clinch or elimination line says enough */ }
            else if (pL >= 0.95) parts.push(`Nearly locked in: still ${pct(pL)} even with a loss.`);
            else if (pW <= 0.05) parts.push(`Long shot: only ${pct(pW)} even with a win.`);
            else parts.push(`A win means ${pct(pW)}, a loss ${pct(pL)}.`);
        }
        return { scenario: parts.join(' '), clinch };
    };
    const rows = teams.map((t, i) => {
        const opp = remaining.filter(g => g.o1 === t.owner || g.o2 === t.owner).map(g => teams[idx[g.o1 === t.owner ? g.o2 : g.o1]].model.mean);
        return {
            owner: t.owner, team: t.team, rec: t.rec, pf: t.pf,
            projWins: winsSum[i] / N,
            playoff: made[i] / N, bye: bye[i] / N, top: top[i] / N, last: last[i] / N,
            ifW: ifWn[i] ? ifW[i] / ifWn[i] : null,
            ifL: ifLn[i] ? ifL[i] / ifLn[i] : null,
            sos: opp.length ? opp.reduce((a, b) => a + b, 0) / opp.length : null,
            left: opp.length,
            seeds: Array.from(seedCounts[i], c => c / N),
            draft: Array.from(draftCounts[i], c => c / N),
            champ: champ[i] / N,
            ...playoffScenario(i, made[i] / N, ifWn[i] ? ifW[i] / ifWn[i] : null, ifLn[i] ? ifL[i] / ifLn[i] : null)
        };
    }).sort((a, b) => b.playoff - a.playoff || b.projWins - a.projWins);

    const result = { cacheKey, league, season, cfg, playoffTeams, byes, nextWeek, rows, n, draftRule };
    playoffSimCache[league] = result;
    return result;
}

// Rookie draft order rule from leagues.json (rookie_draft_order), checked against past drafts:
//   playoff_finish (default): everyone in reverse regular-season standings, except the 3rd place
//     team, runner-up and champion, who pick last in that order
//   finals: same, but only the runner-up and champion move to the end
//   standings: reverse regular-season standings for every team
function rookieDraftRule(league) {
    const r = String(leagueRules(league).rookie_draft_order || '').toLowerCase();
    return ['finals', 'standings'].includes(r) ? r : 'playoff_finish';
}
