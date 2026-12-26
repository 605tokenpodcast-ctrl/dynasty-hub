// tabs/details.js: what opens in the details panel (openPanel in ui.js) when a name on any page is tapped: a manager, a
// league, one team's season, one game or one trade. managerLink, leagueLink, teamLink, gameLink and tradeLink in ui.js
// make those names.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- Shared pieces ---

const teamRecord = t => fmtRecord(t);
const winShare = t => t.w + t.l + t.t ? (t.w + t.t / 2) / (t.w + t.l + t.t) : 0;

// How a team's season ended, or where it stands: { text, tag } (tag: a class for the label)
function teamFinish(st, owner) {
    const t = st.teams[owner], b = st.bracket;
    if (st.champ === owner) return { text: '🏆 Champion', tag: 'tag-gold' };
    if (st.runner === owner) return { text: '🥈 Runner-up', tag: '' };
    if (st.third === owner) return { text: '🥉 3rd place', tag: '' };
    if (st.sacko === owner) return { text: '💩 Sacko', tag: 'tag-bad' };
    if (!regularSeasonDone(st)) return { text: 'Season under way', tag: '' };
    if (st.complete ? !t.madePlayoffs : !b.field.includes(owner)) return { text: 'Missed the playoffs', tag: '' };
    const lost = b.rounds.find(r => r.out.includes(owner));
    if (!lost) return st.complete ? { text: 'Made the playoffs', tag: '' } : { text: 'Still alive', tag: 'tag-good' };
    return { text: st.third && lost.name === 'Semifinal' ? '4th place' : `Lost in the ${roundWords(lost.name)}`, tag: '' };
}
const finishTag = (st, owner) => { const f = teamFinish(st, owner); return `<span class="tag ${f.tag}">${f.text}</span>`; };

// The newest season of a league that has games
function newestSeason(league) {
    return Object.values(buildHubData().seasons).filter(st => st.league === league && st.ranked.some(t => t.w + t.l + t.t))
        .sort((a, b) => b.season - a.season)[0] || null;
}

const panelSection = (title, body, note = '') => body ? `<section><h3 class="card-title">${title}</h3>${note ? `<p class="note mt-0.5">${note}</p>` : ''}<div class="mt-3">${body}</div></section>` : '';

// Buttons to the pages that say more: [{ label, run }], run being an onclick that can use this.dataset (data)
const panelLinks = (data, links) => `<div class="flex flex-wrap gap-2 border-t border-line pt-5">${links.filter(Boolean).map(([label, run]) =>
    `<button type="button" onclick="${run}"${Object.entries(data).map(([k, v]) => ` data-${k}="${escHtml(v)}"`).join('')} class="btn btn-sm">${label}</button>`).join('')}</div>`;

// --- A manager ---
function openManager(owner) {
    const m = searchIndex().managers[owner];
    if (!m) return;
    const hub = buildHubData(), c = careerStats(owner), last = Math.max(...m.seasons), newest = Math.max(...Object.values(hub.seasons).map(st => st.season));
    const now = Object.values(hub.seasons).filter(st => st.season === last && st.teams[owner]).sort((a, b) => a.league.localeCompare(b.league));
    const tagline = (managerMeta[owner] || {}).tagline;
    openPanel({
        title: owner,
        sub: [tagline ? escHtml(tagline) : '', m.now.size ? `In ${plural(m.now.size, 'league')} now` : `Last played in ${last}`].filter(Boolean).join(' · '),
        body: `
            <div class="grid grid-cols-2 gap-2">
                ${statTile('Titles', c.titles, plural(c.runners, 'runner-up finish', 'runner-up finishes'))}
                ${statTile('All-time record', fmtRecord(c), `${pct1(c.winPct)} in ${plural(c.seasons, 'league season')}`)}
                ${statTile('Playoff trips', c.playoffs, `in ${plural(c.done, 'finished season')}`)}
                ${c.value ? statTile('Team value now', c.value.toLocaleString(), 'players and picks, all leagues') : statTile('Playoff record', `${c.poW}-${c.poL}`, c.sackos ? plural(c.sackos, 'Sacko') : '')}
            </div>
            ${panelSection(`${last} season`, `<div class="well divided">${now.map(st => {
                const t = st.teams[owner];
                return `<div class="flex items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5 text-sm tight:flex-wrap">
                    <div class="min-w-0"><p class="break-words">${teamLink(st.league, st.season, owner, { label: escHtml(st.league) })}</p>
                        <p class="note">${teamRecord(t)}, ${ordinalSuffix(t.seed)} of ${st.ranked.length}</p></div>
                    ${finishTag(st, owner)}
                </div>`;
            }).join('')}</div>`, last === newest ? 'Pick a league to see every week.' : '')}
            ${panelSection('Badges', managerBadgesHtml(owner))}
            ${managerTimelineHtml(owner)}
            ${panelSection('Most common opponents', `<div class="well divided">${rivalList(owner).slice(0, 6).map(r => `
                <div class="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                    ${rivalryLink(owner, r.owner, escHtml(r.owner), { cls: 'name-link' })}
                    <span class="whitespace-nowrap tabular-nums text-slate-300">${fmtRecord(r)}</span>
                </div>`).join('')}</div>`)}
            ${panelLinks({ owner }, [
                m.now.size && ['This week\'s games', 'goToMatchups(this.dataset.owner)'], ['Season Wrapped', 'goToWrapped(this.dataset.owner)'],
                ['Head-to-Head', 'goToRivalry(this.dataset.owner)'], ['Manager card', 'goToManager(this.dataset.owner)']
            ])}`
    });
}

// --- A league ---
function openLeague(league) {
    const st = newestSeason(league);
    if (!st) return openPanel({ title: league, body: emptyNote('A new league. Its standings show up once the first games are played.') });
    const rules = leagueRules(league), history = isHistoryOnly(league), belt = computeTitleBelts()[league];
    const seasons = Object.values(buildHubData().seasons).filter(x => x.league === league).sort((a, b) => b.season - a.season);
    const champs = seasons.filter(x => x.champ);
    openPanel({
        title: league,
        sub: `${rules.type === 'redraft' ? 'Redraft' : 'Dynasty'} league, ${st.ranked.length} teams, since ${seasons[seasons.length - 1].season}${history ? '. Played on Reality Sports Online: scores and standings only' : ''}`,
        body: `
            ${panelSection(`${st.season} standings`, `<div class="card overflow-hidden">${dataTable({
                id: `panel-standings-${league}`, rank: true, rows: st.ranked, cols: [
                    { label: 'Team', html: t => `${teamLink(league, st.season, t.owner)}<span class="note block">${teamFinish(st, t.owner).text}</span>` },
                    { label: 'Record', num: true, html: t => `<span class="whitespace-nowrap">${teamRecord(t)}</span>` },
                    { label: 'Points', num: true, from: 'xs', html: t => Math.round(t.pf).toLocaleString() }
                ]
            })}</div>`, 'Pick a team to see its season week by week.')}
            ${panelSection('Champions', champs.length ? moreList(`panel-champs-${league}`, champs, x => `
                <div class="flex items-center gap-x-3 px-3 py-2.5 text-sm tight:flex-wrap">
                    ${seasonLink(league, x.season, { cls: 'name-link w-11 shrink-0 tabular-nums' })}
                    <span class="min-w-0 flex-1 break-words">${managerLink(x.champ)}</span>
                    <span class="note text-right tight:w-full tight:pl-14 tight:text-left">${x.runner ? `over ${escHtml(x.runner)}` : ''}</span>
                </div>`, { first: 6, noun: 'seasons', cls: 'well divided' }) : '', 'Pick a year for the full season review.')}
            ${belt ? panelSection('Title Belt', `<p class="text-sm text-slate-300">${managerLink(belt.holder.owner)} has held it since ${escHtml(beltWhen(belt.holder.start))}, with ${beltDefenses(belt.holder.defenses)}.</p>`) : ''}
            ${panelLinks({ league }, [
                !history && ['Power Rankings', 'goToLeague(this.dataset.league, \'power\')'], !history && ['Playoff Odds', 'goToLeague(this.dataset.league, \'playoffs\')'],
                ['Season Review', 'openSeasonReview(this.dataset.league)'], !history && ['Drafts', 'goToLeague(this.dataset.league, \'drafts\')'],
                ['Records', 'goToLeague(this.dataset.league, \'records\')']
            ])}`
    });
}

const CONSOLATION_NOTE = 'Consolation game, doesn\'t count';
// What a game is for: "Semifinal", or that it's a consolation game. Nothing in the regular season
const roundNote = (round, counts) => round || !counts ? `<span class="note block">${counts ? escHtml(round) : CONSOLATION_NOTE}</span>` : '';

// --- One team's season, week by week. Its consolation games are listed too, without a result: they count for nothing ---
function openTeam(league, season, owner) {
    const st = seasonOf(league, season), t = st && st.teams[owner];
    if (!t) return;
    const { games: counted, uncounted } = buildHubData();
    const games = [...counted, ...uncounted.games].filter(g => g.league === league && g.season === season && (g.t1 === owner || g.t2 === owner))
        .map(g => g.t1 === owner ? { g, mine: g.s1, theirs: g.s2, opp: g.t2 } : { g, mine: g.s2, theirs: g.s1, opp: g.t1 })
        .sort((a, b) => a.g.weekNum - b.g.weekNum);
    const played = games.filter(x => x.g.weekNum < playoffStartWeek(league, season)).length, counts = g => !uncounted.games.includes(g);
    const pfRank = [...st.ranked].sort((a, b) => b.pf - a.pf).findIndex(x => x.owner === owner) + 1;
    const next = matchupGames.filter(g => g.league === league && Number(g.season) === season && !isFinal(g) && (g.o1 === owner || g.o2 === owner)).sort((a, b) => a.week - b.week)[0];
    openPanel({
        title: owner,
        sub: `${leagueLink(league, { cls: 'link' })} · ${season}`,
        body: `
            <div class="grid grid-cols-2 gap-2">
                ${statTile('Record', teamRecord(t), `${ordinalSuffix(t.seed)} of ${st.ranked.length} teams`)}
                ${statTile('Points per game', played ? (t.pf / played).toFixed(1) : '–', `${pfRank > 1 ? `${ordinalSuffix(pfRank)} most` : 'Most points'} in the league`)}
            </div>
            <div class="flex flex-wrap items-center gap-2">${finishTag(st, owner)}${hasMedianGame(league, season) ? '<span class="note">Records include a second result each week, against the league median.</span>' : ''}</div>
            ${panelSection('Every game', `<div class="card overflow-hidden"><table class="dt"><tbody>
                ${games.map(({ g, mine, theirs, opp }) => `<tr>
                    <td class="w-14 whitespace-nowrap text-slate-400">Wk ${g.weekNum}</td>
                    <td class="[overflow-wrap:anywhere]">${escHtml(opp)}${roundNote(g.round, counts(g))}</td>
                    <td class="num whitespace-nowrap">${gameLink(league, season, g.weekNum, owner, `${mine.toFixed(1)} – ${theirs.toFixed(1)}`)}</td>
                    <td class="w-12 text-right">${counts(g) ? resultTag(mine > theirs ? 'W' : mine < theirs ? 'L' : 'T') : '–'}</td>
                </tr>`).join('')}
                ${next ? `<tr><td class="whitespace-nowrap text-slate-400">Wk ${next.week}</td><td>${escHtml(next.o1 === owner ? next.o2 : next.o1)}${roundNote(matchupRound(next), matchupCounts(next))}</td><td class="num text-slate-400" colspan="2">Up next</td></tr>` : ''}
            </tbody></table></div>`, isHistoryOnly(league) ? 'Pick a score for more on the game.' : 'Pick a score to see both lineups.')}
            ${panelLinks({ owner, league }, [['About ' + escHtml(owner), 'openManager(this.dataset.owner)'], ['Season Review', `openSeasonReview(this.dataset.league, ${season})`]])}`
    });
}

// --- One game, with both lineups. A consolation game opens too, and says that it doesn't count ---
function openGame(league, season, week, owner) {
    const { games, lineups, uncounted } = buildHubData(), at = x => x.league === league && x.season === season && x.weekNum === week;
    const mine = x => at(x) && (x.t1 === owner || x.t2 === owner), counted = games.find(mine), g = counted || uncounted.games.find(mine);
    if (!g) return;
    const sides = [{ owner: g.t1, score: g.s1, other: g.s2 }, { owner: g.t2, score: g.s2, other: g.s1 }];
    if (g.t2 === owner) sides.reverse();
    sides.forEach(s => { s.lineup = (counted ? lineups : uncounted.lineups).find(l => at(l) && l.owner === s.owner); });
    const [a, b] = sides, series = seriesSummary(pairGames(a.owner, b.owner));
    const players = list => list.map(p => `
        <li class="flex items-start gap-1.5 py-1.5 text-[0.8125rem] tight:gap-1">
            <span class="w-7 shrink-0 tight:w-6 text-xs leading-5 text-slate-400">${escHtml(p.pos)}</span>
            <span class="min-w-0 flex-1 break-words">${playerLink(p.name, { cls: 'text-left text-slate-200 hover:text-accent' })}</span>
            <span class="tabular-nums text-slate-300">${p.pts.toFixed(1)}</span>
        </li>`).join('');
    const column = s => !s.lineup ? '<p class="note">No lineup saved.</p>' : `
        <ul class="divide-y divide-line/60">${players(s.lineup.starters)}</ul>
        ${s.lineup.bench.length ? `<details class="fold mt-2"><summary>Bench</summary><ul class="divide-y divide-line/60">${players(s.lineup.bench)}</ul></details>` : ''}`;
    const left = s => s.lineup && s.lineup.optimal > s.score + 0.005 ? `${(s.lineup.optimal - s.score).toFixed(1)} left on the bench` : s.lineup && s.lineup.bench.length ? 'The best possible lineup' : '';
    openPanel({
        title: `${a.owner} vs ${b.owner}`,
        sub: `${leagueLink(league, { cls: 'link' })} · ${season} Week ${week}${g.round || !counted ? ` · ${escHtml(g.round || CONSOLATION_NOTE)}` : ''}`,
        body: `
            <div class="grid grid-cols-2 gap-2">${sides.map(s => `
                <div class="stat">
                    <p class="flex items-center justify-between gap-2 text-sm">${managerLink(s.owner)}${resultTag(s.score > s.other ? 'W' : s.score < s.other ? 'L' : 'T')}</p>
                    <p class="stat-value ${s.score < s.other ? 'text-slate-400' : ''}">${s.score.toFixed(2)}</p>
                    ${left(s) ? `<p class="stat-note">${left(s)}</p>` : ''}
                </div>`).join('')}</div>
            ${a.lineup || b.lineup ? panelSection('Lineups', `<div class="grid grid-cols-2 gap-4 tight:gap-2.5">${sides.map(s => `<div class="min-w-0"><p class="eyebrow break-words">${escHtml(s.owner)}</p>${column(s)}</div>`).join('')}</div>`, 'Pick a player to see every team they have been on.')
                : `<p class="note">${isHistoryOnly(league) ? 'This league\'s history has scores and standings only, so there are no lineups to show.' : 'No lineups were saved for this game.'}</p>`}
            <p class="text-sm text-slate-300">${series.n > 1 ? `${detailHtml(seriesLead(a.owner, b.owner, series))} in ${series.n} games all time.` : counted ? 'The only time they have played.' : `${escHtml(rivalryHeadline(a.owner, b.owner, series))}.`}</p>
            ${panelLinks({ a: a.owner, b: b.owner }, [['Their full rivalry', 'goToRivalry(this.dataset.a, this.dataset.b)']])}`
    });
}

// --- One trade, with both grades ---
// The trade as text, for a message: the day, what each side got, and who is ahead
function tradeText(idx) {
    const t = buildHubData().trades[idx];
    return [`Trade in ${t.league}, ${shortDate(t.date)}`,
        ...t.sides.map(sd => `${sd.owner} got ${nameList(sd.items.map(x => shortTradeItem(x.label))) || 'nothing'}`),
        tradeVerdict(hubTradeGrades(t))].join('\n');
}

function openTrade(idx) {
    const t = buildHubData().trades[idx];
    if (!t) return;
    const grades = hubTradeGrades(t), h = tradeHeadlineGrade(grades), week = tradeWeek(t.row);
    const pair = t.sides.length === 2 && tradePairList().find(p => p.trades.some(x => x.row === t.row));
    openPanel({
        title: new Intl.ListFormat('en').format(t.sides.map(sd => sd.owner)),
        sub: `${leagueLink(t.league, { cls: 'link' })} · ${shortDate(t.date)}${week ? ` · ${escHtml(week)}` : ''}`,
        body: `
            <div class="space-y-3">
                ${formatTradeBreakdown(t.row[4], h ? h.g.sides.map(sd => sd.letter) : [])}
                <p class="text-sm font-medium text-slate-100">${escHtml(tradeVerdict(grades))}</p>
                <div class="hide-on-broadcast flex gap-2">
                    <button type="button" onclick="copyText(this, tradeText(Number(this.dataset.idx)))" data-idx="${escHtml(idx)}" class="btn btn-sm">${icon('copy')}<span>Copy</span></button>
                    ${shareButton('shareText(tradeText(Number(this.dataset.idx)))', { data: `data-idx="${escHtml(idx)}"` })}
                </div>
            </div>
            ${tradeGradeCell(t.row, t.league, t.ts)}
            ${panelLinks(pair ? { idx: pair.idx, a: pair.a, b: pair.b } : {}, [
                pair && pair.trades.length > 1 && [`All ${pair.trades.length} of their trades`, 'openTradeModal(Number(this.dataset.idx))'],
                pair && ['Their full rivalry', 'goToRivalry(this.dataset.a, this.dataset.b)'], ['How trade grades work', 'openTradeGradesHelp()']
            ])}`
    });
}
