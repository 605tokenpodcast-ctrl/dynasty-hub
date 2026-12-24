// tabs/analytics.js: Analytics tab (Elo, schedule swap, consistency, contender map, lineup IQ, best-ball what-if, pickup report). lineupIqRows is also used by the award builders in app.js.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB: ANALYTICS ---
function initAnalyticsTab() {
    const hub = buildHubData();
    const leagues = [...new Set(Object.values(hub.seasons).map(s => s.league))].sort();
    ['analytics-league', 'awardcenter-league', 'weeklyawards-league', 'review-league'].forEach(id => {
        const sel = document.getElementById(id);
        if (!sel) return;
        const first = id === 'review-league' ? null : sel.options[0];
        sel.innerHTML = '';
        if (first) sel.appendChild(first);
        leagues.forEach(l => sel.appendChild(new Option(l, l)));
    });
    populateSeasonSelect('analytics-season', 'analytics-league', true);
    populateSeasonSelect('awardcenter-season', 'awardcenter-league', false);
    populateSeasonSelect('weeklyawards-season', 'weeklyawards-league', false);
    populateSeasonSelect('review-season', 'review-league', false);
    populateAwardWeeks();
    applyLeagueDeepLink();
}

// ?league=&season=&week= (from the Post to Sleeper links) pick that league on the two award tabs and the review tab
// Read once at load: the tabs' own URL updates drop these params
const LEAGUE_LINK_PARAMS = new URLSearchParams(window.location.search);
function applyLeagueDeepLink() {
    const params = LEAGUE_LINK_PARAMS;
    if (params.get('tab') === 'playoffs') return; // that link's league and season are for the Title Race
    const pick = (id, v) => {
        const sel = document.getElementById(id);
        if (!sel || !v || ![...sel.options].some(o => o.value === v)) return false;
        sel.value = v;
        return true;
    };
    const league = params.get('league'), season = params.get('season'), week = params.get('week');
    if (pick('awardcenter-league', league)) populateSeasonSelect('awardcenter-season', 'awardcenter-league', false);
    pick('awardcenter-season', season);
    if (pick('weeklyawards-league', league)) populateSeasonSelect('weeklyawards-season', 'weeklyawards-league', false);
    if (pick('weeklyawards-season', season) || league) populateAwardWeeks();
    pick('weeklyawards-week', week);
    if (pick('review-league', league)) populateSeasonSelect('review-season', 'review-league', false);
    pick('review-season', season);
}

function seasonsFor(league) {
    const hub = buildHubData();
    return [...new Set(Object.values(hub.seasons).filter(s => !league || league === 'ALL' || s.league === league).map(s => s.season))].sort(seasonSort);
}

function populateSeasonSelect(seasonId, leagueId, withAll) {
    const sel = document.getElementById(seasonId);
    if (!sel) return;
    const prev = sel.value;
    const seasons = seasonsFor(document.getElementById(leagueId).value);
    sel.innerHTML = '';
    if (withAll) sel.appendChild(new Option('All-Time', 'ALL'));
    seasons.forEach(s => sel.appendChild(new Option(`${s} Season`, s)));
    if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
    else if (seasons.length) sel.value = String(seasons[0]);
}

function renderAnalytics() {
    const league = document.getElementById('analytics-league').value;
    const season = document.getElementById('analytics-season').value;
    renderEloSection(league);
    renderScheduleSwap(league, season);
    renderConsistency(league, season);
    renderContenderMap(league);
    renderLineupIQ(league, season);
    renderBestBall(league, season);
    renderPickupReport(league, season);
}

function onAnalyticsLeagueChange() {
    populateSeasonSelect('analytics-season', 'analytics-league', true);
    renderAnalytics();
}

// SERIES_COLORS: moved to config.js

function renderEloSection(league) {
    const hub = buildHubData();
    const elo = league === 'ALL' ? hub.elo : computeElo(hub.games, league);
    const rows = elo.table.filter(r => r.games >= 10);
    document.getElementById('elo-table').innerHTML = rows.length ? `
        <table class="w-full text-left text-sm border-collapse">
            <thead class="bg-slate-900 text-slate-400 text-xs uppercase"><tr>
                <th class="p-3">#</th><th class="p-3">Manager</th><th class="p-3">Elo</th><th class="p-3">Peak</th><th class="p-3">Record</th>
            </tr></thead>
            <tbody class="divide-y divide-slate-800">${rows.map((r, i) => `
                <tr class="hover:bg-slate-800/40">
                    <td class="p-3 text-slate-500 font-bold">${i + 1}</td>
                    <td class="p-3 font-bold text-accent">${escHtml(r.owner)}</td>
                    <td class="p-3 font-mono font-bold text-emerald-400">${Math.round(r.rating)}</td>
                    <td class="p-3 text-xs text-slate-300">${Math.round(r.peak.rating)} <span class="text-slate-500">(${escHtml(r.peak.season)} ${escHtml(r.peak.week)})</span></td>
                    <td class="p-3 text-xs text-slate-300">${r.w}-${r.l}${r.t ? '-' + r.t : ''}</td>
                </tr>`).join('')}
            </tbody>
        </table>` : '<p class="text-xs text-slate-500 p-4">Not enough games yet.</p>';
    document.getElementById('elo-chart').innerHTML = eloChartSvg(rows.slice(0, 8));
}

// End-of-season Elo for the top managers: a line chart with a hover tooltip per point
function eloChartSvg(rows) {
    const pts = rows.flatMap(r => r.history);
    if (pts.length < 2) return '<p class="text-xs text-slate-500">Not enough seasons yet.</p>';
    const W = 760, H = 280, L = 44, R = rows.length <= 4 ? 110 : 16, T = 12, B = 28;
    const seasons = [...new Set(pts.map(p => p.season))].sort((a, b) => a - b);
    const minR = Math.floor(Math.min(...pts.map(p => p.rating)) / 50) * 50;
    const maxR = Math.ceil(Math.max(...pts.map(p => p.rating)) / 50) * 50;
    const x = s => L + (seasons.length === 1 ? 0 : (seasons.indexOf(s) / (seasons.length - 1)) * (W - L - R));
    const y = r => T + (1 - (r - minR) / Math.max(1, maxR - minR)) * (H - T - B);
    const grid = [];
    for (let v = minR; v <= maxR; v += 50) grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#334155" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="10" fill="#94a3b8">${v}</text>`);
    const xLabels = seasons.map(s => `<text x="${x(s)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#94a3b8">${s}</text>`);
    const lines = rows.map((r, i) => {
        const c = SERIES_COLORS[i];
        const d = r.history.map((p, j) => `${j ? 'L' : 'M'}${x(p.season).toFixed(1)},${y(p.rating).toFixed(1)}`).join(' ');
        const last = r.history[r.history.length - 1];
        const dots = r.history.map(p => `<circle cx="${x(p.season)}" cy="${y(p.rating)}" r="4" fill="${c}" stroke="#1e293b" stroke-width="2"><title>${escHtml(r.owner)} • ${p.season}: ${Math.round(p.rating)}</title></circle><circle cx="${x(p.season)}" cy="${y(p.rating)}" r="10" fill="transparent"><title>${escHtml(r.owner)} • ${p.season}: ${Math.round(p.rating)}</title></circle>`).join('');
        // Direct labels only when they fit; the legend always names every line
        const label = rows.length <= 4 ? `<text x="${x(last.season) + 8}" y="${y(last.rating) + 4}" font-size="10" fill="#e2e8f0">${escHtml(r.owner)}</text>` : '';
        return `<path d="${d}" fill="none" stroke="${c}" stroke-width="2"/>${dots}${label}`;
    });
    const legend = rows.map((r, i) => `<span class="inline-flex items-center gap-1 mr-3"><span class="inline-block w-3 h-0.5" style="background:${SERIES_COLORS[i]}"></span>${escHtml(r.owner)}</span>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="w-full h-auto" role="img" aria-label="End-of-season Elo rating by manager">${grid.join('')}${xLabels.join('')}${lines.join('')}</svg>
        <div class="text-[11px] text-slate-400 mt-2">${legend}</div>`;
}

function regularSeasonGames(league, season) {
    return buildHubData().games.filter(g => g.league === league && String(g.season) === String(season) && g.weekNum < playoffStartWeek(g.league, g.season));
}

function renderScheduleSwap(league, season) {
    const box = document.getElementById('schedule-swap');
    if (league === 'ALL' || season === 'ALL') {
        box.innerHTML = '<p class="text-xs text-slate-500">Pick one league and one season to see the schedule swap grid.</p>';
        return;
    }
    const games = regularSeasonGames(league, season);
    const score = {}, opp = {};
    games.forEach(g => {
        [[g.t1, g.s1, g.t2], [g.t2, g.s2, g.t1]].forEach(([o, s, op]) => {
            (score[o] = score[o] || {})[g.weekNum] = s;
            (opp[o] = opp[o] || {})[g.weekNum] = op;
        });
    });
    const owners = Object.keys(score).sort();
    if (!owners.length) { box.innerHTML = '<p class="text-xs text-slate-500">No regular-season games yet.</p>'; return; }
    const cell = (a, b) => {
        let w = 0, l = 0;
        Object.keys(opp[b] || {}).forEach(wk => {
            if (score[a][wk] === undefined) return;
            let o = opp[b][wk];
            if (o === a) o = b; // a would have played b that week
            const theirs = (score[o] || {})[wk];
            if (theirs === undefined) return;
            if (score[a][wk] > theirs) w++; else if (score[a][wk] < theirs) l++;
        });
        return { w, l };
    };
    box.innerHTML = `
        <table class="keep-table text-xs border-collapse">
            <thead><tr><th class="p-2 text-left text-slate-400">Team ↓ / Schedule →</th>${owners.map(o => `<th class="p-2 text-slate-400 font-semibold whitespace-nowrap">${escHtml(o)}</th>`).join('')}</tr></thead>
            <tbody>${owners.map(a => `<tr class="border-t border-slate-800"><td class="p-2 font-bold text-accent whitespace-nowrap">${escHtml(a)}</td>${owners.map(b => {
                const r = cell(a, b);
                const pct = r.w + r.l ? r.w / (r.w + r.l) : 0;
                const own = a === b;
                return `<td title="${escHtml(a)} with ${escHtml(b)}'s schedule: ${r.w}-${r.l}" class="p-2 text-center font-mono ${own ? 'font-extrabold text-white ring-1 ring-accent' : 'text-slate-200'}" style="background: rgba(57,135,229,${(pct * 0.55).toFixed(2)})">${r.w}-${r.l}</td>`;
            }).join('')}</tr>`).join('')}</tbody>
        </table>
        <p class="text-[11px] text-slate-500 mt-2">Each row is a team's real weekly scores played against the column team's schedule. The outlined cell is the actual record.</p>`;
}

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

// Generic single-series scatter with direct labels and per-dot tooltips
function scatterSvg(points, xLabel, yLabel, fmtX, fmtY, quadrants) {
    if (points.length < 2) return '<p class="text-xs text-slate-500">Not enough data yet.</p>';
    const W = 760, H = 340, L = 56, R = 16, T = 16, B = 40;
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const pad = (lo, hi) => { const d = (hi - lo) || 1; return [lo - d * 0.08, hi + d * 0.08]; };
    const [x0, x1] = pad(Math.min(...xs), Math.max(...xs));
    const [y0, y1] = pad(Math.min(...ys), Math.max(...ys));
    const X = v => L + (v - x0) / (x1 - x0) * (W - L - R);
    const Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
    const med = a => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
    const mx = med(xs), my = med(ys);
    const q = quadrants ? `
        <line x1="${X(mx)}" x2="${X(mx)}" y1="${T}" y2="${H - B}" stroke="#475569" stroke-dasharray="4 4"/>
        <line x1="${L}" x2="${W - R}" y1="${Y(my)}" y2="${Y(my)}" stroke="#475569" stroke-dasharray="4 4"/>
        <text x="${W - R - 4}" y="${T + 12}" text-anchor="end" font-size="11" fill="#94a3b8">${quadrants[0]}</text>
        <text x="${L + 4}" y="${T + 12}" font-size="11" fill="#94a3b8">${quadrants[1]}</text>
        <text x="${L + 4}" y="${H - B - 6}" font-size="11" fill="#94a3b8">${quadrants[2]}</text>
        <text x="${W - R - 4}" y="${H - B - 6}" text-anchor="end" font-size="11" fill="#94a3b8">${quadrants[3]}</text>` : '';
    const dots = points.map(p => `
        <circle cx="${X(p.x)}" cy="${Y(p.y)}" r="5" fill="${SERIES_COLORS[0]}" stroke="#1e293b" stroke-width="2"/>
        <circle cx="${X(p.x)}" cy="${Y(p.y)}" r="11" fill="transparent"><title>${escHtml(p.tip)}</title></circle>
        ${p.label ? `<text x="${X(p.x) + 8}" y="${Y(p.y) + 3}" font-size="10" fill="#cbd5e1">${escHtml(p.label)}</text>` : ''}`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="w-full h-auto" role="img" aria-label="${escHtml(yLabel)} against ${escHtml(xLabel)}">
        <line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" stroke="#334155"/>
        <line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" stroke="#334155"/>
        <text x="${L}" y="${H - B + 14}" font-size="10" fill="#94a3b8">${fmtX(x0)}</text>
        <text x="${W - R}" y="${H - B + 14}" text-anchor="end" font-size="10" fill="#94a3b8">${fmtX(x1)}</text>
        <text x="${L - 6}" y="${T + 8}" text-anchor="end" font-size="10" fill="#94a3b8">${fmtY(y1)}</text>
        <text x="${L - 6}" y="${H - B}" text-anchor="end" font-size="10" fill="#94a3b8">${fmtY(y0)}</text>
        <text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#cbd5e1">${escHtml(xLabel)}</text>
        <text x="14" y="${(T + H - B) / 2}" text-anchor="middle" font-size="11" fill="#cbd5e1" transform="rotate(-90 14 ${(T + H - B) / 2})">${escHtml(yLabel)}</text>
        ${q}${dots}</svg>`;
}

function renderConsistency(league, season) {
    const s = season === 'ALL' ? String(seasonsFor(league)[0] || '') : season;
    const teams = teamSeasonScores(league, s).filter(t => t.scores.length >= 3 && t.scores.some(x => x > 0)).map(t => ({ ...t, ...meanSd(t.scores) }));
    const many = league === 'ALL';
    document.getElementById('consistency-title').innerText = `📏 Consistency (${s} regular season)`;
    document.getElementById('consistency-chart').innerHTML = scatterSvg(
        teams.map(t => ({ x: t.mean, y: t.sd, label: many ? '' : t.owner, tip: `${t.owner} (${t.league} ${t.season}): avg ${t.mean.toFixed(1)}, swing ±${t.sd.toFixed(1)}` })),
        'Average weekly score', 'Week-to-week swing (std. dev.)', v => v.toFixed(0), v => v.toFixed(0),
        ['Boom or bust contender', 'Chaos merchant', 'Steady basement', 'Steady contender']);
    const sorted = [...teams].sort((a, b) => (a.sd / a.mean) - (b.sd / b.mean));
    document.getElementById('consistency-list').innerHTML = sorted.length ? `
        <p><span class="text-emerald-400 font-bold">Mr. Consistent:</span> ${escHtml(sorted[0].owner)} <span class="text-slate-500">(±${sorted[0].sd.toFixed(1)} on ${sorted[0].mean.toFixed(1)} avg, ${escHtml(sorted[0].league)})</span></p>
        <p><span class="text-rose-400 font-bold">Boom-Bust King:</span> ${escHtml(sorted[sorted.length - 1].owner)} <span class="text-slate-500">(±${sorted[sorted.length - 1].sd.toFixed(1)} on ${sorted[sorted.length - 1].mean.toFixed(1)} avg, ${escHtml(sorted[sorted.length - 1].league)})</span></p>` : '';
}

function renderContenderMap(league) {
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
            const core = roster.slice(0, 10).filter(p => p.age);
            if (core.length < 5) return;
            const total = roster.reduce((a, b) => a + b.val, 0);
            const coreVal = core.reduce((a, b) => a + b.val, 0) || 1;
            const age = core.reduce((a, b) => a + b.age * b.val, 0) / coreVal;
            teams.push({ owner: getMasterOwner(r[0]), league: lg, total, age });
        });
    });
    const box = document.getElementById('contender-chart');
    if (isHistoryOnly(league)) { box.innerHTML = historyOnlyNote(); return; }
    if (!Object.keys(playerMeta).length) {
        box.innerHTML = '<p class="text-xs text-slate-500">Player ages arrive with the next data sync (player_meta.json).</p>';
        return;
    }
    box.innerHTML = scatterSvg(
        teams.map(t => ({ x: t.age, y: t.total, label: league === 'ALL' ? '' : t.owner, tip: `${t.owner} (${t.league}): ${Math.round(t.total).toLocaleString()} value, core age ${t.age.toFixed(1)}` })),
        'Value-weighted age of top 10 players', 'Total roster value', v => v.toFixed(1), v => Math.round(v / 1000) + 'k',
        ['Win now', 'Built to last', 'Rebuilding', 'Stuck in the middle']);
}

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
    const rows = lineupIqRows(league, season, league === 'ALL');
    document.getElementById('lineup-iq').innerHTML = rows.length ? `
        <table class="w-full text-left text-sm border-collapse">
            <thead class="bg-slate-900 text-slate-400 text-xs uppercase"><tr>
                <th class="p-3">Manager</th><th class="p-3">Lineup IQ</th><th class="p-3">Points left on bench</th><th class="p-3">Perfect weeks</th><th class="p-3">Team MVP</th>
            </tr></thead>
            <tbody class="divide-y divide-slate-800">${rows.map(r => `
                <tr class="hover:bg-slate-800/40">
                    <td class="p-3"><span class="font-bold text-accent">${escHtml(r.owner)}</span><br><span class="text-[11px] text-slate-500">${escHtml(r.league)} • ${r.weeks} wks</span></td>
                    <td class="p-3 font-mono font-bold text-emerald-400">${pct1(r.iq)}</td>
                    <td class="p-3 font-mono text-amber-300">${r.left.toFixed(1)}</td>
                    <td class="p-3 font-mono">${r.perfect}</td>
                    <td class="p-3 text-xs text-slate-300">${escHtml(r.mvpName)} <span class="text-slate-500">${r.mvpPts.toFixed(1)} pts (${pct1(r.mvpPts / (r.score || 1))} of team)</span></td>
                </tr>`).join('')}
            </tbody>
        </table>` : isHistoryOnly(league) ? historyOnlyNote('p-4') : '<p class="text-xs text-slate-500 p-4">Lineup data arrives with the next data sync.</p>';
}

// --- ANALYTICS: BEST-BALL WHAT IF ---
// One league-season replayed with every team's best possible lineup each week (the "optimal" score the
// syncs save with each lineup). Same schedule, same median game where the league plays one.
// Returns null when the season has no lineup history.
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
    const T = o => t[o] = t[o] || { owner: o, w: 0, l: 0, t: 0, pf: 0, bw: 0, bl: 0, bt: 0, bpf: 0 };
    const median = hasMedianGame(league, season);
    const weeks = {};
    games.forEach(g => {
        // A team with no saved lineup that week (it scored 0) keeps its real score
        const b1 = Math.max(g.s1, optimal[`${g.t1}||${g.weekNum}`] || 0), b2 = Math.max(g.s2, optimal[`${g.t2}||${g.weekNum}`] || 0);
        [[g.t1, g.s1, g.s2, b1, b2], [g.t2, g.s2, g.s1, b2, b1]].forEach(([o, my, opp, bMy, bOpp]) => {
            const r = T(o);
            r.pf += my; r.bpf += bMy;
            if (my > opp) r.w++; else if (my < opp) r.l++; else r.t++;
            if (bMy > bOpp) r.bw++; else if (bMy < bOpp) r.bl++; else r.bt++;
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

function renderBestBall(league, season) {
    const box = document.getElementById('best-ball');
    if (!box) return;
    if (isHistoryOnly(league)) { box.innerHTML = historyOnlyNote(); return; }
    if (season === 'ALL') { box.innerHTML = '<p class="text-xs text-slate-500">Pick a season to see the best-ball standings.</p>'; return; }
    const leagues = Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k]) && !isAwardExcluded(k))
        .filter(l => league === 'ALL' || l === league);
    const noBench = leagues.filter(hasNoBench);
    const tables = leagues.filter(l => !hasNoBench(l)).map(l => ({ league: l, rows: bestBallTable(l, season) })).filter(x => x.rows);
    const swingTxt = v => v > 0 ? `+${v}` : v < 0 ? `\u2212${-v}` : '0';
    const cards = tables.map(({ league: lg, rows }) => {
        const robbed = [...rows].sort((a, b) => b.swing - a.swing || b.left - a.left)[0];
        const lucky = [...rows].sort((a, b) => a.swing - b.swing)[0];
        const lines = [];
        if (robbed && robbed.swing > 0) lines.push(`Hurt most by lineup calls: <span class="text-slate-200 font-semibold">${escHtml(robbed.owner)}</span> (${swingTxt(robbed.swing)} wins in best ball).`);
        if (lucky && lucky.swing < 0) lines.push(`Got away with the most: <span class="text-slate-200 font-semibold">${escHtml(lucky.owner)}</span> (${swingTxt(lucky.swing)}).`);
        const list = rows.map(r => {
            const move = r.rank - r.bRank;
            const arrow = move > 0 ? `<span class="text-emerald-400">▲${move}</span>` : move < 0 ? `<span class="text-rose-400">▼${-move}</span>` : '<span class="text-slate-500">•</span>';
            const cls = r.swing > 0 ? 'text-emerald-400' : r.swing < 0 ? 'text-rose-400' : 'text-slate-400';
            return `
                <div class="flex items-center gap-2 py-2 border-b border-slate-800 last:border-0">
                    <span class="w-6 text-center font-extrabold text-slate-300">${r.bRank}</span>
                    <span class="w-8 text-center text-xs font-bold">${arrow}</span>
                    <div class="min-w-0 flex-1">
                        <p class="font-bold text-white truncate">${escHtml(r.owner)}</p>
                        <p class="text-[11px] text-slate-400 leading-snug">Best ball <span class="text-slate-200 font-semibold">${r.bw}-${r.bl}${r.bt ? '-' + r.bt : ''}</span> · actual ${fmtRecord(r)} (#${r.rank}) · ${r.left.toFixed(1)} pts left on bench</p>
                    </div>
                    <span class="shrink-0 text-sm font-extrabold ${cls}">${swingTxt(r.swing)} W</span>
                </div>`;
        }).join('');
        return `
            <div class="bg-slate-900/60 border border-slate-800 rounded-xl p-3 sm:p-4">
                <h4 class="font-bold text-accent truncate">${escHtml(lg)} <span class="text-slate-500 font-normal text-xs">${escHtml(String(season))}</span></h4>
                ${lines.length ? `<p class="text-[11px] text-slate-400 mt-1">${lines.join(' ')}</p>` : ''}
                <div class="mt-1">${list}</div>
            </div>`;
    });
    const note = `<p class="text-[11px] text-slate-500">Regular season only. Ranked by best-ball record, then best-ball points; arrows show the move from the real standings.${noBench.length ? ` ${noBench.map(escHtml).join(', ')} has no bench, so every lineup is already its best.` : ''}</p>`;
    box.innerHTML = (cards.length ? `<div class="grid grid-cols-1 lg:grid-cols-2 gap-4">${cards.join('')}</div>` : '<p class="text-xs text-slate-500">No lineup history for this season.</p>') + note;
}

function renderPickupReport(league, season) {
    const hub = buildHubData();
    const inScope = x => (league === 'ALL' || x.league === league) && (season === 'ALL' || String(x.season) === String(season));
    const byOwner = {};
    hub.pickups.filter(inScope).forEach(p => {
        const r = byOwner[`${p.owner}||${p.league}`] = byOwner[`${p.owner}||${p.league}`] || { owner: p.owner, league: p.league, adds: 0, pts: 0, spent: 0, best: null };
        r.adds++; r.pts += p.pts; r.spent += p.bid;
        if (!r.best || p.pts > r.best.pts) r.best = p;
    });
    const tradesBy = {};
    hub.trades.filter(inScope).forEach(t => t.sides.forEach(s => { tradesBy[`${s.owner}||${t.league}`] = (tradesBy[`${s.owner}||${t.league}`] || 0) + 1; }));
    const rows = Object.values(byOwner).sort((a, b) => b.pts - a.pts);
    document.getElementById('pickup-report').innerHTML = rows.length ? `
        <table class="w-full text-left text-sm border-collapse">
            <thead class="bg-slate-900 text-slate-400 text-xs uppercase"><tr>
                <th class="p-3">Manager</th><th class="p-3">Starting pts from pickups</th><th class="p-3">Best pickup</th><th class="p-3">FAAB spent</th><th class="p-3">Pts per $</th><th class="p-3">Moves / trades</th>
            </tr></thead>
            <tbody class="divide-y divide-slate-800">${rows.map(r => `
                <tr class="hover:bg-slate-800/40">
                    <td class="p-3"><span class="font-bold text-accent">${escHtml(r.owner)}</span><br><span class="text-[11px] text-slate-500">${escHtml(r.league)}</span></td>
                    <td class="p-3 font-mono font-bold text-emerald-400">${r.pts.toFixed(1)}</td>
                    <td class="p-3 text-xs text-slate-300">${r.best ? `${escHtml(r.best.player.name)} <span class="text-slate-500">${r.best.pts.toFixed(1)} pts</span>` : ''}</td>
                    <td class="p-3 font-mono">$${Math.round(r.spent)}</td>
                    <td class="p-3 font-mono">${r.spent ? (r.pts / r.spent).toFixed(1) : '—'}</td>
                    <td class="p-3 font-mono">${r.adds} / ${tradesBy[`${r.owner}||${r.league}`] || 0}</td>
                </tr>`).join('')}
            </tbody>
        </table>` : isHistoryOnly(league) ? historyOnlyNote('p-4') : '<p class="text-xs text-slate-500 p-4">Waiver data arrives with the next data sync.</p>';
}
