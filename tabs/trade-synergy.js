// tabs/trade-synergy.js: the Trade Partners page: who trades with whom, who comes out ahead, and every trade between two
// managers in the details panel. Grading is in trade-grades.js, the trade cards in tabs/trades.js.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

const TRADE_RECORD_MIN = 10; // graded trades it takes to have the best trade record (also said in index.html)

// Every two managers who have traded, most trades first: { idx, a, b, trades: [from everyTrade, newest first] }.
// A trade between three teams counts for each two of them
function tradePairList() {
    const pairs = {};
    everyTrade().forEach(t => {
        const owners = [...new Set(tradeSidesOf(t.row[4]).map(sd => sd.owner))].sort();
        owners.forEach((a, i) => owners.slice(i + 1).forEach(b => (pairs[`${a}|${b}`] = pairs[`${a}|${b}`] || { a, b, trades: [] }).trades.push(t)));
    });
    return Object.values(pairs).sort((x, y) => y.trades.length - x.trades.length || y.trades[0].ts - x.trades[0].ts).map((p, idx) => ({ ...p, idx }));
}
const pairSince = p => new Date(p.trades[p.trades.length - 1].ts).getFullYear();

let tradePairs = []; // tradePairList, with rec: how a did
let traders = [];    // everyone who has traded, most trades first: { owner, pairs, trades, rec }. rec comes last, see below

async function renderTradeSynergy() {
    const pairs = tradePairs = tradePairList();
    traders = [...new Set(pairs.flatMap(p => [p.a, p.b]))].map(owner => {
        const mine = pairs.filter(p => p.a === owner || p.b === owner);
        return { owner, pairs: mine, trades: [...new Set(mine.flatMap(p => p.trades))] };
    }).sort((x, y) => y.trades.length - x.trades.length);
    const names = traders.map(t => t.owner).sort((x, y) => x.localeCompare(y));
    document.getElementById('trade-pairs-manager').innerHTML = `<option value="ALL">All managers</option>${names.map(n => `<option value="${escHtml(n)}">${escHtml(n)}</option>`).join('')}`;
    drawTradePartners();
    // Grading hundreds of trades takes a moment on a phone, so the names and counts are there first
    for (const p of pairs) {
        p.rec = tradeRecordOf(p.a, p.trades);
        if (p.idx % 5 === 4) await new Promise(r => setTimeout(r));
    }
    if (pairs !== tradePairs) return;
    traders.forEach(t => { t.rec = tradeRecordOf(t.owner, t.trades); });
    drawTradePartners();
}

function drawTradePartners() {
    drawTradeLeaders();
    drawTradePairs();
    drawTradeRecords();
}

// Trades that have a grade, each with the one that says who won it: [{ t, h }]
const gradedTrades = trades => trades.map(t => ({ t, h: tradeHeadlineGrade(hubTradeGrades(t)) })).filter(x => x.h);

// A trade's verdict, or label, as a link to the trade
function tradeVerdictLink({ t, h }, label = escHtml(gradeSentence(h))) {
    const idx = buildHubData().trades.findIndex(x => x.row === t.row);
    return idx < 0 ? label : tradeLink(idx, label, { cls: 'link text-left' });
}

function drawTradeLeaders() {
    const [pair] = tradePairs, [busiest] = traders;
    if (!pair) return;
    const graded = busiest.rec, wait = label => statTile(label, '…');
    const best = graded && traders.filter(t => t.rec.w + t.rec.l + t.rec.t >= TRADE_RECORD_MIN).sort((x, y) => winShare(y.rec) - winShare(x.rec))[0];
    const steal = graded && gradedTrades(tradePairs.flatMap(p => p.trades)).filter(x => x.h.kind === 'outcome' && !x.h.progress)
        .map(x => ({ ...x, win: bestSide(x.h.g.sides) })).sort((x, y) => y.win.margin - x.win.margin)[0];
    document.getElementById('trade-leaders').innerHTML = `
        ${statTile('Most active pair', openButton('pair', { idx: 0 }, `${escHtml(pair.a)} and ${escHtml(pair.b)}`, 'name-link'), `${plural(pair.trades.length, 'trade')} since ${pairSince(pair)}`)}
        ${statTile('Most active trader', managerLink(busiest.owner), `${plural(busiest.trades.length, 'trade')} with ${plural(busiest.pairs.length, 'manager')}`)}
        ${best ? statTile('Best trade record', managerLink(best.owner), `${best.rec.w} won, ${best.rec.l} lost, ${best.rec.t} even`) : wait('Best trade record')}
        ${steal ? statTile('Biggest steal', managerLink(steal.win.owner), tradeVerdictLink(steal, `By ${pct(steal.win.margin)} over ${escHtml(steal.h.g.sides.find(s => s !== steal.win).owner)}`)) : wait('Biggest steal')}`;
}

const tradeRecordHtml = rec => `<span class="whitespace-nowrap">${fmtRecord(rec)}</span>`;

// "JayLeno 12-7-3" for the one who is ahead, "Even 3-3", "–" when none of their trades is graded
function pairLeadHtml({ a, b, rec }) {
    if (!rec) return '…';
    const { w, l, t } = rec;
    return !(w + l + t) ? '–' : `${w === l ? 'Even' : escHtml(w > l ? a : b)} <span class="block text-slate-400 sm:inline">${tradeRecordHtml({ w: Math.max(w, l), l: Math.min(w, l), t })}</span>`;
}

// Every pair, or one manager's trade partners
function drawTradePairs() {
    const owner = document.getElementById('trade-pairs-manager').value, me = traders.find(t => t.owner === owner);
    const mine = p => p.rec && (p.a === owner ? p.rec : { ...p.rec, w: p.rec.l, l: p.rec.w });
    const name = p => me ? escHtml(p.a === owner ? p.b : p.a) : `${escHtml(p.a)} and ${escHtml(p.b)}`;
    document.getElementById('trade-pairs-title').textContent = me ? `${possessive(owner)} partners` : 'Every pair';
    document.getElementById('trade-pairs-note').textContent = me ? `${owner} has made ${plural(me.trades.length, 'trade')} with ${plural(me.pairs.length, 'manager')}${me.rec ? `: ${tradeRecordText(me.rec)}` : ''}. Pick a partner to see the trades.` : 'Pick a pair to see their trades. Records are trades won, lost and even.';
    document.getElementById('trade-pairs').innerHTML = dataTable({
        id: 'trade-pairs', rows: me ? me.pairs : tradePairs, first: 20, noun: me ? 'partners' : 'pairs', sorted: 1,
        cols: [
            { label: me ? 'Partner' : 'Pair', html: p => `${openButton('pair', { idx: p.idx }, name(p), 'name-link')}<span class="note block sm:hidden">${plural(p.trades.length, 'trade')} since ${pairSince(p)}</span>` },
            { label: 'Trades', num: true, from: 'sm', fold: false, value: p => p.trades.length, html: p => p.trades.length },
            { label: 'Since', num: true, from: 'sm', fold: false, value: pairSince, html: pairSince },
            { label: 'Latest', num: true, from: 'md', fold: false, value: p => p.trades[0].ts, html: p => shortDate(p.trades[0].row[1]) },
            me ? { label: 'Record', num: true, value: p => p.rec && mine(p).w - mine(p).l, html: p => p.rec ? tradeRecordHtml(mine(p)) : '…' }
                : { label: 'Ahead', value: p => p.rec && Math.abs(p.rec.w - p.rec.l), html: pairLeadHtml }
        ]
    });
}

// "15 won, 12 lost, 4 even, 3 not graded"
const tradeRecordText = ({ w, l, t, open }) => [`${w} won`, `${l} lost`, t && `${t} even`, open && `${open} not graded`].filter(Boolean).join(', ');

function drawTradeRecords() {
    document.getElementById('trade-records').innerHTML = dataTable({
        id: 'trade-records', rows: traders, first: 10, noun: 'managers', sorted: 1, detail: traderDetailHtml,
        cols: [
            { label: 'Manager', html: t => `${managerLink(t.owner)}<span class="note block sm:hidden">${plural(t.trades.length, 'trade')}</span>` },
            { label: 'Trades', num: true, from: 'sm', fold: false, value: t => t.trades.length, html: t => t.trades.length },
            { label: 'Partners', num: true, from: 'sm', value: t => t.pairs.length, html: t => t.pairs.length },
            { label: 'Record', num: true, value: t => t.rec && t.rec.w - t.rec.l, html: t => t.rec ? tradeRecordHtml(t.rec) : '…' },
            { label: 'Win %', num: true, from: 'sm', value: t => t.rec && winShare(t.rec), html: t => t.rec ? pct(winShare(t.rec)) : '…' }
        ]
    });
}

// A manager's favorite partners, and their best and worst trade
function traderDetailHtml({ owner, pairs, trades }) {
    const { best, worst } = pickTradeHighlights(gradedTrades(trades).map(x => ({ ...x, margin: x.h.g.sides.find(s => s.owner === owner).margin })));
    const part = (label, html) => `<div><p class="eyebrow">${label}</p><div class="mt-1">${html}</div></div>`;
    const trade = x => `${tradeVerdictLink(x)}<p class="note">${escHtml(x.t.league)} · ${shortDate(x.t.row[1])}</p>`;
    return `<div class="grid gap-x-6 gap-y-4 pt-2 sm:grid-cols-3">
        ${part('Trades most with', pairs.slice(0, 3).map(p => `<p>${openButton('pair', { idx: p.idx }, escHtml(p.a === owner ? p.b : p.a), 'name-link')} <span class="text-slate-400">${plural(p.trades.length, 'trade')}</span></p>`).join(''))}
        ${best ? part('Best trade', trade(best)) : ''}
        ${worst ? part('Worst trade', trade(worst)) : ''}
    </div>`;
}

// Every trade between two managers, newest first. idx: the pair's place in tradePairList
function openTradeModal(idx) {
    const p = tradePairList()[idx];
    if (!p) return;
    const n = p.trades.length, { w, l, t, open } = tradeRecordOf(p.a, p.trades);
    const ahead = [[p.a, w], [p.b, l]].sort((x, y) => y[1] - x[1]).map(([owner, won]) => won && `${owner} is ahead in ${won}`);
    const tally = [...ahead, t && `${t} ${t > 1 ? 'are' : 'is'} even`, open && `${open} ${open > 1 ? 'aren\'t' : 'isn\'t'} graded`].filter(Boolean);
    openPanel({
        title: `${p.a} and ${p.b}`,
        sub: `${plural(n, 'trade')}${n > 1 ? ` since ${pairSince(p)}` : ''}`,
        body: `
            ${n > 1 ? `<p class="text-sm text-slate-300">${escHtml(new Intl.ListFormat('en').format(tally))}.</p>` : ''}
            <div id="modal-body" class="space-y-4 divide-y divide-line">${p.trades.map(x => tradeCardHtml(x.row, x.league, tradeGradeCell(x.row, x.league, x.ts))).join('')}</div>
            ${panelLinks({ a: p.a, b: p.b }, [['Their full rivalry', 'goToRivalry(this.dataset.a, this.dataset.b)']])}`,
        ready: body => { if (n === 1) body.querySelector('details').open = true; }
    });
}
