// Trade grade math (no browser needed): the pure functions in trade-grades.js with the settings in config.js.
// Run with: npm run test:grades   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({});
for (const f of ['config.js', 'utils.js', 'trade-grades.js']) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
const run = code => vm.runInContext(code, ctx);
const failures = [];
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
function check(name, got, want, eps) {
  const ok = typeof want === 'number' ? near(got, want, eps) : JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

// Stud premium: one 8,000 player beats two 4,000 players (raw sums are even)
const [s1, s2] = run('[studScore([8000]), studScore([4000, 4000])]');
check('stud 1-for-2 share', s1 / (s1 + s2), 0.5432, 1e-3);
check('raw values ignore negatives/blank', run('studScore([-5, null, 1000])'), 1);

// Shares and margins
check('shares', run('sharesOf([3, 1])'), [0.75, 0.25]);
check('no shares when empty', run('sharesOf([0, 0])'), null);
check('cushion pulls small trades toward even', run('sharesOf([1, 0], 1)'), [2 / 3, 1 / 3]);
check('cushion does not invent a trade', run('sharesOf([0, 0], 1)'), null);
check('deal prior is one 250-value item', run('studScore([DEAL_PRIOR_VALUE])'), Math.pow(0.25, 1.25));
check('margin two sides', run('tradeMargin(0.59, 2)'), 0.18);
check('margin three sides even', run('tradeMargin(1/3, 3)'), 0);
check('margin clamped', run('tradeMargin(1, 3)'), 1);
check('margin text win', run('marginText(0.18)'), 'won by 18%');
check('margin text loss', run('marginText(-0.18)'), 'lost by 18%');
check('margin text even', run('marginText(0.02)'), 'even (±2%)');

// Letters: even trade = B for both, A+/F only at an 85/15 split
check('letters', run('[0.8, 0.7, 0.5, 0.3, 0.1, 0, -0.1, -0.3, -0.5, -0.7, -0.8].map(marginLetter)'),
  ['A+', 'A+', 'A', 'A-', 'B+', 'B', 'B-', 'C', 'D', 'F', 'F']);
check('grade sides', run('gradeSides([0.9, 0.1]).map(g => g.letter)'), ['A+', 'F']);
check('3-to-1 is an A, not A+', run('gradeSides([0.75, 0.25]).map(g => g.letter)'), ['A', 'D']);
check('grade sides even', run('gradeSides([0.52, 0.48]).map(g => g.letter)'), ['B', 'B']);

// Blending: an empty measure drops out and the rest are re-weighted
check('blend all', run('blendShares([{ weight: 0.5, scores: [3, 1] }, { weight: 0.5, scores: [1, 1] }], 2)'), [0.625, 0.375]);
check('blend drops empty', run('blendShares([{ weight: 0.5, scores: [3, 1] }, { weight: 0.15, scores: [0, 0] }], 2)'), [0.75, 0.25]);
check('blend with cushion', run('blendShares([{ weight: 1, scores: [3, 1], prior: 1 }], 2)'), [4 / 6, 2 / 6]);
check('blend nothing', run('blendShares([{ weight: 1, scores: [0, 0] }], 2)'), null);

// Saved values: a same-label swap is keyed by side
check('item value by side', run('tradeItemValue({ "0|2025 Round 1st Pick": 4000, "1|2025 Round 1st Pick": 500 }, 1, "2025 Round 1st Pick")'), 500);
check('item value by label', run('tradeItemValue({ "X (WR)": 900 }, 0, "X (WR)")'), 900);
check('item value missing', run('tradeItemValue(null, 0, "X (WR)")'), 0);

// Unused pick still held? (getMasterOwner stubbed as identity here)
run('var getMasterOwner = s => s;');
const picks = '({ A: { any: new Set(["2027|1", "2028|2"]), from: new Set(["2027|1|B"]) }, B: { any: new Set(["2028|1"]), from: new Set() } })';
const sides = '[{ owner: "A" }, { owner: "B" }]';
check('pick from the other side still held', run(`tradePickHeld("2027 Round 1st Pick", "A", ${sides}, ${picks})`), true);
check('pick flipped away', run(`tradePickHeld("2027 Round 1st Pick", "B", ${sides}, ${picks})`), false);
check('own pick back, still held', run(`tradePickHeld("2028 Round 2nd Pick (originally from A)", "A", ${sides}, ${picks})`), true);
check('no rosters data = held', run(`tradePickHeld("2027 Round 1st Pick", "A", ${sides}, null)`), true);

// Replacement level percentile
check('percentile', run('percentileOf([10, 0, 30, 20, 40], 0.25)'), 10);
check('percentile between ranks', run('percentileOf([0, 10], 0.25)'), 2.5);
check('percentile empty', run('percentileOf([], 0.25)'), 0);

if (failures.length) {
  console.error('trade grade math FAILED:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log('trade grade math passed');
