// tabs/h2h.js: H2H tab: head-to-head records and career comparison.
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

// --- TAB 9: H2H RECORDS ---
function initH2HDropdowns() {
    const managers = new Set();
    Object.keys(globalMasterData).forEach(leagueName => {
        const rows = globalMasterData[leagueName] || [];
        let section = '';
        rows.forEach(r => {
            const col0 = String(r[0] || '').trim();
            const newSec = getSectionType(col0);
            if (newSec) { section = newSec; return; }
            if (section === 'standings' && !isColumnHeaderRow(col0) && r[1]) {
                managers.add(getMasterOwner(String(r[1])));
            }
        });
    });

    const sortedMgrs = Array.from(managers).sort();
    const sel1 = document.getElementById('h2h-mgr-1');
    const sel2 = document.getElementById('h2h-mgr-2');
    sel1.innerHTML = '';
    sel2.innerHTML = '';

    sortedMgrs.forEach(m => {
        sel1.appendChild(new Option(m, m));
        sel2.appendChild(new Option(m, m));
    });

    if (sortedMgrs.includes('Smokers Haven')) sel1.value = 'Smokers Haven';
    if (sortedMgrs.includes('Kronik')) sel2.value = 'Kronik';
    else if (sortedMgrs.length > 1) sel2.selectedIndex = 1;

    calculateH2H();
}

function swapH2HManagers() {
    const sel1 = document.getElementById('h2h-mgr-1');
    const sel2 = document.getElementById('h2h-mgr-2');
    const temp = sel1.value;
    sel1.value = sel2.value;
    sel2.value = temp;
    calculateH2H();
}

function calculateH2H() {
    const m1 = document.getElementById('h2h-mgr-1').value;
    const m2 = document.getElementById('h2h-mgr-2').value;
    const box = document.getElementById('h2h-results-box');
    if (currentActiveTab === 'h2h') updateUrlParams();

    if (m1 === m2) {
        box.innerHTML = `<p class="text-amber-400 font-semibold text-sm">Please select two different managers to compare.</p>`;
        document.getElementById('h2h-career-box').innerHTML = '';
        return;
    }
    renderCareerCompare(m1, m2);

    let m1Wins = 0, m2Wins = 0, ties = 0, m1TotalPts = 0, m2TotalPts = 0;
    const matchupHistory = [];

    Object.keys(globalMasterData).forEach(leagueName => {
        const rows = globalMasterData[leagueName] || [];
        let section = '';

        const weekStats = {};
        rows.forEach(r => {
            const col0 = String(r[0] || '').trim();
            const newSec = getSectionType(col0);
            if (newSec) { section = newSec; return; }
            if (section !== 'matchups' || isColumnHeaderRow(col0) || r.length < 7) return;

            const key = `${r[0]}|${r[1]}`;
            if (!weekStats[key]) weekStats[key] = { totalTeams: 0, nonZeroTeams: 0 };
            const s1 = parseFloat(r[4]) || 0;
            const s2 = parseFloat(r[6]) || 0;
            weekStats[key].totalTeams += 2;
            if (s1 > 0) weekStats[key].nonZeroTeams++;
            if (s2 > 0) weekStats[key].nonZeroTeams++;
        });

        section = '';
        rows.forEach(r => {
            const col0 = String(r[0] || '').trim();
            const newSec = getSectionType(col0);
            if (newSec) { section = newSec; return; }
            if (section !== 'matchups' || isColumnHeaderRow(col0) || r.length < 7) return;

            const season = String(r[0]).trim();
            const week = String(r[1]).trim();
            const matchupId = String(r[2]).trim();
            if (matchupId === '0' || !matchupId) return;

            const wStat = weekStats[`${season}|${week}`];
            if (!wStat || wStat.totalTeams === 0 || (wStat.nonZeroTeams / wStat.totalTeams) < 0.75) return;
            if (isOpenWeek(season, weekNumber(week))) return; // still being played

            const team1Owner = getMasterOwner(r[3]);
            const team2Owner = getMasterOwner(r[5]);
            const score1 = parseFloat(r[4]);
            const score2 = parseFloat(r[6]);
            if (isNaN(score1) || isNaN(score2)) return;

            if ((team1Owner === m1 && team2Owner === m2) || (team1Owner === m2 && team2Owner === m1)) {
                const m1Score = (team1Owner === m1) ? score1 : score2;
                const m2Score = (team1Owner === m1) ? score2 : score1;
                m1TotalPts += m1Score;
                m2TotalPts += m2Score;

                let winner = 'Tie';
                if (m1Score > m2Score) { m1Wins++; winner = m1; }
                else if (m2Score > m1Score) { m2Wins++; winner = m2; }
                else { ties++; }

                matchupHistory.push({
                    league: leagueName, season, week,
                    m1Score: m1Score.toFixed(2),
                    m2Score: m2Score.toFixed(2),
                    winner
                });
            }
        });
    });

    const logHtml = matchupHistory.length > 0 ? `
                <div class="pt-4 border-t border-slate-800 text-left space-y-2 max-h-80 overflow-y-auto pr-1">
                    <p class="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Completed Matchup Log (${matchupHistory.length} Games)</p>
                    ${matchupHistory.map(g => `
                        <div class="bg-slate-950 border border-slate-800/80 rounded-lg px-3 py-2 flex flex-col sm:flex-row justify-between items-center text-xs gap-2">
                            <span class="text-slate-400 font-medium"><strong class="text-accent">${escHtml(g.league)}</strong> &bull; ${escHtml(g.season)} ${escHtml(g.week)}</span>
                            <span class="font-mono text-slate-200">
                                <strong class="${g.winner === m1 ? 'text-emerald-400' : ''}">${escHtml(m1)} ${g.m1Score}</strong>
                                <span class="text-slate-500 mx-1.5">-</span>
                                <strong class="${g.winner === m2 ? 'text-emerald-400' : ''}">${g.m2Score} ${escHtml(m2)}</strong>
                            </span>
                        </div>
                    `).join('')}
                </div>
            ` : `<p class="text-xs text-slate-400 pt-3 border-t border-slate-800">No completed head-to-head matchups found between these two managers.</p>`;

    box.innerHTML = `
                <div class="grid grid-cols-3 items-center gap-4 py-2">
                    <div class="text-right">
                        <p class="text-base font-bold text-accent">${escHtml(m1)}</p>
                        <p class="text-5xl font-extrabold text-white mt-1">${m1Wins}</p>
                        <p class="text-xs text-slate-400 mt-1">${m1TotalPts.toFixed(2)} Total Pts</p>
                    </div>
                    <div class="text-slate-500 font-bold text-sm">VS${ties > 0 ? `<br><span class="text-xs">(${ties} Tie)</span>` : ''}</div>
                    <div class="text-left">
                        <p class="text-base font-bold text-accent">${escHtml(m2)}</p>
                        <p class="text-5xl font-extrabold text-white mt-1">${m2Wins}</p>
                        <p class="text-xs text-slate-400 mt-1">${m2TotalPts.toFixed(2)} Total Pts</p>
                    </div>
                </div>
                ${logHtml}
            `;
}
