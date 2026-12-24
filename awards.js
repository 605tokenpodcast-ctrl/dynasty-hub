// awards.js: award builders and award display, shared by the Weekly Awards and Annual Awards pages, Home, Season Review,
// Season Wrapped, the podcast show notes and the league chatbot.
//  - weeklyAwards / annualAwards / careerAwards: every award's ranking, best first: [{ name, value, detail, sort }], plain
//    text. game or team: the game or season an entry is about, which its value opens (see rankCard in ui.js)
//  - weeklyAwardCards / annualAwardCards / careerAwardCards: those as cards for the two award pages
//  - awardCard / openAwardModal: one award, and its full list in the details panel (owns awardDetailStore)
//  - awardShareUrl: shareable award-card links (AWARD_CARD_ENDPOINT in config.js)
//  - Post to Sleeper: paste-ready messages copied to the clipboard (nothing is posted automatically)
// Classic script, loaded after hub-data.js and before tabs/*.js and app.js (see index.html). Top-level code
// here only declares functions/state; calls into other scripts happen at runtime, after every script has loaded.

let awardDetailStore = []; // every award card on the site: { emoji, title, blurb, entries, rule, about, link }
const AWARD_LIST_FIRST = 25; // how many the panel starts with

// One award: rankCard (ui.js) with the first three, or on a phone a short card with first place. Both open the full list.
// empty: what it says without a winner. For the panel: rule says how it's decided, about what it covers when its entries
// don't name a game or team, link (markup) where to read on.
function awardCard(emoji, title, blurb, entries, { empty, rule = '', about = '', link = '' } = {}) {
    const idx = awardDetailStore.push({ emoji, title, blurb, entries, rule, about, link }) - 1, [top] = entries;
    if (!top || window.innerWidth >= 768) return rankCard({ emoji, title, blurb, entries: entries.slice(0, AWARD_LIST_FIRST), kind: 'award', idx, empty });
    return `
        <article class="card card-link relative flex items-start gap-3 p-4">
            <span class="text-2xl leading-none" aria-hidden="true">${emoji}</span>
            <div class="min-w-0 flex-1">
                <div class="flex items-baseline justify-between gap-3">
                    <h3 class="card-title"><button type="button" data-open="award" data-idx="${idx}" class="stretch text-left">${escHtml(title)}</button></h3>
                    <p class="whitespace-nowrap font-display text-xl font-bold leading-tight text-white">${entryValue(top)}</p>
                </div>
                <p class="note">${escHtml(blurb)}</p>
                <div class="mt-1.5 flex items-end justify-between gap-3">
                    <div class="min-w-0">
                        <p class="break-words"><span class="relative z-10">${top.player ? playerLink(top.name) : nameHtml(top.name)}</span></p>
                        <p class="note text-pretty">${awardDetailHtml(top.detail)}</p>
                    </div>
                    ${icon('right', 'text-accent')}
                </div>
            </div>
        </article>`;
}

// A detail as markup, with no line break inside a record like 40-16
const awardDetailHtml = text => escHtml(text).replace(/\d+-\d+(-\d+)?/g, '<span class="whitespace-nowrap">$&</span>');

function openAwardModal(idx) {
    const d = awardDetailStore[idx];
    if (!d) return;
    const top = d.entries[0], url = top && AWARD_CARD_ENDPOINT && awardShareUrl(d.emoji, d.title, { ...top, detail: awardShareDetail(top, d.about) });
    openPanel({
        title: `${d.emoji} ${d.title}`, sub: escHtml([d.blurb, d.rule].filter(Boolean).join(' ')),
        body: `
            <div>
                ${url ? `<div class="hide-on-broadcast mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
                    <button type="button" onclick="copyText(this, this.dataset.url, 'Link copied')" data-url="${escHtml(url)}" class="btn btn-sm">${icon('share')}<span>Share this award</span></button>
                    <p class="note">Copies a link that shows first place as a picture in a chat.</p>
                </div>` : ''}
                <div>${awardListHtml(idx)}</div>
            </div>
            ${d.link}`
    });
}

// full: a longer detail than fits on the card
function awardListHtml(idx, all = false) {
    const entries = awardDetailStore[idx].entries.map(e => ({ ...e, detail: e.full || e.detail }));
    if (all || entries.length <= AWARD_LIST_FIRST + 1) return rankedList(entries);
    return `${rankedList(entries.slice(0, AWARD_LIST_FIRST))}
        <button type="button" onclick="this.parentElement.innerHTML = awardListHtml(${idx}, true)" class="btn btn-sm mt-3">Show all ${entries.length}</button>`;
}

// awards: [{ emoji, title, blurb, rule, entries, why, about, link }]. A card for each one somebody has won or leads
const awardCards = awards => awards.filter(a => a.entries.length).map(a => awardCard(a.emoji, a.title, a.blurb, a.entries, a));

// Without the ones a league can't have. needs 'rosters': RSO leagues have no lineups, waivers or trades. needs 'bench': in a
// league where everyone starts, every lineup is perfect
const awardsIn = (league, awards) => awards.filter(a => !a.needs || (!isHistoryOnly(league) && (a.needs !== 'bench' || !hasNoBench(league))));

// The others in one list, with the reason nobody has them
function unwonAwardsHtml(title, awards) {
    const list = awards.filter(a => !a.entries.length);
    return list.length ? `
        <section class="card card-pad col-span-full">
            <h3 class="card-title">${title}</h3>
            <ul class="divided mt-1">${list.map(a => `
                <li class="flex items-start gap-3 py-2.5 last:pb-0">
                    <span class="text-xl leading-none" aria-hidden="true">${a.emoji}</span>
                    <div class="min-w-0 sm:flex sm:gap-4">
                        <p class="text-sm font-semibold text-slate-200 sm:w-44 sm:shrink-0">${escHtml(a.title)}</p>
                        <p class="note">${escHtml(a.why)}</p>
                    </div>
                </li>`).join('')}</ul>
        </section>` : '';
}

// --- SHAREABLE AWARD CARDS ---
// AWARD_CARD_ENDPOINT: moved to config.js
// Pasted into a group chat, the link shows the award as a picture
function awardShareUrl(icon, title, entry) {
    const qs = new URLSearchParams({ icon, title, name: entry.name, value: entry.value, detail: entry.detail || '' });
    return `${AWARD_CARD_ENDPOINT}/share?${qs}`;
}

// A picture has no page around it, so it also says which league, week and season it is about
function awardShareDetail(e, about) {
    const at = e.game || e.team;
    const where = at ? [e.detail.includes(`in ${at.league}`) ? '' : at.league, at.week ? `Week ${at.week}` : '', at.season].filter(Boolean).join(', ') : about;
    return where ? `${e.detail}. ${where}` : e.detail;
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
    const rows = WEEKLY_AWARDS.filter(a => a.key !== 'perfect' && A[a.key][0]).map(a => {
        const [e] = A[a.key];
        return `${a.emoji} ${a.title}: ${e.name}, ${e.value}. ${e.detail}.`;
    });
    return rows.length ? `🏆 ${league}, Week ${week} awards\n\n${rows.join('\n')}\n\nAll awards: ${siteLink('weeklyawards', league, season, week)}` : '';
}

// gazettePlainText: moved to utils.js

function sleeperGazetteText(league, season, article) {
    return `📰 The Dynasty Gazette: ${league}, Week ${article.week}\n\n${gazettePlainText(article.text)}\n\nEvery issue: ${siteLink('review', league, season)}`;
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
    return `<button type="button" onclick="copyText(this, sleeperPostStore[${idx}])" class="btn btn-sm">${icon('copy')}<span>${label}</span></button>`;
}

function renderSleeperPosts(league, season, week) {
    const box = document.getElementById('sleeper-posts');
    if (!box) return;
    const token = ++sleeperPostsToken;
    sleeperPostStore = [];
    const names = week ? [...new Set(buildHubData().games
        .filter(g => g.season === season && g.weekNum === week && (league === 'ALL' || g.league === league))
        .map(g => g.league))].filter(l => leagueRules(l).platform === 'sleeper').sort() : [];
    box.classList.toggle('hidden', !names.length);
    box.innerHTML = names.length ? expander('Post the awards to Sleeper', `
        <p>Copy a message, open the league in Sleeper and paste it into the league chat.</p>
        <div class="divided">${names.map((lg, i) => sleeperPostHtml(lg, season, week, i)).join('')}</div>`, { open: names.length === 1 }) : '';
    names.forEach((lg, i) => {
        fetchGazette(lg, season).then(list => {
            if (token !== sleeperPostsToken) return;
            const article = list.find(a => Number(a.week) === week);
            const slot = document.getElementById(`sleeper-gazette-${i}`);
            if (article && slot) slot.innerHTML = sleeperCopyButton(sleeperGazetteText(lg, season, article), 'Copy Gazette');
        });
    });
}

function sleeperPostHtml(league, season, week, i) {
    const id = leagueRules(league).id, message = sleeperAwardsText(league, season, week);
    return `
        <div class="space-y-2 py-4 first:pt-1">
            <p>${leagueLink(league)}</p>
            <div class="flex flex-wrap items-center gap-2">
                ${message ? sleeperCopyButton(message, 'Copy awards') : '<span class="note">No awards this week.</span>'}
                <span id="sleeper-gazette-${i}" class="empty:hidden"></span>
                ${id ? `<a href="https://sleeper.com/leagues/${encodeURIComponent(id)}" target="_blank" rel="noopener" class="btn btn-quiet btn-sm">Open in Sleeper${icon('external')}</a>` : ''}
            </div>
            ${message ? `<details class="fold"><summary>See the message</summary><p class="well mt-1 whitespace-pre-line break-words p-3 text-[0.8125rem] text-slate-300">${escHtml(message)}</p></details>` : ''}
        </div>`;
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

const awardMargin = (a, b) => { const d = Math.abs(a - b); return `by ${d.toFixed(d < 1 ? 2 : 1)}`; }; // "by 12.4", "by 0.15"
const awardResult = x => x.score === x.oppScore ? `Tied ${x.opp}` : `${x.score > x.oppScore ? 'Beat' : 'Lost to'} ${x.opp} ${awardMargin(x.score, x.oppScore)}`;
const awardPoints = n => Math.round(n).toLocaleString();

// rule: how it's decided, for its panel. why: what the page says when nobody won it. needs: see awardsIn
const WEEKLY_AWARDS = [
    { key: 'belt', emoji: '🥊', title: 'High Score Belt', blurb: 'The highest score of the week.' },
    { key: 'toilet', emoji: '🚽', title: 'Toilet Bowl', blurb: 'The lowest score of the week. Flush twice.', rule: 'Teams without a point all season don\'t count.' },
    { key: 'robbed', emoji: '🥷', title: 'Robbed', blurb: 'Second-highest score, and still lost.', rule: 'Second-highest in their own league.', why: 'The second-highest score was enough to win this time.' },
    { key: 'lucky', emoji: '🍀', title: 'Lucky Win', blurb: 'Won with a bottom-three score.', rule: 'One of the three lowest in their own league.', why: 'None of the three lowest scores won.' },
    { key: 'upset', emoji: '😱', title: 'Upset of the Week', blurb: 'Beat a team with a better average.', rule: 'Ranked by the gap between the two teams\' average scores before the game.', why: 'The team with the better average won every game.' },
    { key: 'army', emoji: '💪', title: 'One-Man Army', blurb: 'One player carried the team.', rule: 'Ranked by that player\'s share of the team\'s points.', why: 'No lineups were saved for this week.', needs: 'rosters' },
    { key: 'perfect', emoji: '🧠', title: 'Perfect Lineup', blurb: 'Started the best possible lineup.', why: 'Nobody started their best possible lineup.', needs: 'bench' },
    { key: 'blunder', emoji: '🤡', title: 'Lineup Blunder', blurb: 'Lost with the win on the bench.', rule: 'The best lineup on the roster would have won. Ranked by the points left on the bench.', why: 'No better lineup would have turned a loss into a win.', needs: 'rosters' },
    { key: 'hero', emoji: '🎣', title: 'Waiver Hero', blurb: 'The best game by a waiver pickup.', rule: 'Players picked up this season, in the games they were started in.', why: 'Nobody started a player they picked up this season.', needs: 'rosters' }
];

// Every list covers one league, or all of them ('ALL'): then the details end with the league
function weeklyAwards(league, season, week) {
    const hub = buildHubData();
    const leagues = [...new Set(hub.games.filter(g => g.season === season && g.weekNum === week && (league === 'ALL' || g.league === league)).map(g => g.league))];
    const A = { belt: [], toilet: [], robbed: [], lucky: [], upset: [], army: [], perfect: [], blunder: [], hero: [] };
    leagues.forEach(lg => {
        const at = league === 'ALL' ? ` in ${lg}` : '';
        const games = hub.games.filter(g => g.league === lg && g.season === season && g.weekNum === week);
        const sides = games.flatMap(g => [
            { owner: g.t1, score: g.s1, opp: g.t2, oppScore: g.s2, g },
            { owner: g.t2, score: g.s2, opp: g.t1, oppScore: g.s1, g }]);
        if (sides.length < 4) return;
        const byScore = [...sides].sort((a, b) => b.score - a.score);
        const scoreOf = Object.fromEntries(sides.map(x => [x.owner, x]));
        // Its value opens the game, or the team's season for one that had no opponent (a playoff bye)
        const entry = (owner, value, detail, sort) => ({ name: owner, value, detail, sort, ...(scoreOf[owner] ? { game: { league: lg, season, week, owner } } : { team: { league: lg, season, owner } }) });
        const result = x => `${awardResult(x)}${at}`, points = x => `${x.score.toFixed(2)} pts`;
        A.belt.push(entry(byScore[0].owner, points(byScore[0]), result(byScore[0]), byScore[0].score));
        const low = byScore.filter(x => x.score > 0 || !neverScored(lg, season, x.owner)).pop();
        A.toilet.push(entry(low.owner, points(low), result(low), -low.score));
        if (byScore[1].score < byScore[1].oppScore) A.robbed.push(entry(byScore[1].owner, points(byScore[1]), result(byScore[1]), byScore[1].score));
        byScore.slice(-3).filter(x => x.score > x.oppScore).forEach(x => A.lucky.push(entry(x.owner, points(x), result(x), -x.score)));
        const avg = averagesBefore(lg, season, week);
        sides.filter(x => x.score > x.oppScore && avg[x.owner] !== undefined && avg[x.opp] !== undefined && avg[x.opp] > avg[x.owner]).forEach(x => {
            const gap = avg[x.opp] - avg[x.owner];
            const detail = `Averaging ${avg[x.owner].toFixed(1)} to ${x.opp}${/s$/i.test(x.opp) ? '\'' : '\'s'} ${avg[x.opp].toFixed(1)}, and still won ${awardMargin(x.score, x.oppScore)}${at}`;
            A.upset.push({ ...entry(x.owner, `${gap.toFixed(1)}-pt gap`, detail, gap), name: `${x.owner} over ${x.opp}` });
        });
        const lineups = hub.lineups.filter(l => l.league === lg && l.season === season && l.weekNum === week);
        lineups.forEach(l => {
            const x = scoreOf[l.owner], top = [...l.starters].sort((a, b) => b.pts - a.pts)[0], left = l.optimal - l.score;
            if (top && l.score > 0) A.army.push(entry(l.owner, pct(top.pts / l.score), `${top.name} scored ${top.pts.toFixed(1)} of the team's ${l.score.toFixed(1)} points${at}`, top.pts / l.score));
            if (left < 0.01 && !hasNoBench(lg)) A.perfect.push(entry(l.owner, points(l), x ? result(x) : `No opponent this week${at}`, l.score));
            if (x && x.score < x.oppScore && l.optimal > x.oppScore) A.blunder.push(entry(l.owner, `${left.toFixed(1)} benched`, `${result(x)}. The best lineup would have won ${awardMargin(l.optimal, x.oppScore)}`, left));
        });
        const pickups = new Map(); // a player picked up twice counts from the last time
        hub.pickups.filter(p => p.league === lg && p.season === season && p.weekNum <= week).forEach(p => {
            const key = `${p.owner}|${normalizePlayerName(p.player.name)}`;
            if (!pickups.has(key) || p.weekNum > pickups.get(key).weekNum) pickups.set(key, p);
        });
        pickups.forEach(p => {
            const l = lineups.find(x => x.owner === p.owner);
            const st = l && l.starters.find(s => normalizePlayerName(s.name) === normalizePlayerName(p.player.name));
            if (st) A.hero.push(entry(p.owner, `${st.pts.toFixed(2)} pts`, `${st.name}, picked up ${p.weekNum === week ? 'this week' : `in Week ${p.weekNum}`}${p.bid ? ` for $${Math.round(p.bid)}` : ''}${at}`, st.pts));
        });
    });
    Object.keys(A).forEach(k => A[k].sort((a, b) => b.sort - a.sort));
    return A;
}

function weeklyAwardCards(league, season, week) {
    const A = weeklyAwards(league, season, week);
    if (!A.belt.length) return [`<div class="col-span-full">${emptyNote('Awards need at least two finished games in the week.')}</div>`];
    const awards = awardsIn(league, WEEKLY_AWARDS).map(a => ({
        ...a, entries: A[a.key], why: a.key === 'upset' && week === 1 ? 'Starts in Week 2, once every team has an average.' : a.why
    }));
    return [...awardCards(awards), unwonAwardsHtml('Not won this week', awards)];
}

function annualAwards(league, season) {
    const hub = buildHubData();
    const sts = Object.values(hub.seasons).filter(s => s.season === season && (league === 'ALL' || s.league === league));
    const A = { sacko: [], fraud: [], cinderella: [], cursed: [], improved: [], average: [], baron: [], coach: [], mvp: [], wizard: [], spender: [] };
    sts.forEach(st => {
        const lg = st.league, at = league === 'ALL' ? ` in ${lg}` : '';
        const teams = st.ranked.filter(t => t.w + t.l + t.t > 0);
        if (!teams.length) return;
        const entry = (owner, value, detail, sort) => ({ name: owner, value, detail: `${detail}${at}`, sort, team: { league: lg, season, owner } });
        if (st.sacko) {
            const t = st.teams[st.sacko];
            A.sacko.push(entry(st.sacko, fmtRecord(t), `Last of ${st.ranked.length} with ${awardPoints(t.pf)} points`, -t.w - t.pf / 10000));
        }
        const top = teams[0];
        const firstPlayoff = st.playoffGames.find(g => g.t1 === top.owner || g.t2 === top.owner);
        if (firstPlayoff) {
            const { t1, s1, t2, s2, weekNum } = firstPlayoff, [mine, theirs, opp] = t1 === top.owner ? [s1, s2, t2] : [s2, s1, t1];
            if (mine < theirs) A.fraud.push({ ...entry(top.owner, `${fmtRecord(top)}, then out`, `Lost to ${opp} ${awardMargin(mine, theirs)}`, top.w), game: { league: lg, season, week: weekNum, owner: top.owner } });
        }
        if (st.champ && st.teams[st.champ]) {
            const t = st.teams[st.champ];
            A.cinderella.push(entry(st.champ, cinderellaSeed({ seed: t.seed, place: isHistoryOnly(lg) }), `Went ${fmtRecord(t)} and won the title`, t.seed));
        }
        const cursed = [...teams].sort((a, b) => b.pa - a.pa)[0], perWeek = cursed.pa / Math.max(1, cursed.scores.length);
        if (cursed.pa) A.cursed.push(entry(cursed.owner, `${perWeek.toFixed(1)} a week`, `Went ${fmtRecord(cursed)} with ${awardPoints(cursed.pa)} points against`, perWeek));
        const prev = seasonOf(lg, season - 1);
        teams.forEach(t => {
            const p = prev && prev.teams[t.owner];
            const gp = x => x.w + x.l + x.t;
            if (p && gp(p) >= 8 && gp(t) >= 8) {
                const d = winShare(t) - winShare(p);
                if (d > 0) A.improved.push(entry(t.owner, `${fmtRecord(p)} to ${fmtRecord(t)}`, `From ${pct(winShare(p))} to ${pct(winShare(t))} of games won`, d));
            }
        });
        const pfs = teams.map(t => t.pf).sort((a, b) => a - b);
        const medPf = pfs[Math.floor(pfs.length / 2)] || 1;
        teams.forEach(t => {
            const g = t.w + t.l + t.t;
            if (g < 6) return;
            const d = Math.abs((t.w + t.t / 2) / g - 0.5) + Math.abs(t.pf / medPf - 1);
            const off = Math.round(t.pf - medPf);
            A.average.push(entry(t.owner, fmtRecord(t), `${awardPoints(t.pf)} points, ${off ? `${Math.abs(off).toLocaleString()} ${off > 0 ? 'above' : 'below'}` : 'right on'} the league median`, -d));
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
        Object.entries(tc).forEach(([o, x]) => A.baron.push(entry(o, plural(x.n, 'trade'), awardTradeTotal(x), x.n + x.net / 1e6)));
        lineupIqRows(lg, season).filter(r => r.weeks >= 6).forEach(r => {
            if (!hasNoBench(lg)) A.coach.push(entry(r.owner, pct1(r.iq), `Left ${awardPoints(r.left)} points on the bench${r.perfect ? ` and had ${plural(r.perfect, 'perfect week')}` : ''}`, r.iq));
            if (r.mvpName) A.mvp.push({ ...entry(r.owner, `${r.mvpPts.toFixed(1)} pts`, `Scored ${pct(r.mvpPts / (r.score || 1))} of the points for ${r.owner}`, r.mvpPts), name: r.mvpName, player: true });
        });
        const pk = {};
        hub.pickups.filter(p => p.league === lg && p.season === season).forEach(p => {
            const x = pk[p.owner] = pk[p.owner] || { pts: 0, spent: 0, adds: 0, best: null };
            x.pts += p.pts; x.spent += p.bid; x.adds++;
            if (!x.best || p.pts > x.best.pts) x.best = p;
        });
        Object.entries(pk).forEach(([o, x]) => {
            const { player, pts } = x.best;
            if (x.pts > 0) A.wizard.push(entry(o, `${awardPoints(x.pts)} pts`, x.adds === 1 ? `All from ${player.name}` : `${plural(x.adds, 'pickup')}, led by ${player.name} with ${awardPoints(pts)} points`, x.pts));
            if (x.spent > 0) A.spender.push(entry(o, `$${Math.round(x.spent)}`, x.pts > 0 ? `Got ${(x.pts / x.spent).toFixed(1)} points for every dollar` : 'Got no points for it', x.spent));
        });
    });
    Object.keys(A).forEach(k => A[k].sort((a, b) => b.sort - a.sort));
    return A;
}

// How someone's trades turned out, their margins added up: "Up 181% across all of them"
function awardTradeTotal({ n, net, graded }) {
    const p = Math.round(net * 100), sum = p ? `${p > 0 ? 'Up' : 'Down'} ${Math.abs(p)}%` : 'Even';
    return !graded ? 'Not graded yet' : n === 1 ? `${sum} on that deal` : `${sum} across ${graded === n ? 'all of them' : `the ${graded} graded so far`}`;
}

// Every award of a season in groups, and the ones without a winner in one list at the end
function annualAwardCards(league, season) {
    const A = annualAwards(league, season);
    const over = Object.values(buildHubData().seasons).every(st => st.season !== season || (league !== 'ALL' && st.league !== league) || st.complete);
    const across = { title: 'Across all leagues', note: 'One winner a season, whatever league is picked above.', awards: [overallCoachAward(season, 'overall'), overallCoachAward(season, 'regular'), cinderellaAward(season)] };
    const groups = [{
        title: 'Standings and playoffs', awards: [
            { emoji: '💩', title: 'The Sacko', blurb: 'Last place in the regular season.', entries: A.sacko, why: 'Goes to last place once the season is over.' },
            { emoji: '🎭', title: 'The Fraud', blurb: 'First place, gone after one playoff game.', entries: A.fraud, why: over ? 'Nobody in first place lost their first playoff game.' : 'Goes to a first-place team that loses its first playoff game.' },
            { emoji: '🎯', title: 'Most Cursed', blurb: 'The most points scored against them.', rule: 'Ranked by points against per week.', entries: A.cursed, why: 'Starts with the first games.' },
            { emoji: '📈', title: 'Most Improved', blurb: 'The biggest jump from the season before.', rule: 'Ranked by winning percentage, for teams with at least 8 games in both seasons.', entries: A.improved, why: 'Needs at least 8 games in this season and in the one before.' },
            { emoji: '😐', title: 'Mr. Average', blurb: 'Closest to .500 and to median points.', rule: 'Measured against the median team of their own league.', entries: A.average, why: 'Needs at least 6 games.' }
        ]
    }, {
        title: 'Lineups, waivers and trades', awards: awardsIn(league, [
            { emoji: '🧠', title: 'Coach of the Year', blurb: 'Lineup IQ: points out of the most possible.', rule: 'The most possible is what the best lineup on the roster would have scored each week.', entries: A.coach, why: 'Needs at least 6 weeks of lineups.', needs: 'bench' },
            { emoji: '🌟', title: 'Season MVP', blurb: 'The most points by one player for one team.', rule: 'Only the games they were started in count.', entries: A.mvp, why: 'Needs at least 6 weeks of lineups.', needs: 'rosters' },
            { emoji: '🎣', title: 'Waiver Wizard', blurb: 'The most points from waiver pickups.', rule: 'Everything their pickups scored for them after joining the team.', entries: A.wizard, why: 'No waiver pickup scored in a lineup.', needs: 'rosters' },
            { emoji: '💸', title: 'Big Spender', blurb: 'The most waiver budget spent.', entries: A.spender, why: 'No waiver budget was spent.', needs: 'rosters' },
            { emoji: '🤝', title: 'Trade Baron', blurb: 'The most trades of the season.', rule: 'The percentage adds up how far they won or lost each trade by.', entries: A.baron, why: 'No trades were made.', needs: 'rosters' }
        ])
    }];
    if (league === 'ALL') groups.unshift(across); else groups.push(across); // a picked league comes first
    return [
        ...groups.flatMap(({ title, note, awards }) => {
            const cards = awardCards(awards);
            return cards.length ? [`<div class="col-span-full mt-2 first:mt-0"><h3 class="card-title">${title}</h3>${note ? `<p class="note">${note}</p>` : ''}</div>`, ...cards] : [];
        }),
        unwonAwardsHtml(over ? 'Not awarded' : 'Not decided yet', groups.flatMap(g => g.awards))
    ];
}

// Always across every league (it ignores the league filter), since it needs coaches in 3+ leagues
function overallCoachAward(season, mode) {
    const S = overallCoachStandings(season, mode), M = OVERALL_COACH_MODES[mode];
    return {
        emoji: M.icon, title: M.title, blurb: S.complete ? M.blurb : `The race so far. ${M.when}.`, rule: `For managers in ${leagueWord(S.minLeagues)}, ${M.rule}.`, about: `All leagues, ${season}`,
        entries: S.rows.map(r => ({ name: r.owner, value: r.score.toFixed(1), detail: overallCoachDetail(r, mode), sort: r.score })),
        why: `Nobody played in ${leagueWord(S.minLeagues)} this season.`, link: pageLink('awardcenter', 'How each score adds up', { to: `${mode}-coach` })
    };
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

// RSO saves its last playoff spots for the most points, so there a team's place isn't its playoff seed
const cinderellaSeed = r => r.place ? `${ordinalSuffix(r.seed)} place` : `#${r.seed} seed`;

// Always across every league (it ignores the league filter), so there is one Cinderella a season
function cinderellaAward(season) {
    const S = seasonCinderella(season);
    return {
        emoji: '👠', title: 'Cinderella',
        blurb: `The champion from the lowest seed${S.complete || !S.rows.length ? '' : ' so far'}.`,
        rule: `One a season across all leagues. A tie goes to the worse record, then to fewer points.${S.complete ? '' : ` ${plural(S.waiting.length, 'title')} still to be won.`}`,
        entries: S.rows.map(r => ({ name: r.owner, value: cinderellaSeed(r), sort: r.seed, detail: `Went ${fmtRecord(r)} and won the title in ${r.league}`, team: { league: r.league, season, owner: r.owner } })),
        why: 'Goes to the champion from the lowest seed, once there are champions.'
    };
}

function cinderellaCard(season) {
    const a = cinderellaAward(season);
    return awardCard(a.emoji, a.title, a.blurb, a.entries, { ...a, empty: a.why });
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
const leagueWord = n => n > 1 ? `${n} or more leagues` : 'at least one league';
const OVERALL_COACH_WEIGHTS = { record: 30, points: 20, playoffs: 25, title: 15 };
const OVERALL_COACH_MODES = {
    overall: {
        icon: '👑', title: 'Overall Best Coach', weights: OVERALL_COACH_WEIGHTS, when: 'Decided after Week 17',
        blurb: 'The best season across all leagues.', rule: 'from standings, points, playoffs and titles'
    },
    regular: {
        icon: '📋', title: 'Regular Season Coach', weights: { record: 60, points: 40, playoffs: 0, title: 0 }, when: 'Decided when the regular season ends',
        blurb: 'The best regular season across all leagues.', rule: 'from standings and points alone'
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

// "1 title, made 3 of 3 playoffs, 40-16", or for the regular season "76-36 in 7 leagues, first place in 2"
function overallCoachDetail(r, mode = 'overall') {
    const n = r.leagues.length;
    if (mode === 'regular') return n === 1 ? `${fmtRecord(r)}${r.firstSeeds ? ' and first place' : ''} in 1 league` : `${fmtRecord(r)} in ${n} leagues${r.firstSeeds ? `, first place in ${r.firstSeeds}` : ''}`;
    const playoffs = n === 1 ? `${r.playoffCount ? 'made' : 'missed'} the playoffs` : `made ${r.playoffCount || 'none'} of ${n} playoffs`;
    return `${r.titles ? `${plural(r.titles, 'title')}, ${playoffs}` : playoffs.replace(/^./, c => c.toUpperCase())}, ${fmtRecord(r)}`;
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
    elo.table.filter(r => r.games >= 20).forEach(r => A.elo.push({ name: r.owner, value: `${Math.round(r.rating)}`, detail: `${plural(r.games, 'game')}, with a peak of ${Math.round(r.peak.rating)} in ${r.peak.season}`, sort: r.rating }));

    const per = {};
    const P = o => per[o] = per[o] || { seasons: 0, titles: 0, sackos: [], regW: 0, regG: 0, poW: 0, poG: 0, pa: 0, games: 0, apW: 0, apG: 0, leagues: new Set() };
    Object.values(hub.seasons).filter(inLeague).forEach(st => {
        Object.values(st.teams).forEach(t => {
            const p = P(t.owner);
            p.seasons += st.complete ? 1 : 0;
            p.leagues.add(st.league);
            if (st.champ === t.owner) p.titles++;
            if (st.sacko === t.owner) p.sackos.push(st);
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
        if (p.seasons >= 3) A.rings.push({ name: o, value: pct(p.titles / p.seasons), detail: `${p.titles ? plural(p.titles, 'title') : 'No titles'} in ${p.seasons} finished seasons`, sort: p.titles / p.seasons + p.titles / 1000 });
        if (p.poG >= 4 && p.regG >= 20) {
            const d = p.poW / p.poG - p.regW / p.regG;
            A.ice.push({ name: o, value: `${d >= 0 ? '+' : ''}${(d * 100).toFixed(0)}`, detail: `Wins ${pct(p.poW / p.poG)} in the playoffs (${p.poW}-${p.poG - p.poW}) and ${pct(p.regW / p.regG)} in the regular season`, sort: d });
        }
        if (p.apG >= 300) A.allplay.push({ name: o, value: pct1(p.apW / p.apG), detail: `${awardPoints(p.apW)} wins and ${awardPoints(p.apG - p.apW)} losses${p.leagues.size > 1 ? ` in ${p.leagues.size} leagues` : ''}`, sort: p.apW / p.apG });
        const n = p.sackos.length, [last] = p.sackos.sort((a, b) => b.season - a.season);
        if (n) A.sackos.push({
            name: o, value: plural(n, 'Sacko'), sort: n,
            ...(league === 'ALL' ? { detail: `${n > 1 ? 'Most recently ' : ''}${last.league}, ${last.season}`, full: p.sackos.map(st => `${st.league} ${st.season}`).join(', ') }
                : { detail: p.sackos.map(st => st.season).join(', ') })
        });
        if (p.games >= 20) A.cursed.push({ name: o, value: `${awardPoints(p.pa)} pts`, detail: `${(p.pa / p.games).toFixed(1)} a game over ${p.games.toLocaleString()} games`, sort: p.pa });
        const years = Object.values(hub.seasons).filter(s => inLeague(s) && s.teams[o]).map(s => s.season), span = [...new Set([Math.min(...years), Math.max(...years)])].join(' to ');
        A.iron.push({ name: o, value: plural(years.length, 'season'), detail: league === 'ALL' ? `${plural(p.leagues.size, 'league')}, ${span}` : span, sort: years.length });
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
    const looked = m => m ? `${Math.abs(m)}% ${m > 0 ? 'in their favor' : 'against them'}` : 'even';
    Object.entries(tc).filter(([, x]) => x.n >= 3).forEach(([o, x]) => {
        const avg = x.margin / x.n, deal = x.dealN ? x.deal / x.dealN : 0;
        A.shark.push({ name: o, value: `${avg >= 0 ? '+' : ''}${Math.round(avg * 100)}%`, detail: `Won ${x.won} of ${x.n} finished trades${x.dealN ? `, which looked ${looked(Math.round(deal * 100))} on trade day` : ''}`, sort: avg + deal / 1000 });
    });
    lineupIqRows(league, 'ALL', true).filter(r => r.weeks >= 20).forEach(r => A.hof.push({ name: r.owner, value: pct1(r.iq), detail: `${r.perfect ? plural(r.perfect, 'perfect lineup') : 'No perfect lineups'} in ${r.weeks} weeks, ${awardPoints(r.left)} points left on the bench`, sort: r.iq }));
    Object.keys(A).forEach(k => A[k].sort((a, b) => b.sort - a.sort));
    Object.keys(A).forEach(k => { A[k] = A[k].slice(0, 15); });
    return A;
}

function careerAwardCards(league) {
    const A = careerAwards(league), about = `Career, ${league === 'ALL' ? 'all leagues' : league}`;
    const awards = awardsIn(league, [
        { emoji: '📊', title: 'Elo King', blurb: 'The highest Elo rating today.', rule: 'Every win raises it, most of all against a strong team, and every loss lowers it. 1500 is average. Takes at least 20 games.', entries: A.elo, why: 'Needs at least 20 games.' },
        { emoji: '💍', title: 'Ring Rate', blurb: 'Titles per finished season.', rule: 'Takes at least 3 of them.', entries: A.rings, why: 'Needs at least 3 finished seasons.' },
        { emoji: '❄️', title: 'Ice in the Veins', blurb: 'Wins more once the playoffs start.', rule: 'Winning percentage in the playoffs minus the one in the regular season, after at least 4 playoff games.', entries: A.ice, why: 'Needs at least 4 playoff games.' },
        { emoji: '🐐', title: 'Lifetime All-Play', blurb: 'If everyone had played everyone, every week.', rule: 'Winning percentage against all other teams in the league, every week of the regular season.', entries: A.allplay, why: 'Needs about two seasons of games.' },
        { emoji: '💩', title: 'Sacko Collector', blurb: 'The most last-place finishes.', entries: A.sackos, why: 'Nobody has finished last yet.' },
        { emoji: '🪦', title: 'Most Cursed Career', blurb: 'The most points scored against them, ever.', entries: A.cursed, why: 'Needs at least 20 games.' },
        { emoji: '🏟️', title: 'Iron Man', blurb: 'The most seasons played.', rule: 'Every league counts: two leagues in one year make two seasons.', entries: A.iron, why: 'Starts with the first season.' },
        { emoji: '🦈', title: 'Trade Shark', blurb: 'The best results in finished trades.', rule: 'How far they won their trades by on average, going by what the players did afterward. Takes at least 3 finished trades; a tie goes to the better deals on trade day.', entries: A.shark, why: 'Needs at least 3 finished trades.', needs: 'rosters' },
        { emoji: '🧠', title: 'Hall of Fame Coach', blurb: 'The best Lineup IQ over a whole career.', rule: 'Points scored out of what the best lineup on the roster would have scored each week, over at least 20 weeks.', entries: A.hof, why: 'Needs at least 20 weeks of lineups.', needs: 'bench' }
    ]).map(a => ({ ...a, about }));
    return [...awardCards(awards), unwonAwardsHtml('Not decided yet', awards)].filter(Boolean);
}
