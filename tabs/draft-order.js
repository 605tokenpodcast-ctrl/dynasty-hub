// tabs/draft-order.js: the next rookie draft on the Draft Picks page: who picks where, who holds each pick now, and the race for the first one.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- THE NEXT ROOKIE DRAFT ---
// While a season is on, the playoff odds simulation (simulateLeague in matchups.js) also plays out the bracket and applies
// each league's rookie_draft_order rule, so every team gets odds for every draft slot. Traded picks are followed to
// whoever holds them now.
let rookieDraft = null; // the one on screen: nextRookieDraft(), plus the round that is showing

// A pick as trades name it: "2027 Round 1st Pick (originally from Team (user))" -> year, round, whose it was
const TRADED_DRAFT_PICK = /^(\d{4}) Round (\d+)\w* Pick \(originally from ((?:[^()]|\([^()]*\))*)\)/;

// Dynasty leagues that list future picks: [{ league, rows: [{ owner, picks: [{ yr, rd, text }], acquired: [{ yr, rd, from }] }] }]
function draftOrderLeagues() {
    return Object.keys(globalMasterData).filter(lg => Array.isArray(globalMasterData[lg]) && leagueRules(lg).type !== 'redraft')
        .map(league => ({
            league,
            rows: sectionRows(league, 'rosters').map(r => ({
                owner: getMasterOwner(r[0]),
                picks: String(r[4] || '').split(',').map(s => ({ ...parsePickSlot(s), text: s.trim() })).filter(p => p.yr),
                acquired: String(r[5] || '').split(' | ').map(s => s.trim().match(/^(\d{4}) Round (\d+) from (.+)$/)).filter(Boolean)
                    .map(m => ({ yr: +m[1], rd: +m[2], from: getMasterOwner(m[3]) }))
            }))
        }))
        .filter(x => x.rows.some(r => r.picks.length));
}

// Who holds each original team's pick in each round of `year`.
// Uses the sync's "Acquired Picks" column when present, otherwise replays the trade log. Either way the result is
// checked against the pick counts each team lists, and any pick the lineage can't place is moved to the team that
// has one too few (marked unsure).
// -> { rounds, holder: { "owner|round": { holder, unsure } }, unsure }
function rookiePickHolders(league, rows, year) {
    const owners = rows.map(r => r.owner);
    const have = {};
    let rounds = 0;
    rows.forEach(r => r.picks.forEach(p => {
        if (p.yr !== year) return;
        rounds = Math.max(rounds, p.rd);
        have[`${r.owner}|${p.rd}`] = (have[`${r.owner}|${p.rd}`] || 0) + 1;
    }));
    const holder = {};
    owners.forEach(o => { for (let rd = 1; rd <= rounds; rd++) holder[`${o}|${rd}`] = { holder: o, unsure: false }; });
    const move = (from, yr, rd, to) => {
        const k = `${from}|${rd}`;
        if (yr === year && holder[k] && to) holder[k].holder = to;
    };

    if (rows.some(r => r.acquired.length)) rows.forEach(r => r.acquired.forEach(p => move(p.from, p.yr, p.rd, r.owner)));
    else {
        sectionRows(league, 'trades').filter(r => r[4]).sort((a, b) => tradeTimestamp(a) - tradeTimestamp(b)).forEach(r => {
            String(r[4]).split(' <---> ').forEach(side => {
                const m = side.match(/^(.*?) received: \[(.*)\]$/);
                if (!m) return;
                m[2].split(/,\s*(?![^()]*\))/).forEach(item => {
                    const p = item.trim().match(TRADED_DRAFT_PICK);
                    if (p) move(getMasterOwner(p[3]), +p[1], +p[2], getMasterOwner(m[1]));
                });
            });
        });
    }

    // Reconcile with the pick counts each team actually lists
    let unsure = 0;
    for (let rd = 1; rd <= rounds; rd++) {
        const count = {};
        owners.forEach(o => { const h = holder[`${o}|${rd}`].holder; count[h] = (count[h] || 0) + 1; });
        const short = [];
        owners.forEach(o => { for (let i = (count[o] || 0); i < (have[`${o}|${rd}`] || 0); i++) short.push(o); });
        if (!short.length) continue;
        // Surplus picks: a team credited with more than it lists. Its own pick goes first.
        owners.forEach(h => {
            let extra = (count[h] || 0) - (have[`${h}|${rd}`] || 0);
            const mine = owners.filter(o => holder[`${o}|${rd}`].holder === h).sort((a, b) => (b === h) - (a === h));
            while (extra-- > 0 && short.length && mine.length) {
                const slot = holder[`${mine.shift()}|${rd}`];
                slot.holder = short.shift();
                slot.unsure = true;
                unsure++;
            }
        });
    }
    return { rounds, holder, unsure };
}

// Final regular-season standings + podium for a finished season (no simulation needed).
// -> { rows: [{ owner, team, rec, pf, draft: [p per slot], champ }], podiumKnown }
function finalDraftOrder(league, season, rule) {
    const start = playoffStartWeek(league, season);
    const table = {};
    matchupGames.filter(g => g.league === league && g.season === season && g.week < start && isFinal(g)).forEach(g => {
        [[g.o1, g.team1, g.s1, g.s2], [g.o2, g.team2, g.s2, g.s1]].forEach(([o, team, pf, pa]) => {
            const t = table[o] = table[o] || { owner: o, team, w: 0, l: 0, t: 0, pf: 0 };
            t.team = team; t.pf += pf;
            if (pf > pa) t.w++; else if (pf < pa) t.l++; else t.t++;
        });
    });
    const order = Object.values(table).sort((a, b) => (b.w + b.t / 2) - (a.w + a.t / 2) || b.pf - a.pf);
    if (!order.length) return null;
    const fin = {};
    sectionRows(league, 'standings').filter(r => String(r[0]).trim() === String(season)).forEach(r => {
        const o = getMasterOwner(r[1]);
        const i = order.findIndex(t => t.owner === o);
        const p = String(r[4] || '');
        if (i < 0) return;
        if (/🏆|champion/i.test(p)) fin.champ = i;
        else if (/🥈|runner/i.test(p)) fin.ru = i;
        else if (/🥉|3rd/i.test(p)) fin.third = i;
    });
    const draft = rookieDraftOrder(order.map((_, i) => i), fin, rule);
    const n = order.length;
    return {
        podiumKnown: fin.champ !== undefined,
        rows: order.map((t, i) => {
            const slots = new Array(n).fill(0);
            slots[draft.indexOf(i)] = 1;
            return { owner: t.owner, team: t.team, rec: fmtRecord(t), pf: t.pf, draft: slots, champ: fin.champ === i ? 1 : 0, playoff: null };
        })
    };
}

// The first picks of a league's next rookie draft, once the season it follows is over: { year, picks: [{ slot, holder,
// via }] } (via: whose pick it was, when it was traded), or null for a league without future picks or results yet
function rookieTopPicks(league, count = 3) {
    const info = draftOrderLeagues().find(x => x.league === league);
    if (!info) return null;
    const year = Math.min(...info.rows.flatMap(r => r.picks.map(p => p.yr)));
    const fin = finalDraftOrder(league, String(year - 1), rookieDraftRule(league));
    if (!fin) return null;
    const { holder } = rookiePickHolders(league, info.rows, year);
    const picks = fin.rows.map(r => ({ owner: r.owner, at: r.draft.indexOf(1) })).sort((a, b) => a.at - b.at).slice(0, count).map(r => {
        const now = (holder[`${r.owner}|1`] || { holder: r.owner }).holder;
        return { slot: `1.${String(r.at + 1).padStart(2, '0')}`, holder: now, via: now === r.owner ? '' : r.owner };
    });
    return { year, picks };
}

// A league's next rookie draft as it looks today: {
//   league, year, season (the one that decides the order), rule, rounds, unsure, nextWeek,
//   state: 'live' (odds from the simulation), 'today' (the standings so far), 'playoffs' or 'final',
//   teams: in draft order [{ owner, rec, pf, draft: [odds per slot], lo, hi, first, top3, note, ... }], none before the season starts,
//   set: how many picks at the top of a round can't change anymore,
//   holderOf(owner, round) -> { holder, unsure }
// }
function nextRookieDraft(league) {
    const { rows } = draftOrderLeagues().find(x => x.league === league), rule = rookieDraftRule(league);
    const year = Math.min(...rows.flatMap(r => r.picks.map(p => p.yr))), season = String(year - 1);
    const sim = season === matchupCurrentSeason() ? simulateLeague(league) : null;
    const order = sim || finalDraftOrder(league, season, rule) || { rows: [] }, n = order.rows.length;
    const { rounds, holder, unsure } = rookiePickHolders(league, rows, year);
    // Each team's average slot, its likely range (80% of the simulations) and its odds for the top picks
    const teams = order.rows.map(r => {
        let sum = 0, lo = null, hi = null;
        r.draft.forEach((p, s) => {
            sum += p;
            if (lo === null && sum >= 0.1 - 1e-9) lo = s;
            if (hi === null && sum >= 0.9 - 1e-9) hi = s;
        });
        return {
            ...r, lo: lo ?? 0, hi: hi ?? n - 1, exp: r.draft.reduce((a, p, s) => a + p * s, 0),
            first: r.draft[0], top3: r.draft.slice(0, 3).reduce((a, b) => a + b, 0)
        };
    }).sort((a, b) => a.exp - b.exp || b.first - a.first);

    const st = seasonOf(league, Number(season)), done = !!st && regularSeasonDone(st);
    const state = sim ? 'live' : !done ? 'today' : order.podiumKnown || rule === 'standings' ? 'final' : 'playoffs';
    // Whoever can still get a finish that moves them to the end of the round, until the standings show the podium
    const last = rule === 'playoff_finish' ? ['Semifinal', 'Championship'] : ['Championship'];
    const alive = state === 'playoffs' ? [...st.bracket.alive, ...st.bracket.rounds.filter(r => last.includes(r.name)).flatMap(r => r.out)] : [];
    const podium = state !== 'final' || rule === 'standings' ? {} : { [st.champ]: 'champion', [st.runner]: 'runner-up', ...(rule === 'finals' ? {} : { [st.third]: '3rd place' }) };
    teams.forEach(t => { t.note = alive.includes(t.owner) ? 'still in the playoffs' : podium[t.owner] || ''; });
    return {
        league, year, season, rule, rounds, unsure, teams, state, nextWeek: sim ? sim.nextWeek : 0,
        set: state === 'final' ? n : state === 'playoffs' ? Math.max(0, teams.findIndex(t => alive.includes(t.owner))) : 0,
        holderOf: (owner, round) => holder[`${owner}|${round}`] || { holder: owner, unsure: false }
    };
}

// The trade that sent a pick to whoever has it now, or who made it: its place in buildHubData().trades, or -1
function pickTradeIndex(league, year, round, from, holder) {
    let found = -1, last = 0;
    buildHubData().trades.forEach((t, i) => {
        if (t.league !== league || t.ts < last) return;
        t.sides.forEach(sd => sd.items.forEach(x => {
            const m = x.label.match(TRADED_DRAFT_PICK);
            if (!m || +m[1] !== year || +m[2] !== round || getMasterOwner(m[3]) !== from) return;
            last = t.ts;
            found = sd.owner === holder ? i : -1;
        }));
    });
    return found;
}

// "Traded Nov 17, 2026", the date opening the trade
function pickTradeHtml(league, year, round, from, holder) {
    const i = pickTradeIndex(league, year, round, from, holder);
    return i < 0 ? '' : `Traded ${tradeLink(i, shortDate(buildHubData().trades[i].date), { cls: DRAFT_LINK })}`;
}

const DRAFT_LINK = 'text-left underline decoration-slate-500/60 decoration-dotted underline-offset-4 hover:text-accent'; // in a line of small text
const draftSlot = (round, i) => `${round}.${String(i + 1).padStart(2, '0')}`;

// --- On the page ---

const DRAFT_ORDER_LAST = { playoff_finish: 'the 3rd-place team, the runner-up and the champion pick last', finals: 'the runner-up and the champion pick last' };

function initDraftOrderSection() {
    if (!matchupGames) buildMatchupGames();
    const leagues = draftOrderLeagues().map(x => x.league);
    const sel = document.getElementById('draft-order-league'), saved = sel.value || chatStore('draftOrderLeague');
    sel.innerHTML = draftOptions(leagues);
    pickOption('draft-order-league', saved);
    document.getElementById('picks-league').innerHTML = `<option value="">All leagues</option>${draftOptions(leagues)}`;
    document.getElementById('draft-order-section').classList.toggle('hidden', !leagues.length);
    if (leagues.length) renderDraftOrder();
}

function renderDraftOrder() {
    const league = document.getElementById('draft-order-league').value, d = nextRookieDraft(league);
    chatStore('draftOrderLeague', league);
    rookieDraft = d;
    document.getElementById('draft-order-title').textContent = `${d.year} rookie draft`;
    document.getElementById('draft-order-sub').textContent = draftOrderSummary(d);
    document.getElementById('draft-order-view').classList.toggle('hidden', !d.teams.length);
    document.getElementById('draft-order-rules').innerHTML = d.teams.length ? expander('How the order is worked out', draftOrderRulesHtml(d)) : '';
    if (!d.teams.length) return;
    document.getElementById('draft-order-rounds').innerHTML = Array.from({ length: d.rounds }, (_, i) =>
        `<button type="button" data-value="${i + 1}" onclick="showDraftOrderRound(${i + 1})" aria-label="Round ${i + 1}">${i + 1}</button>`).join('');
    document.getElementById('draft-order-side').innerHTML = tankWatchHtml(d) + draftOrderHoldersHtml(d);
    showDraftOrderRound(1);
}

function showDraftOrderRound(round) {
    const d = rookieDraft;
    pickSegment('draft-order-rounds', round);
    document.getElementById('draft-order-round').textContent = `Round ${round}`;
    document.getElementById('draft-order-list').innerHTML = d.teams.map((t, i) =>
        (i === d.set && d.state === 'playoffs' ? '<div class="bg-well px-4 py-2 text-xs font-medium text-slate-400">Waiting for the playoffs</div>' : '') + draftOrderRowHtml(d, t, i, round)).join('');
}

function draftOrderSummary(d) {
    if (!d.teams.length) return `The order comes from the ${d.season} season, which hasn't started yet.`;
    if (d.state === 'live') return 'Where each pick is likely to land, its range, and who holds it now.';
    if (d.state === 'today') return 'The order if the regular season ended today, and who holds each pick now.';
    if (d.state === 'final') return 'The order is final. Picks can still be traded.';
    return `${d.set > 1 ? `The first ${d.set} picks of every round are` : d.set ? 'The first pick of every round is' : 'Nothing is'} set. ${d.set ? 'The rest wait' : 'The order waits'} for the playoffs, because ${DRAFT_ORDER_LAST[d.rule]}.`;
}

// One pick: its number, who holds it, whose it was and the season that put it there
function draftOrderRowHtml(d, t, i, round) {
    const { holder, unsure } = d.holderOf(t.owner, round), traded = holder !== t.owner;
    const record = teamLink(d.league, d.season, t.owner, { label: t.rec, cls: DRAFT_LINK });
    const trade = traded ? pickTradeHtml(d.league, d.year, round, t.owner, holder) : '';
    const range = d.state !== 'live' ? '' : t.lo === t.hi ? `Likely ${draftSlot(round, t.lo)}` : `${draftSlot(round, t.lo)} to ${draftSlot(round, t.hi)}`;
    return `
        <div class="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-2.5 leading-6 md:grid-cols-[3rem_11rem_minmax(0,1fr)_auto]">
            <span class="font-display text-xl font-semibold leading-6 tabular-nums text-white">${draftSlot(round, i)}</span>
            <p class="break-words">${managerLink(holder)}</p>
            ${range ? `<p class="whitespace-nowrap text-sm font-semibold leading-6 tabular-nums text-slate-200 md:order-last">${range}</p>` : ''}
            <div class="note col-span-2 col-start-2 md:col-auto md:flex md:flex-wrap md:justify-between md:gap-x-4 md:pt-0.5">
                <p>${traded ? `${escHtml(possessive(t.owner))} pick${unsure ? ' (probably)' : ''}` : 'Own pick'}: ${record}, ${Math.round(t.pf).toLocaleString()} points${t.note ? `, ${t.note}` : ''}</p>
                ${trade ? `<p>${trade}</p>` : ''}
                ${range ? `<p class="basis-full">${draftOddsText(t, i >= d.teams.length - 3)}</p>` : ''}
            </div>
        </div>`;
}

// "42% for the first pick, 3% for the playoffs". late: one of the last picks, where the title odds matter
const draftOddsText = (t, late) => [
    t.first >= 0.005 && `${pct(t.first)} for the first pick`, `${pct(t.playoff)} for the playoffs`, late && t.champ >= 0.005 && `${pct(t.champ)} for the title`
].filter(Boolean).join(', ');

// The race for the first pick, while the season is on
function tankWatchHtml(d) {
    const racers = d.state === 'live' ? d.teams.filter(t => t.top3 >= 0.05).sort((a, b) => b.first - a.first || a.exp - b.exp).slice(0, 5) : [];
    if (!racers.length) return '';
    const wins = t => { const [w, , ties = 0] = t.rec.split('-').map(Number); return w + ties / 2; };
    const fewest = Math.min(...d.teams.map(wins));
    const opponent = owner => {
        const g = matchupGames.find(x => x.league === d.league && x.season === d.season && x.week === d.nextWeek && (x.o1 === owner || x.o2 === owner));
        return g ? (g.o1 === owner ? g.o2 : g.o1) : '';
    };
    const racing = owner => racers.some(t => t.owner === owner);
    const bowls = racers.map(t => [t.owner, opponent(t.owner)]).filter(([a, b]) => racing(b) && a < b); // each pair once
    return `
        <section class="card overflow-hidden">
            <div class="border-b border-line px-4 py-3">
                <h3 class="card-title">Tank Watch</h3>
                <p class="note mt-0.5">The race for the first pick, from ${PLAYOFF_SIMS.toLocaleString()} simulated finishes to the season.${bowls.map(([a, b]) => ` Week ${d.nextWeek} has a Tank Bowl: ${escHtml(a)} against ${escHtml(b)}, and the loser takes a big step toward the first pick.`).join('')}</p>
            </div>
            <ol class="divided">${racers.map(t => {
                const { holder } = d.holderOf(t.owner, 1), ahead = wins(t) - fewest, team = t.team.replace(/\s*\([^()]*\)$/, ''), opp = opponent(t.owner);
                return `
                <li class="space-y-1.5 px-4 py-3">
                    <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                            <p class="break-words">${managerLink(t.owner)}</p>
                            <p class="note break-words">${team === t.owner ? '' : `${escHtml(team)}, `}${detailHtml(t.rec)}, ${ahead ? `${plural(ahead, 'win')} better than the worst record` : 'the worst record'}</p>
                        </div>
                        <p class="shrink-0 text-right"><span class="block font-display text-xl font-semibold leading-tight text-white">${pct(t.first)}</span><span class="note">first pick</span></p>
                    </div>
                    ${meter(t.top3)}
                    <p class="note">${pct(t.top3)} for a top-3 pick</p>
                    ${opp ? `<p class="note">Week ${d.nextWeek} against ${escHtml(opp)}${racing(opp) ? ' <span class="tag ml-1">Tank Bowl</span>' : ''}</p>` : ''}
                    ${holder === t.owner ? '' : `<p class="note text-slate-200">${escHtml(holder)} holds their first-round pick and is rooting for losses.</p>`}
                </li>`;
            }).join('')}</ol>
        </section>`;
}

// Who holds what in this draft, whoever picks first on top
function draftOrderHoldersHtml(d) {
    const held = {};
    for (let round = 1; round <= d.rounds; round++) d.teams.forEach((t, i) => {
        const { holder } = d.holderOf(t.owner, round);
        (held[holder] = held[holder] || []).push(`<span class="${round === 1 ? 'font-semibold text-slate-100' : ''}">${draftSlot(round, i)}</span>${holder === t.owner ? '' : ` from ${escHtml(t.owner)}`}`);
    });
    const without = d.teams.map(t => t.owner).filter(o => !held[o]);
    // Objects keep their keys in the order they were added: by first pick
    return expander(`All ${d.teams.length * d.rounds} picks by manager`, `<ul class="divided">${Object.entries(held).map(([owner, picks]) => `
        <li class="py-3 first:pt-0 last:pb-0">
            <p class="flex items-baseline justify-between gap-3">${managerLink(owner)}<span class="note shrink-0">${plural(picks.length, 'pick')}</span></p>
            <p class="note mt-0.5">${picks.join(', ')}</p>
        </li>`).join('')}</ul>${without.length ? `<p class="note">No picks in this draft: ${without.map(escHtml).join(', ')}.</p>` : ''}`, { open: d.state !== 'live' && window.innerWidth >= 1024 });
}

function draftOrderRulesHtml(d) {
    const last = DRAFT_ORDER_LAST[d.rule];
    return `
        <p>The team with the worst regular-season record picks first, and a tie goes to the one with fewer points. ${last ? `In ${escHtml(d.league)}, ${last}.` : 'Playoff results don\'t change it.'} Every round has the same order.</p>
        ${d.state === 'live' ? `<p>Until the season is over, the order comes from ${PLAYOFF_SIMS.toLocaleString()} simulated finishes, playoffs included, the same ones as on ${pageLink('playoffs', 'Playoff Odds', { cls: 'link' })}. Teams are listed by where they end up on average, and the range covers 8 out of 10 simulations.</p>` : ''}
        ${d.state === 'playoffs' ? '<p>Teams still in the playoffs are listed by their record for now.</p>' : ''}
        ${d.unsure ? `<p>${plural(d.unsure, 'traded pick')} couldn't be traced back to the team ${d.unsure === 1 ? 'it' : 'they'} came from, usually because a team changed managers. ${d.unsure === 1 ? 'It is' : 'They are'} matched to the team that is a pick short, and marked "probably".</p>` : ''}`;
}
