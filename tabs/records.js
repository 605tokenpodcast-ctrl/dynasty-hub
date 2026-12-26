// tabs/records.js: Hall of Records page: every game and season that counts (collectRecordsData, which hub-data.js builds
// on too), Record watch, and the record cards with their top 10 (owns recordsDetailStore).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

function collectRecordsData(leagueFilter) {
    const games = [];
    const standings = [];

    Object.keys(globalMasterData).forEach(leagueName => {
        if (!Array.isArray(globalMasterData[leagueName])) return;
        if (isAwardExcluded(leagueName)) return;
        if (leagueFilter !== 'ALL' && leagueName !== leagueFilter) return;
        const rows = globalMasterData[leagueName] || [];

        // Pass 1: find which weeks were actually played (same rule as H2H)
        const weekStats = {};
        let section = '';
        rows.forEach(r => {
            const col0 = String(r[0] || '').trim();
            const newSec = getSectionType(col0);
            if (newSec) { section = newSec; return; }
            if (section !== 'matchups' || isColumnHeaderRow(col0) || r.length < 7) return;
            const key = `${r[0]}|${r[1]}`;
            if (!weekStats[key]) weekStats[key] = { total: 0, nonZero: 0 };
            weekStats[key].total += 2;
            if ((parseFloat(r[4]) || 0) > 0) weekStats[key].nonZero++;
            if ((parseFloat(r[6]) || 0) > 0) weekStats[key].nonZero++;
        });

        // Pass 2: collect games and standings
        section = '';
        rows.forEach(r => {
            const col0 = String(r[0] || '').trim();
            const newSec = getSectionType(col0);
            if (newSec) { section = newSec; return; }
            if (isColumnHeaderRow(col0)) return;

            if (section === 'standings' && r[1]) {
                const rec = String(r[2] || '').split('-').map(n => parseInt(n, 10) || 0);
                standings.push({
                    league: leagueName,
                    season: parseInt(col0, 10) || 0,
                    owner: getMasterOwner(String(r[1])),
                    w: rec[0] || 0, l: rec[1] || 0, t: rec[2] || 0,
                    pf: parseFloat(String(r[3] || '').replace(/,/g, '')) || 0,
                    placement: String(r[4] || '')
                });
            }

            if (section === 'matchups' && r.length >= 7) {
                const matchupId = String(r[2]).trim();
                if (matchupId === '0' || !matchupId) return;
                const ws = weekStats[`${r[0]}|${r[1]}`];
                if (!ws || ws.total === 0 || (ws.nonZero / ws.total) < 0.75) return;
                const s1 = parseFloat(r[4]);
                const s2 = parseFloat(r[6]);
                if (isNaN(s1) || isNaN(s2) || (s1 === 0 && s2 === 0)) return;
                const t1 = getMasterOwner(r[3]);
                const t2 = getMasterOwner(r[5]);
                if (!t1 || !t2 || t1 === t2) return;
                const week = String(r[1]).trim();
                const weekNum = parseInt(week.replace(/\D/g, ''), 10) || 0;
                if (isOpenWeek(col0, weekNum)) return; // still being played
                games.push({
                    league: leagueName,
                    season: parseInt(col0, 10) || 0,
                    week,
                    weekNum,
                    t1, s1, t2, s2
                });
            }
        });
    });

    // Work out who made the playoffs each season (the top playoffTeamCount() teams, see playoffField) and which
    // games were in the bracket. Anyone with a champion/runner-up/3rd finish also counts as a playoff team.
    // playoffCounts marks the bracket games: teams still in it playing each other, plus the 3rd place game
    // where it counts (third_place_game in leagues.json). round: "Quarterfinal", "Championship", ...
    const groups = {}, playoffWeeks = {}, brackets = {};
    standings.forEach(s => { (groups[s.league + '||' + s.season] = groups[s.league + '||' + s.season] || []).push(s); });
    games.forEach(g => {
        g.playoffCounts = false;
        g.round = '';
        if (g.weekNum < playoffStartWeek(g.league, g.season)) return;
        const k = `${g.league}||${g.season}`;
        (playoffWeeks[k] = playoffWeeks[k] || []).push(g);
    });
    Object.keys(groups).forEach(k => {
        const [league, season] = k.split('||');
        const post = playoffWeeks[k] || [], start = playoffStartWeek(league, season);
        const field = playoffField(groups[k], playoffTeamCount(league, season), post.filter(g => g.weekNum === start));
        const complete = groups[k].some(s => /league champion/i.test(s.placement));
        groups[k].forEach(s => {
            s.madePlayoffs = field.includes(s.owner) || madePlayoffs(s.placement);
            s.complete = complete;
        });
        const bracket = retraceBracket(field, post, leagueRules(league).third_place_game !== false, playoffTies(league, season));
        bracket.rounds.forEach(r => r.games.forEach(g => { g.playoffCounts = true; g.round = r.name; }));
        if (bracket.third) { bracket.third.playoffCounts = true; bracket.third.round = '3rd place'; }
        brackets[k] = { field, ...bracket };
    });

    // Every other game of the playoff weeks is a consolation game, the 5th place game too. Those never count, for any
    // record, rating or award, so they are kept apart: the pages only show them as games that don't count.
    const counts = g => g.playoffCounts || g.weekNum < playoffStartWeek(g.league, g.season);
    return { games: games.filter(counts), consolation: games.filter(g => !counts(g)), standings, brackets };
}

// Both sides of every game: [{ owner, score, opp, oppScore, res: 'W' | 'L' | 'T', g }]
const gameSides = games => games.flatMap(g => {
    const side = (owner, score, opp, oppScore) => ({ owner, score, opp, oppScore, res: score > oppScore ? 'W' : score < oppScore ? 'L' : 'T', g });
    return [side(g.t1, g.s1, g.t2, g.s2), side(g.t2, g.s2, g.t1, g.s1)];
});

// Every team's regular season: [{ owner, league, season, pts, n }], n being its number of games
function seasonTotals(games) {
    const totals = {};
    gameSides(games.filter(g => g.weekNum < playoffStartWeek(g.league, g.season))).forEach(({ owner, score, g }) => {
        const k = `${owner}||${g.league}||${g.season}`;
        const t = totals[k] = totals[k] || { owner, league: g.league, season: g.season, pts: 0, n: 0 };
        t.pts += score;
        t.n++;
    });
    return Object.values(totals);
}

const weekText = g => g.week.replace(' ', '\u00a0'); // "Week 5" stays on one line
const recordWeek = g => `${g.season} ${weekText(g)}`;
const recordGame = ({ owner, g }) => ({ league: g.league, season: g.season, week: g.weekNum, owner }); // what entryValue links to
const realWin = x => x.res === 'W' && x.oppScore >= ABANDONED_SCORE; // one that can be a blowout: the other team had a lineup

// --- Record watch: what this season did to the records of its league ---

const WATCH_FIRST = 3;

// near: how far from the record still counts as close. low: the lowest value is the record. only: the sides that count
const WATCHED_GAMES = [
    { icon: '💥', title: 'Highest score', did: 'scored', near: 15, val: x => x.score },
    { icon: '🪫', title: 'Lowest score', did: 'scored', near: 10, low: true, val: x => x.score, only: x => x.score >= ABANDONED_SCORE },
    { icon: '💔', title: 'Most points in a loss', did: 'lost with', near: 12, val: x => x.score, only: x => x.res === 'L' },
    { icon: '🚜', title: 'Biggest blowout', did: 'won by', near: 15, val: x => x.score - x.oppScore, only: realWin }
];
const WATCHED_AVERAGE = { icon: '🚀', title: 'Most points per game', did: 'averaged', near: 6, digits: 1 };

// The records that season `cur` broke or came close to in one league, also for the podcast's show notes:
// [{ icon, title, status: 'broken' | 'close', now, old, away, text }]. now and old are { name, value, when }, with the
// game or team they are about. old is null when a streak that is still going is the record itself.
function recordWatchItems(games, cur) {
    const now = games.filter(g => g.season === cur), before = games.filter(g => g.season < cur);
    if (!now.length || !before.length) return [];
    const best = (list, val, low) => list.reduce((b, x) => !b || (low ? val(x) < val(b) : val(x) > val(b)) ? x : b, null);
    const game = ({ val, low, only = () => true }, list) => {
        const x = best(gameSides(list).filter(only), val, low);
        return x && { name: x.owner, v: val(x), when: x.g.season === cur ? weekText(x.g) : recordWeek(x.g), game: recordGame(x) };
    };
    const average = (list, min) => {
        const t = best(seasonTotals(list).filter(x => x.n >= min), x => x.pts / x.n);
        return t && { name: t.owner, v: t.pts / t.n, when: t.season === cur ? `${t.n} games` : String(t.season), team: t };
    };
    return [
        ...WATCHED_GAMES.map(w => watchItem(w, game(w, now), game(w, before))),
        watchItem(WATCHED_AVERAGE, average(now, 3), average(before, 8)), // an earlier season needs more than a hot start
        watchStreak(games, cur, 'W'), watchStreak(games, cur, 'L')
    ].filter(Boolean);
}

// This season's best next to the best of every earlier season. null when it isn't close
function watchItem({ icon, title, did, near, low, digits = 2 }, now, old) {
    if (!now || !old) return null;
    const gap = Math.abs(now.v - old.v), broken = low ? now.v < old.v : now.v > old.v;
    if (!broken && gap > near) return null;
    [now, old].forEach(x => { x.value = x.v.toFixed(digits); });
    return {
        icon, title, now, old, status: broken ? 'broken' : 'close', away: gap ? `${gap.toFixed(digits)} away from` : 'Level with',
        text: `${now.name} ${did} ${now.value} (${now.when}). The ${broken ? 'old record was' : 'record is'} ${old.value} by ${old.name} in ${old.when}.`
    };
}

// The longest streak still going next to the longest the league has seen. null when it's under 3 games or not close
function watchStreak(games, cur, kind) {
    const won = kind === 'W', record = findStreaks(games, kind)[0], teams = {};
    gameSides(games).forEach(x => { (teams[x.owner] = teams[x.owner] || []).push(x); });
    let top = { n: 0 };
    Object.values(teams).forEach(list => {
        list.sort((a, b) => gameOrder(b.g, a.g));
        const end = list.findIndex(x => x.res !== kind), n = end < 0 ? list.length : end;
        if (list[0].g.season === cur && n > top.n) top = { owner: list[0].owner, n, last: list[0].g };
    });
    if (top.n < 3 || record.len - top.n > 3) return null;
    const count = n => won ? plural(n, 'win') : plural(n, 'loss', 'losses'), broken = record.owner === top.owner && record.end === top.last;
    const text = `${top.owner} has ${won ? 'won' : 'lost'} ${top.n} in a row`;
    return {
        icon: won ? '🔥' : '🧊', title: `Longest ${won ? 'winning' : 'losing'} streak`, status: broken ? 'broken' : 'close',
        now: { name: top.owner, value: count(top.n), when: 'still going' },
        old: broken ? null : { name: record.owner, value: count(record.len), when: String(record.start.season) },
        away: record.len > top.n ? `${record.len - top.n} away from` : 'Level with',
        text: broken ? `${text}, the most in league history and still going.` : `${text}. The record is ${record.len} by ${record.owner} in ${record.start.season}.`
    };
}

function renderRecordWatch(games, league) {
    const box = document.getElementById('records-watch'), all = league === 'ALL', cur = Math.max(0, ...games.map(g => g.season));
    const title = '<h2 class="section-title">Record watch</h2>';
    if (!games.some(g => g.season < cur)) {
        box.innerHTML = title + emptyNote('This is the first season, so there are no older records to beat yet.');
        return;
    }
    // The RSO leagues don't change from week to week, so they only show when picked
    const leagues = all ? [...new Set(games.filter(g => g.season === cur).map(g => g.league))].filter(lg => !isHistoryOnly(lg)).sort() : [league];
    const items = leagues.flatMap(lg => recordWatchItems(games.filter(g => g.league === lg), cur).map(it => ({ ...it, league: lg })));
    items.sort((a, b) => (b.status === 'broken') - (a.status === 'broken'));
    const broken = items.filter(it => it.status === 'broken').length, close = items.length - broken;
    const summary = broken ? `${plural(broken, 'league record')} broken in ${cur}${close ? `, and ${close} more came close` : ''}.` : `No record broken in ${cur}, ${close ? `but ${close} came close` : 'and none came close'}.`;
    box.innerHTML = `
        <div>
            ${title}
            <p class="section-sub">${summary} ${all ? 'Each league is measured against its own earlier seasons.' : 'This season is measured against every earlier one.'}</p>
        </div>
        ${items.length ? moreList('records-watch-list', items, it => watchHtml(it, all), { first: WATCH_FIRST, noun: 'records', cls: 'grid grid-cols-1 gap-3 lg:grid-cols-3' }) : ''}`;
}

function watchHtml({ icon: mark, title, league, status, now, old, away }, all) {
    const record = old && `${entryValue(old)} by ${managerLink(old.name)} in ${escHtml(old.when)}`;
    return `
        <div class="card flex items-start gap-3 p-4">
            <span class="text-xl leading-none" aria-hidden="true">${mark}</span>
            <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-3">
                    <h3 class="card-title">${title}</h3>
                    <p class="whitespace-nowrap font-display text-xl font-semibold leading-tight text-white">${entryValue(now)}</p>
                </div>
                <p class="note">${managerLink(now.name)}${all ? ` in ${escHtml(league)}` : ''}, ${escHtml(now.when)}</p>
                <p class="note">${status === 'close' ? `${away} the record, ${record}.` : `<span class="font-semibold text-emerald-300">New record.</span> ${old ? `The old one was ${record}.` : 'No streak in the league was ever longer.'}`}</p>
            </div>
        </div>`;
}

// --- The records ---

let recordsDetailStore = []; // every card on the page: { icon, title, blurb, entries }. The chat reads it too

const RECORD_GROUPS = [
    ['records-games', 'Single games', gameRecords],
    ['records-seasons', 'Seasons', seasonRecords],
    ['records-streaks', 'Streaks', streakRecords],
    ['records-titles', 'Titles', titleRecords],
    ['records-rivalries', 'Rivalries', rivalryRecords]
];

function renderRecords() {
    const league = document.getElementById('records-league-filter').value, data = { ...collectRecordsData(league), all: league === 'ALL' };
    recordsDetailStore = [];
    renderRecordWatch(data.games, league);
    document.getElementById('records-grid').innerHTML = !data.games.length ? emptyNote('No finished games yet.') : RECORD_GROUPS.map(([id, title, cards]) => `
        <section id="${id}" class="space-y-4 rounded-xl">
            <h2 class="section-title">${title}</h2>
            ${recordGridHtml(cards(data))}
        </section>`).join('') + recordRulesHtml(data);
    regretsShown = REGRETS_PAGE_SIZE;
    regretView = 'titles';
    renderBenchRegret();
}

// Entries can have more behind them. more(id): the games or seasons a record is made of, id being the name for a moreList.
// pair: the two managers of a rivalry
function recordCard(emoji, title, blurb, entries, { empty, extra } = {}) {
    const idx = recordsDetailStore.push({ icon: emoji, title, blurb, entries }) - 1;
    return rankCard({ emoji, title, blurb, entries, kind: 'record', idx, empty, extra });
}

// Three cards in a row on a wide screen and two on a tablet, stretched so that no row has a gap
const recordGridHtml = cards => `<div class="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-6 xl:[&>*]:col-span-2 ${
    cards.length % 3 === 2 ? 'xl:[&>*:nth-child(-n+2)]:col-span-3' : ''} ${cards.length % 2 ? 'md:max-xl:[&>*:last-child]:col-span-2' : ''}">${cards.join('')}</div>`;

function openRecordModal(idx) {
    const { icon: mark, title, blurb, entries } = recordsDetailStore[idx], { more, pair } = entries[0];
    openPanel({
        title: `${mark} ${title}`,
        sub: escHtml(blurb),
        body: () => !more && !pair ? rankedList(entries) : `<div class="card overflow-hidden">${dataTable({
            id: 'panel-record', rank: true, rows: entries, detail: more && ((e, i) => e.more(`panel-record-${i}`)), cols: [
                { label: pair ? 'Managers' : 'Manager', html: e => `${pair ? rivalryLink(...e.pair, escHtml(e.name), { cls: 'name-link' }) : managerLink(e.name)}<span class="note block">${escHtml(e.detail)}</span>` },
                { label: 'Record', num: true, html: e => `<span class="whitespace-nowrap font-semibold">${escHtml(e.value)}</span>` }
            ]
        })}</div>`
    });
}

// The games a record is made of: opponent, when, and the score, which opens the game
function recordGamesHtml(id, owner, games) {
    const leagues = new Set(games.map(g => g.league)).size;
    return moreList(id, gameSides(games).filter(x => x.owner === owner), x => `
        <div class="flex items-start justify-between gap-3 py-2">
            <div class="min-w-0"><p class="break-words"><span class="text-slate-400">vs</span> ${managerLink(x.opp)}</p><p class="note">${leagues > 1 ? `${escHtml(x.g.league)}, ` : ''}${escHtml(recordWeek(x.g))}</p></div>
            <span class="whitespace-nowrap tabular-nums">${gameLink(x.g.league, x.g.season, x.g.weekNum, owner, `${x.score.toFixed(2)} – ${x.oppScore.toFixed(2)}`)}</span>
        </div>`, { first: 10, noun: 'games', cls: 'divided' });
}

// --- The cards of each group. all: every league is picked, so an entry names its league ---

const topTen = (list, val, entry) => [...list].sort((a, b) => val(b) - val(a)).slice(0, 10).map(entry);
const gameOrder = (a, b) => a.season - b.season || a.weekNum - b.weekNum;

function gameRecords({ games, all }) {
    const sides = gameSides(games), wins = sides.filter(x => x.res === 'W'), losses = sides.filter(x => x.res === 'L');
    const playoffs = sides.filter(x => x.g.playoffCounts && x.score >= ABANDONED_SCORE), margin = x => x.score - x.oppScore;
    const where = g => `${all ? ` in ${g.league}` : ''}, ${recordWeek(g)}${g.round ? ` (${g.round.toLowerCase()})` : ''}`;
    const score = x => ({
        name: x.owner, value: `${x.score.toFixed(2)} pts`, game: recordGame(x),
        detail: `${{ W: 'Beat', L: 'Lost to', T: 'Tied' }[x.res]} ${x.opp} (${x.oppScore.toFixed(2)})${where(x.g)}`
    });
    const win = x => ({
        name: x.owner, value: `+${margin(x).toFixed(2)}`, game: recordGame(x),
        detail: `${x.score.toFixed(2)} – ${x.oppScore.toFixed(2)} over ${x.opp}${where(x.g)}`
    });
    return [
        recordCard('💥', 'Highest score', 'Most points in one game.', topTen(sides, x => x.score, score)),
        recordCard('🚜', 'Biggest blowout', `Largest win over a team with ${ABANDONED_SCORE} points or more.`, topTen(wins.filter(realWin), margin, win), { empty: 'No win like that yet.' }),
        recordCard('😰', 'Nail-Biter', 'Closest win on record.', topTen(wins, x => -margin(x), win)),
        recordCard('💔', 'Heartbreak Award', 'Most points in a loss.', topTen(losses, x => x.score, score)),
        recordCard('🪦', 'Lowest playoff score', 'Fewest points in a playoff game.', topTen(playoffs, x => -x.score, score), { empty: 'No playoff games yet.' })
    ];
}

function seasonRecords({ games, standings, all }) {
    const where = s => `${all ? `${s.league}, ` : ''}${s.season}`, empty = 'No team has played 10 games yet.';
    const records = standings.filter(s => s.w + s.l + s.t >= 10).sort((a, b) => b.w - a.w); // the same share: more wins first
    return [
        recordCard('📈', 'Best record', 'Best winning percentage, 10 games or more.', topTen(records, winShare,
            s => ({ name: s.owner, value: teamRecord(s), detail: `${where(s)}: ${teamFinish(seasonOf(s.league, s.season), s.owner).text}`, team: s })), { empty }),
        recordCard('🚀', 'Highest-scoring season', 'Most points in a regular season.', topTen(seasonTotals(games).filter(t => t.n >= 10), t => t.pts,
            t => ({ name: t.owner, value: `${oneDecimal(t.pts)} pts`, detail: `${where(t)}: ${(t.pts / t.n).toFixed(1)} a game`, team: t })), { empty })
    ];
}

function streakRecords({ games, standings, all }) {
    const where = (s, when) => `${all ? `${s.league}, ` : ''}${when}`;
    const weeks = (a, b) => a === b ? recordWeek(a) : a.season === b.season ? `${a.season} Weeks ${a.weekNum}–${b.weekNum}` : `${recordWeek(a)} to ${recordWeek(b)}`;
    const streaks = (kind, count) => topTen(findStreaks(games, kind), s => s.len, s => ({
        name: s.owner, value: count(s.len), detail: where(s, weeks(s.start, s.end)),
        more: id => recordGamesHtml(id, s.owner, games.filter(g => g.league === s.league && gameOrder(g, s.start) >= 0 && gameOrder(g, s.end) <= 0).sort(gameOrder))
    }));
    const playoffs = topTen(findPlayoffStreaks(standings), s => s.len, s => ({
        name: s.owner, value: plural(s.len, 'season'), detail: where(s, s.len > 1 ? `${s.startSeason}–${s.endSeason}` : String(s.endSeason)),
        more: () => `<div class="divided">${Array.from({ length: s.len }, (_, i) => s.startSeason + i).map(season => `
            <div class="flex items-center justify-between gap-3 py-2">${teamLink(s.league, season, s.owner, { label: season })}${finishTag(seasonOf(s.league, season), s.owner)}</div>`).join('')}</div>`
    }));
    return [
        recordCard('🔥', 'Longest winning streak', 'Most wins in a row in one league.', streaks('W', n => plural(n, 'win'))),
        recordCard('🧊', 'Longest losing streak', 'Most losses in a row in one league.', streaks('L', n => plural(n, 'loss', 'losses'))),
        recordCard('🎟️', 'Longest playoff streak', 'Most playoff years in a row in one league.', playoffs, { empty: 'No season is finished yet.' })
    ];
}

function titleRecords({ games, standings, all }) {
    const champs = standings.filter(s => /league champion/i.test(s.placement)), runners = standings.filter(s => /runner-up/i.test(s.placement));
    const won = owner => champs.filter(s => s.owner === owner).length, titles = n => plural(n, 'title'), empty = 'No title has been decided yet.';
    // The most rows of one owner that share a key. The finals they are about are behind each entry, newest first
    const most = (rows, key, value, detail) => {
        const groups = {};
        rows.forEach(s => { (groups[`${s.owner}||${key(s)}`] = groups[`${s.owner}||${key(s)}`] || []).push(s); });
        return topTen(Object.values(groups), list => list.length, list => ({
            name: list[0].owner, value: value(list.length), detail: detail(list),
            more: id => recordGamesHtml(id, list[0].owner, games.filter(g => g.round === 'Championship' && list.some(s => s.league === g.league && s.season === g.season)).sort((a, b) => gameOrder(b, a)))
        }));
    };
    return [
        recordCard('👑', 'Dynasty Award', 'Most titles in a single league.',
            most(champs, s => s.league, titles, list => `${all ? `${list[0].league}: ` : ''}${list.map(s => s.season).sort().join(', ')}`), { empty }),
        all && recordCard('🏆', 'Most titles in one season', 'Won in different leagues in the same year.', // in one league there is one title a year
            most(champs, s => s.season, titles, list => `${list[0].season}: ${list.map(s => s.league).join(', ')}`), { empty }),
        recordCard('🥈', 'Always a Bridesmaid', 'Most finals lost.',
            most(runners.sort((a, b) => won(a.owner) - won(b.owner)), () => '', n => plural(n, 'final lost', 'finals lost'), // tied: fewer titles first
                ([{ owner }]) => won(owner) ? `Also won ${titles(won(owner))}` : all ? 'Never won a title' : 'No title in this league'), { empty })
    ].filter(Boolean);
}

function rivalryRecords({ games }) {
    const pairs = {};
    gameSides(games).filter(x => x.res === 'W').forEach(({ owner, opp }) => {
        const [a, b] = [owner, opp].sort(), p = pairs[`${a}||${b}`] = pairs[`${a}||${b}`] || { a, b, wins: { [a]: 0, [b]: 0 }, n: 0 };
        p.wins[owner]++;
        p.n++;
    });
    const list = Object.values(pairs).map(({ a, b, wins, n }) => {
        const [lead, trail] = wins[a] >= wins[b] ? [a, b] : [b, a];
        return { a, b, n, lead, trail, gap: wins[lead] - wins[trail], score: `${wins[lead]}-${wins[trail]}` };
    });
    const met = topTen(list, p => p.n, p => ({ name: `${p.a} vs ${p.b}`, value: plural(p.n, 'game'), detail: p.gap ? `${p.lead} leads ${p.score}` : `Tied ${p.score}`, pair: [p.a, p.b] }));
    const lopsided = topTen(list.filter(p => p.n >= 5), p => p.gap, p => ({ name: `${p.lead} over ${p.trail}`, value: p.score, detail: plural(p.n, 'game'), pair: [p.lead, p.trail] }));
    const link = ([top]) => top && rivalryLink(...top.pair, 'See their rivalry', { cls: 'link text-sm' });
    return [
        recordCard('⚔️', 'Greatest Rivalry', 'The two managers who have met most often.', met, { extra: link(met) }),
        recordCard('😈', 'Biggest Nemesis', 'Most lopsided series, by gap in wins.', lopsided, { extra: link(lopsided), empty: 'No two managers have met 5 times yet.' })
    ];
}

function recordRulesHtml({ games, all }) {
    const { league } = games[0], newest = Math.max(...games.map(g => g.season));
    return expander('How records are counted', `
        <p>Every finished game since ${Math.min(...games.map(g => g.season))} counts, in the regular season and the playoffs. A week that is still being played is added once it's over.</p>
        <p>${escHtml(consolationRule(all ? 'ALL' : league))}</p>
        ${all ? '<p>Some leagues score higher than others, which is why a few of them fill these lists. Pick a league at the top of the page to see its own records.</p>' : ''}
        ${!all && hasMedianGame(league, newest) ? `<p>Season records in ${escHtml(league)} include a second result each week, against the league median.</p>` : ''}
        <p>Streaks stay within one league and carry over from one season to the next. A highest-scoring season takes at least 10 games, and a nemesis at least 5 meetings. When two managers lost as many finals, the one with fewer titles comes first.</p>
        <p>A team under ${ABANDONED_SCORE} points had stopped setting a lineup. So its score is left out of the lowest scores, and a win over it out of the blowouts. Both count for everything else.</p>
        <p>Record watch shows a score within 15 points of the record (10 for the lowest score, 12 for points in a loss), an average within 6 points and a streak within 3 games.${all ? ' The RSO leagues only show up there when you pick one.' : ''}</p>`);
}
