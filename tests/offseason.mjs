// Offseason dates and value math (no browser needed): centralTime, daysUntil, nflDate and valueMovers in utils.js.
// tests/smoke.mjs checks the offseason home page itself.
// Run with: npm run test:offseason   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({});
for (const f of ['config.js', 'utils.js']) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
const { centralTime, daysUntil, nflDate, valueMovers } = ctx;
const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const iso = ts => ts === null ? null : new Date(ts).toISOString();

// Central time, summer (UTC-5) and winter (UTC-6), whatever time zone this runs in
check('a summer evening', iso(centralTime('2027-05-08 19:00')), '2027-05-09T00:00:00.000Z');
check('a winter evening', iso(centralTime('2027-01-08 19:00')), '2027-01-09T01:00:00.000Z');
check('a date alone is noon', iso(centralTime('2027-05-08')), '2027-05-08T17:00:00.000Z');
check('not a date', [centralTime(''), centralTime(undefined), centralTime('May 8')], [null, null, null]);

// Days are counted on the Central calendar, not in blocks of 24 hours
const draft = centralTime('2027-05-08 19:00');
check('the morning of', daysUntil(draft, centralTime('2027-05-08 00:30')), 0);
check('late the night before', daysUntil(draft, centralTime('2027-05-07 23:59')), 1);
check('across the clock change', daysUntil(centralTime('2027-03-15'), centralTime('2027-03-13')), 2);
check('the day after', daysUntil(draft, centralTime('2027-05-09')), -1);

// Dates the NFL has announced come from config.js, the rest follow the usual pattern. These are real past dates.
const day = d => iso(d.ts).slice(0, 10);
check('NFL Draft days', [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026].map(y => day(nflDate(y, 'draft'))),
  ['2019-04-25', '2020-04-23', '2021-04-29', '2022-04-28', '2023-04-27', '2024-04-25', '2025-04-24', '2026-04-23']);
check('Kickoff Thursdays', [2021, 2022, 2023, 2024, 2025].map(y => day(nflDate(y, 'kickoff'))), ['2021-09-09', '2022-09-08', '2023-09-07', '2024-09-05', '2025-09-04']);
check('an announced date is not an estimate', [nflDate(2027, 'draft').expected, day(nflDate(2027, 'draft')), nflDate(2027, 'draft').city], [false, '2027-04-29', 'Washington, D.C.']);
check('an estimate says so', [nflDate(2040, 'draft').expected, nflDate(2027, 'kickoff').expected], [true, true]);

// Value movers: roster and picks together, as a share of what the team was worth
const days = {
  '2027-01-01': { Dynasty: { A: [100, 100], B: [300, 100], C: [50, 50], Gone: [10, 0] }, Redraft: { A: [100, 0] } },
  '2027-02-01': { Dynasty: { A: [200, 50], B: [100, 200], C: [100, 0], New: [90, 0] }, Redraft: { A: [900, 0] } }
};
const moves = valueMovers(days, '2027-01-01', '2027-02-01', ['Dynasty']);
check('movers, biggest gain first', moves.map(m => [m.owner, m.then, m.now, m.diff, m.pct]), [['A', 200, 250, 50, 0.25], ['C', 100, 100, 0, 0], ['B', 400, 300, -100, -0.25]]);
check('no history yet', [valueMovers({}, undefined, undefined, ['Dynasty']).length, valueMovers(days, '2020-01-01', '2027-02-01', ['Dynasty']).length], [0, 0]);

if (failures.length) { console.error('offseason math FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('offseason math passed');
