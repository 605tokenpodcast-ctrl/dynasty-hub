// trade-grades.js: the Trade Log's two grades per side (shared by tabs/trades.js and tabs/trade-synergy.js).
//  - Deal grade, "was it fair on the day?": every item valued on the trade date by one source (DynastyProcess,
//    precomputed into trade_values.json "deal" by scripts/sync_trade_values.py, picks at their projected tier),
//    curved with DEAL_STUD_POWER so one star beats a pile of depth (DEAL_PRIOR_VALUE cushions tiny trades). Available right away; n/a before April 2019.
//  - Outcome grade, "how did it play out?": over the existing grading window (3 years; a picks-only trade's
//    rookies' first 3 seasons; a redraft trade's season), each side's share of points over replacement in weeks
//    its new players STARTED, dynasty value still on the team at the end (or today), and team success
//    (playoffs/title in seasons they started), blended by OUTCOME_WEIGHTS (OUTCOME_PRIORS cushion small stakes). Pending trades show it in progress.
//  - In the RSO leagues players come with contracts, so there the deal grade counts what each one is worth beyond his pay
//    (rsoDealGrade). They have no outcome grade: RSO has no lineups to copy.
// Both read as a margin ("won by 18%") and a letter from GRADE_LETTER_STEPS. Settings live in config.js.
// Classic script, loaded after hub-data.js and before tabs/*.js. Top-level code only declares functions/state;
// the data functions run at render time (they use tabs/trades.js and hub-data.js helpers).

// --- Pure math (tests/grades.mjs) ---

// Curved score of a side's item values: sum of (value / 1000) ^ power
function studScore(values, power = DEAL_STUD_POWER) {
    return values.reduce((a, v) => a + Math.pow(Math.max(0, Number(v) || 0) / 1000, power), 0);
}

// Each side's share of a total, with an optional cushion added to every side first (null when nobody has anything)
function sharesOf(scores, prior = 0) {
    const raw = scores.reduce((a, b) => a + Math.max(0, b), 0);
    if (!(raw > 0)) return null;
    const total = raw + prior * scores.length;
    return scores.map(s => (Math.max(0, s) + prior) / total);
}

// Blend of several measures' shares: [{ weight, scores: [per side], prior }]. A measure with nothing on any side
// drops out and the others are re-weighted; null when every measure is empty.
function blendShares(parts, sides) {
    const live = parts.map(p => ({ w: p.weight, sh: sharesOf(p.scores, p.prior || 0) })).filter(p => p.w > 0 && p.sh);
    const wsum = live.reduce((a, p) => a + p.w, 0);
    if (!wsum) return null;
    return Array.from({ length: sides }, (_, i) => live.reduce((a, p) => a + p.w * p.sh[i], 0) / wsum);
}

// Margin of one side: its share minus the average other side's, scaled so two teams read as
// share - other share (0.59 vs 0.41 = +0.18), clamped to [-1, 1]
function tradeMargin(share, sides) {
    if (sides < 2) return 0;
    const others = (1 - share) / (sides - 1);
    return Math.max(-1, Math.min(1, share - others));
}

// Letter from a margin, symmetric: +0.3 = A-, -0.3 = C; within ±0.1 = B for both sides
function marginLetter(m) {
    const step = GRADE_LETTER_STEPS.find(([t]) => Math.abs(m) >= t - 1e-9);
    return !step ? 'B' : m > 0 ? step[1] : step[2];
}

// "won by 18%" / "lost by 18%" / "even"
function marginText(m) {
    const pct = Math.round(Math.abs(m) * 100);
    return pct < 5 ? (pct ? `even (±${pct}%)` : 'even') : `${m > 0 ? 'won' : 'lost'} by ${pct}%`;
}

const bestSide = sides => [...sides].sort((a, b) => b.margin - a.margin)[0];

// "🦈 X won by 76%, a fleecing", "✅ X won by 18%", "⚖️ Even (±3%)" as plain text: fleeced = an A+, even = a B for both
function gradeVerdictText(sides) {
    const best = bestSide(sides);
    const pct = Math.round(best.margin * 100);
    const letter = marginLetter(best.margin);
    return letter === 'B' ? `⚖️ Even${pct ? ` (±${pct}%)` : ''}` : letter === GRADE_LETTER_STEPS[0][1] ? `🦈 ${best.owner} won by ${pct}%, a fleecing` : `✅ ${best.owner} won by ${pct}%`;
}

// Both grades of one trade, worked out once: { deal, outcome }. t: a trade from buildHubData or everyTrade
const tradeGradeCache = new WeakMap(); // the trade's row -> its grades
function hubTradeGrades({ row, league, ts }) {
    if (!tradeGradeCache.has(row)) tradeGradeCache.set(row, { deal: dealGrade(row, league, ts), outcome: outcomeGrade(row, league, ts) });
    return tradeGradeCache.get(row);
}

// The grade that says who won: the outcome once it has started counting ("so far" while in progress), else the deal
// grade. { kind: 'outcome' | 'deal', progress, g } or null when neither has letters.
function tradeHeadlineGrade(grades) {
    const o = grades.outcome;
    if ((o.status === 'graded' || o.status === 'progress') && !o.empty && o.sides.length && o.sides[0].letter) return { kind: 'outcome', progress: o.status === 'progress', g: o };
    if (grades.deal.status === 'graded') return { kind: 'deal', progress: false, g: grades.deal };
    return null;
}

// One grade as a sentence for the page, without its full stop: "FloridaBills is ahead by 25% so far". Takes what
// tradeHeadlineGrade returns
function gradeSentence({ kind, progress, g }) {
    const best = bestSide(g.sides), others = g.sides.filter(s => s !== best), letter = marginLetter(best.margin);
    const when = kind === 'deal' ? ' on the day' : progress ? ' so far' : '', by = `by ${Math.round(best.margin * 100)}%${when}`;
    if (letter === 'B') return `An even trade${when}`;
    if (letter === 'A+') return `${best.owner} ${progress ? 'is fleecing' : 'fleeced'} ${others.length > 1 ? 'everyone' : others[0].owner} ${by}`;
    return `${best.owner} ${progress ? 'is ahead' : 'won'} ${by}`;
}

// An outcome with nothing to count on either side
const emptyOutcomeText = o => o.status === 'progress' ? 'Neither side has anything to show for it yet' : 'Neither side got anything out of it';

// The same sentence for the grade that says who won, or why there isn't one
function tradeVerdict(grades) {
    const h = tradeHeadlineGrade(grades);
    return h ? gradeSentence(h) : grades.outcome.empty ? emptyOutcomeText(grades.outcome) : 'Not graded';
}

// How one manager did in these trades, by the same grade: { w, l, t, open }. t: even trades, open: not graded
function tradeRecordOf(owner, trades) {
    const rec = { w: 0, l: 0, t: 0, open: 0 };
    trades.forEach(t => {
        const h = tradeHeadlineGrade(hubTradeGrades(t)), side = h && h.g.sides.find(s => s.owner === owner);
        rec[!side ? 'open' : side.letter === 'B' ? 't' : side.margin > 0 ? 'w' : 'l']++;
    });
    return rec;
}

// That record in words: "Won 2 of 7 trades, 1 even". at: where, like " in Fish's League"
function tradesWonText({ w, l, t, open }, at = '') {
    const n = w + l + t + open;
    if (open === n) return `Not graded yet${at}`;
    if (n === 1) return `${w ? 'Won that trade' : l ? 'Lost that trade' : 'An even trade'}${at}`;
    return [`Won ${w || 'none'} of ${n} trades${at}`, t && `${t} even`, open && `${open} not graded yet`].filter(Boolean).join(', ');
}

// One line for text (chat, notes): "Deal: ✅ A won by 18% (A: A-, B: C) · Outcome so far: ⚖️ Even (A: B, B: B)".
// Only the deal in an RSO league
function tradeGradeText(grades) {
    const letters = g => g.sides.map(s => `${s.owner}: ${s.letter}`).join(', ');
    const o = grades.outcome, d = grades.deal;
    const parts = [d.status === 'graded' ? `Deal: ${gradeVerdictText(d.sides)} (${letters(d)})` : `Deal: n/a (${d.reason})`];
    if (o.reason === NO_LINEUPS) return parts[0];
    if (o.status === 'pending') parts.push(`Outcome: waiting for the rookie draft`);
    else if (o.status === 'nodata' || o.status === 'na') parts.push(`Outcome: n/a (${o.reason})`);
    else if (o.empty) parts.push(`Outcome${o.status === 'progress' ? ' so far' : ''}: nothing earned on either side`);
    else parts.push(`Outcome${o.status === 'progress' ? ' so far' : ''}: ${gradeVerdictText(o.sides)} (${letters(o)})`);
    return parts.join(' · ');
}

// Best and worst of already-scored trades for one owner (each item has a headline margin).
// Worst only when they clearly lost (B- or worse, a 10%+ deficit — the old "under 45% of the value" cut).
// A lone losing trade is the worst, not the best.
function pickTradeHighlights(scored) {
    const sorted = [...scored].sort((a, b) => b.margin - a.margin);
    if (!sorted.length) return { best: null, worst: null };
    const last = sorted[sorted.length - 1];
    const lost = last.margin <= -0.1 + 1e-9;
    if (sorted.length === 1) return lost ? { best: null, worst: last } : { best: sorted[0], worst: null };
    return { best: sorted[0], worst: lost ? last : null };
}

// Value at a percentile (0..1) of a list of numbers, linear between ranks; 0 for an empty list
function percentileOf(nums, p) {
    if (!nums.length) return 0;
    const s = Float64Array.from(nums).sort();
    const x = (s.length - 1) * p, lo = Math.floor(x), hi = Math.ceil(x);
    return s[lo] + (s[hi] - s[lo]) * (x - lo);
}

// Shares, margins and letters for a list of per-side scores (or ready-made shares)
function gradeSides(shares) {
    return shares.map(sh => {
        const margin = tradeMargin(sh, shares.length);
        return { share: sh, margin, letter: marginLetter(margin) };
    });
}

// --- Contracts, in the RSO leagues ---

const NO_LINEUPS = 'the lineups of the RSO leagues aren\'t saved';

// What the players in a trade are paid from that season on: { "Keaton Mitchell (RB)": { pay: [4174164, 4666667], through: 2027,
// about: false } }. about: the pay is a guess. Other leagues have the trade's number in that column
function tradeContracts(r) {
    return Object.fromEntries([...String(r[5] || '').matchAll(/([^;]+?): (about )?(\$[\d,]+(?: \/ \$[\d,]+)*) through (\d{4})(?:; |$)/g)]
        .map(([, label, about, pay, through]) => [label, { pay: pay.split(' / ').map(p => Number(p.replace(/[$,]/g, ''))), through: Number(through), about: !!about }]));
}

// "$4.2M", "$147K"
const payText = n => n >= 999500 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1000)}K`;

// This season's pay: "$4.2M", "about $4.2M"
const salaryText = c => `${c.about ? 'about ' : ''}${payText(c.pay[0])}`;

// "$4.2M through 2028"
const contractText = c => `${salaryText(c)} through ${c.through}`;

// The entry of a year in a table by year, or the last one before it
const latestYear = (table, year) => table[year] ?? table[Math.max(...Object.keys(table).map(Number).filter(y => y <= year), Math.min(...Object.keys(table).map(Number)))];

// What a player with this trade value would cost at an RSO auction, per year, in millions
function auctionPrice(value, pos, season) {
    const { scale, power, less, notReceiver, min } = RSO_PRICE;
    return Math.max(min, latestYear(RSO_CAP, season) * (scale * Math.pow(Math.max(0, value) / 1000, power) - less) * (pos === 'WR' ? 1 : notReceiver));
}

// What a contract is worth to the team that takes it over, in millions: the auction price less the pay, for every year left.
// After week 1 this season counts for the weeks that are left of 17
function contractWorth({ pay }, value, pos, season, week) {
    const price = auctionPrice(value, pos, season), thisSeason = week > 1 ? Math.max(0, 18 - week) / 17 : 1;
    return pay.reduce((a, p, i) => a + (i ? 1 : thisSeason) * (price - p / 1e6), 0);
}

// What a pick is worth, in millions: a rookie's 4 years at the price of the pick's trade value, less what a rookie picked there is
// paid. tier: Early, Mid or Late, or null for the average of the three
function pickWorth(value, year, round, tier, season) {
    const shares = RSO_ROOKIE_PAY.share[Math.min(3, round)], share = shares[tier] || (shares.Early + shares.Mid + shares.Late) / 3;
    return 4 * auctionPrice(value, 'WR', season) - share * latestYear(RSO_ROOKIE_PAY.first, year);
}

// What one side got, in a few words each: "Keaton Mitchell (RB, $4.2M through 2028)", "2027 Rd 1 pick". items: from buildHubData
function tradeItemTexts(items, row) {
    const contracts = tradeContracts(row);
    return items.map(({ label }) => contracts[label] ? shortTradeItem(label).replace(/\)$/, `, ${contractText(contracts[label])})`) : shortTradeItem(label));
}

// --- Data ---

// Player key: Sleeper id when the name (and position) is known in player_meta.json, else the normalized name
let tradePlayerIdIndex = null;
function tradePlayerKey(name, pos) {
    if (!tradePlayerIdIndex) {
        tradePlayerIdIndex = {};
        Object.entries(playerMetaIds || {}).forEach(([id, label]) => {
            const m = String(label).match(/^(.*?)\s*\(([^()]+)\)$/);
            const n = normalizePlayerName(m ? m[1] : label), p = m ? m[2] : '';
            [n, `${n}|${p}`].forEach(k => { tradePlayerIdIndex[k] = tradePlayerIdIndex[k] === undefined ? id : (tradePlayerIdIndex[k] === id ? id : null); });
        });
    }
    const n = normalizePlayerName(name);
    const id = (pos && tradePlayerIdIndex[`${n}|${pos}`]) || tradePlayerIdIndex[n];
    return id ? 'id:' + id : 'n:' + n;
}

// Per league: replacement levels and every started week, keyed "owner||player key":
// { starts: { key: [{ ts, season, pts, por }] }, seen: { key: [ts] } (any week on the roster), weeks: [ts],
//   ownerWeeks: { owner: [ts] } (weeks with a lineup row), seasons }. Starts and replacement levels leave out the weeks that
// don't count (weekCounts), such as consolation games and byes. Only players who were in one of the league's trades have starts
// and seen. Each is also filed under his plain name ("n:..."), for a trade label whose name is shared by two players and has no
// position to tell them apart.
const tradeStartsCache = {};
function tradeStartsIndex(leagueName) {
    if (tradeStartsCache[leagueName]) return tradeStartsCache[leagueName];
    const rows = [];
    sectionRows(leagueName, 'lineups').forEach(r => {
        const season = parseInt(r[0], 10), wk = weekNumber(r[1]), owner = getMasterOwner(r[2]);
        if (!season || !wk) return;
        rows.push({ season, ts: nflWeekSunday(season, wk), owner, counts: weekCounts(leagueName, season, wk, owner), ...lineupOf(r) });
    });
    const byPos = {};
    rows.filter(w => w.counts).forEach(w => w.starters.forEach(p => {
        const k = `${w.season}|${p.pos}`;
        (byPos[k] = byPos[k] || []).push(p.pts);
    }));
    const repl = {};
    Object.entries(byPos).forEach(([k, pts]) => { repl[k] = percentileOf(pts, REPLACEMENT_PERCENTILE); });
    const starts = {}, seen = {}, weeks = new Set(), seasons = new Set(), ownerWeeks = {};
    const traded = new Set(sectionRows(leagueName, 'trades').flatMap(r => tradeSidesOf(r[4])).flatMap(side => side.items).map(item => normalizePlayerName(tradeItemPlayerName(item))));
    rows.forEach(w => {
        weeks.add(w.ts); seasons.add(w.season);
        (ownerWeeks[w.owner] = ownerWeeks[w.owner] || new Set()).add(w.ts);
        [w.starters, w.bench].forEach(list => list.forEach(p => {
            const name = normalizePlayerName(p.name);
            if (!traded.has(name)) return;
            const start = w.counts && list === w.starters && { ts: w.ts, season: w.season, pts: p.pts, por: Math.max(0, p.pts - (repl[`${w.season}|${p.pos}`] || 0)) };
            const key = tradePlayerKey(p.name, p.pos), plain = 'n:' + name;
            (key === plain ? [key] : [key, plain]).forEach(x => {
                const k = `${w.owner}||${x}`;
                if (start) (starts[k] = starts[k] || []).push(start);
                (seen[k] = seen[k] || []).push(w.ts);
            });
        }));
    });
    Object.keys(ownerWeeks).forEach(o => { ownerWeeks[o] = [...ownerWeeks[o]].sort((a, b) => a - b); });
    return (tradeStartsCache[leagueName] = { repl, starts, seen, weeks: [...weeks].sort((a, b) => a - b), ownerWeeks, seasons });
}

// Current rosters: "owner||player key" for every rostered player (for value still held while pending)
const tradeRosterCache = {};
function tradeRosterSet(leagueName) {
    if (tradeRosterCache[leagueName]) return tradeRosterCache[leagueName];
    const out = new Set();
    sectionRows(leagueName, 'rosters').forEach(r => {
        const owner = getMasterOwner(r[0]);
        String(r[3] || '').split(/,\s*(?![^()]*\))/).forEach(s => {
            const m = s.trim().match(/^(.*?)\s*\(([A-Z/]+)(?:\s*-\s*[A-Z]+)?\)$/);
            if (m) out.add(`${owner}||${tradePlayerKey(m[1], m[2])}`);
        });
    });
    return (tradeRosterCache[leagueName] = out);
}

// Current picks per owner, from the rosters section: { owner: { any: Set("2027|2"), from: Set("2027|2|orig owner") } }.
// null when the league has no rosters rows (then unused picks count as still held).
const tradePickCache = {};
function tradePickOwners(leagueName) {
    if (leagueName in tradePickCache) return tradePickCache[leagueName];
    const out = {};
    sectionRows(leagueName, 'rosters').forEach(r => {
        const o = out[getMasterOwner(r[0])] = { any: new Set(), from: new Set() };
        String(r[4] || '').split(',').forEach(s => { const m = s.match(/(\d{4}).*?Round\s+(\d+)/i); if (m) o.any.add(`${m[1]}|${+m[2]}`); });
        String(r[5] || '').split('|').forEach(s => {
            const m = s.match(/(\d{4})\s+Round\s+(\d+)\s+from\s+(.+)/i);
            if (m) o.from.add(`${m[1]}|${+m[2]}|${getMasterOwner(m[3].trim())}`);
        });
    });
    return (tradePickCache[leagueName] = Object.keys(out).length ? out : null);
}

// Whose pick a traded one was to begin with; null when the label doesn't say, because it was the own pick of the side
// that gave it
function tradePickOrigin(label) {
    const m = String(label).match(/\(originally from ((?:[^()]|\([^()]*\))*)\)/);
    return m ? getMasterOwner(m[1].trim()) : null;
}

// Does `owner` still hold this unused traded pick? True when the rosters data can't tell.
function tradePickHeld(label, owner, sides, picks) {
    const m = String(label).match(/^(\d{4})\s+Round\s+(\d+)/i);
    if (!m || !picks || !picks[owner]) return true;
    const others = sides.filter(sd => sd.owner !== owner);
    const orig = tradePickOrigin(label) || (others.length === 1 ? others[0].owner : null);
    if (!orig) return true;
    return orig === owner ? picks[owner].any.has(`${m[1]}|${+m[2]}`) : picks[owner].from.has(`${m[1]}|${+m[2]}|${orig}`);
}

// Saved value of one item: keyed "side index|label" when the same label is on both sides (a swap of own picks)
const tradeItemValue = (vals, i, label) => (vals ? vals[`${i}|${label}`] ?? vals[label] ?? 0 : 0);

// "A received: [x, y] <---> B received: [z]" -> [{ team, owner, items: [labels] }]
function tradeSidesOf(breakdown) {
    return String(breakdown || '').split(' <---> ').map(side => {
        const m = side.match(/^(.*?) received: \[(.*)\]$/);
        if (!m) return null;
        return { team: m[1].trim(), owner: getMasterOwner(m[1].trim()), items: m[2] === 'Nothing' ? [] : m[2].split(/,\s*(?![^()]*\))/).map(s => s.trim()) };
    }).filter(Boolean);
}

// Player an item stands for, with position: the player, or who a pick became (null for an unused pick)
function tradeItemPlayer(label) {
    const name = tradeItemPlayerName(label);
    if (!name) return null;
    const pos = (String(label).match(/Resulted in drafting:.*\(([A-Z/]+)\)\s*$/) || String(label).match(/^[^(]*\(([A-Z/]+)/) || [])[1] || '';
    return { name, pos };
}

const DEAL_HISTORY_START = new Date(2019, 3, 6).getTime(); // first DynastyProcess snapshot

// The deal grade in an RSO league, from the trade values of the day and the contracts. Each side got the worth of its items added
// up, and a bad contract counts against the side that takes it on. The margin is the difference between the sides, as a share of
// everything that changed hands
function rsoDealGrade(r, sides, deal) {
    const contracts = tradeContracts(r), season = parseInt(r[0], 10), week = weekNumber(r[2]);
    const out = sides.map((sd, i) => ({ owner: sd.owner, items: sd.items.map(label => {
        const value = tradeItemValue(deal.values, i, label), tier = tradeItemValue(deal.tiers, i, label) || null, pick = /^\d{4}\s+Round/i.test(label) && parsePickSlot(label);
        if (pick) return { label, value, tier, worth: pickWorth(value, pick.yr, pick.rd, tier, season) };
        const contract = contracts[label], { pos } = tradeItemPlayer(label);
        return { label, value, tier, contract, price: auctionPrice(value, pos, season), worth: contract ? contractWorth(contract, value, pos, season, week) : null };
    }) }));
    const unknown = out.flatMap(sd => sd.items).filter(x => x.worth === null).map(x => tradeItemPlayerName(x.label));
    if (unknown.length) return { status: 'na', reason: unknown.length > 1 ? `the contracts of ${nameList(unknown)} aren't known` : `${unknown[0]}'s contract isn't known` };
    out.forEach(sd => { sd.value = sd.items.reduce((a, x) => a + x.worth, 0); });
    const all = out.flatMap(sd => sd.items).reduce((a, x) => a + Math.abs(x.worth), 0), margin = (out[0].value - out[1].value) / (all + 2 * RSO_PRIOR_WORTH);
    gradeSides([(1 + margin) / 2, (1 - margin) / 2]).forEach((g, i) => Object.assign(out[i], g));
    return { status: 'graded', asOf: deal.as_of, sides: out };
}

// { status: 'graded' | 'na', reason, asOf, sides: [{ owner, value, score, share, margin, letter,
//   items: [{ label, value, tier }] }] }. In an RSO league an item also has its worth, a player his price and contract too, and a
// side's value is the worth of what it got
function dealGrade(r, leagueName, ts) {
    const entry = tradeValuesAtGrade[tradeValueKey(leagueName, r)] || {};
    const sides = tradeSidesOf(r[4]);
    if (sides.length < 2) return { status: 'na', reason: 'only one side of it is known' };
    if (leagueRules(leagueName).type === 'redraft') return { status: 'na', reason: 'trade values are for dynasty leagues, and this is a redraft league' };
    const deal = entry.deal;
    if (!deal) return { status: 'na', reason: ts && ts < DEAL_HISTORY_START ? 'trade values only go back to April 2019' : 'the trade values for that day aren\'t in yet' };
    if (isHistoryOnly(leagueName)) return rsoDealGrade(r, sides, deal);
    const out = sides.map((sd, i) => {
        const items = sd.items.map(label => ({ label, value: tradeItemValue(deal.values, i, label), tier: tradeItemValue(deal.tiers, i, label) || null }));
        return { owner: sd.owner, items, value: items.reduce((a, i) => a + i.value, 0), score: studScore(items.map(i => i.value)) };
    });
    const shares = sharesOf(out.map(s => s.score), studScore([DEAL_PRIOR_VALUE]));
    if (!shares) return { status: 'na', reason: 'nothing in it had a trade value that day' };
    gradeSides(shares).forEach((g, i) => Object.assign(out[i], g));
    return { status: 'graded', asOf: deal.as_of, sides: out };
}

// { status: 'graded' | 'progress' | 'pending' | 'nodata' | 'na', end, through, redraft, pickOnly, valueAsOf,
//   sides: [{ owner, por, starts, valueHeld, valueScore, success, seasons: [..], share, margin, letter, items }] }
function outcomeGrade(r, leagueName, ts, now = Date.now()) {
    const sides = tradeSidesOf(r[4]);
    if (sides.length < 2) return { status: 'na', reason: 'only one side of it is known' };
    if (isHistoryOnly(leagueName)) return { status: 'na', reason: NO_LINEUPS };
    const season = parseInt(r[0], 10) || 0;
    const redraft = leagueRules(leagueName).type === 'redraft';
    const pickYears = redraft ? null : pickOnlyYears(r[4]);
    const endDate = new Date(ts);
    endDate.setFullYear(endDate.getFullYear() + TRADE_GRADE_YEARS);
    const end = redraft ? nflWeekSunday(season, 18) + 2 * 86400000
        : pickYears ? new Date(Math.max(...pickYears) + TRADE_GRADE_YEARS, 5, 1).getTime() : endDate.getTime();
    const final = now >= end || (redraft && seasonOf(leagueName, season)?.complete);
    const through = final ? end : now;
    const out = { status: final ? 'graded' : 'progress', end, through, redraft, pickOnly: !!pickYears, sides: [] };
    if (pickYears && now < new Date(Math.min(...pickYears), 8, 1).getTime()) return { ...out, status: 'pending' };

    const idx = tradeStartsIndex(leagueName);
    const first = pickYears ? Math.min(...pickYears) : new Date(ts).getFullYear() - 1;
    for (let s = first; s <= new Date(through).getFullYear(); s++) {
        if (nflWeekSunday(s, 1) <= through && nflWeekSunday(s, 18) > ts && nflWeekSunday(s, 1) < now && !idx.seasons.has(s)) return { ...out, status: 'nodata', reason: 'some lineups from those years are missing' };
    }

    // Value still held: values on the grading date ("final"; older saves only have "grade"), today's while pending
    // ("now"), all DynastyProcess
    const entry = tradeValuesAtGrade[tradeValueKey(leagueName, r)] || {};
    const vals = redraft ? null : final ? (entry.final || entry.grade || null) : (entry.now || null);
    const roster = final ? null : tradeRosterSet(leagueName);
    const picks = final ? null : tradePickOwners(leagueName);

    const graded = sides.map((sd, si) => {
        // Grading date in the past: still on the team = on its lineup (start or bench) in the team's last 4 weeks
        // with a lineup row before it
        const lastWeeks = final ? (idx.ownerWeeks[sd.owner] || []).filter(w => w <= through).slice(-4) : [];
        const bySeason = {};
        const items = sd.items.map(label => {
            const pl = tradeItemPlayer(label);
            const key = pl ? `${sd.owner}||${tradePlayerKey(pl.name, pl.pos)}` : null;
            const [from, to] = pickYears ? rookieWindow(parseInt(label, 10)) : [ts, end];
            const weeks = key ? (idx.starts[key] || []).filter(w => w.ts >= from && w.ts <= Math.min(to, through)) : [];
            weeks.forEach(w => { bySeason[w.season] = (bySeason[w.season] || 0) + 1; });
            const unusedPick = !pl && /^\d{4}\s+Round/i.test(label);
            const slot = unusedPick && parsePickSlot(label);
            const voided = /->\s*pick (?:removed|unused)/i.test(label) || (slot && pickIsRemoved(leagueName, slot.yr, slot.rd));
            const held = unusedPick ? (!voided && (final || tradePickHeld(label, sd.owner, sides, picks))) : !key ? false
                : final ? (idx.seen[key] || []).some(t => lastWeeks.includes(t)) : roster.has(key);
            const value = vals ? tradeItemValue(vals.values, si, label) : 0;
            return { label, starts: weeks.length, pts: weeks.reduce((a, w) => a + w.pts, 0), por: weeks.reduce((a, w) => a + w.por, 0), held, value: held ? value : 0, valueIfHeld: value };
        });
        const seasons = [];
        let success = 0;
        Object.entries(bySeason).forEach(([s, n]) => {
            if (n < SUCCESS_MIN_STARTS) return;
            const st = seasonOf(leagueName, +s), t = st && st.teams[sd.owner];
            if (!t) return;
            const champ = st.champ === sd.owner, po = !!t.madePlayoffs || champ;
            if (po) { success += SUCCESS_PLAYOFFS + (champ ? SUCCESS_TITLE : 0); seasons.push(`${s}${champ ? ' title' : ' playoffs'}`); }
        });
        return {
            owner: sd.owner, items, success, seasons,
            por: items.reduce((a, i) => a + i.por, 0), starts: items.reduce((a, i) => a + i.starts, 0),
            valueHeld: items.reduce((a, i) => a + i.value, 0), valueScore: studScore(items.map(i => i.value))
        };
    });
    const shares = blendShares([
        { weight: OUTCOME_WEIGHTS.por, scores: graded.map(s => s.por), prior: OUTCOME_PRIORS.por },
        { weight: vals ? OUTCOME_WEIGHTS.value : 0, scores: graded.map(s => s.valueScore), prior: OUTCOME_PRIORS.value },
        { weight: OUTCOME_WEIGHTS.success, scores: graded.map(s => s.success), prior: OUTCOME_PRIORS.success }
    ], graded.length);
    if (!shares) return { ...out, status: final ? 'graded' : 'progress', empty: true, sides: graded };
    gradeSides(shares).forEach((g, i) => Object.assign(graded[i], g));
    return { ...out, sides: graded, valueAsOf: vals ? vals.as_of : null, hasValue: !!vals };
}
