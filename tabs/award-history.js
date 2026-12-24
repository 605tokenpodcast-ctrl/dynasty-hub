// tabs/award-history.js: "Past winners" on the Annual Awards page (tab id 'awardcenter'). Pick one award and see who won
// it every season, newest first, with a count of who has won it most.
//  - Cross-league awards (Overall Best Coach, Regular Season Coach, Cinderella) have one winner a season and ignore the
//    league filter.
//  - Per-league awards (Champion, The Sacko, Coach of the Year...) list one winner per league each season, or only the
//    picked league when the league filter is set. Builders live in awards.js (annualAwards, overallCoachStandings, seasonCinderella).
// Classic script, loaded after awards.js and before app.js (see index.html).

const AWARD_HISTORY_OPTIONS = [
    { key: 'overall', icon: '👑', title: 'Overall Best Coach', cross: true },
    { key: 'regular', icon: '📋', title: 'Regular Season Coach', cross: true },
    { key: 'cinderella', icon: '👠', title: 'Cinderella', cross: true,
        note: 'The champion from the lowest seed, or in the RSO leagues from the lowest place in the standings. A tie goes to the worse record, then to fewer points.' },
    { key: 'champ', icon: '🏆', title: 'Champion' },
    { key: 'sacko', icon: '💩', title: 'The Sacko' },
    { key: 'fraud', icon: '🎭', title: 'The Fraud' },
    { key: 'cursed', icon: '🎯', title: 'Most Cursed' },
    { key: 'improved', icon: '📈', title: 'Most Improved' },
    { key: 'average', icon: '😐', title: 'Mr. Average' },
    { key: 'coach', icon: '🧠', title: 'Coach of the Year', lineups: true },
    { key: 'mvp', icon: '🌟', title: 'Season MVP', lineups: true, player: true },
    { key: 'wizard', icon: '🎣', title: 'Waiver Wizard', lineups: true },
    { key: 'spender', icon: '💸', title: 'Big Spender', lineups: true },
    { key: 'baron', icon: '🤝', title: 'Trade Baron', lineups: true }
];

function populateAwardHistorySelect() {
    const sel = document.getElementById('award-history-pick');
    if (!sel || sel.options.length) return;
    AWARD_HISTORY_OPTIONS.forEach(o => sel.appendChild(new Option(`${o.icon} ${o.title}`, o.key)));
    sel.value = 'overall';
}

// One row per season: { season, final, winners: [{ name, league, value, detail, soFar, team or game }] }
function awardHistoryRows(key, league) {
    const opt = AWARD_HISTORY_OPTIONS.find(o => o.key === key) || AWARD_HISTORY_OPTIONS[0];
    const hub = buildHubData();
    const seasons = [...new Set(Object.values(hub.seasons).map(s => s.season))].filter(Boolean).sort((a, b) => b - a);
    if (key === 'cinderella') {
        return seasons.map(season => {
            const S = seasonCinderella(season), [top, second] = S.rows;
            return top ? {
                season, final: S.complete,
                winners: [{ name: top.owner, league: top.league, value: cinderellaSeed(top), team: { league: top.league, season, owner: top.owner },
                    detail: `Went ${fmtRecord(top)}${second ? `. Next in line: ${second.owner}, ${cinderellaSeed(second)} at ${fmtRecord(second)} in ${second.league}` : ''}` }]
            } : null;
        }).filter(Boolean);
    }
    if (opt.cross) {
        return seasons.map(season => {
            const S = overallCoachStandings(season, key), [top, second] = S.rows;
            return top ? {
                season, final: S.complete,
                winners: [{ name: top.owner, value: top.score.toFixed(1), detail: overallCoachDetail(top, key) + (second ? `. Runner-up: ${second.owner}, ${second.score.toFixed(1)}` : '') }]
            } : null;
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
            const champ = st.champ && st.teams[st.champ];
            const w = key !== 'champ' ? annualAwards(st.league, season)[key][0]
                : champ && { name: st.champ, value: fmtRecord(champ), team: { league: st.league, season, owner: st.champ },
                    detail: `${isHistoryOnly(st.league) ? `Finished ${ordinalSuffix(champ.seed)}` : `#${champ.seed} seed`}${st.runner ? `, beat ${st.runner} in the final` : ''}` };
            // Champion, Sacko and Fraud are settled once they happen; the season-long ones can still change
            if (w) winners.push({ ...w, league: st.league, soFar: !st.complete && !['champ', 'sacko', 'fraud'].includes(key) });
        });
        return winners.length ? { season, final, winners } : null;
    }).filter(Boolean);
}

function renderAwardHistory() {
    populateAwardHistorySelect();
    const opt = AWARD_HISTORY_OPTIONS.find(o => o.key === document.getElementById('award-history-pick').value) || AWARD_HISTORY_OPTIONS[0];
    const league = opt.cross ? 'ALL' : document.getElementById('awardcenter-league').value;
    const rows = awardHistoryRows(opt.key, league).flatMap(r => r.winners.map(w => ({ ...w, season: r.season, open: w.soFar || (!!opt.cross && !r.final) })));
    document.getElementById('award-history-note').textContent = [
        opt.cross ? 'One winner a season across every league, whatever league is picked above.' : league === 'ALL' ? 'One winner per league each season.' : `Every winner in ${league}.`,
        opt.note || (opt.lineups && league === 'ALL' ? 'The RSO leagues sit this one out, since only their scores and standings are saved.' : '')
    ].filter(Boolean).join(' ');

    const wins = {}; // finished seasons only
    rows.filter(w => !w.open && !opt.player).forEach(w => { wins[w.name] = (wins[w.name] || 0) + 1; });
    const most = Object.entries(wins).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
    // A coach award's year shows that season's standings on this page, any other year the league's Season Review
    const year = w => w.league ? seasonLink(w.league, w.season, { cls: 'name-link tabular-nums' })
        : `<button type="button" onclick="showAwardSeason(${w.season}, '${opt.key}-coach')" class="name-link tabular-nums">${w.season}</button>`;
    const showLeague = opt.key === 'cinderella' || (!opt.cross && league === 'ALL');
    const lacks = opt.lineups && isHistoryOnly(league) ? 'has scores and standings only' : opt.key === 'coach' && hasNoBench(league) ? 'has no bench' : '';
    document.getElementById('award-history-list').innerHTML = !rows.length ? emptyNote(lacks ? `${league} ${lacks}, so this award isn't given there.` : 'Nobody has won this award yet.') : `
        ${most.length ? `<p class="text-sm text-slate-300">Most wins: ${most.map(([name, n]) => `${managerLink(name)} (${n})`).join(', ')}.</p>` : ''}
        <div class="card overflow-hidden">${dataTable({
            id: 'award-history-table', rows, first: 5, noun: 'winners',
            cols: [
                { label: 'Season', value: w => w.season, html: year },
                { label: 'Winner', asc: true, value: w => w.name, html: w => `${w.player ? playerLink(w.name) : nameHtml(w.name)}${w.open ? ' <span class="tag">So far</span>' : ''}${showLeague ? `<span class="note block md:hidden">${escHtml(w.league)}</span>` : ''}<span class="note block text-pretty">${awardDetailHtml(w.detail)}</span>` },
                ...(showLeague ? [{ label: 'League', from: 'md', fold: false, asc: true, value: w => w.league, html: w => leagueLink(w.league) }] : []),
                { label: opt.cross && opt.key !== 'cinderella' ? 'Score' : 'Result', num: true, html: w => `<span class="whitespace-nowrap font-semibold text-white">${entryValue(w)}</span>` }
            ]
        })}</div>`;
}
