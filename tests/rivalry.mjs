// Head-to-head series math (no browser needed): seriesSummary in utils.js, used by the rivalry pages, the search box
// and the Matchups records. tests/smoke.mjs checks the rivalry page itself against the saved games.
// Run with: npm run test:rivalry   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({});
for (const f of ['config.js', 'utils.js']) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
const { seriesSummary } = ctx;
const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const game = (mine, theirs) => ({ mine, theirs, margin: mine - theirs, res: mine > theirs ? 'W' : mine < theirs ? 'L' : 'T' });
const series = (...scores) => seriesSummary(scores.map(([a, b]) => game(a, b)));

const s = series([100, 90], [110, 80], [95, 96], [120, 120], [130, 70], [90, 125], [80, 100]);
check('record', [s.n, s.w, s.l, s.t], [7, 3, 3, 1]);
check('points', [s.pf, s.pa], [725, 681]);
check('current streak', s.run, { res: 'L', n: 2 });
check('longest streaks', s.best, { W: 2, L: 2 });
check('biggest win and loss', [s.bigW.margin, s.bigL.margin], [60, -35]);
check('closest game is never a tie', s.close.margin, -1);

const ghosts = series([150, 0], [101, 100], [5, 140]);
check('games with an abandoned team still count', [ghosts.w, ghosts.l], [2, 1]);
check('but never as the biggest win or loss', [ghosts.bigW.margin, ghosts.bigL], [1, null]);
check('a tie ends a streak', series([10, 9], [10, 9], [9, 9]).run, { res: 'T', n: 1 });
check('no games', [seriesSummary([]).n, seriesSummary([]).run.n, seriesSummary([]).close], [0, 0, null]);

if (failures.length) { console.error('rivalry math FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('rivalry math passed');
