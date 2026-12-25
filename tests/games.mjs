// Game math (no browser needed): seriesSummary (rivalry pages, search, Matchups records) and bestBenchSwap (Bench
// Regret Hall) in utils.js, and computePickups (Waiver Wizard, Waiver wire, Season Wrapped) in hub-data.js.
// tests/smoke.mjs checks the pages themselves against the saved games and lineups.
// Run with: npm run test:games   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({});
for (const f of ['config.js', 'utils.js', 'hub-data.js']) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
const { seriesSummary, bestBenchSwap, computePickups } = ctx;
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

// --- The one lineup change that would have helped most ---
const p = (name, pos, pts) => ({ name, pos, pts });
const swap = (starters, bench) => { const s = bestBenchSwap(starters, bench); return s && [s.in.name, s.out.name, s.gain]; };
const starters = [p('Starter QB', 'QB', 11), p('Good RB', 'RB', 20), p('Bad RB', 'RB', 4), p('Starter WR', 'WR', 9)];
check('worst starter at the position', swap(starters, [p('Bench RB', 'RB', 15)]), ['Bench RB', 'Bad RB', 11]);
check('the biggest gain wins', swap(starters, [p('Bench RB', 'RB', 15), p('Bench QB', 'QB', 40)]), ['Bench QB', 'Starter QB', 29]);
check('a big score at another position is not a swap', swap(starters, [p('Bench TE', 'TE', 50)]), null);
check('a bench that did worse', swap(starters, [p('Bench WR', 'WR', 9), p('Bench QB', 'QB', 2)]), null);
check('unknown positions are left alone', swap([p('A', 'FLEX', 1)], [p('B', 'FLEX', 30)]), null);

// --- Points from waiver pickups ---
const lineup = (owner, weekNum, name, pts) => ({ league: 'L', season: 2026, owner, week: `Week ${weekNum}`, weekNum, starters: [{ name, pts }] });
const pickup = (owner, weekNum, date, ...names) => ({ league: 'L', season: 2026, owner, weekNum, date, type: 'Waiver', bid: 10, added: names.map(name => ({ name })) });
const lineups = () => ['A', 'B'].flatMap(o => [lineup(o, 1, 'Back Up', 10), lineup(o, 2, 'Back Up', 20), lineup(o, 3, 'Back Up', 40), lineup(o, 4, 'Back Up', 30)]);
const points = (...moves) => computePickups({ moves, lineups: lineups() }).map(x => [x.owner, x.weekNum, x.pts, x.starts, x.best && x.best.weekNum]);
const early = pickup('A', 2, '9/16/2026', 'Back Up'), late = pickup('A', 4, '9/30/2026', 'Back Up');
check('a pickup counts from its own week', points(early), [['A', 2, 90, 3, 3]]);
check('picked up again: every start counts once', points(early, late), [['A', 2, 60, 2, 3], ['A', 4, 30, 1, 4]]);
check('the newest pickup first in the list', points(late, early), [['A', 4, 30, 1, 4], ['A', 2, 60, 2, 3]]);
check('twice in one week: only the later one', points(pickup('A', 2, '9/18/2026', 'Back Up'), early), [['A', 2, 90, 3, 3], ['A', 2, 0, 0, null]]);
check('another team starts its own count', points(early, pickup('B', 3, '9/23/2026', 'Back Up')), [['A', 2, 90, 3, 3], ['B', 3, 70, 2, 3]]);
check('two players for one bid', computePickups({ moves: [pickup('A', 1, '9/9/2026', 'Back Up', 'Nobody')], lineups: lineups() }).map(x => [x.player.name, x.pts, x.bid]), [['Back Up', 100, 5], ['Nobody', 0, 5]]);

if (failures.length) { console.error('game math FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('game math passed');
