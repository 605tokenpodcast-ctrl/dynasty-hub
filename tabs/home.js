// tabs/home.js: the Home page: where the season stands, your own teams, every league at a glance, last week's awards, the
// latest trades and the coach race. In the offseason, tabs/offseason.js takes over the top of the page.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

const HOME_TRADES = 3;
const HOME_ROUNDS = { Championship: 'Championship week', Semifinal: 'Semifinal week', Quarterfinal: 'The playoffs are here', 'First round': 'The playoffs are here' };

// The rest of the site, in a few words each
const HOME_PAGES = [
    ['records', 'crown', 'Hall of Records', 'Streaks, blowouts and the best seasons ever.'],
    ['dashboard', 'trophy', 'Trophy Room', 'Every champion, belt holder and Sacko.'],
    ['h2h', 'swords', 'Head-to-Head', 'Everything between any two managers.'],
    ['wrapped', 'gift', 'Season Wrapped', 'One manager\'s season, ready to share.'],
    ['journey', 'route', 'Player Journey', 'Every team a player has been on.'],
    ['drafts', 'clipboard', 'Draft History', 'Every draft board, graded pick by pick.'],
    ['picks', 'ticket', 'Draft Picks', 'The next rookie draft, and who holds what.'],
    ['analytics', 'chart', 'Analytics', 'Ratings, schedule swaps and the waiver wire.']
];

// Every league with its newest season, the ones that sync first
const homeSeasons = () => Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k])).map(newestSeason).filter(Boolean)
    .sort((a, b) => isHistoryOnly(a.league) - isHistoryOnly(b.league) || a.league.localeCompare(b.league));

const inPlayoffs = st => !st.complete && regularSeasonDone(st);

// A league's next games that count: the playoff games between teams still alive, or this week's regular season games
function homeGames(st) {
    const open = matchupGames.filter(g => g.league === st.league && Number(g.season) === st.season && !isFinal(g));
    const week = Math.min(...open.map(g => g.week)), games = open.filter(g => g.week === week);
    return inPlayoffs(st) ? games.filter(g => st.bracket.alive.includes(g.o1) && st.bracket.alive.includes(g.o2)) : games;
}

function renderHome() {
    const seasons = homeSeasons(), offseason = offseasonState().on, week = Math.max(0, ...showNotesWeeks(showNotesSeason()));
    if (!offseason) document.getElementById('home-head').innerHTML = homeHeadHtml(seasons);
    document.getElementById('home-content').innerHTML = `
        <section id="home-you" class="card card-pad space-y-4"></section>
        <section id="home-standings" class="space-y-4 rounded-xl">
            <div>
                <h2 class="section-title">Leagues</h2>
                <p class="section-sub">Pick a league for its standings, champions and records.${seasons.some(st => inPlayoffs(st) && homeGames(st).length) ? ' Percentages are the odds of winning this week.' : ''}</p>
            </div>
            <div id="home-leagues" class="space-y-4"></div>
        </section>
        ${offseason ? '' : `
        <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
            ${week ? homeAwardsHtml(showNotesSeason(), week) : ''}
            <section id="home-latest" class="card card-pad flex flex-col gap-4">
                <h2 class="section-title">Latest trades</h2>
                <div id="home-trades" class="divided"><p class="note">Grading the latest trades.</p></div>
                <p class="mt-auto">${pageLink('trades', 'All trades')}</p>
            </section>
        </div>
        ${homeCoachHtml()}`}
        <section id="home-more" class="space-y-4 rounded-xl">
            <h2 class="section-title">More to explore</h2>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">${HOME_PAGES.map(([tab, mark, title, text]) => `
                <a href="?tab=${tab}" data-go="${tab}" class="card card-link flex items-start gap-3 p-4">
                    <span class="mt-0.5 text-accent">${icon(mark)}</span>
                    <span><span class="card-title block">${title}</span><span class="note mt-0.5 block">${text}</span></span>
                </a>`).join('')}</div>
        </section>`;
    renderHomeYou();
    if (!offseason) setTimeout(renderHomeTrades, 60); // grading takes a moment, and it's further down the page
}

// "Semifinal week", and how many teams are left
function homeHeadHtml(seasons) {
    const season = matchupCurrentSeason(), week = defaultMatchupWeek(season), playing = seasons.filter(inPlayoffs);
    const alive = playing.reduce((n, st) => n + st.bracket.alive.length, 0), rounds = [...new Set(playing.map(st => playoffRoundName(st.bracket.alive.length)))];
    const title = !playing.length ? `Week ${week}` : rounds.length === 1 ? HOME_ROUNDS[rounds[0]] : 'Playoff time';
    const games = matchupGames.filter(g => g.season === season && g.week === week);
    const text = playing.length ? `${plural(alive, 'team')} in ${plural(playing.length, 'league')} can still win a title.`
        : `${plural(games.length, 'game')} in ${plural(new Set(games.map(g => g.league)).size, 'league')} this week.`;
    return `
        <div class="page-head">
            <div>
                <p class="text-sm font-semibold text-accent">${season} season, Week ${week}</p>
                <h1 class="page-title mt-1">${title}</h1>
                <p class="page-sub">${text}</p>
            </div>
            <div class="flex flex-wrap gap-2">
                <a href="?tab=matchups" data-go="matchups" class="btn btn-primary">${icon('football')}Live matchups</a>
                <a href="?tab=playoffs" data-go="playoffs" class="btn">${icon('dices')}${playing.length ? 'Title race' : 'Playoff odds'}</a>
            </div>
        </div>`;
}

// --- Your teams: for whoever this device belongs to. The chat asks the same thing, so picking a name once is enough ---
// Everything on Home that depends on the name
function renderHomeYou() {
    const managers = searchIndex().managers, names = Object.keys(managers).filter(o => managers[o].now.size).sort((a, b) => a.localeCompare(b));
    const me = names.includes(myName()) ? myName() : '';
    renderHomeTeams(names, me);
    document.getElementById('home-leagues').innerHTML = homeLeaguesHtml(homeSeasons(), me);
}

function renderHomeTeams(names, me) {
    const box = document.getElementById('home-you');
    const pick = `<label class="field w-full sm:w-56"><span>You are</span><select id="home-who" onchange="pickHomeManager(this.value)" class="control">
        <option value="">Pick your name</option>${names.map(o => `<option value="${escHtml(o)}"${o === me ? ' selected' : ''}>${escHtml(o)}</option>`).join('')}</select></label>`;
    const rows = me ? homeSeasons().filter(st => st.teams[me]).map(st => ({ st, t: st.teams[me], next: homeNextGame(st, me) })) : [];
    const place = r => `${ordinalSuffix(r.t.seed)} of ${r.st.ranked.length}`;
    box.innerHTML = `
        <div class="section-head">
            <div>
                <h2 class="section-title">Your teams</h2>
                <p class="section-sub">${me ? `Pick a league to see your season week by week. Your name has this sign on every page: ${YOU_SIGN}` : 'Pick your name to see where your teams stand every time you open the site.'}</p>
            </div>
            ${pick}
        </div>
        ${me ? `<div class="-mx-4 sm:-mx-5">${dataTable({
            id: 'home-teams', rows, cols: [
                { label: 'League', html: r => `${teamLink(r.st.league, r.st.season, me, { label: escHtml(r.st.league) })}
                    <span class="note block sm:hidden">${teamRecord(r.t)}, ${place(r)}${r.next ? `<br>vs ${escHtml(r.next.opp)}, ${pct(r.next.odds)} to win` : ''}</span>` },
                { label: 'Record', num: true, from: 'sm', fold: false, value: r => winShare(r.t), html: r => recordHtml(r.t) },
                { label: 'Place', num: true, asc: true, from: 'sm', fold: false, value: r => r.t.seed, html: place },
                { label: 'Status', html: r => finishTag(r.st, me) },
                { label: 'This week', from: 'sm', fold: false, html: r => r.next ? `vs ${escHtml(r.next.opp)}` : '–' },
                { label: 'Win odds', num: true, from: 'sm', fold: false, value: r => r.next && r.next.odds, html: r => r.next ? pct(r.next.odds) : '–' }
            ]
        })}</div>
        <p class="flex flex-wrap gap-x-6 gap-y-2">
            ${offseasonState().on ? '' : `<button type="button" onclick="goToMatchups(this.dataset.owner)" data-owner="${escHtml(me)}" class="link-row">This week's matchups${icon('arrow-right')}</button>`}
            <button type="button" onclick="goToWrapped(this.dataset.owner)" data-owner="${escHtml(me)}" class="link-row">Your season, wrapped${icon('arrow-right')}</button>
            ${managerLink(me, { label: 'Your career', cls: 'link-row' })}
        </p>` : ''}`;
}

function pickHomeManager(owner) {
    setMyName(owner);
    const chat = document.getElementById('chat-who');
    if (owner) pickOption('chat-who', owner); else chat.value = '';
    renderHomeYou();
    document.getElementById('home-who').focus({ preventScroll: true });
}

function homeNextGame(st, owner) {
    const g = homeGames(st).find(x => x.o1 === owner || x.o2 === owner);
    if (!g) return null;
    const opp = g.o1 === owner ? g.o2 : g.o1;
    return { opp, odds: winOdds(st.league, String(st.season), owner, opp).p };
}

// --- Leagues at a glance ---
// me: the picked name, or ''. Their leagues come first, and the others fold away below them
function homeLeaguesHtml(seasons, me) {
    const grid = (list, id = '') => `<div${id} class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 stacked:md:grid-cols-2">${list.map(homeLeagueHtml).join('')}</div>`;
    const mine = seasons.filter(st => !me || st.teams[me]), others = seasons.filter(st => !mine.includes(st));
    return grid(mine, ' id="dashboard-leagues-grid"') + (others.length ? `
        <details id="home-other-leagues" class="fold"><summary>Other leagues</summary><div class="mt-3">${grid(others)}</div></details>` : '');
}

function homeLeagueHtml(st) {
    const { league } = st, playoffs = inPlayoffs(st), games = st.complete ? [] : homeGames(st);
    const last = Object.values(buildHubData().seasons).filter(x => x.league === league && x.champ).sort((a, b) => b.season - a.season)[0];
    const seed = o => st.bracket.field.indexOf(o) + 1;
    const team = (o, right, on = true) => `
        <div class="flex items-center gap-2 text-sm">
            <span class="w-4 shrink-0 text-right tabular-nums text-slate-400">${playoffs ? seed(o) : st.teams[o].seed}</span>
            <span class="min-w-0 flex-1 truncate ${on ? 'font-semibold text-white' : 'text-slate-300'}">${escHtml(o)}</span>
            <span class="shrink-0 tabular-nums text-slate-400">${teamRecord(st.teams[o])}</span>
            ${right ? `<span class="w-10 shrink-0 text-right font-semibold tabular-nums ${on ? 'text-white' : 'text-slate-300'}">${right}</span>` : ''}
        </div>`;
    const game = g => {
        const p = winOdds(league, String(st.season), g.o1, g.o2).p, [a, b, pa] = seed(g.o1) < seed(g.o2) ? [g.o1, g.o2, p] : [g.o2, g.o1, 1 - p];
        return `<div class="space-y-1 py-2.5 first:pt-0 last:pb-0">${team(a, pct(pa), pa >= 0.5)}${team(b, pct(1 - pa), pa < 0.5)}</div>`;
    };
    const body = st.complete ? `<div class="space-y-1">${[['🏆', st.champ], ['🥈', st.runner], ['🥉', st.third]].filter(x => x[1]).map(([mark, o]) => `<p class="flex items-center gap-2 text-sm"><span>${mark}</span><span class="min-w-0 truncate font-semibold text-white">${escHtml(o)}</span></p>`).join('')}</div>`
        : playoffs && games.length ? `<div class="divide-y divide-line">${games.map(game).join('')}</div>`
            : `<div class="space-y-1.5">${(playoffs ? st.bracket.field.filter(o => st.bracket.alive.includes(o)) : st.ranked.slice(0, 4).map(t => t.owner)).map(o => team(o, '')).join('')}</div>`;
    const round = playoffRoundName(st.bracket.alive.length), label = st.complete ? `${st.season} final` : playoffs ? { Championship: 'Final', Semifinal: 'Semifinals', Quarterfinal: 'Quarterfinals' }[round] || 'Playoffs' : 'Standings';
    return `
        <article class="card card-pad card-link relative flex flex-col gap-3">
            <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                    <h3 class="card-title">${leagueLink(league, { cls: 'stretch text-left' })}</h3>
                    <p class="note">${leagueRules(league).type === 'redraft' ? 'Redraft' : 'Dynasty'}${isHistoryOnly(league) ? ' (RSO)' : ''}, ${st.ranked.length} teams</p>
                </div>
                <span class="tag">${label}</span>
            </div>
            ${body}
            ${last && !st.complete ? `<p class="note mt-auto hidden border-t border-line pt-3 sm:block">${last.season} champion: <span class="font-semibold text-slate-200">${escHtml(last.champ)}</span></p>` : ''}
        </article>`;
}

// --- Last week's awards ---
function homeAwardsHtml(season, week) {
    const A = weeklyAwards('ALL', season, week);
    const rows = [['🥊', 'Top score', A.belt], ['🚽', 'Lowest score', A.toilet], ['😱', 'Biggest upset', A.upset], ['🤡', 'Lineup blunder', A.blunder], ['🎣', 'Waiver hero', A.hero]]
        .filter(([, , list]) => list[0]);
    return `
        <section id="home-awards" class="card card-pad flex flex-col gap-4">
            <h2 class="section-title">Week ${week} awards</h2>
            <ul class="divided">${rows.map(([mark, title, [e]]) => `
                <li class="flex items-start gap-3 py-3 first:pt-0">
                    <span class="text-xl leading-none" aria-hidden="true">${mark}</span>
                    <div class="min-w-0 flex-1">
                        <p class="text-sm"><span class="text-slate-400">${title}:</span> ${entryName(e)}</p>
                        <p class="note">${detailHtml(e.detail)}</p>
                    </div>
                    <span class="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-white">${entryValue(e)}</span>
                </li>`).join('')}</ul>
            <p class="mt-auto">${pageLink('weeklyawards', 'All weekly awards')}</p>
        </section>`;
}

// --- The newest trades, shortened, with their headline grade ---
function renderHomeTrades() {
    const box = document.getElementById('home-trades');
    if (!box) return;
    const all = buildHubData().trades, trades = [...all].sort((a, b) => b.ts - a.ts).slice(0, HOME_TRADES);
    box.innerHTML = trades.map(t => {
        const h = tradeHeadlineGrade(hubTradeGrades(t));
        return `
        <div class="space-y-1.5 py-3 text-sm first:pt-0">
            <p class="flex flex-wrap items-baseline justify-between gap-x-3"><span class="note">${escHtml(t.league)}, ${shortDate(t.date)}</span>${tradeLink(all.indexOf(t), 'Details', { cls: 'link text-[0.8125rem]' })}</p>
            ${tradeLinesHtml(t.sides)}
            ${h ? `<p class="note">${escHtml(gradeSentence(h))}</p>` : ''}
        </div>`;
    }).join('') || '<p class="note">No trades yet.</p>';
}

// --- Overall Best Coach, the race so far ---
function homeCoachHtml() {
    const S = overallCoachStandings(Number(latestSeason()), 'overall'), rows = S.rows.slice(0, 5);
    if (!rows.length) return '';
    return `
        <section id="home-coach" class="card card-pad space-y-4">
            <div>
                <h2 class="section-title">${S.complete ? 'Best' : 'The race for best'} coach of ${S.season}</h2>
                <p class="section-sub">Standings, points, playoffs and titles across every league a manager plays in. ${S.complete ? '' : 'Decided once every league has its champion.'}</p>
            </div>
            <ol class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">${rows.map((r, i) => `
                <li class="well flex items-center gap-3 px-3 py-2.5 lg:block">
                    <span class="w-5 text-sm font-semibold tabular-nums text-slate-400">${i + 1}</span>
                    <p class="min-w-0 flex-1 break-words text-sm lg:mt-1">${managerLink(r.owner)}</p>
                    <p class="font-display text-xl font-semibold tabular-nums text-white">${r.score.toFixed(1)}</p>
                </li>`).join('')}</ol>
            <p>${pageLink('awardcenter', 'Full standings and past winners', { to: 'overall-coach' })}</p>
        </section>`;
}
