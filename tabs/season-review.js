// tabs/season-review.js: Season Review: one league's season from the champion (or who can still win it) to the playoffs, the
// standings, the awards, every week, the trades and the weekly Gazette.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

const REVIEW_PARTS = [['playoffs', 'Playoffs'], ['standings', 'Standings'], ['awards', 'Awards'], ['weeks', 'Weeks'], ['trades', 'Trades'], ['gazette', 'Gazette']];
const REVIEW_TABLE = 'card overflow-hidden max-[389px]:[&_:is(td,th):not(:first-child,:last-child)]:px-1 stacked:max-md:[&_:is(td,th):not(:first-child,:last-child)]:px-1'; // long names fit a 360px phone
const REVIEW_ROUNDS = { Championship: 'Final', Semifinal: 'Semifinals', Quarterfinal: 'Quarterfinals' };

function onReviewLeagueChange() {
    populateSeasonSelect('review-season', 'review-league', false);
    renderSeasonReview();
}

// Opens the page on one league, on its newest season unless one is given
function openSeasonReview(league, season = '') {
    ensureAnalyticsTab(); // fills the two lists
    pickOption('review-league', league);
    document.getElementById('review-season').value = ''; // not the year someone looked at before
    populateSeasonSelect('review-season', 'review-league', false);
    pickOption('review-season', String(season));
    switchTab('review');
    window.scrollTo(0, 0);
}

// The arrows next to the season. The list starts with the newest one, so a step down the list is a year back
function stepReviewSeason(step) {
    document.getElementById('review-season').selectedIndex += step;
    renderSeasonReview();
}

function renderSeasonReview() {
    const league = document.getElementById('review-league').value, sel = document.getElementById('review-season');
    const st = seasonOf(league, parseInt(sel.value, 10)), box = document.getElementById('review-content');
    document.getElementById('review-older').disabled = sel.selectedIndex >= sel.options.length - 1;
    document.getElementById('review-newer').disabled = sel.selectedIndex <= 0;
    if (currentActiveTab === 'review') updateUrlParams();
    if (!st) { box.innerHTML = emptyNote('No games yet.'); return; }
    const played = reviewLastWeek(st) > 0, trades = reviewTradesHtml(st);
    box.innerHTML = `
        <div class="space-y-4">${reviewStoryHtml(st)}<nav id="review-parts" aria-label="On this page" class="pill-row hide-on-broadcast"></nav></div>
        ${played ? `
        ${reviewPlayoffsHtml(st)}
        <div class="grid grid-cols-1 gap-x-6 gap-y-10 xl:grid-cols-5 stacked:grid-cols-1">${reviewStandingsHtml(st)}${reviewAwardsHtml(st)}</div>` : ''}
        <div class="grid grid-cols-1 gap-x-6 gap-y-10 ${played && trades ? 'lg:grid-cols-2' : ''}">${played ? reviewWeeksHtml(st) : ''}${trades}</div>
        <section id="review-gazette" class="scroll-mt-4 space-y-4" hidden></section>`;
    renderReviewParts();
    loadGazette(league, st.season);
}

// Buttons that jump to the sections this season has
function renderReviewParts() {
    const parts = REVIEW_PARTS.filter(([id]) => document.querySelector(`#review-${id}:not([hidden])`)), box = document.getElementById('review-parts');
    box.hidden = parts.length < 3;
    box.innerHTML = parts.map(([id, label]) => `<button type="button" onclick="spotlight(document.getElementById('review-${id}'))" class="pill">${label}</button>`).join('');
}

const reviewRound = name => REVIEW_ROUNDS[name] || name;
// The playoff round to come, once its games are known
function reviewNextRound(st) {
    const games = inPlayoffs(st) ? homeGames(st) : [];
    return games.length ? { name: playoffRoundName(st.bracket.alive.length), week: games[0].week, games: games.map(g => ({ t1: g.o1, t2: g.o2 })), open: true } : null;
}

const reviewGames = st => buildHubData().games.filter(g => g.league === st.league && g.season === st.season);
const reviewLastWeek = st => Math.max(0, ...reviewGames(st).map(g => g.weekNum));

// --- The story: who won it, or who still can ---
function reviewStoryHtml(st) {
    const { league, season } = st, week = reviewLastWeek(st), alive = st.bracket.field.filter(o => st.bracket.alive.includes(o));
    // Right after the final, the standings don't name the champion yet
    if (st.champ || alive.length === 1) return reviewChampionHtml(st, st.champ || alive[0]);
    const next = reviewNextRound(st), round = next ? reviewRound(next.name).toLowerCase() : '';
    const start = playoffStartWeek(league, season), spots = playoffTeamCount(league, season);
    const kickoff = new Date(nflDate(season, 'kickoff').ts).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric' });
    const [title, text] = !week ? ['No games yet', `Week 1 starts ${kickoff}.`]
        : inPlayoffs(st) ? [`${plural(alive.length, 'team')} can still win it`, `${nameList(alive.map(o => teamLink(league, season, o)))} are still alive.${next ? ` The ${round} ${round.endsWith('s') ? 'are' : 'is'} in Week ${next.week}.` : ''}`]
            : [`${teamLink(league, season, st.ranked[0].owner, { cls: 'text-left hover:text-accent' })} leads the league`, `They are ${recordHtml(st.ranked[0])}. The playoffs start in Week ${start}, with ${spots} teams.`];
    return `
        <section class="card p-5 sm:p-6">
            <p class="text-sm font-semibold text-accent">${season} season${week ? `, after Week ${week}` : ''}</p>
            <h2 class="mt-1 font-display text-3xl font-bold leading-tight text-white [overflow-wrap:anywhere] sm:text-4xl">${title}</h2>
            <p class="mt-2 leading-relaxed text-slate-300">${text}</p>
            ${week && isHistoryOnly(league) ? '<p class="note mt-2">Results in this league are added by hand, so the newest week can be missing.</p>' : ''}
        </section>`;
}

function reviewChampionHtml(st, champ) {
    const { league, season } = st, last = st.bracket.rounds[st.bracket.rounds.length - 1];
    const final = last && last.name === 'Championship' ? last.games[0] : null, t = st.teams[champ];
    const titles = Object.values(buildHubData().seasons).filter(x => x.league === league && x.champ === champ && x.season < season).length + 1;
    const story = [
        final && `Beat ${escHtml(final.t1 === champ ? final.t2 : final.t1)} ${gameLink(league, season, final.weekNum, champ, reviewScore(final))} in the final.`,
        `Went ${recordHtml(t)} in the regular season, ${ordinalSuffix(t.seed)} of ${st.ranked.length}.`,
        `Their ${titles === 1 ? 'first' : ordinalSuffix(titles)} title in this league.`
    ].filter(Boolean).join(' ');
    const others = [['🥈', 'Runner-up', st.runner], ['🥉', '3rd place', st.third], ['💩', 'Sacko, last in the regular season', st.sacko]].filter(x => x[2]);
    return `
        <section class="card grid grid-cols-1 lg:grid-cols-2">
            <div class="p-5 sm:p-6">
                <p class="text-sm font-semibold text-amber-300">🏆 ${season} champion</p>
                <h2 class="mt-1 font-display text-4xl font-bold leading-tight text-white [overflow-wrap:anywhere] sm:text-5xl">${teamLink(league, season, champ, { cls: 'text-left hover:text-accent' })}</h2>
                <p class="mt-2 leading-relaxed text-slate-300">${story}</p>
            </div>
            <ul class="divided border-t border-line px-5 empty:hidden sm:px-6 lg:self-center lg:border-t-0">${others.map(([mark, label, o]) => `
                <li class="flex items-center gap-3 py-3">
                    <span class="text-2xl leading-none" aria-hidden="true">${mark}</span>
                    <div class="min-w-0 flex-1"><p class="break-words">${teamLink(league, season, o)}</p><p class="note">${label}</p></div>
                    <span class="shrink-0 text-sm tabular-nums text-slate-300">${teamRecord(st.teams[o])}</span>
                </li>`).join('')}</ul>
        </section>`;
}

// "142.40 – 122.00", the winner first
const reviewScore = g => `${Math.max(g.s1, g.s2).toFixed(2)} – ${Math.min(g.s1, g.s2).toFixed(2)}`;

// --- The playoffs, round by round ---
function reviewPlayoffsHtml(st) {
    const { league, season, bracket: b } = st, seed = o => b.field.indexOf(o) + 1;
    const rounds = [...b.rounds, reviewNextRound(st)].filter(Boolean);
    if (!rounds.length) return '';
    const byes = b.field.filter(o => !rounds[0].games.some(g => g.t1 === o || g.t2 === o)), history = isHistoryOnly(league);
    const team = (o, value, on) => `
        <span class="flex items-center gap-2 text-sm ${on ? 'font-semibold text-white' : 'text-slate-400'}">
            <span class="w-3 shrink-0 text-right font-normal tabular-nums text-slate-400">${seed(o)}</span>
            <span class="min-w-0 flex-1 truncate">${escHtml(o)}</span><span class="tabular-nums">${value}</span>
        </span>`;
    // The winner on top; a tie goes to the better seed. Not played yet: the better seed on top, with the odds
    const game = (g, open) => {
        const first = open || g.s1 === g.s2 ? seed(g.t1) < seed(g.t2) : g.s1 > g.s2, [x, y] = first ? [g.t1, g.t2] : [g.t2, g.t1];
        if (!open) return gameLink(league, season, g.weekNum, x, team(x, (first ? g.s1 : g.s2).toFixed(2), true) + team(y, (first ? g.s2 : g.s1).toFixed(2), false), { cls: 'well card-link block w-full space-y-1.5 p-3 text-left' });
        const p = winOdds(league, String(season), x, y).p;
        return `<div class="well space-y-1.5 p-3">${team(x, pct(p), p >= 0.5)}${team(y, pct(1 - p), p < 0.5)}</div>`;
    };
    return `
        <section id="review-playoffs" class="scroll-mt-4 space-y-4">
            <div>
                <h2 class="section-title">Playoffs</h2>
                <p class="section-sub">Every team with its seed. ${history ? 'Pick a game for more on it.' : 'Pick a game to see both lineups.'}</p>
            </div>
            <div class="card card-pad grid grid-cols-1 gap-x-4 gap-y-5 lg:gap-x-6 ${{ 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4' }[rounds.length] || ''}">${rounds.map((r, i) => `
                <div class="space-y-2">
                    <h3 class="flex items-baseline justify-between gap-3"><span class="card-title">${reviewRound(r.name)}</span> <span class="note">${r.open ? 'Win odds, ' : ''}Week ${r.week}</span></h3>
                    <div class="grid grid-cols-1 gap-2 ${rounds.length === 1 ? 'md:grid-cols-2' : ''}">${r.games.map(g => game(g, r.open)).join('')}</div>
                    ${!i && byes.length ? `<p class="note">${nameList(byes.map(escHtml))} had the first week off.</p>` : ''}
                    ${b.third && r.name === 'Championship' ? `<p class="note pt-1">3rd-place game</p>${game(b.third)}` : ''}
                </div>`).join('')}
            </div>
            ${history ? '' : `<p><button type="button" onclick="goToRace(this.dataset.league, ${season})" data-league="${escHtml(league)}" class="link-row">${st.complete ? 'How it was won, week by week' : 'Everyone\'s title odds, week by week'}${icon('arrow-right')}</button></p>`}
        </section>`;
}

// --- The standings ---
function reviewStandingsHtml(st) {
    const { league, season } = st, over = regularSeasonDone(st), points = v => Number(v.toFixed(1)).toLocaleString('en-US', { minimumFractionDigits: 1 });
    const notes = [
        hasMedianGame(league, season) && 'Records include a second result each week, against the league median.',
        isHistoryOnly(league) && 'In RSO leagues, the last playoff spot goes to the most points, not to the next-best record.'
    ].filter(Boolean);
    return `
        <section id="review-standings" class="scroll-mt-4 space-y-4 xl:col-span-3 stacked:col-span-1">
            <div>
                <h2 class="section-title">${over ? 'Regular-season standings' : `Standings after Week ${reviewLastWeek(st)}`}</h2>
                <p class="section-sub">Pick a team to see its season week by week.</p>
            </div>
            <div class="${REVIEW_TABLE}">${dataTable({
                id: 'review-standings', rank: true, rows: st.ranked, cols: [
                    { label: 'Team', html: t => `${teamLink(league, season, t.owner)}${over ? `<span class="note block sm:hidden">${teamFinish(st, t.owner).text}</span>` : ''}` },
                    { label: 'Record', num: true, value: winShare, html: recordHtml },
                    { label: 'Points', num: true, from: 'xs', value: t => t.pf, html: t => points(t.pf) },
                    { label: 'Against', full: 'Points against', num: true, from: 'md', value: t => t.pa, html: t => points(t.pa) },
                    ...(over ? [{ label: 'Finish', from: 'sm', fold: false, html: t => finishTag(st, t.owner) }] : [])
                ]
            })}</div>
            ${notes.map(n => `<p class="note">${n}</p>`).join('')}
        </section>`;
}

// --- The awards ---
function reviewAwardsHtml(st) {
    const { league, season } = st, A = annualAwards(league, season), C = seasonCinderella(season);
    const cinderella = C.rows.map(r => ({ name: r.owner, value: cinderellaSeed(r), detail: `Went ${fmtRecord(r)} and won the title in ${r.league}`, team: { league: r.league, season, owner: r.owner } }));
    const decided = [
        ['💩', 'The Sacko', 'Last place in the regular season', A.sacko],
        ['🎭', 'The Fraud', 'Top seed, out in its first playoff game', A.fraud],
        ['👠', 'Cinderella', `Lowest seed to win a title in any league${C.complete ? '' : ' so far'}${C.rows.length ? ` (${C.rows[0].league})` : ''}`, cinderella]
    ];
    const won = [
        ...decided,
        ['🎯', 'Most Cursed', 'Most points scored against them', A.cursed],
        ['📈', 'Most Improved', 'Biggest jump from the season before', A.improved],
        ['🤝', 'Trade Baron', 'Most trades', A.baron],
        ['🧠', 'Coach of the Year', 'Closest to the best possible lineups', A.coach],
        ['🌟', 'Season MVP', 'Most starting points for one team', A.mvp],
        ['🎣', 'Waiver Wizard', 'Most starting points from pickups', A.wizard]
    ].filter(a => a[3].length);
    const waiting = st.complete ? [] : decided.filter(a => !a[3].length).map(a => a[1]);
    return `
        <section id="review-awards" class="scroll-mt-4 space-y-4 xl:col-span-2 stacked:col-span-1">
            <div>
                <h2 class="section-title">Awards</h2>
                <p class="section-sub">${st.complete ? '' : 'Who leads right now. '}Pick an award for the full list.</p>
            </div>
            <ul class="card divided">${won.map(([emoji, title, blurb, entries]) => {
                const [top] = entries, idx = awardDetailStore.push({ emoji, title, blurb, entries, link: '' }) - 1;
                return `
                <li class="card-link relative flex items-start gap-3 px-4 py-3">
                    <span class="text-xl leading-snug" aria-hidden="true">${emoji}</span>
                    <div class="min-w-0 flex-1">
                        <p class="break-words text-sm">
                            <button type="button" data-open="award" data-idx="${idx}" class="stretch text-left text-slate-400">${title}:</button>
                            <span class="relative z-10">${title === 'Season MVP' ? playerLink(top.name) : nameHtml(top.name)}</span>
                        </p>
                        <p class="note">${escHtml(blurb)}</p>
                    </div>
                    <span class="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-white">${entryValue(top)}</span>
                </li>`;
            }).join('')}</ul>
            ${waiting.length ? `<p class="note">Decided once the season is over: ${nameList(waiting)}.</p>` : ''}
        </section>`;
}

// --- Week by week ---
function reviewWeeksHtml(st) {
    const { league, season } = st, games = reviewGames(st);
    const sides = games.flatMap(g => [{ owner: g.t1, score: g.s1, opp: g.t2, week: g.weekNum }, { owner: g.t2, score: g.s2, opp: g.t1, week: g.weekNum }]).sort((a, b) => b.score - a.score);
    const lowest = list => list.filter(s => s.score > 0 || !neverScored(league, season, s.owner)).pop(); // not a team nobody runs
    const link = s => gameLink(league, season, s.week, s.owner, s.score.toFixed(2));
    const tile = (label, s) => statTile(label, link(s), `${escHtml(s.owner)}, Week ${s.week} against ${escHtml(s.opp)}`);
    const cell = s => `${link(s)}<span class="note block">${escHtml(s.owner)}</span>`;
    // Newest first. A last week with only the final in it has no top score to speak of
    const weeks = [...new Set(games.map(g => g.weekNum))].sort((a, b) => b - a).map(week => ({ week, list: sides.filter(s => s.week === week) }))
        .filter(w => w.list.length >= 4).map(({ week, list }) => ({ week, top: list[0], low: lowest(list) }));
    return `
        <section id="review-weeks" class="scroll-mt-4 space-y-4">
            <div>
                <h2 class="section-title">Week by week</h2>
                <p class="section-sub">Open a week for all of its games.</p>
            </div>
            <div class="grid grid-cols-2 gap-2">${tile('Best week', sides[0])}${tile('Worst week', lowest(sides))}</div>
            <div class="${REVIEW_TABLE}">${dataTable({
                id: 'review-weeks', rows: weeks, first: 5, noun: 'weeks', cols: [
                    { label: 'Week', value: w => w.week, html: w => w.week },
                    { label: 'Top score', value: w => w.top.score, html: w => cell(w.top) },
                    { label: 'Lowest score', asc: true, value: w => w.low.score, html: w => cell(w.low) }
                ],
                detail: w => reviewWeekHtml(st, w.week)
            })}</div>
        </section>`;
}

// An opened week: its games, the closest thing to an upset, and the way to all of its awards
function reviewWeekHtml({ league, season }, week) {
    const upset = weeklyAwards(league, season, week).upset[0], extra = buildHubData().uncounted.games.filter(g => g.league === league && g.season === season && g.weekNum === week);
    const round = name => ({ Championship: 'final', '3rd place': '3rd-place game' })[name] || name.toLowerCase();
    const list = games => `
        <ul class="space-y-1.5">${games.sort((a, b) => Math.max(b.s1, b.s2) - Math.max(a.s1, a.s2)).map(g => {
            const [x, y] = g.s1 >= g.s2 ? [g.t1, g.t2] : [g.t2, g.t1];
            return `<li class="flex items-baseline justify-between gap-3">
                <span class="min-w-0 break-words text-slate-300">${escHtml(x)} <span class="text-slate-400">${g.s1 === g.s2 ? 'tied' : 'beat'}</span> ${escHtml(y)}${g.round ? `<span class="note"> (${round(g.round)})</span>` : ''}</span>
                <span class="shrink-0 whitespace-nowrap tabular-nums">${gameLink(league, season, week, x, reviewScore(g))}</span>
            </li>`;
        }).join('')}</ul>`;
    return `
        ${list(reviewGames({ league, season }).filter(g => g.weekNum === week))}
        ${extra.length ? `<p class="note mb-1.5 mt-3">${extra.length > 1 ? 'These consolation games don\'t count:' : 'This consolation game doesn\'t count:'}</p>${list(extra)}` : ''}
        ${upset ? `<p class="mt-3 text-slate-300">😱 Biggest upset: ${escHtml(upset.name)}, who averaged ${upset.sort.toFixed(1)} more points</p>` : ''}
        <p class="mt-3"><button type="button" onclick="goToReviewAwards(this.dataset.league, ${season}, ${week})" data-league="${escHtml(league)}" class="link-row">All Week ${week} awards${icon('arrow-right')}</button></p>`;
}

// The Weekly Awards page on one league's week
function goToReviewAwards(league, season, week) {
    pickOption('weeklyawards-league', league);
    populateSeasonSelect('weeklyawards-season', 'weeklyawards-league', false);
    pickOption('weeklyawards-season', String(season));
    populateAwardWeeks();
    pickOption('weeklyawards-week', String(week));
    switchTab('weeklyawards');
    window.scrollTo(0, 0);
}

// --- The trades, the most one-sided first ---
function reviewTradesHtml(st) {
    if (isHistoryOnly(st.league)) return '';
    const gap = t => t.headline ? Math.max(...t.headline.g.sides.map(s => s.margin)) : -1;
    const trades = buildHubData().trades.map((t, idx) => ({ ...t, idx })).filter(t => t.league === st.league && t.season === st.season)
        .map(t => ({ ...t, headline: tradeHeadlineGrade(hubTradeGrades(buildHubData().trades[t.idx])) }))
        .sort((a, b) => gap(b) - gap(a) || b.ts - a.ts);
    const trade = t => `
        <div class="space-y-1.5 px-4 py-4 text-sm sm:px-5">
            <p class="flex items-baseline justify-between gap-3"><span class="font-semibold text-white">${t.headline ? escHtml(gradeSentence(t.headline)) : 'Not graded'}</span>${tradeLink(t.idx, 'Details', { cls: 'link text-[0.8125rem]' })}</p>
            ${tradeLinesHtml(t.sides)}
            <p class="note">${shortDate(t.date)}</p>
        </div>`;
    return `
        <section id="review-trades" class="scroll-mt-4 space-y-4">
            <div>
                <h2 class="section-title">Trades</h2>
                ${trades.length > 1 ? '<p class="section-sub">The most one-sided first.</p>' : ''}
            </div>
            ${trades.length ? moreList('review-trades', trades, trade, { first: 3, noun: 'trades', cls: 'card divided' }) : emptyNote('No trades this season.')}
        </section>`;
}

// --- The Dynasty Gazette, written every week by the league's bot ---
async function loadGazette(league, season) {
    const box = document.getElementById('review-gazette');
    if (!box || !LEAGUE_BOT_ENDPOINT) return;
    const issues = (await fetchGazette(league, season)).filter(a => a && a.text).sort((a, b) => b.week - a.week)
        .map(a => ({ ...a, ...gazetteParts(a), copy: sleeperCopyButton(sleeperGazetteText(league, season, a), 'Copy for Sleeper') }));
    if (!issues.length) return;
    const body = a => `<div class="max-w-prose space-y-3 leading-relaxed text-slate-300">${gazetteHtml(a.body)}</div><p class="hide-on-broadcast mt-4">${a.copy}</p>`;
    const [newest, ...older] = issues;
    box.innerHTML = `
        <div>
            <h2 class="section-title">The Dynasty Gazette</h2>
            <p class="section-sub">The league's own paper, out every week.</p>
        </div>
        <article class="card p-5 sm:p-6">
            <p class="eyebrow">Week ${escHtml(newest.week)}</p>
            <h3 class="mt-1 max-w-prose break-words font-display text-2xl font-semibold leading-tight text-white">${escHtml(newest.title)}</h3>
            <details class="fold mt-2"><summary>Read the article</summary><div class="mt-2">${body(newest)}</div></details>
        </article>
        ${older.length ? moreList('review-gazette', older, a => expander(`<span class="min-w-0 break-words"><span class="note block font-normal">Week ${escHtml(a.week)}</span>${escHtml(a.title)}</span>`, body(a)), { first: 3, noun: 'older issues' }) : ''}`;
    box.hidden = false;
    renderReviewParts();
}

// An article opens with its headline, on a line of its own
function gazetteParts({ week, text }) {
    const [first, ...rest] = String(text).trim().split('\n'), title = gazettePlainText(first), body = rest.join('\n').trim();
    return body && title.length <= 140 ? { title, body } : { title: `Week ${week} in review`, body: text };
}

// The rest is Markdown. All of it is escaped before anything becomes markup, so a team name can't slip in any of its own
function gazetteHtml(md) {
    const words = s => escHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong class="font-semibold text-white">$1</strong>').replace(/\*(\S.*?)\*/g, '<em>$1</em>');
    return md.split('\n').map(line => line.trim()).filter(line => line && !/^[-*_]{3,}$/.test(line)).map(line => /^#+\s/.test(line) ? `<h4 class="font-semibold text-white">${words(line.replace(/^#+\s+/, ''))}</h4>`
        : /^[-*]\s/.test(line) ? `<p class="flex gap-2"><span aria-hidden="true">•</span><span class="min-w-0">${words(line.slice(2))}</span></p>` : `<p>${words(line)}</p>`).join('');
}
