// tabs/title-race.js: the title race on the Playoff Odds page: every team's title and playoff odds after each week of a season,
// as a chart that can be played back, the list behind it and what stands out.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

const RACE_GRAY = '#64748b'; // every team without a color of its own
const race = {
    data: null,      // the titleRace() on screen
    mode: 'title',   // 'title' or 'playoff' odds
    at: 0,           // the point on screen: 0 is before the season
    kept: 0,         // the point someone picked, which comes back after pointing at others with a mouse
    pick: '',        // a team picked in the list, drawn on top in white
    playing: 0,      // animation frame of a replay that is running
    want: '',        // the season a link asked for, until it's on screen
    run: 0           // counts renders, so a slow one can't land on top of a newer one
};

// The league and season in a link (?tab=playoffs&league=&season=), for the next time the page renders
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
    const games = matchupGames.filter(g => g.league === league && g.season === String(season) && matchupCounts(g));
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
    // The newest week of a live regular season shows the same numbers as the table above
    const sim = !over && points.length > 1 && String(season) === matchupCurrentSeason() ? simulateLeague(league) : null;
    if (sim) sim.rows.forEach(r => {
        const last = points[points.length - 1];
        last.playoff[num(r.owner)] = r.playoff;
        last.title[num(r.owner)] = r.champ;
    });
    points.forEach(p => {
        const round = rounds.find(r => r.week === p.week);
        p.short = !p.week ? 'Start' : round ? { Championship: 'Final', Semifinal: 'Semis', Quarterfinal: 'QF' }[round.name] || 'R1' : String(p.week);
        p.label = !p.week ? 'Before the season' : round ? `After the ${roundWords(round.name)}` : `After Week ${p.week}`;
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
    return owner === race.pick ? '#f8fafc' : RACE_COLORS[race.data.stars.indexOf(owner)] || '';
}

// How a team's season ended: 'won the title', 'missed the playoffs', 'lost in the semifinals', or '' while it's still alive
function raceExit(r, owner) {
    if (!r.over) return '';
    if (owner === r.champ) return 'won the title';
    const i = r.owners.indexOf(owner), round = r.rounds.find(x => x.out.includes(i));
    if (r.points.find(p => p.week === r.regularWeeks).playoff[i] === 0) return 'missed the playoffs';
    return round ? `lost in the ${roundWords(round.name)}` : '';
}

// What stands out in a race, up to three things: [{ title, owner, at (the point to jump to), text }]
function raceStories(r, mode) {
    const pts = r.points.filter(p => mode === 'title' || p.week <= r.regularWeeks), last = pts.length - 1;
    if (last < 2) return [];
    const odds = (o, k) => pts[k][mode][r.owners.indexOf(o)], when = k => pts[k].label.replace(/^A/, 'a').replace('Week ', 'Week\u00a0'), name = o => `<strong class="text-white">${escHtml(o)}</strong>`;
    // The lowest or highest point of a team between two points: { at, v }
    const extreme = (o, sign, from, to) => { let at = from; for (let k = from; k <= to; k++) if (sign * odds(o, k) > sign * odds(o, at)) at = k; return { at, v: odds(o, at) }; };
    const most = (list, score) => list.map(x => ({ ...x, score: score(x) })).sort((a, b) => b.score - a.score)[0];
    // The biggest move in one week. The final itself is left out: it always settles things
    const swing = sign => {
        const moves = [];
        for (let k = 2; k <= (r.champ && mode === 'title' ? last - 1 : last); k++) r.owners.forEach(owner => moves.push({ owner, at: k, from: odds(owner, k - 1), to: odds(owner, k) }));
        return most(moves, m => sign ? sign * (m.to - m.from) : Math.abs(m.to - m.from));
    };
    const inWeek = k => { const p = pts[k], round = r.rounds.find(x => x.week === p.week); return round ? `in the ${roundWords(round.name)}` : `in Week\u00a0${p.week}`; };
    const rounds = r.rounds.filter(x => x.out.length).length, out = [];
    const add = (title, owner, at, text) => out.push({ title, owner, at, text: `${name(owner)} ${text}` });
    const move = (title, m) => add(title, m.owner, m.at, `went from ${pct(m.from)} to ${pct(m.to)} ${inWeek(m.at)}.`);

    if (mode === 'title' && r.champ) {
        const low = extreme(r.champ, -1, 1, last - 1), weeks = last - rounds;
        const led = pts.slice(1, weeks + 1).filter(p => p.title[r.owners.indexOf(r.champ)] === Math.max(...p.title)).length;
        add('The champion', r.champ, low.at, low.v < 1 / r.owners.length ? `was down to ${pct(low.v)} ${when(low.at)}, and won it all.`
            : led ? `had the best odds after ${led > weeks / 4 ? '' : 'only '}${led} of the ${weeks} weeks, and won it all.` : 'never had the best odds in the regular season, and won it all.');
        const short = most(r.owners.filter(o => o !== r.champ).map(owner => ({ owner, ...extreme(owner, 1, 1, weeks) })), x => x.v);
        add('Best chance that fell short', short.owner, short.at, `was up to ${pct(short.v)} ${when(short.at)}, then ${raceExit(r, short.owner)}.`);
        const fall = swing(-1), jump = swing(1), m = fall.owner === short.owner ? jump : fall;
        if (m.score > 0) move(m === fall ? 'Hardest fall' : 'Biggest jump', m);
        return out;
    }
    if (mode === 'playoff' && r.over) {
        const made = o => odds(o, last) === 1;
        const back = most(r.owners.filter(made).map(owner => ({ owner, ...extreme(owner, -1, 1, last - 1) })), x => -x.v);
        if (back) add('Best comeback', back.owner, back.at, `was down to ${pct(back.v)} ${when(back.at)}, and made the playoffs.`);
        const flop = most(r.owners.filter(o => !made(o)).map(owner => ({ owner, ...extreme(owner, 1, 1, last - 1) })), x => x.v);
        if (flop) add('Biggest collapse', flop.owner, flop.at, `was up to ${pct(flop.v)} ${when(flop.at)}, and missed the playoffs.`);
    } else {
        const now = r.owners.map(owner => ({ owner, v: odds(owner, last) })), top = most(now, x => x.v);
        const low = extreme(top.owner, -1, 1, last);
        if (mode === 'title') add('The favorite', top.owner, low.at, `leads with ${pct(top.v)}${top.v - low.v > 0.01 ? `, up from ${pct(low.v)} ${when(low.at)}` : ''}.`);
        const rise = most(now.map(x => ({ ...x, low: extreme(x.owner, -1, 1, last) })), x => x.v - x.low.v);
        if (rise.score > 0.01 && (mode !== 'title' || rise.owner !== top.owner)) add('Climbed the most', rise.owner, rise.low.at, `went from ${pct(rise.low.v)} ${when(rise.low.at)} to ${pct(rise.v)} now.`);
        const highs = now.map(x => ({ ...x, high: extreme(x.owner, 1, 1, last) }));
        const gone = r.over && most(highs.filter(x => x.v === 0), x => x.high.v), drop = most(highs, x => x.high.v - x.v);
        if (gone) add('Best chance that is gone', gone.owner, gone.high.at, `was up to ${pct(gone.high.v)} ${when(gone.high.at)}, and is out.`);
        else if (drop.score > 0.01 && drop.owner !== top.owner) add('Dropped the most', drop.owner, drop.high.at, `went from ${pct(drop.high.v)} ${when(drop.high.at)} to ${pct(drop.v)} now.`);
    }
    if (mode === 'playoff') {
        const m = swing(0);
        if (m && m.score > 0) move('Biggest swing in one week', m);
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

// Opens the page on one season (from the champions on the offseason home page)
function goToRace(league, season) {
    pickOption('playoffs-league', league);
    race.want = String(season);
    switchTab('playoffs');
    window.scrollTo(0, 0);
}

// The simulations take a moment, so they run after the rest of the page is on screen. Until then the section is a
// screen high, so that a link to it can scroll there
function renderTitleRace(league, season) {
    const box = document.getElementById('title-race'), run = ++race.run;
    stopRace();
    race.data = null;
    box.classList.add('min-h-screen');
    box.innerHTML = '<p class="note" role="status">Playing out the season.</p>';
    setTimeout(() => {
        if (run !== race.run) return;
        const r = titleRace(league, Number(season)), st = seasonOf(league, season), left = document.getElementById('title-odds');
        box.classList.remove('min-h-screen');
        if (!r || r.points.length < 2) { box.innerHTML = ''; return; } // nothing to look back on yet
        r.stars = r.stars || raceStars(r);
        race.data = r;
        const me = chatStore('chatWho'); // whoever this device belongs to stands out from the start
        race.pick = r.owners.includes(me) && !r.stars.includes(me) ? me : '';
        if (left) left.innerHTML = titleOddsHtml(st, o => r.points[r.points.length - 1].title[r.owners.indexOf(o)]);
        box.innerHTML = `
            <div class="section-head">
                <div>
                    <h2 class="section-title">Title race</h2>
                    <p class="section-sub">Every team's odds after each week, from what was known at the time. Pick a story or a team to follow it on the chart.</p>
                </div>
                <div id="race-modes" role="group" aria-label="Which odds" class="seg w-full sm:w-auto">
                    <button type="button" data-value="title" onclick="setRaceMode('title')">Title odds</button>
                    <button type="button" data-value="playoff" onclick="setRaceMode('playoff')">Playoff odds</button>
                </div>
            </div>
            <div id="race-body" class="space-y-4"></div>`;
        setRaceMode(race.mode);
    }, 30);
}

function setRaceMode(mode) {
    const r = race.data, stories = raceStories(r, mode);
    stopRace();
    race.mode = mode;
    race.at = race.kept = racePoints().length - 1;
    pickSegment('race-modes', mode);
    document.getElementById('race-body').innerHTML = `
        ${stories.length ? `<div id="race-stories" class="grid grid-cols-1 gap-3 ${stories.length > 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}">${stories.map((x, i) => `
            <button type="button" onclick="showRaceStory(${i})" class="card card-link flex flex-col px-4 py-3 text-left">
                <span class="eyebrow">${x.title}</span><span class="mt-1 text-sm leading-relaxed text-slate-300">${x.text}</span>
            </button>`).join('')}</div>` : ''}
        <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_max(20.5rem,33%)]">
            <div id="race-card" class="card card-pad min-w-0 space-y-3">
                <div id="race-legend" class="flex flex-wrap gap-x-4 gap-y-1.5 text-sm"></div>
                <div id="race-chart" class="min-w-0"></div>
                <div class="flex items-center gap-4">
                    <button type="button" id="race-play" onclick="toggleRacePlay()" class="btn w-28 shrink-0"></button>
                    <input type="range" id="race-slider" min="0" max="${race.at}" value="${race.at}" oninput="scrubRace(+this.value)" aria-label="Week" class="h-11 min-w-0 flex-1 cursor-pointer accent-accent">
                </div>
            </div>
            <div class="card card-pad min-w-0">
                <div class="flex items-baseline justify-between gap-3">
                    <h3 id="race-when" class="card-title"></h3>
                    <p class="eyebrow">${mode === 'title' ? 'Title' : 'Playoff'} odds, change</p>
                </div>
                <div id="race-list" class="-mx-2 mt-2"></div>
            </div>
        </div>`;
    drawTitleRace();
}

redrawOnResize('playoffs', () => drawTitleRace());
function drawTitleRace() {
    const box = document.getElementById('race-chart'), r = race.data;
    if (!box || !r) return;
    const pts = racePoints(), last = pts.length - 1, W = Math.max(280, box.clientWidth), small = W < 560;
    const H = small ? 250 : 340, L = 38, R = 14, T = 10, B = 24;
    // The scale goes to 100%, or in a title race still being run just far enough for the best odds so far
    const best = Math.max(...pts.flatMap(p => p[race.mode])), top = Math.min(1, Math.max(0.5, Math.ceil(best * 4 + 0.1) / 4));
    const x = k => L + (W - L - R) * k / Math.max(1, last), y = v => T + (1 - v / top) * (H - T - B);
    const label = (at, height, text, anchor = 'middle') => `<text x="${at.toFixed(1)}" y="${height.toFixed(1)}" text-anchor="${anchor}" font-size="11" fill="#94a3b8">${text}</text>`;
    const grid = [0, 0.25, 0.5, 0.75, 1].filter(v => v <= top).map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#26344d" stroke-width="1"/>${label(L - 7, y(v) + 4, `${v * 100}%`, 'end')}`).join('');
    // The playoffs get a light band and are always labeled; the week numbers fill in where there is room
    const start = pts.findIndex(p => p.week >= r.regularWeeks), rounds = last - start;
    const band = race.mode === 'title' && r.over && rounds > 0 ? `<rect x="${x(start)}" y="${T}" width="${x(last) - x(start)}" height="${H - T - B}" fill="#94a3b8" opacity="0.07"/>${rounds > 1 ? label((x(start) + x(last)) / 2, T + 14, 'Playoffs') : ''}` : '';
    const text = k => (small && { Semis: 'SF', Final: 'F' }[pts[k].short]) || pts[k].short;
    const taken = [], labels = [];
    [0, ...pts.map((_, k) => k).filter(k => k > start).reverse(), start, ...pts.map((_, k) => k).slice(1)].forEach(k => {
        if (k < 0 || k > last) return;
        const half = text(k).length * 3.2 + (k > start ? 1 : 3);
        if (taken.some(([a, b]) => x(k) - half < b && x(k) + half > a)) return;
        taken.push([x(k) - half, x(k) + half]);
        labels.push(label(x(k), H - 6, text(k)));
    });
    // Colored teams go on top of the gray ones, and the picked team on top of them all
    const rank = o => o === race.pick ? 9 : raceColor(o) ? 5 - r.stars.indexOf(o) : 0;
    const lines = [...r.owners].sort((a, b) => rank(a) - rank(b)).map(o =>
        `<path d="M${pts.map((p, k) => `${x(k).toFixed(1)},${y(raceOdds(p, o)).toFixed(1)}`).join('L')}" fill="none" stroke="${raceColor(o) || RACE_GRAY}" stroke-width="${o === race.pick ? 3 : raceColor(o) ? 2 : 1.25}" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
    const marked = [...new Set([...r.stars].reverse().concat(race.pick || []))];
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escHtml(`${race.mode === 'title' ? 'Title' : 'Playoff'} odds of every team in ${r.league} after each week of ${r.season}. The list has the numbers of the week picked with the slider.`)}" class="block max-w-full cursor-crosshair" style="touch-action:pan-y">
        <defs><clipPath id="race-past"><rect x="0" y="0" height="${H}"/></clipPath></defs>
        ${band}${grid}${labels.join('')}
        <g id="race-future" opacity="0.28">${lines}</g><g clip-path="url(#race-past)">${lines}</g>
        <line id="race-cursor" y1="${T}" y2="${H - B}" stroke="#cbd5e1" stroke-width="1"/>
        ${marked.map(o => `<circle data-team="${escHtml(o)}" r="5" fill="${raceColor(o)}" stroke="#131c2e" stroke-width="2"/>`).join('')}</svg>`;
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
    // Pointing at a week with a mouse shows it, picking or dragging stays there
    const weekAt = e => Math.max(0, Math.min(last, Math.round((e.clientX - svg.getBoundingClientRect().left - L) / ((W - L - R) / Math.max(1, last)))));
    svg.addEventListener('click', e => scrubRace(weekAt(e)));
    svg.addEventListener('pointermove', e => {
        const k = weekAt(e);
        if (e.pointerType !== 'mouse' || e.buttons) scrubRace(k);
        else if (!race.playing && k !== race.at) showRaceWeek(k);
    });
    svg.addEventListener('pointerleave', () => { if (!race.playing && race.at !== race.kept) showRaceWeek(race.kept); });
    document.getElementById('race-legend').innerHTML = [...new Set([...r.stars, race.pick].filter(Boolean))].map(o => `<span class="inline-flex min-w-0 items-center gap-2">${raceDot(o)}${managerLink(o)}${o === r.champ ? '<span aria-label="Champion">🏆</span>' : ''}</span>`).join('')
        + `<span class="inline-flex items-center gap-2 text-slate-400"><span class="h-px w-4" style="background:${RACE_GRAY}"></span>Everyone else</span>`;
    showRaceWeek(race.at);
}

const raceDot = o => `<span class="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style="background:${raceColor(o) || RACE_GRAY}"></span>`;

// Moves the chart, slider and list to a point. While the replay runs it only refreshes the list.
function showRaceWeek(k) {
    const r = race.data, pts = racePoints(), p = pts[k], list = document.getElementById('race-list'), slider = document.getElementById('race-slider');
    race.at = k;
    if (!race.playing) race.moveTo(k);
    slider.value = k;
    slider.setAttribute('aria-valuetext', p.label);
    document.getElementById('race-when').textContent = p.label;
    document.getElementById('race-play').innerHTML = `${icon(race.playing ? 'pause' : 'play')}${race.playing ? 'Pause' : k >= pts.length - 1 ? 'Replay' : 'Play'}`;
    const settled = r.over && p.week >= r.regularWeeks; // from here on 0% means out for good
    const before = new Map([...list.children].map(row => [row.dataset.team, row]).map(([o, row]) => [o, { row, top: row.offsetTop }]));
    raceOrder(k).forEach((o, i) => {
        const row = before.has(o) ? before.get(o).row : raceRow(o);
        const odds = raceOdds(p, o), move = k ? Math.round(100 * (odds - raceOdds(pts[k - 1], o))) : 0, out = settled && odds === 0;
        const set = (part, html) => { row.querySelector(`[data-${part}]`).innerHTML = html; };
        set('dot', raceDot(o));
        set('name', `${escHtml(o)}${o === r.champ && k === pts.length - 1 && race.mode === 'title' ? ' 🏆' : ''}`);
        row.querySelector('[data-name]').className = `truncate ${out ? 'text-slate-400' : raceColor(o) ? 'font-semibold text-white' : 'text-slate-200'}`;
        const bar = row.querySelector('[data-bar]');
        Object.assign(bar.style, { width: `${(100 * odds).toFixed(1)}%`, background: raceColor(o) || RACE_GRAY });
        bar.parentElement.classList.toggle('invisible', out);
        set('odds', out ? '<span class="text-slate-400">Out</span>' : settled && race.mode === 'playoff' ? '<span class="text-emerald-300">In</span>' : `<span class="font-semibold text-white">${pct(odds)}</span>`);
        set('change', !move ? '' : move > 0 ? `<span class="text-emerald-300">▲${move}</span>` : `<span class="text-rose-300">▼${-move}</span>`);
        row.firstElementChild.setAttribute('aria-pressed', o === race.pick);
        row.lastElementChild.innerHTML = o === race.pick && !race.playing ? raceTeamHtml(o) : ''; // says how it ended
        if (list.children[i] !== row) list.insertBefore(row, list.children[i] || null);
    });
    // Teams that changed places slide to their new spot
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) before.forEach(({ row, top }) => {
        if (top !== row.offsetTop) row.animate([{ transform: `translateY(${top - row.offsetTop}px)` }, { transform: 'none' }], { duration: 300, easing: 'ease-out' });
    });
}

function raceRow(owner) {
    const row = document.createElement('div');
    row.dataset.team = owner;
    row.innerHTML = `
        <button type="button" data-owner="${escHtml(owner)}" onclick="pickRaceTeam(this.dataset.owner)" class="grid min-h-[2.5rem] w-full grid-cols-[auto_minmax(0,7.75rem)_minmax(1.5rem,1fr)_2.75rem_2rem] items-center gap-2 rounded-lg px-2 text-left text-sm tabular-nums hover:bg-raised aria-pressed:bg-raised">
            <span data-dot class="flex"></span><span data-name></span><span class="meter"><span data-bar class="transition-all duration-300"></span></span><span data-odds class="text-right"></span><span data-change class="text-right text-xs"></span>
        </button>
        <div class="note px-2 pb-3 pl-[1.625rem] pt-1.5 empty:hidden"></div>`;
    return row;
}

// Under the picked team: how its season went, and the way to every game of it
function raceTeamHtml(owner) {
    const r = race.data, t = seasonOf(r.league, r.season).teams[owner], i = r.owners.indexOf(owner), exit = raceExit(r, owner), pts = racePoints();
    const best = pts.slice(1).reduce((a, p) => p[race.mode][i] > a[race.mode][i] ? p : a, pts[1]);
    return `${fmtRecord(t)}, ${exit || `${ordinalSuffix(t.seed)} place`}. Best odds: ${pct(best[race.mode][i])} ${best.label.replace(/^A/, 'a')}. ${teamLink(r.league, r.season, owner, { label: 'Every game', cls: 'link' })}`;
}

// The slider, or a finger on the chart, takes over from a running replay
function scrubRace(k) {
    stopRace();
    race.kept = k;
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
    race.at = race.kept = story.at;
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
    race.kept = race.at;
    document.getElementById('race-future').setAttribute('opacity', 0.28);
    showRaceWeek(race.at);
}
