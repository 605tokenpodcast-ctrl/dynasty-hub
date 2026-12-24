// tabs/season-review.js: Season in Review tab.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB: SEASON IN REVIEW ---
// LEAGUE_BOT_ENDPOINT: moved to config.js

function onReviewLeagueChange() {
    populateSeasonSelect('review-season', 'review-league', false);
    renderSeasonReview();
}

// Opens the tab on one league (Dashboard cards of the history-only leagues), on its newest season unless one is given
function openSeasonReview(league, season = '') {
    switchTab('review');
    document.getElementById('review-league').value = league;
    onReviewLeagueChange();
    if (season && pickOption('review-season', String(season))) renderSeasonReview();
    window.scrollTo(0, 0);
}

function renderSeasonReview() {
    const league = document.getElementById('review-league').value;
    const season = parseInt(document.getElementById('review-season').value, 10);
    const st = seasonOf(league, season);
    const box = document.getElementById('review-content');
    if (!st) { box.innerHTML = '<p class="text-xs text-slate-500">No data for this season.</p>'; return; }
    const hub = buildHubData();
    const banner = (icon, label, who, cls) => who ? `<div class="bg-slate-900 border border-slate-800 rounded-xl p-4"><p class="text-xs text-slate-400 font-bold uppercase">${icon} ${label}</p><p class="text-lg font-extrabold ${cls}">${escHtml(who)}</p></div>` : '';
    const sides = hub.games.filter(g => g.league === league && g.season === season)
        .flatMap(g => [{ owner: g.t1, score: g.s1, opp: g.t2, oppScore: g.s2, g }, { owner: g.t2, score: g.s2, opp: g.t1, oppScore: g.s1, g }])
        .sort((a, b) => b.score - a.score);
    const best = sides[0], worst = sides.filter(s => s.score > 0 || !neverScored(league, season, s.owner)).pop();
    const weeks = [...new Set(sides.map(s => s.g.weekNum))].sort((a, b) => a - b);
    const weekly = weeks.map(w => {
        const A = weeklyAwards(league, season, w);
        return `<tr class="border-t border-slate-800"><td class="p-2 text-slate-400 whitespace-nowrap">Week ${w}</td>
            <td class="p-2">${A.belt[0] ? `🥊 <span class="text-emerald-400 font-semibold">${escHtml(A.belt[0].name)}</span> <span class="text-slate-500">${escHtml(A.belt[0].value)}</span>` : ''}</td>
            <td class="p-2">${A.toilet[0] ? `🚽 <span class="text-rose-300 font-semibold">${escHtml(A.toilet[0].name)}</span> <span class="text-slate-500">${escHtml(A.toilet[0].value)}</span>` : ''}</td>
            <td class="p-2">${A.upset[0] ? `😱 <span class="text-amber-300 font-semibold">${escHtml(A.upset[0].name)}</span>` : ''}</td></tr>`;
    }).join('');
    const history = isHistoryOnly(league); // scores and standings only: no trades, lineups or pickups
    // Before a champion is crowned the playoff teams only show when the standings name them (RSO leagues)
    const fieldSet = st.complete || Object.values(st.teams).some(t => /playoffs/i.test(t.placement || ''));
    const trades = hub.trades.filter(t => t.league === league && t.season === season).sort((a, b) => b.ts - a.ts);
    const A = annualAwards(league, season);
    const awardCards = [
        awardCard('💩', 'The Sacko', 'Last place', A.sacko), awardCard('🎭', 'The Fraud', '#1 seed, out in the first playoff game', A.fraud),
        awardCard('👠', 'Cinderella', 'Champion\'s seed', A.cinderella), awardCard('🎯', 'Most Cursed', 'Most points against', A.cursed),
        awardCard('📈', 'Most Improved', 'Biggest jump in win %', A.improved),
        ...(history ? [] : [
            awardCard('🤝', 'Trade Baron', 'Most trades', A.baron), awardCard('🧠', 'Coach of the Year', 'Best Lineup IQ', A.coach),
            awardCard('🌟', 'Season MVP', 'Most starting points for one team', A.mvp), awardCard('🎣', 'Waiver Wizard', 'Most starting points from pickups', A.wizard)
        ])
    ].join('');
    box.innerHTML = `
        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
            ${banner('🏆', 'Champion', st.champ, 'text-amber-400')}
            ${banner('🥈', 'Runner-Up', st.runner, 'text-slate-200')}
            ${banner('🥉', '3rd Place', st.third, 'text-orange-300')}
            ${banner('💩', 'Sacko', st.sacko, 'text-rose-300')}
        </div>
        ${st.complete ? '' : `<p class="text-xs text-amber-300">Season in progress: standings and awards are as of ${history ? `Week ${weeks[weeks.length - 1]} (this league doesn't update by itself)` : 'the latest synced week'}.</p>`}
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div class="bg-cardbg border border-slate-700 rounded-xl overflow-hidden">
                <h3 class="font-bold text-white p-4 pb-2">📋 Final Regular-Season Standings</h3>
                <table class="w-full text-left text-sm border-collapse">
                    <thead class="bg-slate-900 text-slate-400 text-xs uppercase"><tr><th class="p-3">Seed</th><th class="p-3">Manager</th><th class="p-3">Record</th><th class="p-3">PF</th><th class="p-3">PA</th><th class="p-3">Finish</th></tr></thead>
                    <tbody class="divide-y divide-slate-800">${st.ranked.map(t => `
                        <tr><td class="p-3 text-slate-500 font-bold">${t.seed}</td><td class="p-3 font-bold text-accent">${escHtml(t.owner)}</td>
                        <td class="p-3">${t.w}-${t.l}${t.t ? '-' + t.t : ''}</td><td class="p-3 font-mono text-xs">${t.pf.toFixed(1)}</td><td class="p-3 font-mono text-xs">${t.pa.toFixed(1)}</td>
                        <td class="p-3 text-xs">${st.champ === t.owner ? '🏆' : st.runner === t.owner ? '🥈' : st.third === t.owner ? '🥉' : st.sacko === t.owner ? '💩' : (fieldSet && t.madePlayoffs) ? '🎟️ Playoffs' : ''}</td></tr>`).join('')}
                    </tbody>
                </table>
                ${history ? '<p class="p-3 text-[11px] text-slate-500">On RSO the last playoff spot goes to the most points, not the next best record.</p>' : ''}
            </div>
            <div class="space-y-4">
                <div class="grid grid-cols-2 gap-4">
                    ${best ? `<div class="bg-cardbg border border-slate-700 rounded-xl p-4"><p class="text-xs text-slate-400 font-bold uppercase">💥 Best Week</p><p class="text-xl font-extrabold text-emerald-400">${best.score.toFixed(2)}</p><p class="text-xs text-slate-300">${escHtml(best.owner)} • ${escHtml(best.g.week)} vs ${escHtml(best.opp)}</p></div>` : ''}
                    ${worst ? `<div class="bg-cardbg border border-slate-700 rounded-xl p-4"><p class="text-xs text-slate-400 font-bold uppercase">🧊 Worst Week</p><p class="text-xl font-extrabold text-rose-300">${worst.score.toFixed(2)}</p><p class="text-xs text-slate-300">${escHtml(worst.owner)} • ${escHtml(worst.g.week)} vs ${escHtml(worst.opp)}</p></div>` : ''}
                </div>
                <div class="bg-cardbg border border-slate-700 rounded-xl p-4 max-h-80 overflow-y-auto">
                    <h3 class="font-bold text-white mb-2">📅 Week by Week</h3>
                    <table class="keep-table w-full text-xs">${weekly}</table>
                </div>
            </div>
        </div>
        <div><h3 class="font-bold text-white mb-3">🎖️ Season Awards</h3><div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">${awardCards}</div></div>
        ${history ? '' : `<div class="bg-cardbg border border-slate-700 rounded-xl p-4">
            <h3 class="font-bold text-white mb-2">📜 Trades (${trades.length})</h3>
            ${trades.length ? trades.map(t => `<div class="py-2 border-t border-slate-800 first:border-0 text-xs"><span class="text-slate-400">${escHtml(t.date)}</span> ${hindsightBadge(t)}<div class="text-slate-300 mt-1">${formatTradeBreakdown(t.raw)}</div></div>`).join('') : '<p class="text-xs text-slate-500">No trades this season.</p>'}
        </div>`}
        <div id="review-gazette"></div>`;
    loadGazette(league, season);
}

// hindsightBadge: moved to utils.js

async function loadGazette(league, season) {
    const box = document.getElementById('review-gazette');
    if (!box || !LEAGUE_BOT_ENDPOINT) return;
    try {
        const list = [...await fetchGazette(league, season)];
        if (!list.length) return;
        box.innerHTML = `<div class="bg-cardbg border border-slate-700 rounded-xl p-4 space-y-4">
            <h3 class="font-bold text-white">📰 The Dynasty Gazette</h3>
            ${list.sort((a, b) => b.week - a.week).map(a => `<article class="border-t border-slate-800 pt-3 first:border-0 first:pt-0">
                <div class="flex justify-between items-center gap-2">
                    <p class="text-xs text-slate-400 font-bold uppercase">Week ${escHtml(a.week)}</p>
                    ${sleeperCopyButton(sleeperGazetteText(league, season, a), '📋 Copy for Sleeper')}
                </div>
                <div class="text-sm text-slate-200 leading-relaxed">${chatFormat(a.text)}</div>
            </article>`).join('')}
        </div>`;
    } catch (e) { /* the Gazette is optional */ }
}
