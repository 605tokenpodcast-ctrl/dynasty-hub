// tabs/power-rankings.js: Power Rankings: how the teams are playing (weekly), what they are worth on the trade market (value)
// and how that has moved (trend). Owns valueHistory and weeklyPowerCache. Other pages use computeWeeklyPower,
// collectValueTeams and loadValueHistory too.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// The three views, with the line under the page title. #power-mode holds the one on screen
const POWER_VIEWS = {
    weekly: 'Who is playing the best right now, based on scoring, all-play record, recent form and roster value.',
    value: 'What each roster and its future picks are worth on the trade market.',
    trend: 'How each team\'s trade value has moved, day by day.'
};

function setPowerMode(mode) {
    document.getElementById('power-mode').value = mode;
    onPowerModeChange();
}

function onPowerModeChange() {
    chatStore('powerMode', document.getElementById('power-mode').value);
    renderPowerRankings();
}

function renderPowerRankings() {
    const input = document.getElementById('power-mode');
    if (!renderPowerRankings.modeLoaded) {
        renderPowerRankings.modeLoaded = true;
        const saved = chatStore('powerMode');
        if (POWER_VIEWS[saved]) input.value = saved;
    }
    const mode = input.value;
    pickSegment('power-modes', mode);
    document.getElementById('power-subtitle').textContent = POWER_VIEWS[mode];
    if (mode === 'weekly') renderWeeklyPower();
    else if (mode === 'trend') renderValueTrend();
    else renderValueRankings();
}

// --- This week: a score for every team, league by league ---
let weeklyPowerCache = {}; // league -> its weeklyPowerFor(), for the copy buttons

// Standings and power score for one league from its finished regular-season games through `throughWeek`
function computeWeeklyPower(league, season, throughWeek, valueByOwner) {
    const regularEnd = playoffStartWeek(league, season);
    const all = matchupGames.filter(g => g.league === league && g.season === season && g.week < regularEnd);
    const played = all.filter(g => isFinal(g) && g.week <= throughWeek);
    const owners = [...new Set(all.flatMap(g => [g.o1, g.o2]))].filter(Boolean);
    if (!owners.length || !played.length) return null;

    const t = {};
    owners.forEach(o => { t[o] = { owner: o, team: '', w: 0, l: 0, t: 0, pf: 0, games: 0, apW: 0, apG: 0, recW: 0, recG: 0, results: [] }; });
    const byWeek = {};
    played.sort((a, b) => a.week - b.week).forEach(g => {
        (byWeek[g.week] = byWeek[g.week] || []).push([g.o1, g.s1], [g.o2, g.s2]);
        [[g.o1, g.team1, g.s1, g.s2], [g.o2, g.team2, g.s2, g.s1]].forEach(([o, team, pf, pa]) => {
            const r = t[o];
            if (!r) return;
            r.team = team;
            r.pf += pf;
            r.games++;
            const res = pf > pa ? 'W' : pf < pa ? 'L' : 'T';
            r[res.toLowerCase()]++;
            r.results.push(res);
        });
    });
    const weeks = Object.keys(byWeek).map(Number).sort((a, b) => a - b);
    const recentFrom = weeks[Math.max(0, weeks.length - POWER_RECENT_WEEKS)];
    const median = hasMedianGame(league, season);
    weeks.forEach(w => {
        const scores = byWeek[w];
        if (median) medianResults(scores).forEach(([o, res]) => { if (t[o]) t[o][res]++; });
        scores.forEach(([o, pts]) => {
            const r = t[o];
            if (!r) return;
            let wins = 0;
            scores.forEach(([o2, p2]) => { if (o2 !== o) wins += pts > p2 ? 1 : pts === p2 ? 0.5 : 0; });
            r.apW += wins;
            r.apG += scores.length - 1;
            if (w >= recentFrom) { r.recW += wins; r.recG += scores.length - 1; }
        });
    });

    const rows = Object.values(t).filter(r => r.games);
    rows.forEach(r => {
        r.allPlay = r.apG ? r.apW / r.apG : 0;
        r.recent = r.recG ? r.recW / r.recG : 0;
        r.ppg = r.pf / r.games;
        r.winPct = (r.w + r.t / 2) / (r.w + r.l + r.t);
        r.value = valueByOwner[r.owner] || 0;
        const last = r.results[r.results.length - 1];
        let n = 0;
        for (let i = r.results.length - 1; i >= 0 && r.results[i] === last; i--) n++;
        r.streak = last ? `${last}${n}` : '';
    });
    const scale = key => {
        const vals = rows.map(r => r[key]);
        const lo = Math.min(...vals), hi = Math.max(...vals);
        rows.forEach(r => { r[key + 'N'] = hi > lo ? (r[key] - lo) / (hi - lo) : 0.5; });
    };
    const hasValue = rows.some(r => r.value > 0);
    const weights = { ...POWER_WEIGHTS };
    if (!hasValue) delete weights.value; // no values for this league: share its weight among the rest
    const totalW = Object.values(weights).reduce((a, b) => a + b, 0);
    Object.keys(weights).forEach(scale);
    rows.forEach(r => {
        r.score = 100 * Object.keys(weights).reduce((sum, k) => sum + weights[k] * r[k + 'N'], 0) / totalW;
    });
    rows.sort((a, b) => b.score - a.score || b.allPlay - a.allPlay || b.pf - a.pf);
    rows.forEach((r, i) => { r.rank = i + 1; });
    const most = {}; // the points each part of the score can give, 100 together
    Object.keys(weights).forEach(k => { most[k] = 100 * weights[k] / totalW; });
    return { rows, week: weeks[weeks.length - 1], weeks, hasValue, most };
}

function weeklyPowerFor(league) {
    const season = String(leagueCurrentSeason(league));
    const valueByOwner = {};
    collectValueTeams(league).forEach(v => { valueByOwner[v.owner] = (valueByOwner[v.owner] || 0) + v.totalValue; });
    const now = computeWeeklyPower(league, season, LAST_PLAYOFF_WEEK, valueByOwner);
    if (!now) return { league, season, now: null };
    // Same formula through the week before, for the movement arrows (roster value is today's in both)
    const prevWeek = now.weeks.length > 1 ? now.weeks[now.weeks.length - 2] : 0;
    const prev = prevWeek ? computeWeeklyPower(league, season, prevWeek, valueByOwner) : null;
    const prevRank = {};
    if (prev) prev.rows.forEach(r => { prevRank[r.owner] = r.rank; });
    now.rows.forEach(r => { r.move = prevRank[r.owner] ? prevRank[r.owner] - r.rank : null; });
    return { league, season, now, hasPrev: !!prev };
}

const allPlayRecord = r => `${Math.round(r.apW)}-${Math.round(r.apG - r.apW)}`;

function renderWeeklyPower() {
    const picked = document.getElementById('power-league-selector').value, box = document.getElementById('power-rankings-container');
    if (!matchupGames) buildMatchupGames();
    // A live week isn't final; the NFL state tells isFinal which week is still being played
    if (!matchupLiveState && !renderWeeklyPower.stateAsked) {
        renderWeeklyPower.stateAsked = true;
        chatFetchJson('https://api.sleeper.app/v1/state/nfl').then(state => {
            matchupLiveState = state;
            if (currentActiveTab === 'power' && document.getElementById('power-mode').value === 'weekly') renderWeeklyPower();
        }).catch(() => {});
    }

    const results = Object.keys(globalMasterData).filter(l => (picked === 'ALL' || l === picked) && !isHistoryOnly(l))
        .sort((a, b) => a.localeCompare(b)).map(weeklyPowerFor);
    weeklyPowerCache = Object.fromEntries(results.map(r => [r.league, r]));
    const shown = results.filter(r => r.now), waiting = results.filter(r => !r.now);
    if (!shown.length) {
        const kickoff = nflDate(Number(results[0].season), 'kickoff').ts;
        box.innerHTML = `${emptyNote(`No games yet this season. The first rankings come after Week 1${kickoff > Date.now() ? `, which starts around ${shortDate(kickoff)}` : ''}.`)}
            <p><button type="button" onclick="setPowerMode('value')" class="btn">See trade values</button></p>`;
        return;
    }
    box.innerHTML = `
        <p class="note">Open a team to see where its score comes from.${shown.some(r => r.hasPrev) ? ' Arrows show the change since the week before.' : ''}</p>
        ${powerStacks(shown.map(r => powerLeagueHtml(r, picked !== 'ALL')))}
        ${waiting.length ? `<p class="note">No games yet this season: ${waiting.map(r => escHtml(r.league)).join(', ')}.</p>` : ''}
        ${powerScoreHelp()}`;
}

// A card for each league, on a wide screen in two stacks: a row that opens in one leaves no hole in the other
function powerStacks(cards) {
    const half = Math.ceil(cards.length / 2), stacks = [cards.slice(0, half), cards.slice(half)].filter(s => s.length);
    return `<div class="grid gap-4 ${stacks.length > 1 ? 'xl:grid-cols-2 stacked:grid-cols-1' : ''}">${stacks.map(s => `<div class="min-w-0 space-y-4">${s.join('')}</div>`).join('')}</div>`;
}

// One league's rankings. alone: the only league on screen, so there is room for all of its teams and more columns
function powerLeagueHtml({ league, season, now }, alone) {
    const st = seasonOf(league, Number(season)), over = !!st && regularSeasonDone(st);
    const cols = [
        { label: 'Team', asc: true, value: r => r.owner, html: r => `${managerLink(r.owner)}${powerMove(r.move)}<span class="note block sm:hidden">${fmtRecord(r)}, ${r.ppg.toFixed(1)} points a game</span>` },
        { label: 'Record', num: true, from: 'sm', fold: false, value: r => r.winPct, html: recordHtml },
        { label: 'Points per game', num: true, from: 'sm', fold: false, value: r => r.ppg, html: r => r.ppg.toFixed(1) },
        ...(alone ? [
            { label: 'All-play', num: true, from: 'lg', fold: false, value: r => r.allPlay, html: allPlayRecord },
            { label: 'Roster value', num: true, from: 'lg', fold: false, value: r => r.value, html: r => r.value ? r.value.toLocaleString() : '–' }
        ] : []),
        { label: 'Score', num: true, value: r => r.score, html: r => `<span class="ml-auto block w-14"><span class="block pb-1 text-base font-bold leading-none text-white">${r.score.toFixed(0)}</span>${meter(r.score / 100)}</span>` }
    ];
    return `
        <section class="card overflow-hidden">
            <div class="flex items-start justify-between gap-3 px-4 pb-1 pt-4">
                <div class="min-w-0">
                    <h2 class="card-title">${leagueLink(league)}</h2>
                    <p class="note mt-0.5">${over ? 'Final, after' : 'After'} Week ${now.week} of ${escHtml(season)}</p>
                </div>
                <div class="hide-on-broadcast -mr-2 flex shrink-0">
                    <button type="button" onclick="copyText(this, weeklyPowerText(this.dataset.league))" data-league="${escHtml(league)}" class="btn btn-quiet btn-sm">${icon('copy')}<span>Copy</span></button>
                    ${shareButton('shareText(weeklyPowerText(this.dataset.league))', { label: '', data: `data-league="${escHtml(league)}"`, cls: 'btn btn-quiet btn-sm' })}
                </div>
            </div>
            ${dataTable({
                id: `power-${league}`, rank: true, rows: now.rows, cols, sorted: cols.length - 1,
                first: alone ? 0 : 5, noun: 'teams', detail: r => powerScoreHtml(r, now, league, season)
            })}
        </section>`;
}

// ▲2: the places a team moved since the week before
function powerMove(places) {
    if (!places) return '';
    const up = places > 0;
    return ` <span class="ml-1 whitespace-nowrap text-xs font-semibold tabular-nums ${up ? 'text-emerald-300' : 'text-rose-300'}">${up ? '▲' : '▼'}${Math.abs(places)}<span class="sr-only"> ${up ? 'up' : 'down'} since the week before</span></span>`;
}

// An opened row: the parts of the score, with the points each one gave
function powerScoreHtml(r, now, league, season) {
    const recent = Math.min(POWER_RECENT_WEEKS, now.weeks.length), streak = Number(r.streak.slice(1));
    const parts = [
        ['allPlay', 'All-play record', allPlayRecord(r), 'The record they would have if they had played every team every week.'],
        ['ppg', 'Points per game', r.ppg.toFixed(1), 'Their average score this season.'],
        ['value', 'Roster value', r.value.toLocaleString(), 'The trade value of their players and future picks.'],
        ['recent', recent > 1 ? `Last ${recent} weeks` : 'Last week', `${Math.round(r.recW)}-${Math.round(r.recG - r.recW)}`, `Their all-play record in ${recent > 1 ? 'those weeks' : 'that week'}.`],
        ['winPct', 'Record', fmtRecord(r), `They ${{ W: 'won', L: 'lost', T: 'tied' }[r.streak[0]]} their last ${streak > 1 ? `${streak} regular season games` : 'regular season game'}.${hasMedianGame(league, season) ? ' The record includes a second result each week, against the league median.' : ''}`]
    ].filter(([key]) => now.most[key]);
    const place = key => {
        const above = now.rows.filter(x => x[key] > r[key]).length;
        return above ? `${ordinalSuffix(above + 1)} of ${now.rows.length}` : 'Best in the league';
    };
    return `
        <ul class="divided max-w-2xl">${parts.map(([key, label, number, means]) => `
            <li class="flex items-start justify-between gap-4 py-2.5">
                <div class="min-w-0">
                    <p class="text-slate-300">${label}: <strong class="whitespace-nowrap tabular-nums text-white">${number}</strong></p>
                    <p class="note">${place(key)}. ${means}</p>
                </div>
                <div class="w-20 shrink-0 text-right tabular-nums">
                    <p class="pb-1.5 text-slate-400"><strong class="text-white">${(r[key + 'N'] * now.most[key]).toFixed(1)}</strong> of ${Number(now.most[key].toFixed(1))}</p>
                    ${meter(r[key + 'N'])}
                </div>
            </li>`).join('')}
        </ul>
        <p class="pt-2">${teamLink(league, season, r.owner, { label: 'See every game of their season', cls: 'link' })}</p>`;
}

function powerScoreHelp() {
    const points = k => Math.round(POWER_WEIGHTS[k] * 100);
    return expander('How the score works', `
        <p>The power score goes from 0 to 100 and has five parts: all-play record (${points('allPlay')} points), points per game (${points('ppg')}), roster value (${points('value')}), the last ${POWER_RECENT_WEEKS} weeks (${points('recent')}) and record (${points('winPct')}). All-play is the record a team would have if it had played every other team in the league every week.</p>
        <p>In each part, the best team in the league gets all of the points, the worst gets none, and everyone else lands in between. A score compares a team with its own league, not with teams in other leagues.</p>
        <p>Only regular season games count, so the rankings are final once the playoffs start. The arrows compare with the same rankings a week earlier, with today's trade values in both.</p>`);
}

// Plain-text rankings for pasting into Sleeper or reading on the podcast
function weeklyPowerText(name) {
    const { league, season, now } = weeklyPowerCache[name];
    return [`${league} power rankings, ${season} after Week ${now.week}`, ...now.rows.map(r => {
        const move = r.move > 0 ? ` (up ${r.move})` : r.move < 0 ? ` (down ${-r.move})` : r.move === 0 ? ' (same)' : '';
        return `${r.rank}. ${r.owner}${move}: ${fmtRecord(r)}, ${r.ppg.toFixed(1)} points per game, all-play ${allPlayRecord(r)}, power score ${r.score.toFixed(0)}`;
    })].join('\n');
}

// --- Trade value: every team by what its players and picks are worth ---

// Roster and pick value of every team in one league, or in every league for 'ALL'.
// players and picks: [{ raw: the text in the data, val }], the most valuable first. The Managers page uses the two counts
function collectValueTeams(selectedLeague) {
    return Object.keys(globalMasterData).filter(l => selectedLeague === 'ALL' || l === selectedLeague).flatMap(league =>
        sectionRows(league, 'rosters').map(r => {
            const list = (text, score) => String(text || '').split(',').map(s => s.trim()).filter(s => s && s.toLowerCase() !== 'none')
                .map(raw => ({ raw, val: score(raw, league) })).sort((a, b) => b.val - a.val);
            const players = list(r[3], scorePlayerKTC), picks = list(r[4], scoreDraftPickKTC), sum = items => items.reduce((n, x) => n + x.val, 0);
            return {
                league, owner: getMasterOwner(r[0]), record: String(r[1] || '0-0'), pf: parseFloat(r[2]) || 0, players, picks,
                rosterValue: sum(players), pickValue: sum(picks), totalValue: sum(players) + sum(picks),
                totalPicks: picks.length, firstRdCount: picks.filter(p => /Round\s+1\b/i.test(p.raw)).length
            };
        }));
}

const TRADE_VALUE_HELP = `
    <p>The value of every player and pick comes from FantasyCalc, which works it out from real trades. Each league uses the values for its own format: dynasty or redraft, number of teams, points per catch, and one quarterback or two. That makes teams in the same league the fairest to compare.</p>
    <p>Kickers, defenses and players at the end of a bench have no trade value. Every future pick counts as one from the middle of its round, because the draft order isn't known yet.</p>`;

function renderValueRankings() {
    const picked = document.getElementById('power-league-selector').value, all = picked === 'ALL';
    const teams = collectValueTeams(picked).sort((a, b) => b.totalValue - a.totalValue), best = teams[0] ? teams[0].totalValue : 0;
    const cols = [
        { label: 'Team', asc: true, value: t => t.owner, html: t => `${managerLink(t.owner)}${all ? `<span class="note block sm:hidden">${escHtml(t.league)}</span>` : ''}` },
        ...(all ? [{ label: 'League', asc: true, from: 'sm', fold: false, value: t => t.league, html: t => leagueLink(t.league, { cls: 'text-left text-slate-300 hover:text-accent' }) }] : []),
        ...(teams.some(t => t.picks.length) ? [ // a redraft league has none
            { label: 'Players', num: true, from: 'md', value: t => t.rosterValue, html: t => t.rosterValue.toLocaleString() },
            { label: 'Picks', num: true, from: 'md', value: t => t.pickValue, html: t => t.picks.length ? t.pickValue.toLocaleString() : '–' }
        ] : []),
        { label: 'Trade value', num: true, value: t => t.totalValue, html: t => `<span class="ml-auto block w-20"><span class="block pb-1 font-bold text-white">${t.totalValue.toLocaleString()}</span>${meter(t.totalValue / best)}</span>` }
    ];
    document.getElementById('power-rankings-container').innerHTML = `
        <p class="note">Open a team to see its most valuable players and its picks.</p>
        <div class="card overflow-hidden">${dataTable({
            id: 'power-value', rank: true, rows: teams, cols, sorted: cols.length - 1, first: all ? 12 : 0, noun: 'teams', detail: valueTeamHtml
        })}</div>
        ${expander('Where trade values come from', TRADE_VALUE_HELP)}`;
}

function valueTeamHtml(t) {
    const season = leagueCurrentSeason(t.league), st = seasonOf(t.league, Number(season)), years = {}; // year -> { val, rounds: { round: how many } }
    t.picks.forEach(p => {
        const [year, round] = p.raw.match(/\d+/g); // "2027 Mid Round 1"
        const y = years[year] = years[year] || { val: 0, rounds: {} };
        y.val += p.val;
        y.rounds[round] = (y.rounds[round] || 0) + 1;
    });
    const line = (what, note, val) => `
        <li class="flex items-baseline justify-between gap-4 py-1.5"><span class="min-w-0">${what}${note ? ` <span class="note">${note}</span>` : ''}</span><span class="shrink-0 tabular-nums">${val ? val.toLocaleString() : '–'}</span></li>`;
    const player = p => {
        const [, name, where] = p.raw.match(/^(.+?)\s*\((.+)\)$/) || [0, p.raw, ''];
        return line(playerLink(name), escHtml(where.replace(' - ', ', ')), p.val);
    };
    const pickYear = ([year, { val, rounds }]) => line(`<span class="font-semibold text-slate-100">${year}</span>`,
        Object.entries(rounds).map(([round, n]) => ordinalSuffix(Number(round)) + (n > 1 ? ` × ${n}` : '')).join(', '), val);
    return `
        <div class="grid gap-x-12 gap-y-5 pt-3 md:grid-cols-2 md:pt-1">
            <div>
                <h3 class="font-semibold text-white">Most valuable players</h3>
                ${moreList(`value-${t.league}-${t.owner}`, t.players, player, { first: 5, noun: 'players', cls: 'divided mt-1' })}
            </div>
            <div>
                <h3 class="font-semibold text-white">Future picks</h3>
                ${t.picks.length ? `<ul class="divided mt-1">${Object.entries(years).map(pickYear).join('')}</ul>` : `<p class="note mt-1">${leagueRules(t.league).type === 'redraft' ? 'None: this is a redraft league.' : 'None left.'}</p>`}
                ${st && st.teams[t.owner] ? `<h3 class="pt-4 font-semibold text-white">This season</h3>
                <p class="mt-1">${escHtml(t.record)} with ${Math.round(t.pf).toLocaleString()} points. ${teamLink(t.league, season, t.owner, { label: 'See every game', cls: 'link' })}</p>` : ''}
            </div>
        </div>`;
}

// --- Value over time: value_history.json, which has every team's roster and pick value for every day ---
let valueHistory = null;

// The saved days, read the first time something needs them (also by the offseason home page)
async function loadValueHistory() {
    if (valueHistory) return valueHistory;
    try {
        const r = await fetch('value_history.json');
        if (r.ok) valueHistory = (await r.json()).days || {};
    } catch (e) { /* no connection: asked for again next time */ }
    return valueHistory || {};
}

const TREND_PERIODS = [[7, '7 days'], [30, '30 days'], [0, 'All']];
const valueTrend = {
    days: 30,    // the period on screen, 0 for everything there is
    pick: {},    // league -> the team whose line has the color
    leagues: {}  // league -> its valueTrendFor(), with a show() once its chart is drawn
};

async function renderValueTrend() {
    const box = document.getElementById('power-rankings-container');
    if (!valueHistory) {
        box.innerHTML = '<p class="note">Loading the values of the last weeks.</p>';
        await loadValueHistory();
        if (document.getElementById('power-mode').value !== 'trend') return;
    }
    const picked = document.getElementById('power-league-selector').value;
    const trends = Object.keys(globalMasterData).filter(l => (picked === 'ALL' || l === picked) && !isHistoryOnly(l))
        .sort((a, b) => a.localeCompare(b)).map(valueTrendFor).filter(Boolean);
    if (!trends.length) {
        box.innerHTML = emptyNote(valueHistory ? 'Not enough days yet to show a trend. A new value is added every day.' : 'The values could not be loaded. Check your connection, then open this page again.');
        return;
    }
    valueTrend.leagues = Object.fromEntries(trends.map(t => [t.league, t]));
    box.innerHTML = `
        <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div id="trend-periods" class="seg" role="group" aria-label="Period">${TREND_PERIODS.map(([n, label]) => `<button type="button" data-value="${n}" onclick="setTrendPeriod(${n})">${label}</button>`).join('')}</div>
            <p class="note">Pick a team to see its line in color.</p>
        </div>
        ${powerStacks(trends.map(t => valueTrendHtml(t, picked !== 'ALL')))}
        ${expander('Where trade values come from', `<p>A team's value moves when it makes a trade or a pickup, and when the market changes its mind about a player.</p>${TRADE_VALUE_HELP}`)}`;
    pickSegment('trend-periods', valueTrend.days);
    drawValueTrends();
    redrawOnResize('power', drawValueTrends);
}

function setTrendPeriod(days) {
    valueTrend.days = days;
    renderValueTrend();
    document.querySelector('#trend-periods [aria-pressed="true"]').focus({ preventScroll: true });
}

// One league's values over the chosen period: { league, days, teams: [{ owner, values (one for each day, null where there
// is none), now, diff, pct }] }, the most valuable team first. Null when there are fewer than two days
function valueTrendFor(league) {
    const redraft = leagueRules(league).type === 'redraft';
    const saved = Object.keys(valueHistory || {}).sort().filter(d => {
        const teams = Object.values(valueHistory[d][league] || {});
        return teams.length && !(redraft && teams.some(v => v[1])); // a redraft league has no picks: a day that counted some is wrong
    });
    if (saved.length < 2) return null;
    // From the last saved day that is at least that long ago, or the first one there is
    const last = saved[saved.length - 1], start = valueTrend.days ? new Date(Date.parse(last) - valueTrend.days * 86400000).toISOString().slice(0, 10) : '';
    const from = saved.filter(d => d <= start).pop() || saved[0], days = saved.filter(d => d >= from);
    const moves = Object.fromEntries(valueMovers(valueHistory, from, last, [league]).map(m => [m.owner, m]));
    const teams = Object.keys(valueHistory[last][league]).map(owner => {
        const values = days.map(d => { const v = valueHistory[d][league][owner]; return v ? v[0] + v[1] : null; });
        return { owner, values, now: values[values.length - 1], diff: null, pct: null, ...moves[owner] };
    }).sort((a, b) => b.now - a.now);
    return { league, days, teams };
}

// "+2,003 +1.7%", green or red
const valueChange = (diff, share) => `<span class="whitespace-nowrap font-semibold ${diff > 0 ? 'text-emerald-300' : diff < 0 ? 'text-rose-300' : 'text-slate-300'}">${plusMinus(diff)}</span> <span class="whitespace-nowrap text-slate-400">${plusMinus(100 * share, 1)}%</span>`;

// A name that gives its line the color
const trendPick = (league, owner, cls, key = '') => `<button type="button" onclick="pickValueTeam(this.dataset.league, this.dataset.pick)" data-league="${escHtml(league)}" data-pick="${escHtml(owner)}" aria-pressed="${valueTrend.pick[league] === owner}" class="${cls}">${key}${escHtml(owner)}</button>`;

function valueTrendHtml({ league, teams }, alone) {
    const moved = teams.filter(t => t.diff).sort((a, b) => b.diff - a.diff), up = moved[0], down = moved[moved.length - 1];
    // Starts with the visitor's own team (the name picked on the Home page), otherwise the one that gained the most
    if (!teams.some(t => t.owner === valueTrend.pick[league])) valueTrend.pick[league] = (teams.find(t => t.owner === chatStore('chatWho')) || up || teams[0]).owner;
    const most = (label, t) => `<p>${label}: ${trendPick(league, t.owner, 'name-link')} ${valueChange(t.diff, t.pct)}</p>`;
    const key = '<span class="h-0.5 w-4 shrink-0 rounded-full bg-slate-500 group-aria-pressed:h-1 group-aria-pressed:bg-[#3987e5]"></span>';
    return `
        <section class="card overflow-hidden" data-trend="${escHtml(league)}">
            <div class="space-y-4 p-4 pb-2">
                <div>
                    <h2 class="card-title">${leagueLink(league)}</h2>
                    <div class="note mt-1">${up && up.diff > 0 ? most('Up the most', up) : ''}${down && down.diff < 0 ? most('Down the most', down) : ''}</div>
                </div>
                <div data-readout class="flex items-start justify-between gap-4 text-sm" aria-live="polite"></div>
                <div data-chart></div>
            </div>
            ${dataTable({
                id: `trend-${league}`, rows: teams, sorted: 1, first: alone ? 0 : 5, noun: 'teams', cols: [
                    { label: 'Team', asc: true, value: t => t.owner, html: t => trendPick(league, t.owner, 'group -my-2 flex min-h-[2.25rem] w-full items-center gap-2.5 text-left font-semibold text-slate-200 hover:text-accent aria-pressed:text-white', key) },
                    { label: 'Value', num: true, value: t => t.now, html: t => t.now.toLocaleString() },
                    { label: 'Change', num: true, value: t => t.diff, html: t => t.diff === null ? '–' : valueChange(t.diff, t.pct) }
                ]
            })}
        </section>`;
}

function pickValueTeam(league, owner, day) {
    valueTrend.pick[league] = owner;
    document.querySelectorAll('[data-pick]').forEach(b => { if (b.dataset.league === league) b.setAttribute('aria-pressed', String(b.dataset.pick === owner)); });
    valueTrend.leagues[league].show(day);
}

function drawValueTrends() {
    document.querySelectorAll('[data-trend]').forEach(card => drawValueTrend(card, valueTrend.leagues[card.dataset.trend]));
}

// Every team as a gray line and the picked one in color. Pointing at the chart shows a day, and the team whose line is near
function drawValueTrend(card, t) {
    const box = card.querySelector('[data-chart]'), W = box.clientWidth ? chartSpace(box, 260) : 640, H = W < 560 ? 200 : 260, L = 38, R = 8, T = 6, B = 24;
    const all = t.teams.flatMap(team => team.values).filter(v => v !== null), last = t.days.length - 1;
    const pad = (Math.max(...all) - Math.min(...all)) * 0.05 || 1000, lo = Math.min(...all) - pad, hi = Math.max(...all) + pad;
    const times = t.days.map(d => Date.parse(d)), x = i => L + (W - L - R) * (times[i] - times[0]) / (times[last] - times[0]);
    const y = v => T + (H - T - B) * (hi - v) / (hi - lo);
    const nearest = px => t.days.reduce((best, _, i) => Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best, 0);
    const path = team => team.values.map((v, i) => v === null ? '' : `${i && team.values[i - 1] !== null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const dayName = i => shortDate(t.days[i]).split(',')[0]; // "Nov 24"
    const parts = W < 560 ? 2 : 4, dates = [...new Set(Array.from({ length: parts + 1 }, (_, k) => nearest(L + (W - L - R) * k / parts)))];
    box.innerHTML = `
        <svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${escHtml(`Trade value of every team in ${t.league} from ${shortDate(t.days[0])} to ${shortDate(t.days[last])}. The left and right arrow keys move through the days, up and down through the teams. The table below has the numbers.`)}" class="block h-auto w-full cursor-crosshair rounded [&:focus:not(:focus-visible)]:outline-none" style="touch-action:pan-y">
            <g font-size="12" fill="rgb(var(--slate-400))">
                ${roundSteps(lo, hi).map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgb(var(--line))"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v / 1000}k</text>`).join('')}
                ${dates.map(i => `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === last ? 'end' : 'middle'}">${dayName(i)}</text>`).join('')}
            </g>
            <g fill="none" stroke-linejoin="round" stroke-linecap="round">
                ${t.teams.map(team => `<path d="${path(team)}" stroke="rgb(var(--slate-500))" stroke-width="1.25"/>`).join('')}
                <path data-part="near" stroke="rgb(var(--slate-300))" stroke-width="2"/>
                <path data-part="pick" stroke="${SERIES_COLORS[0]}" stroke-width="2.5"/>
            </g>
            <line data-part="day" y1="${T}" y2="${H - B}" stroke="rgb(var(--slate-400))"/>
            <circle data-part="dot" r="5" stroke="rgb(var(--cardbg))" stroke-width="2"/>
        </svg>`;
    const svg = box.firstElementChild, picked = () => t.teams.find(team => team.owner === valueTrend.pick[t.league]);
    const set = (part, attrs) => Object.entries(attrs).forEach(([k, v]) => svg.querySelector(`[data-part="${part}"]`).setAttribute(k, v));
    let day = last;
    // Marks a day on the line of the picked team, or of one being pointed at, and says what it was worth
    t.show = (i = last, team = picked()) => {
        const mine = team === picked(), color = mine ? SERIES_COLORS[0] : 'rgb(var(--slate-300))', v = team.values[i], then = team.values[0];
        day = i;
        set('pick', { d: path(picked()) });
        set('near', { d: mine ? '' : path(team) });
        set('day', { x1: x(i), x2: x(i), visibility: i === last ? 'hidden' : 'visible' });
        set('dot', { cx: x(i), cy: y(v ?? lo), fill: color, visibility: v === null ? 'hidden' : 'visible' });
        card.querySelector('[data-readout]').innerHTML = `
            <div class="min-w-0">
                <p class="flex items-center gap-2"><span class="h-2.5 w-2.5 shrink-0 rounded-full" style="background:${color}"></span>${mine ? managerLink(team.owner) : `<span class="min-w-0 break-words font-semibold text-slate-100">${escHtml(team.owner)}</span>`}</p>
                <p class="note">${i ? `${dayName(0)} to ` : ''}${shortDate(t.days[i])}</p>
            </div>
            <div class="shrink-0 text-right">
                <p class="font-display text-2xl font-semibold leading-none text-white">${v === null ? '–' : v.toLocaleString()}</p>
                <p class="note">${i && v && then ? valueChange(v - then, (v - then) / then) : '&nbsp;'}</p>
            </div>`;
    };
    t.show();

    const at = e => {
        const r = svg.getBoundingClientRect(), i = nearest((e.clientX - r.left) * W / r.width), py = (e.clientY - r.top) * W / r.width;
        const away = team => team.values[i] === null ? Infinity : Math.abs(y(team.values[i]) - py);
        const near = t.teams.reduce((a, b) => away(b) < away(a) ? b : a);
        return [i, away(near) <= 24 ? near : picked()];
    };
    svg.onpointerdown = svg.onpointermove = e => t.show(...at(e));
    svg.onpointerleave = e => { if (e.pointerType === 'mouse') t.show(); }; // a finger leaves its mark
    svg.onblur = () => t.show();
    svg.onclick = e => { const [i, team] = at(e); pickValueTeam(t.league, team.owner, i); };
    svg.onkeydown = e => {
        const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key], down = { ArrowUp: -1, ArrowDown: 1 }[e.key], n = t.teams.length;
        if (side) t.show(Math.max(0, Math.min(last, day + side)));
        else if (down) pickValueTeam(t.league, t.teams[(t.teams.indexOf(picked()) + down + n) % n].owner, day);
        else return;
        e.preventDefault();
    };
}

// The round numbers inside a range, for the lines across a chart: 40000, 60000, 80000
function roundSteps(lo, hi) {
    const rough = (hi - lo) / 4, size = 10 ** Math.floor(Math.log10(rough)), step = [1, 2, 5, 10].find(n => n * size >= rough) * size;
    const steps = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) steps.push(v);
    return steps;
}
