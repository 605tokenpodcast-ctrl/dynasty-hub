// matchups.js: Weekly Matchup Center tab, live layer (Sleeper/Fleaflicker live scores via the live-scores worker and proxy, 60s refresh timer while the tab is open), Nail-Biters, rivalries, and the playoff simulation engine (simulateLeague, playoffSimCache). Shared with Power Rankings, the draft order projection, Playoff Odds and the chatbot.
// Classic script, loaded after awards.js and before tabs/*.js and app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB: WEEKLY MATCHUP CENTER ---
let matchupGames = null;     // every real game across all leagues, built once from the master JSON
let matchupLiveState = null; // Sleeper /state/nfl, or null when unavailable
const matchupLiveCache = {}; // `${leagueId}|${week}` -> { ts, sides: { owner: {...} } }
const matchupLeagueCache = {}; // leagueId -> { ts, labelByRoster }
const matchupProjCache = {};   // `${season}|${week}` -> { ts, byPlayer }
let matchupRefreshTimer = null;
// MATCHUP_LIVE_TTL: moved to config.js
// FLEA_PROXY: moved to config.js

// escHtml: moved to utils.js

// weekNumber: moved to utils.js

// normalCdf: moved to utils.js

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
            const closed = (g.season < current || openWeek(g.season) > g.week) && (g.s1 > 0 || g.s2 > 0 || st.scored > 0);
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

function initMatchupsTab(ownerParam) {
    buildMatchupGames();
    const season = matchupCurrentSeason();
    const owners = new Set();
    matchupGames.filter(g => g.season === season).forEach(g => { owners.add(g.o1); owners.add(g.o2); });
    const sorted = [...owners].filter(Boolean).sort((a, b) => a.localeCompare(b));

    const ownerSel = document.getElementById('matchups-owner');
    ownerSel.innerHTML = '';
    ownerSel.appendChild(new Option('🔥 Nail-Biters (all leagues)', NAIL_BITERS));
    sorted.forEach(o => ownerSel.appendChild(new Option(o, o)));
    const saved = chatStore('matchupsOwner');
    const pick = [ownerParam, saved, 'Smokers Haven'].find(o => o && (o === NAIL_BITERS || sorted.includes(o)));
    if (pick) ownerSel.value = pick;

    populateMatchupWeeks(season);

    // Live NFL week from Sleeper, if reachable; the tab works from the JSON alone without it
    chatFetchJson('https://api.sleeper.app/v1/state/nfl').then(state => {
        matchupLiveState = state;
        populateMatchupWeeks(season);
        if (currentActiveTab === 'matchups') renderMatchups();
    }).catch(() => {});
}

function populateMatchupWeeks(season) {
    const weekSel = document.getElementById('matchups-week');
    const weeks = [...new Set(matchupGames.filter(g => g.season === season).map(g => g.week))].sort((a, b) => a - b);
    const def = defaultMatchupWeek(season);
    weekSel.innerHTML = '';
    weeks.forEach(w => weekSel.appendChild(new Option(`${season} Week ${w}${w === def ? ' (current)' : ''}`, w)));
    weekSel.value = def;
}

function seasonTable(league, season) {
    const table = {};
    const allScores = [];
    matchupGames.filter(g => g.league === league && g.season === season && isFinal(g))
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

// meanSd: moved to utils.js

// scoreModel: moved to utils.js

function headToHead(a, b, league) {
    const out = { w: 0, l: 0, t: 0, last: null };
    matchupGames.forEach(g => {
        if (league && g.league !== league) return;
        if (!isFinal(g)) return;
        let mine, theirs;
        if (g.o1 === a && g.o2 === b) { mine = g.s1; theirs = g.s2; }
        else if (g.o1 === b && g.o2 === a) { mine = g.s2; theirs = g.s1; }
        else return;
        if (mine > theirs) out.w++; else if (mine < theirs) out.l++; else out.t++;
        const key = `${g.season}-${String(g.week).padStart(2, '0')}`;
        if (!out.last || key > out.last.key) out.last = { key, season: g.season, week: g.week, mine, theirs, league: g.league };
    });
    return out;
}

// fmtRecord: moved to utils.js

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

// Storylines for a matchup between `me` and `opp`, from every finished game they've played (all leagues):
// revenge games, streaks, playoff history, lopsided or dead-even series, trade partners
// Only games before (season, week), so a finished week's own games don't count as history
function rivalryBadges(me, opp, season, week) {
    const before = g => g.season < season || (g.season === season && g.week < week);
    const games = matchupGames.filter(g => isFinal(g) && before(g) && ((g.o1 === me && g.o2 === opp) || (g.o1 === opp && g.o2 === me)))
        .map(g => {
            const mine = g.o1 === me ? g.s1 : g.s2, theirs = g.o1 === me ? g.s2 : g.s1;
            return { g, mine, theirs, res: mine > theirs ? 'W' : mine < theirs ? 'L' : 'T', playoff: g.week >= playoffStartWeek(g.league, g.season) };
        })
        .sort((x, y) => (x.g.season - y.g.season) || (x.g.week - y.g.week));
    const out = [];
    const n = games.length;
    if (n) {
        const last = games[n - 1];
        const when = `${last.g.season} Wk ${last.g.week}`;
        if (last.res === 'L') out.push({ icon: '😤', text: `Revenge game: lost the last one ${last.mine.toFixed(1)}-${last.theirs.toFixed(1)} (${when})`, tone: 'rose' });
        let streak = 0;
        for (let i = n - 1; i >= 0 && games[i].res === last.res && last.res !== 'T'; i--) streak++;
        if (streak >= 3) out.push(last.res === 'W'
            ? { icon: '🔥', text: `Has won ${streak} straight against ${opp}`, tone: 'emerald' }
            : { icon: '🧊', text: `Has lost ${streak} straight to ${opp}`, tone: 'rose' });
        const margin = Math.abs(last.mine - last.theirs);
        if (margin < 3 && last.res !== 'T') out.push({ icon: '😰', text: `Last meeting was decided by ${margin.toFixed(2)}`, tone: 'amber' });
        else if (margin >= 40) out.push({ icon: '🚜', text: `Last meeting was a ${margin.toFixed(1)}-point ${last.res === 'W' ? 'beatdown by ' + me : 'beatdown by ' + opp}`, tone: 'amber' });
        const po = games.filter(x => x.playoff);
        if (po.length) {
            const pw = po.filter(x => x.res === 'W').length;
            const lastPo = po[po.length - 1];
            out.push({ icon: '🏆', text: po.length === 1
                ? `Met in the ${lastPo.g.season} playoffs (${lastPo.res === 'W' ? 'won' : lastPo.res === 'L' ? 'lost' : 'tied'})`
                : `${po.length} playoff meetings (${pw}-${po.length - pw})`, tone: 'sky' });
        }
        const w = games.filter(x => x.res === 'W').length, l = games.filter(x => x.res === 'L').length;
        if (n >= 6 && w / n >= 0.75) out.push({ icon: '👑', text: `Owns this matchup: ${w}-${l} all time`, tone: 'emerald' });
        else if (n >= 6 && l / n >= 0.75) out.push({ icon: '🪦', text: `Can't beat ${opp}: ${w}-${l} all time`, tone: 'rose' });
        else if (n >= 6 && Math.abs(w - l) <= 1) out.push({ icon: '⚖️', text: `Dead-even series: ${w}-${l} in ${n} games`, tone: 'slate' });
        if (n >= 10) out.push({ icon: '⚔️', text: `Meeting #${n + 1} between these two`, tone: 'slate' });
    }
    const deals = tradesBetween(me, opp);
    if (deals >= 3) out.push({ icon: '🤝', text: `Trade partners: ${deals} deals together`, tone: 'slate' });
    return out;
}

function rivalryBadgesHtml(me, opp, season, week) {
    const tones = {
        rose: 'bg-rose-500/10 text-rose-300 border-rose-500/30', emerald: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
        amber: 'bg-amber-500/10 text-amber-300 border-amber-500/30', sky: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
        slate: 'bg-slate-800 text-slate-300 border-slate-700'
    };
    const badges = rivalryBadges(me, opp, season, week);
    if (!badges.length) return '';
    return `<div class="flex flex-wrap gap-1.5">${badges.map(b => `<span class="border ${tones[b.tone]} text-[11px] font-semibold px-2 py-0.5 rounded-full">${b.icon} ${escHtml(b.text)}</span>`).join('')}</div>`;
}

// --- Live layer: Sleeper matchups + projections for the live week (Sleeper leagues only) ---
function projectionField(league) {
    const fmt = leagueValueFormats[String(league).trim().toLowerCase()] || '';
    if (/_ppr1_/.test(fmt)) return 'pts_ppr';
    if (/_ppr0_/.test(fmt)) return 'pts_std';
    return 'pts_half_ppr';
}

async function getMatchupProjections(season, week) {
    const key = `${season}|${week}`;
    const hit = matchupProjCache[key];
    if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.byPlayer;
    const byPlayer = {};
    try {
        const qs = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map(p => `position[]=${p}`).join('&');
        const arr = await chatFetchJson(`https://api.sleeper.com/projections/nfl/${season}/${week}?season_type=regular&${qs}`);
        arr.forEach(x => { if (x && x.stats) byPlayer[x.player_id] = x.stats; });
    } catch (e) { /* unofficial endpoint; odds fall back to the season model */ }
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

// isSleeperLeagueId: moved to utils.js
// isFleaLeagueId: moved to utils.js

// fleaNum: moved to utils.js

function fleaFetch(endpoint, params) {
    const qs = new URLSearchParams({ endpoint, ...params });
    return chatFetchJson(`${FLEA_PROXY}?${qs}`);
}

// Live Fleaflicker scores + Fleaflicker's own projections (computed with the league's real scoring)
// --- LIVE SCORES WORKER ---
// LIVE_SCORES_ENDPOINT: moved to config.js
const liveSnapshotCache = {};
async function liveSnapshot(season, week) {
    if (!LIVE_SCORES_ENDPOINT) return null;
    const key = `${season}|${week}`;
    const hit = liveSnapshotCache[key];
    if (hit && Date.now() - hit.ts < MATCHUP_LIVE_TTL) return hit.promise;
    const promise = chatFetchJson(`${LIVE_SCORES_ENDPOINT}?season=${season}&week=${week}`).catch(() => null);
    liveSnapshotCache[key] = { ts: Date.now(), promise };
    return promise;
}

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
    const hit = matchupLiveCache[key];
    if (hit && Date.now() - hit.ts < MATCHUP_LIVE_TTL) return;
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
        let remaining = 0, remainingVar = 0, left = 0, hasProj = false;
        (m.starters || []).filter(p => p && p !== '0').forEach(pid => {
            const st = proj[pid];
            const pr = st ? (st[field] ?? st.pts_half_ppr ?? st.pts_ppr ?? 0) : 0;
            if (st) hasProj = true;
            // Approximation: a starter still on 0 points is treated as yet to play
            if (!(pts[pid] > 0) && pr > 0) {
                left++;
                remaining += pr;
                remainingVar += (0.5 * pr) ** 2; // single-player weekly sd ~ half the projection
            }
        });
        const points = Number(m.points) || 0;
        sides[owner] = { points, projected: points + remaining, sd: Math.sqrt(remainingVar), left, hasProj };
    });
    matchupLiveCache[key] = { ts: Date.now(), sides };
}

function stopMatchupRefresh() {
    if (matchupRefreshTimer) clearInterval(matchupRefreshTimer);
    matchupRefreshTimer = null;
}

async function refreshMatchupLive(games) {
    const live = games.filter(g => isLiveWeek(g.season, g.week) &&
        (isSleeperLeagueId(g.leagueId) || (FLEA_PROXY && isFleaLeagueId(g.leagueId))));
    if (!live.length) return;
    const results = await Promise.allSettled(live.map(loadLiveLeague));
    if (results.some(r => r.status === 'fulfilled') && currentActiveTab === 'matchups') renderMatchups(true);
}

function openH2HFrom(btn) {
    document.getElementById('h2h-mgr-1').value = btn.dataset.a;
    document.getElementById('h2h-mgr-2').value = btn.dataset.b;
    calculateH2H();
    switchTab('h2h');
}

// --- Nail-Biters: every game in every league this week, closest first ---
// NAIL_BITERS: moved to config.js
// NAIL_MARGIN: moved to config.js
// NAIL_ODDS: moved to config.js
// TOSSUP_ODDS: moved to config.js

function renderNailBiters(season, week, fromLive) {
    const grid = document.getElementById('matchups-grid');
    const summary = document.getElementById('matchups-summary');
    const games = matchupGames.filter(g => g.season === season && g.week === week);
    if (!games.length) {
        summary.innerHTML = '';
        grid.innerHTML = `<p class="text-sm text-slate-400">No games found in week ${week}.</p>`;
        document.getElementById('matchups-footnote').innerText = '';
        return;
    }

    const items = games.map(g => {
        const final = isFinal(g);
        const liveWeek = isLiveWeek(g.season, g.week);
        const sides = liveWeek ? ((matchupLiveCache[`${g.leagueId}|${g.week}`] || {}).sides || {}) : {};
        const l1 = sides[g.o1], l2 = sides[g.o2];
        const p1s = l1 ? l1.points : g.s1, p2s = l2 ? l2.points : g.s2;
        let p1 = null, status, oddsLabel = '', closeness;
        if (final) {
            status = 'Final';
            closeness = Math.abs(g.s1 - g.s2);
        } else {
            const { table, allScores } = seasonTable(g.league, season);
            const m1 = scoreModel(table[g.o1], allScores), m2 = scoreModel(table[g.o2], allScores);
            let mu = m1.mean - m2.mean, sigma = Math.hypot(m1.sd, m2.sd);
            oddsLabel = 'Season model';
            if (l1 && l2 && l1.hasProj && l2.hasProj) {
                mu = l1.projected - l2.projected;
                sigma = Math.hypot(l1.sd, l2.sd);
                oddsLabel = 'Live projection';
            }
            p1 = sigma < 0.5 ? (mu > 0 ? 1 : mu < 0 ? 0 : 0.5) : normalCdf(mu / sigma);
            status = p1s > 0 || p2s > 0 ? 'Live' : 'Upcoming';
            closeness = Math.abs(p1 - 0.5);
        }
        const nail = final ? closeness < NAIL_MARGIN : status === 'Live' && p1 >= NAIL_ODDS[0] && p1 <= NAIL_ODDS[1];
        const tossup = status === 'Upcoming' && p1 >= TOSSUP_ODDS[0] && p1 <= TOSSUP_ODDS[1];
        return { g, final, status, p1, oddsLabel, closeness, nail, tossup, l1, l2, p1s, p2s };
    });
    const group = { Live: 0, Upcoming: 1, Final: 2 };
    items.sort((a, b) => group[a.status] - group[b.status] || a.closeness - b.closeness);

    const cards = items.map(it => {
        const { g } = it;
        const badgeCls = it.status === 'Live' ? 'bg-amber-500 text-slate-900' : it.status === 'Final' ? 'bg-slate-600 text-white' : 'bg-slate-700 text-slate-200';
        const won1 = it.final && g.s1 > g.s2, won2 = it.final && g.s2 > g.s1;
        const side = (owner, team, pts, live, won, right) => `
                    <div class="min-w-0 ${right ? 'text-right' : 'text-left'}">
                        <p class="font-bold truncate ${won ? 'text-emerald-300' : 'text-white'}">${escHtml(owner)}</p>
                        <p class="text-[11px] text-slate-400 truncate">${escHtml(team)}</p>
                        <p class="text-2xl font-extrabold ${it.final || pts > 0 ? 'text-white' : 'text-slate-600'}">${it.final || pts > 0 ? pts.toFixed(2) : '—'}</p>
                        ${!it.final && live && live.hasProj ? `<p class="text-[11px] text-sky-300">Proj ${live.projected.toFixed(1)}${live.left ? ` · ${live.left} left` : ''}</p>` : ''}
                    </div>`;
        const odds = it.p1 === null ? `<p class="text-xs text-slate-300 text-center">Decided by <strong class="text-white">${it.closeness.toFixed(2)}</strong> pts</p>` : `
                    <div class="space-y-1">
                        <div class="flex justify-between text-xs font-semibold">
                            <span class="text-accent">${Math.round(it.p1 * 100)}%</span>
                            <span class="text-slate-500">${it.oddsLabel}</span>
                            <span class="text-slate-300">${Math.round((1 - it.p1) * 100)}%</span>
                        </div>
                        <div class="h-2 rounded-full bg-slate-700 overflow-hidden"><div class="h-full bg-accent" style="width:${(it.p1 * 100).toFixed(1)}%"></div></div>
                    </div>`;
        return `
                    <div class="bg-cardbg border ${it.nail ? 'border-amber-500/60' : it.tossup ? 'border-sky-500/40' : 'border-slate-700'} rounded-xl p-4 shadow-sm space-y-3">
                        <div class="flex justify-between items-center gap-2">
                            <span class="text-sm font-semibold text-accent truncate">${escHtml(g.league)}</span>
                            <span class="flex items-center gap-1.5 shrink-0">${it.nail ? '<span class="text-[10px] font-bold text-amber-300">🔥 NAIL-BITER</span>' : it.tossup ? '<span class="text-[10px] font-bold text-sky-300">⚖️ TOSS-UP</span>' : ''}<span class="${badgeCls} text-[10px] font-bold px-2 py-0.5 rounded">${it.status.toUpperCase()}</span></span>
                        </div>
                        <div class="grid grid-cols-[1fr_auto_1fr] items-start gap-3">
                            ${side(g.o1, g.team1, it.p1s, it.l1, won1, false)}
                            <div class="text-slate-500 font-bold text-sm pt-6">VS</div>
                            ${side(g.o2, g.team2, it.p2s, it.l2, won2, true)}
                        </div>
                        ${rivalryBadgesHtml(g.o1, g.o2, g.season, g.week)}
                        ${odds}
                        <div class="flex justify-end text-xs"><button onclick="openH2HFrom(this)" data-a="${escHtml(g.o1)}" data-b="${escHtml(g.o2)}" class="text-accent hover:underline font-semibold">Full H2H →</button></div>
                    </div>`;
    });

    const leagueCount = new Set(games.map(g => g.league)).size;
    const nails = items.filter(it => it.nail).length;
    const tossups = items.filter(it => it.tossup).length;
    const anyLive = items.some(it => it.status === 'Live');
    summary.innerHTML = `<div class="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 text-sm text-slate-300">Week ${week}: <strong class="text-white">${games.length}</strong> games across <strong class="text-white">${leagueCount}</strong> leagues · <strong class="text-amber-300">${nails}</strong> nail-biter${nails === 1 ? '' : 's'}${tossups ? ` · <strong class="text-sky-300">${tossups}</strong> toss-up${tossups === 1 ? '' : 's'}` : ''}, closest first${anyLive ? ' <span class="text-amber-400 font-semibold">· live</span>' : ''}</div>`;
    grid.innerHTML = cards.join('');

    const liveWeek = isLiveWeek(season, week);
    document.getElementById('matchups-footnote').innerText = `Live games come first, then upcoming, then finals. Open games are sorted by how close the win odds are to 50/50, finals by the final margin. Nail-biter = a live game with odds between ${NAIL_ODDS[0] * 100}% and ${NAIL_ODDS[1] * 100}%, or a final decided by under ${NAIL_MARGIN} points. Toss-up = an upcoming game with odds between ${TOSSUP_ODDS[0] * 100}% and ${TOSSUP_ODDS[1] * 100}%.${liveWeek ? ' Live scores refresh every 60 seconds.' : ''}`;
    scheduleMatchupRefresh(games, liveWeek, fromLive);
}

function scheduleMatchupRefresh(games, liveWeek, fromLive) {
    if (fromLive) return;
    stopMatchupRefresh();
    if (!liveWeek) return;
    refreshMatchupLive(games);
    matchupRefreshTimer = setInterval(() => {
        if (currentActiveTab !== 'matchups' || document.hidden) return;
        refreshMatchupLive(games);
    }, MATCHUP_LIVE_TTL);
}

function renderMatchups(fromLive = false) {
    if (!matchupGames) return;
    const owner = document.getElementById('matchups-owner').value;
    const week = parseInt(document.getElementById('matchups-week').value, 10);
    const season = matchupCurrentSeason();
    const grid = document.getElementById('matchups-grid');
    const summary = document.getElementById('matchups-summary');
    chatStore('matchupsOwner', owner);
    if (!fromLive) updateUrlParams();
    if (owner === NAIL_BITERS) return renderNailBiters(season, week, fromLive);

    const games = matchupGames.filter(g => g.season === season && g.week === week && (g.o1 === owner || g.o2 === owner));
    if (!games.length) {
        summary.innerHTML = '';
        grid.innerHTML = `<p class="text-sm text-slate-400">No matchups found for ${escHtml(owner)} in week ${week}.</p>`;
        document.getElementById('matchups-footnote').innerText = '';
        return;
    }

    const cards = [];
    let expectedWins = 0, oddsCount = 0, finalW = 0, finalL = 0, finalT = 0, anyLive = false;

    games.forEach(g => {
        const meIs1 = g.o1 === owner;
        const me = { owner, team: meIs1 ? g.team1 : g.team2, score: meIs1 ? g.s1 : g.s2 };
        const opp = { owner: meIs1 ? g.o2 : g.o1, team: meIs1 ? g.team2 : g.team1, score: meIs1 ? g.s2 : g.s1 };
        const { table, size, allScores } = seasonTable(g.league, season);
        const final = isFinal(g);
        const liveWeek = isLiveWeek(g.season, g.week);
        const liveSides = (matchupLiveCache[`${g.leagueId}|${g.week}`] || {}).sides || {};
        const meLive = liveWeek ? liveSides[me.owner] : null;
        const oppLive = liveWeek ? liveSides[opp.owner] : null;

        let pWin = null, status, oddsLabel = '';
        if (final) {
            status = 'Final';
            if (me.score > opp.score) finalW++; else if (me.score < opp.score) finalL++; else finalT++;
        } else {
            const mm = scoreModel(table[me.owner], allScores);
            const om = scoreModel(table[opp.owner], allScores);
            let mu = mm.mean - om.mean, sigma = Math.hypot(mm.sd, om.sd);
            oddsLabel = 'Season model';
            if (meLive && oppLive && meLive.hasProj && oppLive.hasProj) {
                mu = meLive.projected - oppLive.projected;
                sigma = Math.hypot(meLive.sd, oppLive.sd);
                oddsLabel = 'Live projection';
            }
            pWin = sigma < 0.5 ? (mu > 0 ? 1 : mu < 0 ? 0 : 0.5) : normalCdf(mu / sigma);
            expectedWins += pWin;
            oddsCount++;
            const started = (meLive && meLive.points > 0) || (oppLive && oppLive.points > 0) || me.score > 0 || opp.score > 0;
            status = started ? 'Live' : 'Upcoming';
            if (started) anyLive = true;
        }

        const leagueH2H = headToHead(me.owner, opp.owner, g.league);
        const allH2H = headToHead(me.owner, opp.owner, null);

        const side = (s, live, isMe) => {
            const row = table[s.owner];
            const rec = row ? fmtRecord(row) : '0-0';
            const avg = row && row.scores.length ? (row.pf / row.scores.length).toFixed(1) : '—';
            const form = row ? row.results.slice(-5).map(r => `<span class="inline-block w-4 text-center rounded text-[10px] font-bold ${r === 'W' ? 'bg-emerald-500/20 text-emerald-300' : r === 'L' ? 'bg-rose-500/20 text-rose-300' : 'bg-slate-700 text-slate-300'}">${r}</span>`).join(' ') : '';
            const shownScore = live ? live.points : s.score;
            const scoreHtml = (final || shownScore > 0) ? `<p class="text-3xl font-extrabold text-white">${shownScore.toFixed(2)}</p>` : `<p class="text-3xl font-extrabold text-slate-600">—</p>`;
            const projHtml = !final && live && live.hasProj ? `<p class="text-xs text-sky-300">Proj ${live.projected.toFixed(1)}${live.left ? ` · ${live.left} left` : ''}</p>` : '';
            return `
                        <div class="${isMe ? 'text-left' : 'text-right'} space-y-1 min-w-0">
                            <p class="font-bold ${isMe ? 'text-accent' : 'text-white'} truncate" title="${escHtml(s.team)}">${escHtml(s.owner)}</p>
                            <p class="text-xs text-slate-400 truncate">${escHtml(s.team)}</p>
                            ${scoreHtml}
                            ${projHtml}
                            <p class="text-xs text-slate-300">${rec}${row ? ` · #${row.rank} of ${size}` : ''} · ${avg} avg</p>
                            <p class="space-x-0.5">${form}</p>
                        </div>`;
        };

        let resultBadge = '';
        if (final) {
            const r = me.score > opp.score ? ['WIN', 'bg-emerald-600'] : me.score < opp.score ? ['LOSS', 'bg-rose-600'] : ['TIE', 'bg-slate-600'];
            resultBadge = `<span class="${r[1]} text-white text-[10px] font-bold px-2 py-0.5 rounded">${r[0]}</span>`;
        } else {
            resultBadge = `<span class="${status === 'Live' ? 'bg-amber-500 text-slate-900' : 'bg-slate-700 text-slate-200'} text-[10px] font-bold px-2 py-0.5 rounded">${status.toUpperCase()}</span>`;
        }

        const oddsHtml = pWin === null ? '' : `
                    <div class="space-y-1">
                        <div class="flex justify-between text-xs font-semibold">
                            <span class="text-accent">${Math.round(pWin * 100)}%</span>
                            <span class="text-slate-500">Win odds · ${oddsLabel}</span>
                            <span class="text-slate-300">${Math.round((1 - pWin) * 100)}%</span>
                        </div>
                        <div class="h-2 rounded-full bg-slate-700 overflow-hidden"><div class="h-full bg-accent" style="width:${(pWin * 100).toFixed(1)}%"></div></div>
                    </div>`;

        const sim = final ? null : simulateLeague(g.league);
        const simRow = sim && sim.rows.find(r => r.owner === me.owner);
        const playoffHtml = !simRow ? '' : `
                    <p class="text-xs text-slate-300">🎲 Playoff odds <strong class="text-white">${pct(simRow.playoff)}</strong>${sim.nextWeek === g.week && simRow.ifW !== null && simRow.ifL !== null
                ? ` · with a win <strong class="text-emerald-300">${pct(simRow.ifW)}</strong> · with a loss <strong class="text-rose-300">${pct(simRow.ifL)}</strong>` : ''}</p>${sim.nextWeek === g.week && simRow.scenario ? `<p class="text-xs text-amber-200">${escHtml(simRow.scenario)}</p>` : ''}`;

        const last = leagueH2H.last;
        const lastHtml = last ? `Last met ${last.season} Wk ${last.week}: ${last.mine > last.theirs ? 'won' : last.mine < last.theirs ? 'lost' : 'tied'} ${last.mine.toFixed(2)}-${last.theirs.toFixed(2)}` : 'First meeting in this league';
        const allGames = allH2H.w + allH2H.l + allH2H.t;
        const leagueGames = leagueH2H.w + leagueH2H.l + leagueH2H.t;

        cards.push(`
                    <div class="bg-cardbg border border-slate-700 rounded-xl p-5 shadow-sm space-y-4">
                        <div class="flex justify-between items-center gap-2">
                            <span class="text-sm font-semibold text-accent truncate">${escHtml(g.league)}</span>
                            ${resultBadge}
                        </div>
                        <div class="grid grid-cols-[1fr_auto_1fr] items-start gap-3">
                            ${side(me, meLive, true)}
                            <div class="text-slate-500 font-bold text-sm pt-8">VS</div>
                            ${side(opp, oppLive, false)}
                        </div>
                        ${rivalryBadgesHtml(me.owner, opp.owner, g.season, g.week)}
                        ${oddsHtml}
                        ${playoffHtml}
                        <div class="border-t border-slate-800 pt-3 flex flex-wrap justify-between items-center gap-2 text-xs">
                            <div class="space-y-0.5 text-slate-300">
                                <p><strong>H2H in this league:</strong> ${leagueGames ? fmtRecord(leagueH2H) : '0-0'} · <strong>All leagues:</strong> ${allGames ? fmtRecord(allH2H) : '0-0'}</p>
                                <p class="text-slate-400">${lastHtml}</p>
                            </div>
                            <button onclick="openH2HFrom(this)" data-a="${escHtml(me.owner)}" data-b="${escHtml(opp.owner)}" class="text-accent hover:underline font-semibold">Full H2H →</button>
                        </div>
                    </div>`);
    });

    const finals = finalW + finalL + finalT;
    const parts = [`<strong class="text-white">${games.length}</strong> matchup${games.length === 1 ? '' : 's'} in week ${week}`];
    if (finals) parts.push(`went <strong class="text-white">${finalW}-${finalL}${finalT ? '-' + finalT : ''}</strong>`);
    if (oddsCount) parts.push(`projected <strong class="text-white">${expectedWins.toFixed(1)}</strong> wins in ${oddsCount} open game${oddsCount === 1 ? '' : 's'}`);
    summary.innerHTML = `<div class="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 text-sm text-slate-300">${escHtml(owner)}: ${parts.join(' · ')}${anyLive ? ' <span class="text-amber-400 font-semibold">· live</span>' : ''}</div>`;
    grid.innerHTML = cards.join('');

    const liveWeek = isLiveWeek(season, week);
    document.getElementById('matchups-footnote').innerText = liveWeek
        ? `Live scores and projections refresh every 60 seconds: Sleeper leagues use Sleeper projections (a starter still on 0 points counts as yet to play)${FLEA_PROXY ? ', Fleaflicker leagues use Fleaflicker\'s own projections and players-left counts' : ''}. Records and odds use completed games only.`
        : 'Win odds come from each team\'s scoring this season, blended toward the league average. Records and head-to-head use completed games only.';

    scheduleMatchupRefresh(games, liveWeek, fromLive);
}

// --- TAB: PLAYOFF ODDS SIMULATOR ---
// PLAYOFF_SIMS: moved to config.js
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
    // Plain-words line for the team's week: clinch / elimination scenarios, else what a win or loss does
    const playoffScenario = (i, p, pW, pL) => {
        if (p >= SURE) return 'In the playoffs in every simulation.';
        if (p <= NONE) return 'Out of the playoffs in every simulation.';
        if (pW === null || pL === null) return '';
        const parts = [];
        if (pW >= SURE) parts.push('Clinches a spot with a win.');
        else {
            const h = bestHelp(i, 1, 'max');
            if (h && h.odds >= SURE) parts.push(`Clinches with a win and a ${h.loser} loss.`);
        }
        if (pL <= NONE) parts.push('Eliminated with a loss.');
        else {
            const h = bestHelp(i, 0, 'min');
            if (h && h.odds <= NONE) parts.push(`Eliminated with a loss and a ${h.winner} win.`);
        }
        if (parts.length < 2) {
            const swing = pW - pL;
            if (swing >= 0.25) parts.push(`Huge week: a win means ${pct(pW)}, a loss ${pct(pL)}.`);
            else if (parts.length) { /* the clinch or elimination line says enough */ }
            else if (pL >= 0.95) parts.push(`Nearly locked in: still ${pct(pL)} even with a loss.`);
            else if (pW <= 0.05) parts.push(`Long shot: only ${pct(pW)} even with a win.`);
            else parts.push(`A win means ${pct(pW)}, a loss ${pct(pL)}.`);
        }
        return parts.join(' ');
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
            scenario: playoffScenario(i, made[i] / N, ifWn[i] ? ifW[i] / ifWn[i] : null, ifLn[i] ? ifL[i] / ifLn[i] : null)
        };
    }).sort((a, b) => b.playoff - a.playoff || b.projWins - a.projWins);

    const result = { cacheKey, league, season, cfg, playoffTeams, byes, nextWeek, rows, n, draftRule };
    playoffSimCache[league] = result;
    return result;
}

// simulateBracket: moved to utils.js

// Rookie draft order rule from leagues.json (rookie_draft_order), checked against past drafts:
//   playoff_finish (default): everyone in reverse regular-season standings, except the 3rd place
//     team, runner-up and champion, who pick last in that order
//   finals: same, but only the runner-up and champion move to the end
//   standings: reverse regular-season standings for every team
function rookieDraftRule(league) {
    const r = String(leagueRules(league).rookie_draft_order || '').toLowerCase();
    return ['finals', 'standings'].includes(r) ? r : 'playoff_finish';
}
