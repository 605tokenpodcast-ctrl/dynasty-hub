// tabs/title-race.js: Title Race replay on the Playoff Odds tab: every team's title and playoff odds, week by week.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- PLAYOFF ODDS TAB: TITLE RACE REPLAY ---
const race = {
    data: null,      // the titleRace() on screen
    mode: 'title',   // 'title' or 'playoff' odds
    at: 0,           // the chosen point: 0 is before the season
    pick: '',        // a team tapped in the list, drawn on top in white
    playing: 0,      // animation frame of a replay that is running
    want: '',        // the season a link asked for, until it's on screen
    run: 0           // counts renders, so a slow one can't land on top of a newer one
};

// The league and season in a link (?tab=playoffs&league=&season=), for the next time the tab renders
function pickTitleRace(params) {
    pickOption('playoffs-league', params.get('league'));
    race.want = params.get('season') || matchupCurrentSeason();
}

// One league season's race: { league, season, owners, points: [{ week, label, playoff, title }], champ, ... }, or null
// when it can't be worked out (a Fleaflicker season in progress: the rest of its schedule isn't saved, and RSO leagues:
// they give their last playoff spots to the most points, which the simulation doesn't do).
// The math is titleRaceOdds in utils.js; this gathers its input from the games and the retraced bracket.
function titleRace(league, season, sims = RACE_SIMS) {
    const hub = buildHubData(), key = `${league}||${season}`, done = sims === RACE_SIMS ? (hub.races = hub.races || {}) : {};
    if (key in done) return done[key];
    const start = playoffStartWeek(league, season), st = hub.seasons[key];
    const games = matchupGames.filter(g => g.league === league && g.season === String(season));
    const regular = games.filter(g => g.week < start);
    const lastWeek = Math.max(0, ...regular.map(g => g.week));
    if (!st || lastWeek < start - 1 || isHistoryOnly(league)) return (done[key] = null);
    const owners = [...new Set(regular.flatMap(g => [g.o1, g.o2]))], num = o => owners.indexOf(o);
    const over = regular.every(isFinal);
    const row = g => ({ week: g.week, a: num(g.o1), b: num(g.o2), sa: g.s1, sb: g.s2, done: isFinal(g) });
    // Playoff rounds played so far, plus the pairings of the next one when the league has set them
    const bracket = st.bracket, rounds = [];
    if (over) {
        bracket.rounds.forEach(r => rounds.push({ week: r.week, name: r.name, pairs: r.games.map(g => [num(g.t1), num(g.t2)]), out: r.out.map(num) }));
        const next = games.filter(g => g.week >= start && !isFinal(g) && bracket.alive.includes(g.o1) && bracket.alive.includes(g.o2));
        const week = Math.min(...next.map(g => g.week));
        if (next.length) rounds.push({ week, name: playoffRoundName(bracket.alive.length), pairs: next.filter(g => g.week === week).map(g => [num(g.o1), num(g.o2)]), out: [] });
    }
    const points = titleRaceOdds({
        n: owners.length, spots: Math.min(playoffTeamCount(league, season), owners.length), median: hasMedianGame(league, season),
        regular: regular.map(row), later: games.filter(g => g.week >= start && isFinal(g) && num(g.o1) >= 0 && num(g.o2) >= 0).map(row),
        field: over ? bracket.field.map(num) : null, rounds
    }, sims);
    // The newest week of a live regular season shows the same numbers as the odds table above
    const sim = !over && points.length > 1 && String(season) === matchupCurrentSeason() ? simulateLeague(league) : null;
    if (sim) sim.rows.forEach(r => {
        const last = points[points.length - 1];
        last.playoff[num(r.owner)] = r.playoff;
        last.title[num(r.owner)] = r.champ;
    });
    points.forEach(p => {
        const round = rounds.find(r => r.week === p.week);
        p.short = !p.week ? 'Start' : round ? { Championship: 'Final', Semifinal: 'Semis', Quarterfinal: 'QF' }[round.name] || 'R1' : String(p.week);
        p.label = !p.week ? 'Before the season' : round ? `After the ${raceRoundWords(round.name)}` : `After Week ${p.week}`;
    });
    return (done[key] = { league, season, owners, points, regularWeeks: lastWeek, over, champ: bracket.alive.length === 1 && over ? bracket.alive[0] : '', rounds });
}

// The points on screen: playoff odds are settled once the regular season is, so that chart stops there
const racePoints = () => race.data.points.filter(p => race.mode === 'title' || p.week <= race.data.regularWeeks);
const raceOdds = (point, owner) => point[race.mode][race.data.owners.indexOf(owner)];

// Three teams get a color, and keep it whatever is on screen: the champion and the two best chances that fell short
// (the three favorites while the season is on)
function raceStars(r) {
    const best = i => r.champ ? Math.max(...r.points.slice(1).map(p => p.title[i])) : r.points[r.points.length - 1].title[i];
    const peak = i => Math.max(...r.points.map(p => p.title[i]));
    return r.owners.map((owner, i) => ({ owner, champ: owner === r.champ, best: best(i), peak: peak(i) }))
        .sort((a, b) => b.champ - a.champ || b.best - a.best || b.peak - a.peak).slice(0, RACE_COLORS.length).map(x => x.owner);
}

function raceColor(owner) {
    if (owner === race.pick) return '#f8fafc';
    const i = race.data.stars.indexOf(owner);
    return i < 0 ? '' : RACE_COLORS[i];
}

// How a team's season ended: 'missed the playoffs', 'lost in the semifinals', ... or '' while it's still alive
function raceExit(r, owner) {
    if (!r.over || owner === r.champ) return '';
    const i = r.owners.indexOf(owner);
    if (r.points.find(p => p.week === r.regularWeeks).playoff[i] === 0) return 'missed the playoffs';
    const round = r.rounds.find(x => x.out.includes(i));
    if (!round) return '';
    return round.name === 'Championship' ? 'lost the championship' : `lost in the ${raceRoundWords(round.name)}`;
}
const raceRoundWords = name => ({ Championship: 'championship', Semifinal: 'semifinals', Quarterfinal: 'quarterfinals' }[name] || 'first round');

// The stories of a race, as up to three sentences: [{ icon, owner, at (point to jump to), text }]
function raceStories(r, mode) {
    const pts = r.points.filter(p => mode === 'title' || p.week <= r.regularWeeks), last = pts.length - 1;
    if (last < 2) return [];
    const odds = (o, k) => pts[k][mode][r.owners.indexOf(o)], when = k => pts[k].label.replace(/^A/, 'a'), name = o => `<strong class="text-white">${escHtml(o)}</strong>`;
    // The lowest or highest point of a team between two points: { at, v }
    const extreme = (o, sign, from, to) => { let at = from; for (let k = from; k <= to; k++) if (sign * odds(o, k) > sign * odds(o, at)) at = k; return { at, v: odds(o, at) }; };
    const most = (list, score) => list.map(x => ({ ...x, score: score(x) })).sort((a, b) => b.score - a.score)[0];
    // The biggest move in one week. The championship itself is left out: it always settles things
    const swing = sign => {
        const moves = [];
        for (let k = 2; k <= (r.champ && mode === 'title' ? last - 1 : last); k++) r.owners.forEach(owner => moves.push({ owner, at: k, from: odds(owner, k - 1), to: odds(owner, k) }));
        return most(moves, m => sign ? sign * (m.to - m.from) : Math.abs(m.to - m.from));
    };
    const inWeek = k => { const p = pts[k], round = r.rounds.find(x => x.week === p.week); return round ? `in the ${raceRoundWords(round.name)}` : `in Week ${p.week}`; };
    const rounds = r.rounds.filter(x => x.out.length).length, out = [];

    if (mode === 'title' && r.champ) {
        const low = extreme(r.champ, -1, 1, last - 1), weeks = last - rounds;
        const led = pts.slice(1, weeks + 1).filter(p => p.title[r.owners.indexOf(r.champ)] === Math.max(...p.title)).length;
        out.push({ icon: '🏆', owner: r.champ, at: low.at, text: low.v < 1 / r.owners.length
            ? `${name(r.champ)} won it all after being down to ${pct(low.v)} ${when(low.at)}.`
            : led > weeks / 4 ? `${name(r.champ)} won it all, with the best odds after ${led} of the ${weeks} weeks.`
                : `${name(r.champ)} won it all ${led ? `after having the best odds in just ${led} of the ${weeks} weeks` : 'without having the best odds after a single regular season week'}.` });
        const short = most(r.owners.filter(o => o !== r.champ).map(owner => ({ owner, ...extreme(owner, 1, 1, weeks) })), x => x.v);
        out.push({ icon: '💔', owner: short.owner, at: short.at, text: `${name(short.owner)} had the best chance that fell short: ${pct(short.v)} ${when(short.at)}, then ${raceExit(r, short.owner)}.` });
        const fall = swing(-1), jump = swing(1), m = fall.owner === short.owner ? jump : fall;
        if (m.score > 0) out.push({ icon: m === fall ? '📉' : '📈', owner: m.owner, at: m.at, text: `${m === fall ? 'Hardest fall' : 'Biggest jump'}: ${name(m.owner)} went from ${pct(m.from)} to ${pct(m.to)} ${inWeek(m.at)}.` });
        return out;
    }
    if (mode === 'playoff' && r.over) {
        const made = o => odds(o, last) === 1;
        const back = most(r.owners.filter(made).map(owner => ({ owner, ...extreme(owner, -1, 1, last - 1) })), x => -x.v);
        if (back) out.push({ icon: '🚀', owner: back.owner, at: back.at, text: `${name(back.owner)} made the playoffs after being down to ${pct(back.v)} ${when(back.at)}.` });
        const flop = most(r.owners.filter(o => !made(o)).map(owner => ({ owner, ...extreme(owner, 1, 1, last - 1) })), x => x.v);
        if (flop) out.push({ icon: '📉', owner: flop.owner, at: flop.at, text: `${name(flop.owner)} missed the playoffs after being up to ${pct(flop.v)} ${when(flop.at)}.` });
    } else {
        const now = r.owners.map(owner => ({ owner, v: odds(owner, last) })), top = most(now, x => x.v);
        const low = extreme(top.owner, -1, 1, last);
        if (mode === 'title') out.push({ icon: '👑', owner: top.owner, at: low.at, text: `${name(top.owner)} is the favorite right now at ${pct(top.v)}${top.v - low.v > 0.01 ? `, up from ${pct(low.v)} ${when(low.at)}` : ''}.` });
        const rise = most(now.map(x => ({ ...x, low: extreme(x.owner, -1, 1, last) })), x => x.v - x.low.v);
        if (rise.score > 0.01 && (mode !== 'title' || rise.owner !== top.owner)) out.push({ icon: '📈', owner: rise.owner, at: rise.low.at, text: `${name(rise.owner)} has climbed the most: from ${pct(rise.low.v)} ${when(rise.low.at)} to ${pct(rise.v)} now.` });
        const highs = now.map(x => ({ ...x, high: extreme(x.owner, 1, 1, last) }));
        const gone = r.over && most(highs.filter(x => x.v === 0), x => x.high.v), drop = most(highs, x => x.high.v - x.v);
        if (gone) out.push({ icon: '💔', owner: gone.owner, at: gone.high.at, text: `${name(gone.owner)} was up to ${pct(gone.high.v)} ${when(gone.high.at)} and is out now.` });
        else if (drop.score > 0.01 && drop.owner !== top.owner) out.push({ icon: '📉', owner: drop.owner, at: drop.high.at, text: `${name(drop.owner)} has dropped the most: from ${pct(drop.high.v)} ${when(drop.high.at)} to ${pct(drop.v)} now.` });
    }
    if (mode === 'playoff') {
        const m = swing(0);
        if (m && m.score > 0) out.push({ icon: '🎢', owner: m.owner, at: m.at, text: `Biggest swing in one week: ${name(m.owner)}, ${pct(m.from)} to ${pct(m.to)} ${inWeek(m.at)}.` });
    }
    return out;
}

// Teams at a point, best odds first. Ties (everyone at 0%) go to whoever had the better odds more recently,
// so teams that are out stand in the order they fell
function raceOrder(k) {
    const pts = racePoints();
    return race.data.owners.map((owner, i) => ({ owner, i })).sort((a, b) => {
        for (let j = k; j >= 0; j--) { const d = pts[j][race.mode][b.i] - pts[j][race.mode][a.i]; if (d) return d; }
        return a.i - b.i;
    }).map(x => x.owner);
}

// Opens one season's race (from the champions on the offseason home page)
function goToRace(league, season) {
    pickOption('playoffs-league', league);
    race.want = String(season);
    switchTab('playoffs');
    spotlight(document.getElementById('title-race'));
}

// Fills the card for the league picked at the top of the tab. The simulations take a moment, so they run after the
// page has had a chance to show the rest.
function renderTitleRace() {
    const box = document.getElementById('title-race'), league = document.getElementById('playoffs-league').value;
    const run = ++race.run;
    stopRace();
    const sel = document.getElementById('race-season'), keep = race.want || (sel && sel.value) || '';
    race.want = '';
    const seasons = [...new Set(matchupGames.filter(g => g.league === league && isFinal(g)).map(g => g.season))].sort().reverse();
    if (!seasons.length) { box.innerHTML = ''; race.data = null; return; }
    const pick = seasons.includes(keep) ? keep : seasons[0];
    box.innerHTML = `
        <div class="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
            <div>
                <h3 class="text-xl font-bold">🏁 Title Race replay</h3>
                <p class="text-slate-400 text-sm">Every team's odds, week by week, using only what was known at the time. Tap a team or a story to follow it on the chart.</p>
            </div>
            <div class="flex flex-wrap gap-2 items-center">
                <select id="race-season" aria-label="Season" onchange="renderTitleRace()" class="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm font-bold text-accent focus:outline-none focus:border-accent">${seasons.map(s => `<option value="${escHtml(s)}"${s === pick ? ' selected' : ''}>${escHtml(s)} Season</option>`).join('')}</select>
                <div id="race-modes" class="inline-flex gap-1 bg-slate-900 p-1 rounded-lg border border-slate-700 text-xs"></div>
            </div>
        </div>
        <div id="race-body"><p class="bg-cardbg border border-slate-700 rounded-xl p-5 text-sm text-slate-400">Playing out the season a few thousand times...</p></div>`;
    if (currentActiveTab === 'playoffs') updateUrlParams();
    setTimeout(() => {
        if (run !== race.run) return;
        race.data = titleRace(league, Number(pick));
        race.pick = '';
        if (race.data) race.data.stars = race.data.stars || raceStars(race.data);
        setRaceMode(race.mode);
    }, 30);
}

function setRaceMode(mode) {
    const body = document.getElementById('race-body'), r = race.data;
    stopRace();
    race.mode = mode;
    if (!r) {
        document.getElementById('race-modes').innerHTML = '';
        body.innerHTML = '<p class="bg-cardbg border border-slate-700 rounded-xl p-5 text-sm text-slate-400">The rest of this season\'s schedule isn\'t in the data yet, so its odds can\'t be worked out. Pick an earlier season to see how that race went.</p>';
        return;
    }
    document.getElementById('race-modes').innerHTML = [['title', '🏆 Title'], ['playoff', '🎟️ Playoff']].map(([m, label]) =>
        `<button type="button" onclick="setRaceMode('${m}')" aria-pressed="${m === mode}" class="px-3 py-1.5 rounded font-medium transition ${m === mode ? 'bg-accent text-white' : 'text-slate-300 hover:bg-slate-800'}">${label} odds</button>`).join('');
    race.at = racePoints().length - 1;
    const stories = raceStories(r, mode);
    body.innerHTML = `
        ${stories.length ? `<div id="race-stories" class="grid grid-cols-1 ${stories.length > 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3 pb-4">${stories.map((x, i) => `
            <button type="button" onclick="showRaceStory(${i})" class="text-left bg-cardbg border border-slate-700 hover:border-accent rounded-xl p-3 text-sm text-slate-300 flex gap-2 transition"><span aria-hidden="true">${x.icon}</span><span>${x.text}</span></button>`).join('')}</div>` : ''}
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
            <div id="race-card" class="lg:col-span-2 bg-cardbg border border-slate-700 rounded-xl p-4 space-y-3 min-w-0">
                <div id="race-legend" class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-200"></div>
                <div id="race-chart" class="min-w-0"></div>
                <div class="flex items-center gap-3">
                    <button type="button" id="race-play" onclick="toggleRacePlay()" class="shrink-0 w-24 bg-accent hover:opacity-90 text-white rounded-lg px-3 py-2 text-xs font-bold transition"></button>
                    <input type="range" id="race-slider" min="0" max="${race.at}" value="${race.at}" oninput="scrubRace(+this.value)" aria-label="Week" class="flex-1 min-w-0 h-6 cursor-pointer" style="accent-color:#3b82f6">
                </div>
            </div>
            <div class="bg-cardbg border border-slate-700 rounded-xl p-4 space-y-2 min-w-0">
                <div class="flex justify-between items-baseline gap-3">
                    <h4 id="race-when" class="font-bold text-white"></h4>
                    <p class="text-[11px] text-slate-400">${mode === 'title' ? 'Title' : 'Playoff'} odds, change</p>
                </div>
                <div id="race-list"></div>
            </div>
        </div>
        <p class="text-[11px] text-slate-500 pt-4">${RACE_SIMS.toLocaleString()} simulated seasons behind every week, from the scores so far and the real schedule and bracket still to come. Everyone starts equal, and the odds don't know about injuries, trades or lineups.</p>`;
    drawTitleRace();
}

redrawOnResize('playoffs', () => drawTitleRace());
function drawTitleRace() {
    const box = document.getElementById('race-chart'), r = race.data;
    if (!box || !r) return;
    const pts = racePoints(), last = pts.length - 1, W = Math.max(280, box.clientWidth), small = W < 560;
    const H = small ? 240 : 320, L = 34, R = 14, T = 10, B = 22;
    // The scale goes to 100%, or in a title race still being run just far enough for the best odds so far
    const best = Math.max(...pts.flatMap(p => p[race.mode])), top = Math.min(1, Math.max(0.5, Math.ceil(best * 4 + 0.1) / 4));
    const x = k => L + (W - L - R) * k / Math.max(1, last), y = v => T + (1 - v / top) * (H - T - B);
    const grid = [0, 0.25, 0.5, 0.75, 1].filter(v => v <= top).map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#334155" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 3.5}" text-anchor="end" font-size="10" fill="#94a3b8">${v * 100}%</text>`).join('');
    // The playoffs get a light band and are always labeled; the week numbers fill in where there is room
    const start = pts.findIndex(p => p.week >= r.regularWeeks), rounds = last - start;
    const band = race.mode === 'title' && r.over && rounds > 0 ? `<rect x="${x(start)}" y="${T}" width="${x(last) - x(start)}" height="${H - T - B}" fill="#94a3b8" opacity="0.08"/>${rounds > 1 ? `<text x="${(x(start) + x(last)) / 2}" y="${T + 12}" text-anchor="middle" font-size="10" fill="#94a3b8">Playoffs</text>` : ''}` : '';
    const text = k => small && pts[k].short === 'Final' ? '🏆' : small && pts[k].short === 'Semis' ? 'SF' : pts[k].short;
    const taken = [], labels = [];
    [0, ...pts.map((_, k) => k).filter(k => k > start).reverse(), start, ...pts.map((_, k) => k).slice(1)].forEach(k => {
        if (k < 0 || k > last) return;
        const half = text(k).length * 3 + 2;
        if (taken.some(([a, b]) => x(k) - half < b && x(k) + half > a)) return;
        taken.push([x(k) - half, x(k) + half]);
        labels.push(`<text x="${x(k).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#94a3b8">${text(k)}</text>`);
    });
    // Colored teams go on top of the gray ones, and a tapped team on top of them all
    const rank = o => o === race.pick ? 9 : raceColor(o) ? 5 - r.stars.indexOf(o) : 0;
    const lines = [...r.owners].sort((a, b) => rank(a) - rank(b)).map(o =>
        `<path d="M${pts.map((p, k) => `${x(k).toFixed(1)},${y(raceOdds(p, o)).toFixed(1)}`).join('L')}" fill="none" stroke="${raceColor(o) || '#64748b'}" stroke-width="${o === race.pick ? 3 : raceColor(o) ? 2 : 1.25}" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
    const marked = [...new Set([...r.stars].reverse().concat(race.pick || []))];
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escHtml(`${race.mode === 'title' ? 'Title' : 'Playoff'} odds of every team in ${r.league} after each week of ${r.season}. The list has the numbers for the week picked with the slider.`)}" class="block max-w-full cursor-crosshair" style="touch-action:pan-y">
        <defs><clipPath id="race-past"><rect x="0" y="0" height="${H}"/></clipPath></defs>
        ${band}${grid}${labels.join('')}
        <g id="race-future" opacity="0.28">${lines}</g><g clip-path="url(#race-past)">${lines}</g>
        <line id="race-cursor" y1="${T}" y2="${H - B}" stroke="#cbd5e1" stroke-width="1"/>
        ${marked.map(o => `<circle data-team="${escHtml(o)}" r="5" fill="${raceColor(o)}" stroke="#1e293b" stroke-width="2"/>`).join('')}</svg>`;
    const svg = box.firstElementChild, dots = [...svg.querySelectorAll('circle')];
    // Puts the cursor anywhere along the season; between two weeks while the replay runs
    race.moveTo = at => {
        const k = Math.min(last, Math.floor(at)), part = at - k;
        svg.querySelector('#race-past rect').setAttribute('width', (x(at) + (at >= last ? R : 0)).toFixed(1));
        ['x1', 'x2'].forEach(a => svg.querySelector('#race-cursor').setAttribute(a, x(at).toFixed(1)));
        dots.forEach((dot, i) => {
            const v = raceOdds(pts[k], marked[i]), next = k < last ? raceOdds(pts[k + 1], marked[i]) : v;
            dot.setAttribute('cx', x(at).toFixed(1));
            dot.setAttribute('cy', y(v + (next - v) * part).toFixed(1));
        });
    };
    const point = e => scrubRace(Math.max(0, Math.min(last, Math.round((e.clientX - svg.getBoundingClientRect().left - L) / ((W - L - R) / Math.max(1, last))))));
    svg.addEventListener('pointerdown', point);
    svg.addEventListener('pointermove', e => { if (!race.playing && (e.pointerType !== 'mouse' || e.buttons)) point(e); });
    document.getElementById('race-legend').innerHTML = [...new Set([...r.stars, race.pick].filter(Boolean))].map(o => `<span class="inline-flex items-center gap-1.5">${raceDot(o)}${escHtml(o)}${o === r.champ ? ' 🏆' : ''}</span>`).join('')
        + `<span class="inline-flex items-center gap-1.5 text-slate-400"><span class="w-4 h-px bg-slate-500"></span>everyone else</span>`;
    showRaceWeek(race.at);
}

const raceDot = o => `<span class="inline-block w-2.5 h-2.5 rounded-full shrink-0" style="background:${raceColor(o) || '#64748b'}"></span>`;

// Moves the chart, slider and list to a point. While the replay runs it only refreshes the list.
function showRaceWeek(k) {
    const r = race.data, pts = racePoints(), p = pts[k], list = document.getElementById('race-list');
    race.at = k;
    if (!race.playing) race.moveTo(k);
    const slider = document.getElementById('race-slider');
    slider.value = k;
    slider.setAttribute('aria-valuetext', p.label);
    document.getElementById('race-when').textContent = p.label;
    document.getElementById('race-play').textContent = race.playing ? '⏸\uFE0E Pause' : k >= pts.length - 1 ? '▶\uFE0E Replay' : '▶\uFE0E Play';
    const settled = r.over && p.week >= r.regularWeeks; // from here on 0% means out for good
    const before = new Map([...list.children].map(row => [row.dataset.owner, row.offsetTop]));
    raceOrder(k).forEach(o => {
        let row = [...list.children].find(e => e.dataset.owner === o);
        if (!row) {
            row = document.createElement('button');
            row.type = 'button';
            row.dataset.owner = o;
            row.className = 'w-full flex items-center gap-2 rounded px-1 py-1.5 text-sm text-left hover:bg-slate-700/60';
            row.innerHTML = `<span data-dot class="flex"></span><span data-name class="w-32 lg:w-28 xl:w-32 truncate"></span><span class="flex-1 min-w-0 h-2 rounded bg-slate-900"><span data-bar class="block h-2 rounded transition-all duration-300"></span></span><span data-odds class="w-11 text-right font-mono text-xs"></span><span data-change class="w-9 text-right text-[11px]"></span>`;
            row.onclick = () => pickRaceTeam(o);
        }
        const odds = raceOdds(p, o), move = k ? Math.round(100 * (odds - raceOdds(pts[k - 1], o))) : 0, out = settled && odds === 0;
        const set = (part, html) => { row.querySelector(`[data-${part}]`).innerHTML = html; };
        set('dot', raceDot(o));
        set('name', `${escHtml(o)}${o === r.champ && k === pts.length - 1 && race.mode === 'title' ? ' 🏆' : ''}`);
        row.querySelector('[data-name]').className = `w-32 lg:w-28 xl:w-32 truncate ${out ? 'text-slate-500' : raceColor(o) ? 'font-bold text-white' : 'text-slate-200'}`;
        Object.assign(row.querySelector('[data-bar]').style, { width: `${(100 * odds).toFixed(1)}%`, background: raceColor(o) || '#64748b' });
        set('odds', out ? '<span class="text-slate-500">out</span>' : settled && race.mode === 'playoff' ? '<span class="text-emerald-300">in</span>' : `<span class="text-white">${pct(odds)}</span>`);
        set('change', !move ? '' : move > 0 ? `<span class="text-emerald-300">▲${move}</span>` : `<span class="text-rose-300">▼${-move}</span>`);
        row.setAttribute('aria-pressed', o === race.pick);
        row.title = raceExit(r, o);
        list.appendChild(row); // in order
    });
    // Teams that changed places slide to their new spot
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) [...list.children].forEach(row => {
        const from = before.get(row.dataset.owner);
        if (from !== undefined && from !== row.offsetTop) row.animate([{ transform: `translateY(${from - row.offsetTop}px)` }, { transform: 'none' }], { duration: 300, easing: 'ease-out' });
    });
}

// The slider, or a finger on the chart, takes over from a running replay
function scrubRace(k) {
    stopRace();
    showRaceWeek(k);
}

function pickRaceTeam(owner) {
    race.pick = race.pick === owner ? '' : owner;
    drawTitleRace();
}

// A story: follow its team, from the week it is about
function showRaceStory(i) {
    const story = raceStories(race.data, race.mode)[i];
    stopRace();
    race.pick = race.data.stars.includes(story.owner) ? '' : story.owner;
    race.at = story.at;
    drawTitleRace();
    const box = document.getElementById('race-chart').getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight) spotlight(document.getElementById('race-card'));
}

function toggleRacePlay() {
    if (race.playing) return stopRace();
    const last = racePoints().length - 1, from = race.at >= last ? 0 : race.at, steps = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let began = 0;
    const frame = now => {
        began = began || now;
        const at = Math.min(last, from + (now - began) / RACE_STEP_MS);
        race.moveTo(steps ? Math.floor(at) : at);
        if (Math.floor(at) !== race.at) showRaceWeek(Math.floor(at));
        if (at >= last) stopRace();
        else race.playing = requestAnimationFrame(frame);
    };
    race.playing = requestAnimationFrame(frame);
    document.getElementById('race-future').setAttribute('opacity', 0); // no spoilers
    showRaceWeek(from);
}

function stopRace() {
    if (!race.playing) return;
    cancelAnimationFrame(race.playing);
    race.playing = 0;
    document.getElementById('race-future').setAttribute('opacity', 0.28);
    showRaceWeek(race.at);
}
