// Playoff field and bracket math (no browser needed): playoffField and retraceBracket in utils.js, and what the pages say after a tie.
// tests/smoke.mjs checks the same functions against every finished season's saved champion.
// Run with: npm run test:playoffs   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({ document: { addEventListener() {} } }); // all that ui.js asks for while it loads
const scripts = [...readFileSync(join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="([^"?]+)/g)].map(m => m[1]);
for (const f of scripts.filter(f => f !== 'app.js')) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
const { playoffField, retraceBracket } = ctx;
const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const team = (owner, w, l, pf) => ({ owner, w, l, t: 0, pf });
const game = (weekNum, t1, s1, s2, t2) => ({ weekNum, t1, s1, t2, s2 });

// --- Who made the playoffs ---
const table = [team('A', 11, 3, 1600), team('B', 9, 5, 1900), team('C', 9, 5, 1800), team('D', 8, 6, 1700), team('E', 7, 7, 1750), team('F', 7, 7, 1650), team('G', 4, 10, 1500)];
check('a clear cut goes by record, then points', playoffField(table, 4, []), ['A', 'B', 'C', 'D']);
check('a tie for the last spot goes to points when no games say otherwise', playoffField(table, 5, []), ['A', 'B', 'C', 'D', 'E']);
// Branden's League 2026: the lower-scoring 7-7 team plays a playoff team in the first round, so it made it
check('the first playoff week overrules points', playoffField(table, 5, [game(15, 'C', 107, 159, 'F'), game(15, 'E', 110, 95, 'G')]), ['A', 'B', 'C', 'D', 'F']);
check('a tied team playing a team that missed is out', playoffField(table, 5, [game(15, 'G', 95, 110, 'E')]), ['A', 'B', 'C', 'D', 'F']);
check('two spots for three tied teams', playoffField([team('A', 9, 5, 1), team('X', 7, 7, 300), team('Y', 7, 7, 200), team('Z', 7, 7, 100), team('G', 3, 11, 1)], 3,
  [game(15, 'A', 1, 2, 'Z'), game(15, 'Y', 1, 2, 'G')]), ['A', 'Z', 'X']);
// RSO: the last spot goes to the most points, so its standings say who missed
const named = [team('A', 11, 3, 1600), team('B', 8, 6, 1500), team('C', 7, 7, 1400), team('D', 6, 8, 1900)].map((t, i) => ({ ...t, placement: ['🏆 League Champion', '4th Place', 'Missed Playoffs', 'Made Playoffs'][i] }));
check('standings that name who missed decide it', playoffField(named, 3, []), ['A', 'B', 'D']);
check('a league smaller than the field', playoffField(table.slice(0, 3), 6, []), ['A', 'B', 'C']);

// --- What happened in the bracket: six teams, byes for the top two ---
const six = ['A', 'B', 'C', 'D', 'E', 'F'];
const played = [
  game(15, 'C', 120, 100, 'F'), game(15, 'D', 90, 95, 'E'), game(15, 'G', 80, 70, 'H'),
  game(16, 'A', 100, 130, 'C'), game(16, 'B', 110, 90, 'E'), game(16, 'D', 200, 50, 'F'), // D-F: 5th place game
  game(17, 'C', 101, 99, 'B'), game(17, 'A', 88, 87, 'E'), game(17, 'G', 60, 61, 'D')
];
const full = retraceBracket(six, played, true);
check('rounds', full.rounds.map(r => [r.week, r.name, r.games.length, r.out]), [[15, 'Quarterfinal', 2, ['F', 'D']], [16, 'Semifinal', 2, ['A', 'E']], [17, 'Championship', 1, ['B']]]);
check('champion', full.alive, ['C']);
check('3rd place game', full.third && [full.third.t1, full.third.t2], ['A', 'E']);
check('no 3rd place game when the league has none', retraceBracket(six, played, false).third, null);
const half = retraceBracket(six, played.filter(g => g.weekNum < 16), true);
check('still alive after one round', half.alive, ['A', 'B', 'C', 'E']);
check('nothing played yet', retraceBracket(six, [], true), { rounds: [], alive: six, third: null });
check('a tie goes to the better seed', retraceBracket(['A', 'B'], [game(17, 'B', 100, 100, 'A')], true).alive, ['A']);
// C and F tie in the quarterfinals, and the league says F moved on (playoff_ties in leagues.json)
const tied = played.filter(g => g.weekNum < 16).map(g => g.t2 === 'F' ? { ...g, s2: g.s1 } : g).concat(game(16, 'F', 90, 80, 'A'), game(16, 'B', 110, 90, 'E'));
const ruled = retraceBracket(six, tied, false, [{ week: 15, owner: 'F' }]);
check('the league can say who moved on after a tie', ruled.rounds.map(r => [r.name, r.games.length, r.out]), [['Quarterfinal', 2, ['C', 'D']], ['Semifinal', 2, ['A', 'E']]]);
check('a ruling for another week changes nothing', retraceBracket(six, tied, false, [{ week: 16, owner: 'F' }]).rounds[0].out, ['F', 'D']);

// --- The real one: Commish (JayLeno) and Kyler's Killstreak (KillerCards) tied 93-93 in Winner_take_all, Week 15 of 2026 ---
const saved = f => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
ctx.loadLeagueConfig(saved('leagues.json'));
ctx.globalMasterData = { Winner_take_all: saved('rso_history.json').Winner_take_all };
const real = ctx.buildHubData().seasons['Winner_take_all||2026'], tie = real.playoffGames.find(g => g.s1 === g.s2);
check('JayLeno moved on, KillerCards is out', real.bracket.rounds[0].out, ['KillerCards', 'Burntcooks']);
check('the matchup says so too', ctx.tieText({ g: { ...tie, week: tie.weekNum }, sides: [{ owner: tie.t1 }, { owner: tie.t2 }] }), 'A tie. JayLeno moved on');
vm.runInContext('matchupGames = []', ctx); // no games to come
check('Season Review has the team that moved on on top', /(JayLeno|KillerCards)/.exec(ctx.reviewPlayoffsHtml(real))[1], 'JayLeno');

if (failures.length) { console.error('playoff bracket math FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('playoff bracket math passed');
