// tabs/playoff-odds.js: Playoff Odds tab UI (league picker + odds table). The simulation engine (simulateLeague, playoffSimCache) stays in app.js: power rankings, draft order and nail-biters use it too.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

function initPlayoffsTab() {
    const sel = document.getElementById('playoffs-league');
    const prev = sel.value || chatStore('playoffsLeague');
    sel.innerHTML = '';
    const season = matchupCurrentSeason();
    const leagues = [...new Set(matchupGames.filter(g => g.season === season).map(g => g.league))]
        .filter(lg => !isAwardExcluded(lg) && !isHistoryOnly(lg));
    leagues.forEach(lg => sel.appendChild(new Option(lg, lg)));
    if (prev && leagues.includes(prev)) sel.value = prev;
}

// Simulates the picked league again, with new random numbers
function rerunPlayoffOdds() {
    const league = document.getElementById('playoffs-league').value;
    delete playoffSimCache[league];
    delete (buildHubData().races || {})[`${league}||${matchupCurrentSeason()}`]; // its newest week comes from this simulation
    renderPlayoffOdds();
}

function renderPlayoffOdds() {
    if (!matchupGames) return;
    const league = document.getElementById('playoffs-league').value;
    chatStore('playoffsLeague', league);
    const box = document.getElementById('playoffs-table');
    const note = document.getElementById('playoffs-footnote');
    const sim = simulateLeague(league);
    renderTitleRace();
    document.getElementById('playoffs-rerun').classList.toggle('hidden', !sim);
    if (!sim) {
        const season = matchupCurrentSeason(), cfg = playoffConfig(league);
        const over = matchupGames.some(g => g.league === league && g.season === season && g.week === cfg.start - 1 && isFinal(g));
        box.innerHTML = `<p class="p-5 text-sm text-slate-400">${over
            ? `The ${escHtml(season)} regular season is over in ${escHtml(league)}, so the playoff spots are settled. The replay below shows how the race went.`
            : `Nothing to simulate for ${escHtml(league)}: the rest of the schedule isn't in the data yet.`}</p>`;
        note.innerText = '';
        return;
    }

    const heat = p => `background: rgba(59,130,246,${(0.08 + 0.8 * p).toFixed(2)})`;
    const rowsHtml = sim.rows.map((r, i) => {
        const chip = r.playoff >= 0.9995 ? '<span class="ml-1 text-[10px] font-bold text-emerald-300">CLINCHED*</span>'
            : r.playoff === 0 ? '<span class="ml-1 text-[10px] font-bold text-rose-300">OUT*</span>' : '';
        const seeds = r.seeds.map((p, s) => `<span title="Seed ${s + 1}: ${pct(p)}" class="inline-block w-2.5 h-4 rounded-sm ${s === sim.playoffTeams - 1 ? 'mr-1' : ''}" style="background: rgba(${s < sim.playoffTeams ? '16,185,129' : '148,163,184'},${(0.05 + 0.95 * p).toFixed(2)})"></span>`).join('');
        const swing = r.ifW !== null && r.ifL !== null
            ? `<span class="text-emerald-300">${pct(r.ifW)}</span> / <span class="text-rose-300">${pct(r.ifL)}</span>` : '—';
        return `
            <tr class="${i === sim.playoffTeams - 1 ? 'border-b-2 border-b-accent' : ''} hover:bg-slate-800/50">
                <td class="p-3 text-slate-500 font-mono">${i + 1}</td>
                <td class="p-3"><p class="font-bold text-white">${escHtml(r.owner)}${chip}</p><p class="text-xs text-slate-400 truncate max-w-[14rem]">${escHtml(r.team)}</p>${r.scenario ? `<p class="text-[11px] text-amber-200 mt-0.5 max-w-[16rem] whitespace-normal">Week ${sim.nextWeek}: ${escHtml(r.scenario)}</p>` : ''}</td>
                <td class="p-3 font-mono">${r.rec}</td>
                <td class="p-3 font-mono text-slate-300">${r.pf.toFixed(1)}</td>
                <td class="p-3 font-mono">${r.projWins.toFixed(1)}</td>
                <td class="p-3 font-bold text-center rounded" style="${heat(r.playoff)}">${pct(r.playoff)}</td>
                <td class="p-3 text-center">${sim.byes ? pct(r.bye) : '—'}</td>
                <td class="p-3 text-center">${pct(r.top)}</td>
                <td class="p-3 text-center text-slate-400">${pct(r.last)}</td>
                <td class="p-3 text-center text-xs whitespace-nowrap">${swing}</td>
                <td class="p-3 text-center font-mono text-slate-300">${r.sos === null ? '—' : r.sos.toFixed(1)}</td>
                <td class="p-3 whitespace-nowrap">${seeds}</td>
            </tr>`;
    }).join('');

    box.innerHTML = `
        <table class="w-full text-left border-collapse text-sm">
            <thead class="bg-slate-900 text-slate-400 border-b border-slate-700 text-xs uppercase tracking-wider">
                <tr>
                    <th class="p-3"></th><th class="p-3">Team</th><th class="p-3">Record</th><th class="p-3">PF</th>
                    <th class="p-3" title="Average final regular-season wins">Proj W</th>
                    <th class="p-3 text-center">Playoffs</th>
                    <th class="p-3 text-center">Bye</th>
                    <th class="p-3 text-center">#1 Seed</th>
                    <th class="p-3 text-center">Last</th>
                    <th class="p-3 text-center" title="Playoff odds if they win / lose their week ${sim.nextWeek} game">Wk ${sim.nextWeek} W / L</th>
                    <th class="p-3 text-center" title="Average expected score of remaining opponents">SOS</th>
                    <th class="p-3">Seed odds (1 → ${sim.n})</th>
                </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">${rowsHtml}</tbody>
        </table>`;

    note.innerText = `${PLAYOFF_SIMS.toLocaleString()} simulated seasons. Remaining games (weeks ${sim.nextWeek}-${sim.cfg.start - 1}) use each team's season scoring, blended toward the league average; ties broken by points for. ` +
        `Top ${sim.playoffTeams} make the playoffs${sim.byes ? `, top ${sim.byes} get a bye` : ''} (playoffs start week ${sim.cfg.start}). ` +
        `*Clinched / out means it happened in every simulation, not a mathematical guarantee. The line under the cutoff team marks the playoff line.`;
}
