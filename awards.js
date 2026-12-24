// awards.js: award builders and award display, shared by the Weekly Awards and Annual Awards tabs, Season Review,
// podcast show notes and the league chatbot.
//  - awardCard / openAwardModal: the award card + detail modal (owns awardDetailStore)
//  - awardShareUrl / copyAwardLink: shareable award-card links (AWARD_CARD_ENDPOINT in config.js)
//  - Post to Sleeper: paste-ready messages copied to the clipboard (nothing is posted automatically)
//  - weeklyAwards / annualAwards / careerAwards and their *AwardCards renderers
// Classic script, loaded after hub-data.js and before tabs/*.js and app.js (see index.html). Top-level code
// here only declares functions/state; calls into other scripts happen at runtime, after every script has loaded.

// Shared detail modal (same look as the Hall of Records top-10 modal)
let awardDetailStore = [];
function openAwardModal(idx) {
    const d = awardDetailStore[idx];
    if (!d) return;
    document.getElementById('records-modal-title').innerText = `${d.icon} ${d.title}`;
    document.getElementById('records-modal-blurb').innerText = d.blurb;
    document.getElementById('records-modal-body').innerHTML = d.entries.map((e, i) => `
                <div class="flex justify-between items-start gap-4 pt-3 first:pt-0">
                    <div class="flex gap-3">
                        <span class="text-slate-500 font-bold text-xs w-6 text-right pt-0.5">#${i + 1}</span>
                        <div>
                            <p class="font-bold ${i === 0 ? 'text-accent' : 'text-slate-200'} text-sm">${escHtml(e.name)}</p>
                            <p class="text-xs text-slate-400">${escHtml(e.detail)}</p>
                        </div>
                    </div>
                    <span class="font-mono font-bold ${i === 0 ? 'text-emerald-400' : 'text-slate-300'} text-sm whitespace-nowrap">${escHtml(e.value)}</span>
                </div>
            `).join('') || '<p class="text-xs text-slate-500">Not enough data yet.</p>';
    document.getElementById('records-modal').classList.remove('hidden');
}

// Like recordCard, but with its own detail store so re-rendering the Hall of Records doesn't break it.
// `share` adds a link that opens a shareable award card (needs AWARD_CARD_ENDPOINT).
function awardCard(icon, title, blurb, entries, needs, emptyText) {
    const idx = awardDetailStore.push({ icon, title, blurb, entries }) - 1;
    const top = entries[0];
    const rest = entries.slice(1, 3);
    const empty = `<p class="text-xs text-slate-500">${escHtml(emptyText || 'Not enough data yet.')}${needs ? ' ' + escHtml(needs) : ''}</p>`;
    const shareLink = top && AWARD_CARD_ENDPOINT
        ? `<button type="button" onclick="copyAwardLink(event, this)" data-url="${escHtml(awardShareUrl(icon, title, top))}" class="text-[11px] text-slate-400 hover:text-accent font-semibold">📤 Share card</button>` : '';
    const body = top ? `
                <div class="space-y-1">
                    <p class="text-2xl font-extrabold text-emerald-400">${escHtml(top.value)}</p>
                    <p class="font-bold text-accent text-sm">${escHtml(top.name)}</p>
                    <p class="text-xs text-slate-400">${escHtml(top.detail)}</p>
                </div>
                ${rest.length ? `<div class="pt-3 border-t border-slate-800 space-y-2">${rest.map((e, i) => `
                    <div class="flex justify-between items-start gap-3 text-xs">
                        <div>
                            <span class="text-slate-500 font-bold mr-1">#${i + 2}</span>
                            <span class="font-semibold text-slate-200">${escHtml(e.name)}</span>
                            <p class="text-slate-500 ml-5">${escHtml(e.detail)}</p>
                        </div>
                        <span class="font-mono font-bold text-slate-300 whitespace-nowrap">${escHtml(e.value)}</span>
                    </div>`).join('')}</div>` : ''}
            ` : empty;
    return `
                <div onclick="openAwardModal(${idx})" class="bg-cardbg border border-slate-700 hover:border-accent rounded-xl p-5 shadow-sm space-y-3 cursor-pointer transition">
                    <div>
                        <h3 class="font-bold text-white">${icon} ${escHtml(title)}</h3>
                        <p class="text-[11px] text-slate-500">${escHtml(blurb)}</p>
                    </div>
                    ${body}
                    <div class="flex justify-between items-center pt-1">
                        ${entries.length > 3 ? `<p class="text-[11px] text-accent font-semibold">View top ${entries.length} &rarr;</p>` : '<span></span>'}
                        ${shareLink}
                    </div>
                </div>
            `;
}

// --- SHAREABLE AWARD CARDS ---
// AWARD_CARD_ENDPOINT: moved to config.js
function awardShareUrl(icon, title, entry) {
    const qs = new URLSearchParams({ icon, title, name: entry.name, value: entry.value, detail: entry.detail || '' });
    return `${AWARD_CARD_ENDPOINT}/share?${qs}`;
}
// Copies the share link; pasted into a group chat it previews as the award card image.
async function copyAwardLink(event, btn) {
    event.stopPropagation();
    const url = btn.dataset.url;
    try {
        await navigator.clipboard.writeText(url);
    } catch (e) {
        window.prompt('Copy this link:', url);
        return;
    }
    const label = btn.textContent;
    btn.textContent = '✓ Link copied';
    btn.classList.add('text-emerald-400');
    setTimeout(() => { btn.textContent = label; btn.classList.remove('text-emerald-400'); }, 2000);
}

// --- POST TO SLEEPER ---
// Sleeper has no approved way for a bot to post in league chat (its terms ban scripted posting),
// so this builds paste-ready messages: copy one, open the league, paste it into the chat.
let sleeperPostStore = [];
let sleeperPostsToken = 0;
const gazetteCache = {};

function siteLink(tab, league, season, week) {
    const qs = new URLSearchParams({ tab, league, season });
    if (week) qs.set('week', week);
    return `${window.location.origin}${window.location.pathname}?${qs}`;
}

function sleeperAwardsText(league, season, week) {
    const A = weeklyAwards(league, season, week);
    const rows = [
        ['🥊', 'High Score Belt', A.belt], ['🚽', 'Toilet Bowl', A.toilet], ['🥷', 'Robbed', A.robbed],
        ['🍀', 'Lucky Win', A.lucky], ['😱', 'Upset of the Week', A.upset], ['💪', 'One-Man Army', A.army],
        ['🤡', 'Lineup Blunder', A.blunder], ['🎣', 'Waiver Hero', A.hero]
    ].filter(r => r[2][0]).map(([icon, title, e]) => `${icon} ${title}: ${e[0].name} • ${e[0].value}`);
    if (!rows.length) return '';
    return `🏆 ${league} • Week ${week} Awards\n${rows.join('\n')}\n\nFull awards: ${siteLink('weeklyawards', league, season, week)}`;
}

// gazettePlainText: moved to utils.js

function sleeperGazetteText(league, season, article) {
    return `📰 The Dynasty Gazette • ${league} Week ${article.week}\n\n${gazettePlainText(article.text)}\n\nEvery issue: ${siteLink('review', league, season)}`;
}

function fetchGazette(league, season) {
    const key = `${league}|${season}`;
    if (!gazetteCache[key]) {
        gazetteCache[key] = LEAGUE_BOT_ENDPOINT
            ? chatFetchJson(`${LEAGUE_BOT_ENDPOINT}/gazette?league=${encodeURIComponent(league)}&season=${season}`).then(l => Array.isArray(l) ? l : []).catch(() => { delete gazetteCache[key]; return []; })
            : Promise.resolve([]);
    }
    return gazetteCache[key];
}

function sleeperCopyButton(text, label) {
    const idx = sleeperPostStore.push(text) - 1;
    return `<button type="button" onclick="copySleeperPost(this, ${idx})" class="bg-slate-900 border border-slate-700 hover:border-accent rounded-lg px-3 py-1.5 text-xs font-bold text-slate-200">${label}</button>`;
}

async function copySleeperPost(btn, idx) {
    const text = sleeperPostStore[idx];
    if (!text) return;
    try {
        await navigator.clipboard.writeText(text);
    } catch (e) {
        window.prompt('Copy this message:', text);
        return;
    }
    const label = btn.textContent;
    btn.textContent = '✓ Copied, now paste it in Sleeper';
    btn.classList.add('text-emerald-400');
    setTimeout(() => { btn.textContent = label; btn.classList.remove('text-emerald-400'); }, 2500);
}

function renderSleeperPosts(league, season, week) {
    const box = document.getElementById('sleeper-posts');
    if (!box) return;
    const token = ++sleeperPostsToken;
    sleeperPostStore = [];
    const names = week ? [...new Set(buildHubData().games
        .filter(g => g.season === season && g.weekNum === week && (league === 'ALL' || g.league === league))
        .map(g => g.league))].filter(l => leagueRules(l).platform === 'sleeper').sort() : [];
    if (!names.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    box.innerHTML = `
                <div>
                    <h3 class="font-bold text-white">📲 Post to Sleeper • ${season} Week ${week}</h3>
                    <p class="text-[11px] text-slate-500">Copy a message, open the league, and paste it into the league chat.</p>
                </div>
                <div class="divide-y divide-slate-800">${names.map((lg, i) => {
            const id = leagueRules(lg).id;
            const awards = sleeperAwardsText(lg, season, week);
            return `<div class="py-2 flex flex-wrap items-center gap-2">
                        <span class="font-bold text-accent text-sm w-full sm:w-auto sm:mr-auto">${escHtml(lg)}</span>
                        ${awards ? sleeperCopyButton(awards, '📋 Copy awards') : '<span class="text-xs text-slate-500">No awards yet</span>'}
                        <span id="sleeper-gazette-${i}"></span>
                        ${id ? `<a href="https://sleeper.com/leagues/${encodeURIComponent(id)}" target="_blank" rel="noopener" class="text-xs font-bold text-slate-400 hover:text-accent">Open in Sleeper ↗</a>` : ''}
                    </div>`;
        }).join('')}</div>`;
    names.forEach((lg, i) => {
        fetchGazette(lg, season).then(list => {
            if (token !== sleeperPostsToken) return;
            const article = list.find(a => Number(a.week) === week);
            const slot = document.getElementById(`sleeper-gazette-${i}`);
            if (article && slot) slot.innerHTML = sleeperCopyButton(sleeperGazetteText(lg, season, article), '📰 Copy Gazette');
        });
    });
}

// Each team's average score in a season before a given week (for upset detection)
function averagesBefore(league, season, week) {
    const sums = {};
    buildHubData().games.forEach(g => {
        if (g.league !== league || g.season !== season || g.weekNum >= week) return;
        [[g.t1, g.s1], [g.t2, g.s2]].forEach(([o, s]) => { const x = sums[o] = sums[o] || { t: 0, n: 0 }; x.t += s; x.n++; });
    });
    const out = {};
    Object.keys(sums).forEach(o => { out[o] = sums[o].t / sums[o].n; });
    return out;
}

// A team without a point in any of its games this season (3+): nobody is running it
function neverScored(league, season, owner) {
    const scores = buildHubData().games.filter(g => g.league === league && g.season === season)
        .flatMap(g => (g.t1 === owner ? [g.s1] : g.t2 === owner ? [g.s2] : []));
    return scores.length >= 3 && scores.every(s => !s);
}

function weeklyAwards(league, season, week) {
    const hub = buildHubData();
    const leagues = [...new Set(hub.games.filter(g => g.season === season && g.weekNum === week && (league === 'ALL' || g.league === league)).map(g => g.league))];
    const A = { belt: [], toilet: [], robbed: [], lucky: [], upset: [], army: [], perfect: [], blunder: [], hero: [] };
    leagues.forEach(lg => {
        const games = hub.games.filter(g => g.league === lg && g.season === season && g.weekNum === week);
        const sides = games.flatMap(g => [
            { owner: g.t1, score: g.s1, opp: g.t2, oppScore: g.s2, g },
            { owner: g.t2, score: g.s2, opp: g.t1, oppScore: g.s1, g }]);
        if (sides.length < 4) return;
        const byScore = [...sides].sort((a, b) => b.score - a.score);
        const vs = x => `${x.score.toFixed(2)}–${x.oppScore.toFixed(2)} vs ${x.opp} • ${lg}`;
        A.belt.push({ name: byScore[0].owner, value: `${byScore[0].score.toFixed(2)} pts`, detail: vs(byScore[0]), sort: byScore[0].score });
        const low = byScore.filter(x => x.score > 0 || !neverScored(lg, season, x.owner)).pop();
        A.toilet.push({ name: low.owner, value: `${low.score.toFixed(2)} pts`, detail: vs(low), sort: -low.score });
        if (byScore[1].score < byScore[1].oppScore) A.robbed.push({ name: byScore[1].owner, value: `${byScore[1].score.toFixed(2)} (L)`, detail: `2nd-highest score of the week • ${vs(byScore[1])}`, sort: byScore[1].score });
        byScore.slice(-3).filter(x => x.score > x.oppScore).forEach(x => A.lucky.push({ name: x.owner, value: `${x.score.toFixed(2)} (W)`, detail: `Bottom-3 score, still won • ${vs(x)}`, sort: -x.score }));
        const avg = averagesBefore(lg, season, week);
        sides.filter(x => x.score > x.oppScore && avg[x.owner] !== undefined && avg[x.opp] !== undefined && avg[x.opp] > avg[x.owner])
            .forEach(x => A.upset.push({ name: `${x.owner} over ${x.opp}`, value: `${(avg[x.opp] - avg[x.owner]).toFixed(1)} pt gap`, detail: `Came in averaging ${avg[x.owner].toFixed(1)} vs ${avg[x.opp].toFixed(1)} • ${vs(x)}`, sort: avg[x.opp] - avg[x.owner] }));
        const lineups = hub.lineups.filter(l => l.league === lg && l.season === season && l.weekNum === week);
        const scoreOf = {};
        sides.forEach(x => { scoreOf[x.owner] = x; });
        lineups.forEach(l => {
            const top = [...l.starters].sort((a, b) => b.pts - a.pts)[0];
            if (top && l.score > 0) A.army.push({ name: l.owner, value: pct1(top.pts / l.score), detail: `${top.name} scored ${top.pts.toFixed(2)} of ${l.score.toFixed(2)} • ${lg}`, sort: top.pts / l.score });
            if (l.optimal - l.score < 0.01 && !hasNoBench(lg)) A.perfect.push({ name: l.owner, value: `${l.score.toFixed(2)} pts`, detail: `Started the best possible lineup • ${lg}`, sort: l.score });
            const x = scoreOf[l.owner];
            if (x && x.score < x.oppScore && l.optimal > x.oppScore) A.blunder.push({ name: l.owner, value: `-${(l.optimal - l.score).toFixed(2)}`, detail: `Lost ${x.score.toFixed(2)}–${x.oppScore.toFixed(2)} to ${x.opp}; best lineup was ${l.optimal.toFixed(2)} • ${lg}`, sort: l.optimal - l.score });
        });
        hub.pickups.filter(p => p.league === lg && p.season === season && p.weekNum <= week).forEach(p => {
            const l = lineups.find(x => x.owner === p.owner);
            const st = l && l.starters.find(s => normalizePlayerName(s.name) === normalizePlayerName(p.player.name));
            if (st) A.hero.push({ name: p.owner, value: `${st.pts.toFixed(2)} pts`, detail: `${st.name}, picked up week ${p.weekNum}${p.bid ? ` for $${Math.round(p.bid)}` : ''} • ${lg}`, sort: st.pts });
        });
    });
    Object.keys(A).forEach(k => A[k].sort((a, b) => b.sort - a.sort));
    return A;
}

function weeklyAwardCards(league, season, week) {
    const A = weeklyAwards(league, season, week);
    const lineupNote = 'Needs the weekly lineup data from the sync.';
    return [
        awardCard('🥊', 'High Score Belt', 'Highest score of the week', A.belt),
        awardCard('🚽', 'Toilet Bowl', 'Lowest score of the week', A.toilet),
        awardCard('🥷', 'Robbed', 'Second-highest score of the week, and still lost', A.robbed, '', 'Nobody got robbed this week.'),
        awardCard('🍀', 'Lucky Win', 'Won with a bottom-three score', A.lucky, '', 'No lucky wins this week.'),
        awardCard('😱', 'Upset of the Week', 'Beat a team that came in averaging more points', A.upset, '', 'No upsets this week (or it is week 1).'),
        ...(isHistoryOnly(league) ? [] : [ // from lineups and pickups
            awardCard('💪', 'One-Man Army', 'Biggest share of a team score from one player', A.army, lineupNote),
            awardCard('🧠', 'Perfect Lineup', 'Started the best possible lineup', A.perfect, lineupNote),
            awardCard('🤡', 'Lineup Blunder', 'Lost, but the best lineup on the roster would have won', A.blunder, lineupNote),
            awardCard('🎣', 'Waiver Hero', 'Best game from a player picked up this season', A.hero, 'Needs the waiver data from the sync.')
        ])
    ];
}

function annualAwards(league, season) {
    const hub = buildHubData();
    const sts = Object.values(hub.seasons).filter(s => s.season === season && (league === 'ALL' || s.league === league));
    const A = { sacko: [], fraud: [], cinderella: [], cursed: [], improved: [], average: [], baron: [], coach: [], mvp: [], wizard: [], spender: [] };
    sts.forEach(st => {
        const lg = st.league;
        const teams = st.ranked.filter(t => t.w + t.l + t.t > 0);
        if (!teams.length) return;
        if (st.sacko) {
            const t = st.teams[st.sacko];
            A.sacko.push({ name: st.sacko, value: `${t.w}-${t.l}${t.t ? '-' + t.t : ''}`, detail: `Last place • ${t.pf.toFixed(1)} PF • ${lg}`, sort: -t.w - t.pf / 10000 });
        }
        const top = teams[0];
        const firstPlayoff = st.playoffGames.find(g => g.t1 === top.owner || g.t2 === top.owner);
        if (firstPlayoff) {
            const mine = firstPlayoff.t1 === top.owner ? firstPlayoff.s1 : firstPlayoff.s2;
            const theirs = firstPlayoff.t1 === top.owner ? firstPlayoff.s2 : firstPlayoff.s1;
            const opp = firstPlayoff.t1 === top.owner ? firstPlayoff.t2 : firstPlayoff.t1;
            if (mine < theirs) A.fraud.push({ name: top.owner, value: `${top.w}-${top.l} → out`, detail: `#1 seed, lost first playoff game ${mine.toFixed(2)}–${theirs.toFixed(2)} to ${opp} • ${lg}`, sort: top.w });
        }
        if (st.champ && st.teams[st.champ]) {
            const seed = st.teams[st.champ].seed, place = ordinalSuffix(seed);
            // RSO saves its last playoff spots for the most points, so there a team's place isn't its playoff seed
            A.cinderella.push({ name: st.champ, sort: seed, ...(isHistoryOnly(lg)
                ? { value: `${place} place`, detail: `Finished ${place} in the standings and won the title • ${lg}` }
                : { value: `#${seed} seed`, detail: `Won the title from the #${seed} seed • ${lg}` }) });
        }
        const cursed = [...teams].sort((a, b) => b.pa - a.pa)[0];
        if (cursed && cursed.pa) A.cursed.push({ name: cursed.owner, value: `${cursed.pa.toFixed(1)} PA`, detail: `Most points scored against • ${lg}`, sort: cursed.pa / Math.max(1, cursed.scores.length) });
        const prev = seasonOf(lg, season - 1);
        teams.forEach(t => {
            const p = prev && prev.teams[t.owner];
            const gp = x => x.w + x.l + x.t;
            if (p && gp(p) >= 8 && gp(t) >= 8) {
                const d = (t.w + t.t / 2) / gp(t) - (p.w + p.t / 2) / gp(p);
                if (d > 0) A.improved.push({ name: t.owner, value: `+${(d * 100).toFixed(0)} pts of win %`, detail: `${p.w}-${p.l} → ${t.w}-${t.l} • ${lg}`, sort: d });
            }
        });
        const pfs = teams.map(t => t.pf).sort((a, b) => a - b);
        const medPf = pfs[Math.floor(pfs.length / 2)] || 1;
        teams.forEach(t => {
            const g = t.w + t.l + t.t;
            if (g < 6) return;
            const d = Math.abs((t.w + t.t / 2) / g - 0.5) + Math.abs(t.pf / medPf - 1);
            A.average.push({ name: t.owner, value: `${t.w}-${t.l}${t.t ? '-' + t.t : ''}`, detail: `${t.pf.toFixed(1)} PF vs ${medPf.toFixed(1)} league median • ${lg}`, sort: -d });
        });
        const tc = {};
        hub.trades.filter(t => t.league === lg && t.season === season).forEach(t => {
            const h = tradeHeadlineGrade(hubTradeGrades(t));
            t.sides.forEach((s, i) => {
                const x = tc[s.owner] = tc[s.owner] || { n: 0, net: 0, graded: 0 };
                x.n++;
                const m = h && h.g.sides[i] && h.g.sides[i].margin;
                if (typeof m === 'number') { x.net += m; x.graded++; }
            });
        });
        Object.entries(tc).forEach(([o, x]) => A.baron.push({ name: o, value: `${x.n} trade${x.n > 1 ? 's' : ''}`, detail: `${x.graded ? `Net grade margin ${x.net >= 0 ? '+' : ''}${Math.round(x.net * 100)}% (outcome so far, else deal)` : 'Not graded yet'} • ${lg}`, sort: x.n + x.net / 1e6 }));
        lineupIqRows(lg, season).filter(r => r.weeks >= 6).forEach(r => {
            if (!hasNoBench(lg)) A.coach.push({ name: r.owner, value: pct1(r.iq), detail: `${r.perfect} perfect week${r.perfect === 1 ? '' : 's'}, ${r.left.toFixed(1)} pts left on bench • ${lg}`, sort: r.iq });
            if (r.mvpName) A.mvp.push({ name: r.mvpName, value: `${r.mvpPts.toFixed(1)} pts`, detail: `Started for ${r.owner} • ${pct1(r.mvpPts / (r.score || 1))} of the team's points • ${lg}`, sort: r.mvpPts });
        });
        const pk = {};
        hub.pickups.filter(p => p.league === lg && p.season === season).forEach(p => {
            const x = pk[p.owner] = pk[p.owner] || { pts: 0, spent: 0, adds: 0, best: null };
            x.pts += p.pts; x.spent += p.bid; x.adds++;
            if (!x.best || p.pts > x.best.pts) x.best = p;
        });
        Object.entries(pk).forEach(([o, x]) => {
            if (x.pts > 0) A.wizard.push({ name: o, value: `${x.pts.toFixed(1)} pts`, detail: `Best: ${x.best.player.name} (${x.best.pts.toFixed(1)}) • ${x.adds} pickups • ${lg}`, sort: x.pts });
            if (x.spent > 0) A.spender.push({ name: o, value: `$${Math.round(x.spent)}`, detail: `${(x.pts / x.spent).toFixed(1)} starting pts per $ • ${lg}`, sort: x.spent });
        });
    });
    Object.keys(A).forEach(k => A[k].sort((a, b) => b.sort - a.sort));
    return A;
}

function annualAwardCards(league, season) {
    const A = annualAwards(league, season);
    return [
        awardCard('💩', 'The Sacko', 'Last place in the regular-season standings (finished seasons)', A.sacko, '', 'Awarded once the season is finished.'),
        awardCard('🎭', 'The Fraud', '#1 seed that lost its first playoff game', A.fraud, '', 'No frauds this season (yet).'),
        cinderellaCard(season), // one per season across every league, like the coach awards
        awardCard('🎯', 'Most Cursed', 'Most points scored against', A.cursed),
        awardCard('📈', 'Most Improved', 'Biggest jump in win % from last season', A.improved, '', 'Needs 8+ games this season and last.'),
        awardCard('😐', 'Mr. Average', 'Closest to .500 and the league median points', A.average),
        ...(isHistoryOnly(league) ? [] : [ // from trades, lineups and pickups
            awardCard('🤝', 'Trade Baron', 'Most trades made (net grade margin in the detail)', A.baron),
            awardCard('🧠', 'Coach of the Year', 'Best Lineup IQ: actual points over best possible', A.coach, 'Needs the weekly lineup data from the sync.'),
            awardCard('🌟', 'Season MVP', 'Most starting points by one player for one team', A.mvp, 'Needs the weekly lineup data from the sync.'),
            awardCard('🎣', 'Waiver Wizard', 'Most starting points from pickups', A.wizard, 'Needs the waiver data from the sync.'),
            awardCard('💸', 'Big Spender', 'Most FAAB spent', A.spender, 'Needs the waiver data from the sync.')
        ]),
        overallCoachCard(season),
        overallCoachCard(season, 'regular')
    ];
}

// Always across every league (they ignore the league filter), since they need coaches in 3+ leagues
function overallCoachCard(season, mode = 'overall') {
    const S = overallCoachStandings(season, mode);
    const M = OVERALL_COACH_MODES[mode];
    const blurb = S.complete ? M.blurb(S.minLeagues) : `Race so far across all leagues (${leagueWord(S.minLeagues)}). ${M.when}`;
    return awardCard(M.icon, M.title, blurb, overallCoachEntries(season, mode), '', `Nobody played in ${leagueWord(S.minLeagues)} this season.`);
}

// --- CINDERELLA (one winner per season across every league) ---
// The champion who came in from the lowest seed. In the history-only RSO leagues that is the place in the standings,
// since their last playoff spots go to the most points. Ties go to the worse regular-season win %, then fewer points for.
// Final once every league that season has crowned a champion; until then it is the race so far.
// (annualAwards(league).cinderella still lists each league's champion and seed, for the season pages and checks.)
function seasonCinderella(season) {
    const sts = Object.values(buildHubData().seasons).filter(st => st.season === season && st.ranked.filter(t => t.w + t.l + t.t > 0).length >= 4);
    const pct = t => { const g = t.w + t.l + t.t; return g ? (t.w + t.t / 2) / g : 0; };
    const rows = sts.filter(st => st.champ && st.teams[st.champ]).map(st => {
        const t = st.teams[st.champ];
        return { owner: st.champ, league: st.league, seed: t.seed || 0, w: t.w, l: t.l, t: t.t, pct: pct(t), pf: t.pf, place: isHistoryOnly(st.league) };
    }).sort((a, b) => b.seed - a.seed || a.pct - b.pct || a.pf - b.pf);
    const waiting = sts.filter(st => !st.complete).map(st => st.league);
    return { season, rows, waiting, complete: sts.length > 0 && !waiting.length };
}

const cinderellaSeed = r => r.place ? `${ordinalSuffix(r.seed)} place` : `#${r.seed} seed`;

function cinderellaEntries(season) {
    return seasonCinderella(season).rows.map(r => ({
        name: r.owner, value: cinderellaSeed(r), sort: r.seed,
        detail: `${r.place ? `Finished ${ordinalSuffix(r.seed)} in the standings` : `From the #${r.seed} seed`} (${r.w}-${r.l}${r.t ? '-' + r.t : ''}) and won the title • ${r.league}`
    }));
}

// Always across every league (it ignores the league filter), so there is one Cinderella a season
function cinderellaCard(season) {
    const S = seasonCinderella(season);
    const blurb = S.complete || !S.rows.length
        ? 'One per season across all leagues: the champion from the lowest seed'
        : `Race so far across all leagues: final once every league has a champion (waiting on ${S.waiting.length})`;
    return awardCard('👠', 'Cinderella', blurb, cinderellaEntries(season), '', 'Awarded once a champion is crowned.');
}

// --- OVERALL BEST COACH + REGULAR SEASON COACH (one winner per season across every league) ---
// For coaches in OVERALL_COACH_MIN_LEAGUES+ leagues that season (1+ in 2015-2017, see below). Every part is measured as a share of the
// league (1 for first, 0 for last), so 10- and 12-team leagues compare fairly, and the coach's score is the
// average over their leagues.
//  - overall: per league up to 75 = regular-season standings place (30) + points-for rank (20) + made the
//    playoffs (25), plus 15 per title on top of the average. Final once every league has crowned a champion
//    (after week 17); until then it is shown as the race so far.
//  - regular: no playoff results at all: standings place (60) + points-for rank (40), out of 100. Final once
//    every league's regular season is over.
// Neither is the per-league Coach of the Year (Lineup IQ).
const OVERALL_COACH_MIN_LEAGUES = 3;
// Early seasons with fewer leagues tracked: both coach awards take anyone in this many leagues instead
const OVERALL_COACH_MIN_LEAGUES_BY_SEASON = { overall: { 2015: 1, 2016: 1, 2017: 1 }, regular: { 2015: 1, 2016: 1, 2017: 1 } };
function overallCoachMinLeagues(season, mode = 'overall') {
    const m = OVERALL_COACH_MIN_LEAGUES_BY_SEASON[mode];
    return m && m[season] !== undefined ? m[season] : OVERALL_COACH_MIN_LEAGUES;
}
const leagueWord = n => `${n}+ league${n === 1 ? '' : 's'}`;
const OVERALL_COACH_WEIGHTS = { record: 30, points: 20, playoffs: 25, title: 15 };
const OVERALL_COACH_MODES = {
    overall: {
        icon: '👑', title: 'Overall Best Coach', weights: OVERALL_COACH_WEIGHTS, when: 'Awarded after Week 17',
        blurb: min => `Best coach across all leagues (${leagueWord(min)}): record, points, playoffs, titles`
    },
    regular: {
        icon: '📋', title: 'Regular Season Coach', weights: { record: 60, points: 40, playoffs: 0, title: 0 }, when: 'Awarded when the regular season ends',
        blurb: min => `Best regular season across all leagues (${leagueWord(min)}): standings finish and points, no playoffs`
    }
};

// True once a league-season has played its last regular-season week (or crowned a champion)
function regularSeasonDone(st) {
    if (st.complete) return true;
    const last = playoffStartWeek(st.league, st.season) - 1;
    return buildHubData().games.some(g => g.league === st.league && g.season === st.season && g.weekNum >= last);
}

function overallCoachStandings(season, mode = 'overall') {
    const W = OVERALL_COACH_MODES[mode].weights;
    const minLeagues = overallCoachMinLeagues(season, mode);
    const per = {};
    const sts = Object.values(buildHubData().seasons).filter(st => st.season === season && st.ranked.filter(t => t.w + t.l + t.t > 0).length >= 4);
    sts.forEach(st => {
        const teams = st.ranked.filter(t => t.w + t.l + t.t > 0);
        const n = teams.length;
        const share = (list, t) => (n - 1 - list.indexOf(t)) / (n - 1); // 1 for first place, 0 for last
        const byPf = [...teams].sort((a, b) => b.pf - a.pf);
        teams.forEach(t => {
            const champ = st.champ === t.owner;
            const po = !!t.madePlayoffs || champ;
            (per[t.owner] = per[t.owner] || []).push({
                league: st.league, seed: t.seed, n, w: t.w, l: t.l, t: t.t, pf: t.pf, po, champ, runner: st.runner === t.owner,
                pfRank: byPf.indexOf(t) + 1,
                record: W.record * share(teams, t), points: W.points * share(byPf, t), playoffs: po ? W.playoffs : 0
            });
        });
    });
    const waiting = sts.filter(st => !(mode === 'regular' ? regularSeasonDone(st) : st.complete)).map(st => st.league);
    const complete = sts.length > 0 && !waiting.length;
    const avg = (list, k) => list.reduce((a, x) => a + x[k], 0) / list.length;
    const rows = Object.entries(per).filter(([, list]) => list.length >= minLeagues).map(([owner, list]) => {
        const titles = W.title ? list.filter(x => x.champ).length : 0;
        const record = avg(list, 'record'), points = avg(list, 'points'), playoffs = avg(list, 'playoffs');
        const w = list.reduce((a, x) => a + x.w, 0), l = list.reduce((a, x) => a + x.l, 0), t = list.reduce((a, x) => a + x.t, 0);
        return {
            owner, leagues: list.sort((a, b) => a.league.localeCompare(b.league)), titles,
            playoffCount: list.filter(x => x.po).length, firstSeeds: list.filter(x => x.seed === 1).length, w, l, t,
            pf: list.reduce((a, x) => a + x.pf, 0),
            record, points, playoffs, titleBonus: titles * W.title,
            score: record + points + playoffs + titles * W.title
        };
    }).sort((a, b) => b.score - a.score || b.titles - a.titles || b.playoffCount - a.playoffCount || (b.w - b.l) - (a.w - a.l));
    return { season, mode, complete, waiting, leagues: sts.length, minLeagues, rows };
}

function overallCoachDetail(r, mode = 'overall') {
    const rec = `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`;
    if (mode === 'regular') return `${rec} combined${r.firstSeeds ? ` • ${r.firstSeeds} #1 seed${r.firstSeeds > 1 ? 's' : ''}` : ''} • ${r.leagues.length} leagues`;
    return `${r.titles ? `${r.titles} title${r.titles > 1 ? 's' : ''} • ` : ''}${r.playoffCount}/${r.leagues.length} playoffs • ${rec} combined • ${r.leagues.length} leagues`;
}

function overallCoachEntries(season, mode = 'overall') {
    return overallCoachStandings(season, mode).rows.map(r => ({ name: r.owner, value: r.score.toFixed(1), detail: overallCoachDetail(r, mode), sort: r.score }));
}

// Winners of every finished season, newest first
function overallCoachWinners(mode = 'overall') {
    const seasons = [...new Set(Object.values(buildHubData().seasons).map(s => s.season))].filter(Boolean).sort((a, b) => b - a);
    return seasons.map(s => overallCoachStandings(s, mode)).filter(x => x.complete && x.rows.length).map(x => ({ season: x.season, row: x.rows[0], runnerUp: x.rows[1] }));
}

function careerAwards(league) {
    const hub = buildHubData();
    const inLeague = x => league === 'ALL' || x.league === league;
    const A = { elo: [], rings: [], ice: [], allplay: [], sackos: [], cursed: [], iron: [], shark: [], hof: [] };
    const elo = league === 'ALL' ? hub.elo : computeElo(hub.games, league);
    elo.table.filter(r => r.games >= 20).forEach(r => A.elo.push({ name: r.owner, value: `${Math.round(r.rating)}`, detail: `Peak ${Math.round(r.peak.rating)} in ${r.peak.season} • ${r.games} games`, sort: r.rating }));

    const per = {};
    const P = o => per[o] = per[o] || { seasons: 0, titles: 0, sackos: 0, sackoList: [], regW: 0, regG: 0, poW: 0, poG: 0, pa: 0, games: 0, apW: 0, apG: 0, leagues: new Set() };
    Object.values(hub.seasons).filter(inLeague).forEach(st => {
        Object.values(st.teams).forEach(t => {
            const p = P(t.owner);
            p.seasons += st.complete ? 1 : 0;
            p.leagues.add(st.league);
            if (st.champ === t.owner) p.titles++;
            if (st.sacko === t.owner) { p.sackos++; p.sackoList.push(`${st.league} ${st.season}`); }
        });
    });
    const weeks = {};
    hub.games.filter(inLeague).forEach(g => {
        const reg = g.weekNum < playoffStartWeek(g.league, g.season);
        [[g.t1, g.s1, g.s2], [g.t2, g.s2, g.s1]].forEach(([o, s, a]) => {
            const p = P(o);
            p.pa += a; p.games++;
            if (reg) { p.regG++; if (s > a) p.regW++; else if (s === a) p.regW += 0.5; }
            else if (g.playoffCounts) { p.poG++; if (s > a) p.poW++; }
            if (reg) (weeks[`${g.league}|${g.season}|${g.weekNum}`] = weeks[`${g.league}|${g.season}|${g.weekNum}`] || []).push({ o, s });
        });
    });
    Object.values(weeks).forEach(list => list.forEach(x => list.forEach(y => {
        if (x === y) return;
        const p = P(x.o); p.apG++;
        if (x.s > y.s) p.apW++; else if (x.s === y.s) p.apW += 0.5;
    })));
    Object.entries(per).forEach(([o, p]) => {
        if (p.seasons >= 3) A.rings.push({ name: o, value: `${pct1(p.titles / p.seasons)}`, detail: `${p.titles} title${p.titles === 1 ? '' : 's'} in ${p.seasons} finished seasons`, sort: p.titles / p.seasons + p.titles / 1000 });
        if (p.poG >= 4 && p.regG >= 20) {
            const d = p.poW / p.poG - p.regW / p.regG;
            A.ice.push({ name: o, value: `${d >= 0 ? '+' : ''}${(d * 100).toFixed(0)}`, detail: `Playoffs ${p.poW}-${p.poG - p.poW} (${pct1(p.poW / p.poG)}) vs regular season ${pct1(p.regW / p.regG)}`, sort: d });
        }
        if (p.apG >= 300) A.allplay.push({ name: o, value: pct1(p.apW / p.apG), detail: `${Math.round(p.apW)}-${Math.round(p.apG - p.apW)} all-play across ${p.leagues.size} league${p.leagues.size > 1 ? 's' : ''}`, sort: p.apW / p.apG });
        if (p.sackos) A.sackos.push({ name: o, value: `${p.sackos} Sacko${p.sackos > 1 ? 's' : ''}`, detail: p.sackoList.join(', '), sort: p.sackos });
        if (p.games >= 20) A.cursed.push({ name: o, value: `${Math.round(p.pa).toLocaleString()} PA`, detail: `${(p.pa / p.games).toFixed(1)} per game over ${p.games} games`, sort: p.pa });
        const leagueSeasons = Object.values(hub.seasons).filter(s => inLeague(s) && s.teams[o]).length;
        A.iron.push({ name: o, value: `${leagueSeasons} seasons`, detail: `Across ${p.leagues.size} league${p.leagues.size > 1 ? 's' : ''}`, sort: leagueSeasons });
    });
    // Trade Shark: average outcome margin over finished trades (final outcome grade), deal margin as the tiebreak
    const tc = {};
    hub.trades.filter(inLeague).forEach(t => {
        const g = hubTradeGrades(t), o = g.outcome;
        if (o.status !== 'graded' || o.empty || !o.sides.length || o.sides[0].margin === undefined) return;
        o.sides.forEach((s, i) => {
            const x = tc[s.owner] = tc[s.owner] || { n: 0, margin: 0, won: 0, deal: 0, dealN: 0 };
            x.n++; x.margin += s.margin; if (marginLetter(s.margin) !== 'B' && s.margin > 0) x.won++;
            const d = g.deal.status === 'graded' && g.deal.sides[i];
            if (d) { x.deal += d.margin; x.dealN++; }
        });
    });
    const signedPct = m => `${m >= 0 ? '+' : ''}${Math.round(m * 100)}%`;
    Object.entries(tc).filter(([, x]) => x.n >= 3).forEach(([o, x]) => {
        const avg = x.margin / x.n, deal = x.dealN ? x.deal / x.dealN : 0;
        A.shark.push({ name: o, value: `${signedPct(avg)} avg`, detail: `Won ${x.won} of ${x.n} finished trades (outcome grade)${x.dealN ? ` • deals ${signedPct(deal)} avg` : ''}`, sort: avg + deal / 1000 });
    });
    lineupIqRows(league, 'ALL', true).filter(r => r.weeks >= 20).forEach(r => A.hof.push({ name: r.owner, value: pct1(r.iq), detail: `${r.weeks} weeks • ${r.perfect} perfect • ${r.left.toFixed(0)} pts left on bench`, sort: r.iq }));
    Object.keys(A).forEach(k => A[k].sort((a, b) => b.sort - a.sort));
    Object.keys(A).forEach(k => { A[k] = A[k].slice(0, 15); });
    return A;
}

function careerAwardCards(league) {
    const A = careerAwards(league);
    return [
        awardCard('📊', 'Elo King', 'Highest current all-time Elo rating (20+ games)', A.elo),
        awardCard('💍', 'Ring Rate', 'Titles per finished season (3+ seasons)', A.rings),
        awardCard('❄️', 'Ice in the Veins', 'Playoff win % minus regular-season win % (4+ playoff games)', A.ice),
        awardCard('🐐', 'Lifetime All-Play', 'Career win % if you played every team every week', A.allplay),
        awardCard('💩', 'Sacko Collector', 'Most career last-place finishes', A.sackos),
        awardCard('🪦', 'Most Cursed Career', 'Most career points scored against', A.cursed),
        awardCard('🏟️', 'Iron Man', 'Most league-seasons played', A.iron),
        ...(isHistoryOnly(league) ? [] : [ // from trades and lineups
            awardCard('🦈', 'Trade Shark', 'Best average outcome-grade margin on finished trades (3+); deal margin breaks ties', A.shark),
            awardCard('🧠', 'Hall of Fame Coach', 'Best career Lineup IQ (20+ weeks)', A.hof, 'Needs the weekly lineup data from the sync.')
        ])
    ];
}
