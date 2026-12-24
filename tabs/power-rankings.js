// tabs/power-rankings.js: Power Rankings tab: value stock chart, value rankings, weekly power index (owns valueHistory and weeklyPowerCache). computeWeeklyPower/collectValueTeams are also used by show notes.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB 2: POWER RANKINGS ---
// Two views: weekly power (on-field form + roster value, per league) and the dynasty value ranking
function onPowerModeChange() {
    chatStore('powerMode', document.getElementById('power-mode').value);
    renderPowerRankings();
}

function renderPowerRankings() {
    const modeSel = document.getElementById('power-mode');
    if (!renderPowerRankings.modeLoaded) {
        renderPowerRankings.modeLoaded = true;
        const saved = chatStore('powerMode');
        if (saved === 'weekly' || saved === 'value' || saved === 'trend') modeSel.value = saved;
    }
    const mode = modeSel.value;
    document.getElementById('power-title').innerText = mode === 'weekly' ? '📈 Weekly Power Rankings'
        : mode === 'trend' ? '📈 Team Value Stock Chart' : '📈 True Dynasty Power Rankings (Roster + Picks)';
    document.getElementById('power-subtitle').innerText = mode === 'weekly'
        ? 'Who is actually the best team right now: all-play record, scoring, recent form, record and roster value.'
        : mode === 'trend' ? 'Every team\'s dynasty value (roster + picks), saved each day by the data sync: who is rising and who is sinking.'
        : 'Combining live KeepTradeCut player values with future draft pick capital for every team.';
    if (mode === 'weekly') renderWeeklyPower();
    else if (mode === 'trend') renderValueTrend();
    else renderValueRankings();
}

// --- Value stock chart: value_history.json (saved daily by scripts/sync_value_history.py) ---
let valueHistory = null;
// TREND_COLORS: moved to config.js

// The saved days, read the first time something needs them (also by the offseason home page)
async function loadValueHistory() {
    if (valueHistory) return valueHistory;
    try {
        const r = await fetch('value_history.json');
        if (r.ok) valueHistory = (await r.json()).days || {};
    } catch (e) { /* no connection: asked for again next time */ }
    return valueHistory || {};
}

async function renderValueTrend() {
    const container = document.getElementById('power-rankings-container');
    if (!valueHistory) {
        container.innerHTML = '<p class="text-sm text-slate-400">Loading value history…</p>';
        await loadValueHistory();
        if (document.getElementById('power-mode').value !== 'trend') return;
    }
    const days = Object.keys(valueHistory || {}).sort();
    if (days.length < 2) {
        container.innerHTML = '<p class="text-sm text-slate-400">Not enough history yet: the chart fills in as the daily sync saves each day\'s values.</p>';
        return;
    }
    const selected = document.getElementById('power-league-selector').value;
    const leagues = [...new Set(days.flatMap(d => Object.keys(valueHistory[d])))].filter(l => selected === 'ALL' || l === selected).sort();
    const total = v => v ? v[0] + v[1] : null;
    const lastDay = days[days.length - 1];
    const dayAgo = n => {
        const t = new Date(lastDay + 'T12:00:00');
        t.setDate(t.getDate() - n);
        const iso = t.toISOString().slice(0, 10);
        return days.filter(d => d <= iso).pop() || days[0];
    };
    const d7 = dayAgo(7), d30 = dayAgo(30);
    const fmtK = v => `${(v / 1000).toFixed(1)}k`;
    const change = (now, then) => {
        if (!now || !then) return '<span class="text-slate-500">—</span>';
        const diff = now - then, pctv = then ? diff / then * 100 : 0;
        const cls = diff > 0 ? 'text-emerald-400' : diff < 0 ? 'text-rose-400' : 'text-slate-400';
        return `<span class="${cls} font-bold">${diff > 0 ? '▲' : diff < 0 ? '▼' : '•'} ${fmtK(Math.abs(diff))}</span> <span class="text-slate-500">(${pctv >= 0 ? '+' : ''}${pctv.toFixed(1)}%)</span>`;
    };

    const sections = leagues.map(league => {
        const owners = [...new Set(days.flatMap(d => Object.keys(valueHistory[d][league] || {})))];
        const series = owners.map(o => ({ owner: o, pts: days.map((d, i) => ({ i, v: total((valueHistory[d][league] || {})[o]) })).filter(p => p.v !== null) }))
            .filter(s => s.pts.length);
        if (!series.length) return '';
        const now = o => total((valueHistory[lastDay][league] || {})[o]);
        const at = (d, o) => total((valueHistory[d][league] || {})[o]);
        series.sort((a, b) => (now(b.owner) || 0) - (now(a.owner) || 0));
        series.forEach((s, i) => { s.color = TREND_COLORS[i % TREND_COLORS.length]; });

        // SVG line chart: x = day, y = total value
        const W = 640, H = 260, L = 44, R = 8, T = 10, B = 24;
        const all = series.flatMap(s => s.pts.map(p => p.v));
        let lo = Math.min(...all), hi = Math.max(...all);
        const pad = (hi - lo) * 0.05 || 1000;
        lo -= pad; hi += pad;
        const x = i => L + (W - L - R) * (days.length === 1 ? 0 : i / (days.length - 1));
        const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
        const grid = [0, 0.25, 0.5, 0.75, 1].map(f => {
            const v = lo + (hi - lo) * f;
            return `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#1e293b"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#64748b">${fmtK(v)}</text>`;
        }).join('');
        const label = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        const xLabels = [0, Math.floor((days.length - 1) / 2), days.length - 1].filter((v, i, a) => a.indexOf(v) === i)
            .map(i => `<text x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}" font-size="11" fill="#64748b">${label(days[i])}</text>`).join('');
        const lines = series.map(s => `<polyline data-owner="${escHtml(s.owner)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" points="${s.pts.map(p => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}"><title>${escHtml(s.owner)}</title></polyline>`).join('');

        const rows = series.map(s => {
            const n = now(s.owner);
            return `<button type="button" onclick="highlightTrend(this)" data-owner="${escHtml(s.owner)}" class="w-full grid grid-cols-[auto_1fr_auto] items-center gap-2 py-1.5 border-b border-slate-800 last:border-0 text-left text-xs">
                        <span class="w-2.5 h-2.5 rounded-full" style="background:${s.color}"></span>
                        <span class="min-w-0"><span class="font-bold text-white truncate block">${escHtml(s.owner)}</span><span class="text-slate-400">7 days ${change(n, at(d7, s.owner))}${d30 !== d7 ? ` · 30 days ${change(n, at(d30, s.owner))}` : ''}</span></span>
                        <span class="font-extrabold text-emerald-400">${n ? fmtK(n) : '—'}</span>
                    </button>`;
        }).join('');
        const moves = series.map(s => ({ owner: s.owner, d: (now(s.owner) || 0) - (at(d7, s.owner) || 0) })).filter(m => m.d);
        const riser = moves.sort((a, b) => b.d - a.d)[0], faller = moves[moves.length - 1];
        return `
                    <div class="bg-cardbg border border-slate-700 rounded-xl p-4 sm:p-5 space-y-3" data-trend-league="${escHtml(league)}">
                        <div class="flex flex-wrap justify-between items-baseline gap-2">
                            <h3 class="font-bold text-white">${escHtml(league)}</h3>
                            <p class="text-xs text-slate-400">${riser && riser.d > 0 ? `📈 ${escHtml(riser.owner)} ${change(now(riser.owner), at(d7, riser.owner))}` : ''}${faller && faller.d < 0 ? ` · 📉 ${escHtml(faller.owner)} ${change(now(faller.owner), at(d7, faller.owner))}` : ''}</p>
                        </div>
                        <svg viewBox="0 0 ${W} ${H}" class="w-full h-auto" role="img" aria-label="Team value by day">${grid}${xLabels}${lines}</svg>
                        <div>${rows}</div>
                    </div>`;
    }).join('');
    container.innerHTML = `<div class="grid grid-cols-1 xl:grid-cols-2 gap-4">${sections}</div>
                <p class="text-xs text-slate-500">Dynasty value of each roster plus its future picks, from FantasyCalc, saved once a day since ${label0(days[0])}. Values move with the market and with trades and pickups. Tap a manager to highlight their line.</p>`;
}

function label0(d) {
    return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// highlightTrend: moved to utils.js

// Roster + pick value for every team in one league, or every league for 'ALL'
function collectValueTeams(selectedLeague) {
    const teams = [];

    Object.keys(globalMasterData).forEach(leagueName => {
        if (selectedLeague !== 'ALL' && leagueName !== selectedLeague) return;
        const rows = globalMasterData[leagueName] || [];
        let section = '';

        rows.forEach(r => {
            const col0 = String(r[0] || '').trim();
            const newSec = getSectionType(col0);
            if (newSec) { section = newSec; return; }
            if (section !== 'rosters' || isColumnHeaderRow(col0) || !r[0]) return;

            const rawTeam = col0;
            const owner = getMasterOwner(rawTeam);
            const record = String(r[1] || '0-0');
            const pf = String(r[2] || '0.00');
            const rosterList = String(r[3] || '').split(',').map(s => s.trim()).filter(Boolean);
            const picksList = String(r[4] || '').split(',').map(s => s.trim()).filter(s => s && s.toLowerCase() !== 'none');

            const scoredPlayers = rosterList.map(p => ({
                raw: p,
                val: scorePlayerKTC(p, leagueName)
            })).sort((a, b) => b.val - a.val);

            const rosterValue = scoredPlayers.reduce((sum, item) => sum + item.val, 0);
            const pickValue = picksList.reduce((sum, p) => sum + scoreDraftPickKTC(p, leagueName), 0);
            const firstRdCount = picksList.filter(p => /Round\s+1\b/i.test(p)).length;

            teams.push({
                league: leagueName,
                rawTeam,
                owner,
                record,
                pf,
                rosterValue,
                pickValue,
                totalValue: rosterValue + pickValue,
                topAssets: scoredPlayers.slice(0, 5),
                firstRdCount,
                totalPicks: picksList.length
            });
        });
    });
    return teams;
}

// --- TAB 2 (cont.): POWER RANKINGS, "Value" mode (roster trade-value rankings) ---
function renderValueRankings() {
    const selectedLeague = document.getElementById('power-league-selector').value;
    const container = document.getElementById('power-rankings-container');
    const teams = collectValueTeams(selectedLeague);
    teams.sort((a, b) => b.totalValue - a.totalValue);
    const maxVal = teams.length > 0 ? teams[0].totalValue : 1;

    container.innerHTML = teams.map((t, idx) => {
        const rosterPct = Math.round((t.rosterValue / maxVal) * 100);
        const pickPct = Math.round((t.pickValue / maxVal) * 100);
        const topBadges = t.topAssets.map(a => `<span class="bg-slate-900 border border-slate-700 px-2 py-0.5 rounded text-xs text-slate-200">${escHtml(a.raw)} <strong class="text-emerald-400">${a.val.toLocaleString()}</strong></span>`).join(' ');

        return `
                    <div class="bg-cardbg border border-slate-700 rounded-xl p-5 shadow-sm space-y-3">
                        <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                            <div class="flex items-center gap-3">
                                <span class="bg-accent/20 text-accent border border-accent/30 w-8 h-8 rounded-full flex items-center justify-center font-extrabold text-sm">#${idx + 1}</span>
                                <div>
                                    <h4 class="font-bold text-white text-base">${escHtml(t.owner)}</h4>
                                    <p class="text-xs text-accent font-semibold">${escHtml(t.league)} &bull; ${escHtml(leagueCurrentSeason(t.league))} Record: ${escHtml(t.record)} (${escHtml(t.pf)} PF)</p>
                                </div>
                            </div>
                            <div class="text-left sm:text-right">
                                <p class="text-lg font-extrabold text-emerald-400">${t.totalValue.toLocaleString()} <span class="text-xs font-normal text-slate-400">Total KTC</span></p>
                                <p class="text-xs text-slate-400">Roster: <strong class="text-slate-200">${t.rosterValue.toLocaleString()}</strong> &bull; Picks: <strong class="text-amber-400">${t.pickValue.toLocaleString()}</strong> (${t.firstRdCount}x 1sts)</p>
                            </div>
                        </div>
                        <div class="w-full bg-slate-900 h-2.5 rounded-full overflow-hidden flex">
                            <div class="bg-emerald-500 h-full" style="width: ${rosterPct}%" title="Roster KTC Value"></div>
                            <div class="bg-amber-400 h-full" style="width: ${pickPct}%" title="Future Pick KTC Value"></div>
                        </div>
                        <div class="flex flex-wrap gap-1.5 pt-1">
                            <span class="text-xs text-slate-400 font-semibold mr-1 py-0.5">Cornerstones:</span>
                            ${topBadges}
                        </div>
                    </div>
                `;
    }).join('');
}

// POWER_WEIGHTS: moved to config.js
// POWER_RECENT_WEEKS: moved to config.js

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
    return { rows, week: weeks[weeks.length - 1], weeks, hasValue };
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

// powerMoveHtml: moved to utils.js

// --- TAB 2 (cont.): POWER RANKINGS, "Weekly" mode (weekly power index) ---
let weeklyPowerCache = {};
function renderWeeklyPower() {
    const selectedLeague = document.getElementById('power-league-selector').value;
    const container = document.getElementById('power-rankings-container');
    if (!matchupGames) buildMatchupGames();
    // A live week isn't final; the NFL state tells isFinal which week is still being played
    if (!matchupLiveState && !renderWeeklyPower.stateAsked) {
        renderWeeklyPower.stateAsked = true;
        chatFetchJson('https://api.sleeper.app/v1/state/nfl').then(state => {
            matchupLiveState = state;
            if (currentActiveTab === 'power' && document.getElementById('power-mode').value === 'weekly') renderWeeklyPower();
        }).catch(() => {});
    }

    const leagues = Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k]))
        .filter(l => (selectedLeague === 'ALL' || l === selectedLeague) && !isHistoryOnly(l));
    const results = leagues.map(weeklyPowerFor);
    weeklyPowerCache = {};
    results.forEach(r => { weeklyPowerCache[r.league] = r; });
    const shown = results.filter(r => r.now);
    const skipped = results.filter(r => !r.now).map(r => r.league);

    const sections = shown.map(({ league, season, now, hasPrev }) => {
        const max = now.rows.length;
        const list = now.rows.map(r => {
            const ap = `${Math.round(r.apW)}-${Math.round(r.apG - r.apW)}`;
            const streakCls = r.streak.startsWith('W') ? 'text-emerald-300' : r.streak.startsWith('L') ? 'text-rose-300' : 'text-slate-300';
            const valueTxt = now.hasValue ? ` · Value ${Math.round(r.value / 1000)}k` : '';
            return `
                        <div class="flex items-center gap-2 py-2 border-b border-slate-800 last:border-0">
                            <span class="w-7 text-center font-extrabold ${r.rank <= 3 ? 'text-accent' : 'text-slate-300'}">${r.rank}</span>
                            ${powerMoveHtml(r.move, hasPrev)}
                            <div class="min-w-0 flex-1">
                                <p class="font-bold text-white truncate">${escHtml(r.owner)}</p>
                                <p class="text-[11px] text-slate-400 leading-snug">${fmtRecord(r)} · All-play ${ap} · ${r.ppg.toFixed(1)} ppg · <span class="${streakCls}">${escHtml(r.streak)}</span>${valueTxt}</p>
                            </div>
                            <div class="w-16 shrink-0 text-right">
                                <p class="text-lg font-extrabold text-emerald-400 leading-none">${r.score.toFixed(0)}</p>
                                <div class="mt-1 h-1.5 rounded-full bg-slate-800 overflow-hidden"><div class="h-full bg-emerald-500" style="width:${r.score.toFixed(1)}%"></div></div>
                            </div>
                        </div>`;
        }).join('');
        return `
                    <div class="bg-cardbg border border-slate-700 rounded-xl p-4 sm:p-5 shadow-sm space-y-2">
                        <div class="flex justify-between items-center gap-2">
                            <div class="min-w-0">
                                <h3 class="font-bold text-white truncate">${escHtml(league)}</h3>
                                <p class="text-xs text-slate-400">${escHtml(season)} · after week ${now.week} · ${max} teams</p>
                            </div>
                            <button onclick="copyWeeklyPower(this)" data-league="${escHtml(league)}" class="shrink-0 bg-slate-900 border border-slate-700 hover:border-accent rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-200">📋 Copy</button>
                        </div>
                        <div>${list}</div>
                    </div>`;
    });

    const pctW = k => Math.round(POWER_WEIGHTS[k] * 100);
    const note = `<p class="text-xs text-slate-500">Power score (0-100): all-play win % ${pctW('allPlay')}%, points per game ${pctW('ppg')}%, last ${POWER_RECENT_WEEKS} weeks' all-play ${pctW('recent')}%, win % ${pctW('winPct')}%, roster value ${pctW('value')}%. Each part is scaled within the league, so the best team in a category gets full marks. Arrows compare with the same rankings one week earlier. Regular season games only.${skipped.length ? ` No head-to-head games yet this season: ${skipped.map(escHtml).join(', ')}.` : ''}</p>`;
    container.innerHTML = (sections.length ? `<div class="grid grid-cols-1 lg:grid-cols-2 gap-4">${sections.join('')}</div>` : '<p class="text-sm text-slate-400">No games have been played yet this season.</p>') + note;
}

// Plain-text rankings for pasting into Sleeper or reading on the podcast
function copyWeeklyPower(btn) {
    const res = weeklyPowerCache[btn.dataset.league];
    if (!res || !res.now) return;
    const lines = [`${res.league} Power Rankings, ${res.season} after week ${res.now.week}`];
    res.now.rows.forEach(r => {
        const move = !res.hasPrev || r.move === null ? '' : r.move > 0 ? ` (up ${r.move})` : r.move < 0 ? ` (down ${-r.move})` : ' (same)';
        lines.push(`${r.rank}. ${r.owner}${move}, ${fmtRecord(r)}, all-play ${Math.round(r.apW)}-${Math.round(r.apG - r.apW)}, ${r.ppg.toFixed(1)} ppg, power ${r.score.toFixed(0)}`);
    });
    navigator.clipboard.writeText(lines.join('\n')).then(() => {
        const orig = btn.innerText;
        btn.innerText = '✅ Copied';
        setTimeout(() => { btn.innerText = orig; }, 1500);
    }).catch(() => {});
}
