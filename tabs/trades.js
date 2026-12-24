// tabs/trades.js: Trade Log tab and the trade grade cells (deal + outcome, math in trade-grades.js; owns allTrades/filteredTrades). tradeTimestamp, formatTradeBreakdown and tradeGradeCell are also used by hub-data.js, other tabs and chat.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB 8: STRICT TRADE LOG & DRAFT PICK LINEAGE ---
// "2027 Round 3rd Pick (originally from Team (user)) -> Resulted in drafting: X (WR)" or "George Kittle (TE)" -> one list item
function formatTradeItem(item) {
    const s = String(item || '').trim();
    const pick = s.match(/^(\d{4})\s+Round\s+(\d+)\w*\s+Pick\s*(?:\(originally from ((?:[^()]|\([^()]*\))*)\))?\s*(?:->\s+(?:Resulted in drafting:\s*(.+)|pick removed\s*(?:\(([^)]*)\))?|pick unused))?$/i);
    if (pick) {
        const via = pick[3] ? `<span class="text-slate-500"> via ${escHtml(getMasterOwner(pick[3]) || pick[3])}</span>` : '';
        const drafted = pick[4] ? ` <span class="inline-block bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-1.5 rounded font-bold text-[11px]">🌱 ${escHtml(pick[4])}</span>` : '';
        const removed = !pick[4] && /->\s*pick removed/i.test(s)
            ? ` <span class="inline-block bg-slate-700/50 text-slate-400 border border-slate-600 px-1.5 rounded font-semibold text-[11px]">pick removed${pick[5] ? ` (${escHtml(pick[5])})` : ''}</span>`
            : '';
        const unused = !pick[4] && /->\s*pick unused/i.test(s)
            ? ` <span class="inline-block bg-slate-700/50 text-slate-400 border border-slate-600 px-1.5 rounded font-semibold text-[11px]">pick unused</span>`
            : '';
        return `<li>🎟️ <span class="text-white font-semibold">${pick[1]} Round ${pick[2]} pick</span>${via}${drafted}${removed}${unused}</li>`;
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
                    <td class="p-4 text-xs leading-relaxed min-w-[17rem]">${tradeGradeCell(r, leagueName, ts)}</td>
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

// --- TRADE GRADES (deal + outcome; the math is in trade-grades.js, settings in config.js) ---
// TRADE_GRADE_YEARS: moved to config.js
// tradeValuesAtGrade: declared in the global state section (filled by the loader)
// tradeValueKey, tradeItemPlayerName, pickOnlyYears: moved to utils.js

// Sunday of an NFL week: week 1 is the Sunday after Labor Day (first Monday of September)
function nflWeekSunday(season, weekNum) {
    const laborDay = 1 + (8 - new Date(season, 8, 1).getDay()) % 7;
    return new Date(season, 8, laborDay + 6 + 7 * (weekNum - 1)).getTime();
}

// Points window of one rookie: his first 3 seasons
function rookieWindow(year) {
    return [nflWeekSunday(year, 1) - 4 * 86400000, nflWeekSunday(year + TRADE_GRADE_YEARS - 1, 18) + 2 * 86400000];
}

function gradeBadge(letter, title = '') {
    const color = letter.startsWith('A') ? 'text-emerald-300 border-emerald-500/30' : letter.startsWith('B') ? 'text-sky-300 border-sky-500/30'
        : letter === 'C' ? 'text-slate-300 border-slate-600' : letter === 'D' ? 'text-amber-300 border-amber-500/30' : 'text-rose-300 border-rose-500/30';
    return `<span class="inline-block min-w-[2rem] text-center border rounded font-bold mr-1 ${color}"${title ? ` title="${escHtml(title)}"` : ''}>${letter}</span>`;
}

// "🦈 X fleeced (won by 76%)", "✅ X won by 18%", "⚖️ Even (±3%)": fleeced = an A+, even = a B for both
function gradeVerdict(sides) {
    return escHtml(gradeVerdictText(sides));
}

const shortDate = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const shortItem = label => String(label).replace(/\s*\(originally from (?:[^()]|\([^()]*\))*\)/, '').replace(/\s*->\s*Resulted in drafting:\s*/, ' → ');

function dealGradeHtml(d) {
    const head = `<p class="text-slate-500 text-[11px] uppercase tracking-wide" title="Was it fair on the day? Each side's items valued on the trade date (DynastyProcess; picks at the tier their original owner's record pointed to then), with a stud premium so one great player beats a pile of depth, and a small cushion so tiny trades read close to even. Letters come from the margin (share minus the other side's share): within 10% = B for both, A+/F need about an 85/15 split.">🤝 Deal grade${d.asOf ? ` · values ${escHtml(d.asOf)}` : ''}</p>`;
    if (d.status !== 'graded') return head + `<p class="text-slate-500">n/a: ${escHtml(d.reason)}</p>`;
    const tip = sd => sd.items.map(i => `${shortItem(i.label)}: ${Math.round(i.value).toLocaleString()}${i.tier ? ` (${i.tier})` : ''}`).join('\n')
        + `\nShare after the stud premium: ${Math.round(sd.share * 100)}%`;
    return head + `<p class="font-bold text-emerald-400">${gradeVerdict(d.sides)}</p>`
        + d.sides.map(sd => `<p class="text-slate-400" title="${escHtml(tip(sd))}">${gradeBadge(sd.letter)}${escHtml(sd.owner)}: <span class="text-slate-200">${Math.round(sd.value).toLocaleString()}</span> value</p>`).join('');
}

function outcomeGradeHtml(o) {
    const how = o.redraft ? 'points over replacement in started weeks this season, plus playoff and title credit'
        : `points over replacement in weeks the new players started (${o.pickOnly ? "the rookies' first " + TRADE_GRADE_YEARS + ' seasons' : TRADE_GRADE_YEARS + ' years'}), dynasty value still on the team, and playoff/title credit in seasons they started`;
    const label = o.status === 'graded' ? `graded ${shortDate(o.end)}` : o.status === 'progress' ? `in progress · final ${shortDate(o.end)}` : o.status === 'pending' ? `final ${shortDate(o.end)}` : '';
    const head = `<p class="text-slate-500 text-[11px] uppercase tracking-wide mt-2" title="How did it play out? Blend of ${escHtml(how)}. Points over replacement = a start's points above a typical low-end starter at that position in that league-season. Same letter scale as the deal grade.">📈 Outcome${label ? ` · ${label}` : ''}</p>`;
    if (o.status === 'pending') return head + `<p class="text-amber-300">⏳ ${escHtml(o.reason)}</p>`;
    if (o.status === 'nodata' || o.status === 'na') return head + `<p class="text-slate-500">n/a: ${escHtml(o.reason)}</p>`;
    if (o.empty) return head + `<p class="text-slate-500">${o.status === 'progress' ? 'Nothing earned yet on either side' : '⚖️ Nothing earned on either side'}</p>`;
    const tip = sd => sd.items.map(i => `${shortItem(i.label)}: ${i.starts} starts, ${Math.round(i.por)} pts over repl.${o.hasValue ? (i.held ? `, value ${Math.round(i.value).toLocaleString()}` : ', no longer on the team') : ''}`).join('\n')
        + `\nShare: ${Math.round(sd.share * 100)}%`;
    return head + `<p class="font-bold ${o.status === 'graded' ? 'text-emerald-400' : 'text-slate-300'}">${o.status === 'progress' ? 'So far: ' : ''}${gradeVerdict(o.sides)}</p>`
        + o.sides.map(sd => `<p class="text-slate-400" title="${escHtml(tip(sd))}">${gradeBadge(sd.letter)}${escHtml(sd.owner)}: <span class="text-slate-200">${Math.round(sd.por).toLocaleString()}</span> pts over repl.`
            + (o.hasValue ? ` <span class="text-slate-500">·</span> <span class="text-slate-200">${Math.round(sd.valueHeld).toLocaleString()}</span> value held` : '')
            + (sd.seasons.length ? ` <span class="text-slate-500">·</span> ${escHtml(sd.seasons.join(', '))}` : '') + '</p>').join('');
}

function tradeGradeCell(r, leagueName, ts) {
    return dealGradeHtml(dealGrade(r, leagueName, ts)) + outcomeGradeHtml(outcomeGrade(r, leagueName, ts));
}

// One trade as a card: league, date, what each side got and its grades (Trade Partners and the rivalry page)
function tradeCardHtml(r, leagueName, gradesHtml) {
    return `
        <div class="pt-3 first:pt-0 space-y-1.5">
            <div class="flex justify-between items-center gap-3 text-xs text-slate-400 font-semibold">
                <span class="text-accent uppercase tracking-wider">${escHtml(leagueName)}</span>
                <span class="text-right">${escHtml(r[0])} &bull; ${escHtml(r[2])} (${escHtml(r[1])})</span>
            </div>
            <div class="text-slate-300 text-xs leading-relaxed">${formatTradeBreakdown(r[4])}</div>
            <div class="mt-2 p-3 rounded-lg bg-slate-900/60 border border-slate-800 text-xs leading-relaxed">
                <p class="text-slate-500 text-[11px] uppercase tracking-wide mb-1">Trade Grades</p>
                ${gradesHtml}
            </div>
        </div>`;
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
