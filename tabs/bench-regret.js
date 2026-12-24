// tabs/bench-regret.js: Bench Regret Hall (Hall of Records tab): playoff games lost with enough points on the bench to win.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- HALL OF RECORDS: BENCH REGRET HALL ---
const REGRETS_PAGE_SIZE = 6;
let regretView = 'titles'; // 'titles' (championship games) or 'all' (every playoff game)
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

function setRegretView(view) {
    regretView = view;
    regretsShown = REGRETS_PAGE_SIZE;
    renderBenchRegret();
}

function showMoreRegrets() {
    regretsShown += REGRETS_PAGE_SIZE * 2;
    renderBenchRegret();
}

function renderBenchRegret() {
    const box = document.getElementById('bench-regret');
    const league = document.getElementById('records-league-filter').value;
    const losses = playoffLosses().filter(x => league === 'ALL' || x.league === league);
    const head = `
        <div>
            <h3 class="text-xl font-bold">😱 Bench Regret Hall</h3>
            <p class="text-slate-400 text-sm">Playoff and title games a manager lost even though the points to win were sitting on the bench.</p>
        </div>`;
    if (league !== 'ALL' && isHistoryOnly(league)) { box.innerHTML = head + historyOnlyNote(); return; }
    if (!losses.length) {
        box.innerHTML = `${head}<p class="bg-cardbg border border-slate-700 rounded-xl p-5 text-sm text-slate-400">${league !== 'ALL' && hasNoBench(league) ? `${escHtml(league)} has no bench, so there is nothing to regret.` : 'No playoff losses here yet.'}</p>`;
        return;
    }
    const isTitle = x => x.round === 'Championship';
    const all = losses.filter(x => x.regret).sort((a, b) => isTitle(b) - isTitle(a) || b.spare - a.spare);
    const titles = all.filter(isTitle), titleLosses = losses.filter(isTitle).length;
    if (!titles.length) regretView = 'all';
    const list = regretView === 'titles' ? titles : all;
    const tile = (value, of, label) => `
        <div class="bg-cardbg border border-slate-700 rounded-xl p-3 sm:p-4 min-w-0">
            <p class="text-2xl font-extrabold text-white">${value}${of ? ` <span class="text-sm font-semibold text-slate-400">of ${of}</span>` : ''}</p>
            <p class="text-[11px] text-slate-400">${label}</p>
        </div>`;
    const tab = (view, label, n) => `<button type="button" onclick="setRegretView('${view}')" aria-pressed="${regretView === view}" class="px-3 py-1.5 rounded font-medium transition ${regretView === view ? 'bg-accent text-white' : 'text-slate-300 hover:bg-slate-800'}">${label} (${n})</button>`;
    box.innerHTML = `${head}
        <div class="grid grid-cols-3 gap-3">
            ${tile(all.length, losses.length, 'playoff losses the bench could have won')}
            ${tile(titles.length, titleLosses, 'title game losses the bench could have won')}
            ${tile(all.filter(x => x.oneSwap).length, 0, 'of them needed just one lineup change')}
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            <div class="lg:col-span-2 space-y-3">
                ${titles.length ? `<div class="inline-flex gap-1 bg-slate-900 p-1 rounded-lg border border-slate-700 text-xs">${tab('titles', '🏆 Title games', titles.length)}${tab('all', 'Every playoff game', all.length)}</div>` : ''}
                <div id="regret-list" class="space-y-3">${list.slice(0, regretsShown).map(regretHtml).join('') || '<p class="bg-cardbg border border-slate-700 rounded-xl p-5 text-sm text-slate-400">None. Every playoff loss here was a fair one.</p>'}</div>
                ${list.length > regretsShown ? `<button type="button" onclick="showMoreRegrets()" class="w-full bg-slate-900 border border-slate-700 hover:border-accent rounded-lg px-3 py-2 text-xs font-semibold text-slate-200">Show ${Math.min(REGRETS_PAGE_SIZE * 2, list.length - regretsShown)} more</button>` : ''}
            </div>
            ${regretTallyHtml(losses)}
        </div>
        <p class="text-[11px] text-slate-500">Most points to spare first. Best lineup means the best one that league's roster spots allowed with that week's roster. Playoff bracket and 3rd place games only; consolation games don't count.${league === 'ALL' ? leftOutNote() : ''}</p>`;
}

function leftOutNote() {
    const leagues = Object.keys(globalMasterData).filter(lg => Array.isArray(globalMasterData[lg])), none = leagues.filter(hasNoBench);
    return (none.length ? ` ${none.join(' and ')} is out because it has no bench.` : '') + (leagues.some(isHistoryOnly) ? ' The RSO leagues are out because their lineups aren\'t saved.' : '');
}

function regretHtml(x) {
    const pts = v => `<span class="font-mono">${v.toFixed(2)}</span>`;
    const who = p => `<strong class="text-white">${escHtml(p.name)}</strong> <span class="text-slate-400">${escHtml(p.pos)}</span>`;
    const title = x.round === 'Championship';
    const fix = x.oneSwap
        ? `<p class="text-sm text-slate-200">🔁 <strong class="text-emerald-300">One change wins it:</strong> ${who(x.swap.in)} (${pts(x.swap.in.pts)}) for ${who(x.swap.out)} (${pts(x.swap.out.pts)}).</p>`
        : `<p class="text-sm text-slate-200">🔁 It took more than one change. Best of the bench: ${x.left.map(p => `${who(p)} (${pts(p.pts)})`).join(', ')}.</p>`;
    return `
        <div class="bg-cardbg border ${title ? 'border-amber-500/40' : 'border-slate-700'} rounded-xl p-4 space-y-2">
            <p class="text-xs text-slate-400">${roundChip(x.round)}${escHtml(x.season)} ${escHtml(x.week)}, ${escHtml(x.league)}</p>
            <p class="text-slate-200"><strong class="text-white">${escHtml(x.loser)}</strong> lost to ${escHtml(x.winner)}, ${pts(x.score)} to ${pts(x.target)}</p>
            ${fix}
            <p class="text-xs text-slate-400">Best lineup: ${pts(x.optimal)}, a win by <strong class="text-white">${x.spare.toFixed(2)}</strong></p>
        </div>`;
}

// Who has done this the most: a bar per manager, as a share of all their playoff losses
function regretTallyHtml(losses) {
    const by = {};
    losses.forEach(x => {
        const r = by[x.loser] = by[x.loser] || { owner: x.loser, n: 0, of: 0, titles: 0 };
        r.of++;
        if (x.regret) { r.n++; if (x.round === 'Championship') r.titles++; }
    });
    const rows = Object.values(by).filter(r => r.n).sort((a, b) => b.n - a.n || b.titles - a.titles || a.of - b.of).slice(0, 10);
    if (!rows.length) return '';
    const max = Math.max(...rows.map(r => r.of));
    return `
        <div class="bg-cardbg border border-slate-700 rounded-xl p-4 space-y-3">
            <div>
                <h4 class="font-bold text-white">Most regrets</h4>
                <p class="text-[11px] text-slate-400">Playoff losses the bench could have won (filled) out of all their playoff losses.</p>
            </div>
            <div id="regret-tally" class="space-y-2.5">${rows.map(r => `
                <div class="space-y-1">
                    <p class="flex justify-between gap-3 text-sm"><span class="font-semibold text-slate-200 truncate">${escHtml(r.owner)}${r.titles ? ` <span class="text-xs text-amber-300 font-normal">${r.titles} title game${r.titles === 1 ? '' : 's'}</span>` : ''}</span><span class="shrink-0 text-slate-300"><strong class="text-white">${r.n}</strong> of ${r.of}</span></p>
                    <div class="h-1.5 rounded bg-slate-700" style="width:${(100 * r.of / max).toFixed(1)}%"><div class="h-1.5 rounded" style="width:${(100 * r.n / r.of).toFixed(1)}%;background:${SERIES_COLORS[0]}"></div></div>
                </div>`).join('')}</div>
        </div>`;
}
