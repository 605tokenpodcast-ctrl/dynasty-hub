// tabs/bench-regret.js: Bench regrets, at the end of the Hall of Records page: playoff games lost with enough points on
// the bench to win.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

const REGRETS_PAGE_SIZE = 3;
let regretView = 'titles'; // 'titles' (title games) or 'all' (every playoff game)
let regretsShown = REGRETS_PAGE_SIZE;

// Every playoff loss, with what the loser's best possible lineup would have scored. Bracket games and 3rd place games
// only, and only leagues with a bench. regret = that lineup beats the opponent's real score.
// swap = the best single same-position change; oneSwap = it would have been enough on its own.
function playoffLosses() {
    const hub = buildHubData();
    if (hub.playoffLosses) return hub.playoffLosses;
    const key = (g, owner) => `${g.league}||${g.season}||${g.weekNum}||${owner}`;
    const lineups = new Map(hub.lineups.map(l => [key(l, l.owner), l]));
    return (hub.playoffLosses = hub.games.filter(g => g.playoffCounts && g.s1 !== g.s2 && !hasNoBench(g.league)).map(g => {
        const first = g.s1 < g.s2, loser = first ? g.t1 : g.t2, score = Math.min(g.s1, g.s2), target = Math.max(g.s1, g.s2);
        const lineup = lineups.get(key(g, loser));
        if (!lineup) return null;
        const swap = bestBenchSwap(lineup.starters, lineup.bench);
        return {
            league: g.league, season: g.season, week: g.week, weekNum: g.weekNum, round: g.round, loser, winner: first ? g.t2 : g.t1,
            score, target, optimal: lineup.optimal, regret: lineup.optimal > target, spare: lineup.optimal - target,
            swap, oneSwap: !!swap && Math.min(score + swap.gain, lineup.optimal) > target,
            left: [...lineup.bench].filter(b => lineup.starters.some(st => st.pos === b.pos && st.pts < b.pts)).sort((a, b) => b.pts - a.pts).slice(0, 3)
        };
    }).filter(Boolean));
}

const isTitleGame = x => x.round === 'Championship';

// The playoff losses of the league picked at the top of the page
function pickedLosses() {
    const league = document.getElementById('records-league-filter').value;
    return playoffLosses().filter(x => league === 'ALL' || x.league === league);
}

function setRegretView(view) {
    regretView = view;
    regretsShown = REGRETS_PAGE_SIZE;
    renderRegretList();
}

function showMoreRegrets() {
    regretsShown += REGRETS_PAGE_SIZE * 4;
    renderRegretList();
}

function renderBenchRegret() {
    const box = document.getElementById('bench-regret'), league = document.getElementById('records-league-filter').value;
    const losses = pickedLosses(), all = losses.filter(x => x.regret), titles = all.filter(isTitleGame), none = noBenchLeagues().join(' and ');
    const head = `
        <div>
            <h2 class="section-title">Bench regrets</h2>
            <p class="section-sub">Playoff games a manager lost while the points to win sat on their bench.</p>
        </div>`;
    if (!losses.length) {
        box.innerHTML = head + emptyNote(isHistoryOnly(league) ? `The lineups of ${league} aren't saved, so there is no way to tell.`
            : hasNoBench(league) ? `${league} has no bench, so there is nothing to regret.` : 'No playoff losses here yet.');
        return;
    }
    if (!titles.length) regretView = 'all';
    const tile = (label, n, of, note) => statTile(label, `${n} <span class="text-sm font-medium text-slate-400">of ${of}</span>`, note);
    box.innerHTML = `${head}
        <div class="grid grid-cols-3 gap-2 sm:gap-4">
            ${tile('Playoff losses', all.length, losses.length, 'winnable with the best lineup')}
            ${tile('Lost title games', titles.length, losses.filter(isTitleGame).length, 'winnable with the best lineup')}
            ${tile('One change away', all.filter(x => x.oneSwap).length, all.length, 'one better starter would have won it')}
        </div>
        ${all.length ? `
        <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-3 stacked:grid-cols-1">
            <div class="card lg:col-span-2 stacked:col-span-1">
                ${titles.length ? `<div class="border-b border-line p-4"><div id="regret-view" class="seg">
                    <button type="button" data-value="titles" onclick="setRegretView('titles')">Title games (${titles.length})</button>
                    <button type="button" data-value="all" onclick="setRegretView('all')">All playoffs (${all.length})</button>
                </div></div>` : ''}
                <div id="regret-list" class="divided"></div>
                <div class="border-t border-line p-4"><button type="button" id="regret-more" onclick="showMoreRegrets()" class="btn btn-sm"></button></div>
            </div>
            ${regretTallyHtml(losses)}
        </div>` : emptyNote('No regrets here: no bench would have turned one of these games around.')}
        ${expander('How this is worked out', `
            <p>The best lineup is the one with the most points that the league's roster spots allowed, picked from that week's roster. One change means swapping a starter for a benched player at the same position.</p>
            <p>${escHtml(consolationRule(league))} The games won by the most come first.</p>
            ${league === 'ALL' ? `<p>The RSO leagues are left out because their lineups aren't saved${none ? `, and ${escHtml(none)} for having no bench` : ''}.</p>` : ''}`)}`;
    if (all.length) renderRegretList();
}

// Title games first, then the ones the best lineup would have won by the most
function renderRegretList() {
    const list = pickedLosses().filter(x => x.regret && (regretView === 'all' || isTitleGame(x))).sort((a, b) => isTitleGame(b) - isTitleGame(a) || b.spare - a.spare);
    const more = document.getElementById('regret-more'), left = list.length - regretsShown;
    document.getElementById('regret-list').innerHTML = list.slice(0, regretsShown).map(regretHtml).join('');
    more.textContent = `Show ${Math.min(REGRETS_PAGE_SIZE * 4, left)} more`;
    more.parentElement.hidden = left <= 0;
    pickSegment('regret-view', regretView);
}

const noBenchLeagues = () => Object.keys(globalMasterData).filter(lg => Array.isArray(globalMasterData[lg]) && hasNoBench(lg));

const regretScore = x => gameLink(x.league, x.season, x.weekNum, x.loser, `${x.score.toFixed(2)} – ${x.target.toFixed(2)}`);

function regretHtml(x) {
    const player = p => `${playerLink(p.name)} <span class="text-slate-400">(${escHtml(p.pos)}, ${p.pts.toFixed(2)})</span>`;
    return `
        <div class="space-y-1 p-4 text-sm text-slate-300">
            <div class="flex items-start justify-between gap-3 text-base">
                <p class="min-w-0 break-words">${managerLink(x.loser)} lost to ${managerLink(x.winner)}</p>
                <span class="whitespace-nowrap tabular-nums">${regretScore(x)}</span>
            </div>
            <p class="note"><span class="tag mr-1 ${isTitleGame(x) ? 'tag-gold' : ''}">${escHtml(x.round)}</span> ${escHtml(`${x.league}, ${recordWeek(x)}`)}</p>
            <p>${x.oneSwap ? `One change would have won it: ${player(x.swap.in)} for ${player(x.swap.out)}.` : `It took more than one change. On the bench: ${x.left.map(player).join(', ')}.`}</p>
            <p class="note">Best lineup: ${x.optimal.toFixed(2)}, a win by ${x.spare.toFixed(2)}.</p>
        </div>`;
}

// Who has done this the most, with their games in the opened row
function regretTallyHtml(losses) {
    const by = {};
    losses.forEach(x => {
        const r = by[x.loser] = by[x.loser] || { owner: x.loser, of: 0, games: [], titles: 0 };
        r.of++;
        if (x.regret) { r.games.push(x); r.titles += isTitleGame(x); }
    });
    const rows = Object.values(by).filter(r => r.games.length).sort((a, b) => b.games.length - a.games.length || b.titles - a.titles || a.of - b.of);
    return `
        <div class="card overflow-hidden">
            <div class="p-4">
                <h3 class="card-title">Most regrets</h3>
                <p class="note mt-0.5">Out of all their playoff losses.</p>
            </div>
            ${dataTable({
                id: 'regret-tally', rank: true, rows, first: 5, noun: 'managers', cols: [
                    { label: 'Manager', html: r => `${managerLink(r.owner)}${r.titles ? `<span class="note block">${plural(r.titles, 'title game')}</span>` : ''}` },
                    { label: 'Regrets', num: true, html: r => `<span class="whitespace-nowrap"><span class="font-semibold text-white">${r.games.length}</span> of ${r.of}</span>` }
                ],
                detail: (r, i) => moreList(`regret-tally-${i}`, r.games.sort((a, b) => b.season - a.season), x => `
                    <div class="flex items-start justify-between gap-3 py-2">
                        <div class="min-w-0"><p class="break-words">${managerLink(x.winner)}</p><p class="note">${escHtml(`${x.round}, ${x.league}, ${recordWeek(x)}`)}</p></div>
                        <span class="whitespace-nowrap tabular-nums">${regretScore(x)}</span>
                    </div>`, { first: 6, noun: 'games', cls: 'divided' })
            })}
        </div>`;
}
