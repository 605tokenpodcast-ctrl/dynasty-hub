// tabs/player-journey.js: Player Journey: every team a player has been on, in every league (owns journeyIndex).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- Everything on record about every player ---
// normalized name -> { name, key: for the search, pos, spellings: Set, events: [...], starts: { "league||season||owner":
// {...} }, rostered: [{ league, owner, nfl }] }. An event: { league, season, ts, kind: 'draft' | 'pick' (a traded pick that
// became the player) | 'trade' | 'add' | 'drop', who, and what journeyHow and journeyPicksHtml say about it }.
// One of starts: { starts, pts, weeks: on the roster, played: started at least once }. A week that doesn't count
// (weekCounts), such as a consolation game or a bye, adds to weeks and played only
let journeyIndex = null; // { players, spellings, todo: the leagues that aren't in it yet }
function buildJourneyIndex() {
    while (!journeyIndex || journeyIndex.todo.length) addToJourneys();
    return journeyIndex.players;
}

// The next league
function addToJourneys() {
    // Each spelling is normalized once: the lineups repeat every name hundreds of times
    if (!journeyIndex) journeyIndex = { players: {}, spellings: new Map(), todo: Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k])) };
    const { players, spellings, todo } = journeyIndex, league = todo.shift();
    if (!league) return;
    const entry = (name, pos) => {
        const clean = String(name || '').trim();
        if (!clean) return null;
        let e = spellings.get(clean);
        if (!e) {
            const k = normalizePlayerName(clean);
            e = players[k] = players[k] || { name: clean, key: searchKey(clean), pos: '', spellings: new Set(), events: [], starts: {}, rostered: [] };
            e.spellings.add(clean);
            spellings.set(clean, e);
        }
        if (pos && !e.pos && !/flex/i.test(pos)) e.pos = pos;
        return e;
    };
    sectionRows(league, 'drafts').forEach(r => {
        const m = String(r[5] || '').match(/^(.*?)\s*\(([^()]+)\)$/), season = parseInt(r[0], 10) || 2000;
        const e = m && entry(m[1], m[2]);
        if (e) e.events.push({ league, season, ts: new Date(season, 4, 1).getTime(), kind: 'draft', who: getMasterOwner(r[4]),
            type: String(r[1] || '').toLowerCase(), round: r[2], pick: r[3], from: r[6] ? getMasterOwner(r[6]) : '' });
    });
    if (!isHistoryOnly(league)) sectionRows(league, 'trades').forEach(r => { // without rosters, trades alone don't say who had a player
        if (!r[3] || !r[4]) return;
        const sides = tradeSidesOf(r[4]);
        sides.forEach(side => side.items.forEach(item => {
            const p = tradeItemPlayer(item), e = p && entry(p.name, p.pos), pick = parsePickSlot(item);
            if (e) e.events.push({ league, season: parseInt(r[0], 10) || 0, ts: tradeTimestamp(r), kind: pick ? 'pick' : 'trade', who: side.owner,
                others: sides.filter(x => x !== side).map(x => x.owner).join(' & '), when: r[1] ? shortDate(r[1]) : r[0], row: r, slot: pick });
        }));
    });
    sectionRows(league, 'moves').forEach((r, i) => {
        const season = parseInt(r[0], 10) || 2000, day = new Date(r[2]).getTime() || new Date(season, 8, 1).getTime();
        const move = { league, season, ts: day - i, who: getMasterOwner(r[3]), // the moves of one day are listed newest first
            when: r[2] ? shortDate(r[2]) : `${season} ${r[1]}`, waiver: /waiver/i.test(r[4]), bid: parseFloat(r[7]) || 0 };
        [['add', r[5]], ['drop', r[6]]].forEach(([kind, list]) => parseNameList(list).forEach(p => {
            const e = entry(p.name, p.pos);
            if (e) e.events.push({ ...move, kind });
        }));
    });
    sectionRows(league, 'lineups').forEach(r => {
        const owner = getMasterOwner(r[2]), k = `${league}||${r[0]}||${owner}`, counts = weekCounts(league, Number(r[0]), weekNumber(r[1]), owner);
        const { starters, bench } = lineupOf(r);
        const add = (list, started) => list.forEach(p => {
            const e = entry(p.name, p.pos);
            if (!e) return;
            const st = e.starts[k] = e.starts[k] || { league, season: Number(r[0]), owner, starts: 0, pts: 0, weeks: 0, played: false };
            st.weeks++;
            if (!started) return;
            st.played = true;
            if (counts) { st.starts++; st.pts += p.pts; }
        });
        add(starters, true);
        add(bench, false);
    });
    sectionRows(league, 'rosters').forEach(r => {
        String(r[3] || '').split(',').map(x => x.trim()).filter(Boolean).forEach(p => {
            const m = p.match(/^(.+?)\s*\(([A-Z/]+)\s*-\s*([A-Z]+)\)$/); // one league writes a defense as D/ST
            const e = entry(m ? m[1] : p, m ? m[2] : '');
            if (e) e.rostered.push({ league, owner: getMasterOwner(r[0]), nfl: m ? m[3] : '' });
        });
    });
}

// A player's NFL team. meta: their row in playerMetaByNorm(), for players on nobody's team
function journeyTeam(e, meta = []) {
    const team = (e.rostered[0] || {}).nfl || meta[2] || '';
    return team === 'FA' ? 'no NFL team' : team;
}

// Every manager a player has been with, or whose traded pick became the player
const journeyOwners = e => new Set(e.events.map(x => x.who).concat(Object.values(e.starts).filter(s => s.played).map(s => s.owner)));

// --- One player ---

// Every week of a player with a saved lineup, as items journeyStays can put between the events
function journeyWeeks(e) {
    const weeks = [];
    [...new Set(Object.values(e.starts).map(s => s.league))].forEach(league => sectionRows(league, 'lineups').forEach(r => {
        const { starters, bench } = lineupOf(r);
        [starters, bench].forEach(list => list.filter(p => e.spellings.has(p.name)).forEach(p => {
            const season = Number(r[0]), week = weekNumber(r[1]), who = getMasterOwner(r[2]);
            weeks.push({ kind: 'week', league, season, week, ts: nflWeekSunday(season, week), who, pts: p.pts, started: list === starters, counts: weekCounts(league, season, week, who) });
        }));
    }));
    return weeks;
}

// A player's time in one league, one manager after the other, oldest first. Each stay: { league, owner, how: the event it
// started with, left: the drop it ended with, moves: other events, weeks, from and to: years, season: the last one, now }
function journeyStays(e, league, weeks) {
    const redraft = leagueRules(league).type === 'redraft';
    // A draft board that was typed in again after a move to another site says nothing about who got the player how
    const ungraded = leagueRules(league).ungraded_drafts || {};
    const items = e.events.filter(x => x.league === league && x.kind !== 'pick' && !(x.kind === 'draft' && ungraded[x.season]))
        .concat(weeks.filter(w => w.league === league)).sort((a, b) => a.ts - b.ts || (a.kind === 'week') - (b.kind === 'week'));
    const stays = [], soon = (x, event) => x.ts - event.ts < 8 * 86400000;
    let cur = null;
    const start = owner => stays.push(cur = { league, owner, moves: [], weeks: [] });
    // Someone dropped or traded on a Thursday still plays that Sunday for the old team, and drafts have a year but no
    // date: some are held after the August cuts. So a week or a drop right after a change can belong to the old stay
    const oldStay = x => {
        const prev = stays[stays.length - 2];
        if (cur && cur.owner === x.who) return x.kind === 'week' && cur.left && soon(x, cur.left) ? cur : null;
        return prev && prev.owner === x.who && cur.how && !cur.weeks.length && (cur.how.kind === 'draft' || soon(x, cur.how)) ? prev : null;
    };
    items.forEach(x => {
        // January still belongs to the season before, and a redraft league starts over every season
        const year = x.kind === 'week' ? x.season : new Date(x.ts - 31 * 86400000).getFullYear();
        let stay = (x.kind === 'week' || x.kind === 'drop') && oldStay(x);
        if (!stay) {
            const same = cur && cur.owner === x.who && !(redraft && cur.season !== x.season);
            if (same && x.kind === 'drop' && cur.left) return; // some drops were saved twice
            if (!same || cur.left || x.kind === 'draft') start(x.who);
            stay = cur;
        }
        if (x.kind === 'week') stay.weeks.push(x);
        else if (x.kind === 'drop') stay.left = x;
        else if (!stay.how && (!stay.weeks.length || soon(x, stay.weeks[0]))) stay.how = x; // Monday's pickups are already on that week's bench
        else stay.moves.push(x);
        Object.assign(stay, { from: stay.from || year, to: year, season: x.season });
    });
    e.rostered.filter(r => r.league === league).forEach(r => {
        if (!cur || cur.owner !== r.owner || cur.left) start(r.owner);
        cur.now = true;
    });
    return stays;
}

const journeyPoints = n => n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const journeyYears = s => !s.from ? 'now' : s.now ? `${s.from}–now` : s.from === s.to ? String(s.from) : `${s.from}–${String(s.to).slice(2)}`;
const journeyTrade = (x, label) => tradeLink(buildHubData().trades.findIndex(t => t.row === x.row), label, { cls: 'link font-medium' });

// How a player got to a team, in markup
function journeyHow(x) {
    if (x.kind === 'draft') return `${x.season} ${x.type === 'redraft' ? '' : `${escHtml(x.type)} `}draft, round ${escHtml(x.round)}, pick ${escHtml(x.pick)}${x.from ? ` (${escHtml(possessive(x.from))} pick)` : ''}`;
    if (x.kind === 'trade') return `${journeyTrade(x, `Traded by ${escHtml(x.others)}`)}, ${escHtml(x.when)}`;
    return `${x.waiver ? 'Claimed off waivers' : 'Signed as a free agent'}${x.bid ? ` for $${x.bid}` : ''}, ${escHtml(x.when)}`;
}

// A week's points, opening the game once it is saved (a week that is still being played has none yet)
const journeyGame = (league, owner, w, label) => buildHubData().games.some(g => g.league === league && g.season === w.season && g.weekNum === w.week && (g.t1 === owner || g.t2 === owner))
    ? gameLink(league, w.season, w.week, owner, label) : label;

const journeyTotals = weeks => {
    const counted = weeks.filter(w => w.counts), starts = counted.filter(w => w.started);
    return { starts: starts.length, bench: counted.length - starts.length, pts: starts.reduce((n, w) => n + w.pts, 0), best: starts.reduce((b, w) => !b || w.pts > b.pts ? w : b, null) };
};

const journeyDot = now => `<span class="absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-cardbg ${now ? 'bg-accent' : 'bg-slate-500'}"></span>`;

// One stay on the timeline, opening to its seasons
function journeyStayHtml(s) {
    if (s.picks) return journeyPicksHtml(s);
    const all = journeyTotals(s.weeks), first = s.weeks[0], seasons = [...new Set(s.weeks.map(w => w.season))].sort((a, b) => b - a);
    const how = s.how ? journeyHow(s.how) : first ? `On the team by Week ${first.week}, ${first.season}` : '';
    const games = all.starts ? `${plural(all.starts, 'start')}, ${journeyPoints(all.pts)} points` : all.bench ? `${plural(all.bench, 'week')} on the bench` : '';
    const head = `
        <span class="flex flex-wrap items-baseline justify-between gap-x-4"><span class="name-line min-w-0 break-words">${managerLink(s.owner)}</span><span class="note whitespace-nowrap tabular-nums">${journeyYears(s)}</span></span>
        ${games ? `<span class="block text-sm text-slate-200">${games}</span>` : ''}
        ${how ? `<span class="note block">${how}</span>` : ''}${s.left ? `<span class="note block">Dropped ${escHtml(s.left.when)}</span>` : ''}`;
    if (!seasons.length) return `<div class="relative pb-4 pl-5 last:pb-0">${journeyDot(s.now)}${head}</div>`;
    return `
        <div class="relative pb-4 pl-5 last:pb-0">${journeyDot(s.now)}
            <details class="group">
                <summary class="flex items-start gap-2"><span class="min-w-0 flex-1">${head}</span>${icon('down', 'mt-1 h-4 w-4 text-slate-400 transition-transform group-open:rotate-180')}</summary>
                <table class="dt mt-2 [&_tr>:first-child]:pl-0 [&_tr>:last-child]:pr-0">
                    <thead><tr><th scope="col">Season</th><th scope="col" class="num">Starts</th><th scope="col" class="num">Points</th><th scope="col" class="num">Best week</th></tr></thead>
                    <tbody>${seasons.map(y => {
                        const t = journeyTotals(s.weeks.filter(w => w.season === y));
                        return `<tr><td>${teamLink(s.league, y, s.owner, { label: String(y) })}</td><td class="num">${t.starts}${t.bench ? `<span class="note block">${t.bench} on bench</span>` : ''}</td>
                            <td class="num">${t.starts ? `${journeyPoints(t.pts)}<span class="note block">${journeyPoints(t.pts / t.starts)} a start</span>` : '–'}</td>
                            <td class="num">${t.best ? `${journeyGame(s.league, s.owner, t.best, journeyPoints(t.best.pts))}<span class="note block">Wk ${t.best.week}</span>` : '–'}</td></tr>`;
                    }).join('')}</tbody>
                </table>
                ${s.moves.map(x => `<p class="note">Also on record: ${journeyHow(x)}</p>`).join('')}
            </details>
        </div>`;
}

// Trades of the pick a player was drafted with
const journeyPicksHtml = s => `
    <div class="relative pb-4 pl-5 last:pb-0">${journeyDot()}
        <p class="font-medium text-slate-200">As a ${escHtml(s.pick)} pick</p>
        ${s.picks.map(x => `<p class="note">${journeyTrade(x, `${escHtml(x.others)} to ${escHtml(x.who)}`)}, ${escHtml(x.when)}</p>`).join('')}
    </div>`;

function journeyPlayerHtml(e) {
    const weeks = journeyWeeks(e), total = journeyTotals(weeks), last = Math.max(0, ...e.events.map(x => x.season), ...Object.values(e.starts).map(s => s.season));
    // Players who left the NFL keep the age they had then, and some keep their team
    const meta = last >= matchupCurrentSeason() - 1 && playerMetaByNorm()[normalizePlayerName(e.name)] || [];
    const leagues = [...new Set([...e.events, ...Object.values(e.starts), ...e.rostered].map(x => x.league))].map(league => {
        const stays = journeyStays(e, league, weeks).reverse(), picks = {};
        e.events.filter(x => x.league === league && x.kind === 'pick').sort((a, b) => b.ts - a.ts).forEach(x => {
            const pick = `${x.slot.yr} round ${x.slot.rd}`;
            (picks[pick] = picks[pick] || { pick, picks: [], from: x.slot.yr }).picks.push(x);
        });
        return {
            league, now: e.rostered.find(r => r.league === league), last: Math.max(0, ...stays.map(s => s.to || 9999)),
            stops: stays.concat(Object.values(picks)).sort((a, b) => (b.from || 9999) - (a.from || 9999)) // a pick goes below the year it was used in
        };
    }).sort((a, b) => !!b.now - !!a.now || b.last - a.last || a.league.localeCompare(b.league));
    const value = Math.max(0, ...leagues.map(l => playerValueByName(e.name, l.league))), managers = journeyOwners(e).size;
    const best = total.best, free = leagues.filter(l => !l.now).map(l => l.league);
    return `
        <section class="card card-pad space-y-5">
            <div>
                <h2 class="font-display text-3xl font-bold leading-none text-white">${escHtml(e.name)}</h2>
                <p class="section-sub">${escHtml([e.pos, journeyTeam(e, meta), meta[0] && `${meta[0]} years old`].filter(Boolean).join(' · '))}</p>
            </div>
            <div class="grid grid-cols-2 gap-2 md:grid-cols-4 max-md:[&>:last-child:nth-child(odd)]:col-span-2">
                ${value ? statTile('Trade value today', value.toLocaleString(), leagues.length > 1 ? 'the highest in any league' : '') : ''}
                ${statTile('Managers', managers, `in ${plural(leagues.length, 'league')}`)}
                ${statTile('Points as a starter', !total.starts ? '–' : total.pts < 1000 ? journeyPoints(total.pts) : Math.round(total.pts).toLocaleString(), total.starts ? `in ${plural(total.starts, 'start')}` : weeks.some(w => w.started) ? 'only in weeks that don\'t count' : 'never started')}
                ${best ? statTile('Best week', journeyGame(best.league, best.who, best, journeyPoints(best.pts)), `for ${escHtml(best.who)}, ${best.season} Week ${best.week}, ${escHtml(best.league)}`) : ''}
            </div>
            ${e.rostered.length ? `
            <div>
                <h3 class="card-title">Now with</h3>
                <div class="mt-3 grid grid-cols-2 gap-2 tight:grid-cols-1 md:grid-cols-4">${leagues.filter(l => l.now).map(l => `
                    <div class="well min-w-0 px-3 py-2 text-sm"><p class="name-line break-words">${managerLink(l.now.owner)}</p><p class="note">${escHtml(l.league)}${playerValueByName(e.name, l.league) ? `<br>worth ${playerValueByName(e.name, l.league).toLocaleString()}` : ''}</p></div>`).join('')}</div>
            </div>` : ''}
            ${free.length ? `<p class="note">${e.rostered.length ? `Not on a team in ${escHtml(new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(free))}.` : 'Not on a team in any league now.'}</p>` : ''}
        </section>
        <section class="space-y-4">
            <div>
                <h2 class="section-title">League by league</h2>
                <p class="section-sub">Every team, newest first.${weeks.length ? ' Open one for its seasons.' : ''}</p>
            </div>
            ${journeyLeaguesHtml(leagues)}
        </section>
        ${journeyManagersHtml(e)}
        ${journeyCoverHtml()}`;
}

// A card for each league. A computer has two columns, where each card goes under the shorter one so that none leaves a
// hole; a phone shows them in the order given
function journeyLeaguesHtml(leagues) {
    const columns = [{ size: 0, html: '' }, { size: 0, html: '' }];
    leagues.forEach((l, i) => {
        const col = columns[columns[1].size < columns[0].size ? 1 : 0];
        col.size += 1 + Math.min(5, l.stops.length);
        col.html += `
            <div class="card card-pad" style="order:${i}">
                <h3 class="card-title mb-4">${leagueLink(l.league)}</h3>
                ${moreList(`journey-${i}`, l.stops, journeyStayHtml, { first: 4, noun: 'stops', cls: 'ml-1.5 border-l border-line' })}
            </div>`;
    });
    return `<div class="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start">${columns.map(c => `<div class="contents lg:block lg:space-y-4">${c.html}</div>`).join('')}</div>`;
}

// Points in each manager's starting lineup, over all leagues
function journeyManagersHtml(e) {
    const by = {};
    Object.values(e.starts).filter(s => s.starts).forEach(s => {
        const o = by[s.owner] = by[s.owner] || { owner: s.owner, starts: 0, pts: 0, seasons: [] };
        o.starts += s.starts; o.pts += s.pts; o.seasons.push(s);
    });
    const rows = Object.values(by).sort((a, b) => b.pts - a.pts);
    if (!rows.length) return '';
    return `
        <section class="space-y-4">
            <div>
                <h2 class="section-title">Points for each manager</h2>
                <p class="section-sub">Only weeks in the starting lineup count, all leagues together. Consolation games and bye weeks don't.</p>
            </div>
            <div class="card overflow-hidden">${dataTable({
                id: 'journey-managers', rows, sorted: 1, first: 8, noun: 'managers', cols: [
                    { label: 'Manager', asc: true, value: o => o.owner, html: o => managerLink(o.owner) },
                    { label: 'Points', num: true, value: o => o.pts, html: o => journeyPoints(o.pts) },
                    { label: 'Starts', num: true, from: 'sm', value: o => o.starts, html: o => o.starts },
                    { label: 'A start', full: 'Points a start', num: true, value: o => o.pts / o.starts, html: o => journeyPoints(o.pts / o.starts) }
                ],
                detail: o => `<ul class="space-y-1">${o.seasons.sort((a, b) => b.season - a.season || a.league.localeCompare(b.league)).map(s => `
                    <li class="flex items-baseline justify-between gap-3 text-[0.8125rem]"><span class="min-w-0">${teamLink(s.league, s.season, s.owner, { label: `${s.season} ${escHtml(s.league)}` })}</span>
                        <span class="whitespace-nowrap tabular-nums text-slate-300">${journeyPoints(s.pts)} in ${plural(s.starts, 'start')}</span></li>`).join('')}</ul>`
            })}</div>
        </section>`;
}

// --- Finding a player ---

// Letters to change, add or leave out to get from one word to the other
function journeyTypos(a, b) {
    let row = [...Array(b.length + 1).keys()];
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        row = next;
    }
    return row[b.length];
}

// Players a search text can mean, best match first. Nobody by that name: { close: true, list: names spelled almost like it }
function journeyMatches(text) {
    const q = searchKey(text), all = Object.values(buildJourneyIndex()), starts = e => Object.values(e.starts).reduce((n, s) => n + s.starts, 0);
    const rank = e => { const r = searchRank(e.key, q); return r === 2 ? 1 : r; }; // a last name counts as much as a first name
    const ranked = all.map(e => ({ e, off: rank(e) })).filter(x => x.off >= 0);
    const close = ranked.length ? [] : all.map(e => ({ e, off: q.split(' ').reduce((n, w) => n + Math.min(...e.key.split(' ').map(x => journeyTypos(w, x))), 0) }))
        .filter(x => x.off <= Math.max(1, Math.round(q.length / 5)));
    return { close: !ranked.length, list: (ranked.length ? ranked : close).sort((a, b) => a.off - b.off || starts(b.e) - starts(a.e)).map(x => x.e) };
}

function journeyMatchHtml(e) {
    const n = e.rostered.length;
    return `<div class="card-link relative flex min-h-[3rem] items-center justify-between gap-3 px-4 py-2 text-sm">
        <span class="min-w-0">${playerLink(e.name, { cls: 'stretch text-left font-semibold text-slate-100' })}<span class="note block">${escHtml([e.pos, journeyTeam(e)].filter(Boolean).join(', '))}</span></span>
        <span class="note text-right">${n ? `on ${plural(n, 'team')} now` : 'not on a team now'}</span></div>`;
}

function journeyMatchesHtml(text) {
    const { close, list } = journeyMatches(text);
    return `
        ${close ? emptyNote(`No player called "${text}" in any league.${list.length ? '' : ' Try a last name.'}`) : ''}
        ${list.length ? `<section class="space-y-3">
            <h2 class="card-title">${close ? 'Did you mean' : `${plural(list.length, 'player')} found`}</h2>
            ${moreList('journey-matches', close ? list.slice(0, 5) : list, journeyMatchHtml, { first: 12, noun: 'players', cls: 'card divided overflow-hidden' })}
        </section>` : ''}
        ${close ? journeyCoverHtml() : ''}`;
}

// Enter in the search field opens the best match
function openJourneyMatch() {
    const field = document.getElementById('journey-search'), best = field.value.trim() && journeyMatches(field.value).list[0];
    if (!best) return;
    field.blur(); // puts the phone's keyboard away
    goToPlayer(best.name);
}

// --- Before a search ---

// Players to start with: [title, what the number is, [{ e, note, number }]]
function journeyIdeas() {
    const all = Object.values(buildJourneyIndex()), players = all.filter(e => /^(QB|RB|WR|TE)$/.test(e.pos));
    const top = (list, of, n) => list.map(e => ({ e, n: of(e) })).filter(x => x.n).sort((a, b) => b.n - a.n).slice(0, n);
    const trades = e => new Set(e.events.filter(x => x.kind === 'trade').map(x => x.row)).size;
    const leagues = e => new Set([...e.events, ...Object.values(e.starts)].map(x => x.league)).size;
    // The latest trade of each player
    const traded = players.map(e => ({ e, x: e.events.filter(x => x.kind === 'trade').sort((a, b) => b.ts - a.ts)[0] })).filter(t => t.x)
        .sort((a, b) => b.x.ts - a.x.ts || playerValueByName(b.e.name, b.x.league) - playerValueByName(a.e.name, a.x.league));
    // The longest time with one manager in one league
    const loyal = players.map(e => {
        const by = {};
        Object.values(e.starts).forEach(s => {
            const k = `${s.league}||${s.owner}`, t = by[k] = by[k] || { ...s, weeks: 0, from: s.season, to: s.season };
            t.weeks += s.weeks; t.from = Math.min(t.from, s.season); t.to = Math.max(t.to, s.season);
        });
        return { e, t: Object.values(by).sort((a, b) => b.weeks - a.weeks)[0] };
    }).filter(x => x.t).sort((a, b) => b.t.weeks - a.t.weeks);
    return [
        ['Just traded', '', traded.slice(0, 5).map(({ e, x }) => ({ e, note: `${x.others} to ${x.who}, ${x.league}`, number: x.when.replace(/, \d{4}$/, '') }))],
        ['Most traveled', 'managers', top(players, e => journeyOwners(e).size, 12).map(({ e, n }) => ({ e, note: `in ${plural(leagues(e), 'league')}`, number: n }))],
        ['Traded the most', 'trades', top(players, trades, 5).map(({ e, n }) => ({ e, note: `in ${plural(new Set(e.events.filter(x => x.kind === 'trade').map(x => x.league)).size, 'league')}`, number: n }))],
        ['Longest with one manager', 'weeks', loyal.slice(0, 5).map(({ e, t }) => ({ e, note: `${t.owner}, ${t.league}, ${t.from}–${String(t.to).slice(2)}`, number: t.weeks }))]
    ];
}

const journeyIdeaHtml = r => `<div class="flex items-baseline justify-between gap-3 py-2.5 text-sm">
    <span class="min-w-0"><span class="block break-words">${playerLink(r.e.name)}</span><span class="note block">${escHtml(r.note)}</span></span>
    <span class="whitespace-nowrap font-semibold tabular-nums text-slate-200">${escHtml(r.number)}</span></div>`;

const journeyStartHtml = () => `
    <section class="space-y-4">
        <h2 class="section-title">Players to start with</h2>
        <div class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">${journeyIdeas().map(([title, unit, rows], i) => `
            <div class="card card-pad">
                <div class="flex items-baseline justify-between gap-3"><h3 class="card-title">${title}</h3><span class="text-xs text-slate-400">${unit}</span></div>
                ${moreList(`journey-ideas-${i}`, rows, journeyIdeaHtml, { first: 5, cls: 'divided mt-1' })}
            </div>`).join('')}</div>
    </section>
    ${journeyCoverHtml()}`;

// Which leagues have players on record, and since when
function journeyCoverHtml() {
    const since = {};
    buildHubData().lineups.forEach(l => { since[l.league] = Math.min(since[l.league] || 9999, l.season); });
    const none = Object.keys(globalMasterData).filter(l => Array.isArray(globalMasterData[l]) && isHistoryOnly(l));
    return expander('What this page knows', `
        <p>Drafts, trades, waiver moves and weekly lineups: ${Object.entries(since).sort((a, b) => a[1] - b[1]).map(([l, y]) => `${escHtml(l)} since ${y}`).join(', ')}.</p>
        <p>Starts, weeks on the bench and points leave out consolation games.</p>
        <p>When a pickup was never saved, or a new manager took over a team, the first lineup a player was in stands for the day they arrived.</p>
        ${none.length ? `<p>${escHtml(nameList(none))} ${none.length === 1 ? 'has' : 'have'} no rosters saved, so only the <a href="?tab=trades" data-go="trades" class="link">Trade Log</a> shows who was traded there.</p>` : ''}`);
}

// --- The page ---

function renderPlayerJourney() {
    const text = document.getElementById('journey-search').value.trim(), exact = buildJourneyIndex()[normalizePlayerName(text)];
    const found = text && !exact ? journeyMatches(text) : null, e = exact || (found && !found.close && found.list.length === 1 ? found.list[0] : null);
    document.getElementById('journey-content').innerHTML = !text ? journeyStartHtml() : e ? journeyPlayerHtml(e) : journeyMatchesHtml(text);
    if (currentActiveTab === 'journey' && (e || !text)) updateUrlParams(); // the page's link now opens this player
}
