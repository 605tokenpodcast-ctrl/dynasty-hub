// tabs/draft-picks-matrix.js: every future pick a manager holds, in one league or all of them (Draft Picks page).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

function renderDraftPicksMatrix() {
    const league = document.getElementById('picks-league').value, managers = {}; // '' is every league
    draftOrderLeagues().filter(x => !league || x.league === league).forEach(x => x.rows.forEach(r => {
        const m = managers[r.owner] = managers[r.owner] || { owner: r.owner, picks: 0, firsts: 0, value: 0, leagues: [] };
        const value = r.picks.reduce((sum, p) => sum + scoreDraftPickKTC(p.text, x.league), 0);
        m.picks += r.picks.length;
        m.firsts += r.picks.filter(p => p.rd === 1).length;
        m.value += value;
        m.leagues.push({ ...r, league: x.league, value });
    }));
    const rows = Object.values(managers).sort((a, b) => b.firsts - a.firsts || b.value - a.value);
    document.getElementById('picks-table').innerHTML = rows.length ? `<div class="card overflow-hidden">${dataTable({
        id: 'picks', rows, rank: true, first: 10, noun: 'managers', sorted: 1, detail: heldPicksHtml, cols: [
            { label: 'Manager', asc: true, value: m => m.owner, html: m => `${managerLink(m.owner)}<span class="note block sm:hidden">${plural(m.picks, 'pick')}, trade value ${m.value.toLocaleString()}</span>` },
            { label: 'Firsts', full: 'First-round picks', num: true, value: m => m.firsts, html: m => `<span class="font-semibold text-white">${m.firsts}</span>` },
            { label: 'All picks', num: true, from: 'sm', fold: false, value: m => m.picks, html: m => String(m.picks) },
            { label: 'Trade value', num: true, from: 'sm', fold: false, value: m => m.value, html: m => m.value.toLocaleString() }
        ]
    })}</div>` : emptyNote('No future picks yet.');
}

// One manager's picks: a box per league, a line per year
const heldPicksHtml = m => `<div class="grid w-0 min-w-full grid-cols-1 gap-3 lg:grid-cols-2">${m.leagues.map(lg => `
    <div class="well space-y-2 p-3">
        <p class="flex flex-wrap items-baseline justify-between gap-x-3">${leagueLink(lg.league)}<span class="note">${lg.picks.length ? `${plural(lg.picks.length, 'pick')}, trade value ${lg.value.toLocaleString()}` : 'No picks left'}</span></p>
        ${[...new Set(lg.picks.map(p => p.yr))].sort().map(yr => `
        <div class="flex items-baseline gap-3">
            <span class="note w-9 shrink-0 tabular-nums">${yr}</span>
            <p class="flex min-w-0 flex-wrap gap-1.5">${yearPicks(lg, yr).map(p => `<span class="tag ${p.rd === 1 ? 'font-semibold text-white' : 'text-slate-300'}">${ordinalSuffix(p.rd)}${p.from ? `<span class="font-normal text-slate-400">from ${escHtml(p.from)}</span>` : ''}</span>`).join('')}</p>
        </div>`).join('')}
    </div>`).join('')}</div>`;

// The picks of one year by round, a team's own ones first: [{ rd, from }]
function yearPicks({ picks, acquired }, yr) {
    const rounds = picks.filter(p => p.yr === yr).map(p => p.rd).sort((a, b) => a - b);
    return [...new Set(rounds)].flatMap(rd => {
        const from = acquired.filter(p => p.yr === yr && p.rd === rd).map(p => p.from), own = rounds.filter(x => x === rd).length - from.length;
        return [...Array(Math.max(0, own)).fill(''), ...from].map(o => ({ rd, from: o }));
    });
}
