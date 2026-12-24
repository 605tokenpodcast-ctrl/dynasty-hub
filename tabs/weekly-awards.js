// tabs/weekly-awards.js: High Scores & Bench page: the biggest weeks of the season, and the points left on the bench.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

const BENCHED_PLAYERS = 25;

// The finished weeks of the newest season with lineups: { season, weeks }, weeks being a list of teams per league and week.
// Each team is its lineup, plus starter and benched (the best player on either side of it) and res ('' without a game).
function seasonWeeks(league) {
    const { lineups, games } = buildHubData(), picked = lineups.filter(l => league === 'ALL' || l.league === league);
    const season = picked.reduce((newest, l) => Math.max(newest, l.season), 0), key = (lg, week, owner = '') => `${lg}||${week}||${owner}`;
    const results = new Map(gameSides(games.filter(g => g.season === season)).map(x => [key(x.g.league, x.g.weekNum, x.owner), x.res]));
    const top = list => list.reduce((best, p) => !best || p.pts > best.pts ? p : best, null), weeks = {}, size = {};
    picked.filter(l => l.season === season).forEach(l => {
        const k = key(l.league, l.weekNum), list = weeks[k] = weeks[k] || [];
        list.push({ ...l, starter: top(l.starters), benched: top(l.bench), res: results.get(key(l.league, l.weekNum, l.owner)) || '' });
        size[l.league] = Math.max(size[l.league] || 0, list.length);
    });
    return { season, weeks: Object.values(weeks).filter(list => list.length >= size[list[0].league] * 0.75) }; // less is a week still being played
}

function renderWeeklyAwards() {
    const league = document.getElementById('awards-league-filter').value, all = league === 'ALL', { season, weeks } = seasonWeeks(league);
    const box = document.getElementById('high-scores');
    if (!weeks.length) {
        const kickoff = nflDate(Number(latestSeason()), 'kickoff').ts;
        box.innerHTML = emptyNote(`No finished weeks yet.${kickoff > Date.now() ? ` The season starts ${shortDate(kickoff)}.` : ''}`);
        return;
    }
    document.getElementById('high-scores-season').textContent = season;
    const rows = weekRows(weeks, all), [best] = rows.map(r => r.teams[0]).sort((a, b) => b.score - a.score);
    const benched = weeks.flat().filter(t => t.benched && t.benched.pts > 0).sort((a, b) => b.benched.pts - a.benched.pts);
    const managers = benchTotals(benched), [worst] = benched, [most] = managers, leagues = most ? new Set(most.weeks.map(t => t.league)).size : 0;
    box.innerHTML = `
        <div class="grid grid-cols-1 gap-3 md:grid-cols-3 md:gap-4">
            ${statTile('Highest score', teamGameLink(best, best.score), `${managerLink(best.owner)} ${teamWeek(best, all)}`)}
            ${worst ? statTile('Best player left on the bench', teamGameLink(worst, worst.benched.pts), `${lineupPlayer(worst.benched)}, benched by ${managerLink(worst.owner)} ${teamWeek(worst, all)}`) : ''}
            ${most ? statTile('Most points left on the bench', oneDecimal(most.total), `${managerLink(most.owner)}, adding up the best benched player of each week${leagues > 1 ? ` in ${leagues} leagues` : ''}`) : ''}
        </div>
        ${weekTopsHtml(rows, all)}
        ${worst ? benchHtml(benched, managers, league) : ''}
        <p>${pageLink('weeklyawards', 'Awards week by week')}</p>`;
}

const oneDecimal = n => n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const teamWeek = (t, all) => `in ${escHtml(`${all ? `${t.league}, ` : ''}${weekText(t)}`)}`;
const teamGameLink = (t, points) => t.res ? gameLink(t.league, t.season, t.weekNum, t.owner, points.toFixed(2)) : points.toFixed(2); // no link in a week off
const lineupPlayer = p => `${playerLink(p.name)} (${escHtml(p.pos)})`;

// A line in an opened row: a name with a note on the left, points that open the game and its result on the right
const teamLine = (t, points, name, note) => `
    <div class="flex items-start justify-between gap-3 py-2">
        <div class="min-w-0"><p class="break-words">${name}</p><p class="note">${note}</p></div>
        <span class="flex shrink-0 items-center gap-2 tabular-nums">${teamGameLink(t, points)}${t.res ? resultTag(t.res) : ''}</span>
    </div>`;

// --- High scores ---

// Newest week first: [{ week, teams }], teams being the top team of every league, or every team of the league that is picked
function weekRows(weeks, all) {
    const rows = {};
    weeks.forEach(list => {
        const teams = [...list].sort((a, b) => b.score - a.score), { weekNum } = teams[0];
        (rows[weekNum] = rows[weekNum] || []).push(...(all ? teams.slice(0, 1) : teams));
    });
    return Object.keys(rows).map(Number).sort((a, b) => b - a).map(week => ({ week, teams: rows[week].sort((a, b) => b.score - a.score) }));
}

function weekTopsHtml(rows, all) {
    const starter = t => t.starter ? `${lineupPlayer(t.starter)}, ${t.starter.pts.toFixed(2)}` : '–';
    return `
        <section class="space-y-4">
            <div>
                <h2 class="section-title">Top score of each week</h2>
                <p class="section-sub">${all ? 'The best score in any league. Open a week for the top score of every league.' : 'Open a week for every score in the league.'}</p>
            </div>
            <div class="card overflow-hidden">${dataTable({
                id: 'week-tops', rows, first: 8, noun: 'weeks', sorted: 0, cols: [
                    { label: 'Week', value: r => r.week, html: r => r.week },
                    { label: 'Manager', html: ({ teams: [t] }) => {
                        const note = [all && t.league, !t.res && 'no game that week'].filter(Boolean).join(', ');
                        return `${managerLink(t.owner)}${note ? `<span class="note block">${escHtml(note)}</span>` : ''}`;
                    } },
                    { label: 'Best starter', from: 'md', fold: false, html: ({ teams: [t] }) => starter(t) },
                    { label: 'Score', num: true, value: r => r.teams[0].score, html: ({ teams: [t] }) => `<span class="font-semibold">${teamGameLink(t, t.score)}</span>` }
                ],
                detail: r => `<div class="divided">${r.teams.map(t => teamLine(t, t.score, `${managerLink(t.owner)}${all ? ` in ${leagueLink(t.league)}` : ''}`,
                    `Best starter: ${starter(t)}${t.res ? '' : '. No game that week.'}`)).join('')}</div>`
            })}</div>
        </section>`;
}

// --- The bench ---

// The best benched player of every week added up for each manager, most first: [{ owner, weeks, total, average, more }].
// more: what the best possible lineups would have added
function benchTotals(benched) {
    const by = {};
    benched.forEach(t => { (by[t.owner] = by[t.owner] || []).push(t); });
    return Object.entries(by).map(([owner, weeks]) => {
        const total = weeks.reduce((sum, t) => sum + t.benched.pts, 0);
        return { owner, weeks, total, average: total / weeks.length, more: weeks.reduce((sum, t) => sum + t.optimal - t.score, 0) };
    }).sort((a, b) => b.total - a.total);
}

function benchHtml(benched, managers, league) {
    const all = league === 'ALL', noBench = noBenchLeagues().join(' and ');
    return `
        <section id="bench-points" class="space-y-4 rounded-xl">
            <div>
                <h2 class="section-title">Points left on the bench</h2>
                <p class="section-sub">${hasNoBench(league) ? `${escHtml(league)} has no bench, but now and then a player on a roster is left out of its lineup.` : 'For each team and week, this counts the one benched player who scored the most, win or lose.'}</p>
            </div>
            <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
                <div class="card overflow-hidden">
                    <h3 class="card-title p-4 pb-2">Biggest single weeks</h3>
                    ${dataTable({
                        id: 'bench-players', rows: benched.slice(0, BENCHED_PLAYERS), first: 8, noun: 'players', cols: [
                            { label: 'Player', html: t => `${lineupPlayer(t.benched)}<span class="note block">${managerLink(t.owner)} ${teamWeek(t, all)}</span>` },
                            { label: 'Result', html: t => t.res ? resultTag(t.res) : '–' },
                            { label: 'Points', num: true, html: t => `<span class="font-semibold">${teamGameLink(t, t.benched.pts)}</span>` }
                        ]
                    })}
                </div>
                <div class="card overflow-hidden">
                    <h3 class="card-title p-4 pb-2">The whole season, by manager</h3>
                    ${dataTable({
                        id: 'bench-managers', rank: true, rows: managers, first: 8, noun: 'managers', sorted: 2, cols: [
                            { label: 'Manager', html: m => managerLink(m.owner) },
                            { label: 'Average', full: 'Average per team and week', num: true, value: m => m.average, html: m => m.average.toFixed(1) },
                            { label: 'Total', num: true, value: m => m.total, html: m => `<span class="font-semibold">${oneDecimal(m.total)}</span>` }
                        ],
                        detail: m => `
                            <div class="divided">${m.weeks.slice(0, 5).map(t => teamLine(t, t.benched.pts, lineupPlayer(t.benched), escHtml(`${all ? `${t.league}, ` : ''}${weekText(t)}`))).join('')}</div>
                            <p class="note mt-2">With the best possible lineup every week, they would have scored ${oneDecimal(m.more)} points more.</p>`
                    })}
                </div>
            </div>
            ${expander('What counts here', `
                <p>Every finished week counts, consolation games included. A benched player counts even when there was no spot for them in the lineup.</p>
                ${all ? `<p>The total covers every league a manager plays in, so it grows with the number of teams. The average per team and week is the fairer comparison.</p>
                <p>The RSO leagues are missing because their lineups aren't saved.${noBench ? ` ${escHtml(noBench)} has no bench, so it only adds the odd player who was left out of a lineup.` : ''}</p>` : ''}`)}
        </section>`;
}
