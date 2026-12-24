// tabs/league-sheets.js: Raw Data Sheets: everything saved for one league, section by section, for checking numbers.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// The sections of a league's sheet. A column's place in the sheet is its number in cols: from says which screens it needs
// (see dataTable in ui.js), under is the column that goes below it on phones, long is for texts that only show in an
// opened row, and skip leaves it out.
const SHEET_SECTIONS = {
    standings: { title: 'Season results', cols: { 3: { from: 'sm' }, 4: { from: 'sm' } } },
    rosters: { title: 'Rosters and draft picks', cols: { 3: { long: true }, 4: { long: true }, 5: { long: true } } },
    trades: { title: 'Trades', cols: { 0: { from: 'sm' }, 2: { from: 'sm' }, 4: { long: true } } },
    boxscores: { title: 'Top scorers', cols: { 3: { from: 'sm' }, 4: { from: 'md' } } },
    matchups: { title: 'Games', cols: { 0: { from: 'sm', fold: false }, 1: { under: 0 }, 2: { skip: true }, 3: { under: 4 }, 4: { from: 'sm', fold: false }, 5: { under: 6 }, 6: { from: 'sm', fold: false } } },
    lineups: { title: 'Lineups', cols: { 0: { from: 'sm', fold: false }, 1: { under: 0 }, 4: { from: 'sm' }, 5: { long: true }, 6: { long: true } } },
    moves: { title: 'Waiver and free agent moves', cols: { 0: { from: 'sm' }, 1: { from: 'md' }, 2: { from: 'sm', fold: false }, 3: { under: 2 }, 4: { from: 'md' }, 6: { from: 'sm' }, 7: { from: 'lg' } } },
    drafts: { title: 'Drafts', cols: { 1: { from: 'sm' }, 4: { from: 'sm', fold: false }, 5: { under: 4 }, 6: { from: 'md' }, 7: { from: 'lg' } } }
};
const SHEET_LABELS = {
    'Team / Manager': 'Team', 'Points For (PF)': 'Points', 'Playoff Finish / Placement': 'Finish', 'Current Roster (Name Pos Team)': 'Roster', 'Future Draft Picks': 'Draft picks',
    'Acquired Picks (from)': 'Picks from other teams', 'Teams Involved': 'Teams', 'Trade Breakdown': 'Trade', 'Total Score': 'Points', 'Top Starting Scorer': 'Top starter',
    'Best Bench Scorer': 'Top bench player', 'Team 1': 'Team', 'Team 1 Score': 'Points', 'Team 2': 'Opponent', 'Team 2 Score': 'Points', 'Score': 'Points', 'Optimal Score': 'Best possible',
    'Starters (Name (Pos) Pts)': 'Starters', 'Bench (Name (Pos) Pts)': 'Bench', 'FAAB Bid': 'Bid', 'Original Owner': 'Original owner', 'Week': 'Wk', 'Round': 'Rd'
};
const openSheets = new Set(['standings']); // which sections are open, kept when another league is picked

// { profile: [[name, value]], sections: [{ key, head: [labels], rows, season }] } in the order of the sheet
function leagueSheet(league) {
    const out = { profile: [], sections: [] };
    let part = null;
    (globalMasterData[league] || []).forEach(row => {
        const first = String(row[0] || '').trim(), key = getSectionType(first);
        if (key) {
            // The weekly top scorers name their season in the heading only
            part = SHEET_SECTIONS[key] ? { key, head: [], rows: [], season: (first.match(/\b20\d\d\b/) || [])[0] } : null;
            if (part) out.sections.push(part);
        } else if (part && isColumnHeaderRow(first)) part.head = row;
        else if (part) { if (row.some(cell => String(cell ?? '').trim())) part.rows.push(row); }
        else if (first && String(row[1] ?? '').trim()) out.profile.push([first, String(row[1]).trim()]);
    });
    return out;
}

// What a cell sorts by: numbers and "Week 12" by number, dates by day, anything else as text
function sheetSortValue(cell) {
    const text = String(cell ?? '').trim(), number = text.match(/^(?:Week )?(-?\d+(?:\.\d+)?)$/);
    if (number) return Number(number[1]);
    return /^\d+\/\d+\/\d{4}$/.test(text) ? new Date(text).getTime() : text.toLowerCase();
}

function renderSelectedLeague() {
    const sheet = leagueSheet(document.getElementById('league-selector').value), box = document.getElementById('league-view-content');
    const typed = document.getElementById('sheet-search').value.trim(), words = typed.toLowerCase().match(/week \d+|\S+/g) || [];
    // Every word, in any order; a week only as a whole ("week 1" isn't week 12)
    const fits = row => { const text = ` ${row.join(' ').toLowerCase()} `; return words.every(w => text.includes(w.startsWith('week ') ? ` ${w} ` : w)); };
    const sections = sheet.sections.map(s => ({ ...s, found: words.length ? s.rows.filter(fits) : s.rows })).filter(s => s.found.length);
    const settings = `<dl class="grid gap-x-8 gap-y-3 sm:grid-cols-2">${sheet.profile.map(([name, value]) => `<div class="min-w-0"><dt class="text-xs text-slate-400">${escHtml(name)}</dt><dd class="mt-0.5 break-words text-slate-200">${escHtml(value)}</dd></div>`).join('')}</dl>`;
    box.innerHTML = `
        ${sections.map(s => `
        <details class="expander overflow-hidden" data-sheet="${s.key}"${openSheets.has(s.key) ? ' open' : ''}>
            <summary>${SHEET_SECTIONS[s.key].title}${s.season ? `, ${s.season}` : ''}<span class="font-normal text-slate-400">${words.length ? `${s.found.length.toLocaleString()} of ` : ''}${plural(s.rows.length, 'row')}</span></summary>
            <div class="border-t border-line"></div>
        </details>`).join('')}
        ${words.length ? '' : expander('League settings', settings)}
        ${sections.length ? '' : emptyNote(`Nothing in this league matches "${escHtml(typed)}".`)}`;
    box.querySelectorAll('[data-sheet]').forEach((el, i) => {
        const fill = () => { if (el.open && !el.lastElementChild.innerHTML) el.lastElementChild.innerHTML = sheetTable(sections[i]); };
        fill();
        el.addEventListener('toggle', () => {
            openSheets[el.open ? 'add' : 'delete'](el.dataset.sheet);
            fill();
        });
    });
}

function sheetTable({ key, head, found }) {
    const cols = [], long = [];
    head.forEach((name, i) => {
        const rule = SHEET_SECTIONS[key].cols[i] || {}, label = SHEET_LABELS[name] || name;
        if (!label || rule.skip) return;
        if (rule.long) return long.push([label, i]);
        const num = found.every(r => !String(r[i] ?? '').trim() || typeof sheetSortValue(r[i]) === 'number') && !['Date', 'Week', 'Season'].includes(name);
        cols.push({
            label, num, full: label.length < 3 ? name : '', from: rule.from, fold: rule.fold, value: r => sheetSortValue(r[i]),
            html: r => escHtml(String(r[i] ?? '').replace(/^Week /, '') || '–') + (rule.under ? `<span class="block tabular-nums text-slate-400 sm:hidden">${escHtml(r[rule.under])}</span>` : '')
        });
    });
    return dataTable({
        id: `sheet-${key}`, rows: found, cols, first: 20, noun: 'rows',
        detail: long.length ? r => long.filter(([, i]) => String(r[i] ?? '').trim()).map(([label, i]) => `<p class="mt-2 text-sm leading-relaxed"><span class="text-slate-400">${label}:</span> ${escHtml(r[i])}</p>`).join('') : null
    });
}
