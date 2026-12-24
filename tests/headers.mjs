// Column-header row check (no browser needed). Every section in sleeper_leagues_master.json and rso_history.json starts with a
// column-header row ("Season | Week | Matchup ID | ...", "Team / Manager | Record | ...", "Week | Team / Manager | ...").
// Parsers skip it with isColumnHeaderRow(col0) from utils.js. If that misses a header, the header leaks in as
// data: e.g. a fake "Season" game made matchupCurrentSeason() return "Season" and emptied Playoff Odds.
//  - the first row after every section marker must be recognised as a header
//  - no real data row (years, "Week 1", profile keys, team names) may be mistaken for one
// Run with: npm run test:headers   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({});
vm.runInContext(readFileSync(join(ROOT, 'utils.js'), 'utf8'), ctx, { filename: 'utils.js' });
const { isColumnHeaderRow, getSectionType } = ctx;
const failures = [];

// Fixed cases, so the check still means something if the data file changes
for (const h of ['Season', 'Week', 'Team / Manager', 'Team', 'Owner', 'Manager', 'Player', 'Position']) {
  if (!isColumnHeaderRow(h)) failures.push(`header "${h}" is not recognised`);
}
for (const d of ['2026', '2015', 'Week 1', 'Week 17', 'Current Season', 'League Name', 'League ID', '', 'BigDEddie']) {
  if (isColumnHeaderRow(d)) failures.push(`data value "${d}" is mistaken for a header`);
}

// Every section of the real data
const master = Object.assign({}, ...['sleeper_leagues_master.json', 'rso_history.json'].map(f => JSON.parse(readFileSync(join(ROOT, f), 'utf8'))));
let headers = 0, dataRows = 0;
for (const [league, rows] of Object.entries(master)) {
  if (!Array.isArray(rows)) continue;
  let section = null, expectHeader = false;
  rows.forEach((r, i) => {
    const col0 = String((r && r[0]) || '').trim();
    const sec = getSectionType(col0);
    if (sec) { section = sec; expectHeader = sec !== 'profile'; return; }
    if (!section || !col0) return;
    if (expectHeader) {
      expectHeader = false; headers++;
      if (!isColumnHeaderRow(col0)) failures.push(`${league} row ${i}: ${section} header "${col0}" is not recognised (it would be parsed as data)`);
      return;
    }
    dataRows++;
    if (isColumnHeaderRow(col0)) failures.push(`${league} row ${i}: ${section} data row "${col0}" is mistaken for a header`);
  });
}

if (failures.length) {
  console.error('column-header check FAILED:\n - ' + [...new Set(failures)].slice(0, 40).join('\n - '));
  process.exit(1);
}
console.log(`column-header check passed (${headers} section headers recognised, ${dataRows} data rows kept)`);
