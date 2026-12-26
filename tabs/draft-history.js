// tabs/draft-history.js: the Draft History page: every draft with a grade for each pick and manager, the best drafters, and how
// often rookie picks turn into starters (owns draftGradeCache, seasonPointsCache, marketTopCache, hitRateCache; initApp in
// app.js resets them).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- GRADES ---
let draftGradeCache = null;
let draftMode = 'league'; // or 'owner': one manager's drafts

// Per league: normalized player name -> { season: points } from every lineup (whoever rostered him,
// starters and bench), and the share of each season with lineup history (0-1)
const seasonPointsCache = {};
function leaguePlayerSeasonPoints(league) {
    if (seasonPointsCache[league]) return seasonPointsCache[league];
    const pts = {}, weeks = {}, latest = parseInt(latestSeason(), 10) || new Date().getFullYear();
    sectionRows(league, 'lineups').forEach(r => {
        const season = parseInt(r[0], 10), wk = weekNumber(r[1]);
        if (!season || !wk || (parseFloat(r[3]) || 0) <= 0) return;
        weeks[season] = Math.max(weeks[season] || 0, wk);
        Object.values(lineupOf(r)).flat().forEach(p => {
            const k = normalizePlayerName(p.name), by = pts[k] = pts[k] || {};
            by[season] = (by[season] || 0) + p.pts;
        });
    });
    const played = {};
    Object.entries(weeks).forEach(([s, w]) => { played[s] = parseInt(s, 10) < latest ? 1 : Math.min(1, w / 17); });
    return (seasonPointsCache[league] = { pts, played });
}

// Average dynasty value of the top `n` players in this league's value format today
const marketTopCache = {};
function marketTopMean(league, n) {
    const key = `${league}||${n}`;
    if (key in marketTopCache) return marketTopCache[key];
    const vals = Object.entries(getValueFormat(league).players || {})
        .filter(([k]) => !PICK_KEY_RE.test(k)).map(([, v]) => v).sort((a, b) => b - a).slice(0, n);
    return (marketTopCache[key] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0);
}

// Owner totals for a list of graded picks: { owner: { picks, score, expected, ratio, grade } }
function draftOwnerTotals(picks, career = false) {
    const out = {};
    picks.filter(p => p.graded).forEach(p => {
        const o = out[p.owner] = out[p.owner] || { owner: p.owner, picks: [], score: 0, expected: 0 };
        o.picks.push(p);
        o.score += p.score;
        o.expected += p.expected;
    });
    Object.values(out).forEach(o => {
        o.ratio = (o.score + DRAFT_GRADE_SHRINK) / (o.expected + DRAFT_GRADE_SHRINK);
        o.grade = draftRatioLetter(o.ratio, career);
    });
    return out;
}

// Every draft in every league, each pick scored against what its slot usually returns:
// [{ league, season, kind, base, redraft, elapsed, provisional, reason, meanPts, meanVal, pointsWeight, picks: [...], owners: {...} }]
// reason: why it isn't graded. meanPts, meanVal: an average pick of the first 4 rounds, which counts as 1.00
function buildDraftGrades() {
    if (draftGradeCache) return draftGradeCache;
    const latest = parseInt(latestSeason(), 10) || new Date().getFullYear();
    const drafts = [];
    Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k])).forEach(league => {
        const rows = sectionRows(league, 'drafts');
        if (!rows.length) return;
        const groups = {};
        rows.forEach(r => { (groups[`${r[0]}||${r[1]}`] = groups[`${r[0]}||${r[1]}`] || []).push(r); });
        const idx = leaguePlayerSeasonPoints(league);
        const ungraded = leagueRules(league).ungraded_drafts || {};
        Object.values(groups).forEach(g => {
            const season = parseInt(g[0][0], 10), kind = String(g[0][1] || '').trim() || 'Rookie';
            const base = kind.split(' ')[0], redraft = base === 'Redraft';
            const picks = g.map(r => {
                const m = String(r[5] || '').match(/^(.*?)\s*\(([^()]+)\)$/);
                const price = (String(r[7] || '').match(/\$(\d+(?:\.\d+)?)/) || [])[1];
                return {
                    league, season, kind, round: parseInt(r[2], 10) || 0, pick: parseInt(r[3], 10) || 0,
                    team: String(r[4] || '').trim(), owner: getMasterOwner(r[4]),
                    name: m ? m[1].trim() : String(r[5] || '').trim(), pos: m ? m[2] : '',
                    via: String(r[6] || '').trim() ? getMasterOwner(r[6]) : '',
                    keeper: /keeper/i.test(String(r[7] || '')), price: price ? parseFloat(price) : null
                };
            }).sort((a, b) => a.pick - b.pick);
            // Pick within its round (1.03), and the slot that sets expectations: the overall pick, or for
            // an auction the price rank (most expensive = 1)
            const inRound = {};
            picks.forEach(p => { p.inRound = inRound[p.round] = (inRound[p.round] || 0) + 1; });
            if (picks.some(p => p.price != null)) [...picks].sort((a, b) => (b.price || 0) - (a.price || 0)).forEach((p, i) => { p.slot = i + 1; });
            else picks.forEach((p, i) => { p.slot = p.pick || i + 1; });

            const years = redraft ? [season] : Array.from({ length: DRAFT_GRADE_YEARS }, (_, i) => season + i);
            const elapsed = years.reduce((a, y) => a + (idx.played[y] || 0), 0) / years.length;
            picks.forEach(p => {
                const by = idx.pts[normalizePlayerName(p.name)] || {};
                p.pts = years.reduce((a, y) => a + (by[y] || 0), 0);
                p.value = redraft ? 0 : playerValueByName(p.name, league);
            });
            const d = { league, season, kind, base, redraft, picks, elapsed, provisional: elapsed < 0.999,
                reason: ungraded[String(season)] || '', key: `${league}||${season}||${kind}` };
            // Kickers and defenses are streamed, so their points say nothing about drafting; keepers weren't picks
            const pool = picks.filter(p => !p.keeper && !DRAFT_UNGRADED_POS.test(p.pos));
            // 1.00 = the average pick of the draft's first 4 rounds, so a 30-round startup (mostly
            // players who never mattered) is on the same scale as a 4-round rookie draft
            const teams = Math.max(1, picks.filter(p => p.round === 1).length);
            const top = pool.filter(p => p.slot <= teams * 4);
            const meanPts = top.reduce((a, p) => a + p.pts, 0) / (top.length || 1);
            const meanVal = top.reduce((a, p) => a + p.value, 0) / (top.length || 1);
            Object.assign(d, { meanPts, meanVal });
            if (!d.reason && !meanPts && !meanVal) d.reason = elapsed ? 'nobody from this draft has scored yet' : season < latest ? 'no lineups were saved for that season' : 'no games have been played yet';
            if (!d.reason) {
                // Points count fully once the window is played; until then today's value carries the grade.
                // An old class whose players have mostly retired holds little value today, so value only
                // gets the share of its weight that the class still holds next to today's market
                const market = marketTopMean(league, top.length);
                const valueShare = market ? Math.min(1, meanVal / market) : 1;
                const w = !meanVal ? 1 : !meanPts ? 0 : 1 - (1 - DRAFT_POINTS_WEIGHT * elapsed) * valueShare;
                d.pointsWeight = w;
                pool.forEach(p => {
                    p.graded = true;
                    // Capped, so one outlier (a veteran QB scoring in a class of rookies) can't swamp a draft
                    p.score = w * (meanPts ? Math.min(DRAFT_SCORE_CAP, p.pts / meanPts) : 0)
                        + (1 - w) * (meanVal ? Math.min(DRAFT_SCORE_CAP, p.value / meanVal) : 0);
                });
            }
            drafts.push(d);
        });
    });

    // What each slot returned in this draft: least squares of score on ln(slot) over its graded picks, so a
    // pick is judged against its own class (a deep class lifts every slot) and each draft's grades balance out
    drafts.forEach(d => {
        const graded = d.picks.filter(p => p.graded), n = graded.length;
        let curve = () => 1;
        if (n >= 2) {
            const xs = graded.map(p => Math.log(p.slot)), ys = graded.map(p => p.score);
            const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
            const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
            const b = sxx ? Math.min(0, xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx) : 0;
            curve = slot => Math.max(0.05, my + b * (Math.log(slot) - mx));
        }
        graded.forEach(p => {
            p.expected = curve(p.slot);
            p.diff = p.score - p.expected;
            p.grade = draftPickLetter(p.diff);
            p.provisional = d.provisional;
        });
        d.owners = draftOwnerTotals(d.picks);
    });
    drafts.sort((a, b) => b.season - a.season || a.league.localeCompare(b.league) || a.kind.localeCompare(b.kind));
    return (draftGradeCache = drafts);
}

// --- THE DRAFTS ON THE PAGE ---

function initDraftHistoryTab() {
    const drafts = buildDraftGrades();
    const owners = [...new Set(drafts.flatMap(d => d.picks.map(p => p.owner)))].filter(Boolean).sort((a, b) => a.localeCompare(b));
    const list = document.getElementById('drafts-owner'), before = list.value, link = new URLSearchParams(window.location.search);
    fillLeagueList('drafts-league', new Set(drafts.map(d => d.league)), { all: false });
    list.innerHTML = draftOptions(owners);
    [before, link.get('owner'), chatStore('chatWho'), 'Smokers Haven'].some(o => pickOption('drafts-owner', o));
    renderDraftHistory();
    renderDraftSkill();
    initDraftHitRates();
}

// season: the one to open. Without it a league opens on its newest draft and a manager on every year
function pickDraftMode(mode, season = '') {
    draftMode = mode;
    pickSegment('drafts-mode', mode);
    ['league', 'owner'].forEach(m => document.getElementById(`drafts-${m}`).closest('.field').classList.toggle('hidden', m !== mode));
    document.getElementById('drafts-season').innerHTML = season ? draftOptions([season]) : '';
}

function setDraftMode(mode, season) {
    pickDraftMode(mode, season);
    renderDraftHistory();
    updateUrlParams();
}

// ?league= or ?owner=, and &season= in a link to this page
function pickDraftsFromLink(params) {
    const owner = params.get('owner'), season = params.get('season') || '';
    if (!owner && !params.get('league')) return;
    pickOption('drafts-owner', owner);
    if (draftMode !== (owner ? 'owner' : 'league') || document.getElementById('drafts-season').value !== season) pickDraftMode(owner ? 'owner' : 'league', season);
}

function openDraftBoard(league, season) {
    pickOption('drafts-league', league);
    setDraftMode('league', season);
    window.scrollTo(0, 0);
}

function openManagerDrafts(owner) {
    pickOption('drafts-owner', owner);
    setDraftMode('owner');
    window.scrollTo(0, 0);
}

function renderDraftHistory() {
    const drafts = buildDraftGrades(), view = document.getElementById('drafts-view');
    const who = document.getElementById(`drafts-${draftMode}`).value;
    const mine = drafts.filter(d => draftMode === 'league' ? d.league === who : d.picks.some(p => p.owner === who));
    const seasons = [...new Set(mine.map(d => String(d.season)))], sel = document.getElementById('drafts-season'), was = sel.value;
    sel.innerHTML = (draftMode === 'owner' ? '<option value="">All years</option>' : '') + draftOptions(seasons);
    pickOption('drafts-season', was);
    const list = mine.filter(d => !sel.value || String(d.season) === sel.value);
    view.innerHTML = !list.length ? emptyNote('No drafts yet.') : draftMode === 'league' ? list.map(draftBoardHtml).join('') : managerDraftsHtml(who, list);
}

const draftOptions = list => list.map(x => `<option value="${escHtml(x)}">${escHtml(x)}</option>`).join('');
const draftName = d => escHtml(`${d.season} ${d.redraft ? '' : `${d.kind.toLowerCase()} `}draft`);
const draftOf = p => buildDraftGrades().find(d => d.league === p.league && d.season === p.season && d.kind === p.kind);
const draftGradeTag = grade => `<span class="tag w-9 justify-center px-0 ${/[AB]/.test(grade) ? 'tag-good' : /[DF]/.test(grade) ? 'tag-bad' : ''}">${grade}</span>`;
const vsExpected = ratio => `${plusMinus(Math.round(ratio * 100) - 100)}%`;
const pickAndPlayer = p => `${escHtml(p.name)}, ${p.season} ${draftPickLabel(p)}`;

// How settled the grades of a draft are: a label, and a sentence when there is more to say
function draftStatus(d) {
    if (d.reason) return ['Not graded', `${d.reason[0].toUpperCase()}${d.reason.slice(1)}.`];
    if (!d.provisional) return ['Final grades', ''];
    if (d.redraft) return ['Early grades', 'The season isn\'t over, so grades can still change.'];
    const played = Math.round(d.elapsed * DRAFT_GRADE_YEARS * 1000) / 1000;
    const now = !played ? 'none have been played yet' : Number.isInteger(played) ? `${played} ${played === 1 ? 'is' : 'are'} in the books` : `this is the ${ordinalSuffix(Math.ceil(played))}`;
    return ['Early grades', `${d.base === 'Startup' ? 'Startup picks' : 'Rookies'} are judged on their first ${DRAFT_GRADE_YEARS} seasons, and ${now}.`];
}

const gradeTile = (label, grade, value, note) => statTile(`<span class="flex items-center justify-between gap-2">${label}${draftGradeTag(grade)}</span>`, value, note);

// The best and the worst of some graded picks, as two tiles. note: what to say about a pick
function draftBestWorst(picks, note) {
    const sorted = [...picks].sort((a, b) => b.diff - a.diff), best = sorted[0], worst = sorted[sorted.length - 1];
    return gradeTile('Best pick', best.grade, escHtml(best.name), note(best))
        + (/[DF]/.test(worst.grade) ? gradeTile('Biggest miss', worst.grade, escHtml(worst.name), note(worst)) : statTile('Biggest miss', 'None', 'No grade below a C'));
}

// One draft: its best and worst pick, a grade for each manager, and the picks round by round
function draftBoardHtml(d, n) {
    const [label, text] = draftStatus(d), rounds = [...new Set(d.picks.map(p => p.round))], graded = d.picks.filter(p => p.graded);
    const managers = Object.values(d.owners).sort((a, b) => b.ratio - a.ratio), open = window.innerWidth < 640 ? 1 : 2;
    return `
        <section class="space-y-4">
            <div>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 class="section-title">${draftName(d)}</h2><span class="tag">${label}</span></div>
                <p class="section-sub">${leagueLink(d.league, { cls: 'link' })}, ${plural(rounds.length, 'round')}, ${plural(d.picks.length, 'pick')}. ${escHtml(text)}</p>
            </div>
            ${graded.length ? `<div class="grid grid-cols-2 gap-2 sm:gap-4">${draftBestWorst(graded, p => `${draftPickLabel(p)} by ${escHtml(p.owner)}`)}</div>` : ''}
            <div class="grid grid-cols-1 items-start gap-4 ${managers.length ? 'lg:grid-cols-[minmax(0,1fr)_19rem] stacked:grid-cols-1' : ''}">
                ${managers.length ? `
                <div class="card overflow-hidden lg:order-last stacked:order-none">
                    <h3 class="card-title border-b border-line px-4 py-3">Grades by manager</h3>
                    ${dataTable({
                        id: `draft-managers-${n}`, rows: managers, rank: true, first: window.innerWidth < 1024 ? 3 : 0, noun: 'managers', detail: managerPicksHtml, cols: [
                            { label: 'Manager', asc: true, value: o => o.owner, html: o => `${managerLink(o.owner)}<span class="note block">${vsExpected(o.ratio)} vs expected</span>` },
                            { label: 'Grade', num: true, value: o => o.ratio, html: o => draftGradeTag(o.grade) }
                        ]
                    })}
                </div>` : ''}
                <div class="space-y-3">
                    ${rounds.map((round, i) => draftRoundHtml(d, d.picks.filter(p => p.round === round), i < open, `draft-round-${n}-${round}`)).join('')}
                    ${rounds.length > open ? '<button type="button" onclick="toggleDraftRounds(this)" class="btn btn-sm">Open all rounds</button>' : ''}
                </div>
            </div>
        </section>`;
}

function draftRoundHtml(d, picks, open, id) {
    const graded = picks.filter(p => p.graded), best = graded.sort((a, b) => b.diff - a.diff)[0];
    return `
        <details class="expander overflow-hidden"${open ? ' open' : ''}>
            <summary><span class="shrink-0">Round ${picks[0].round}</span>${best ? `<span class="note min-w-0 truncate font-normal">Best: ${escHtml(best.name)}</span>` : ''}</summary>
            <div class="border-t border-line">${draftPicksTable(id, d, picks)}</div>
        </details>`;
}

function toggleDraftRounds(btn) {
    const rounds = [...btn.parentElement.querySelectorAll('details')], open = rounds.some(r => !r.open);
    rounds.forEach(r => { r.open = open; });
    btn.textContent = open ? 'Close all rounds' : 'Open all rounds';
}

// Picks of one draft, a row each. byManager: they are all one manager's, so their name is left out.
// min-w-32 is room for the longest name so far, so that only a longer one is ever split
function draftPicksTable(id, d, picks, { byManager = false } = {}) {
    const via = p => p.via ? `<span class="note block">via ${escHtml(p.via)}</span>` : '';
    return dataTable({
        id, rows: picks, sorted: 0, detail: p => draftPickHtml(p, d), cols: [
            { label: 'Pick', asc: true, value: p => p.pick, html: p => `<span class="tabular-nums text-slate-300">${draftPickLabel(p)}</span>${p.price === null ? '' : `<span class="note block">$${p.price}</span>`}` },
            { label: 'Player', asc: true, value: p => p.name, html: p => `<span class="font-semibold text-white">${escHtml(p.name)}</span> <span class="text-xs text-slate-400">${escHtml(p.pos)}${p.keeper ? ', keeper' : ''}</span>
                ${byManager ? via(p) : `<span class="note block [overflow-wrap:anywhere] sm:hidden">${escHtml(p.owner)}${p.via ? ` via ${escHtml(p.via)}` : ''}</span>`}` },
            !byManager && { label: 'Manager', from: 'sm', fold: false, asc: true, value: p => p.owner, html: p => `<div class="min-w-32 [overflow-wrap:anywhere]">${managerLink(p.owner)}${via(p)}</div>` },
            { label: 'Points', full: d.redraft ? `Points in ${d.season}` : `Points in the first ${DRAFT_GRADE_YEARS} seasons`, from: 'md', fold: false, num: true, value: p => p.pts, html: p => Math.round(p.pts).toLocaleString() },
            !d.redraft && { label: 'Trade value', from: 'md', fold: false, num: true, value: p => p.value, html: p => Math.round(p.value).toLocaleString() },
            !d.reason && { label: 'Grade', num: true, value: p => p.graded ? p.diff : null, html: p => p.graded ? draftGradeTag(p.grade) : '–' }
        ].filter(Boolean)
    });
}

// An opened pick: what the player returned next to an average early pick and to what was expected, and where the pick came from
function draftPickHtml(p, d) {
    const num = x => Math.round(x).toLocaleString(), rounds = Math.min(4, Math.max(...d.picks.map(x => x.round)));
    const rows = [
        [d.redraft ? `Points in ${d.season}` : d.provisional ? 'Points so far' : `Points in ${DRAFT_GRADE_YEARS} seasons`, num(p.pts), num(d.meanPts)],
        !d.redraft && ['Trade value now', num(p.value), num(d.meanVal)],
        p.graded && ['Return', p.score.toFixed(2), '1.00'], p.graded && ['Expected return', p.expected.toFixed(2), '']
    ].filter(Boolean);
    return `
        <div class="grid grid-cols-1 items-start gap-x-6 gap-y-3 lg:grid-cols-[minmax(max-content,1fr)_minmax(0,1fr)] stacked:grid-cols-1">
            <div class="well overflow-hidden"><table class="dt">
                ${p.graded ? `<thead><tr><th></th><th class="num">This pick</th><th class="num"><span class="inline-block max-w-[6rem] whitespace-normal">Average pick, rounds 1 to ${rounds}</span></th></tr></thead>` : ''}
                <tbody>${rows.map(([label, mine, average]) => `<tr><td class="text-slate-400">${label}</td><td class="num font-semibold text-white">${mine}</td>${p.graded ? `<td class="num">${average}</td>` : ''}</tr>`).join('')}</tbody>
            </table></div>
            <div class="space-y-2 text-sm text-slate-300">
                <p>${draftGradeReason(p, d)}</p>
                <p>Picked by ${managerLink(p.owner)}${p.via ? ` with ${escHtml(possessive(p.via))} pick. ${pickTradeHtml(d.league, d.season, p.round, p.via, p.owner)}` : ''}</p>
                <p>${playerLink(p.name, { label: `Every team ${escHtml(p.name)} has been on`, cls: 'link text-left' })}</p>
            </div>
        </div>`;
}

function draftGradeReason(p, d) {
    if (!p.graded) return p.keeper ? 'Keepers aren\'t graded.' : d.reason ? 'This draft isn\'t graded.' : 'Kickers and defenses aren\'t graded.';
    const off = Math.abs(p.diff).toFixed(2), w = Math.round(d.pointsWeight * 100);
    const capped = Math.max(d.meanPts && p.pts / d.meanPts, d.meanVal && p.value / d.meanVal) > DRAFT_SCORE_CAP;
    return [
        `The return is ${off === '0.00' ? 'exactly what was expected' : `${off} ${p.diff > 0 ? 'more' : 'less'} than expected`}, which makes it ${/^[AF]/.test(p.grade) ? 'an' : 'a'} ${p.grade}.`,
        !d.redraft && (w === 100 ? 'By now, only the points count.' : `Points count for ${w}% of it${d.provisional ? ' so far' : ''}, trade value for ${100 - w}%.`),
        capped && `A player can count for at most ${DRAFT_SCORE_CAP} average picks.`
    ].filter(Boolean).join(' ');
}

// One manager's picks in a draft with their grades, short enough for a narrow column
const managerPicksHtml = o => `
    ${draftPickList(o.picks)}
    <button type="button" data-owner="${escHtml(o.owner)}" onclick="openManagerDrafts(this.dataset.owner)" class="btn btn-sm mt-3">All their drafts</button>`;
const draftPickList = (picks, where = false) => `<ul class="well divided">${picks.map(p => `
    <li class="flex items-center gap-2 px-3 py-2">
        <span class="w-9 shrink-0 tabular-nums text-slate-400">${draftPickLabel(p)}</span>
        <span class="min-w-0 flex-1 break-words">${playerLink(p.name)} <span class="text-xs text-slate-400">${escHtml(p.pos)}</span>${where ? `<span class="note block">${p.season}, ${escHtml(p.league)}</span>` : ''}</span>
        ${draftGradeTag(p.grade)}
    </li>`).join('')}</ul>`;

// Every draft of one manager, or those of one year
function managerDraftsHtml(owner, drafts) {
    const rows = drafts.map(d => ({ d, picks: d.picks.filter(p => p.owner === owner), total: d.owners[owner] }));
    const graded = rows.flatMap(r => r.picks.filter(p => p.graded)), all = draftOwnerTotals(graded, drafts.length >= DRAFT_SKILL_MIN_DRAFTS)[owner];
    return `
        <section class="space-y-4">
            <div>
                <h2 class="section-title">${managerLink(owner, { cls: 'text-left hover:text-accent' })}</h2>
                <p class="section-sub">${plural(drafts.length, 'draft')} and ${plural(rows.reduce((n, r) => n + r.picks.length, 0), 'pick')}. Open a draft to see them.</p>
            </div>
            ${all ? `<div class="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4">
                <div class="col-span-2 sm:col-span-1">${gradeTile('All together', all.grade, vsExpected(all.ratio), `vs expected, from ${plural(all.picks.length, 'graded pick')}`)}</div>
                ${draftBestWorst(graded, p => `${p.season} ${draftPickLabel(p)}, ${escHtml(p.league)}`)}
            </div>` : ''}
            <div class="card overflow-hidden">${dataTable({
                id: 'manager-drafts', rows, first: 12, noun: 'drafts', sorted: 0, detail: (r, i) => `
                    <p class="note mb-2">${draftStatus(r.d).map(escHtml).join('. ')}</p>
                    <div class="well overflow-hidden">${draftPicksTable(`manager-draft-${i}`, r.d, r.picks, { byManager: true })}</div>
                    <button type="button" data-league="${escHtml(r.d.league)}" onclick="openDraftBoard(this.dataset.league, ${r.d.season})" class="btn btn-sm mt-3">See the whole draft</button>`,
                cols: [
                    { label: 'Draft', value: r => r.d.season, html: r => `<span class="font-semibold text-white">${draftName(r.d)}</span><span class="note block">${escHtml(r.d.league)}</span>` },
                    { label: 'Picks', from: 'sm', fold: false, num: true, value: r => r.picks.length, html: r => String(r.picks.length) },
                    { label: 'vs expected', num: true, value: r => r.total ? r.total.ratio : null, html: r => r.total ? vsExpected(r.total.ratio) : '–' },
                    { label: 'Grade', num: true, value: r => r.total ? r.total.ratio : null, html: r => r.total ? draftGradeTag(r.total.grade) : '–' }
                ]
            })}</div>
        </section>`;
}

// --- THE BEST DRAFTERS, AND THE BIGGEST STEALS AND BUSTS ---

function renderDraftSkill() {
    const kind = document.getElementById('drafts-skill-kind').value;
    const picks = buildDraftGrades().filter(d => kind === 'ALL' || d.base === kind).flatMap(d => d.picks.filter(p => p.graded));
    const totals = Object.values(draftOwnerTotals(picks, true)).map(t => ({
        ...t, drafts: new Set(t.picks.map(p => `${p.league}|${p.season}|${p.kind}`)).size, sorted: [...t.picks].sort((a, b) => b.diff - a.diff)
    })).sort((a, b) => b.ratio - a.ratio);
    const ranked = totals.filter(t => t.drafts >= DRAFT_SKILL_MIN_DRAFTS), others = totals.filter(t => t.drafts < DRAFT_SKILL_MIN_DRAFTS);
    document.getElementById('drafts-skill-tables').innerHTML = totals.length ? `
        ${ranked.length ? `<div class="card overflow-hidden">${draftersTable('drafters', ranked, true)}</div>` : ''}
        ${others.length ? `<details class="expander overflow-hidden"><summary>Fewer than ${DRAFT_SKILL_MIN_DRAFTS} drafts, not ranked</summary><div class="border-t border-line">${draftersTable('drafters-new', others, false)}</div></details>` : ''}`
        : emptyNote('No graded drafts yet.');

    // From final grades only: early ones still move a lot
    const final = picks.filter(p => !p.provisional).sort((a, b) => b.diff - a.diff);
    document.getElementById('drafts-steals').innerHTML = !final.length ? '' : [['Biggest steals', final.slice(0, 8)], ['Biggest busts', final.slice(-8).reverse()]].map(([title, rows]) => `
        <div class="card overflow-hidden">
            <h3 class="card-title border-b border-line px-4 py-3">${title}</h3>
            ${dataTable({
                id: title, rows, first: 5, noun: 'picks', detail: p => draftPickHtml(p, draftOf(p)), cols: [
                    { label: 'Pick', html: p => `<span class="font-semibold text-white">${escHtml(p.name)}</span> <span class="text-xs text-slate-400">${escHtml(p.pos)}</span><span class="note block">${p.season} ${draftPickLabel(p)} by ${escHtml(p.owner)}, ${escHtml(p.league)}</span>` },
                    { label: 'vs expected', num: true, html: p => plusMinus(p.diff, 2) }
                ]
            })}
        </div>`).join('') + '<p class="note lg:col-span-2">1.00 is what an average pick of the first 4 rounds returns. Only drafts with final grades count here.</p>';
}

// rows: draftOwnerTotals plus drafts (how many) and sorted (the picks, best first)
function draftersTable(id, rows, rank) {
    const best = t => t.sorted[0], worst = t => t.sorted[t.sorted.length - 1];
    const ends = t => { // up to 3 of the best and the worst, none in both
        const top = t.sorted.slice(0, Math.min(3, Math.ceil(t.sorted.length / 2)));
        return [['Best picks', top], ['Worst picks', t.sorted.slice(Math.max(top.length, t.sorted.length - 3)).reverse()]].filter(([, picks]) => picks.length);
    };
    return dataTable({
        id, rows, rank, first: 10, noun: 'managers', sorted: 6, detail: t => `
            <div class="grid grid-cols-1 gap-3 pt-2 md:grid-cols-2">
                ${ends(t).map(([title, picks]) => `<div><p class="eyebrow mb-1.5">${title}</p>${draftPickList(picks, true)}</div>`).join('')}
            </div>
            <button type="button" data-owner="${escHtml(t.owner)}" onclick="openManagerDrafts(this.dataset.owner)" class="btn btn-sm mt-3">All their drafts</button>`,
        cols: [
            { label: 'Manager', asc: true, value: t => t.owner, html: t => `${managerLink(t.owner)}<span class="note block sm:hidden">${vsExpected(t.ratio)} vs expected</span>` },
            { label: 'Drafts', from: 'sm', num: true, value: t => t.drafts, html: t => String(t.drafts) },
            { label: 'Picks', full: 'Graded picks', from: 'sm', num: true, value: t => t.picks.length, html: t => String(t.picks.length) },
            { label: 'A grades', full: 'Picks graded A or A+', from: 'md', num: true, value: t => t.picks.filter(p => p.grade[0] === 'A').length, html: t => String(t.picks.filter(p => p.grade[0] === 'A').length) },
            { label: 'Best pick', from: 'lg', fold: false, html: t => pickAndPlayer(best(t)) },
            { label: 'Biggest miss', from: 'lg', fold: false, html: t => /[DF]/.test(worst(t).grade) ? pickAndPlayer(worst(t)) : '–' },
            { label: 'vs expected', from: 'sm', fold: false, num: true, value: t => t.ratio, html: t => vsExpected(t.ratio) },
            { label: 'Grade', num: true, value: t => t.ratio, html: t => draftGradeTag(t.grade) }
        ]
    });
}

// --- HOW OFTEN ROOKIE PICKS TURN INTO STARTERS ---
let hitRateCache = null;

// Every graded-class rookie pick with its starts: [{ ...pick, starts, bestYear, hit, miss }] (HIT_STARTS and MISS_STARTS in
// config.js). A start in a week that doesn't count (weekCounts), such as a consolation game or a bye, isn't one
function rookieHitPicks() {
    if (hitRateCache) return hitRateCache;
    const latest = parseInt(latestSeason(), 10) || new Date().getFullYear();
    const startsByLeague = {};
    const leagueStarts = league => {
        if (startsByLeague[league]) return startsByLeague[league];
        const starts = {}, seasons = new Set();
        sectionRows(league, 'lineups').forEach(r => {
            const season = parseInt(r[0], 10);
            if (!season || (parseFloat(r[3]) || 0) <= 0) return;
            seasons.add(season);
            if (weekCounts(league, season, weekNumber(r[1]), getMasterOwner(r[2]))) lineupOf(r).starters.forEach(p => {
                const k = normalizePlayerName(p.name), by = starts[k] = starts[k] || {};
                by[season] = (by[season] || 0) + 1;
            });
        });
        return (startsByLeague[league] = { starts, seasons });
    };
    const picks = [];
    buildDraftGrades().filter(d => d.base === 'Rookie' && !d.reason).forEach(d => {
        const idx = leagueStarts(d.league);
        const done = d.season < latest || !!(seasonOf(d.league, d.season) || {}).complete;
        if (!done || !idx.seasons.has(d.season)) return;
        d.picks.filter(p => !p.keeper && p.name && !DRAFT_UNGRADED_POS.test(p.pos)).forEach(p => {
            const by = idx.starts[normalizePlayerName(p.name)] || {};
            const years = Array.from({ length: DRAFT_GRADE_YEARS }, (_, i) => by[d.season + i] || 0);
            const best = Math.max(...years);
            picks.push({ ...p, starts: years.reduce((a, b) => a + b, 0), bestYear: best, hit: best >= HIT_STARTS, miss: best <= MISS_STARTS });
        });
    });
    return (hitRateCache = picks);
}

function initDraftHitRates() {
    fillLeagueList('drafts-hit-league', new Set(rookieHitPicks().map(p => p.league)));
    renderDraftHitRates();
}

function renderDraftHitRates() {
    const league = document.getElementById('drafts-hit-league').value, box = document.getElementById('drafts-hit-tables');
    const picks = rookieHitPicks().filter(p => league === 'ALL' || p.league === league);
    if (!picks.length) { box.innerHTML = emptyNote('No rookie class has finished a season yet.'); return; }
    const classes = picks.map(p => p.season), first = Math.min(...classes), last = Math.max(...classes), latest = Number(latestSeason());
    const early = picks.filter(p => p.round <= 2);
    box.innerHTML = `
        <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            ${hitTableHtml('hits-slot', 'By draft slot', 'Slot', HIT_BUCKETS.map(b => ({ label: b.label.replace('-', ' to '), picks: picks.filter(b.test) })))}
            ${hitTableHtml('hits-position', 'By position, rounds 1 and 2', 'Position', [['Quarterbacks', 'QB'], ['Running backs', 'RB'], ['Wide receivers', 'WR'], ['Tight ends', 'TE']].map(([label, pos]) => ({ label, picks: early.filter(p => p.pos === pos) })))}
        </div>
        <p class="note">${plural(picks.length, 'pick')} from the ${first === last ? `${first} rookie class` : `${first} to ${last} rookie classes`}, without kickers and defenses. Players from the last ${DRAFT_GRADE_YEARS - 1} classes can still turn into hits.${last < latest ? ` The ${latest} class joins once the season is over.` : ''}</p>`;
}

function hitTableHtml(id, title, label, groups) {
    const share = (n, g) => n / g.picks.length, starts = g => g.picks.reduce((a, p) => a + p.starts, 0) / g.picks.length;
    const hits = g => share(g.picks.filter(p => p.hit).length, g), misses = g => share(g.picks.filter(p => p.miss).length, g);
    return `
        <div class="card overflow-hidden">
            <h3 class="card-title border-b border-line px-4 py-3">${title}</h3>
            ${dataTable({
                id, rows: groups.filter(g => g.picks.length), detail: g => hitPicksHtml(`${id}-${g.label}`, g.picks), cols: [
                    { label, html: g => `<span class="font-semibold text-white">${escHtml(g.label)}</span><span class="note block">${plural(g.picks.length, 'pick')}</span>` },
                    { label: 'Hits', num: true, value: hits, html: g => `<span class="font-semibold text-white">${pct(hits(g))}</span><span class="ml-auto mt-1 block w-14">${meter(hits(g))}</span>` },
                    { label: 'Misses', num: true, value: misses, html: g => pct(misses(g)) },
                    { label: 'Starts per pick', from: 'sm', num: true, value: starts, html: g => starts(g).toFixed(1) }
                ]
            })}
        </div>`;
}

// The picks behind one row, most starts first
const hitPicksHtml = (id, picks) => `<div class="pt-1">${moreList(id, [...picks].sort((a, b) => b.starts - a.starts), p => `
    <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <div class="min-w-0">
            <p class="break-words">${playerLink(p.name)} <span class="text-xs text-slate-400">${escHtml(p.pos)}</span></p>
            <p class="note break-words">${p.season} ${draftPickLabel(p)} by ${escHtml(p.owner)}, ${escHtml(p.league)}</p>
        </div>
        <span class="tag w-14 justify-center px-0 sm:order-last ${p.hit ? 'tag-good' : p.miss ? 'tag-bad' : ''}">${p.hit ? 'Hit' : p.miss ? 'Miss' : 'Neither'}</span>
        <p class="note col-span-2 sm:col-span-1">${p.starts ? `${plural(p.starts, 'start')}, ${p.bestYear} in the best season` : 'No starts'}</p>
    </div>`, { first: 8, noun: 'picks', cls: 'well divided' })}</div>`;
