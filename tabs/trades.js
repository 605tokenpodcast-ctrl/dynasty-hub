// tabs/trades.js: the Trade Log, and what every other page shows a trade with: tradeCardHtml (the card), formatTradeBreakdown
// (what each side got) and tradeGradeCell (both grades explained). The grading itself is in trade-grades.js.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- What was traded ---

// "2027 round 2 pick", with "via Tstruck97" when it wasn't the giver's own pick to begin with. '' for a player
function tradePickHtml(label, giver, getter) {
    const slot = /^\d{4}\s+Round/i.test(label) && parsePickSlot(label);
    if (!slot) return '';
    const from = tradePickOrigin(label), pick = `${slot.yr} round ${slot.rd} pick`;
    if (!from || from === giver) return pick;
    return from === getter ? `their own ${pick}` : `${pick} <span class="text-slate-400">via ${escHtml(from)}</span>`;
}

// "George Kittle TE": the player who was traded, or the one a pick was used on. '' for a pick that hasn't been used
function tradePlayerHtml(label, link = false) {
    const p = tradeItemPlayer(label);
    if (!p) return '';
    return `${link ? playerLink(p.name) : `<span class="text-slate-100">${escHtml(p.name)}</span>`}${p.pos ? ` <span class="text-slate-400">${escHtml(p.pos)}</span>` : ''}`;
}

// Why a pick never became a player: ", never used" or ", removed (league moved to 3 rounds)". Or the players it may have become:
// ", used on Elijah Sarratt or Skyler Bell"
function tradePickEnd(label) {
    const oneOf = pickedOneOf(label);
    if (oneOf) return `<span class="text-slate-400">, used on</span> ${escHtml(oneOf)}`;
    const m = label.match(/->\s*pick (unused|removed)\s*(\([^)]*\))?/i);
    return !m ? '' : `<span class="text-slate-400">, ${/unused/i.test(m[1]) ? 'never used' : `removed${m[2] ? ` ${escHtml(m[2])}` : ''}`}</span>`;
}

// "2026 round 1 pick (Makai Lemon WR)", "Keaton Mitchell RB ($4.2M through 2028)". end: a comma, which stays with the last
// word. contract: from tradeContracts, if the player has one
function tradeItemHtml(label, giver, getter, end, contract) {
    const pick = tradePickHtml(label, giver, getter), player = tradePlayerHtml(label);
    if (contract) return `${player} <span class="inline-block text-slate-400">(${contractText(contract)})${end}</span>`;
    return !pick ? player + end : player ? `${pick} <span class="inline-block">(${player})${end}</span>` : pick + tradePickEnd(label) + end;
}

// The other side of a two-sided trade, whose own picks go without a name
const tradeGiver = (sides, i) => sides.length === 2 ? sides[1 - i].owner : null;

// What each side of a trade got, next to each other where there's room for it. letters: a grade per side, if there is one
function formatTradeBreakdown(r, letters = []) {
    const sides = tradeSidesOf(r[4]), contracts = tradeContracts(r);
    if (!sides.length) return escHtml(r[4]);
    return `<div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-6 gap-y-2 text-sm">${sides.map((sd, i) => `
        <div class="flex items-start gap-2">
            ${letters[i] ? gradeBadge(letters[i]) : ''}
            <div class="min-w-0 break-words">
                <p>${managerLink(sd.owner)} <span class="text-slate-400">got</span></p>
                <p class="mt-0.5 text-slate-300">${sd.items.map((x, n) => `<span class="inline-block">${tradeItemHtml(x, tradeGiver(sides, i), sd.owner, n < sd.items.length - 1 ? ',' : '', contracts[x])}</span>`).join(' ') || 'nothing'}</p>
            </div>
        </div>`).join('')}</div>`;
}

// The same in one line per side, for a short list of trades. sides: of a trade from buildHubData
const tradeLinesHtml = sides => sides.map((sd, i) => `<p class="break-words">${managerLink(sd.owner)} <span class="text-slate-400">got</span> <span class="text-slate-300">${
    sd.items.map((x, n) => tradeItemHtml(x.label, tradeGiver(sides, i), sd.owner, n < sd.items.length - 1 ? ',' : '')).join(' ') || 'nothing'}</span></p>`).join('');

// --- Both grades, explained ---

// Green for the side that is ahead, red for one that is far behind
function gradeBadge(letter) {
    const tag = /^(A|B\+)/.test(letter) ? 'tag-good' : /^[DF]/.test(letter) ? 'tag-bad' : '';
    return `<span class="tag ${tag} mr-1 min-w-[2.25rem] shrink-0 justify-center px-1 py-1 text-sm font-semibold">${letter}</span>`;
}

// The numbers behind one grade, or the contracts: every side with its total, then what it got.
// name: (item, giver, getter) => its name. cols: [{ label, side: sd => total, item: x => number }]
function gradeTableHtml(sides, name, cols) {
    const cells = (key, x, cls) => cols.map(c => `<td class="num ${cls}">${c[key](x)}</td>`).join('');
    return `<div class="well overflow-hidden"><table class="dt">
        <thead><tr><th scope="col"><span class="sr-only">What each side got</span></th>${cols.map(c => `<th scope="col" class="num align-bottom">${c.label}</th>`).join('')}</tr></thead>
        <tbody>${sides.map((sd, i) => `
            <tr class="bg-raised/40">
                <td><div class="flex items-center gap-1">${sd.letter ? gradeBadge(sd.letter) : ''}<div class="min-w-0"><p class="font-semibold text-white [overflow-wrap:anywhere]">${escHtml(sd.owner)}</p>${(sd.seasons || []).length ? `<p class="note">${sd.seasons.join(', ')}</p>` : ''}</div></div></td>
                ${cells('side', sd, 'font-semibold text-white')}
            </tr>
            ${sd.items.map(x => `<tr><td class="first-letter:uppercase">${name(x, tradeGiver(sides, i), sd.owner)}</td>${cells('item', x, '')}</tr>`).join('')}`).join('')}
        </tbody></table></div>`;
}

const tradeNum = n => Math.round(n).toLocaleString();
const gradeText = text => `<p class="text-sm text-slate-300">${text}</p>`;
// "FloridaBills is ahead by 25% so far (62 to 38)."
const gradeLine = h => `<strong class="font-semibold text-slate-100">${escHtml(gradeSentence(h))}</strong> <span class="whitespace-nowrap">(${h.g.sides.map(sd => Math.round(100 * sd.share)).sort((a, b) => b - a).join(' to ')}).</span>`;

function dealGradeHtml(d) {
    return panelSection('Deal grade', d.status !== 'graded' ? gradeText(`Not graded: ${escHtml(d.reason)}.`) : `
        <div class="space-y-3">
            ${gradeText(gradeLine({ kind: 'deal', g: d }))}
            ${gradeTableHtml(d.sides, (x, giver, getter) => `${tradePickHtml(x.label, giver, getter) || tradePlayerHtml(x.label, true)}${x.tier ? ` <span class="text-slate-400">(${escHtml(x.tier.toLowerCase())})</span>` : ''}`, [
                { label: 'Trade value', side: sd => tradeNum(sd.value), item: x => tradeNum(x.value) }
            ])}
            <p class="note">Trade values as of ${shortDate(d.asOf)}. One star counts for more than several lesser players with the same total.</p>
        </div>`, 'Was it fair on the day?');
}

// "Final on Nov 20, 2029, 3 years after the trade."
function outcomeDate(o) {
    const done = o.status === 'graded';
    if (o.redraft) return done ? 'Final since the season ended.' : 'Final when the season ends.';
    return `Final ${done ? 'since' : 'on'} ${shortDate(o.end)}, ${o.pickOnly ? `after the rookies' first ${TRADE_GRADE_YEARS} seasons` : `${TRADE_GRADE_YEARS} years after the trade`}.`;
}

function outcomeGradeHtml(o) {
    const progress = o.status === 'progress', starts = n => n ? plural(n, 'start') : 'no starts', br = '<br class="sm:hidden">';
    const body = o.status === 'nodata' || o.status === 'na' ? gradeText(`Not graded: ${escHtml(o.reason)}.`)
        : o.status === 'pending' ? gradeText(`Nothing to count until the rookies play. ${outcomeDate(o)}`)
            : o.empty ? gradeText(`${emptyOutcomeText(o)}. ${outcomeDate(o)}`) : `
        <div class="space-y-3">
            ${gradeText(`${gradeLine({ kind: 'outcome', progress, g: o })} ${outcomeDate(o)}`)}
            ${gradeTableHtml(o.sides, (x, giver, getter) => tradeItemPlayer(x.label) ? `${tradePlayerHtml(x.label, true)}<span class="text-slate-400">, <span class="whitespace-nowrap">${starts(x.starts)}</span></span>` : tradePickHtml(x.label, giver, getter) + tradePickEnd(x.label), [
                { label: `Points${br} added`, side: sd => tradeNum(sd.por), item: x => tradeItemPlayer(x.label) ? tradeNum(x.por) : '–' },
                ...o.hasValue ? [{ label: `Value${br} ${progress ? 'now' : 'left'}`, side: sd => tradeNum(sd.valueHeld), item: x => x.held ? tradeNum(x.value) : 'gone' }] : []
            ])}
            <p class="note">Points added: what they scored as starters, beyond a weak starter at the position.${o.hasValue ? ` ${progress ? 'Value now' : 'Value left'}: trade value ${progress ? 'still' : 'that was still'} on the team.` : ''}</p>
        </div>`;
    return panelSection('Outcome grade', body, progress || o.status === 'pending' ? 'How is it turning out?' : 'How did it turn out?');
}

// "+$45.7M", "-$6.1M": worth is in millions
const worthText = n => { const text = payText(Math.abs(n) * 1e6); return text === '$0K' ? '$0' : `${n > 0 ? '+' : '-'}${text}`; };

// The deal grade in an RSO league, with the contracts behind it. Without a grade: what the players cost and for how long
function rsoGradeHtml(d, r) {
    const br = '<br class="sm:hidden">', salary = x => x.contract ? salaryText(x.contract) : '–';
    if (d.status !== 'graded') {
        const contracts = tradeContracts(r);
        const sides = tradeSidesOf(r[4]).map(sd => ({ ...sd, items: sd.items.filter(tradeItemPlayer).filter(x => !parsePickSlot(x)).map(label => ({ label, contract: contracts[label] })) })).filter(sd => sd.items.length);
        return panelSection('Deal grade', `
        <div class="space-y-3">
            ${gradeText(`Not graded: ${escHtml(d.reason)}.`)}
            ${!sides.length ? '' : gradeTableHtml(sides, x => tradePlayerHtml(x.label, true), [
                { label: `Salary${br} in ${escHtml(r[0])}`, side: () => '', item: salary },
                { label: `Signed${br} through`, side: () => '', item: x => x.contract ? x.contract.through : '–' }
            ])}
        </div>`, 'Was it fair on the day?');
    }
    return panelSection('Deal grade', `
        <div class="space-y-3">
            ${gradeText(gradeLine({ kind: 'deal', g: d }))}
            ${gradeTableHtml(d.sides, (x, giver, getter) => x.contract ? `${tradePlayerHtml(x.label, true)}<p class="note">through ${x.contract.through}</p>`
                : `${tradePickHtml(x.label, giver, getter)}${x.tier ? ` <span class="text-slate-400">(${escHtml(x.tier.toLowerCase())})</span>` : ''}`, [
                { label: `Auction${br} price`, side: () => '', item: x => x.contract ? payText(x.price * 1e6) : '–' },
                { label: 'Salary', side: () => '', item: salary },
                { label: 'Worth', side: sd => worthText(sd.value), item: x => worthText(x.worth) }
            ])}
            <p class="note">Worth: the auction price less the salary, for every year left on the contract. A minus is a bad contract. The auction price comes from the trade values as of ${shortDate(d.asOf)}, and the salary is for ${escHtml(r[0])}.</p>
        </div>`, 'Was it fair on the day?');
}

// Both, next to each other where there's room for it. An RSO league has only the first
function tradeGradeCell(r, leagueName, ts) {
    const g = hubTradeGrades({ row: r, league: leagueName, ts });
    if (isHistoryOnly(leagueName)) return rsoGradeHtml(g.deal, r);
    return `<div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-6">${dealGradeHtml(g.deal)}${outcomeGradeHtml(g.outcome)}</div>`;
}

// How both grades work: at the end of the Trade Log, and in the panel for a trade on any page
function tradeGradesHelp() {
    const text = (title, body) => `<p><strong class="font-semibold text-slate-100">${title}</strong> ${body}</p>`;
    const steps = [...GRADE_LETTER_STEPS, [0, 'B', 'B']];
    return `
        ${text('Deal grade: was it fair on the day?', 'Every player and pick counts at its trade value on that day. Picks count as early, mid or late, by how the team they came from was doing. One star is worth more than several lesser players with the same total. Trade values go back to April 2019, so older trades have no deal grade.')}
        ${text('Outcome grade: how did it turn out?', `It covers the ${TRADE_GRADE_YEARS} years after the trade and counts three things:`)}
        <ul class="list-disc space-y-1 pl-5">
            <li>Points the new players added as starters (${pct(OUTCOME_WEIGHTS.por)}): what they scored beyond a weak starter, one who beats only a quarter of the starters at the position. Consolation games and bye weeks don't count.</li>
            <li>Trade value still on the team (${pct(OUTCOME_WEIGHTS.value)}).</li>
            <li>Playoffs and titles (${pct(OUTCOME_WEIGHTS.success)}), in seasons where the new players started at least ${SUCCESS_MIN_STARTS} times.</li>
        </ul>
        <p>If only picks were traded, it covers the first ${TRADE_GRADE_YEARS} seasons of the rookies they became. In a redraft league it covers that season, without trade value. Until the time is up, the grade says "so far".</p>
        ${text('The margin and the letters.', '"Won by 36%" means the two sides split it 68 to 32. Small trades are pulled toward even.')}
        <div class="well overflow-hidden"><table class="dt">
            <thead><tr><th scope="col">Margin</th><th scope="col">Ahead</th><th scope="col">Behind</th></tr></thead>
            <tbody>${steps.map(([from, up, down]) => `<tr><td>${from ? `${pct(from)} or more` : `Less than ${pct(steps[steps.length - 2][0])}: even`}</td><td>${gradeBadge(up)}</td><td>${gradeBadge(down)}</td></tr>`).join('')}</tbody>
        </table></div>
        ${text('The letters on a trade', 'show the outcome grade as soon as there is something to count, and the deal grade until then.')}
        ${text('RSO leagues', `have only the deal grade, and it counts the contracts. A player is worth the auction price less the salary, for every year left on the contract: a cheap star is worth the most, and a bad contract counts against the team that takes it on. The auction price is what players with that trade value have cost at the leagues' own auctions. A pick is worth what a rookie taken there would cost at an auction for 4 years, less a rookie's pay. There's no outcome grade, because RSO's lineups aren't saved.`)}
        ${text('Picks', 'come with the player they were used on in parentheses. "via Kronik" means it was Kronik\'s pick to begin with.')}`;
}

function openTradeGradesHelp() {
    openPanel({ title: 'How trade grades work', body: `<div class="space-y-3 text-sm leading-relaxed text-slate-300">${tradeGradesHelp()}</div>` });
}

// --- One trade as a card ---

// "Week 11" for a trade made during the season. In the summer the saved week means nothing
function tradeWeek(r) {
    const season = parseInt(r[0], 10), ts = tradeTimestamp(r);
    return ts >= nflWeekSunday(season, 1) - 4 * 86400000 && ts <= nflWeekSunday(season, 18) ? r[2] : '';
}

// League, date, what each side got and who is ahead. It opens for both grades explained (gradesHtml, from tradeGradeCell).
// It has no box of its own, and lays itself out by the room it gets, not by the screen: in the details panel that's
// a phone's width on any screen.
function tradeCardHtml(r, leagueName, gradesHtml) {
    const grades = hubTradeGrades({ row: r, league: leagueName, ts: tradeTimestamp(r) }), h = tradeHeadlineGrade(grades), week = tradeWeek(r);
    return `
        <div class="pt-4 [container-type:inline-size] first:pt-0">
            <details class="group">
                <summary>
                    <div class="relative grid gap-x-6 gap-y-2 [@container(min-width:60rem)]:grid-cols-[9rem_1fr_14rem]">
                        <p class="note pr-8 [@container(min-width:60rem)]:pr-0">${leagueLink(leagueName)}<span class="[@container(min-width:60rem)]:hidden"> · </span><span class="[@container(min-width:60rem)]:block">${shortDate(r[1])}</span></p>
                        ${formatTradeBreakdown(r, h ? h.g.sides.map(sd => sd.letter) : [])}
                        <p class="text-sm font-medium text-slate-100 [@container(min-width:60rem)]:pr-8">${escHtml(tradeVerdict(grades)).replace(/by \d+%.*/, '<span class="whitespace-nowrap">$&</span>')}</p>
                        <span class="absolute right-0 top-0 text-slate-400 transition-transform group-open:rotate-180 group-hover:text-white">${icon('down')}</span>
                    </div>
                </summary>
                <div class="space-y-6 pt-5">${gradesHtml}</div>
                <p class="note mt-3 flex flex-wrap items-center gap-x-2">${week ? `Traded in ${escHtml(week)}.` : ''}<button type="button" onclick="openTradeGradesHelp()" class="link min-h-[2.25rem]">How trade grades work</button></p>
            </details>
        </div>`;
}

// --- The Trade Log ---

// Trade dates are stored as "m/d/yyyy"; fall back to Jan 1 of the season when a date is missing
function tradeTimestamp(r) {
    const m = String(r[1] || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return new Date(+m[3], +m[1] - 1, +m[2]).getTime();
    const yr = parseInt(r[0], 10);
    return yr ? new Date(yr, 0, 1).getTime() : 0;
}

// Sunday of an NFL week: week 1 is the Sunday after Labor Day (first Monday of September)
function nflWeekSunday(season, weekNum) {
    const laborDay = 1 + (8 - new Date(season, 8, 1).getDay()) % 7;
    return new Date(season, 8, laborDay + 6 + 7 * (weekNum - 1)).getTime();
}

// Points window of one rookie: his first 3 seasons
function rookieWindow(year) {
    return [nflWeekSunday(year, 1) - 4 * 86400000, nflWeekSunday(year + TRADE_GRADE_YEARS - 1, 18) + 2 * 86400000];
}

// Every trade in every league, newest first. (buildHubData leaves out leagues that don't count for records.)
function everyTrade() {
    return Object.keys(globalMasterData).flatMap(league => sectionRows(league, 'trades').filter(r => r[3] && r[4])
        .map(r => ({ row: r, league, ts: tradeTimestamp(r) }))).sort((a, b) => b.ts - a.ts);
}

let allTrades = [];      // everyTrade, with what the filters look at
let filteredTrades = []; // the ones the filters let through
let tradesShown = 0;

function renderTrades() {
    allTrades = everyTrade().map(t => ({ ...t, drafted: /(Resulted in drafting|Drafted one of):/.test(t.row[4]), search: tradeSearchText(t) }));
    fillLeagueList('trades-league', new Set(allTrades.map(t => t.league)));
    document.getElementById('trades-help').innerHTML = expander('How trade grades work', tradeGradesHelp());
    filterTrades();
}

// What the search box looks through: dates, league, teams, managers and everything traded, as saved and as the page writes it
function tradeSearchText({ row: r, league }) {
    const sides = tradeSidesOf(r[4]), owners = sides.flatMap(sd => [sd.owner, ...sd.items.map(tradePickOrigin)]);
    return searchKey([league, r[0], r[2], r[1], shortDate(r[1]), r[3], ...owners, r[4], r[4].replace(/Round (\d+)\w*/g, 'Round $1')].join(' '));
}

let tradeSearchTimer = null;
function filterTradesSoon() {
    clearTimeout(tradeSearchTimer);
    tradeSearchTimer = setTimeout(filterTrades, 200);
}

function toggleLineageOnly() {
    lineageOnlyMode = !lineageOnlyMode;
    document.getElementById('lineage-filter-btn').setAttribute('aria-pressed', String(lineageOnlyMode));
    filterTrades();
}

// Filters every trade, not only the ones on screen, and starts again from the first page
function filterTrades() {
    const text = document.getElementById('trade-search').value.trim(), key = searchKey(text), league = document.getElementById('trades-league').value;
    const rest = allTrades.filter(t => (league === 'ALL' || t.league === league) && (!lineageOnlyMode || t.drafted));
    filteredTrades = rest.filter(t => t.search.includes(key));
    if (!filteredTrades.length) filteredTrades = rest.filter(t => key.split(' ').every(w => t.search.includes(w))); // "kronik gibbs"
    const list = document.getElementById('trades-list'), n = filteredTrades.length;
    document.getElementById('trades-count').textContent = !n ? 'No trades found' : `${plural(n, 'trade')}${n === allTrades.length ? '' : ' found'}${n > 1 ? ', newest first' : ''}`;
    list.classList.toggle('card', n > 0);
    list.innerHTML = n ? '' : emptyNote(text ? `No trades match "${text}".` : 'No trades match these filters.');
    tradesShown = 0;
    showMoreTrades();
}

function showMoreTrades() {
    const next = filteredTrades.slice(tradesShown, tradesShown + TRADES_PAGE_SIZE);
    document.getElementById('trades-list').insertAdjacentHTML('beforeend', next.map(t => `<div class="px-4 py-3.5">${tradeCardHtml(t.row, t.league, tradeGradeCell(t.row, t.league, t.ts))}</div>`).join(''));
    tradesShown += next.length;
    const left = filteredTrades.length - tradesShown;
    const more = document.getElementById('trades-more-btn'), all = document.getElementById('trades-all-btn');
    more.hidden = !left;
    more.textContent = `Show ${Math.min(left, TRADES_PAGE_SIZE)} more`;
    all.hidden = left <= TRADES_PAGE_SIZE;
    all.textContent = `Show all ${filteredTrades.length.toLocaleString()} trades`;
}

// The rest a page at a time, so a phone doesn't freeze while it grades hundreds of trades
async function showAllTrades() {
    const list = filteredTrades;
    while (list === filteredTrades && tradesShown < list.length) {
        showMoreTrades();
        await new Promise(r => setTimeout(r));
    }
}
