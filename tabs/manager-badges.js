// tabs/manager-badges.js: a manager's badges and career timeline, for their row on the Managers page and the details panel.
// computeManagerBadges (owns badgeCache) is also used by the badge list and Head-to-Head.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- Badges (the rules are in config.js) ---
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

const BADGE_TAGS = { gold: 'tag-gold', good: '', shame: 'tag-bad' };

// A badge that opens how it's earned and who has it (badge-legend.js). b: an earned badge, or a rule from BADGE_RULES
const badgeButton = b => `<button type="button" onclick="openBadge(this.dataset.badge)" data-badge="${escHtml(b.name)}" class="tag ${BADGE_TAGS[b.kind]} h-9 px-2.5 text-[0.8125rem] hover:border-slate-500 hover:text-white">${b.icon} ${escHtml(b.name)}${b.label ? ` <b class="font-semibold">${escHtml(b.label)}</b>` : ''}</button>`;

function managerBadgesHtml(owner) {
    const kinds = Object.keys(BADGE_TAGS), badges = [...(computeManagerBadges()[owner] || [])].sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
    return !badges.length ? '' : `
        <div class="flex flex-wrap gap-2">${badges.map(badgeButton).join('')}</div>
        <p class="note mt-2">Pick a badge for how it's earned and who has it.</p>`;
}

// --- Career timeline: a line per league, a box per season ---
const CAREER_MARKS = {
    champ: ['🏆', 'Champion', 'tag-gold'], runner: ['🥈', 'Runner-up', ''], third: ['🥉', '3rd place', ''],
    playoffs: ['✓', 'Made the playoffs', 'tag-info'], missed: ['–', 'Missed the playoffs', ''], sacko: ['💩', 'Last place', 'tag-bad'],
    open: ['…', 'Season under way', '']
};
const careerMark = (st, owner) => ['champ', 'runner', 'third', 'sacko'].find(place => st[place] === owner)
    || (!regularSeasonDone(st) ? 'open' : st.teams[owner].madePlayoffs ? 'playoffs' : 'missed');

function managerTimelineHtml(owner) {
    const played = t => t && t.w + t.l + t.t;
    const seasons = Object.values(buildHubData().seasons).filter(st => played(st.teams[owner]))
        .sort((a, b) => a.season - b.season || a.league.localeCompare(b.league));
    if (!seasons.length) return '';
    const first = seasons[0].season, years = Array.from({ length: seasons[seasons.length - 1].season - first + 1 }, (_, i) => first + i);
    const used = new Set(), leagues = [...new Set(seasons.map(st => st.league))];
    const box = st => {
        if (!st) return '<span class="h-px self-center bg-line"></span>'; // a year without a team
        const mark = careerMark(st, owner), [sign, text, cls] = CAREER_MARKS[mark];
        used.add(mark);
        return teamLink(st.league, st.season, owner, {
            label: `<span aria-hidden="true">'${String(st.season).slice(2)}</span><span aria-hidden="true">${sign}</span><span class="sr-only">${escHtml(st.league)} ${st.season}: ${text}, ${fmtRecord(st.teams[owner])}</span>`,
            cls: `tag ${cls} h-11 w-full flex-col justify-center gap-1 px-0 leading-none hover:border-slate-500 hover:text-white`
        });
    };
    const lines = leagues.map(league => `
        <div>
            <p class="text-sm">${leagueLink(league)}</p>
            <div class="mt-1.5 grid gap-[3px] sm:gap-1" style="grid-template-columns:repeat(${years.length},minmax(0,2.75rem))">${years.map(y => box(seasons.find(st => st.league === league && st.season === y))).join('')}</div>
        </div>`).join('');
    const legend = Object.keys(CAREER_MARKS).filter(mark => used.has(mark)).map(mark => `
        <li class="flex items-center gap-1.5"><span class="tag ${CAREER_MARKS[mark][2]} h-6 w-6 justify-center px-0">${CAREER_MARKS[mark][0]}</span>${CAREER_MARKS[mark][1]}</li>`).join('');
    return panelSection('Career timeline', `<div class="space-y-3">${lines}</div><ul class="note mt-4 flex flex-wrap gap-x-4 gap-y-2">${legend}</ul>`, 'Pick a season to see every game.');
}
