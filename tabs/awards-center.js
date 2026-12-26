// tabs/awards-center.js: the two award pages. Weekly Awards (tab id 'weeklyawards': one week at a time, plus the messages
// to paste into Sleeper) and Annual Awards (tab id 'awardcenter', so old links still work: season awards, the two
// cross-league coach awards and career awards; past winners are in award-history.js). Award builders live in awards.js.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// What's picked on one of the two pages. A season without a finished game has nothing to award: while there are older
// ones it isn't offered, so in the summer both pages open on the last season played
function awardFilters(tab) {
    const league = document.getElementById(`${tab}-league`).value, seasons = document.getElementById(`${tab}-season`);
    const games = buildHubData().games.filter(g => league === 'ALL' || g.league === league);
    if (games.length) [...seasons.options].filter(o => !games.some(g => String(g.season) === o.value)).forEach(o => o.remove());
    const season = Number(seasons.value);
    return { league, season, games: games.filter(g => g.season === season) };
}

// For the note above the cards: what a league has no awards for. benchAward: the page's award that takes a bench
const missingAwards = (league, benchAward) => isHistoryOnly(league) ? 'This league has scores and standings only, so there are no awards for lineups, waivers or trades.'
    : hasNoBench(league) ? `This league has no bench, so it sits out ${benchAward}.` : '';

const noAwardsYet = () => `<div class="col-span-full">${emptyNote('No finished games yet. The first awards come after Week 1.')}</div>`;

// --- PAGE: WEEKLY AWARDS ---

// Every week with games that count. The page opens on the last one with awards
function populateAwardWeeks() {
    const sel = document.getElementById('weeklyawards-week');
    if (!sel) return;
    const { games } = awardFilters('weeklyawards'), weeks = [...new Set(games.map(g => g.weekNum))].sort((a, b) => a - b);
    sel.innerHTML = '';
    weeks.forEach(w => sel.appendChild(new Option(`Week ${w}`, w)));
    const withAwards = weeks.filter(w => games.some(g => g.weekNum === w && enoughForAwards(games.filter(x => x.weekNum === w && x.league === g.league))));
    if (weeks.length) sel.value = String((withAwards.length ? withAwards : weeks).pop());
}

function onWeeklyAwardsLeagueChange() {
    populateSeasonSelect('weeklyawards-season', 'weeklyawards-league', false);
    onWeeklyAwardsSeasonChange();
}

function onWeeklyAwardsSeasonChange() {
    populateAwardWeeks();
    renderWeeklyAwardsTab();
}

function stepAwardWeek(by) {
    document.getElementById('weeklyawards-week').selectedIndex += by;
    renderWeeklyAwardsTab();
}

function renderWeeklyAwardsTab() {
    const { league, season, games } = awardFilters('weeklyawards'), sel = document.getElementById('weeklyawards-week'), week = Number(sel.value);
    document.getElementById('weekly-awards-title').textContent = week ? `Week ${week}, ${season}` : `${season} season`;
    document.getElementById('weekly-awards-note').textContent = week ? weeklyAwardsNote(league, season, week, games.filter(g => g.weekNum === week)) : '';
    document.getElementById('weekly-awards-prev').disabled = sel.selectedIndex < 1;
    document.getElementById('weekly-awards-next').disabled = sel.selectedIndex === sel.options.length - 1;
    document.getElementById('weekly-awards-grid').innerHTML = week ? weeklyAwardCards(league, season, week).join('') : noAwardsYet();
    renderSleeperPosts(league, season, week);
    if (currentActiveTab === 'weeklyawards') updateUrlParams();
}

function weeklyAwardsNote(league, season, week, games) {
    const leagues = new Set(games.map(g => g.league)).size;
    const next = matchupGames.some(g => Number(g.season) === season && g.week === week + 1 && !isFinal(g) && (league === 'ALL' || g.league === league));
    const consolation = buildHubData().uncounted.games.some(g => g.season === season && g.weekNum === week && (league === 'ALL' || g.league === league));
    return [
        `${plural(games.length, 'game')}${leagues > 1 ? ` in ${leagues} leagues` : ''}.`,
        consolation ? 'Consolation games don\'t count.' : '',
        missingAwards(league, 'Perfect Lineup'),
        next ? `Week ${week + 1} follows once its games are final.` : ''
    ].filter(Boolean).join(' ');
}

// --- PAGE: ANNUAL AWARDS (season, cross-league coach and career) ---
function onAwardsLeagueChange() {
    populateSeasonSelect('awardcenter-season', 'awardcenter-league', false);
    renderAwardsCenter();
}

function renderAwardsCenter() {
    const { league, season, games } = awardFilters('awardcenter');
    const running = Object.values(buildHubData().seasons).some(st => st.season === season && !st.complete && (league === 'ALL' || st.league === league));
    document.getElementById('annual-awards-title').textContent = `${season} season awards`;
    document.getElementById('annual-awards-note').textContent = [
        !games.length ? '' : `${running ? 'The season isn\'t over, so most of these show who leads so far.' : 'The season is over, so these are final.'} Consolation games and bye weeks never count.`,
        missingAwards(league, 'Coach of the Year')
    ].filter(Boolean).join(' ');
    document.getElementById('annual-awards-grid').innerHTML = games.length ? annualAwardCards(league, season).join('') : noAwardsYet();
    renderOverallCoach(season);
    renderAwardHistory();
    document.getElementById('career-awards-grid').innerHTML = moreList('career-awards', careerAwardCards(league), html => html, {
        first: window.innerWidth < 768 ? 4 : 20, noun: 'career awards', cls: 'grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4 xl:grid-cols-3 stacked:sm:grid-cols-2'
    });
    if (currentActiveTab === 'awardcenter') updateUrlParams();
}

// Overall Best Coach and Regular Season Coach: the season's standings, every past winner and how the score works
function renderOverallCoach(season) {
    renderCoachSection('overall-coach', season, 'overall');
    renderCoachSection('regular-coach', season, 'regular');
}

const COACH_SECTION_TEXT = {
    overall: 'One winner a season across every league, from the standings, points, playoffs and titles.',
    regular: 'The same race for the regular season only, from the standings and points.'
};

function renderCoachSection(boxId, season, mode) {
    const S = overallCoachStandings(season, mode), M = OVERALL_COACH_MODES[mode], one = n => n.toFixed(1);
    // Every part of the score is a column where there's room, and in the opened row otherwise
    const part = (label, key, max) => ({ label, full: `${label}, up to ${max}`, num: true, from: 'sm', value: r => r[key], html: r => one(r[key]) });
    const waiting = S.waiting.length < S.leagues ? S.waiting : []; // while every league still plays, "Race so far" says it
    document.getElementById(boxId).innerHTML = `
        <div>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                <h2 class="section-title">${M.title}, ${season}</h2>
                ${S.complete ? '<span class="tag tag-gold">Final</span>' : '<span class="tag">Race so far</span>'}
            </div>
            <p class="section-sub">${COACH_SECTION_TEXT[mode]} Open a row to see how the score adds up.${S.complete ? '' : ` ${M.when}.`}</p>
            ${waiting.length ? `<p class="section-sub">Waiting for ${mode === 'regular' ? 'the end of the regular season' : 'a champion'} in ${escHtml(nameList(waiting))}.</p>` : ''}
        </div>
        ${S.rows.length ? `<div class="card overflow-hidden">${dataTable({
            id: boxId, rows: S.rows, rank: true, first: 5, noun: 'coaches', detail: r => coachScoreHtml(r, season, M.weights),
            cols: [
                { label: 'Coach', html: (r, i) => `${S.complete && !i ? `<span aria-hidden="true">${M.icon}</span> ` : ''}${managerLink(r.owner)}<span class="note block">${detailHtml(overallCoachDetail(r, mode))}</span>` },
                part('Standings', 'record', M.weights.record), part('Points', 'points', M.weights.points),
                ...(mode === 'regular' ? [] : [
                    part('Playoffs', 'playoffs', M.weights.playoffs),
                    { label: 'Titles', full: `Titles, ${M.weights.title} each`, num: true, from: 'sm', value: r => r.titles, html: r => r.titles ? `+${r.titleBonus}` : '–' }
                ]),
                { label: 'Score', num: true, value: r => r.score, html: r => `<span class="font-semibold text-white">${one(r.score)}</span>` }
            ]
        })}</div>` : emptyNote(`Nobody played in ${leagueWord(S.minLeagues)} in ${season}.`)}
        ${pastCoachesHtml(boxId, mode)}
        ${expander('How the score works', coachFormulaHtml(mode))}`;
}

// The opened row: what every league added, up to the final score
function coachScoreHtml(r, season, W) {
    const n = r.leagues.length, average = r.record + r.points + r.playoffs;
    const line = (label, value, cls = '') => `<p class="flex justify-between gap-4 pt-2 ${cls}"><span>${label}</span><span class="tabular-nums">${value}</span></p>`;
    return `
        <p class="eyebrow pb-1 pt-3 sm:pt-1">League by league, up to ${W.record + W.points + W.playoffs} points each</p>
        <ul class="divided">${r.leagues.map(x => {
            const finish = x.champ ? 'champion' : x.runner ? 'runner-up'
                : regularSeasonDone(seasonOf(x.league, season)) ? `${x.po ? 'made' : 'missed'} the playoffs` : `${x.po ? 'in' : 'not in'} a playoff spot now`;
            return `
            <li class="flex items-baseline justify-between gap-4 py-2">
                <div class="min-w-0">
                    <p>${teamLink(x.league, season, r.owner, { label: escHtml(x.league) })}</p>
                    <p class="note">${ordinalSuffix(x.seed)} of ${x.n} in the standings, ${ordinalSuffix(x.pfRank)} in points${W.playoffs ? `, ${finish}` : ''}</p>
                </div>
                <span class="tabular-nums">${(x.record + x.points + x.playoffs).toFixed(1)}</span>
            </li>`;
        }).join('')}</ul>
        <div class="border-t border-line">
            ${r.titles ? line(n > 1 ? `Average of ${n} leagues` : 'The league', average.toFixed(1)) + line(plural(r.titles, 'title'), `+${r.titleBonus}`) : ''}
            ${line(`Score${n > 1 && !r.titles ? `, the average of ${n} leagues` : ''}`, r.score.toFixed(1), 'font-semibold text-white')}
        </div>`;
}

function pastCoachesHtml(boxId, mode) {
    const winners = overallCoachWinners(mode);
    return winners.length ? expander('Past winners', `<ul class="divided">${winners.map(({ season, row, runnerUp }) => `
        <li class="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <button type="button" onclick="showAwardSeason(${season}, '${boxId}')" class="name-link w-11 shrink-0 tabular-nums">${season}</button>
            <div class="min-w-0 flex-1">
                <p>${managerLink(row.owner)}</p>
                <p class="note">${detailHtml(overallCoachDetail(row, mode))}${runnerUp ? `. Runner-up: ${escHtml(runnerUp.owner)}, ${runnerUp.score.toFixed(1)}` : ''}</p>
            </div>
            <span class="font-semibold tabular-nums text-white">${row.score.toFixed(1)}</span>
        </li>`).join('')}</ul>`) : '';
}

function coachFormulaHtml(mode) {
    const W = OVERALL_COACH_MODES[mode].weights, regular = mode === 'regular';
    return `
        <p>Every league a manager plays in is worth up to ${W.record + W.points + W.playoffs} points:</p>
        <ul class="list-disc space-y-1 pl-5">
            <li><strong>Standings, up to ${W.record}.</strong> First place in the regular season gets all ${W.record}, last place none, and the places between are spread evenly. That way every league counts the same, whatever its size.</li>
            <li><strong>Points, up to ${W.points}.</strong> The same, by points scored in the regular season.</li>
            ${regular ? '' : `<li><strong>Playoffs, ${W.playoffs}.</strong> For making them.</li>`}
        </ul>
        <p>The score is the average over all their leagues${regular ? '' : `, plus ${W.title} for every title`}. ${regular ? 'A tie goes' : 'A tie goes to more titles, then'} to more playoff trips, then to the better combined record.</p>
        <p>It takes ${leagueWord(OVERALL_COACH_MIN_LEAGUES)} in a season to be ranked. From 2015 to 2017, with fewer leagues around, one was enough.</p>
        <p>The league picked at the top of the page doesn't matter here, and this isn't Coach of the Year: that one is about lineups in a single league.</p>`;
}

// A year among the past winners shows that season on this page
function showAwardSeason(season, boxId) {
    if (!pickOption('awardcenter-season', String(season))) { // the picked league didn't play that year
        document.getElementById('awardcenter-league').value = 'ALL';
        populateSeasonSelect('awardcenter-season', 'awardcenter-league', false);
        pickOption('awardcenter-season', String(season));
    }
    renderAwardsCenter();
    spotlight(document.getElementById(boxId));
}
