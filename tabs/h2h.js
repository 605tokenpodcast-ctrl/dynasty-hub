// tabs/h2h.js: Head-to-Head: everything between two managers (who leads, their next game, every meeting, their trades)
// and their careers side by side.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- One manager's career ---

// What a finished season can add to a career: (season, manager) => whether it did
const CAREER_FINISHES = {
    titles: (st, o) => st.champ === o,
    runners: (st, o) => st.runner === o,
    thirds: (st, o) => st.third === o,
    playoffs: (st, o) => !!st.teams[o].madePlayoffs,
    topSeeds: (st, o) => st.teams[o].seed === 1,
    sackos: (st, o) => st.sacko === o
};

// Across every league, from finished games, standings, trades and the Title Belt
function careerStats(owner) {
    const hub = buildHubData();
    const c = { seasons: 0, leagues: new Set(), titles: 0, runners: 0, thirds: 0, playoffs: 0, done: 0, sackos: 0, topSeeds: 0,
        w: 0, l: 0, t: 0, pf: 0, games: 0, poW: 0, poL: 0, high: 0, highGame: null, trades: 0, value: 0 };
    Object.values(hub.seasons).forEach(st => {
        const t = st.teams[owner];
        if (!t) return;
        c.seasons++; c.leagues.add(st.league);
        c.w += t.w; c.l += t.l; c.t += t.t; c.pf += t.pf; c.games += t.scores.length;
        if (!st.complete) return;
        c.done++;
        Object.keys(CAREER_FINISHES).forEach(k => { if (CAREER_FINISHES[k](st, owner)) c[k]++; });
    });
    hub.games.forEach(g => {
        const is1 = g.t1 === owner;
        if (!is1 && g.t2 !== owner) return;
        const my = is1 ? g.s1 : g.s2, opp = is1 ? g.s2 : g.s1;
        if (my > c.high) Object.assign(c, { high: my, highGame: g });
        if (g.playoffCounts) { if (my > opp) c.poW++; else if (my < opp) c.poL++; }
    });
    hub.trades.forEach(t => { if (t.sides.some(sd => sd.owner === owner)) c.trades++; });
    const elo = hub.elo.table.find(r => r.owner === owner);
    c.elo = elo ? elo.rating : 0;
    c.peak = elo && elo.peak ? elo.peak.rating : 0;
    c.belts = 0; c.defenses = 0;
    Object.values(computeTitleBelts()).forEach(b => b.owners.forEach(o => { if (o.owner === owner) { c.belts += o.reigns; c.defenses += o.defenses; } }));
    c.badges = (computeManagerBadges()[owner] || []).length;
    c.value = teamValues()[owner] || 0;
    c.winPct = c.w + c.l + c.t ? (c.w + c.t / 2) / (c.w + c.l + c.t) : 0;
    c.ppg = c.games ? c.pf / c.games : 0;
    return c;
}

// What all of a manager's teams are worth today: { owner: trade value }
function teamValues() {
    const hub = buildHubData();
    if (!hub.teamValues) {
        hub.teamValues = {};
        collectValueTeams('ALL').forEach(t => { hub.teamValues[t.owner] = (hub.teamValues[t.owner] || 0) + (t.totalValue || 0); });
    }
    return hub.teamValues;
}

// --- The page ---
const RIVAL_COLORS = SERIES_COLORS.slice(0, 2); // the first manager blue, the second orange, everywhere on the page
const RIVAL_PILLS = 10;
let rivalryRun = 0;     // goes up with every redraw, so slower work for the previous pair stops
let rivalryPair = null; // who is on the page: { a, b, games, pick: the game marked in the chart }
redrawOnResize('h2h', () => drawRivalryChart());

// Opens on the biggest rivalry of whoever this device belongs to, where Home or the chat knows their name
function initH2HDropdowns() {
    const managers = new Set();
    Object.keys(globalMasterData).forEach(league => {
        if (Array.isArray(globalMasterData[league])) sectionRows(league, 'standings').forEach(r => { if (r[1]) managers.add(getMasterOwner(String(r[1]))); });
    });
    const sorted = [...managers].sort((a, b) => a.localeCompare(b));
    ['h2h-mgr-1', 'h2h-mgr-2'].forEach(id => {
        const sel = document.getElementById(id);
        sel.innerHTML = '';
        sorted.forEach(m => sel.appendChild(new Option(m, m)));
    });
    const me = chatStore('chatWho'), rival = me ? rivalList(me)[0] : null;
    pickOption('h2h-mgr-1', rival ? me : 'Smokers Haven');
    if (!pickOption('h2h-mgr-2', rival ? rival.owner : 'Kronik') && sorted.length > 1) document.getElementById('h2h-mgr-2').selectedIndex = 1;
    document.getElementById('rival-strip').innerHTML = '';
}

// Opens the page for two managers. With only one, it's against the rival that manager has played the most.
function goToRivalry(a, b) {
    openLink('h2h', { m1: a, m2: b || (rivalList(a)[0] || {}).owner });
}

function pickRival(owner) {
    pickOption('h2h-mgr-2', owner);
    calculateH2H();
}

function swapH2HManagers() {
    const sel1 = document.getElementById('h2h-mgr-1'), sel2 = document.getElementById('h2h-mgr-2');
    [sel1.value, sel2.value] = [sel2.value, sel1.value];
    calculateH2H();
}

const isAbandoned = g => Math.min(g.mine, g.theirs) < ABANDONED_SCORE;
const RIVALRY_LINK = 'underline decoration-slate-500/60 decoration-dotted underline-offset-4 hover:text-accent'; // the color of the text around it
const swatch = (color, cls = 'mr-0.5') => `<span class="inline-block h-2.5 w-2.5 shrink-0 rounded-sm align-baseline ${cls}" style="background:${color}"></span>`;
// Both names with their colors, one on each side
const rivalNames = (a, b, cls) => `<div class="flex justify-between gap-4 text-sm ${cls}">
    <p class="min-w-0 break-words">${swatch(RIVAL_COLORS[0])} ${managerLink(a)}</p><p class="min-w-0 break-words text-right">${managerLink(b)} ${swatch(RIVAL_COLORS[1], 'ml-0.5')}</p></div>`;

// Draws the whole page for the two picked managers. The record and the games show at once; trade grades and the
// career comparison need the full stats layer, so they follow a moment later.
function calculateH2H() {
    const a = document.getElementById('h2h-mgr-1').value, b = document.getElementById('h2h-mgr-2').value;
    const answer = document.getElementById('h2h-answer'), box = document.getElementById('h2h-results-box'), career = document.getElementById('h2h-career-card');
    const run = ++rivalryRun;
    if (currentActiveTab === 'h2h') updateUrlParams();
    renderRivalStrip(a, b);
    career.hidden = !a || !b || a === b;
    if (career.hidden) {
        answer.innerHTML = '';
        box.innerHTML = emptyNote('Pick two different managers to compare them.');
        return;
    }
    const games = pairGames(a, b), playoffs = rivalryPlayoffsHtml(a, b, games), leagues = rivalryLeaguesHtml(a, b, games);
    rivalryPair = { a, b, games, pick: games.length - 1 };
    answer.innerHTML = rivalryHeroHtml(a, b, games);
    box.innerHTML = `
        ${games.length > 2 ? rivalryChartHtml(a, b, games) : ''}
        ${playoffs && leagues ? `<div class="grid grid-cols-1 items-start gap-8 lg:grid-cols-2 lg:gap-6">${playoffs}${leagues}</div>` : playoffs + leagues}
        <section id="rivalry-trades" class="space-y-4 rounded-xl"></section>
        ${games.length > 1 ? rivalryLogHtml(a, b, games) : ''}`;
    drawRivalryChart();
    document.getElementById('h2h-career-box').innerHTML = '<p class="note">Adding up both careers.</p>';
    setTimeout(() => {
        if (run !== rivalryRun) return;
        renderRivalryTrades(a, b);
        renderCareerCompare(a, b);
    }, 30);
}

// --- Rivals of the first manager ---

// The ones they have played the most, to pick the second manager from
function renderRivalStrip(a, b) {
    const box = document.getElementById('rival-strip');
    if (box.dataset.owner !== a || !box.innerHTML) {
        const rivals = a ? rivalList(a) : [];
        box.dataset.owner = a;
        box.innerHTML = rivals.length < 2 ? '' : `
            <div class="pill-row" role="group" aria-label="${escHtml(possessive(a))} most common opponents">${rivals.slice(0, RIVAL_PILLS).map(r => `
                <button type="button" onclick="pickRival(this.dataset.value)" data-value="${escHtml(r.owner)}" class="pill">${escHtml(r.owner)}<span class="tabular-nums">${fmtRecord(r)}</span></button>`).join('')}
                ${rivals.length > RIVAL_PILLS ? `<button type="button" onclick="openRivals(this.dataset.owner)" data-owner="${escHtml(a)}" class="pill">All ${rivals.length} rivals</button>` : ''}
            </div>`;
    }
    pickSegment(box, b);
    const row = box.querySelector('.pill-row'), on = box.querySelector('[aria-pressed="true"]');
    if (on) row.scrollLeft = on.offsetLeft - row.offsetLeft - 16;
}

function openRivals(owner) {
    const rivals = rivalList(owner);
    openPanel({
        title: `${possessive(owner)} rivals`,
        sub: `${plural(rivals.length, 'manager')}, the most games first. Pick one to see everything between them.`,
        body: `<div class="card overflow-hidden">${dataTable({
            id: 'rivals', rows: rivals, sorted: 1, cols: [
                { label: 'Rival', asc: true, value: r => r.owner, html: r => rivalryLink(owner, r.owner, escHtml(r.owner), { cls: 'name-link' }) },
                { label: 'Games', num: true, value: r => r.n, html: r => r.n },
                { label: 'Record', num: true, value: winShare, html: r => fmtRecord(r) },
                { label: 'Won', num: true, value: winShare, html: r => pct(winShare(r)) }
            ]
        })}</div>`
    });
}

// --- Who leads ---

// "Kronik leads 5-3", "Tied 2-2"
function seriesLead(a, b, s) {
    return s.w === s.l ? `Tied ${fmtRecord(s)}` : `${s.w > s.l ? a : b} leads ${Math.max(s.w, s.l)}-${Math.min(s.w, s.l)}${s.t ? '-' + s.t : ''}`;
}

function rivalryHeadline(a, b, s) {
    const extra = consolationMeetings(a, b), only = `their only game${extra ? ' that counts' : ''}`;
    if (!s.n) return `${a} and ${b} have ${extra ? 'only met in consolation games' : 'never played each other'}`;
    if (s.w === s.l) return s.n === 1 ? `${only.replace(/^t/, 'T')} was a tie` : `Tied after ${s.n} games`;
    const leader = s.w > s.l ? a : b;
    return s.n === 1 ? `${leader} won ${only}` : `${leader} leads by ${Math.abs(s.w - s.l)}`;
}

// "94 games in 8 leagues since 2015. Kronik has won the last 3. 2 consolation games left out."
function rivalrySummary(a, b, games, s) {
    if (!s.n) return '';
    const extra = consolationMeetings(a, b);
    const leagues = [...new Set(games.map(g => g.league))], first = games[0].season, last = games[games.length - 1].season;
    const years = first === last ? `in ${first}` : String(last) === matchupCurrentSeason() ? `since ${first}` : `from ${first} to ${last}`;
    return `${plural(s.n, 'game')} in ${leagues.length > 1 ? plural(leagues.length, 'league') : leagues[0]} ${years}${s.t ? `, with ${plural(s.t, 'tie')}` : ''}.`
        + (s.run.n > 2 && s.run.res !== 'T' && s.run.n < s.n ? ` ${s.run.res === 'W' ? a : b} has won the last ${s.run.n}.` : '')
        + (extra ? ` ${plural(extra, 'consolation game')} left out.` : '');
}

// One thing with both managers' numbers around it, each { value, note } in markup. better: 1 or 2, the side to mark;
// body: opens under the row
function rivalryRow(label, left, right, { better = 0, note = '', body = '' } = {}) {
    const side = (c, n) => `<span class="${n === 2 ? 'text-right' : ''}">
        <span class="flex items-center gap-1 whitespace-nowrap tabular-nums ${n === 2 ? 'flex-row-reverse' : ''} ${better === n ? 'font-semibold text-emerald-300' : 'text-slate-100'}">${c.value}${better === n ? `${icon('check', 'h-3.5 w-3.5')}<span class="sr-only">better</span>` : ''}</span>
        ${c.note ? `<span class="block text-xs text-slate-400">${c.note}</span>` : ''}</span>`;
    const cells = `${side(left, 1)}
        <span class="text-center text-[0.8125rem] leading-tight text-slate-400"><span class="inline-flex items-center gap-1">${label}${body ? icon('down', 'h-3.5 w-3.5 transition-transform group-open:rotate-180') : ''}</span>${note ? `<span class="block text-xs">${note}</span>` : ''}</span>
        ${side(right, 2)}`;
    const cls = 'grid grid-cols-[1fr_minmax(0,8rem)_1fr] items-center gap-2 py-1.5 text-sm';
    return body ? `<details data-compare class="group"><summary class="${cls} min-h-[2.5rem]">${cells}</summary>${body}</details>` : `<div data-compare class="${cls} min-h-[2.25rem]">${cells}</div>`;
}

// How the wins are shared, the first manager's from the left
const rivalryBar = (s, cls) => `<div class="flex gap-0.5 ${cls}" aria-hidden="true">
    ${s.w ? `<span class="rounded-l" style="flex:${s.w};background:${RIVAL_COLORS[0]}"></span>` : ''}${s.t ? `<span class="bg-slate-500" style="flex:${s.t}"></span>` : ''}${s.l ? `<span class="rounded-r" style="flex:${s.l};background:${RIVAL_COLORS[1]}"></span>` : ''}</div>`;

function rivalryHeroHtml(a, b, games) {
    const s = seriesSummary(games);
    const regular = seriesSummary(games.filter(g => g.weekNum < playoffStartWeek(g.league, g.season)));
    const playoffs = seriesSummary(games.filter(g => g.playoff));
    const total = (wins, other, cls) => `<p class="flex-1 font-display text-5xl font-bold leading-none ${cls} ${wins < other ? 'text-slate-400' : 'text-white'}">${wins}</p>`;
    const wins = (label, part) => rivalryRow(label, { value: part.n ? part.w : '–' }, { value: part.n ? part.l : '–' }, { note: !part.n ? 'never met' : part.t ? plural(part.t, 'tie') : '' });
    const next = rivalryNext(a, b), about = s.n ? escHtml(rivalrySummary(a, b, games, s)) : next.week ? '' : `${next.text}.`;
    return `
        <section id="rivalry-hero" class="card card-pad space-y-5 lg:grid lg:grid-cols-2 lg:gap-x-8 lg:gap-y-5 lg:space-y-0">
            <div class="lg:col-span-2">
                <h2 class="section-title break-words">${escHtml(rivalryHeadline(a, b, s))}</h2>
                ${about ? `<p class="section-sub">${about}</p>` : ''}
            </div>
            ${s.n ? `
            <div class="space-y-4">
                <div>
                    ${rivalNames(a, b, 'sm:text-base')}
                    <div class="flex items-center gap-3">
                        ${total(s.w, s.l, '')}
                        <button type="button" onclick="swapH2HManagers()" aria-label="Swap the managers" class="btn btn-quiet btn-icon hide-on-broadcast">${icon('swap')}</button>
                        ${total(s.l, s.w, 'text-right')}
                    </div>
                </div>
                ${rivalryBar(s, 'h-2.5')}
                <div class="divided">
                    ${regular.n ? wins('Regular season', regular) : ''}
                    ${wins('Playoffs', playoffs)}
                    ${rivalryRow('Average score', { value: (s.pf / s.n).toFixed(1) }, { value: (s.pa / s.n).toFixed(1) })}
                </div>
            </div>` : ''}
            ${s.n || next.week ? `
            <div class="grid grid-cols-2 content-start gap-2">
                ${statTile('Next game', next.week || '–', next.text)}
                ${s.n ? rivalryStoryTiles(a, b, games, s) : ''}
            </div>` : ''}
        </section>`;
}

// Their next game, in markup: { week, text: the league }, or without a week, { text: why there is none }
function rivalryNext(a, b) {
    const season = matchupCurrentSeason(), managers = searchIndex().managers;
    const open = matchupGames.filter(g => ((g.o1 === a && g.o2 === b) || (g.o1 === b && g.o2 === a)) && g.season === season && !isFinal(g));
    if (open.length) {
        const week = Math.min(...open.map(g => g.week)), stage = g => { const round = matchupRound(g); return round ? `, ${round.toLowerCase()}` : ''; };
        return {
            week: week === defaultMatchupWeek(season) ? `<button type="button" onclick="goToMatchups(this.dataset.owner)" data-owner="${escHtml(a)}" class="name-link">Week ${week}</button>` : `Week ${week}`,
            text: open.filter(g => g.week === week).map(g => escHtml(g.league) + stage(g)).join('<br>')
        };
    }
    const gone = [a, b].find(o => !managers[o].now.size), leagues = [...managers[a].now].filter(l => managers[b].now.has(l)).map(newestSeason).filter(Boolean);
    const race = leagues.find(st => inPlayoffs(st) && st.bracket.alive.includes(a) && st.bracket.alive.includes(b));
    return { text: escHtml(gone ? `${gone} last played in ${Math.max(...managers[gone].seasons)}`
        : !leagues.length ? 'They don\'t share a league now'
        : race ? `They could still meet in the ${race.league} playoffs`
        : leagues.every(st => st.complete) ? 'The next schedule isn\'t out yet' : `Nothing left on the ${season} schedule`) };
}

const winnerFirst = g => `${Math.max(g.mine, g.theirs).toFixed(2)} – ${Math.min(g.mine, g.theirs).toFixed(2)}`;

// The last game, each side's biggest win, the closest game and the longest streak. Every one opens its games.
function rivalryStoryTiles(a, b, games, s) {
    const game = (label, g, say = '') => statTile(escHtml(label), gameLink(g.league, g.season, g.weekNum, a, g.res === 'T' ? 'Tie' : `by ${Math.abs(g.margin).toFixed(2)}`),
        `${escHtml(say)}<span class="whitespace-nowrap">${winnerFirst(g)}</span>, ${g.season} Week ${g.weekNum}, ${escHtml(g.league)}`);
    const won = g => g.res === 'T' ? '' : `${g.res === 'W' ? a : b} won `;
    const last = games[games.length - 1];
    if (s.n === 1) return game('Their game', last, won(last));
    const big = (name, g) => g ? game(`${possessive(name)} biggest win`, g) : statTile(escHtml(`${possessive(name)} biggest win`), '–', 'No wins yet');
    const [mine, theirs] = ['W', 'L'].map(res => rivalryStreak(games, res)), best = theirs.length > mine.length ? theirs : mine, other = best === mine ? theirs : mine;
    const [name, rival] = best === mine ? [a, b] : [b, a];
    const from = best[0], to = best[best.length - 1];
    return game('Last game', last, won(last)) + big(a, s.bigW) + big(b, s.bigL)
        + (s.close && s.n > 2 ? game('Closest game', s.close, won(s.close)) : '')
        + (best.length > 1 && s.n > 2 ? statTile('Longest winning streak', `<button type="button" onclick="openRivalryStreak('${best === mine ? 'W' : 'L'}')" class="name-link">${best.length} in a row</button>`,
            escHtml(`${name}, ${from.season} Week ${from.weekNum} to ${to.season} Week ${to.weekNum}. ${other.length === best.length ? `${rival} has done it too` : `${possessive(rival)} longest: ${other.length || 'none'}`}`)) : '');
}

// The longest run of wins by one side: its games, oldest first
function rivalryStreak(games, res) {
    let best = [], run = [];
    games.forEach(g => {
        run = g.res === res ? [...run, g] : [];
        if (run.length > best.length) best = run;
    });
    return best;
}

function openRivalryStreak(res) {
    const { a, b, games } = rivalryPair, run = rivalryStreak(games, res);
    openPanel({
        title: `${res === 'W' ? a : b} won ${run.length} in a row`,
        sub: `Against ${escHtml(res === 'W' ? b : a)}, all leagues together.`,
        body: `<div class="card overflow-hidden">${rivalryGamesTable('rivalry-streak', a, b, run)}</div>`
    });
}

// --- Every meeting as a bar: up when the first manager won, down when the second did, as long as the margin ---
function rivalryChartHtml(a, b, games) {
    const key = (mark, text) => `<span class="inline-flex items-center gap-1.5">${mark}${escHtml(text)}</span>`;
    const dot = color => `<span class="inline-block h-2 w-2 shrink-0 rounded-full" style="background:${color}"></span>`;
    const step = (by, name, mark) => `<button type="button" onclick="stepRivalryGame(${by})" aria-label="${name}" class="btn btn-quiet btn-icon">${icon(mark)}</button>`;
    return `
        <section id="rivalry-games" class="space-y-4 rounded-xl">
            <div>
                <h2 class="section-title">Game by game</h2>
                <p class="section-sub">One bar per game, oldest first. The longer the bar, the bigger the win.</p>
            </div>
            <div class="card card-pad space-y-4">
                <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
                    ${key(swatch(RIVAL_COLORS[0]), `Up: ${a} won`)}${key(swatch(RIVAL_COLORS[1]), `Down: ${b} won`)}
                    ${games.some(g => g.playoff && g.round !== 'Championship') ? key(dot(RIVALRY_DOTS.playoff), 'Playoffs') : ''}${games.some(g => g.round === 'Championship') ? key(dot(RIVALRY_DOTS.final), 'Championship') : ''}
                    ${games.some(isAbandoned) ? `<span>Faded: a team scored under ${ABANDONED_SCORE}</span>` : ''}
                </div>
                <div id="rivalry-chart"></div>
                <div class="well flex items-center gap-1 p-1 sm:mx-auto sm:max-w-md">
                    ${step(-1, 'Earlier game', 'left')}
                    <div id="rivalry-pick" class="min-h-[8.75rem] min-w-0 flex-1 space-y-1 py-2 text-sm" aria-live="polite"></div>
                    ${step(1, 'Later game', 'right')}
                </div>
            </div>
        </section>`;
}
const RIVALRY_DOTS = { playoff: 'rgb(var(--slate-200))', final: 'rgb(var(--gold))' };

function drawRivalryChart() {
    const box = document.getElementById('rivalry-chart'), d = rivalryPair;
    if (!box || !d) return;
    const W = chartSpace(box), H = 240, L = 30, R = 4, T = 10, B = 24;
    const n = d.games.length, slot = (W - L - R) / n, barW = Math.max(1.5, Math.min(24, slot - (slot > 5 ? 2 : 1)));
    // The scale fits the real games: a 160-0 against an abandoned team would flatten the rest, so its bar is cut off
    const top = Math.max(20, ...d.games.filter(g => !isAbandoned(g)).map(g => Math.abs(g.margin)));
    const step = top > 120 ? 50 : top > 50 ? 25 : 10, max = Math.ceil(top / step) * step;
    const x = i => L + slot * (i + 0.5), y = v => T + (1 - (v + max) / (2 * max)) * (H - T - B);
    const line = (x1, x2, y1, y2, color) => `<line x1="${x1.toFixed(1)}" x2="${x2.toFixed(1)}" y1="${y1.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}"/>`;
    const grid = [];
    for (let v = -max; v <= max; v += step) {
        if (v % (step * 2) && max / step > 3) continue;
        grid.push(line(L, W - R, y(v), y(v), 'rgb(var(--line))'), `<text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${Math.abs(v)}</text>`);
    }
    // A line where a season starts, and its year in the middle, skipping any that would run into the one before it
    const short = W < 480, room = short ? 24 : 36;
    let lastLabel = -99;
    d.games.forEach((g, i) => {
        if (i && d.games[i - 1].season === g.season) return;
        if (i) grid.push(line(x(i) - slot / 2, x(i) - slot / 2, T, H - B, 'rgb(var(--line))'));
        const count = d.games.filter(o => o.season === g.season).length, cx = Math.max(L + room / 2, Math.min(W - R - room / 2, x(i + (count - 1) / 2)));
        if (cx - lastLabel < room) return;
        lastLabel = cx;
        grid.push(`<text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle">${short ? `'${String(g.season).slice(2)}` : g.season}</text>`);
    });
    const bars = d.games.map((g, i) => {
        const up = g.margin >= 0, y0 = y(0), y1 = y(Math.max(-max, Math.min(max, g.margin))), r = Math.min(4, barW / 2, Math.abs(y1 - y0)), left = x(i) - barW / 2, s = up ? 1 : -1;
        const path = `M${left.toFixed(1)},${y0.toFixed(1)}V${(y1 + s * r).toFixed(1)}q0,${-s * r},${r},${-s * r}h${(barW - 2 * r).toFixed(1)}q${r},0,${r},${s * r}V${y0.toFixed(1)}Z`;
        return `<path d="${path}" fill="${RIVAL_COLORS[up ? 0 : 1]}"${isAbandoned(g) ? ' opacity="0.35"' : ''}/>`;
    });
    const dots = d.games.map((g, i) => !g.playoff ? '' : `<circle cx="${x(i).toFixed(1)}" cy="${y(Math.max(-max, Math.min(max, g.margin))).toFixed(1)}" r="4" fill="${RIVALRY_DOTS[g.round === 'Championship' ? 'final' : 'playoff']}" stroke="rgb(var(--cardbg))" stroke-width="2"/>`);
    box.innerHTML = `<svg ${chartSize(W, H)} tabindex="0" role="img" aria-label="${escHtml(`Winning margin of all ${n} games between ${d.a} and ${d.b}. The list of every game has the scores.`)}" font-size="11" fill="rgb(var(--slate-400))" class="block h-auto max-w-full cursor-crosshair" style="touch-action:pan-y">
        <rect id="rivalry-cursor" y="${T}" width="${Math.max(slot, 8).toFixed(1)}" height="${H - T - B}" fill="rgb(var(--slate-400))" opacity="0.22"/>${grid.join('')}${bars.join('')}${line(L, W - R, y(0), y(0), 'rgb(var(--slate-500))')}${dots.join('')}</svg>`;
    const svg = box.firstElementChild;
    const point = e => { const r = svg.getBoundingClientRect(); showRivalryGame(Math.floor(((e.clientX - r.left) * W / r.width - L) / slot)); };
    svg.addEventListener('pointermove', point);
    svg.addEventListener('pointerdown', point);
    svg.addEventListener('keydown', e => {
        const to = { ArrowLeft: d.pick - 1, ArrowRight: d.pick + 1, Home: 0, End: n - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        showRivalryGame(to);
    });
    d.cursorX = i => x(i) - Math.max(slot, 8) / 2;
    showRivalryGame(d.pick);
}

function stepRivalryGame(by) {
    showRivalryGame(rivalryPair.pick + by);
}

// Marks one bar and writes its game under the chart
function showRivalryGame(i) {
    const d = rivalryPair, at = Math.max(0, Math.min(d.games.length - 1, i)), g = d.games[at];
    d.pick = at;
    document.getElementById('rivalry-cursor').setAttribute('x', d.cursorX(at).toFixed(1));
    const side = (name, pts, color, won) => `<p class="flex items-baseline justify-between gap-3 ${won ? 'font-semibold text-white' : 'text-slate-300'}"><span class="min-w-0 break-words">${swatch(color)} ${escHtml(name)}</span><span class="tabular-nums">${pts.toFixed(2)}</span></p>`;
    document.getElementById('rivalry-pick').innerHTML = `
        <p class="flex flex-wrap items-center gap-x-2 font-medium text-slate-100">${g.season} Week ${g.weekNum}${rivalryRound(g)}</p>
        <p class="note">${escHtml(g.league)}</p>
        ${side(d.a, g.mine, RIVAL_COLORS[0], g.res === 'W')}${side(d.b, g.theirs, RIVAL_COLORS[1], g.res === 'L')}
        <p class="flex items-baseline justify-between gap-3">${gameLink(g.league, g.season, g.weekNum, d.a, isHistoryOnly(g.league) ? 'Open the game' : 'See both lineups', { cls: 'link text-[0.8125rem]' })}<span class="note">${g.res === 'T' ? 'Tie' : `by ${Math.abs(g.margin).toFixed(2)}`}</span></p>`;
}

// --- Lists of games ---
const roundChip = round => `<span class="tag mr-1.5 ${round === 'Championship' ? 'tag-gold' : ''}">${round === 'Championship' ? '🏆 ' : ''}${escHtml(round)}</span>`;

const rivalryRound = g => g.round ? roundChip(g.round) : '';

// Games between the two, newest first unless order says otherwise, the winner's score in front. wide: the table has the
// page to itself, so everything gets its own column on a computer. oneLeague: the league is already named above it
function rivalryGamesTable(id, a, b, games, { first = 5, wide = false, order = () => 0, oneLeague = false } = {}) {
    const phone = wide ? 'md:hidden' : '', margin = g => g.res === 'T' ? '–' : Math.abs(g.margin).toFixed(2);
    const winner = g => `<span class="font-semibold text-slate-100">${g.res === 'T' ? 'Tie' : `${swatch(RIVAL_COLORS[g.res === 'W' ? 0 : 1])} ${escHtml(g.res === 'W' ? a : b)}`}</span>`;
    const season = g => seasonLink(g.league, g.season, { cls: RIVALRY_LINK });
    return `<div class="${wide ? 'max-md:[&_thead]:sr-only' : '[&_thead]:sr-only'}">${dataTable({
        id, first, noun: 'games', rows: [...games].reverse().sort(order), cols: [
            { label: 'Game', html: g => `
                <span class="flex flex-wrap items-center gap-x-2 gap-y-1"><span class="${phone}">${winner(g)}</span><span class="${wide ? 'hidden md:inline' : 'hidden'}">${season(g)} Wk ${g.weekNum}</span>${rivalryRound(g)}</span>
                <span class="note mt-0.5 block ${phone}">${season(g)} Wk ${g.weekNum}${oneLeague ? '' : `, ${escHtml(g.league)}`}</span>` },
            wide && { label: 'League', from: 'md', fold: false, html: g => escHtml(g.league) },
            wide && { label: 'Winner', from: 'md', fold: false, html: winner },
            wide && { label: 'Margin', num: true, from: 'md', fold: false, html: margin },
            { label: 'Score', num: true, html: g => `<span class="whitespace-nowrap">${gameLink(g.league, g.season, g.weekNum, a, winnerFirst(g))}</span>${g.res === 'T' ? '' : `<span class="note mt-0.5 block ${phone}">by ${margin(g)}</span>`}` }
        ].filter(Boolean)
    })}</div>`;
}

function rivalryPlayoffsHtml(a, b, games) {
    const met = games.filter(g => g.playoff);
    if (!met.length) return '';
    const s = seriesSummary(met), f = seriesSummary(met.filter(g => g.round === 'Championship')), most = Math.max(f.w, f.l), champ = f.w > f.l ? a : b;
    const finals = f.n === 1 ? 'their only final' : most < f.n ? `${most} of their ${f.n} finals` : f.n === 2 ? 'both finals' : `all ${f.n} finals`;
    const who = f.w === f.l ? '. Each' : s.w !== s.l && champ === (s.w > s.l ? a : b) ? ' and' : `. ${champ}`;
    const text = `${seriesLead(a, b, s)}${most ? `${who} won ${finals}` : ''}.`;
    return `
        <section id="rivalry-meetings" class="min-w-0 space-y-4 rounded-xl">
            <div>
                <h2 class="section-title">Playoff meetings</h2>
                <p class="section-sub">${detailHtml(text)}</p>
            </div>
            <div id="rivalry-playoffs" class="card overflow-hidden">${rivalryGamesTable('rivalry-playoffs', a, b, met, { first: 4 })}</div>
        </section>`;
}

function rivalryLeaguesHtml(a, b, games) {
    const by = {};
    games.forEach(g => (by[g.league] = by[g.league] || []).push(g));
    const rows = Object.entries(by).map(([league, list]) => ({ league, list, ...seriesSummary(list) })).sort((x, y) => y.n - x.n);
    if (rows.length < 2) return '';
    return `
        <section id="rivalry-places" class="min-w-0 space-y-4 rounded-xl">
            <div>
                <h2 class="section-title">League by league</h2>
                <p class="section-sub">Pick a league to see its games.</p>
            </div>
            <div id="rivalry-leagues" class="card overflow-hidden">${dataTable({
                id: 'rivalry-leagues', rows, sorted: 1, first: 5, noun: 'leagues', cols: [
                    { label: 'League', asc: true, value: r => r.league, html: r => `${leagueLink(r.league)}<span class="note block">${detailHtml(seriesLead(a, b, r))}</span>` },
                    { label: 'Games', num: true, value: r => r.n, html: r => `${r.n}${rivalryBar(r, 'mt-1 ml-auto h-1.5 w-20 sm:w-32')}` }
                ],
                detail: (r, i) => `<div class="-mx-4">${rivalryGamesTable(`rivalry-league-${i}`, a, b, r.list, { oneLeague: true })}</div>`
            })}</div>
        </section>`;
}

const RIVALRY_ORDERS = {
    newest: () => 0,
    biggest: (x, y) => isAbandoned(x) - isAbandoned(y) || Math.abs(y.margin) - Math.abs(x.margin),
    closest: (x, y) => Math.abs(x.margin) - Math.abs(y.margin)
};

const rivalryLogHtml = (a, b, games) => `
    <section id="rivalry-all" class="space-y-4 rounded-xl">
        <div class="section-head">
            <div>
                <h2 class="section-title">Every game</h2>
                <p class="section-sub">Pick a score for the whole game.${games.length > 5 && games.some(isAbandoned) ? ` The biggest wins put games with a team under ${ABANDONED_SCORE} points last.` : ''}</p>
            </div>
            ${games.length > 5 ? `<div id="rivalry-order" class="seg" role="group" aria-label="Order of the games">${[['newest', 'Newest'], ['biggest', 'Biggest wins'], ['closest', 'Closest']].map(([value, label], i) =>
                `<button type="button" onclick="orderRivalryLog(this.dataset.value)" data-value="${value}" aria-pressed="${!i}">${label}</button>`).join('')}</div>` : ''}
        </div>
        <div id="rivalry-log" class="card overflow-hidden">${rivalryGamesTable('rivalry-log', a, b, games, { first: 10, wide: true })}</div>
    </section>`;

function orderRivalryLog(order) {
    const { a, b, games } = rivalryPair;
    pickSegment('rivalry-order', order);
    document.getElementById('rivalry-log').innerHTML = rivalryGamesTable('rivalry-log', a, b, games, { first: 10, wide: true, order: RIVALRY_ORDERS[order] });
}

// --- Their trades, newest first ---
// Grading takes a moment per trade on a phone, so this goes a few at a time
async function renderRivalryTrades(a, b) {
    const box = document.getElementById('rivalry-trades'), run = rivalryRun;
    const trades = buildHubData().trades.filter(t => [a, b].every(o => t.sides.some(sd => sd.owner === o))).sort((x, y) => y.ts - x.ts);
    const title = `<h2 class="section-title">Trades between them${trades.length ? ` (${trades.length})` : ''}</h2>`;
    box.innerHTML = title + (trades.length ? '<p class="note">Grading their trades.</p>' : emptyNote('They have never traded with each other.'));
    if (!trades.length) return;
    const won = { [a]: 0, [b]: 0 };
    let even = 0, open = 0;
    for (let i = 0; i < trades.length; i++) {
        if (i % 3 === 2) await new Promise(r => setTimeout(r));
        if (run !== rivalryRun) return;
        const h = tradeHeadlineGrade(hubTradeGrades(trades[i]));
        if (!h) { open++; continue; }
        const best = [...h.g.sides].sort((x, y) => y.margin - x.margin)[0];
        if (marginLetter(best.margin) === 'B') even++; else won[best.owner]++;
    }
    const tally = [`${a} won ${won[a]}`, `${b} won ${won[b]}`, even && `${even} even`, open && `${open} not graded`].filter(Boolean).join(' · ');
    box.innerHTML = `
        <div>
            ${title}
            <p id="rivalry-trade-tally" class="section-sub">${escHtml(tally)}</p>
        </div>
        <div>${moreList('rivalry-trades', trades, t => `<div class="px-4 py-3.5">${tradeCardHtml(t.row, t.league, tradeGradeCell(t.row, t.league, t.ts))}</div>`, { first: 2, noun: 'trades', cls: 'card divided' })}</div>
        <p class="note">Judged by how each trade has played out, or by the trade values of the day when it's too early to tell.${trades.some(t => isHistoryOnly(t.league)) ? ' In the RSO leagues it\'s always the values of the day, less what the players are paid.' : ''}</p>`;
}

// --- Career comparison ---

const careerNumber = (v, d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

// In groups of rows: [label, the number to compare, { show: what to write (the number, if left out), note: a line under
// it, low: less is better, finish: one of CAREER_FINISHES, so the row opens the seasons behind it }]
const CAREER_ROWS = [
    ['Titles and finishes', [
        ['Championships', c => c.titles, { finish: 'titles' }],
        ['Runner-up', c => c.runners, { finish: 'runners' }],
        ['Third place', c => c.thirds, { finish: 'thirds' }],
        ['Playoff trips', c => c.playoffs, { finish: 'playoffs', show: c => `${c.playoffs} of ${c.done}` }],
        ['#1 seeds', c => c.topSeeds, { finish: 'topSeeds' }],
        ['Last place', c => c.sackos, { finish: 'sackos', low: true }]
    ]],
    ['Record and scoring', [
        ['Regular season', c => c.winPct, { show: c => fmtRecord(c), note: c => pct1(c.winPct) }],
        ['Playoffs', c => c.poW - c.poL, { show: c => `${c.poW}-${c.poL}` }],
        ['Finished higher', c => c.ahead],
        ['Points per game', c => c.ppg, { show: c => careerNumber(c.ppg, 1) }],
        ['Highest score', c => c.high, { show: c => c.highGame ? gameLink(c.highGame.league, c.highGame.season, c.highGame.weekNum, c.owner, careerNumber(c.high, 2), { cls: RIVALRY_LINK }) : '–' }]
    ]],
    ['Ratings and activity', [
        ['Elo rating', c => c.elo, { show: c => c.elo.toFixed() }],
        ['Best Elo rating', c => c.peak, { show: c => c.peak.toFixed() }],
        ['Title Belt defenses', c => c.defenses, { note: c => plural(c.belts, 'reign') }],
        ['Badges', c => c.badges],
        ['Trades made', c => c.trades],
        ['League seasons', c => c.seasons, { note: c => plural(c.leagues.size, 'league') }],
        ['Trade value today', c => c.value, { show: c => careerNumber(c.value) }]
    ]]
];

// The seasons behind a number, league by league, each manager's on their own side
function careerSeasonsHtml(m1, m2, finish) {
    const by = {};
    Object.values(buildHubData().seasons).filter(st => st.complete).forEach(st => [m1, m2].forEach((o, n) => {
        if (st.teams[o] && CAREER_FINISHES[finish](st, o)) (by[st.league] = by[st.league] || [[], []])[n].push(st.season);
    }));
    const years = (league, list, cls = '') => `<span class="flex flex-wrap gap-x-3 ${cls}">${list.sort((x, y) => y - x).map(y =>
        seasonLink(league, y, { cls: `py-1 text-[0.8125rem] tabular-nums text-slate-200 ${RIVALRY_LINK}` })).join('')}</span>`;
    return Object.entries(by).sort((x, y) => y[1].flat().length - x[1].flat().length).map(([league, [left, right]]) => `
        <div class="grid grid-cols-[1fr_8rem_1fr] items-center gap-2 pb-2">${years(league, left)}<span class="text-center text-xs text-slate-400">${escHtml(league)}</span>${years(league, right, 'justify-end')}</div>`).join('');
}

function renderCareerCompare(m1, m2) {
    const a = { ...careerStats(m1), owner: m1, ahead: 0 }, b = { ...careerStats(m2), owner: m2, ahead: 0 };
    // Seasons they shared a league: who finished the regular season with the better seed
    let shared = 0;
    Object.values(buildHubData().seasons).forEach(st => {
        const t1 = st.teams[m1], t2 = st.teams[m2];
        if (!st.complete || !t1 || !t2 || !t1.seed || !t2.seed) return;
        shared++;
        if (t1.seed < t2.seed) a.ahead++; else if (t2.seed < t1.seed) b.ahead++;
    });
    const won = [0, 0, 0];
    const row = ([label, of, { show = of, note, low, finish } = {}]) => {
        const v1 = of(a), v2 = of(b), better = v1 === v2 ? 0 : (v1 > v2) !== !!low ? 1 : 2;
        won[better]++;
        const cell = c => ({ value: show(c), note: note && note(c) });
        return rivalryRow(label, cell(a), cell(b), {
            better, note: label === 'Finished higher' ? `in ${plural(shared, 'shared season')}` : '',
            body: finish && (v1 || v2) ? careerSeasonsHtml(m1, m2, finish) : ''
        });
    };
    const cards = CAREER_ROWS.map(([title, rows]) => `
        <div class="card card-pad">
            <h3 class="card-title">${title}</h3>
            ${rivalNames(m1, m2, 'mt-2')}
            <div class="divided mt-1">${rows.filter(r => shared || r[0] !== 'Finished higher').map(row).join('')}</div>
        </div>`).join('');
    const total = won[0] + won[1] + won[2], [top, low] = won[2] > won[1] ? [m2, m1] : [m1, m2];
    document.getElementById('h2h-career-sub').textContent = won[1] === won[2] ? `Dead even: each is ahead in ${won[1]} of ${total}.`
        : `${top} is ahead in ${Math.max(won[1], won[2])} of ${total}, ${low} in ${Math.min(won[1], won[2]) || 'none'}.`;
    document.getElementById('h2h-career-box').innerHTML = `<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-3 stacked:grid-cols-1">${cards}</div>`;
}
