// tabs/playoff-odds.js: the Playoff Odds page. While the regular season is on: every team's chances. After it: who is left, or
// who won, and the bracket. Then the title race (tabs/title-race.js). The simulation (simulateLeague, playoffSimCache) is in
// matchups.js, because Matchups, Power Rankings and the draft order use it too.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

function initPlayoffsTab() {
    const sel = document.getElementById('playoffs-league'), season = matchupCurrentSeason(), before = sel.value || chatStore('playoffsLeague');
    const leagues = [...new Set(matchupGames.filter(g => g.season === season).map(g => g.league))].filter(lg => !isAwardExcluded(lg) && !isHistoryOnly(lg));
    sel.replaceChildren(...leagues.map(lg => new Option(lg, lg)));
    pickOption('playoffs-league', before);
    document.getElementById('playoffs-help').innerHTML = expander('How the odds work', `
        <p>Every game that is left is played ${PLAYOFF_SIMS.toLocaleString()} times. Each time, a team scores around its average this season, with the ups and downs it has shown so far. Early on every average is pulled toward the league's, so one big week doesn't decide everything. Teams with the same record are ranked by points.</p>
        <p><strong class="text-white">Clinched</strong> and <strong class="text-white">out</strong> mean that almost all of the ${PLAYOFF_SIMS.toLocaleString()} ended that way. That isn't a mathematical guarantee.</p>
        <p>The title race plays the rest of the season ${RACE_SIMS.toLocaleString()} times for each week, from the scores up to then and the real schedule and bracket after it. Everyone starts equal. None of the odds know about injuries, trades or lineups.</p>`);
}

// Simulates the picked league again, with new random numbers
function rerunPlayoffOdds() {
    const league = document.getElementById('playoffs-league').value;
    delete playoffSimCache[league];
    delete (buildHubData().races || {})[`${league}||${matchupCurrentSeason()}`]; // its newest week comes from this simulation
    renderPlayoffOdds();
}

function renderPlayoffOdds() {
    if (!matchupGames) return;
    const league = document.getElementById('playoffs-league').value, season = fillRaceSeasons(league);
    const sim = season === matchupCurrentSeason() ? simulateLeague(league) : null, st = seasonOf(league, season);
    chatStore('playoffsLeague', league);
    if (currentActiveTab === 'playoffs') updateUrlParams();
    document.getElementById('playoffs-now').innerHTML = sim ? playoffTableHtml(sim)
        : st && (st.complete || st.bracket.alive.length === 1) ? champSeasonHtml(st) : st && regularSeasonDone(st) ? playoffsLeftHtml(st) : noOddsHtml(league, season);
    if (sim) drawPlayoffLine(sim);
    renderTitleRace(league, season);
}

// The seasons of the league on screen: the one a link asked for, or the one picked before, when the league has it
function fillRaceSeasons(league) {
    const sel = document.getElementById('race-season'), keep = race.want || sel.value;
    race.want = '';
    sel.replaceChildren(...[...new Set(matchupGames.filter(g => g.league === league).map(g => g.season))].sort().reverse().map(s => new Option(s, s)));
    pickOption('race-season', keep);
    return sel.value;
}

// Fleaflicker leagues have no games here beyond the week being played
const noOddsHtml = (league, season) => `
    <div>
        <h2 class="section-title">No odds yet</h2>
        <p class="section-sub">The site only knows this league's games up to the week being played, so the rest of its season can't be simulated. The odds start with the playoffs in Week ${playoffStartWeek(league, season)}. Until then, the standings show who would make it. Pick an earlier season to see how that race went.</p>
    </div>
    <p>${leagueLink(league, { label: `Standings${icon('arrow-right')}`, cls: 'link-row' })}</p>`;

// --- The regular season ---

function playoffTableHtml(sim) {
    const { nextWeek, playoffTeams, byes, cfg, rows } = sim;
    const status = r => r.playoff >= 0.9995 ? '<span class="tag tag-good">Clinched</span>' : r.playoff === 0 ? '<span class="tag tag-bad">Out</span>' : '';
    const wide = (label, full, value, html) => ({ label, full, num: true, from: 'lg', fold: false, value, html }); // playoffRowHtml has these on smaller screens
    return `
        <div class="section-head">
            <div>
                <h2 class="section-title">${nextWeek > 1 ? `After Week ${nextWeek - 1}` : 'Before Week 1'}</h2>
                <p class="section-sub">The top ${playoffTeams} make the playoffs in Week ${cfg.start}${byes ? `, and ${byes > 1 ? `the top ${byes} get` : 'first place gets'} a bye` : ''}. ${nextWeek > 1 ? '' : 'Nobody has played yet, so only the schedule makes a difference. '}Open a team for what this week means and where it could finish.</p>
            </div>
            <button type="button" id="playoffs-rerun" onclick="rerunPlayoffOdds()" class="btn btn-sm">${icon('refresh')}Simulate again</button>
        </div>
        <div class="card overflow-hidden">${dataTable({
            id: 'playoff-odds', rows, rank: true, sorted: 3, detail: r => playoffRowHtml(sim, r), cols: [
                { label: 'Team', asc: true, value: r => r.owner, html: r => `<span class="flex flex-wrap items-center gap-x-2 gap-y-0.5"><span class="basis-full sm:basis-auto">${managerLink(r.owner)}</span><span class="note sm:hidden">${r.rec}</span>${status(r)}</span>` },
                { label: 'Record', num: true, from: 'sm', fold: false, html: r => r.rec },
                wide('Proj. wins', 'Projected wins', r => r.projWins, r => r.projWins.toFixed(1)),
                { label: 'Playoffs', num: true, value: r => r.playoff, html: r => `<div class="ml-auto w-14 sm:w-20"><span class="font-semibold text-white">${pct(r.playoff)}</span>${meter(r.playoff)}</div>` },
                { label: 'Title', full: 'Wins the title', num: true, value: r => r.champ, html: r => pct(r.champ) },
                ...(byes ? [wide('Bye', 'First-round bye', r => r.bye, r => pct(r.bye))] : []),
                wide('1st', 'Finishes 1st', r => r.top, r => pct(r.top)),
                wide('Last', 'Finishes last', r => r.last, r => pct(r.last))
            ]
        })}</div>`;
}

// Below the last team that would make it, as long as the best odds are on top
function drawPlayoffLine({ nextWeek, playoffTeams, n }) {
    const row = nextWeek > 1 && playoffTeams < n && !uiTables['playoff-odds'].tapped && document.querySelector(`[data-table="playoff-odds"] tr[data-row="${playoffTeams - 1}"]`);
    if (row) row.insertAdjacentHTML('afterend', `<tr><td colspan="${row.cells.length}" class="!py-1 bg-well text-center !text-xs !text-slate-400">Playoff line</td></tr>`);
}

// The opened row: this week, and every place it could finish in
function playoffRowHtml(sim, r) {
    const { nextWeek, playoffTeams, byes } = sim, team = bareTeamName(r.team), high = Math.max(...r.seeds);
    const settled = r.playoff >= 0.9995 || r.playoff <= 0.0005, news = settled ? r.scenario : r.clinch;
    const facts = [
        !settled && r.ifW !== null && [`Playoffs with a win in Week ${nextWeek}`, pct(r.ifW)],
        !settled && r.ifL !== null && ['Playoffs with a loss', pct(r.ifL)],
        ['Projected wins', r.projWins.toFixed(1), 'lg:hidden'],
        byes && ['First-round bye', pct(r.bye), 'lg:hidden'],
        ['Finishes 1st', pct(r.top), 'lg:hidden'],
        ['Finishes last', pct(r.last), 'lg:hidden'],
        ['Average finish', r.seeds.reduce((sum, p, i) => sum + p * (i + 1), 0).toFixed(1)],
        ['Points so far', r.pf.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })],
        r.sos !== null && [`Average score of the ${plural(r.left, 'opponent')} left`, r.sos.toFixed(1)],
        team !== r.owner && ['Team name', escHtml(team)]
    ].filter(Boolean);
    return `
        <div class="grid gap-x-10 gap-y-5 pt-1 md:grid-cols-2">
            <div>
                ${news ? `<p class="pb-2 text-slate-100">${escHtml(news)}</p>` : ''}
                <dl>${facts.map(([label, value, cls = '']) => `<div class="${cls} flex items-baseline justify-between gap-4 py-1"><dt class="text-slate-400">${label}</dt><dd class="text-right tabular-nums text-slate-100">${value}</dd></div>`).join('')}</dl>
            </div>
            <div>
                <p class="note">Chance of each place in the final standings. Blue places make the playoffs.</p>
                <div class="mt-3 grid auto-cols-fr grid-flow-col items-end gap-x-1 text-center text-[0.6875rem] tabular-nums">${r.seeds.map((p, i) => `
                    <div>
                        <p class="text-slate-300">${p < 0.005 ? '' : pct(p)}</p>
                        <p class="mx-auto mt-1 max-w-[1.5rem] rounded-t ${i < playoffTeams ? 'bg-accent' : 'bg-slate-500'}" style="height:${(4 * p / high).toFixed(2)}rem"></p>
                        <p class="border-t border-slate-500 pt-1 text-slate-400">${i + 1}</p>
                    </div>`).join('')}</div>
            </div>
        </div>`;
}

// --- The playoffs ---

function playoffsLeftHtml(st) {
    const { alive } = st.bracket, [game] = homeGames(st);
    return `
        <div>
            <h2 class="section-title">${alive.length} teams left</h2>
            <p class="section-sub">${game ? `Next: the ${roundWords(playoffRoundName(alive.length))} in Week ${game.week}.` : 'The next games aren\'t set yet.'}</p>
        </div>
        <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-3 stacked:grid-cols-1">
            <div class="card">
                <h3 class="card-title px-4 pt-4 sm:px-5">Title odds</h3>
                <ul id="title-odds" class="divided mt-1">${titleOddsHtml(st)}</ul>
            </div>
            <div class="card card-pad lg:col-span-2 stacked:col-span-1">${bracketHtml(st)}</div>
        </div>`;
}

// The teams that can still win it. odds: from the title race, which comes in a moment after the rest of the page
function titleOddsHtml(st, odds) {
    const { field, alive } = st.bracket;
    return field.filter(o => alive.includes(o)).sort((a, b) => odds ? odds(b) - odds(a) : 0).map(o => `
        <li class="flex items-center gap-4 px-4 py-3 sm:px-5">
            <div class="min-w-0 flex-1">
                <p class="break-words">${managerLink(o)}</p>
                <p class="note">${ordinalSuffix(field.indexOf(o) + 1)} seed, ${recordHtml(st.teams[o])}</p>
            </div>
            <div class="w-20 shrink-0 text-right">
                <p class="mb-1.5 font-display text-2xl font-bold leading-none tabular-nums text-white">${odds ? pct(odds(o)) : '–'}</p>${meter(odds ? odds(o) : 0)}
            </div>
        </li>`).join('');
}

// The final of a season, once it's played (also for the champions on the offseason Home page)
function titleGame(st) {
    const last = st.bracket.rounds[st.bracket.rounds.length - 1];
    return last && last.name === 'Championship' ? last.games[0] : null;
}

function champSeasonHtml(st) {
    const { field, rounds, alive } = st.bracket, { season, champ = alive[0] } = st, final = titleGame(st);
    const seed = field.includes(champ) ? `The ${ordinalSuffix(field.indexOf(champ) + 1)} seed at ${recordHtml(st.teams[champ])}, they` : 'They';
    return `
        <div>
            <h2 class="section-title">${escHtml(champ)} won the ${season} title</h2>
            ${final ? `<p class="section-sub">${seed} beat ${escHtml(final.t1 === champ ? final.t2 : final.t1)} <span class="whitespace-nowrap">${Math.max(final.s1, final.s2).toFixed(2)} – ${Math.min(final.s1, final.s2).toFixed(2)}</span> in the final.</p>` : ''}
        </div>
        ${rounds.length ? `<div class="card card-pad">${bracketHtml(st)}</div>` : ''}
        <p>${seasonLink(st.league, season, { label: `The full ${season} season review${icon('arrow-right')}`, cls: 'link-row' })}</p>`;
}

// One column per round (one after the other on a phone): results, the games being played, and what comes after them
function bracketHtml(st) {
    const { league, season } = st, { field, rounds, alive, third } = st.bracket, seed = o => field.indexOf(o) + 1;
    const result = g => [[g.t1, g.s1, g.s2], [g.t2, g.s2, g.s1]].map(([o, score, other]) => ({ o, on: score >= other, right: gameLink(league, season, g.weekNum, o, score.toFixed(2), { cls: 'underline decoration-slate-500/60 decoration-dotted underline-offset-4 hover:text-accent' }) }));
    const columns = rounds.map(r => ({ name: r.name, week: r.week, games: r.games.map(result) }));
    const open = st.complete ? [] : homeGames(st), at = week => columns.find(c => c.week === week) || columns[columns.push({ name: playoffRoundName(alive.length), week, games: [] }) - 1];
    open.forEach(g => at(g.week).games.push(matchupView(g).sides.map(s => ({ o: s.owner, on: true, right: s.odds === undefined ? '' : pct(s.odds) }))));
    for (let left = alive.length - open.length; left > 1; left = Math.ceil(left / 2)) columns.push({ name: playoffRoundName(left), week: columns.length ? columns[columns.length - 1].week + 1 : playoffStartWeek(league, season), games: [] });
    // Each game stands next to the one it leads to
    [...columns].reverse().reduce((order, c) => {
        const place = game => Math.min(...game.map(s => order.includes(s.o) ? order.indexOf(s.o) : order.length + seed(s.o)));
        c.games.forEach(game => game.sort((a, b) => seed(a.o) - seed(b.o)));
        return c.games.sort((a, b) => place(a) - place(b)).flat().map(s => s.o);
    }, []);
    const byes = columns.length ? field.filter(o => !columns[0].games.flat().some(s => s.o === o)) : [];
    const box = game => `
        <div class="well divided">${game.map(s => `
            <p class="flex items-center gap-2 px-3 py-2 text-sm">
                <span class="w-3 shrink-0 text-xs tabular-nums text-slate-400">${seed(s.o)}</span>
                <span class="min-w-0 flex-1 break-words">${managerLink(s.o, { cls: s.on ? 'name-link' : 'name-link font-normal text-slate-400' })}</span>
                <span class="shrink-0 tabular-nums ${s.on ? 'font-semibold text-white' : 'text-slate-400'}">${s.right}</span>
            </p>`).join('')}</div>`;
    const heading = (name, week) => `<p class="eyebrow first-letter:uppercase">${name}, Week ${week}</p>`;
    return `
        <div class="grid grid-cols-1 gap-5 md:auto-cols-fr md:grid-flow-col md:grid-cols-none">${columns.map((c, i) => `
            <div class="flex flex-col gap-2">
                ${heading(roundWords(c.name), c.week)}
                <div class="flex flex-1 flex-col justify-around gap-2">${c.games.map(box).join('') || '<p class="empty !py-3">To be decided</p>'}</div>
                ${!i && byes.length && c.games.length ? `<p class="note">${byes.length > 1 ? 'Byes' : 'Bye'}: ${nameList(byes.map(o => escHtml(o)))}</p>` : ''}
                ${third && c === columns[columns.length - 1] ? `<div class="space-y-2 pt-2">${heading('3rd place game', third.weekNum)}${box(result(third).sort((a, b) => seed(a.o) - seed(b.o)))}</div>` : ''}
            </div>`).join('')}</div>
        <p class="note mt-4">The number in front of a name is its seed.${open.length ? ' A percentage is the chance to win that game.' : ''}</p>`;
}
