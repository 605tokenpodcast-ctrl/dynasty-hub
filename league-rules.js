// league-rules.js: per-league rules and season helpers: leagues.json loading (loadLeagueConfig), score
// corrections, 3rd places that don't count, playoff ties, league profiles, season lists, open weeks, playoff start week /
// playoff teams, and the exclude_from_records flag. Owns leagueRulesByName and its caches (initApp in app.js
// resets the caches).
// Classic script, loaded after utils.js and before hub-data.js, awards.js, tabs/*.js and app.js (see index.html).
// Top-level code here only declares functions/state; calls into other scripts happen at runtime.

// --- LEAGUE RULES (leagues.json) ---
// DEFAULT_LEAGUE_RULES: moved to config.js
let leagueRulesByName = {};

function loadLeagueConfig(cfg) {
    leagueRulesByName = {};
    (cfg.leagues || []).forEach(lg => {
        if (lg.merge_into) return; // history-only entries use the rules of the league they merge into
        leagueRulesByName[String(lg.name || '').trim().toLowerCase()] = { ...DEFAULT_LEAGUE_RULES, ...lg };
    });
}

// Commissioner score changes Sleeper keeps out of its matchup feed (e.g. an illegal-lineup penalty):
// leagues.json lists them per league as score_corrections [{ season, week, team, points, note }],
// and the saved game scores are replaced once, right after the data loads, so every tab agrees
// with the league's standings.
function applyScoreCorrections() {
    Object.keys(globalMasterData).forEach(league => {
        const fixes = leagueRules(league).score_corrections;
        if (!Array.isArray(globalMasterData[league]) || !Array.isArray(fixes) || !fixes.length) return;
        sectionRows(league, 'matchups').forEach(r => {
            if (r.length < 7) return;
            fixes.forEach(f => {
                if (String(r[0]).trim() !== String(f.season) || weekNumber(r[1]) !== Number(f.week) || !(Number(f.points) >= 0)) return;
                const who = getMasterOwner(f.team);
                if (getMasterOwner(r[3]) === who) r[4] = Number(f.points).toFixed(2);
                else if (getMasterOwner(r[5]) === who) r[6] = Number(f.points).toFixed(2);
            });
        });
    });
}

// Where the 3rd place game doesn't count (third_place_game: false in leagues.json), a 3rd or 4th place that was saved from
// it is no finish: both teams lost a semifinal. Done once, right after the data loads, so every tab agrees.
function dropUncountedPlaces() {
    Object.keys(globalMasterData).forEach(league => {
        if (!Array.isArray(globalMasterData[league]) || leagueRules(league).third_place_game !== false) return;
        const rows = sectionRows(league, 'standings');
        const other = rows.some(r => /made playoffs/i.test(r[4])) ? 'Made Playoffs' : 'Regular Season'; // the league's own words
        rows.forEach(r => { if (/3rd place|4th place/i.test(r[4])) r[4] = other; });
    });
}

// Who moved on after a tied playoff game, where the league didn't go by the better seed: leagues.json lists them per
// league as playoff_ties [{ season, week, moved_on, note }]
function playoffTies(league, season) {
    return (leagueRules(league).playoff_ties || []).filter(t => Number(t.season) === Number(season))
        .map(t => ({ week: Number(t.week), owner: getMasterOwner(t.moved_on) }));
}

// Which playoff games count, for the texts that explain a page
function consolationRule(league = 'ALL') {
    const counts = l => leagueRules(l).third_place_game !== false;
    if (league !== 'ALL') return `Consolation games never count, ${counts(league) ? 'but the 3rd place game does' : 'and neither does the 3rd place game'}.`;
    const leagues = Object.keys(globalMasterData).filter(l => Array.isArray(globalMasterData[l]) && !isAwardExcluded(l) && counts(l));
    return `Consolation games never count. 3rd place games only count in ${nameList(leagues)}.`;
}

function leagueRules(leagueName) {
    return leagueRulesByName[String(leagueName || '').trim().toLowerCase()] || DEFAULT_LEAGUE_RULES;
}

// Leagues marked history_only in leagues.json can't sync (Reality Sports Online has no data feed): their finished games
// and standings count everywhere and their trades are listed with contracts instead of grades, but tabs about live weeks,
// rosters or lineups have nothing to show for them
function isHistoryOnly(leagueName) {
    return !!leagueRules(leagueName).history_only;
}

// Leagues marked no_bench in leagues.json start every player, so every lineup is "perfect":
// they sit out Coach of the Year and the other lineup awards
function hasNoBench(leagueName) {
    return !!leagueRules(leagueName).no_bench;
}

// Leagues that also play the league median every regular-season week (Sleeper's "league median"
// setting): the top half in points gets a second win, the bottom half a second loss. Marked
// median_game in leagues.json (true, or the first season it applied); the Sleeper sync also notes
// the setting in the League Profile for the current season.
function hasMedianGame(leagueName, season) {
    const m = leagueRules(leagueName).median_game;
    if (m === true) return true;
    if (m && (parseInt(season, 10) || 0) >= (parseInt(m, 10) || 0)) return true;
    const prof = leagueProfile(leagueName);
    return String(prof['Current Season'] || '') === String(season) && /^yes$/i.test(String(prof['League Median'] || ''));
}

// medianResults: moved to utils.js

// "League Profile" key/value rows, e.g. League ID, Current Season, Playoff Start Week (written by the syncs)
const leagueProfileCache = {};
function leagueProfile(leagueName) {
    if (leagueProfileCache[leagueName]) return leagueProfileCache[leagueName];
    const out = {};
    let section = '';
    (globalMasterData[leagueName] || []).some(r => {
        const sec = getSectionType(r[0]);
        if (sec) { if (section === 'profile') return true; section = sec; return false; }
        if (section === 'profile' && String(r[0] || '').trim()) out[String(r[0]).trim()] = String(r[1] ?? '').trim();
        return false;
    });
    return (leagueProfileCache[leagueName] = out);
}

function leagueCurrentSeason(leagueName) {
    return leagueProfile(leagueName)['Current Season'] || latestSeason();
}

// Every season in the standings, newest first
let allSeasonsCache = null;
function allSeasons() {
    if (allSeasonsCache) return allSeasonsCache;
    const set = new Set();
    Object.values(globalMasterData).forEach(rows => {
        if (!Array.isArray(rows)) return;
        let section = '';
        rows.forEach(r => {
            const sec = getSectionType(r[0]);
            if (sec) { section = sec; return; }
            const yr = String(r[0] || '').trim();
            if (section === 'standings' && /^\d{4}$/.test(yr)) set.add(yr);
        });
    });
    return (allSeasonsCache = [...set].sort().reverse());
}

function latestSeason() {
    return allSeasons()[0] || '';
}

// This season's playoff settings come from Sleeper (League Profile); earlier seasons from leagues.json
function currentSeasonProfileNumber(leagueName, season, key) {
    const prof = leagueProfile(leagueName);
    if (String(prof['Current Season'] || '') !== String(season)) return 0;
    return parseInt(prof[key], 10) || 0;
}

// The NFL week still being played, per season ("Open Week", written by the Sleeper sync). Its
// games and lineups don't count as final, so a Monday-morning sync doesn't record Sunday-only
// scores before Monday Night Football.
let openWeekCache = null;
function openWeek(season) {
    if (!openWeekCache) {
        openWeekCache = {};
        Object.keys(globalMasterData).forEach(name => {
            if (!Array.isArray(globalMasterData[name])) return;
            const prof = leagueProfile(name);
            const w = parseInt(prof['Open Week'], 10);
            const yr = String(prof['Current Season'] || '');
            if (w > 0 && yr) openWeekCache[yr] = Math.min(openWeekCache[yr] || w, w);
        });
    }
    return openWeekCache[String(season).trim()] || 0;
}

function isOpenWeek(season, weekNum) {
    const w = openWeek(season);
    return w > 0 && weekNum >= w;
}

// --- PLAYOFF AND RECORDS RULES (per league, from leagues.json) ---
// Leagues marked exclude_from_records in leagues.json are skipped on the records and odds tabs.
function isAwardExcluded(name) {
    return !!leagueRules(name).exclude_from_records;
}

// LAST_PLAYOFF_WEEK: moved to config.js

// First playoff week for a league/season. Weeks before this are regular season.
function playoffStartWeek(leagueName, season) {
    const live = currentSeasonProfileNumber(leagueName, season, 'Playoff Start Week');
    if (live) return live;
    const bySeason = leagueRules(leagueName).playoff_start_week || {};
    const yr = parseInt(season, 10) || 0;
    const from = Object.keys(bySeason).map(Number).filter(k => k <= yr).sort((a, b) => b - a)[0];
    return from === undefined ? 15 : bySeason[String(from)];
}

// How many teams make the playoffs in a league/season
function playoffTeamCount(leagueName, season) {
    return currentSeasonProfileNumber(leagueName, season, 'Playoff Teams') || leagueRules(leagueName).playoff_teams || 6;
}

// Rookie-draft length in `year` from leagues.json max_rookie_rounds {season: rounds}, or null if
// the league has no cap that year. The latest key <= year wins, same as playoff_start_week.
function maxRookieRounds(leagueName, year) {
    const table = leagueRules(leagueName).max_rookie_rounds || {};
    const yr = parseInt(year, 10) || 0;
    const from = Object.keys(table).map(Number).filter(k => k <= yr).sort((a, b) => b - a)[0];
    return from === undefined ? null : Number(table[String(from)] ?? table[from]);
}

// True when this pick's year/round is past the league's rookie-draft length (void, not missing)
function pickIsRemoved(leagueName, year, rd) {
    const cap = maxRookieRounds(leagueName, year);
    return cap != null && Number(rd) > cap;
}
