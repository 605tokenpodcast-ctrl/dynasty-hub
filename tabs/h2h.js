// tabs/h2h.js: H2H & Rivalries tab: one page for any two managers (record, playoff meetings, blowouts, trades, career comparison).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- H2H TAB: CAREER COMPARISON ---
// One manager's career across every league, from finished games, standings, trades and the Title Belt
function careerStats(owner) {
    const hub = buildHubData();
    const c = { seasons: 0, leagues: new Set(), titles: 0, runners: 0, thirds: 0, playoffs: 0, done: 0, sackos: 0, topSeeds: 0,
        w: 0, l: 0, t: 0, pf: 0, games: 0, poW: 0, poL: 0, high: 0, trades: 0, value: 0 };
    Object.values(hub.seasons).forEach(st => {
        const t = st.teams[owner];
        if (!t) return;
        c.seasons++; c.leagues.add(st.league);
        c.w += t.w; c.l += t.l; c.t += t.t; c.pf += t.pf; c.games += t.scores.length;
        if (!st.complete) return;
        c.done++;
        if (t.madePlayoffs) c.playoffs++;
        if (st.champ === owner) c.titles++;
        if (st.runner === owner) c.runners++;
        if (st.third === owner) c.thirds++;
        if (st.sacko === owner) c.sackos++;
        if (t.seed === 1) c.topSeeds++;
    });
    hub.games.forEach(g => {
        const is1 = g.t1 === owner;
        if (!is1 && g.t2 !== owner) return;
        const my = is1 ? g.s1 : g.s2, opp = is1 ? g.s2 : g.s1;
        c.high = Math.max(c.high, my);
        if (g.playoffCounts) { if (my > opp) c.poW++; else if (my < opp) c.poL++; }
    });
    hub.trades.forEach(t => { if (t.sides.some(sd => sd.owner === owner)) c.trades++; });
    const elo = hub.elo.table.find(r => r.owner === owner);
    c.elo = elo ? elo.rating : 0;
    c.peak = elo && elo.peak ? elo.peak.rating : 0;
    c.belts = 0; c.defenses = 0;
    Object.values(computeTitleBelts()).forEach(b => b.owners.forEach(o => { if (o.owner === owner) { c.belts += o.reigns; c.defenses += o.defenses; } }));
    c.badges = (computeManagerBadges()[owner] || []).length;
    collectValueTeams('ALL').forEach(v => { if (v.owner === owner) c.value += v.totalValue || 0; });
    c.winPct = c.w + c.l + c.t ? (c.w + c.t / 2) / (c.w + c.l + c.t) : 0;
    c.ppg = c.games ? c.pf / c.games : 0;
    return c;
}

function renderCareerCompare(m1, m2) {
    const box = document.getElementById('h2h-career-box');
    if (!box) return;
    const hub = buildHubData();
    const a = careerStats(m1), b = careerStats(m2);
    // Seasons they shared a league: who finished the regular season with the better seed
    let ahead1 = 0, ahead2 = 0, shared = 0;
    Object.values(hub.seasons).forEach(st => {
        const t1 = st.teams[m1], t2 = st.teams[m2];
        if (!st.complete || !t1 || !t2 || !t1.seed || !t2.seed) return;
        shared++;
        if (t1.seed < t2.seed) ahead1++; else if (t2.seed < t1.seed) ahead2++;
    });
    const rec = c => `${c.w}-${c.l}${c.t ? '-' + c.t : ''}`;
    const num = (v, d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    // [label, value A, value B, text A, text B, lower is better]
    const rows = [
        ['Championships', a.titles, b.titles],
        ['Runner-up finishes', a.runners, b.runners],
        ['Third-place finishes', a.thirds, b.thirds],
        ['Playoff trips', a.playoffs, b.playoffs, `${a.playoffs} of ${a.done}`, `${b.playoffs} of ${b.done}`],
        ['#1 seeds', a.topSeeds, b.topSeeds],
        ['Last-place finishes', a.sackos, b.sackos, null, null, true],
        ['Regular-season record', a.winPct, b.winPct, `${rec(a)} (${pct1(a.winPct)})`, `${rec(b)} (${pct1(b.winPct)})`],
        ['Playoff record', a.poW - a.poL, b.poW - b.poL, `${a.poW}-${a.poL}`, `${b.poW}-${b.poL}`],
        ['Points per game', a.ppg, b.ppg, num(a.ppg, 1), num(b.ppg, 1)],
        ['Highest score', a.high, b.high, num(a.high, 2), num(b.high, 2)],
        ['Elo rating', a.elo, b.elo, num(a.elo), num(b.elo)],
        ['Peak Elo', a.peak, b.peak, num(a.peak), num(b.peak)],
        ['Title Belt', a.defenses, b.defenses, `${a.belts} reign${a.belts === 1 ? '' : 's'}, ${a.defenses} def.`, `${b.belts} reign${b.belts === 1 ? '' : 's'}, ${b.defenses} def.`],
        ['Badges', a.badges, b.badges],
        ['Trades made', a.trades, b.trades],
        ['League-seasons played', a.seasons, b.seasons, `${a.seasons} in ${a.leagues.size} league${a.leagues.size === 1 ? '' : 's'}`, `${b.seasons} in ${b.leagues.size} league${b.leagues.size === 1 ? '' : 's'}`],
        ['Roster value today', a.value, b.value, `${Math.round(a.value / 1000)}k`, `${Math.round(b.value / 1000)}k`]
    ];
    if (shared) rows.splice(6, 0, [`Finished higher (${shared} shared season${shared === 1 ? '' : 's'})`, ahead1, ahead2]);
    let won1 = 0, won2 = 0;
    const html = rows.map(([label, v1, v2, t1, t2, lowBetter]) => {
        const better = v1 === v2 ? 0 : (v1 > v2) !== !!lowBetter ? 1 : 2;
        if (better === 1) won1++; else if (better === 2) won2++;
        const cls = side => better === side ? 'text-emerald-400 font-extrabold' : 'text-slate-200 font-semibold';
        return `
                    <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-2 py-2 border-b border-slate-800 last:border-0">
                        <span class="text-right text-sm ${cls(1)}">${escHtml(String(t1 ?? v1))}</span>
                        <span class="w-28 sm:w-44 text-center text-[11px] text-slate-400 leading-tight">${escHtml(label)}</span>
                        <span class="text-left text-sm ${cls(2)}">${escHtml(String(t2 ?? v2))}</span>
                    </div>`;
    }).join('');
    const lead = won1 === won2 ? 'Dead even' : `${escHtml(won1 > won2 ? m1 : m2)} leads`;
    box.innerHTML = `
                <div class="grid grid-cols-[1fr_auto_1fr] items-end gap-2 pb-2 border-b border-slate-700">
                    <p class="text-right font-bold text-accent break-words">${escHtml(m1)}<br><span class="text-2xl font-extrabold text-white">${won1}</span></p>
                    <p class="w-28 sm:w-44 text-center text-[11px] text-slate-500 pb-1">categories won<br>${lead}</p>
                    <p class="text-left font-bold text-accent break-words">${escHtml(m2)}<br><span class="text-2xl font-extrabold text-white">${won2}</span></p>
                </div>
                ${html}
                <p class="text-[11px] text-slate-500 pt-2">Records and points are regular season, all leagues (leagues left out of the records are left out here too). Playoff record skips consolation games. Roster value is today's dynasty value of every roster and pick they hold.</p>`;
}

// --- TAB 9: H2H & RIVALRIES ---
const RIVAL_COLORS = SERIES_COLORS.slice(0, 2); // manager A blue, manager B orange, everywhere on the page
const RIVALRY_TRADES_SHOWN = 5;
let rivalryRun = 0;         // goes up with every redraw, so slower work for the previous pair stops
let rivalryChartData = null; // what drawRivalryChart draws: { a, b, games, pick }
redrawOnResize('h2h', () => drawRivalryChart());

function initH2HDropdowns() {
    const managers = new Set();
    Object.keys(globalMasterData).forEach(league => {
        if (Array.isArray(globalMasterData[league])) sectionRows(league, 'standings').forEach(r => { if (r[1]) managers.add(getMasterOwner(String(r[1]))); });
    });
    const sorted = [...managers].sort();
    ['h2h-mgr-1', 'h2h-mgr-2'].forEach(id => {
        const sel = document.getElementById(id);
        sel.innerHTML = '';
        sorted.forEach(m => sel.appendChild(new Option(m, m)));
    });
    pickOption('h2h-mgr-1', 'Smokers Haven');
    if (!pickOption('h2h-mgr-2', 'Kronik') && sorted.length > 1) document.getElementById('h2h-mgr-2').selectedIndex = 1;
}

// Opens the page for two managers. With only one, it's against the rival that manager has played the most.
function goToRivalry(a, b) {
    pickOption('h2h-mgr-1', a);
    pickOption('h2h-mgr-2', b || (rivalList(a)[0] || {}).owner);
    switchTab('h2h');
    window.scrollTo(0, 0);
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

const gameWhen = g => `${g.season} ${g.week}`;
const isAbandoned = g => Math.min(g.mine, g.theirs) < ABANDONED_SCORE;
const swatch = color => `<span class="inline-block w-2.5 h-2.5 rounded-sm align-baseline shrink-0" style="background:${color}"></span>`;

// Draws the whole page for the two picked managers. The record and the games show at once; trade grades and the
// career comparison need the full stats layer, so they follow a moment later.
function calculateH2H() {
    const a = document.getElementById('h2h-mgr-1').value, b = document.getElementById('h2h-mgr-2').value;
    const box = document.getElementById('h2h-results-box'), career = document.getElementById('h2h-career-box');
    const run = ++rivalryRun;
    if (currentActiveTab === 'h2h') updateUrlParams();
    renderRivalStrip(a, b);
    rivalryChartData = null;
    document.getElementById('h2h-career-card').classList.toggle('hidden', a === b);
    if (!a || !b || a === b) {
        box.innerHTML = '<p class="bg-cardbg border border-slate-700 rounded-xl p-5 text-amber-400 font-semibold text-sm">Pick two different managers to compare.</p>';
        career.innerHTML = '';
        return;
    }
    const games = pairGames(a, b), series = seriesSummary(games);
    box.innerHTML = rivalryHeroHtml(a, b, games, series)
        + (games.length ? rivalryMomentsHtml(a, b, games, series) + rivalryChartHtml(a, b, games)
            + `<div class="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">${rivalryPlayoffsHtml(a, b, games)}${rivalryBlowoutsHtml(a, b, games)}</div>` : '')
        + '<div id="rivalry-trades"></div>'
        + (games.length ? rivalryLeaguesHtml(a, b, games) + rivalryLogHtml(a, b, games) : '');
    drawRivalryChart();
    career.innerHTML = '<p class="text-xs text-slate-500">Adding it all up...</p>';
    setTimeout(() => {
        if (run !== rivalryRun) return;
        renderRivalryTrades(a, b);
        renderCareerCompare(a, b);
    }, 30);
}

// Everyone manager A has played, most meetings first: tap one to make them manager B
function renderRivalStrip(a, b) {
    const box = document.getElementById('rival-strip');
    const rivals = a ? rivalList(a) : [];
    box.innerHTML = rivals.length ? `
        <p class="text-xs text-slate-400 font-semibold mb-1.5">${escHtml(a)} against everyone: tap a rival</p>
        <div class="flex sm:flex-wrap gap-2 overflow-x-auto sm:max-h-28 pb-1">${rivals.map(r => `
            <button type="button" onclick="pickRival(this.dataset.owner)" data-owner="${escHtml(r.owner)}" aria-pressed="${r.owner === b}" class="shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition ${r.owner === b ? 'bg-accent border-accent text-white' : 'bg-slate-900 border-slate-700 hover:border-accent text-slate-200'}">${escHtml(r.owner)} <span class="${r.owner === b ? 'text-blue-100' : 'text-slate-400'} font-mono">${fmtRecord(r)}</span></button>`).join('')}
        </div>` : '';
    const strip = box.querySelector('div'), on = box.querySelector('[aria-pressed="true"]');
    if (on) strip.scrollLeft = on.offsetLeft - strip.offsetLeft - 60;
}

const rivalryCard = (title, note, body) => `
    <div class="bg-cardbg border border-slate-700 rounded-xl p-4 sm:p-6 shadow-sm space-y-3">
        <div>
            <h3 class="font-bold text-white">${title}</h3>
            ${note ? `<p class="text-[11px] text-slate-400">${note}</p>` : ''}
        </div>
        ${body}
    </div>`;

// "Kronik leads 5-3", "Tied 2-2"
function seriesLead(a, b, s) {
    return s.w === s.l ? `Tied ${fmtRecord(s)}` : `${s.w > s.l ? a : b} leads ${Math.max(s.w, s.l)}-${Math.min(s.w, s.l)}${s.t ? '-' + s.t : ''}`;
}

// What stands out about the series right now, in a few chips
function rivalryStorylines(a, b, games, s) {
    const out = [], last = games[games.length - 1];
    if (!last) return out;
    if (s.run.n >= 3 && s.run.res !== 'T') out.push(`🔥 ${s.run.res === 'W' ? a : b} has won ${s.run.n} straight`);
    if (s.n >= 6 && Math.max(s.w, s.l) / s.n >= 0.7) out.push(`👑 ${s.w > s.l ? a : b} owns this one`);
    else if (s.n >= 6 && Math.abs(s.w - s.l) <= 1) out.push('⚖️ Dead even');
    const titles = games.filter(g => g.round === 'Championship');
    if (titles.length) out.push(`🏆 ${titles.length === 1 ? `Met in the ${titles[0].season} ${titles[0].league} final` : `Met in ${titles.length} title games`}`);
    if (Math.abs(last.margin) < 3 && last.res !== 'T') out.push(`😰 Last one decided by ${Math.abs(last.margin).toFixed(2)}`);
    const deals = tradesBetween(a, b);
    if (deals >= 3) out.push(`🤝 ${deals} trades together`);
    return out;
}

// Games the two still have to play against each other: this week's, or the next on the schedule
function rivalryNextHtml(a, b) {
    const season = matchupCurrentSeason();
    const open = matchupGames.filter(g => g.season === season && !isFinal(g) && ((g.o1 === a && g.o2 === b) || (g.o1 === b && g.o2 === a)));
    const week = Math.min(...open.map(g => g.week));
    return open.filter(g => g.week === week).map(g => {
        const st = buildHubData().seasons[`${g.league}||${g.season}`], alive = st ? st.bracket.alive : [];
        const playoff = g.week >= playoffStartWeek(g.league, g.season);
        const what = !playoff ? '' : alive.includes(a) && alive.includes(b) ? `, ${playoffRoundName(alive.length).toLowerCase()}` : ', consolation game';
        return `<p class="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">🏈 <strong>Up next:</strong> they play in Week ${g.week} (${escHtml(g.league)}${what}).</p>`;
    }).join('');
}

function rivalryHeroHtml(a, b, games, s) {
    if (!games.length) {
        return rivalryCard(`${escHtml(a)} vs ${escHtml(b)}`, '', `<p class="text-sm text-slate-300">These two have never played each other in any league.</p>${rivalryNextHtml(a, b)}`);
    }
    const regular = seriesSummary(games.filter(g => g.weekNum < playoffStartWeek(g.league, g.season)));
    const playoffs = seriesSummary(games.filter(g => g.playoff));
    const stories = rivalryStorylines(a, b, games, s);
    const side = (name, wins, color, right) => `
        <div class="min-w-0 ${right ? 'text-right' : ''}">
            <p class="text-sm sm:text-base font-bold text-white break-words">${right ? '' : swatch(color) + ' '}${escHtml(name)}${right ? ' ' + swatch(color) : ''}</p>
            <p class="text-5xl sm:text-6xl font-extrabold text-white leading-tight">${wins}</p>
        </div>`;
    const cell = (label, value, sub = '') => `
        <div class="bg-slate-900 border border-slate-800 rounded-lg px-2 py-2 text-center">
            <p class="text-[11px] text-slate-400">${label}</p>
            <p class="font-bold text-white">${value}</p>
            ${sub ? `<p class="text-[11px] text-slate-500">${sub}</p>` : ''}
        </div>`;
    return `
        <div id="rivalry-hero" class="bg-cardbg border border-slate-700 rounded-xl p-4 sm:p-6 shadow-sm space-y-4">
            <div class="grid grid-cols-[1fr_auto_1fr] items-end gap-3">
                ${side(a, s.w, RIVAL_COLORS[0], false)}
                <p class="text-center text-xs text-slate-400 pb-2">${s.n} game${s.n === 1 ? '' : 's'}<br>since ${games[0].season}${s.t ? `<br>${s.t} tie${s.t === 1 ? '' : 's'}` : ''}</p>
                ${side(b, s.l, RIVAL_COLORS[1], true)}
            </div>
            <div class="flex gap-0.5 h-2.5" role="img" aria-label="${escHtml(`${a} won ${s.w}, ${b} won ${s.l}`)}">
                ${s.w ? `<span class="rounded-l" style="flex:${s.w};background:${RIVAL_COLORS[0]}"></span>` : ''}${s.t ? `<span class="bg-slate-500" style="flex:${s.t}"></span>` : ''}${s.l ? `<span class="rounded-r" style="flex:${s.l};background:${RIVAL_COLORS[1]}"></span>` : ''}
            </div>
            <div class="grid grid-cols-3 gap-2">
                ${cell('Regular season', regular.n ? fmtRecord(regular) : 'none')}
                ${cell('Playoffs', playoffs.n ? fmtRecord(playoffs) : 'never met')}
                ${cell('Average score', `${(s.pf / s.n).toFixed(1)} to ${(s.pa / s.n).toFixed(1)}`)}
            </div>
            ${stories.length ? `<div class="flex flex-wrap gap-1.5">${stories.map(x => `<span class="border border-slate-600 bg-slate-900 text-slate-200 text-[11px] font-semibold px-2.5 py-1 rounded-full">${escHtml(x)}</span>`).join('')}</div>` : ''}
            ${rivalryNextHtml(a, b)}
        </div>`;
}

function rivalryMomentsHtml(a, b, games, s) {
    const tile = (icon, label, value, detail) => `
        <div class="bg-cardbg border border-slate-700 rounded-xl p-3 sm:p-4 min-w-0">
            <p class="text-[11px] text-slate-400">${icon} ${escHtml(label)}</p>
            <p class="text-xl font-extrabold text-white">${value}</p>
            <p class="text-[11px] text-slate-400 break-words">${escHtml(detail)}</p>
        </div>`;
    const where = g => `${Math.max(g.mine, g.theirs).toFixed(2)} to ${Math.min(g.mine, g.theirs).toFixed(2)}, ${gameWhen(g)}, ${g.league}`;
    const big = (name, g) => g ? tile('🚜', `${name}'s biggest win`, `by ${Math.abs(g.margin).toFixed(2)}`, where(g)) : tile('🚜', `${name}'s biggest win`, 'none yet', 'Still waiting for the first one');
    return `
        <div id="rivalry-moments" class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            ${big(a, s.bigW)}
            ${big(b, s.bigL)}
            ${s.close ? tile('😰', 'Closest game', `${Math.abs(s.close.margin).toFixed(2)} pts`, `${s.close.res === 'W' ? a : b} won ${where(s.close)}`) : ''}
            ${tile('🔥', 'Longest win streaks', `${s.best.W} and ${s.best.L}`, `${a} ${s.best.W} in a row, ${b} ${s.best.L}`)}
        </div>`;
}

// --- Every meeting as a bar: up when A won, down when B won, as long as the margin ---
function rivalryChartHtml(a, b, games) {
    if (games.length < 3) return '';
    rivalryChartData = { a, b, games, pick: games.length - 1 };
    const key = (mark, text) => `<span class="inline-flex items-center gap-1.5">${mark}${escHtml(text)}</span>`;
    return rivalryCard('📊 Every meeting, by margin', 'Each bar is one game, oldest first, as long as the winning margin. Tap or slide across the bars to read them.', `
        <div class="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-300">
            ${key(swatch(RIVAL_COLORS[0]), `${a} won (up)`)}${key(swatch(RIVAL_COLORS[1]), `${b} won (down)`)}
            ${games.some(g => g.playoff) ? key('<span class="inline-block w-2 h-2 rounded-full bg-amber-300 shrink-0"></span>', 'playoff game') : ''}
            ${games.some(isAbandoned) ? '<span>faded: a team was abandoned that week</span>' : ''}
        </div>
        <div id="rivalry-chart"></div>
        <p id="rivalry-pick" class="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-slate-300" aria-live="polite"></p>`);
}

function drawRivalryChart() {
    const box = document.getElementById('rivalry-chart'), d = rivalryChartData;
    if (!box || !d) return;
    const W = Math.max(280, box.clientWidth), H = 220, L = 30, R = 6, T = 10, B = 22;
    const n = d.games.length, slot = (W - L - R) / n, barW = Math.max(1.5, Math.min(26, slot - (slot > 5 ? 2 : 1)));
    // The scale fits the real games: a 160-0 against an abandoned team would flatten the rest, so its bar is cut off
    const top = Math.max(20, ...d.games.filter(g => !isAbandoned(g)).map(g => Math.abs(g.margin)));
    const step = top > 120 ? 50 : top > 50 ? 25 : 10, max = Math.ceil(top / step) * step;
    const x = i => L + slot * (i + 0.5), y = v => T + (1 - (v + max) / (2 * max)) * (H - T - B);
    const grid = [];
    for (let v = -max; v <= max; v += step) grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${v ? '#334155' : '#64748b'}" stroke-width="1"/>${v % (step * 2) === 0 || max / step <= 3 ? `<text x="${L - 5}" y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#94a3b8">${Math.abs(v)}</text>` : ''}`);
    // One label per season, skipping any that would run into the one before it
    let lastLabel = -99;
    const years = d.games.map((g, i) => {
        if (i && d.games[i - 1].season === g.season) return '';
        const count = d.games.filter(o => o.season === g.season).length, cx = Math.max(L + 13, Math.min(W - R - 13, x(i + (count - 1) / 2)));
        if (cx - lastLabel < 32) return '';
        lastLabel = cx;
        return `<text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#94a3b8">${g.season}</text>`;
    });
    const bars = d.games.map((g, i) => {
        const up = g.margin >= 0, y0 = y(0), y1 = y(Math.max(-max, Math.min(max, g.margin))), r = Math.min(4, barW / 2, Math.abs(y1 - y0)), left = x(i) - barW / 2, s = up ? 1 : -1;
        const path = `M${left.toFixed(1)},${y0.toFixed(1)}V${(y1 + s * r).toFixed(1)}q0,${-s * r},${r},${-s * r}h${(barW - 2 * r).toFixed(1)}q${r},0,${r},${s * r}V${y0.toFixed(1)}Z`;
        const dot = g.playoff ? `<circle cx="${x(i).toFixed(1)}" cy="${y1.toFixed(1)}" r="4" fill="#fcd34d" stroke="#1e293b" stroke-width="2"/>` : '';
        return `<path d="${path}" fill="${up ? RIVAL_COLORS[0] : RIVAL_COLORS[1]}"${isAbandoned(g) ? ' opacity="0.35"' : ''}/>${dot}`;
    });
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="${escHtml(`Winning margin of all ${n} games between ${d.a} and ${d.b}. The game list below has every score.`)}" class="block max-w-full cursor-crosshair focus:outline-none" style="touch-action:pan-y">
        <rect id="rivalry-cursor" y="${T}" width="${Math.max(slot, 6).toFixed(1)}" height="${H - T - B}" fill="#94a3b8" opacity="0.22"/>${grid.join('')}${bars.join('')}${years.join('')}</svg>`;
    const svg = box.firstElementChild;
    const point = e => showRivalryGame(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - svg.getBoundingClientRect().left - L) / slot))));
    svg.addEventListener('pointermove', point);
    svg.addEventListener('pointerdown', point);
    svg.addEventListener('keydown', e => {
        const to = { ArrowLeft: d.pick - 1, ArrowRight: d.pick + 1, Home: 0, End: n - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        showRivalryGame(Math.max(0, Math.min(n - 1, to)));
    });
    d.cursorX = i => x(i) - Math.max(slot, 6) / 2;
    showRivalryGame(d.pick);
}

function showRivalryGame(i) {
    const d = rivalryChartData, g = d.games[i];
    d.pick = i;
    document.getElementById('rivalry-cursor').setAttribute('x', d.cursorX(i).toFixed(1));
    document.getElementById('rivalry-pick').innerHTML = `<strong class="text-white">${escHtml(gameWhen(g))}</strong>, ${escHtml(g.league)}${g.round ? ` <span class="text-amber-300 font-semibold">${escHtml(g.round)}</span>` : ''}<br>
        ${swatch(RIVAL_COLORS[0])} ${escHtml(d.a)} <strong class="text-white">${g.mine.toFixed(2)}</strong> &nbsp; ${swatch(RIVAL_COLORS[1])} ${escHtml(d.b)} <strong class="text-white">${g.theirs.toFixed(2)}</strong>
        <span class="text-slate-400">${g.res === 'T' ? 'tie' : `by ${Math.abs(g.margin).toFixed(2)}`}</span>`;
}

// One finished game as a row, winner in bold. tag: what goes in front ("Championship")
function rivalryGameRow(a, b, g, tag = '') {
    const side = (name, pts, won) => `<span class="${won ? 'font-bold text-white' : 'text-slate-400'}">${escHtml(name)} <span class="font-mono">${pts.toFixed(2)}</span></span>`;
    return `
        <div class="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs space-y-1">
            <p class="text-slate-400">${tag}${escHtml(gameWhen(g))}, ${escHtml(g.league)}</p>
            <p class="flex flex-wrap items-baseline justify-between gap-x-3">
                <span>${side(a, g.mine, g.res === 'W')} <span class="text-slate-600">to</span> ${side(b, g.theirs, g.res === 'L')}</span>
                <span class="text-slate-400">${g.res === 'T' ? 'tie' : `by ${Math.abs(g.margin).toFixed(2)}`}</span>
            </p>
        </div>`;
}

const roundChip = round => `<span class="inline-block mr-1.5 rounded px-1.5 font-semibold border ${round === 'Championship' ? 'bg-amber-500/15 border-amber-500/40 text-amber-200' : 'bg-slate-800 border-slate-600 text-slate-200'}">${round === 'Championship' ? '🏆 ' : ''}${escHtml(round)}</span>`;

function rivalryPlayoffsHtml(a, b, games) {
    const met = games.filter(g => g.playoff).reverse();
    const extra = seriesSummary(games.filter(g => !g.playoff && g.weekNum >= playoffStartWeek(g.league, g.season)));
    const also = extra.n ? ` ${extra.n === 1 ? 'One consolation game' : `${extra.n} consolation games`} between them ${extra.n === 1 ? 'is' : 'are'} left out here.` : '';
    return rivalryCard('🏆 Playoff meetings', met.length ? `${escHtml(seriesLead(a, b, seriesSummary(met)))} when it matters most.${also}` : '',
        met.length ? `<div id="rivalry-playoffs" class="space-y-2">${met.map(g => rivalryGameRow(a, b, g, roundChip(g.round))).join('')}</div>`
            : `<p class="text-sm text-slate-400">They have never met in a playoff bracket.${also}</p>`);
}

function rivalryBlowoutsHtml(a, b, games) {
    const top = games.filter(g => g.res !== 'T' && !isAbandoned(g)).sort((x, y) => Math.abs(y.margin) - Math.abs(x.margin)).slice(0, 5);
    return rivalryCard('🚜 Biggest blowouts', 'The five most lopsided games between them, whoever won. Games with an abandoned team are left out.',
        `<div id="rivalry-blowouts" class="space-y-2">${top.map(g => rivalryGameRow(a, b, g, g.round ? roundChip(g.round) : '')).join('') || '<p class="text-sm text-slate-400">None yet.</p>'}</div>`);
}

function rivalryLeaguesHtml(a, b, games) {
    const by = {};
    games.forEach(g => (by[g.league] = by[g.league] || []).push(g));
    const rows = Object.entries(by).map(([league, list]) => ({ league, ...seriesSummary(list) })).sort((x, y) => y.n - x.n);
    if (rows.length < 2) return '';
    return rivalryCard('🏟️ League by league', '', `<div id="rivalry-leagues" class="space-y-3">${rows.map(r => `
        <div class="space-y-1">
            <p class="flex justify-between gap-3 text-sm"><span class="font-semibold text-slate-200">${escHtml(r.league)}</span><span class="text-slate-400">${escHtml(seriesLead(a, b, r))}</span></p>
            <div class="flex gap-0.5 h-1.5">
                ${r.w ? `<span class="rounded-l" style="flex:${r.w};background:${RIVAL_COLORS[0]}"></span>` : ''}${r.t ? `<span class="bg-slate-500" style="flex:${r.t}"></span>` : ''}${r.l ? `<span class="rounded-r" style="flex:${r.l};background:${RIVAL_COLORS[1]}"></span>` : ''}
            </div>
        </div>`).join('')}</div>`);
}

function rivalryLogHtml(a, b, games) {
    return `
        <details class="bg-cardbg border border-slate-700 rounded-xl p-4 sm:p-6 shadow-sm">
            <summary class="font-bold text-white cursor-pointer">📜 Every game (${games.length})</summary>
            <div id="rivalry-log" class="space-y-2 pt-3">${[...games].reverse().map(g => rivalryGameRow(a, b, g, g.round ? roundChip(g.round) : '')).join('')}</div>
        </details>`;
}

// Every trade between the two, newest first, each with its grades, and who came out ahead overall
function renderRivalryTrades(a, b, all = false) {
    const box = document.getElementById('rivalry-trades');
    const trades = buildHubData().trades.filter(t => [a, b].every(o => t.sides.some(sd => sd.owner === o))).sort((x, y) => y.ts - x.ts);
    const shown = all ? trades : trades.slice(0, RIVALRY_TRADES_SHOWN);
    box.innerHTML = rivalryCard(`🤝 Every trade between them${trades.length ? ` (${trades.length})` : ''}`, '', !trades.length
        ? '<p class="text-sm text-slate-400">They have never made a trade with each other.</p>'
        : `<p id="rivalry-trade-tally" class="text-sm text-slate-300">Adding up who won...</p>
           <div class="space-y-4 divide-y divide-slate-700">${shown.map(t => { const g = hubTradeGrades(t); return tradeCardHtml(t.row, t.league, dealGradeHtml(g.deal) + outcomeGradeHtml(g.outcome)); }).join('')}</div>
           ${shown.length < trades.length ? `<button type="button" onclick="renderRivalryTrades(document.getElementById('h2h-mgr-1').value, document.getElementById('h2h-mgr-2').value, true)" class="w-full bg-slate-900 border border-slate-700 hover:border-accent rounded-lg px-3 py-2 text-xs font-semibold text-slate-200">Show all ${trades.length} trades</button>` : ''}`);
    if (trades.length) tallyRivalryTrades(a, b, trades);
}

// Grading takes a moment per trade on a phone, so this goes a few at a time
async function tallyRivalryTrades(a, b, trades) {
    const run = rivalryRun, won = { [a]: 0, [b]: 0 };
    let even = 0, open = 0;
    for (let i = 0; i < trades.length; i++) {
        if (i % 3 === 2) await new Promise(r => setTimeout(r));
        if (run !== rivalryRun) return;
        const h = tradeHeadlineGrade(hubTradeGrades(trades[i]));
        if (!h) { open++; continue; }
        const best = [...h.g.sides].sort((x, y) => y.margin - x.margin)[0];
        if (marginLetter(best.margin) === 'B') even++; else won[best.owner]++;
    }
    const parts = [`${escHtml(a)} won <strong class="text-white">${won[a]}</strong>`, `${escHtml(b)} won <strong class="text-white">${won[b]}</strong>`];
    if (even) parts.push(`<strong class="text-white">${even}</strong> even`);
    if (open) parts.push(`${open} not graded`);
    document.getElementById('rivalry-trade-tally').innerHTML = `${parts.join(' · ')} <span class="text-[11px] text-slate-500">(by how each trade played out, or by its values on the day when it's too early to tell)</span>`;
}
