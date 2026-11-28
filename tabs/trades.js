// tabs/trades.js: Trade Log tab and windowed trade grades (owns allTrades/filteredTrades and the grade caches). tradeTimestamp, formatTradeBreakdown and tradeGradeCell are also used by hub-data.js, other tabs and chat.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB 8: STRICT TRADE LOG & DRAFT PICK LINEAGE ---
// "2027 Round 3rd Pick (originally from Team (user)) -> Resulted in drafting: X (WR)" or "George Kittle (TE)" -> one list item
function formatTradeItem(item) {
    const s = String(item || '').trim();
    const pick = s.match(/^(\d{4})\s+Round\s+(\d+)\w*\s+Pick\s*(?:\(originally from ((?:[^()]|\([^()]*\))*)\))?\s*(?:-> Resulted in drafting:\s*(.+))?$/i);
    if (pick) {
        const via = pick[3] ? `<span class="text-slate-500"> via ${escHtml(getMasterOwner(pick[3]) || pick[3])}</span>` : '';
        const drafted = pick[4] ? ` <span class="inline-block bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-1.5 rounded font-bold text-[11px]">🌱 ${escHtml(pick[4])}</span>` : '';
        return `<li>🎟️ <span class="text-white font-semibold">${pick[1]} Round ${pick[2]} pick</span>${via}${drafted}</li>`;
    }
    const pl = s.match(/^(.*?)\s*\(([A-Z/]+)(?:\s*-\s*([A-Z]+))?\)$/);
    if (pl) return `<li><span class="text-white font-semibold">${escHtml(pl[1])}</span> <span class="text-slate-400">${escHtml(pl[2])}${pl[3] ? ' · ' + escHtml(pl[3]) : ''}</span></li>`;
    return `<li class="text-white">${escHtml(s)}</li>`;
}

// One labeled box per side with one asset per line, so long multi-pick trades stay readable
function formatTradeBreakdown(text) {
    const sides = String(text || '').split(' <---> ').map(side => {
        const m = side.match(/^(.*?) received: \[(.*)\]$/);
        return m ? { team: m[1].trim(), items: m[2] === 'Nothing' ? [] : m[2].split(/,\s*(?![^()]*\))/) } : null;
    });
    if (!sides.length || sides.some(sd => !sd)) {
        return escHtml(text).replace(/&lt;---&gt;/g, '<span class="text-accent font-bold mx-2">⇄</span>');
    }
    return '<div class="grid gap-2 sm:grid-cols-2">' + sides.map(sd => `
                <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                    <p class="text-accent font-bold text-[11px] uppercase tracking-wide mb-1">${escHtml(getMasterOwner(sd.team) || sd.team)} gets</p>
                    <ul class="space-y-1">${sd.items.length ? sd.items.map(formatTradeItem).join('') : '<li class="text-slate-500">Nothing</li>'}</ul>
                </div>`).join('') + '</div>';
}

function toggleLineageOnly() {
    lineageOnlyMode = !lineageOnlyMode;
    const btn = document.getElementById('lineage-filter-btn');
    btn.className = lineageOnlyMode
        ? "bg-emerald-600 text-white border border-emerald-500 px-3 py-2 rounded-lg text-xs font-bold transition"
        : "bg-slate-900 border border-slate-700 hover:border-accent px-3 py-2 rounded-lg text-xs font-semibold text-slate-300 transition";
    filterTrades();
}

// Trade dates are stored as "m/d/yyyy"; fall back to Jan 1 of the season when a date is missing
function tradeTimestamp(r) {
    const m = String(r[1] || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return new Date(+m[3], +m[1] - 1, +m[2]).getTime();
    const yr = parseInt(r[0], 10);
    return yr ? new Date(yr, 0, 1).getTime() : 0;
}

// TRADES_PAGE_SIZE: moved to config.js
let allTrades = [];        // every trade, newest first: { r, leagueName, ts, hasLineage, search, html }
let filteredTrades = [];   // the ones matching the search box and lineage toggle
let tradesShown = 0;

function tradeRowHtml(t) {
    if (t.html) return t.html;
    const { r, leagueName, ts } = t;
    return (t.html = `<tr data-has-lineage="${t.hasLineage ? '1' : '0'}" class="hover:bg-slate-800/50 transition">
                    <td class="p-4 font-medium whitespace-nowrap">${escHtml(r[0])} &bull; ${escHtml(r[2])}<br><span class="text-xs text-slate-400">${escHtml(r[1])}</span></td>
                    <td class="p-4 text-accent font-semibold">${escHtml(leagueName)}</td>
                    <td class="p-4 font-medium text-white">${escHtml(r[3])}</td>
                    <td class="p-4 text-slate-300 text-xs leading-relaxed">${formatTradeBreakdown(r[4])}</td>
                    <td class="p-4 text-xs leading-relaxed whitespace-nowrap">${tradeGradeCell(r, leagueName, ts)}</td>
                </tr>`);
}

// Text the search box matches: date, league, teams, every asset, and the managers' names as the page shows them
function tradeSearchText(r, leagueName) {
    const owners = String(r[4] || '').split(' <---> ').map(side => {
        const m = side.match(/^(.*?) received: \[/);
        return m ? getMasterOwner(m[1].trim()) || '' : '';
    });
    const drafted = String(r[4] || '').split(/,\s*(?![^()]*\))/).map(i => {
        const m = i.match(/\(originally from ((?:[^()]|\([^()]*\))*)\)/);
        return m ? getMasterOwner(m[1]) || '' : '';
    });
    return [r[0], r[1], r[2], leagueName, r[3], r[4], ...owners, ...drafted].join(' ').toLowerCase();
}

function renderTrades() {
    allTrades = [];
    Object.keys(globalMasterData).forEach(leagueName => {
        const rows = globalMasterData[leagueName] || [];
        let section = '';

        rows.forEach(r => {
            const col0 = String(r[0] || '').trim();
            const newSec = getSectionType(col0);
            if (newSec) { section = newSec; return; }
            if (section !== 'trades' || isColumnHeaderRow(col0) || !col0 || !r[3] || !r[4]) return;
            allTrades.push({
                r, leagueName, ts: tradeTimestamp(r),
                hasLineage: String(r[4]).includes('Resulted in drafting:'),
                search: tradeSearchText(r, leagueName)
            });
        });
    });
    // Newest first across all leagues
    allTrades.sort((a, b) => b.ts - a.ts);
    filterTrades();
}

// Adds the next page of rows under the ones already on screen
function showMoreTrades() {
    const tbody = document.getElementById('trades-table-body');
    const next = filteredTrades.slice(tradesShown, tradesShown + TRADES_PAGE_SIZE);
    tbody.insertAdjacentHTML('beforeend', next.map(tradeRowHtml).join(''));
    tradesShown += next.length;
    updateTradesPager();
}

function updateTradesPager() {
    const total = filteredTrades.length, left = total - tradesShown;
    const count = document.getElementById('trades-count');
    const btn = document.getElementById('trades-more-btn');
    const allBtn = document.getElementById('trades-all-btn');
    if (count) count.textContent = total ? `Showing ${tradesShown.toLocaleString()} of ${total.toLocaleString()} trades` : 'No trades match';
    if (btn) {
        btn.classList.toggle('hidden', left <= 0);
        btn.textContent = `Show ${Math.min(left, TRADES_PAGE_SIZE)} more`;
    }
    if (allBtn) {
        allBtn.classList.toggle('hidden', left <= TRADES_PAGE_SIZE);
        allBtn.textContent = `Show all ${left.toLocaleString()} left`;
    }
}

function showAllTrades() {
    const tbody = document.getElementById('trades-table-body');
    tbody.insertAdjacentHTML('beforeend', filteredTrades.slice(tradesShown).map(tradeRowHtml).join(''));
    tradesShown = filteredTrades.length;
    updateTradesPager();
}

function hindsightCell(breakdown, leagueName) {
    const sides = hindsightTrade(breakdown, leagueName);
    if (sides.length < 2) return '';
    const total = sides.reduce((a, b) => a + b.value, 0);
    if (!total) return '<span class="text-slate-500">No value data</span>';
    const best = [...sides].sort((a, b) => b.value - a.value)[0];
    const share = best.value / total;
    const verdict = share >= 0.65 ? `🦈 ${escHtml(best.owner)} fleeced` : share >= 0.55 ? `✅ ${escHtml(best.owner)} won` : '⚖️ Even';
    return `<p class="font-bold text-emerald-300">${verdict}</p>` + sides.map(s => `<p class="text-slate-400">${escHtml(s.owner)}: <span class="font-mono text-slate-200">${Math.round(s.value).toLocaleString()}</span></p>`).join('');
}

// --- WINDOWED TRADE GRADES ---
// TRADE_GRADE_YEARS: moved to config.js
// TRADE_GRADE_POINTS_WEIGHT: moved to config.js
// tradeValuesAtGrade: declared in the global state section (filled by the loader)
// tradeValueKey: moved to utils.js

// Each side's total value on the day of the trade: { owner: value }, or null when it wasn't saved
function tradeDayValues(r, leagueName) {
    const td = (tradeValuesAtGrade[tradeValueKey(leagueName, r)] || {}).trade_day;
    if (!td) return null;
    const out = {};
    String(r[4] || '').split(' <---> ').forEach(side => {
        const m = side.match(/^(.*?) received: \[(.*)\]$/);
        if (!m) return;
        const items = m[2] === 'Nothing' ? [] : m[2].split(/,\s*(?![^()]*\))/);
        out[getMasterOwner(m[1].trim())] = items.reduce((a, label) => a + (td.values[label] || 0), 0);
    });
    return out;
}

// Sunday of an NFL week: week 1 is the Sunday after Labor Day (first Monday of September)
function nflWeekSunday(season, weekNum) {
    const laborDay = 1 + (8 - new Date(season, 8, 1).getDay()) % 7;
    return new Date(season, 8, laborDay + 6 + 7 * (weekNum - 1)).getTime();
}

// Per league: "owner||normalized player" -> [{ ts, pts }] for every week the player was on that team
// (starting or on the bench), plus the seasons that have lineup history
const rosterPointsCache = {};
function rosterPointsIndex(leagueName) {
    if (rosterPointsCache[leagueName]) return rosterPointsCache[leagueName];
    const byKey = {}, seasons = new Set();
    sectionRows(leagueName, 'lineups').forEach(r => {
        const season = parseInt(r[0], 10), wk = weekNumber(r[1]);
        if (!season || !wk) return;
        seasons.add(season);
        const owner = getMasterOwner(r[2]), ts = nflWeekSunday(season, wk);
        [...parseLineupList(r[5]), ...parseLineupList(r[6])].forEach(p => {
            const k = `${owner}||${normalizePlayerName(p.name)}`;
            (byKey[k] = byKey[k] || []).push({ ts, pts: p.pts });
        });
    });
    return (rosterPointsCache[leagueName] = { byKey, seasons });
}

// tradeItemPlayerName: moved to utils.js

// tradeLetter: moved to utils.js

// pickOnlyYears: moved to utils.js

// Points window of one rookie: his first 3 seasons
function rookieWindow(year) {
    return [nflWeekSunday(year, 1) - 4 * 86400000, nflWeekSunday(year + TRADE_GRADE_YEARS - 1, 18) + 2 * 86400000];
}

// { status: 'graded' | 'pending' | 'nodata', redraft, pickOnly, end,
//   sides: [{ owner, pts, value, share, grade, items: [{ label, pts, value }] }], totalPts, totalValue }
function windowedTradeGrade(breakdown, leagueName, season, ts, now = Date.now(), frozen = null) {
    const redraft = leagueRules(leagueName).type === 'redraft';
    // A picks-only trade waits for the picks to be made, then grades each rookie on his first 3 seasons,
    // on the June 1 after the last of those seasons (same date as scripts/sync_trade_values.py)
    const pickYears = redraft ? null : pickOnlyYears(breakdown);
    const endDate = new Date(ts);
    endDate.setFullYear(endDate.getFullYear() + TRADE_GRADE_YEARS);
    // A redraft season is over after week 18; a finished bracket (champion saved) grades it sooner
    const end = redraft ? nflWeekSunday(season, 18) + 2 * 86400000
        : pickYears ? new Date(Math.max(...pickYears) + TRADE_GRADE_YEARS, 5, 1).getTime() : endDate.getTime();
    const out = { status: 'pending', redraft, pickOnly: !!pickYears, end, sides: [] };
    if (now < end && !(redraft && seasonOf(leagueName, season)?.complete)) return out;

    // Every season with games inside the window needs lineup history, or the grade would undercount
    const idx = rosterPointsIndex(leagueName);
    const first = pickYears ? Math.min(...pickYears) : new Date(ts).getFullYear() - 1;
    for (let s = first; s <= new Date(end).getFullYear(); s++) {
        if (nflWeekSunday(s, 1) <= end && nflWeekSunday(s, 18) > ts && !idx.seasons.has(s)) return { ...out, status: 'nodata' };
    }

    // A mark that passed long ago with nothing frozen predates the value history (2019): grade on points alone
    const pointsOnly = redraft || (!frozen && now - end > 30 * 86400000);
    const sides = String(breakdown || '').split(' <---> ').map(side => {
        const m = side.match(/^(.*?) received: \[(.*)\]$/);
        if (!m) return null;
        const owner = getMasterOwner(m[1].trim());
        const items = (m[2] === 'Nothing' ? [] : m[2].split(/,\s*(?![^()]*\))/)).map(label => {
            const name = tradeItemPlayerName(label);
            const weeks = name ? idx.byKey[`${owner}||${normalizePlayerName(name)}`] || [] : [];
            const [from, to] = pickYears ? rookieWindow(parseInt(label, 10)) : [ts, end];
            return {
                label,
                // From the trade's own week on: the owner key already limits it to weeks on the new team
                pts: weeks.filter(w => w.ts >= from && w.ts <= to).reduce((a, w) => a + w.pts, 0),
                value: pointsOnly ? 0 : frozen ? frozen.values[label] || 0 : hindsightItemValue(label, leagueName).value
            };
        });
        return { owner, items, pts: items.reduce((a, b) => a + b.pts, 0), value: items.reduce((a, b) => a + b.value, 0) };
    }).filter(Boolean);
    if (sides.length < 2) return { ...out, status: 'nodata' };
    const totalPts = sides.reduce((a, b) => a + b.pts, 0), totalValue = sides.reduce((a, b) => a + b.value, 0);
    // When one measure is empty on both sides (no points scored, or no values), the other decides alone
    const w = !totalValue ? 1 : !totalPts ? 0 : TRADE_GRADE_POINTS_WEIGHT;
    sides.forEach(sd => {
        sd.share = (totalPts || totalValue) ? w * (totalPts ? sd.pts / totalPts : 0) + (1 - w) * (totalValue ? sd.value / totalValue : 0) : 1 / sides.length;
        sd.grade = tradeLetter(sd.share, sides.length);
    });
    return { ...out, status: 'graded', sides, totalPts, totalValue, pointsOnly, valueAsOf: frozen ? frozen.as_of : null };
}

function tradeGradeCell(r, leagueName, ts) {
    const g = windowedTradeGrade(r[4], leagueName, parseInt(r[0], 10) || 0, ts, Date.now(), (tradeValuesAtGrade[tradeValueKey(leagueName, r)] || {}).grade);
    const when = new Date(g.end).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const atTrade = g.redraft ? null : tradeDayValues(r, leagueName);
    const atTradeLine = atTrade ? `<p class="text-slate-500 text-[11px] uppercase tracking-wide mt-1">Value at trade</p>`
        + Object.entries(atTrade).map(([o, v]) => `<p class="text-slate-400">${escHtml(o)}: <span class="font-mono text-slate-200">${Math.round(v).toLocaleString()}</span></p>`).join('') : '';
    if (g.status === 'pending') {
        return `<p class="font-bold text-amber-300">⏳ Grade on ${when}</p>
                    <p class="text-slate-500 mb-1">${g.redraft ? 'Redraft trades are graded at season end' : g.pickOnly ? `After the rookies' first ${TRADE_GRADE_YEARS} seasons` : `${TRADE_GRADE_YEARS} years after the trade`}</p>
                    ${atTradeLine}<p class="text-slate-500 text-[11px] uppercase tracking-wide mt-1">Today's values</p>${hindsightCell(r[4], leagueName)}`;
    }
    if (g.status === 'nodata') {
        return `<p class="text-slate-500 mb-1">No lineup history to grade this window</p>
                    <p class="text-slate-500 text-[11px] uppercase tracking-wide">Today's values</p>${hindsightCell(r[4], leagueName)}`;
    }
    const best = [...g.sides].sort((a, b) => b.share - a.share)[0];
    const verdict = !g.totalPts && !g.totalValue ? '⚖️ Nothing scored either side'
        : best.share >= 0.65 ? `🦈 ${escHtml(best.owner)} fleeced` : best.share >= 0.55 ? `✅ ${escHtml(best.owner)} won` : '⚖️ Even';
    const gradeColor = gr => gr.startsWith('A') ? 'text-emerald-300 border-emerald-500/30' : gr === 'B' ? 'text-sky-300 border-sky-500/30'
        : gr === 'C' ? 'text-slate-300 border-slate-600' : 'text-rose-300 border-rose-500/30';
    const tip = sd => sd.items.map(i => `${i.label.replace(/\s*\(originally from.*?\)\)/, '')}: ${Math.round(i.pts)} pts${g.pointsOnly ? '' : `, value ${Math.round(i.value)}`}`).join('\n');
    const pct = Math.round(TRADE_GRADE_POINTS_WEIGHT * 100);
    return `<p class="font-bold text-emerald-300">${verdict}</p>
                <p class="text-slate-500 mb-1">${g.redraft ? 'Points scored rest of season' : g.pointsOnly ? `Points over ${TRADE_GRADE_YEARS} yrs (no dynasty values that far back)` : `${pct}% points over ${g.pickOnly ? `the rookies' first ${TRADE_GRADE_YEARS} seasons` : `${TRADE_GRADE_YEARS} yrs`}, ${100 - pct}% dynasty value ${g.valueAsOf ? `at grading (${escHtml(g.valueAsOf)})` : 'today'}`}</p>`
        + g.sides.map(sd => `<p class="text-slate-400" title="${escHtml(tip(sd))}"><span class="inline-block w-7 text-center border rounded font-bold mr-1 ${gradeColor(sd.grade)}">${sd.grade}</span>${escHtml(sd.owner)}: <span class="font-mono text-slate-200">${Math.round(sd.pts).toLocaleString()} pts</span>${g.pointsOnly ? '' : ` <span class="text-slate-500">·</span> <span class="font-mono text-slate-200">${Math.round(sd.value).toLocaleString()}</span> value${atTrade && sd.owner in atTrade ? ` <span class="text-slate-500">(${Math.round(atTrade[sd.owner]).toLocaleString()} at trade)</span>` : ''}`}</p>`).join('');
}

// Filters the whole trade list (not just the rows on screen), then starts again from the first page
let tradeSearchTimer = null;
function filterTradesSoon() {
    clearTimeout(tradeSearchTimer);
    tradeSearchTimer = setTimeout(filterTrades, 200);
}

function filterTrades() {
    const words = (document.getElementById('trade-search')?.value || '').toLowerCase().trim();
    filteredTrades = allTrades.filter(t => (!lineageOnlyMode || t.hasLineage) && (!words || t.search.includes(words)));
    document.getElementById('trades-table-body').innerHTML = '';
    tradesShown = 0;
    showMoreTrades();
}
