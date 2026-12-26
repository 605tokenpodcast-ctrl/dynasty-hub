// tabs/player-exposure.js: Player Exposure: which teams have a player, and which players a manager has more than once.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

function initExposureFilter() {
    const managers = new Set(Object.keys(globalMasterData).flatMap(l => sectionRows(l, 'rosters').map(r => getMasterOwner(r[0]))));
    const sel = document.getElementById('exposure-mgr-filter');
    sel.length = 1; // "All managers"
    [...managers].sort((a, b) => a.localeCompare(b)).forEach(m => sel.add(new Option(m, m)));
}

function renderPlayerExposure() {
    const owner = document.getElementById('exposure-mgr-filter').value, all = owner === 'ALL';
    const typed = document.getElementById('exposure-search').value.trim(), query = searchKey(typed);
    const hit = text => !query || searchRank(text, query) >= 0;
    // held: the teams a player is on, only the picked manager's, or those of a manager who was typed in
    const rostered = Object.values(searchIndex().players).filter(p => p.teams.length);
    const players = rostered.map(p => {
        const found = hit(`${p.key} ${searchKey(`${p.pos} ${p.nfl}`)}`);
        return { ...p, held: p.teams.filter(t => (all || t.owner === owner) && (found || hit(searchKey(t.owner)))), value: playerValueByName(p.name) };
    }).filter(p => p.held.length).sort((a, b) => b.held.length - a.held.length || b.value - a.value);

    // A manager has one team in a league. With a single team there is nothing to count
    const leagues = new Set(rostered.flatMap(p => p.teams).filter(t => all || t.owner === owner).map(t => t.league)).size, one = !all && leagues === 1;
    const count = plural(players.length, 'player'), twice = players.filter(p => p.held.length > 1).length;
    const summary = query ? `${count} found.` : all ? `${count} on the rosters of ${plural(leagues, 'league')}.`
        : one ? `${escHtml(owner)} has one team, with ${count}.` : `${escHtml(owner)} has ${count} on ${leagues} teams, ${twice || 'none'} of them on more than one.`;
    const cols = [
        { label: 'Player', asc: true, value: p => p.name, html: p => `${playerLink(p.name)}<span class="note block sm:hidden">${escHtml(p.pos)}, ${escHtml(p.nfl)}</span>${all || one ? '' : `<span class="note block">${p.held.map(t => escHtml(t.league)).join(', ')}</span>`}` },
        { label: 'Position', asc: true, from: 'sm', fold: false, value: p => p.pos, html: p => escHtml(p.pos) },
        { label: 'NFL team', asc: true, from: 'sm', fold: false, value: p => p.nfl, html: p => escHtml(p.nfl) },
        ...(one ? [] : [{ label: 'Teams', num: true, value: p => p.held.length, html: p => all ? p.held.length : `${p.held.length} of ${leagues}` }]),
        { label: 'Trade value', num: true, from: all || one ? 'xs' : 'sm', value: p => p.value, html: p => p.value ? p.value.toLocaleString() : '–' }
    ];
    document.getElementById('exposure-content').innerHTML = !players.length ? emptyNote(`No player or manager matches "${typed}"${all ? '' : ` on ${possessive(owner)} teams`}.`) : `
        <p class="note">${summary} Open a player to see who ${all ? '' : 'else '}has them.</p>
        <div class="card overflow-hidden">${dataTable({ id: 'exposure', rows: players, cols, sorted: 3, first: 20, noun: 'players', detail: p => exposureHtml(p, owner) })}</div>
        <p class="note max-w-2xl">Trade values here are for a 12-team dynasty league. Leagues played on Reality Sports Online have no rosters on this site.</p>`;
}

// An opened row: the teams counted in it. With a manager picked, the other ones: the row itself names theirs
function exposureHtml(p, owner) {
    const teams = (owner === 'ALL' ? p.held : p.teams.filter(t => t.owner !== owner)).sort((a, b) => a.league.localeCompare(b.league));
    return !teams.length ? '<p class="note">No other team has them.</p>' : `
        ${owner === 'ALL' ? '' : '<h3 class="pb-1 pt-1 font-semibold text-white">Other teams</h3>'}
        <ul class="grid gap-x-10 sm:grid-cols-2">${teams.map(t => `
            <li class="flex items-baseline justify-between gap-4 border-t border-line/60 py-2"><span class="min-w-0">${managerLink(t.owner)}</span><span class="min-w-0 text-right">${leagueLink(t.league, { cls: 'text-right text-slate-400 hover:text-accent' })}</span></li>`).join('')}
        </ul>`;
}
