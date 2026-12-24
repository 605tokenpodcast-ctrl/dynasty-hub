// tabs/award-history.js: "📜 Award History" on the 🗓️ Annual Awards tab (tab id 'awardcenter'). Pick one award and see
// who won it every season, newest first, with a count of who has won it most.
//  - Cross-league awards (👑 Overall Best Coach, 📋 Regular Season Coach, 👠 Cinderella) have one winner a season and ignore the
//    league filter.
//  - Per-league awards (🏆 Champion, 💩 Sacko, 🧠 Coach of the Year...) list one winner per league each season, or just the
//    picked league when the league filter is set. Builders live in awards.js (annualAwards, overallCoachStandings, seasonCinderella).
// Classic script, loaded after awards.js and before app.js (see index.html).

const AWARD_HISTORY_OPTIONS = [
    { key: 'overall', icon: '👑', title: 'Overall Best Coach', cross: true },
    { key: 'regular', icon: '📋', title: 'Regular Season Coach', cross: true },
    { key: 'cinderella', icon: '👠', title: 'Cinderella', cross: true,
        note: 'The champion from the lowest seed (in Reality Sports leagues, the lowest place in the standings). Ties go to the worse record, then fewer points.' },
    { key: 'champ', icon: '🏆', title: 'Champion' },
    { key: 'sacko', icon: '💩', title: 'The Sacko' },
    { key: 'fraud', icon: '🎭', title: 'The Fraud' },
    { key: 'cursed', icon: '🎯', title: 'Most Cursed' },
    { key: 'improved', icon: '📈', title: 'Most Improved' },
    { key: 'average', icon: '😐', title: 'Mr. Average' },
    { key: 'coach', icon: '🧠', title: 'Coach of the Year (Lineup IQ)', lineups: true },
    { key: 'mvp', icon: '🌟', title: 'Season MVP', lineups: true, player: true },
    { key: 'baron', icon: '🤝', title: 'Trade Baron', lineups: true },
    { key: 'wizard', icon: '🎣', title: 'Waiver Wizard', lineups: true },
    { key: 'spender', icon: '💸', title: 'Big Spender', lineups: true }
];

function populateAwardHistorySelect() {
    const sel = document.getElementById('award-history-pick');
    if (!sel || sel.options.length) return;
    AWARD_HISTORY_OPTIONS.forEach(o => sel.appendChild(new Option(`${o.icon} ${o.title}`, o.key)));
    sel.value = 'overall';
}

// One row per season: { season, final, winners: [{ name, league, value, detail }] }
function awardHistoryRows(key, league) {
    const opt = AWARD_HISTORY_OPTIONS.find(o => o.key === key) || AWARD_HISTORY_OPTIONS[0];
    const hub = buildHubData();
    const seasons = [...new Set(Object.values(hub.seasons).map(s => s.season))].filter(Boolean).sort((a, b) => b - a);
    if (key === 'cinderella') {
        return seasons.map(season => {
            const S = seasonCinderella(season), [top, second] = S.rows;
            if (!top) return null;
            const rec = r => `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`;
            return {
                season, final: S.complete,
                winners: [{ name: top.owner, league: top.league, value: cinderellaSeed(top),
                    detail: `${rec(top)} regular season${second ? ` • next: ${second.owner} (${cinderellaSeed(second)}, ${rec(second)}, ${second.league})` : ''}` }]
            };
        }).filter(Boolean);
    }
    if (opt.cross) {
        return seasons.map(season => {
            const S = overallCoachStandings(season, key);
            const top = S.rows[0];
            if (!top) return null;
            const second = S.rows[1];
            return {
                season, final: S.complete,
                winners: [{ name: top.owner, value: top.score.toFixed(1), detail: overallCoachDetail(top, key) + (second ? ` • 2nd ${second.owner} (${second.score.toFixed(1)})` : '') }]
            };
        }).filter(Boolean);
    }
    return seasons.map(season => {
        const sts = Object.values(hub.seasons)
            .filter(st => st.season === season && (league === 'ALL' || st.league === league))
            .filter(st => !opt.lineups || !isHistoryOnly(st.league))
            .sort((a, b) => a.league.localeCompare(b.league));
        const winners = [];
        let final = true;
        sts.forEach(st => {
            if (!st.complete) final = false;
            let w = null;
            if (key === 'champ') {
                const t = st.champ && st.teams[st.champ];
                if (t) w = { name: st.champ, value: `${t.w}-${t.l}${t.t ? '-' + t.t : ''}`, detail: `${isHistoryOnly(st.league) ? `Finished ${ordinalSuffix(t.seed)}` : `#${t.seed} seed`}${st.runner ? ` • beat ${st.runner}` : ''}` };
            } else {
                const e = annualAwards(st.league, season)[key][0];
                if (e) w = { name: e.name, value: e.value, detail: e.detail.replace(new RegExp(` • ${st.league.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '') };
            }
            // Champion, Sacko and Fraud are settled once they happen; the season-long ones can still change
            if (w) winners.push({ ...w, league: st.league, soFar: !st.complete && !['champ', 'sacko', 'fraud'].includes(key) });
        });
        return winners.length ? { season, final, winners } : null;
    }).filter(Boolean);
}

function renderAwardHistory() {
    const box = document.getElementById('award-history-list');
    const sel = document.getElementById('award-history-pick');
    if (!box || !sel) return;
    populateAwardHistorySelect();
    const key = sel.value || 'overall';
    const opt = AWARD_HISTORY_OPTIONS.find(o => o.key === key) || AWARD_HISTORY_OPTIONS[0];
    const league = opt.cross ? 'ALL' : document.getElementById('awardcenter-league').value;
    const rows = awardHistoryRows(key, league);
    const note = document.getElementById('award-history-note');
    if (note) note.innerText = opt.cross
        ? `One winner a season across every league (ignores the league filter).${opt.note ? ' ' + opt.note : ''}`
        : `${league === 'ALL' ? 'One winner per league each season. Pick a league above to see just that league.' : `Winners in ${league}.`}${opt.lineups ? ' Only leagues with weekly lineup, trade and waiver data.' : ''}`;

    // Who has won it most (finished seasons only)
    const tally = {};
    rows.forEach(r => r.winners.forEach(w => { if (!w.soFar && !(opt.cross && !r.final)) tally[w.name] = (tally[w.name] || 0) + 1; }));
    const leaders = Object.entries(tally).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
    const tallyHtml = leaders.length && !opt.player ? `<div class="flex flex-wrap gap-2 text-xs">
            <span class="text-slate-400 font-bold uppercase">Most wins</span>
            ${leaders.map(([n, c]) => `<span class="px-2 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-slate-200"><span class="font-bold text-amber-300">${escHtml(n)}</span> ×${c}</span>`).join('')}
        </div>` : '';

    const soFarTag = '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-800 border border-slate-600 text-slate-300">so far</span>';
    const list = rows.map(r => `
        <div class="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 flex gap-3">
            <p class="text-slate-400 font-bold text-sm w-10 shrink-0">${r.season}</p>
            <div class="flex-1 min-w-0 space-y-1">${r.winners.map(w => `
                <div class="text-xs">
                    <p class="flex flex-wrap items-center gap-x-2"><span class="font-bold text-amber-300">${opt.icon} ${escHtml(w.name)}</span>
                        ${w.league && (opt.cross || league === 'ALL') ? `<span class="text-slate-500">${escHtml(w.league)}</span>` : ''}
                        <span class="font-mono text-emerald-400">${escHtml(w.value)}</span>
                        ${w.soFar || (opt.cross && !r.final) ? soFarTag : ''}</p>
                    <p class="text-slate-500">${escHtml(w.detail)}</p>
                </div>`).join('')}
            </div>
        </div>`).join('');
    box.innerHTML = `${tallyHtml}
        ${list ? `<div class="space-y-2">${list}</div>` : '<p class="text-xs text-slate-500">No winners for this award yet.</p>'}`;
}

// Jump link at the top of the Annual Awards tab (the section sits below the season award cards)
function jumpToAwardHistory() {
    const el = document.getElementById('award-history');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
