// Title Race math (no browser needed): titleRaceOdds in utils.js, on a made-up eight-team league.
// tests/smoke.mjs runs it on every saved season and checks it against the real playoff fields and champions.
// Run with: npm run test:race   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({});
for (const f of ['config.js', 'utils.js']) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
const { titleRaceOdds, seededRandom } = ctx;
const failures = [];
const ok = (name, pass, detail = '') => { if (!pass) failures.push(`${name}${detail ? `: ${detail}` : ''}`); };
const sum = xs => xs.reduce((a, b) => a + b, 0);

// Eight teams, 14 weeks, everyone plays everyone twice. Team 0 always scores the most, team 7 the least.
const n = 8, regular = [];
for (let w = 1; w <= 14; w++) {
  const ring = [0, ...Array.from({ length: n - 1 }, (_, i) => 1 + ((i + w) % (n - 1)))];
  for (let i = 0; i < n / 2; i++) {
    const a = ring[i], b = ring[n - 1 - i], pts = t => 140 - 8 * t + ((w * 7 + t * 5) % 9);
    regular.push({ week: w, a, b, sa: pts(a), sb: pts(b), done: true });
  }
}
const field = [0, 1, 2, 3];
const rounds = [{ week: 15, pairs: [[0, 3], [1, 2]], out: [0, 2] }, { week: 16, pairs: [[3, 1]], out: [1] }];
const later = [{ week: 15, a: 0, b: 3, sa: 90, sb: 120 }, { week: 15, a: 1, b: 2, sa: 130, sb: 100 }, { week: 16, a: 3, b: 1, sa: 150, sb: 149 }];
const season = { n, spots: 4, median: false, regular, later, field, rounds };
const race = titleRaceOdds(season);
const at = (r, w) => r.find(p => p.week === w);

ok('a point for the start, every week and every round', race.map(p => p.week).join() === '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16', race.map(p => p.week).join());
ok('title odds always add up to 100%', race.every(p => Math.abs(sum(p.title) - 1) < 1e-9));
ok('playoff odds always add up to the spots', race.every(p => Math.abs(sum(p.playoff) - 4) < 1e-9));
ok('everyone starts equal', at(race, 0).title.every(x => x === 1 / 8) && at(race, 0).playoff.every(x => x === 0.5));
ok('the best team pulls ahead', at(race, 8).title[0] > 0.3 && at(race, 8).playoff[0] > 0.95, `${at(race, 8).title[0]} ${at(race, 8).playoff[0]}`);
ok('the worst team is done long before the end', at(race, 10).playoff[7] < 0.02, String(at(race, 10).playoff[7]));
ok('the field is certain once the regular season ends', at(race, 14).playoff.join() === '1,1,1,1,0,0,0,0', at(race, 14).playoff.join());
ok('only playoff teams can win it from there', at(race, 14).title.slice(4).every(x => x === 0));
ok('knocked out in the semifinal', at(race, 15).title[0] === 0 && at(race, 15).title[2] === 0);
ok('the champion ends on 100%', at(race, 16).title[3] === 1);
ok('the same season gives the same odds every time', JSON.stringify(titleRaceOdds(season)) === JSON.stringify(race));

// Only what was known at the time: changing later results never changes an earlier week
const twist = regular.map(g => g.week > 9 ? { ...g, sa: g.sb, sb: g.sa } : g);
const other = titleRaceOdds({ ...season, regular: twist, field: null, rounds: [], later: [] });
ok('later results never leak into earlier weeks', JSON.stringify(other.slice(0, 10)) === JSON.stringify(race.slice(0, 10)));

// A season still being played stops at the last finished week
const live = titleRaceOdds({ ...season, regular: regular.map(g => g.week > 6 ? { ...g, sa: 0, sb: 0, done: false } : g), field: null, rounds: [], later: [] });
ok('stops at the last finished week', live.length === 7 && live[6].week === 6, `${live.length} points`);
ok('and agrees with the full replay up to there', JSON.stringify(live) === JSON.stringify(race.slice(0, 7)));
// The bracket is set but its next round is still to be played
const waiting = titleRaceOdds({ ...season, rounds: [rounds[0], { ...rounds[1], out: [] }], later: later.slice(0, 2) });
ok('a round still to be played adds no point', waiting.length === 16 && waiting[15].title[3] > 0 && waiting[15].title[3] < 1);

// Playing the league median as well: a team that always beats it but loses its own games stays alive
const unlucky = [];
for (let w = 1; w <= 10; w++) unlucky.push({ week: w, a: 0, b: 1, sa: 120, sb: 121, done: w < 10 }, { week: w, a: 2, b: 3, sa: 100, sb: 99, done: w < 10 });
const race2 = m => titleRaceOdds({ n: 4, spots: 2, median: m, regular: unlucky });
ok('median wins count', at(race2(true), 9).playoff[0] > 0.9 && at(race2(false), 9).playoff[0] < 0.1, `${at(race2(true), 9).playoff[0]} vs ${at(race2(false), 9).playoff[0]}`);

const r1 = seededRandom(5), r2 = seededRandom(5), draws = Array.from({ length: 1000 }, r1);
ok('seeded random numbers repeat and stay between 0 and 1', draws.every(x => x >= 0 && x < 1 && x === r2()) && Math.abs(sum(draws) / 1000 - 0.5) < 0.05);

if (failures.length) { console.error('title race math FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('title race math passed');
