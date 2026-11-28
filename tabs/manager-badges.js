// tabs/manager-badges.js: Managers tab: achievement badges (computeManagerBadges, owns badgeCache) and career timeline. computeManagerBadges is also used by the badge legend and H2H.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- MANAGERS TAB: ACHIEVEMENT BADGES ---
// BADGE_RULES: moved to config.js
// BADGE_STYLES: moved to config.js

let badgeCache = null;
function computeManagerBadges() {
    const hub = buildHubData();
    if (badgeCache && badgeCache.hub === hub) return badgeCache.byOwner;
    const stats = {};
    const S = o => stats[o] = stats[o] || { titles: 0, repeats: 0, runners: 0, playoffs: 0, pfTitles: 0, highGame: 0, winStreak: 0, lossStreak: 0,
        games: 0, wins: 0, winPct: 0, beltReigns: 0, beltBest: 0, trades: 0, seasons: 0, leagueSet: new Set(), leagues: 0, heartbreaks: 0, sackos: 0 };

    Object.values(hub.seasons).forEach(st => {
        Object.keys(st.teams).forEach(o => { S(o).seasons++; S(o).leagueSet.add(st.league); if (st.complete && st.teams[o].madePlayoffs) S(o).playoffs++; });
        if (!st.complete) return;
        if (st.champ) {
            S(st.champ).titles++;
            const prev = hub.seasons[`${st.league}||${st.season - 1}`];
            if (prev && prev.champ === st.champ) S(st.champ).repeats++;
        }
        if (st.runner) S(st.runner).runners++;
        if (st.sacko) S(st.sacko).sackos++;
        const pfTop = Object.values(st.teams).reduce((a, b) => (b.pf > (a ? a.pf : -1) ? b : a), null);
        if (pfTop && pfTop.pf > 0) S(pfTop.owner).pfTitles++;
    });

    const high = {};
    hub.games.forEach(g => {
        [[g.t1, g.s1, g.s2], [g.t2, g.s2, g.s1]].forEach(([o, my, opp]) => {
            const s = S(o);
            s.games++;
            if (my > opp) s.wins++; else if (my === opp) s.wins += 0.5;
            if (my < opp && opp - my < 2) s.heartbreaks++;
            if (!high[g.league] || my > high[g.league].score) high[g.league] = { owner: o, score: my };
        });
    });
    Object.values(high).forEach(h => { S(h.owner).highGame++; });
    Object.values(stats).forEach(s => { s.winPct = s.games ? s.wins / s.games : 0; s.leagues = s.leagueSet.size; });
    findStreaks(hub.games, 'W').forEach(x => { S(x.owner).winStreak = Math.max(S(x.owner).winStreak, x.len); });
    findStreaks(hub.games, 'L').forEach(x => { S(x.owner).lossStreak = Math.max(S(x.owner).lossStreak, x.len); });
    hub.trades.forEach(t => { new Set(t.sides.map(sd => sd.owner)).forEach(o => { if (o) S(o).trades++; }); });
    Object.values(computeTitleBelts()).forEach(b => b.owners.forEach(o => {
        S(o.owner).beltReigns += o.reigns;
        S(o.owner).beltBest = Math.max(S(o.owner).beltBest, o.best);
    }));

    const byOwner = {};
    Object.keys(stats).forEach(o => {
        byOwner[o] = BADGE_RULES.map(b => {
            const v = b.test(stats[o]);
            return v ? { ...b, value: v, label: b.count ? b.count(v) : (v > 1 ? `×${v}` : '') } : null;
        }).filter(Boolean);
    });
    badgeCache = { hub, byOwner };
    return byOwner;
}

function managerBadgesHtml(owner) {
    const badges = computeManagerBadges()[owner] || [];
    if (!badges.length) return '';
    return `<div class="flex flex-wrap gap-1.5">${badges.map(b => `
                <span title="${escHtml(b.rule)}" class="border ${BADGE_STYLES[b.kind]} px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap">${b.icon} ${escHtml(b.name)}${b.label ? ` <span class="opacity-75">${escHtml(b.label)}</span>` : ''}</span>`).join('')}</div>`;
}

// "How badges are earned" list at the top of the Managers tab, with who holds each one
// moved to tabs/badge-legend.js (loaded before app.js; see index.html)
// --- MANAGERS TAB: CAREER TIMELINE ---
function managerTimelineHtml(owner) {
    const items = Object.values(buildHubData().seasons).filter(st => st.teams[owner])
        .sort((a, b) => a.season - b.season || a.league.localeCompare(b.league));
    if (!items.length) return '';
    const chip = st => {
        const t = st.teams[owner];
        const [icon, cls, label] = st.champ === owner ? ['🏆', 'bg-amber-500/20 border-amber-500/40 text-amber-300', 'Champion']
            : st.runner === owner ? ['🥈', 'bg-slate-400/20 border-slate-400/40 text-slate-200', 'Runner-up']
            : st.third === owner ? ['🥉', 'bg-orange-500/20 border-orange-500/40 text-orange-300', '3rd place']
            : st.sacko === owner ? ['💩', 'bg-rose-500/20 border-rose-500/40 text-rose-300', 'Sacko']
            : t.madePlayoffs ? ['🎟️', 'bg-blue-500/15 border-blue-500/30 text-blue-300', 'Playoffs']
            : ['·', 'bg-slate-900 border-slate-800 text-slate-500', st.complete ? 'Missed playoffs' : 'In progress'];
        return `<span title="${escHtml(`${st.league} ${st.season}: ${t.w}-${t.l}, ${label}`)}" class="inline-flex items-center gap-0.5 border ${cls} px-1.5 py-0.5 rounded text-[10px] font-semibold">${String(st.season).slice(2)}${icon}</span>`;
    };
    const byLeague = {};
    items.forEach(st => { (byLeague[st.league] = byLeague[st.league] || []).push(st); });
    return `<div class="pt-3 border-t border-slate-800 space-y-1.5">
                <p class="text-slate-400 text-xs">Career Timeline</p>
                ${Object.entries(byLeague).map(([lg, list]) => `<div><p class="text-[10px] text-slate-500">${escHtml(lg)}</p><div class="flex flex-wrap gap-1 mt-0.5">${list.map(chip).join('')}</div></div>`).join('')}
            </div>`;
}
