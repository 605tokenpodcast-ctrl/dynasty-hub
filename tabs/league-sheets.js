// tabs/league-sheets.js: Raw League Sheets tab (per-league sections with fold/unfold; owns unfoldedLeagueSections).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB 11: RAW LEAGUE SHEETS ---
// FOLDED_LEAGUE_SECTIONS: moved to config.js
const unfoldedLeagueSections = new Set();
function toggleLeagueSection(sec) {
    if (unfoldedLeagueSections.has(sec)) unfoldedLeagueSections.delete(sec);
    else unfoldedLeagueSections.add(sec);
    renderSelectedLeague();
}

function renderSelectedLeague() {
    const leagueName = document.getElementById('league-selector').value;
    const rows = globalMasterData[leagueName] || [];
    const container = document.getElementById('league-view-content');

    // Data rows per section, for the folded sections' "Show" buttons
    const counts = {};
    let countSec = 'profile';
    rows.forEach(row => {
        const col0 = String(row[0] || '').trim();
        const sec = getSectionType(col0);
        if (sec) { countSec = sec; return; }
        if (col0 && !isColumnHeaderRow(col0)) counts[countSec] = (counts[countSec] || 0) + 1;
    });

    const parts = [`<h3 class="text-xl font-bold mb-4 text-accent">${escHtml(leagueName)}</h3>`, `<table class="w-full text-left text-sm border-collapse">`];

    let activeSection = 'profile';

    rows.forEach((row) => {
        const col0 = String(row[0] || '').trim();
        const col1 = String(row[1] || '').trim();
        if (!col0 && !col1 && !row[5]) return;

        const secType = getSectionType(col0);
        const isHeader = secType !== null;
        if (isHeader) activeSection = secType;

        const isSubHeader = isColumnHeaderRow(col0);

        let renderRow = true;
        if (currentLeagueFilter !== 'all') {
            renderRow = (activeSection === currentLeagueFilter);
        }
        const folded = FOLDED_LEAGUE_SECTIONS.includes(activeSection) && !unfoldedLeagueSections.has(activeSection);

        if (renderRow) {
            if (isHeader) {
                const fold = FOLDED_LEAGUE_SECTIONS.includes(secType) && counts[secType]
                    ? ` <button type="button" onclick="toggleLeagueSection('${secType}')" class="ml-3 text-xs font-semibold text-slate-400 hover:text-accent">${folded ? `Show ${counts[secType].toLocaleString()} rows` : 'Hide'}</button>`
                    : '';
                parts.push(`<tr class="bg-slate-900 border-t border-b border-slate-700"><td colspan="8" class="p-4 font-bold text-accent tracking-wide">${escHtml(col0)}${fold}</td></tr>`);
            } else if (!folded) {
                parts.push(`<tr${activeSection === 'profile' ? '' : isSubHeader ? ' data-pc-head="1"' : ''} class="${activeSection === 'profile' ? 'pc-kv ' : ''}border-b border-slate-800 hover:bg-slate-800/40 transition ${isSubHeader ? 'bg-slate-900/60 font-semibold text-slate-300' : 'text-slate-200'}">`);
                row.forEach(cell => {
                    const cellVal = cell !== undefined && cell !== null ? cell : '';
                    // very long values (scoring settings JSON, big trades) scroll inside the cell instead of stretching the row
                    const text = escHtml(cellVal);
                    parts.push(`<td class="p-3 text-xs leading-relaxed max-w-sm break-words">${String(cellVal).length > 300 ? `<div class="max-h-32 overflow-y-auto pr-1">${text}</div>` : text}</td>`);
                });
                parts.push(`</tr>`);
            }
        }
    });

    parts.push(`</table>`);
    container.innerHTML = parts.join('');
}
