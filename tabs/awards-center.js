// tabs/awards-center.js: the two award tabs. 📅 Weekly Awards (tab id 'weeklyawards': one league week, plus the
// Post to Sleeper messages) and 🗓️ Annual Awards (tab id 'awardcenter', kept from the old Awards Center so links still work:
// season awards, the cross-league coach awards and career awards). Award builders live in awards.js.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB: WEEKLY AWARDS ---
function populateAwardWeeks() {
    const sel = document.getElementById('weeklyawards-week');
    if (!sel) return;
    const league = document.getElementById('weeklyawards-league').value;
    const season = parseInt(document.getElementById('weeklyawards-season').value, 10);
    const weeks = [...new Set(buildHubData().games.filter(g => g.season === season && (league === 'ALL' || g.league === league)).map(g => g.weekNum))].sort((a, b) => a - b);
    sel.innerHTML = '';
    weeks.forEach(w => sel.appendChild(new Option(`Week ${w}`, w)));
    if (weeks.length) sel.value = String(weeks[weeks.length - 1]);
}

function onWeeklyAwardsLeagueChange() {
    populateSeasonSelect('weeklyawards-season', 'weeklyawards-league', false);
    populateAwardWeeks();
    renderWeeklyAwardsTab();
}

function onWeeklyAwardsSeasonChange() {
    populateAwardWeeks();
    renderWeeklyAwardsTab();
}

function renderWeeklyAwardsTab() {
    const league = document.getElementById('weeklyawards-league').value;
    const season = parseInt(document.getElementById('weeklyawards-season').value, 10);
    const week = parseInt(document.getElementById('weeklyawards-week').value, 10);
    document.getElementById('weekly-awards-grid').innerHTML = weeklyAwardCards(league, season, week).join('');
    document.getElementById('weekly-awards-title').innerText = `📅 ${season} Week ${week || '?'}`;
    renderSleeperPosts(league, season, week);
}

// --- TAB: ANNUAL AWARDS (season, cross-league coach and career) ---
function onAwardsLeagueChange() {
    populateSeasonSelect('awardcenter-season', 'awardcenter-league', false);
    renderAwardsCenter();
}

function renderAwardsCenter() {
    const league = document.getElementById('awardcenter-league').value;
    const season = parseInt(document.getElementById('awardcenter-season').value, 10);
    document.getElementById('annual-awards-grid').innerHTML = annualAwardCards(league, season).join('');
    document.getElementById('career-awards-grid').innerHTML = careerAwardCards(league).join('');
    document.getElementById('annual-awards-title').innerText = `🗓️ ${season} Season Awards`;
    renderOverallCoach(season);
    renderAwardHistory();
}

// Overall Best Coach / Regular Season Coach: full standings for the season, how the score works, and every past winner
function renderOverallCoach(season) {
    renderCoachSection('overall-coach', season, 'overall');
    renderCoachSection('regular-coach', season, 'regular');
}

function renderCoachSection(boxId, season, mode) {
    const box = document.getElementById(boxId);
    if (!box) return;
    const S = overallCoachStandings(season, mode);
    const M = OVERALL_COACH_MODES[mode];
    const W = M.weights;
    const reg = mode === 'regular';
    const status = S.complete
        ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300">Final</span>'
        : `<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-800 border border-slate-600 text-slate-300">Race so far • ${M.when.toLowerCase()}</span>`;
    const leagueChip = x => reg
        ? `<span class="whitespace-nowrap">${x.seed === 1 ? '🥇' : '▪️'} ${escHtml(x.league)} <span class="text-slate-500">#${x.seed}/${x.n} • ${x.pfRank === 1 ? '🔥' : ''}PF #${x.pfRank}</span></span>`
        : `<span class="whitespace-nowrap">${x.champ ? '🏆' : x.runner ? '🥈' : x.po ? '🎟️' : '➖'} ${escHtml(x.league)} <span class="text-slate-500">#${x.seed}/${x.n}</span></span>`;
    const cell = 'hidden sm:table-cell p-2 font-mono text-xs text-right align-top';
    const rows = S.rows.map((r, i) => `
        <tr class="${i === 0 ? 'bg-amber-500/5' : ''}">
            <td class="p-2 text-slate-500 font-bold align-top">${i === 0 && S.complete ? M.icon : i + 1}</td>
            <td class="p-2 align-top">
                <p class="font-bold ${i === 0 ? 'text-amber-300' : 'text-accent'}">${escHtml(r.owner)} <span class="text-[11px] font-normal text-slate-500">${r.w}-${r.l}${r.t ? '-' + r.t : ''}</span></p>
                <p class="text-[11px] text-slate-400 leading-5 flex flex-wrap gap-x-3">${r.leagues.map(leagueChip).join('')}</p>
                <p class="sm:hidden text-[11px] text-slate-300 font-mono mt-1">Finish ${r.record.toFixed(1)} • Pts ${r.points.toFixed(1)}${reg ? '' : ` • Playoffs ${r.playoffs.toFixed(1)} (${r.playoffCount}/${r.leagues.length}) • Titles ${r.titles ? `+${r.titleBonus}` : '0'}`}</p>
            </td>
            <td class="${cell}">${r.record.toFixed(1)}</td>
            <td class="${cell}">${r.points.toFixed(1)}</td>
            ${reg ? '' : `<td class="${cell}">${r.playoffs.toFixed(1)}<span class="block text-[10px] text-slate-500">${r.playoffCount}/${r.leagues.length}</span></td>
            <td class="${cell}">${r.titles ? `+${r.titleBonus}` : '0'}<span class="block text-[10px] text-slate-500">${r.titles ? '🏆'.repeat(r.titles) : ''}</span></td>`}
            <td class="p-2 font-mono font-bold text-right align-top ${i === 0 ? 'text-emerald-400' : 'text-slate-200'}">${r.score.toFixed(1)}</td>
        </tr>`).join('');
    const winners = overallCoachWinners(mode).map(x => `
        <div class="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs">
            <p class="text-slate-500 font-bold">${x.season}</p>
            <p class="font-bold text-amber-300">${M.icon} ${escHtml(x.row.owner)}</p>
            <p class="text-slate-400">${x.row.score.toFixed(1)}${x.row.titles ? ` • ${'🏆'.repeat(x.row.titles)}` : ''}${x.runnerUp ? ` <span class="text-slate-500">• 2nd ${escHtml(x.runnerUp.owner)}</span>` : ''}</p>
        </div>`).join('');
    const about = reg
        ? `The regular-season version: no playoff results at all. For coaches in ${leagueWord(S.minLeagues)} that season, each league is worth up to 100:
            regular-season standings finish (up to ${W.record}) and points for rank (up to ${W.points}), measured against that league so every league counts the same.
            Your average across your leagues is your score.`
        : `One award across every league, for coaches in ${leagueWord(S.minLeagues)} that season.
            Each league is worth up to 75: regular-season finish (up to ${W.record}), points for rank (up to ${W.points}) and making the playoffs (${W.playoffs}),
            measured against that league so every league counts the same. Your average across your leagues, plus <span class="text-amber-300 font-semibold">${W.title} for every title</span>, is your Coach Score.`;
    const head = h => `<th class="hidden sm:table-cell p-2 text-right">${h}</th>`;
    box.innerHTML = `
        <div class="flex flex-wrap items-center gap-2 justify-between">
            <h3 class="text-lg font-bold text-slate-200">${M.icon} ${M.title} • ${season}</h3>
            ${status}
        </div>
        <p class="text-xs text-slate-400">${about} It ignores the league filter, and it is not the per-league 🧠 Coach of the Year (Lineup IQ).</p>
        ${S.waiting.length && S.waiting.length < S.leagues ? `<p class="text-xs text-amber-300">Waiting for ${reg ? 'the end of the regular season' : 'a champion'} in ${escHtml(S.waiting.join(', '))}.</p>` : ''}
        ${S.rows.length ? `<div class="overflow-x-auto -mx-1">
            <table class="keep-table w-full text-left text-sm border-collapse">
                <thead class="text-slate-400 text-[11px] uppercase"><tr>
                    <th class="p-2">#</th><th class="p-2">Coach</th>${head('Finish')}${head('Points')}${reg ? '' : head('Playoffs') + head('Titles')}<th class="p-2 text-right">Score</th></tr></thead>
                <tbody class="divide-y divide-slate-800">${rows}</tbody>
            </table></div>
            <p class="text-[11px] text-slate-500">${reg ? '🥇 #1 seed • 🔥 most points in the league • #seed/teams • PF # = points-for rank' : '🏆 champion • 🥈 runner-up • 🎟️ made the playoffs • ➖ missed • #seed/teams'}</p>`
        : `<p class="text-xs text-slate-500">Nobody played in ${leagueWord(S.minLeagues)} in ${season}.</p>`}
        ${winners ? `<div class="space-y-2"><p class="text-xs font-bold uppercase text-slate-400">Past winners</p>
            <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">${winners}</div></div>` : ''}`;
}
