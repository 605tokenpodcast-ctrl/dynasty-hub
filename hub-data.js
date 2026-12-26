// hub-data.js: Shared stats layer: buildHubData() and the season/game/trade helpers built on the master JSON. Owns hubCache, playerMetaNorm and undraftedPickYearsCache (initApp in app.js resets them on a data reload).
// Classic script, loaded after utils.js and before tabs/*.js and app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- SHARED STATS LAYER: lineups, waiver moves, season tables, Elo, hindsight trade values ---
// Built once from the master JSON and reused by the Analytics, award and Season Review tabs.
let hubCache = null;
let playerMetaNorm = null;
function playerMetaByNorm() {
    if (!playerMetaNorm) {
        playerMetaNorm = {};
        Object.keys(playerMeta).forEach(k => { playerMetaNorm[normalizePlayerName(k)] = playerMeta[k]; });
    }
    return playerMetaNorm;
}

// parseLineupList: moved to utils.js

// parseNameList: moved to utils.js

function sectionRows(leagueName, type) {
    const out = [];
    let section = '';
    (globalMasterData[leagueName] || []).forEach(r => {
        const col0 = String(r[0] || '').trim();
        const sec = getSectionType(col0);
        if (sec) { section = sec; return; }
        if (section === type && col0 && !isColumnHeaderRow(col0)) out.push(r);
    });
    return out;
}

// Value of one traded item today: players by FantasyCalc value, future picks by pick value,
// past picks by the player they turned into (0 when we don't know who was drafted)
function hindsightItemValue(item, leagueName) {
    const s = String(item || '').trim();
    const drafted = s.match(/Resulted in drafting:\s*(.+?)\s*\(([A-Z/]+)\)\s*$/) || s.match(/Resulted in drafting:\s*(.+)$/);
    if (drafted) return { label: s, value: playerValueByName(drafted[1], leagueName) };
    const pick = s.match(/^(\d{4})\s+Round\s+(\d+)/i);
    if (pick) {
        // Still a pick only while its draft hasn't happened, i.e. teams in the league still hold that year's picks.
        // A pick past the league's max_rookie_rounds is void (value 0), even if that year is still undrafted.
        const yr = parseInt(pick[1], 10);
        if (/->\s*pick (?:removed|unused)/i.test(s) || pickIsRemoved(leagueName, yr, pick[2])) return { label: s, value: 0 };
        return { label: s, value: undraftedPickYears(leagueName).has(yr) ? scoreDraftPickKTC(s, leagueName) : 0 };
    }
    const m = s.match(/^(.*?)\s*\(([A-Z/]+)(?:\s*-\s*[A-Z]+)?\)$/);
    return { label: s, value: playerValueByName(m ? m[1] : s, leagueName) };
}

// Draft years whose picks teams in this league still hold (from the rosters' Future Draft Picks)
const undraftedPickYearsCache = {};
function undraftedPickYears(leagueName) {
    if (undraftedPickYearsCache[leagueName]) return undraftedPickYearsCache[leagueName];
    const years = new Set();
    sectionRows(leagueName, 'rosters').forEach(r => {
        (String(r[4] || '').match(/\b20\d\d\b/g) || []).forEach(y => years.add(parseInt(y, 10)));
    });
    return (undraftedPickYearsCache[leagueName] = years);
}

function playerValueByName(name, leagueName) {
    const values = getValueFormat(leagueName);
    const clean = String(name || '').trim();
    return values.players[clean] || values.norm[normalizePlayerName(clean)] || 0;
}

// Splits "A received: [x, y] <---> B received: [z]" into sides with today's values
function hindsightTrade(breakdown, leagueName) {
    return String(breakdown || '').split(' <---> ').map(side => {
        const m = side.match(/^(.*?) received: \[(.*)\]$/);
        if (!m) return null;
        const items = m[2] === 'Nothing' ? [] : m[2].split(/,\s*(?![^()]*\))/).map(x => hindsightItemValue(x, leagueName));
        return { team: m[1].trim(), owner: getMasterOwner(m[1].trim()), items, value: items.reduce((a, b) => a + b.value, 0) };
    }).filter(Boolean);
}

// Every finished game that counts, the standings and the playoff brackets of every league (collectRecordsData), built once
let allGamesCache = null;
function allGamesData() {
    return allGamesCache || (allGamesCache = collectRecordsData('ALL'));
}

// Did this week count for this team? Always in the regular season. In the playoffs only when it played a game that counts:
// one of the bracket, or a 3rd place game that counts. So not in a bye week, in a consolation game or once it's out. A round
// that is still being played counts for the teams left in it, but not for the best seeds when they have a bye. A league that
// is left out of the records has no bracket to go by, so there every week counts.
function weekCounts(league, season, weekNum, owner) {
    const bracket = allGamesData().brackets[`${league}||${season}`];
    if (weekNum < playoffStartWeek(league, season) || !bracket) return true;
    const { rounds, alive, third } = bracket, last = rounds[rounds.length - 1];
    if (last && weekNum <= last.week) return [...rounds.flatMap(r => r.games), third].some(g => g && g.weekNum === weekNum && (g.t1 === owner || g.t2 === owner));
    const byes = 2 ** Math.ceil(Math.log2(alive.length)) - alive.length;
    return alive.length > 1 && alive.indexOf(owner) >= byes;
}

// Finished games by pair of managers ("a||b", sorted), oldest first
function pairIndex() {
    const data = allGamesData();
    if (!data.pairs) {
        data.pairs = {};
        [...data.games].sort((x, y) => x.season - y.season || x.weekNum - y.weekNum).forEach(g => {
            const k = [g.t1, g.t2].sort().join('||');
            (data.pairs[k] = data.pairs[k] || []).push(g);
        });
    }
    return data.pairs;
}

// Every finished game that counts between two managers in any league, oldest first and from a's side. playoff marks
// the bracket games and round names them ("Semifinal", "Championship", "3rd place"); consolation games aren't in here.
function pairGames(a, b) {
    return (pairIndex()[[a, b].sort().join('||')] || []).map(g => {
        const mine = g.t1 === a ? g.s1 : g.s2, theirs = g.t1 === a ? g.s2 : g.s1;
        return {
            league: g.league, season: g.season, week: g.week, weekNum: g.weekNum, mine, theirs, margin: mine - theirs,
            res: mine > theirs ? 'W' : mine < theirs ? 'L' : 'T', playoff: g.playoffCounts, round: g.round
        };
    });
}

// How often two managers met in consolation games, for the texts that say those are left out
const consolationMeetings = (a, b) => buildHubData().uncounted.games.filter(g => [a, b].includes(g.t1) && [a, b].includes(g.t2)).length;

// Everyone a manager has played, most meetings first: [{ owner, n, w, l, t, ... }] (seriesSummary of each series)
function rivalList(owner) {
    return Object.keys(pairIndex()).map(k => k.split('||')).filter(pair => pair.includes(owner))
        .map(([a, b]) => a === owner ? b : a)
        .map(rival => ({ owner: rival, ...seriesSummary(pairGames(owner, rival)) }))
        .sort((a, b) => b.n - a.n || a.owner.localeCompare(b.owner));
}

// games and lineups hold only what counts: finished games, and the lineups of the teams that played them. uncounted has the
// rest, { games, lineups }: the consolation games, and the lineups of teams that played one, had a bye or were out of the
// title race. No record, rating or award may use those, only a page that shows such a game.
function buildHubData() {
    if (hubCache) return hubCache;
    const { games, consolation, standings, brackets } = allGamesData();
    const lineups = [], moves = [], trades = [], uncounted = { games: consolation, lineups: [] };
    const played = new Set(gameSides(games).map(x => [x.g.league, x.g.season, x.g.weekNum, x.owner].join('||')));

    Object.keys(globalMasterData).forEach(league => {
        if (!Array.isArray(globalMasterData[league]) || isAwardExcluded(league)) return;
        sectionRows(league, 'lineups').forEach(r => {
            const score = parseFloat(r[3]) || 0, season = parseInt(r[0], 10) || 0, weekNum = weekNumber(r[1]), owner = getMasterOwner(r[2]);
            if (score <= 0 || isOpenWeek(r[0], weekNum)) return;
            (played.has([league, season, weekNum, owner].join('||')) ? lineups : uncounted.lineups).push({
                league, season, week: String(r[1]), weekNum, team: String(r[2] || '').trim(), owner,
                score, optimal: Math.max(parseFloat(r[4]) || 0, score),
                starters: parseLineupList(r[5]), bench: parseLineupList(r[6])
            });
        });
        sectionRows(league, 'moves').forEach(r => {
            moves.push({
                league, season: parseInt(r[0], 10) || 0, weekNum: weekNumber(r[1]), date: r[2],
                owner: getMasterOwner(r[3]), type: String(r[4] || ''),
                added: parseNameList(r[5]), dropped: parseNameList(r[6]),
                bid: parseFloat(r[7]) || 0
            });
        });
        sectionRows(league, 'trades').forEach(r => {
            if (!r[3] || !r[4]) return;
            const sides = hindsightTrade(r[4], league);
            if (sides.length < 2) return;
            trades.push({ league, season: parseInt(r[0], 10) || 0, date: r[1], weekNum: weekNumber(r[2]), ts: tradeTimestamp(r), raw: r[4], row: r, sides });
        });
    });

    // Season tables: regular-season record, PF/PA, seed, finish, Sacko for every league-season
    const seasons = {};
    const key = (l, s) => `${l}||${s}`;
    games.forEach(g => {
        if (g.weekNum >= playoffStartWeek(g.league, g.season)) return;
        const st = seasons[key(g.league, g.season)] = seasons[key(g.league, g.season)] || { league: g.league, season: g.season, teams: {} };
        [[g.t1, g.s1, g.s2], [g.t2, g.s2, g.s1]].forEach(([o, pf, pa]) => {
            const t = st.teams[o] = st.teams[o] || { owner: o, w: 0, l: 0, t: 0, pf: 0, pa: 0, scores: [] };
            t.pf += pf; t.pa += pa; t.scores.push(pf);
            if (pf > pa) t.w++; else if (pf < pa) t.l++; else t.t++;
        });
    });
    // Median-game leagues: a second result every regular-season week, so records and seeds match the league's
    const medWeeks = {};
    games.forEach(g => {
        if (g.weekNum >= playoffStartWeek(g.league, g.season) || !hasMedianGame(g.league, g.season)) return;
        const k = `${key(g.league, g.season)}||${g.weekNum}`;
        const mw = medWeeks[k] = medWeeks[k] || { st: seasons[key(g.league, g.season)], list: [] };
        mw.list.push([g.t1, g.s1], [g.t2, g.s2]);
    });
    Object.values(medWeeks).forEach(({ st, list }) => medianResults(list).forEach(([o, res]) => { st.teams[o][res]++; }));
    standings.forEach(s => {
        const st = seasons[key(s.league, s.season)] = seasons[key(s.league, s.season)] || { league: s.league, season: s.season, teams: {} };
        const t = st.teams[s.owner] = st.teams[s.owner] || { owner: s.owner, w: s.w, l: s.l, t: s.t, pf: s.pf, pa: 0, scores: [] };
        // The league's own standings win over the sum of its saved games, when both cover the same games: Sleeper
        // rescored some old weeks after the fact, which changed a few results in Fish's League 2018 and 2019
        if (s.w + s.l + s.t === t.w + t.l + t.t) Object.assign(t, { w: s.w, l: s.l, t: s.t, pf: s.pf });
        t.placement = s.placement;
        t.madePlayoffs = s.madePlayoffs;
        if (/league champion/i.test(s.placement)) st.champ = s.owner;
        else if (/runner-up/i.test(s.placement)) st.runner = s.owner;
        else if (/3rd place/i.test(s.placement)) st.third = s.owner;
    });
    Object.values(seasons).forEach(st => {
        st.complete = !!st.champ;
        st.bracket = brackets[key(st.league, st.season)] || { field: [], rounds: [], alive: [], third: null };
        // Same record: a playoff team ranks above one that missed, then points for
        st.ranked = Object.values(st.teams).sort((a, b) => (b.w + b.t / 2) - (a.w + a.t / 2) || !!b.madePlayoffs - !!a.madePlayoffs || b.pf - a.pf);
        st.ranked.forEach((t, i) => { t.seed = i + 1; });
        if (st.complete && st.ranked.length >= 4) st.sacko = st.ranked[st.ranked.length - 1].owner;
        // Playoff games for this season, in week order
        st.playoffGames = games.filter(g => g.league === st.league && g.season === st.season && g.playoffCounts)
            .sort((a, b) => a.weekNum - b.weekNum);
    });

    hubCache = { games, standings, lineups, moves, trades, seasons, uncounted, elo: computeElo(games) };
    hubCache.pickups = computePickups(hubCache);
    return hubCache;
}

function seasonOf(league, season) {
    return buildHubData().seasons[`${league}||${season}`];
}

// computeElo: moved to utils.js

// Every pickup (waiver or free agent), with the starting points that player scored for the team afterwards. When a team
// picks up the same player again, the points from then on belong to the new pickup, so every start counts once
function computePickups(hub) {
    const lineupsByTeam = {}, nextWeek = {}; // nextWeek: team and player -> the week of the pickup after this one
    hub.lineups.forEach(l => {
        (lineupsByTeam[`${l.league}||${l.season}||${l.owner}`] = lineupsByTeam[`${l.league}||${l.season}||${l.owner}`] || []).push(l);
        l.starterByName = new Map(l.starters.map(s => [normalizePlayerName(s.name), s])); // names normalized once
    });
    const pickups = hub.moves.filter(m => /waiver|free agent/i.test(m.type)).flatMap(m =>
        m.added.map(player => ({ ...m, player, pts: 0, starts: 0, best: null, bid: m.bid / m.added.length })));
    const newestFirst = [...pickups].sort((a, b) => b.weekNum - a.weekNum || Date.parse(b.date) - Date.parse(a.date));
    newestFirst.forEach(p => {
        const team = `${p.league}||${p.season}||${p.owner}`, name = normalizePlayerName(p.player.name), key = `${team}||${name}`;
        const end = nextWeek[key] ?? Infinity;
        (lineupsByTeam[team] || []).filter(l => l.weekNum >= p.weekNum && l.weekNum < end).forEach(l => {
            const st = l.starterByName.get(name);
            if (!st) return;
            p.pts += st.pts;
            p.starts++;
            if (!p.best || st.pts > p.best.pts) p.best = { pts: st.pts, week: l.week, weekNum: l.weekNum };
        });
        nextWeek[key] = p.weekNum;
    });
    return pickups;
}
