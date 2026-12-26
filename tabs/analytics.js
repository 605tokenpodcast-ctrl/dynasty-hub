// tabs/analytics.js: Analytics tab: Elo ratings, schedule swap, consistency, contender or rebuilder, lineup IQ, best ball
// and waiver wire. Each of them is one section that starts with its question and the answer. lineupIqRows is also used
// by the award builders in awards.js.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- FILTERS (also those of the two award pages and Season Review) ---
const SEASON_PAGES = ['analytics', 'weeklyawards', 'awardcenter', 'review']; // with a list of the seasons of the picked league

function initAnalyticsTab() {
    const leagues = [...new Set(Object.values(buildHubData().seasons).map(s => s.league))];
    SEASON_PAGES.forEach(page => {
        fillLeagueList(`${page}-league`, leagues, { all: page !== 'review' });
        fillSeasons(page);
    });
    const params = new URLSearchParams(window.location.search), page = params.get('tab');
    if (page === 'awardcenter' && params.get('week')) { // from before the award pages were split
        if (params.get('league')) setPageLeague('weeklyawards', params.get('league'));
        pickSeasonFromLink(params, 'weeklyawards');
    } else if (SEASON_PAGES.includes(page)) pickSeasonFromLink(params, page);
}

// The seasons of the league in the page's list, and on Weekly Awards the weeks of the season. A season without a finished game
// has nothing to award, so the award pages don't offer it as long as there are older ones
function fillSeasons(page) {
    const league = document.getElementById(`${page}-league`).value, all = seasonsFor(league), played = new Set(buildHubData().games.filter(g => league === 'ALL' || g.league === league).map(g => g.season));
    const awards = page === 'weeklyawards' || page === 'awardcenter';
    populateSeasonSelect(`${page}-season`, league, awards && played.size ? all.filter(s => played.has(s)) : all, page === 'analytics');
    if (page === 'weeklyawards') populateAwardWeeks();
}

// ?season=&week= in a link to one of these pages. Without a season it's the newest one, not the one someone looked at before
function pickSeasonFromLink(params, page) {
    if (!pickOption(`${page}-season`, params.get('season'))) document.getElementById(`${page}-season`).value = '';
    fillSeasons(page);
    if (page === 'weeklyawards') pickOption('weeklyawards-week', params.get('week'));
}

function seasonsFor(league) {
    const hub = buildHubData();
    return [...new Set(Object.values(hub.seasons).filter(s => !league || league === 'ALL' || s.league === league).map(s => s.season))].sort(seasonSort);
}

// The newest season with games: in the summer, a league that was renewed already has an empty new one
const lastPlayedSeason = league => buildHubData().games.reduce((last, g) => league === 'ALL' || g.league === league ? Math.max(last, g.season) : last, 0);

function populateSeasonSelect(id, league, seasons, withAll) {
    const sel = document.getElementById(id), prev = sel.value;
    sel.innerHTML = '';
    if (withAll) sel.appendChild(new Option('All seasons', 'ALL'));
    seasons.forEach(s => sel.appendChild(new Option(s, s)));
    sel.value = [...sel.options].some(o => o.value === prev) ? prev : lastPlayedSeason(league);
}

function onAnalyticsLeagueChange() {
    fillSeasons('analytics');
    renderAnalytics();
}

function renderAnalytics() {
    const league = document.getElementById('analytics-league').value, season = document.getElementById('analytics-season').value;
    renderElo(league);
    renderScheduleSwap(league, season);
    renderConsistency(league, season);
    renderContenders(league);
    renderLineupIQ(league, season);
    renderBestBall(league, season);
    renderPickupReport(league, season);
    drawAnalyticsCharts();
    redrawOnResize('analytics', drawAnalyticsCharts);
}

function drawAnalyticsCharts() {
    drawEloChart();
    Object.keys(dotCharts).forEach(drawDotChart);
}

// --- WHAT THE TOOLS SHARE ---

// The top of a tool: what it covers, its name, its question with the answer, and what the numbers mean
const toolHead = ({ title, scope, question, answer = '', text, control = '' }) => `
    <div class="section-head">
        <div class="min-w-0">
            <p class="eyebrow">${scope}</p>
            <h2 class="section-title">${title}</h2>
            <p class="mt-1 max-w-2xl leading-relaxed text-slate-200">${strongHtml(question)} ${answer}</p>
            <p class="section-sub">${text}</p>
        </div>
        ${control}
    </div>`;

// RSO leagues have scores and standings only: a tool that needs more says so
const toolMissing = (title, league, what) => `<div><h2 class="section-title">${title}</h2><p class="section-sub">${escHtml(league)} has no ${what} here, only scores and standings.</p></div>`;

const leagueScope = league => league === 'ALL' ? 'All leagues' : escHtml(league);
// Some tools look at one season at a time: with all seasons picked, that's the newest
const seasonScope = (season, shown) => `${shown} regular season${season === 'ALL' ? ' (the newest)' : ''}`;
const inLeague = (league, team) => league === 'ALL' ? ` in ${escHtml(team.league)}` : '';

// A team's name: opens its season, or its manager when the numbers add up several seasons
const toolTeam = (team, season) => season === 'ALL' ? managerLink(team.owner) : teamLink(team.league, season, team.owner);
// In a table a long name gives way to the numbers next to it, and on the narrowest phones the sign after yours does (its row
// stands out anyway). Without the grid, it would make the table wider than a phone
const nameCell = (link, note) => `<span class="grid grid-cols-1 justify-items-start [&>button]:overflow-x-clip [&>button]:text-ellipsis [&>button]:pb-0.5 narrow:[&>button]:text-[0.8125rem] narrow:[&>button]:-tracking-[0.03em] tight:[&_.you]:hidden [@media(pointer:coarse)]:[&>button]:-mb-1">${link}${note ? `<span class="note">${note}</span>` : ''}</span>`;

const strongHtml = html => `<strong class="font-semibold text-white">${html}</strong>`;
const pointsText = v => Number(v.toFixed(1)).toLocaleString(undefined, { minimumFractionDigits: 1 }); // rounds like toFixed does on the other pages

// For opened rows: facts with their label on the left, lists, and small numbers side by side with a label above each
const factList = facts => `<dl>${facts.filter(Boolean).map(([label, html]) => `
    <div class="flex items-baseline justify-between gap-4 py-1"><dt class="shrink-0 text-slate-400">${label}</dt><dd class="text-right tabular-nums text-slate-100">${html}</dd></div>`).join('')}</dl>`;
// One line of a list: what it is, with its number on the right and a note below
const detailLine = (html, right, note) => `
    <div class="py-2">
        <div class="flex items-baseline justify-between gap-4"><p class="min-w-0 break-words">${html}</p><span class="shrink-0 tabular-nums text-white">${right}</span></div>
        <p class="note">${note}</p>
    </div>`;
const numberGrid = cells => `<dl class="grid grid-cols-4 gap-2 sm:grid-cols-6">${cells.map(([label, html]) => `
    <div><dt class="text-xs text-slate-400">${label}</dt><dd class="tabular-nums text-slate-100">${html}</dd></div>`).join('')}</dl>`;

// --- CHARTS ---

const chartAndTable = (chart, table) => `
    <div class="grid grid-cols-1 gap-4 lg:grid-cols-5 lg:items-start stacked:grid-cols-1">
        <div class="card card-pad lg:sticky lg:top-20 lg:col-span-3 stacked:static stacked:col-span-1">${chart}</div>
        <div class="card overflow-hidden lg:col-span-2 stacked:col-span-1">${table}</div>
    </div>`;

// Draws a chart in box and lets the mouse, a finger or the arrow keys pick one of its points. A click or Enter opens it.
// view.at is the picked point, kept for the next time the chart is drawn. points: [{ x, y }] in pixels. With point i
// picked, marks(i) is the drawing, note(i) the line below it, step(key, i) where an arrow key leads, and open(i) opens it.
function mountChart(box, view, { W, H, label, points, marks, note, step, open }) {
    box.innerHTML = `
        <svg ${chartSize(W, H)} tabindex="0" role="img" aria-label="${escHtml(label)}" class="block h-auto max-w-full cursor-pointer" style="touch-action:pan-y"></svg>
        <div class="mt-3 text-sm leading-relaxed text-slate-300" aria-live="polite"></div>`;
    const [svg, text] = box.children;
    const pick = i => {
        view.at = i;
        svg.innerHTML = `<g pointer-events="none" font-size="11" fill="rgb(var(--slate-400))">${marks(i)}</g>`;
        text.innerHTML = note(i);
    };
    const point = e => {
        const r = svg.getBoundingClientRect(), k = r.width / W, far = p => Math.hypot(p.x * k + r.left - e.clientX, p.y * k + r.top - e.clientY);
        const i = points.reduce((best, p, n) => far(p) < far(points[best]) ? n : best, 0);
        if (i !== view.at) pick(i);
    };
    let touch = false; // a finger only picks: the line below the chart has the link
    svg.addEventListener('pointerdown', e => { touch = e.pointerType !== 'mouse'; });
    svg.addEventListener('pointermove', point);
    svg.addEventListener('click', e => touch ? point(e) : open(view.at));
    svg.addEventListener('keydown', e => {
        if (e.key === 'Enter') return open(view.at);
        const to = { Home: 0, End: points.length - 1 }[e.key] ?? step(e.key, view.at);
        if (!points[to]) return;
        e.preventDefault();
        pick(to);
    });
    pick(view.at);
}

// Round numbers between lo and hi for an axis, about n of them
function axisTicks(lo, hi, n) {
    const raw = (hi - lo) / n, unit = 10 ** Math.floor(Math.log10(raw)), step = unit * [1, 2, 5, 10].find(m => m * unit >= raw);
    return Array.from({ length: Math.floor(hi / step) - Math.ceil(lo / step) + 1 }, (_, i) => (Math.ceil(lo / step) + i) * step);
}

const svgText = (x, y, text, anchor = 'start') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}">${escHtml(text)}</text>`;
// font: weight and size, such as '600 12px'
function textWidth(text, font) {
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = `${font} Inter, sans-serif`;
    return pen.measureText(text).width;
}
const CHART_HALO = 'stroke="rgb(var(--cardbg))" stroke-width="4" stroke-linejoin="round" paint-order="stroke"'; // keeps the lines behind a text off it
const colorDot = color => `<span class="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style="background:${color}"></span>`;

// What a chart starts with: the manager this device belongs to (picked on the Home page), or whoever comes first
const startPoint = list => Math.max(0, list.findIndex(x => x.owner === chatStore('chatWho')));

// Teams as dots for two measures. The middle team of each measure splits the chart into four corners with a name.
const dotCharts = {}; // id of the chart's box -> { dots: [{ owner, x, y, corner, ... }], midX, midY, corners, at, xName, yName, yText, note, open }

// Name -> meaning, from the top right to the left and around
const SCORE_CORNERS = {
    'Boom or bust contender': 'More points than most teams, with a bigger swing', 'Chaos merchant': 'Fewer points than most teams, with a bigger swing',
    'Steady basement': 'Fewer points than most teams, with a smaller swing', 'Steady contender': 'More points than most teams, with a smaller swing'
};
const ROSTER_CORNERS = {
    'Win now': 'Older and worth more than most teams', 'Built to last': 'Younger and worth more than most teams',
    'Rebuilding': 'Younger and worth less than most teams', 'Stuck in the middle': 'Older and worth less than most teams'
};
const cornerNote = (name, meanings) => `<p class="text-slate-300">${strongHtml(name)}. ${meanings[name]}.</p>`;

// corners: their four names, in the order above
function dotChart(id, dots, corners, options) {
    const middle = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const midX = middle(dots.map(d => d.x)), midY = middle(dots.map(d => d.y));
    dots.forEach(d => { d.corner = corners[d.y >= midY ? (d.x >= midX ? 0 : 1) : (d.x >= midX ? 3 : 2)]; });
    dotCharts[id] = { dots, midX, midY, corners, at: startPoint(dots), ...options };
    return `<div id="${id}"></div>`;
}

function drawDotChart(id) {
    const c = dotCharts[id], box = document.getElementById(id);
    if (!box) return;
    const { dots } = c, W = chartSpace(box), small = W < 500, H = small ? 290 : 320, L = 34, R = 2, T = 22, B = 40;
    const scale = (key, from, to) => {
        const values = dots.map(d => d[key]), lo = Math.min(...values), hi = Math.max(...values);
        return { ticks: axisTicks(lo, hi, small ? 4 : 6), at: v => from + (v - lo) / ((hi - lo) || 1) * (to - from) };
    };
    const X = scale('x', L + 12, W - R - 12), Y = scale('y', H - B - 26, T + 26); // the names of the corners go above and below the dots
    const points = dots.map(d => ({ x: X.at(d.x), y: Y.at(d.y), owner: d.owner })), midX = X.at(c.midX), midY = Y.at(c.midY);
    const back = `
        ${svgText(0, 11, c.yName)}${svgText(W - R, H - 6, c.xName, 'end')}
        ${Y.ticks.map(v => `<path d="M${L},${Y.at(v).toFixed(1)}H${W - R}" stroke="rgb(var(--line))"/>${svgText(L - 6, Y.at(v) + 4, c.yText(v), 'end')}`).join('')}
        ${X.ticks.map(v => svgText(X.at(v), H - B + 16, v, 'middle')).join('')}
        <path d="M${L},${T}V${H - B}H${W - R}" fill="none" stroke="rgb(var(--slate-600))"/>
        <path d="M${midX.toFixed(1)},${T}V${H - B}M${L},${midY.toFixed(1)}H${W - R}" stroke="rgb(var(--slate-500))" stroke-dasharray="5 4"/>
        <g ${CHART_HALO}>${[[W - R - 2, T + 14, 'end'], [L + 4, T + 14], [L + 4, H - B - 8], [W - R - 2, H - B - 8, 'end']].map(([x, y, anchor], n) => svgText(x, y, c.corners[n], anchor)).join('')}</g>`;
    // Everyone in one league gets a name where there's room. With all leagues, only the dots furthest from the middle do
    const far = p => Math.hypot((p.x - midX) / W, (p.y - midY) / H);
    const named = dots.length <= 16 ? points : [...points].sort((a, b) => far(b) - far(a)).slice(0, small ? 5 : 9);
    const names = dotNames(named, points, [L, T + 17, W, H - B - 18]);
    const circle = (n, i) => `<circle cx="${points[n].x.toFixed(1)}" cy="${points[n].y.toFixed(1)}" r="${n === i ? 7 : 5}" fill="${dots[n].owner === dots[i].owner ? SERIES_COLORS[0] : 'rgb(var(--slate-500))'}" stroke="${n === i ? 'rgb(var(--slate-100))' : 'rgb(var(--cardbg))'}" stroke-width="2"/>`;
    const onTop = (n, i) => n === i ? 2 : dots[n].owner === dots[i].owner ? 1 : 0;
    const others = i => dots.filter(d => d.owner === dots[i].owner).length - 1;
    mountChart(box, c, {
        W, H, points, label: `${c.yName} and ${c.xName.toLowerCase()} of ${plural(dots.length, 'team')}. The arrow keys go through them, and the table has every number.`,
        marks: i => `${back}${dots.map((d, n) => n).sort((a, b) => onTop(a, i) - onTop(b, i)).map(n => circle(n, i)).join('')}${names}`,
        note: i => `<p class="min-h-[2.75rem]">${c.note(dots[i], i)}${others(i) ? ` <span class="text-slate-400">Their ${others(i) === 1 ? 'other team is' : `${others(i)} other teams are`} blue too.</span>` : ''}</p>`,
        step: (key, i) => ({ ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1 })[key],
        open: i => c.open(dots[i], i)
    });
}

// The names of these points next to them, where they cover no dot and no other name. area: [left, top, right, bottom]
function dotNames(points, dots, [left, top, right, bottom]) {
    const taken = dots.map(p => [p.x - 6, p.y - 6, p.x + 6, p.y + 6]);
    return `<g fill="rgb(var(--slate-300))" ${CHART_HALO}>${points.map(({ x, y, owner }) => {
        const w = textWidth(owner, '11px');
        const spot = [[11, -7], [-11 - w, -7], [-w / 2, -23], [-w / 2, 9]].map(([dx, dy]) => [x + dx, y + dy, x + dx + w, y + dy + 14])
            .find(a => a[0] >= left && a[1] >= top && a[2] <= right && a[3] <= bottom && !taken.some(b => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]));
        if (!spot) return '';
        taken.push(spot);
        return svgText(spot[0], spot[3] - 3, owner);
    }).join('')}</g>`;
}

// --- ELO RATINGS ---
let eloView = null; // { league, table (everyone's rating), top (the managers in the chart), at (the point picked in it) }

function renderElo(league) {
    const hub = buildHubData(), { table } = league === 'ALL' ? hub.elo : computeElo(hub.games, league);
    const box = document.getElementById('elo-chart'), rows = table.filter(r => r.games >= 10), first = window.innerWidth < 640 ? 5 : SERIES_COLORS.length;
    const head = {
        title: 'Elo ratings', scope: leagueScope(league), question: 'Who is the best right now?',
        text: 'A rating built from wins and losses. 1500 is average, and beating a strong manager lifts you more than beating a weak one.'
    };
    if (!rows.length) { box.innerHTML = `${toolHead(head)}${emptyNote('Managers show up here after their 10th game.')}`; return; }
    const years = rows.flatMap(r => r.history.map(h => h.season)), lines = new Set(years).size > 1; // one season is no line
    head.scope += `, since ${Math.min(...years)}`;
    head.answer = `<span class="whitespace-nowrap">${managerLink(rows[0].owner)},</span> with a rating of ${Math.round(rows[0].rating)}.`;
    const played = {}; // the last season everyone played in
    hub.games.forEach(g => { if (league === 'ALL' || g.league === league) [g.t1, g.t2].forEach(o => { played[o] = Math.max(played[o] || 0, g.season); }); });
    const name = r => nameCell(managerLink(r.owner), played[r.owner] < Math.max(...years) && `last played in ${played[r.owner]}`);
    eloView = { league, table, top: rows.slice(0, first), at: -1 };
    const list = dataTable({
        id: 'elo', rows, rank: true, first, noun: 'managers', sorted: 1, detail: eloDetail, cols: [
            { label: 'Manager', value: r => r.owner, html: (r, i) => lines ? `<span class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">${colorDot(i < first ? SERIES_COLORS[i] : 'transparent')}${name(r)}</span>` : name(r) },
            { label: 'Rating', num: true, value: r => r.rating, html: r => strongHtml(Math.round(r.rating)) },
            { label: 'Peak', full: 'Highest rating ever', num: true, from: 'xs', value: r => r.peak.rating, html: r => Math.round(r.peak.rating) }
        ]
    });
    box.innerHTML = `
        ${toolHead(head)}
        ${lines ? chartAndTable(`<p class="eyebrow mb-3">Rating at the end of each season${rows.length > first ? `, top ${first}` : ''}</p><div id="elo-lines"></div>`, list) : `<div class="card overflow-hidden">${list}</div>`}
        ${expander('How the ratings work', `
            <p>Elo is how chess players are rated, and it works for fantasy football too. Everyone starts at 1500. After each game the winner takes points from the loser: 12 when the two are rated the same, about 20 for a big upset, and only a few for a win everyone expected. Playoff games count like any other game, and consolation games don't count at all.</p>
            <p>When a new season starts, everyone moves a quarter of the way back to 1500. So old results slowly fade, and managers who stopped playing end up near 1500. It takes 10 games to be on the list.</p>`)}`;
}

function eloDetail(r) {
    const win = bestEloWin(r.owner), { peak } = r;
    return `
        <div class="space-y-3">
            ${factList([
                ['Record', fmtRecord(r)],
                ['Highest rating', `${Math.round(peak.rating)} after ${gameLink(peak.league, peak.season, weekNumber(peak.week), r.owner, `Week ${weekNumber(peak.week)}, ${peak.season}`)}`]
            ])}
            ${win ? `<div>
                <p class="eyebrow">Best win</p>
                <p class="mt-0.5 text-slate-100">${gameLink(win.league, win.season, win.week, r.owner, `${win.mine.toFixed(1)} – ${win.theirs.toFixed(1)}`)} over ${escHtml(win.opp)} in Week ${win.week}, ${win.season}</p>
                <p class="note">The strongest opponent they have beaten: ${escHtml(win.opp)} ${win.season === lastPlayedSeason('ALL') ? 'is now' : 'ended that season'} at ${Math.round(win.rating)}.</p>
            </div>` : ''}
            <div>
                <p class="eyebrow mb-2">Rating at the end of each season</p>
                ${ratingLine(r.history.map(h => h.rating))}
                ${numberGrid(r.history.map(h => [h.season, Math.round(h.rating)]))}
            </div>
        </div>`;
}

// The shape of a rating over the years. The numbers themselves are right below it
function ratingLine(ratings) {
    if (ratings.length < 3) return '';
    const lo = Math.min(...ratings), hi = Math.max(...ratings);
    const points = ratings.map((v, i) => `${(100 * i / (ratings.length - 1)).toFixed(1)},${(38 - 36 * (v - lo) / ((hi - lo) || 1)).toFixed(1)}`).join(' ');
    return `<svg viewBox="0 0 100 40" preserveAspectRatio="none" class="mb-3 h-12 w-full" aria-hidden="true"><polyline points="${points}" fill="none" stroke="${SERIES_COLORS[0]}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

// Their win over the opponent who ended that season with the highest rating
function bestEloWin(owner) {
    const { league, table } = eloView, ratings = {};
    table.forEach(r => r.history.forEach(h => { ratings[`${r.owner}||${h.season}`] = h.rating; }));
    return buildHubData().games.filter(g => (league === 'ALL' || g.league === league) && (g.s1 > g.s2 ? g.t1 : g.s2 > g.s1 ? g.t2 : '') === owner)
        .map(g => ({ league: g.league, season: g.season, week: g.weekNum, opp: g.t1 === owner ? g.t2 : g.t1, mine: Math.max(g.s1, g.s2), theirs: Math.min(g.s1, g.s2) }))
        .map(w => ({ ...w, rating: ratings[`${w.opp}||${w.season}`] }))
        .sort((a, b) => b.rating - a.rating)[0];
}

function drawEloChart() {
    const box = document.getElementById('elo-lines');
    if (!box) return;
    const { top } = eloView, W = chartSpace(box), named = W >= 540, H = named ? 400 : 230, L = 34, R = named ? 20 + Math.max(...top.map(r => textWidth(r.owner, '600 12px'))) : 15, T = 8, B = 24;
    const points = top.flatMap((r, line) => r.history.map(h => ({ line, owner: r.owner, ...h })));
    const years = points.map(p => p.season), first = Math.min(...years), last = Math.max(...years), ratings = [1500, ...points.map(p => p.rating)];
    const lo = Math.floor((Math.min(...ratings) - 1) / 50) * 50, hi = Math.ceil((Math.max(...ratings) + 1) / 50) * 50;
    const gap = (W - L - R) / (last - first), x = season => L + (season - first) * gap, y = v => T + (hi - v) / (hi - lo) * (H - T - B);
    points.forEach(p => { p.x = x(p.season); p.y = y(p.rating); });
    const at = (line, season) => points.findIndex(p => p.line === line && p.season === season);
    if (eloView.at < 0) eloView.at = at(startPoint(top), last);
    // Under the chart as many seasons as fit, always with the newest one
    const seasons = Array.from({ length: last - first + 1 }, (_, i) => last - i).filter((s, i) => i % Math.ceil(36 / gap) === 0);
    const back = axisTicks(lo, hi, (hi - lo) / (hi - lo > 250 ? 100 : 50)).map(v => `
            <path d="M${L},${y(v).toFixed(1)}H${W - R}" ${v === 1500 ? 'stroke="rgb(var(--slate-500))" stroke-dasharray="5 4"' : 'stroke="rgb(var(--line))"'}/>${svgText(L - 6, y(v) + 4, v, 'end')}`).join('')
        + seasons.map(s => svgText(x(s), H - 6, s, 'middle')).join('');
    const paths = top.map((r, n) => points.filter(p => p.line === n).map((p, k) => `${k ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(''));
    // Names at the end of the lines, moved apart where they would touch
    const ends = named ? points.filter(p => p.season === last).sort((a, b) => a.y - b.y).map(({ line, owner, y }) => ({ line, owner, y })) : [];
    ends.forEach((e, k) => { e.at = k ? Math.max(e.y, ends[k - 1].at + 16) : e.y; });
    ends.reduceRight((max, e) => (e.at = Math.min(e.at, max)) - 16, H - B);
    mountChart(box, eloView, {
        W, H, points, label: `Rating at the end of each season for ${top.map(r => r.owner).join(', ')}. The arrow keys go through the seasons and managers, and the table has every number.`,
        marks: i => {
            const p = points[i], picked = n => n === p.line;
            const line = n => `<path d="${paths[n]}" fill="none" stroke="${SERIES_COLORS[n]}" stroke-width="${picked(n) ? 3 : 2}" opacity="${picked(n) ? 1 : 0.55}" stroke-linejoin="round" stroke-linecap="round"/>`;
            return `${back}<path d="M${p.x.toFixed(1)},${T}V${H - B}" stroke="rgb(var(--slate-500))"/>
                ${top.map((r, n) => n).sort((a, b) => picked(a) - picked(b)).map(line).join('')}
                <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="5.5" fill="${SERIES_COLORS[p.line]}" stroke="rgb(var(--cardbg))" stroke-width="2"/>
                ${ends.map(e => `<path d="M${W - R + 3},${e.y.toFixed(1)}L${W - R + 13},${e.at.toFixed(1)}" stroke="${SERIES_COLORS[e.line]}" stroke-width="1.5"/>
                    <g font-size="12" ${picked(e.line) ? 'fill="rgb(var(--slate-50))" font-weight="600"' : 'fill="rgb(var(--slate-300))"'}>${svgText(W - R + 17, e.at + 4, e.owner)}</g>`).join('')}`;
        },
        note: i => {
            const p = points[i];
            return `<p>${colorDot(SERIES_COLORS[p.line])} ${managerLink(p.owner)} ${p.season === last ? 'is now' : `ended ${p.season}`} at ${strongHtml(Math.round(p.rating))}.</p>`;
        },
        step: (key, i) => {
            const { line, season } = points[i];
            return { ArrowLeft: at(line, season - 1), ArrowRight: at(line, season + 1), ArrowUp: at(line - 1, season), ArrowDown: at(line + 1, season) }[key];
        },
        open: i => openManager(points[i].owner)
    });
}

// --- SCHEDULE SWAP ---
function regularSeasonGames(league, season) {
    return buildHubData().games.filter(g => g.league === league && String(g.season) === String(season) && g.weekNum < playoffStartWeek(g.league, g.season));
}

function renderScheduleSwap(league, season) {
    const box = document.getElementById('schedule-swap'), s = season === 'ALL' ? lastPlayedSeason(league) : Number(season);
    let lg = league, control = '';
    if (league === 'ALL') { // it compares the teams of one league, so it has a list of its own then
        const played = new Set(buildHubData().games.filter(g => g.season === s).map(g => g.league)), leagues = Object.keys(globalMasterData).filter(l => played.has(l));
        lg = leagues.includes(lastNamedLeague()) ? lastNamedLeague() : leagues.find(l => !hasMedianGame(l, s)) || leagues[0];
        if (lg) control = `<label class="field w-full sm:w-64"><span>League</span><select id="swap-league" onchange="pickSwapLeague(this.value)" class="control">${leagues.map(l => `<option${l === lg ? ' selected' : ''}>${escHtml(l)}</option>`).join('')}</select></label>`;
    }
    const rows = lg ? scheduleSwapRows(lg, s) : [], head = {
        title: 'Schedule swap', scope: `${leagueScope(lg || 'ALL')}, ${seasonScope(season, s)}`, question: 'What if you had someone else\'s schedule?', control,
        text: `Every team's real scores, played against the opponents that everyone else had.${lg && hasMedianGame(lg, s) ? ' The weekly results against the league median are left out.' : ''}`
    };
    if (!rows.length) { box.innerHTML = `${toolHead(head)}${emptyNote(`No finished weeks in the ${s} season yet.`)}`; return; }
    const [far] = rows.flatMap(row => row.all.map(x => ({ ...x, row, gap: Math.abs(winShare(x.record) - winShare(row.real)) }))).sort((a, b) => b.gap - a.gap);
    if (far.gap) head.answer = `With ${escHtml(possessive(far.with))} schedule, ${teamLink(lg, s, far.row.owner)} would have gone ${recordHtml(far.record)} instead of ${recordHtml(far.row.real)}.`;
    const worst = r => r.all[r.all.length - 1].record, ties = rows.some(r => r.all.some(x => x.record.t)); // a record like 10-3-1 needs more room than a tablet has
    box.innerHTML = `
        ${toolHead(head)}
        <div class="card overflow-hidden ${ties ? 'lg:hidden' : 'md:hidden'}">${dataTable({
            id: 'schedule-swap', rows, first: 5, noun: 'teams', sorted: 1, detail: swapDetail, cols: [
                { label: 'Team', value: r => r.owner, html: r => nameCell(teamLink(lg, s, r.owner)) },
                { label: 'Real', full: 'Real record', num: true, value: r => winShare(r.real), html: r => strongHtml(recordHtml(r.real)) },
                { label: 'Best', full: 'With the best schedule', num: true, value: r => winShare(r.all[0].record), html: r => recordHtml(r.all[0].record) },
                { label: 'Worst', full: 'With the worst schedule', num: true, value: r => winShare(worst(r)), html: r => recordHtml(worst(r)) }
            ]
        })}</div>
        ${swapGridHtml(rows, lg, s, ties ? 'lg:block' : 'md:block')}
        ${expander('How the swap works', `
            <p>Take any two teams. The first keeps its own score every week, and plays the opponents the second one had. In the week they played each other, that game stays as it was. Playoff games are left out.</p>
            ${hasMedianGame(lg, s) ? `<p>${escHtml(lg)} also counts a second result each week, against the league median. That one is the same whatever the schedule, so the records here don't have it.</p>` : ''}`)}`;
}

function pickSwapLeague(league) {
    setSiteLeague(league, { everywhere: false }); // the page itself still shows all of them
    renderScheduleSwap('ALL', document.getElementById('analytics-season').value);
    document.getElementById('swap-league').focus({ preventScroll: true });
}

// Every team, best real record first: { owner, real, all: [{ with, record }] }, its record with everyone's schedule from best to worst
function scheduleSwapRows(league, season) {
    const score = {}, opp = {};
    regularSeasonGames(league, season).forEach(g => {
        [[g.t1, g.s1, g.t2], [g.t2, g.s2, g.t1]].forEach(([o, s, op]) => {
            (score[o] = score[o] || {})[g.weekNum] = s;
            (opp[o] = opp[o] || {})[g.weekNum] = op;
        });
    });
    const record = (a, b) => {
        const r = { w: 0, l: 0, t: 0 };
        Object.keys(opp[b]).forEach(wk => {
            const theirs = (score[opp[b][wk] === a ? b : opp[b][wk]] || {})[wk]; // a would have played b that week
            if (score[a][wk] === undefined || theirs === undefined) return;
            r[score[a][wk] > theirs ? 'w' : score[a][wk] < theirs ? 'l' : 't']++;
        });
        return r;
    };
    const owners = Object.keys(score);
    return owners.map(a => ({
        owner: a, real: record(a, a),
        all: owners.map(b => ({ with: b, record: record(a, b) })).sort((x, y) => winShare(y.record) - winShare(x.record) || (y.with === a) - (x.with === a))
    })).sort((a, b) => winShare(b.real) - winShare(a.real) || a.owner.localeCompare(b.owner));
}

// On a phone: whose schedules would have given which record
function swapDetail(r) {
    const groups = new Map();
    r.all.forEach(x => { const k = fmtRecord(x.record); groups.set(k, [...(groups.get(k) || []), x.with === r.owner ? 'their own' : x.with]); });
    return `
        <p class="eyebrow pb-1">Record with the schedule of</p>
        <dl>${[...groups].map(([record, owners]) => `<div class="flex gap-4 py-1"><dt class="w-12 shrink-0 font-semibold tabular-nums text-white">${record}</dt><dd class="min-w-0 break-words text-slate-300">${owners.map(escHtml).join(', ')}</dd></div>`).join('')}</dl>`;
}

// On wider screens: everyone's record with everyone's schedule in one grid. from: the class that shows it, like lg:block
function swapGridHtml(rows, league, season, from) {
    return `
        <div class="card hidden overflow-hidden ${from}">
            <table class="w-full table-fixed border-collapse text-center text-[0.8125rem] tabular-nums">
                <thead><tr><th scope="col" class="w-40 px-4 pb-3 text-left align-bottom text-xs font-medium text-slate-400">Team, and its record with the schedule of</th>${rows.map(r => `
                    <th scope="col" class="h-32 pb-3 align-bottom text-xs font-medium text-slate-300"><span class="inline-block rotate-180 [writing-mode:vertical-rl]">${escHtml(r.owner)}</span></th>`).join('')}</tr></thead>
                <tbody>${rows.map(r => `<tr class="border-t border-line"><th scope="row" class="px-4 text-left text-sm">${teamLink(league, season, r.owner)}</th>${rows.map(b => {
                    const { record } = r.all.find(x => x.with === b.owner), own = b === r;
                    return `<td title="${escHtml(r.owner)} with ${escHtml(own ? 'their own' : possessive(b.owner))} schedule: ${fmtRecord(record)}" class="h-10 whitespace-nowrap border-l border-line tracking-tight ${own ? 'font-bold text-white outline outline-2 -outline-offset-2 outline-slate-200' : 'text-slate-200'}" style="background:rgba(57,135,229,${(winShare(record) * 0.55).toFixed(2)})">${fmtRecord(record)}</td>`;
                }).join('')}</tr>`).join('')}</tbody>
            </table>
            <p class="note border-t border-line px-4 py-3">The bluer, the more wins. The outlined record is the real one.</p>
        </div>`;
}

// --- CONSISTENCY ---
function teamSeasonScores(league, season) {
    const hub = buildHubData();
    const out = {};
    hub.games.forEach(g => {
        if (g.weekNum >= playoffStartWeek(g.league, g.season)) return;
        if (league !== 'ALL' && g.league !== league) return;
        if (season !== 'ALL' && String(g.season) !== String(season)) return;
        [[g.t1, g.s1], [g.t2, g.s2]].forEach(([o, s]) => {
            const k = league === 'ALL' || season === 'ALL' ? `${o}||${g.league}||${g.season}` : o;
            (out[k] = out[k] || { owner: o, league: g.league, season: g.season, scores: [] }).scores.push(s);
        });
    });
    return Object.values(out);
}

function renderConsistency(league, season) {
    const s = season === 'ALL' ? lastPlayedSeason(league) : season, box = document.getElementById('consistency-chart');
    const teams = teamSeasonScores(league, s).filter(t => t.scores.length >= 3 && t.scores.some(x => x > 0)).map(t => ({ ...t, ...meanSd(t.scores) }))
        .map(t => ({ ...t, x: t.mean, y: t.sd })).sort((a, b) => a.sd / a.mean - b.sd / b.mean);
    const head = {
        title: 'Consistency', scope: `${leagueScope(league)}, ${seasonScope(season, s)}`, question: 'Who can you count on every week?',
        text: 'The swing is how far a normal week lands from a team\'s average.'
    };
    if (teams.length < 2) { box.innerHTML = `${toolHead(head)}<div id="consistency-list">${emptyNote('Teams show up here after their third game of the season.')}</div>`; return; }
    const best = teams[0], wild = teams[teams.length - 1], swing = t => `give or take ${t.sd.toFixed(1)}`;
    head.answer = `${toolTeam(best, s)}${inLeague(league, best)}: ${best.mean.toFixed(1)} points a week, ${swing(best)}. The wildest is ${toolTeam(wild, s)}${inLeague(league, wild)}: ${wild.mean.toFixed(1)}, ${swing(wild)}.`;
    const chart = dotChart('consistency-dots', teams, Object.keys(SCORE_CORNERS), {
        xName: 'Average points a week', yName: 'Swing from week to week, in points', yText: String,
        note: t => `${toolTeam(t, s)}${inLeague(league, t)}: ${t.mean.toFixed(1)} points a week, ${swing(t)}. ${t.corner}.`,
        open: t => openTeam(t.league, t.season, t.owner)
    });
    box.innerHTML = `
        ${toolHead(head)}
        ${chartAndTable(chart, `<div id="consistency-list">${dataTable({
            id: 'consistency', rows: teams, rank: true, first: 5, noun: 'teams', sorted: 2, detail: consistencyDetail, cols: [
                { label: 'Team', value: t => t.owner, html: t => nameCell(toolTeam(t, s), league === 'ALL' && escHtml(t.league)) },
                { label: 'Average', full: 'Average points a week', num: true, from: 'xs', value: t => t.mean, html: t => t.mean.toFixed(1) },
                { label: 'Swing', full: 'Swing, and its share of the average', num: true, asc: true, value: t => t.sd / t.mean, html: t => `${strongHtml(`±${t.sd.toFixed(1)}`)}<span class="note block">${pct(t.sd / t.mean)}</span>` }
            ]
        })}</div>`)}
        ${expander('How the swing is worked out', `
            <p>It's the standard deviation of a team's regular season scores: in about two out of three weeks, a team lands closer to its average than that. The list goes by the swing as a share of the average, so scoring a lot doesn't count against anyone. A team needs three games to be on it.</p>
            <p>The dashed lines in the chart are the team in the middle for each number.</p>`)}`;
}

function consistencyDetail(t) {
    const weeks = regularSeasonGames(t.league, t.season).filter(g => g.t1 === t.owner || g.t2 === t.owner)
        .map(g => ({ week: g.weekNum, pts: g.t1 === t.owner ? g.s1 : g.s2 })).sort((a, b) => a.week - b.week);
    const sorted = [...weeks].sort((a, b) => a.pts - b.pts), low = sorted[0], high = sorted[sorted.length - 1];
    const link = (w, label) => gameLink(t.league, t.season, w.week, t.owner, label);
    return `
        <div class="space-y-3">
            ${cornerNote(t.corner, SCORE_CORNERS)}
            ${factList([['Best week', `${high.pts.toFixed(1)} in ${link(high, `Week ${high.week}`)}`], ['Worst week', `${low.pts.toFixed(1)} in ${link(low, `Week ${low.week}`)}`]])}
            <div>
                <p class="eyebrow mb-2">Every week</p>
                ${numberGrid(weeks.map(w => [`Wk ${w.week}`, link(w, w.pts.toFixed(1))]))}
            </div>
        </div>`;
}

// --- CONTENDER OR REBUILDER ---
// Every roster today: the trade value of all its players, and the age of the 10 best, where a better player counts for more
function rosterAges(league) {
    const teams = [];
    Object.keys(globalMasterData).forEach(lg => {
        if (league !== 'ALL' && lg !== league) return;
        sectionRows(lg, 'rosters').forEach(r => {
            const roster = String(r[3] || '').split(',').map(s => s.trim()).filter(Boolean)
                .map(p => {
                    const m = p.match(/^(.+?)\s*\(([A-Z/]+)\s*-\s*([A-Z]+)\)$/);
                    const name = m ? m[1].trim() : p;
                    const meta = playerMeta[name] || playerMetaByNorm()[normalizePlayerName(name)] || null;
                    return { name, val: scorePlayerKTC(p, lg), age: meta ? meta[0] : null };
                }).sort((a, b) => b.val - a.val);
            const best = roster.slice(0, 10), core = best.filter(p => p.age);
            if (core.length < 5) return;
            const total = roster.reduce((a, b) => a + b.val, 0);
            const coreVal = core.reduce((a, b) => a + b.val, 0) || 1;
            const age = core.reduce((a, b) => a + b.age * b.val, 0) / coreVal;
            teams.push({ owner: getMasterOwner(r[0]), league: lg, total, age, best });
        });
    });
    return teams;
}

function renderContenders(league) {
    const box = document.getElementById('contender-chart'), title = 'Contender or rebuilder';
    if (isHistoryOnly(league)) { box.innerHTML = toolMissing(title, league, 'rosters'); return; }
    const teams = rosterAges(league).map(t => ({ ...t, x: t.age, y: t.total })).sort((a, b) => b.total - a.total), value = t => Math.round(t.total).toLocaleString();
    const head = {
        title, scope: `${leagueScope(league)}, rosters today`, question: 'Who should win now, and who is building for later?',
        text: 'What every player on a team is worth in a trade today, against the age of its 10 best players.'
    };
    if (teams.length < 2) { box.innerHTML = `${toolHead(head)}${emptyNote('There are no rosters to compare right now.')}`; return; }
    const redraft = leagueRules(league).type === 'redraft'; // nobody builds for later there, so its corners have no name
    const chart = dotChart('contender-dots', teams, redraft ? ['', '', '', ''] : Object.keys(ROSTER_CORNERS), {
        xName: 'Age of the 10 best players', yName: 'Trade value of the whole roster', yText: v => `${Math.round(v / 1000)}k`,
        note: (t, i) => `${managerLink(t.owner)}${inLeague(league, t)}: ${value(t)} in trade value, average age ${t.age.toFixed(1)}. ${t.corner && `${t.corner}. `}<button type="button" onclick="openRosterAge(${i})" class="link">See the players</button>`,
        open: (t, i) => openRosterAge(i)
    });
    const old = teams.find(t => t.corner === 'Win now'), young = teams.find(t => t.corner === 'Built to last');
    if (redraft) head.answer = `Nobody keeps their players in ${escHtml(league)}, so everyone plays to win now. ${managerLink(teams[0].owner)} has the most valuable roster.`;
    else if (old && young) head.answer = `${managerLink(old.owner)}${inLeague(league, old)} has the most valuable of the older teams, and ${managerLink(young.owner)}${inLeague(league, young)} the most valuable of the young ones.`;
    box.innerHTML = `
        ${toolHead(head)}
        ${chartAndTable(chart, dataTable({
            id: 'contenders', rows: teams, rank: true, first: 5, noun: 'teams', sorted: 1, detail: rosterAgeHtml, cols: [
                { label: 'Team', value: t => t.owner, html: t => nameCell(managerLink(t.owner), league === 'ALL' ? escHtml(t.league) : t.corner) },
                { label: 'Value', full: 'Trade value of the whole roster', num: true, value: t => t.total, html: t => strongHtml(value(t)) },
                { label: 'Age', full: 'Average age of the 10 best players', num: true, asc: true, value: t => t.age, html: t => t.age.toFixed(1) }
            ]
        }))}
        ${expander('How value and age are worked out', `
            <p>The value adds up today's trade value of every player on the roster. Draft picks aren't part of it. The age is the average of the 10 most valuable players, and the more a player is worth, the more their age counts.</p>
            <p>The dashed lines in the chart are the team in the middle for each number, so a team in the top right corner is older and worth more than most.</p>`)}`;
}

// The players behind a team's value and age
const rosterAgeHtml = t => `
    ${t.corner && cornerNote(t.corner, ROSTER_CORNERS)}
    <p class="eyebrow mt-3 first:mt-0">The 10 most valuable players</p>
    <ul class="divide-y divide-line/60 text-sm">${t.best.map(p => `
        <li class="flex items-baseline gap-3 py-1.5">
            <span class="min-w-0 flex-1 break-words">${playerLink(p.name)}</span>
            <span class="note shrink-0">${p.age ? `age ${p.age}` : ''}</span>
            <span class="w-14 shrink-0 text-right tabular-nums text-slate-100">${Math.round(p.val).toLocaleString()}</span>
        </li>`).join('')}</ul>`;

function openRosterAge(i) {
    const t = dotCharts['contender-dots'].dots[i];
    openPanel({
        title: t.owner, sub: `${leagueLink(t.league, { cls: 'link' })}, roster today`,
        body: `<div class="grid grid-cols-2 gap-2">${statTile('Roster value', Math.round(t.total).toLocaleString(), 'in trades, without draft picks')}${statTile('Average age', t.age.toFixed(1), 'of the 10 best players')}</div><div>${rosterAgeHtml(t)}</div>`
    });
}

// --- LINEUP IQ ---
// benchOnly leaves out no-bench leagues (for awards and the all-league view)
function lineupIqRows(league, season, benchOnly) {
    const rows = {};
    buildHubData().lineups.forEach(l => {
        if (league !== 'ALL' && l.league !== league) return;
        if (benchOnly && hasNoBench(l.league)) return;
        if (season !== 'ALL' && String(l.season) !== String(season)) return;
        const k = season === 'ALL' ? l.owner : `${l.owner}||${l.league}`;
        const r = rows[k] = rows[k] || { owner: l.owner, league: season === 'ALL' ? 'All leagues' : l.league, score: 0, optimal: 0, weeks: 0, perfect: 0, mvp: {} };
        r.score += l.score; r.optimal += l.optimal; r.weeks++;
        if (l.optimal - l.score < 0.01) r.perfect++;
        l.starters.forEach(s => { r.mvp[s.name] = (r.mvp[s.name] || 0) + s.pts; });
    });
    return Object.values(rows).map(r => {
        const best = Object.entries(r.mvp).sort((a, b) => b[1] - a[1])[0];
        return { ...r, iq: r.optimal ? r.score / r.optimal : 0, left: r.optimal - r.score, mvpName: best ? best[0] : '', mvpPts: best ? best[1] : 0 };
    }).sort((a, b) => b.iq - a.iq);
}

function renderLineupIQ(league, season) {
    const box = document.getElementById('lineup-iq'), title = 'Lineup IQ', all = league === 'ALL';
    if (isHistoryOnly(league)) { box.innerHTML = toolMissing(title, league, 'lineups'); return; }
    const rows = lineupIqRows(league, season, all), several = all && season !== 'ALL', share = r => pct1(r.mvpPts / (r.score || 1));
    const head = {
        title, scope: `${leagueScope(league)}, ${season === 'ALL' ? 'all seasons' : season}`, question: 'Who starts the right players?',
        text: 'Lineup IQ is the points a team scored as a share of its best possible lineup each week.'
    };
    if (!rows.length) { box.innerHTML = `${toolHead(head)}${emptyNote(`No finished weeks in the ${season} season yet.`)}`; return; }
    const table = { rows, rank: true, first: 5, noun: season === 'ALL' ? 'managers' : 'teams' };
    const team = { label: season === 'ALL' ? 'Manager' : 'Team', value: r => r.owner, html: r => nameCell(toolTeam(r, season), several && escHtml(r.league)) };
    if (!all && hasNoBench(league)) {
        box.innerHTML = `
            ${toolHead({ ...head, answer: `Everyone, every week: ${escHtml(league)} has no bench, so nobody can be left out.`, text: 'What does differ is who carries each team.' })}
            <div class="card overflow-hidden">${dataTable({ ...table, id: 'best-players', rows: rows.sort((a, b) => b.mvpPts - a.mvpPts), sorted: 2, cols: [
                { ...team, html: r => nameCell(toolTeam(r, season), `<span class="sm:hidden">${playerLink(r.mvpName)}</span>`) },
                { label: 'Best player', from: 'sm', fold: false, value: r => r.mvpName, html: r => playerLink(r.mvpName) },
                { label: 'Points', full: 'Points of the best player', num: true, value: r => r.mvpPts, html: r => strongHtml(pointsText(r.mvpPts)) },
                { label: 'Share', full: 'Share of the team\'s points', num: true, value: r => r.mvpPts / (r.score || 1), html: share }
            ] })}</div>`;
        return;
    }
    const best = rows[0], left = [...rows].sort((a, b) => b.left - a.left)[0], name = r => `${toolTeam(r, season)}${several ? inLeague(league, r) : ''}`;
    head.answer = `${name(best)}, with ${pct1(best.iq)} of the points there were to get. ${name(left)} left the most on the bench: ${pointsText(left.left)} points.`;
    box.innerHTML = `
        ${toolHead(head)}
        <div class="card overflow-hidden">${dataTable({ ...table, id: 'lineup-iq', sorted: 1, detail: r => lineupIqDetail(r, league, season), cols: [
            team,
            { label: 'IQ', full: 'Lineup IQ', num: true, value: r => r.iq, html: r => strongHtml(pct1(r.iq)) },
            { label: 'On bench', full: 'Points left on the bench', num: true, from: 'xs', value: r => r.left, html: r => pointsText(r.left) },
            { label: 'Perfect weeks', num: true, from: 'md', value: r => r.perfect, html: r => `${r.perfect} of ${r.weeks}` },
            { label: 'Best player', from: 'md', value: r => r.mvpName, html: r => `${playerLink(r.mvpName)}<span class="note block">${pointsText(r.mvpPts)} points, ${share(r)} of the team's</span>` }
        ] })}</div>
        ${expander('How Lineup IQ is worked out', `
            <p>For every finished week, the best possible lineup is the one that would have scored the most with the players on the roster that week. A Lineup IQ of 100% means a perfect lineup every time. The playoffs count too, but not consolation games and bye weeks.</p>
            <p>The best player is the one who scored the most points as a starter.${all ? ` ${noBenchText()}` : ''}</p>`)}`;
}

// Why a league isn't in the lineup tools
function noBenchText() {
    const leagues = Object.keys(globalMasterData).filter(l => Array.isArray(globalMasterData[l]) && hasNoBench(l));
    return leagues.length ? `Leagues without a bench (${escHtml(leagues.join(', '))}) are left out, because every lineup there is the best possible one.` : '';
}

// The weeks that cost a team the most points, each with the change that would have helped most
function lineupIqDetail(r, league, season) {
    const inRow = l => season !== 'ALL' ? l.league === r.league && String(l.season) === season : league === 'ALL' ? !hasNoBench(l.league) : l.league === league;
    const weeks = buildHubData().lineups.filter(l => l.owner === r.owner && inRow(l) && l.optimal - l.score >= 0.01).sort((a, b) => (b.optimal - b.score) - (a.optimal - a.score));
    if (!weeks.length) return '<p class="note">Every lineup was the best possible one.</p>';
    return `<div class="max-w-xl"><p class="eyebrow mt-3 md:mt-0">Weeks with the most points left on the bench</p>${moreList(`lineup-weeks-${r.owner}-${r.league}`, weeks, l => {
        const swap = bestBenchSwap(l.starters, l.bench), week = gameLink(l.league, l.season, l.weekNum, l.owner, `Week ${l.weekNum}${season === 'ALL' ? `, ${l.season}` : ''}`);
        return detailLine(`${week}${season === 'ALL' ? inLeague(league, l) : ''}`, (l.optimal - l.score).toFixed(1), swap
            ? `Started ${escHtml(swap.out.name)} (${swap.out.pts.toFixed(1)}) over ${escHtml(swap.in.name)} (${swap.in.pts.toFixed(1)})` : `Scored ${l.score.toFixed(1)} of a possible ${l.optimal.toFixed(1)}`);
    }, { first: 5, noun: 'weeks', cls: 'divided' })}</div>`;
}

// --- BEST BALL ---
// One league-season replayed with every team's best possible lineup each week (the "optimal" score the
// syncs save with each lineup). Same schedule, same median game where the league plays one.
// Returns null when the season has no lineup history. flips: the games that would have gone another way
function bestBallTable(league, season) {
    const games = regularSeasonGames(league, season);
    const optimal = {};
    let any = false;
    buildHubData().lineups.forEach(l => {
        if (l.league !== league || String(l.season) !== String(season)) return;
        optimal[`${l.owner}||${l.weekNum}`] = l.optimal;
        any = true;
    });
    if (!games.length || !any) return null;
    const t = {};
    const T = o => t[o] = t[o] || { owner: o, w: 0, l: 0, t: 0, pf: 0, bw: 0, bl: 0, bt: 0, bpf: 0, flips: [] };
    const median = hasMedianGame(league, season);
    const weeks = {};
    games.forEach(g => {
        // A team with no saved lineup that week (it scored 0) keeps its real score
        const b1 = Math.max(g.s1, optimal[`${g.t1}||${g.weekNum}`] || 0), b2 = Math.max(g.s2, optimal[`${g.t2}||${g.weekNum}`] || 0);
        [[g.t1, g.s1, g.s2, b1, b2, g.t2], [g.t2, g.s2, g.s1, b2, b1, g.t1]].forEach(([o, my, opp, bMy, bOpp, rival]) => {
            const r = T(o);
            r.pf += my; r.bpf += bMy;
            if (my > opp) r.w++; else if (my < opp) r.l++; else r.t++;
            if (bMy > bOpp) r.bw++; else if (bMy < bOpp) r.bl++; else r.bt++;
            if (Math.sign(my - opp) !== Math.sign(bMy - bOpp)) r.flips.push({ week: g.weekNum, rival, my, opp, bMy, bOpp });
        });
        if (median) {
            const wk = weeks[g.weekNum] = weeks[g.weekNum] || { real: [], best: [] };
            wk.real.push([g.t1, g.s1], [g.t2, g.s2]);
            wk.best.push([g.t1, b1], [g.t2, b2]);
        }
    });
    Object.values(weeks).forEach(wk => {
        medianResults(wk.real).forEach(([o, res]) => { t[o][res]++; });
        medianResults(wk.best).forEach(([o, res]) => { t[o]['b' + res]++; });
    });
    const rows = Object.values(t);
    const rank = (wins, pf, key) => [...rows].sort((a, b) => wins(b) - wins(a) || pf(b) - pf(a)).forEach((r, i) => { r[key] = i + 1; });
    rank(r => r.w + r.t / 2, r => r.pf, 'rank');
    rank(r => r.bw + r.bt / 2, r => r.bpf, 'bRank');
    rows.forEach(r => { r.swing = (r.bw + r.bt / 2) - (r.w + r.t / 2); r.left = r.bpf - r.pf; });
    return rows.sort((a, b) => a.bRank - b.bRank);
}

const bestBallRecord = r => recordHtml({ w: r.bw, l: r.bl, t: r.bt });
const bestBallChange = r => `${bestBallRecord(r)} instead of ${recordHtml(r)}`;

function renderBestBall(league, season) {
    const box = document.getElementById('best-ball'), title = 'Best ball', all = league === 'ALL';
    if (isHistoryOnly(league)) { box.innerHTML = toolMissing(title, league, 'lineups'); return; }
    const s = season === 'ALL' ? lastPlayedSeason(league) : Number(season);
    const leagues = Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k]) && !isAwardExcluded(k)).filter(l => all || l === league).sort();
    // up: who would gain the most wins, down: who would lose the most
    const tables = leagues.filter(l => !hasNoBench(l)).map(l => ({ league: l, rows: bestBallTable(l, s) })).filter(x => x.rows).map(x => ({
        ...x, up: [...x.rows].filter(r => r.swing > 0).sort((a, b) => b.swing - a.swing || b.left - a.left)[0], down: [...x.rows].filter(r => r.swing < 0).sort((a, b) => a.swing - b.swing)[0]
    }));
    const head = {
        title, scope: `${leagueScope(league)}, ${seasonScope(season, s)}`, question: 'What if every lineup had been perfect?',
        text: `In best ball, your best possible lineup counts automatically every week.${!tables.length ? '' : all ? ' Open a league to see how it would stand.' : ' These would be the standings.'}`
    };
    if (!tables.length) {
        box.innerHTML = `${toolHead(head)}${emptyNote(!all && hasNoBench(league) ? `${league} has no bench, so every lineup already is the best possible one.` : `No finished weeks in the ${s} season yet.`)}`;
        return;
    }
    const most = (key, sign) => tables.filter(x => x[key]).sort((a, b) => sign * (b[key].swing - a[key].swing)).map(x => ({ league: x.league, ...x[key] }))[0];
    const changes = [most('up', 1), most('down', -1)].filter(Boolean).map(r => `${toolTeam(r, s)}${inLeague(league, r)} would have gone ${bestBallChange(r)}`);
    head.answer = changes.length ? `${changes.join(', and ')}.` : '';
    const who = (x, key) => x[key] ? `${toolTeam({ ...x[key], league: x.league }, s)}<span class="note block">${bestBallChange(x[key])}</span>` : '–';
    const line = (x, key, text) => x[key] ? `<span class="note block md:hidden">${text}: ${escHtml(x[key].owner)}, ${bestBallChange(x[key])}</span>` : '';
    box.innerHTML = `
        ${toolHead(head)}
        <div class="card overflow-hidden">${all ? dataTable({
            id: 'best-ball', rows: tables, detail: x => `<div class="well -mx-4 overflow-hidden rounded-none border-x-0 sm:mx-0 sm:rounded-lg sm:border-x">${bestBallRows(x, s)}</div>`, cols: [
                { label: 'League', html: x => `<span class="font-semibold text-white">${escHtml(x.league)}</span>${line(x, 'up', 'Gains most')}${line(x, 'down', 'Loses most')}` },
                { label: 'Would gain the most', from: 'md', fold: false, html: x => who(x, 'up') },
                { label: 'Would lose the most', from: 'md', fold: false, html: x => who(x, 'down') }
            ]
        }) : bestBallRows(tables[0], s, 5)}</div>
        ${expander('How best ball is worked out', `
            <p>Every regular season game is played again, this time with the best lineup both teams could have started that week. Teams are ranked by their new record, then by points.${all ? ` ${noBenchText()}` : ''}</p>`)}`;
}

function bestBallRows({ league, rows }, season, first = 0) {
    return dataTable({
        id: `best-ball-${league}`, rows, rank: true, first, noun: 'teams', sorted: 1, detail: r => bestBallDetail(r, league, season), cols: [
            { label: 'Team', value: r => r.owner, html: r => nameCell(teamLink(league, season, r.owner), `<span class="md:hidden">really ${recordHtml(r)}, ${ordinalSuffix(r.rank)}</span>`) },
            { label: 'Best ball', full: 'Record in best ball', num: true, value: r => r.bw + r.bt / 2, html: r => strongHtml(bestBallRecord(r)) },
            { label: 'Real record', num: true, from: 'md', fold: false, value: r => r.w + r.t / 2, html: r => `${recordHtml(r)}, ${ordinalSuffix(r.rank)}` },
            { label: 'Wins', full: 'Wins gained or lost', num: true, value: r => r.swing, html: r => `<span class="font-semibold ${r.swing > 0 ? 'text-emerald-300' : r.swing < 0 ? 'text-rose-300' : 'text-slate-400'}">${r.swing > 0 ? '+' : r.swing < 0 ? '\u2212' : ''}${Math.abs(r.swing)}</span>` },
            { label: 'On bench', full: 'Points left on the bench', num: true, from: 'md', value: r => r.left, html: r => pointsText(r.left) }
        ]
    });
}

const bestBallDetail = (r, league, season) => r.flips.length ? `
    <div class="max-w-xl">
        <p class="eyebrow mt-3 md:mt-0">Games that would have gone the other way</p>
        <div class="divided">${r.flips.map(f => detailLine(`${gameLink(league, season, f.week, r.owner, `Week ${f.week}`)} against ${escHtml(f.rival)}`,
            `<span class="tag ${f.bMy > f.bOpp ? 'tag-good' : f.bMy < f.bOpp ? 'tag-bad' : ''}">${f.bMy > f.bOpp ? 'Now a win' : f.bMy < f.bOpp ? 'Now a loss' : 'Now a tie'}</span>`,
            `${f.my.toFixed(1)} – ${f.opp.toFixed(1)}, at best ${f.bMy.toFixed(1)} – ${f.bOpp.toFixed(1)}`)).join('')}</div>
    </div>` : '<p class="note">No game would have gone the other way.</p>';

// --- WAIVER WIRE ---
function renderPickupReport(league, season) {
    const box = document.getElementById('pickup-report'), title = 'Waiver wire', all = league === 'ALL';
    if (isHistoryOnly(league)) { box.innerHTML = toolMissing(title, league, 'pickups'); return; }
    const hub = buildHubData();
    const inScope = x => (all || x.league === league) && (season === 'ALL' || String(x.season) === String(season));
    const byOwner = {};
    hub.pickups.filter(inScope).forEach(p => {
        const r = byOwner[`${p.owner}||${p.league}`] = byOwner[`${p.owner}||${p.league}`] || { owner: p.owner, league: p.league, adds: 0, pts: 0, spent: 0, best: null, trades: 0, list: [] };
        r.adds++; r.pts += p.pts; r.spent += p.bid;
        if (!r.best || p.pts > r.best.pts) r.best = p;
        r.list.push(p);
    });
    hub.trades.filter(inScope).forEach(t => t.sides.forEach(s => { const r = byOwner[`${s.owner}||${t.league}`]; if (r) r.trades++; }));
    const rows = Object.values(byOwner).sort((a, b) => b.pts - a.pts), best = rows[0];
    const head = {
        title, scope: `${leagueScope(league)}, ${season === 'ALL' ? 'all seasons' : season}`, question: 'Who finds the most points on the waiver wire?',
        text: `Points from players a team picked up, in the weeks it started them.${all && best && hasNoBench(best.league) ? ` ${escHtml(best.league)} has no bench, so pickups there start more often.` : ''}`
    };
    if (!rows.length) { box.innerHTML = `${toolHead(head)}${emptyNote(`No pickups in the ${season} season yet.`)}`; return; }
    head.answer = best.pts ? `${toolTeam(best, season)}${inLeague(league, best)}: ${pointsText(best.pts)} points from ${plural(best.adds, 'pickup')}.` : 'Nobody has started one of their pickups yet.';
    box.innerHTML = `
        ${toolHead(head)}
        <div class="card overflow-hidden">${dataTable({
            id: 'pickups', rows, rank: true, first: 5, noun: 'teams', sorted: 1, detail: r => pickupDetail(r, season), cols: [
                { label: 'Team', value: r => r.owner, html: r => nameCell(toolTeam(r, season), all && escHtml(r.league)) },
                { label: 'Points', full: 'Points from pickups', num: true, value: r => r.pts, html: r => strongHtml(pointsText(r.pts)) },
                { label: 'Pickups', num: true, from: 'xs', value: r => r.adds, html: r => r.adds },
                { label: 'Best pickup', from: 'md', fold: false, value: r => r.best.pts, html: r => r.best.pts ? `${playerLink(r.best.player.name)}<span class="note block">${pointsText(r.best.pts)} points</span>` : '–' },
                { label: 'Trades', num: true, from: 'sm', value: r => r.trades, html: r => r.trades }
            ]
        })}</div>
        ${expander('What counts as a pickup', `
            <p>Every waiver claim and every free agent a team added. A player's points count from the week they were picked up, and only in weeks they were in the starting lineup. The playoffs count too, but not consolation games and bye weeks. When a team picks up the same player again in a season, the points from then on count for the new pickup.</p>`)}`;
}

function pickupDetail(r, season) {
    const list = r.list.filter(p => p.pts > 0).sort((a, b) => b.pts - a.pts);
    return `
        <div class="max-w-xl">
            ${r.spent ? factList([['Waiver budget spent', `$${Math.round(r.spent).toLocaleString()}`], ['Points per dollar', (r.pts / r.spent).toFixed(1)]]) : ''}
            ${list.length ? `<p class="eyebrow mt-3">Best pickups</p>${moreList(`pickups-${r.owner}-${r.league}`, list, p => detailLine(playerLink(p.player.name), pointsText(p.pts),
                `Picked up in Week ${p.weekNum}${season === 'ALL' ? `, ${p.season}` : ''}${p.bid ? ` for $${Math.round(p.bid)}` : ''}, ${plural(p.starts, 'start')}`), { first: 5, noun: 'pickups', cls: 'divided' })}`
                : '<p class="note">None of these pickups scored a point as a starter.</p>'}
        </div>`;
}
