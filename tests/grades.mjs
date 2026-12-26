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

// Headline pick, verdict text, notes line, and Wrapped best/worst
const sides18 = '[{ owner: "A", margin: 0.18, letter: "B+" }, { owner: "B", margin: -0.18, letter: "B-" }]';
const sidesEven = '[{ owner: "A", margin: 0.03, letter: "B" }, { owner: "B", margin: -0.03, letter: "B" }]';
const sidesFleece = '[{ owner: "A", margin: 0.76, letter: "A+" }, { owner: "B", margin: -0.76, letter: "F" }]';
check('verdict win', run(`gradeVerdictText(${sides18})`), '✅ A won by 18%');
check('verdict even', run(`gradeVerdictText(${sidesEven})`), '⚖️ Even (±3%)');
check('verdict fleece', run(`gradeVerdictText(${sidesFleece})`), '🦈 A won by 76%, a fleecing');

check('headline prefers a started outcome', run(`tradeHeadlineGrade({ deal: { status: "graded", sides: ${sidesEven} }, outcome: { status: "progress", empty: false, sides: ${sides18} } })`).kind, 'outcome');
check('headline falls back to the deal', run(`tradeHeadlineGrade({ deal: { status: "graded", sides: ${sides18} }, outcome: { status: "na", reason: "some lineups from those years are missing", sides: [] } })`).kind, 'deal');
check('headline empty when neither has letters', run(`tradeHeadlineGrade({ deal: { status: "na", reason: "trade values only go back to April 2019" }, outcome: { status: "na", reason: "only one side of it is known", sides: [] } })`), null);

const textWin = run(`tradeGradeText({ deal: { status: "graded", sides: ${sides18} }, outcome: { status: "graded", sides: ${sidesFleece} } })`);
check('grade text both graded', textWin, 'Deal: ✅ A won by 18% (A: B+, B: B-) · Outcome: 🦈 A won by 76%, a fleecing (A: A+, B: F)');
const textNa = run('tradeGradeText({ deal: { status: "na", reason: "trade values only go back to April 2019" }, outcome: { status: "nodata", reason: "some lineups from those years are missing", sides: [] } })');
check('grade text n/a', textNa, 'Deal: n/a (trade values only go back to April 2019) · Outcome: n/a (some lineups from those years are missing)');
check('grade text pending', run(`tradeGradeText({ deal: { status: "graded", sides: ${sides18} }, outcome: { status: "pending" } })`),
  'Deal: ✅ A won by 18% (A: B+, B: B-) · Outcome: waiting for the rookie draft');

// The same as a sentence for the page, and how one manager did over several trades
const sentence = (kind, progress, sides) => run(`gradeSentence({ kind: "${kind}", progress: ${progress}, g: { sides: ${sides} } })`);
check('sentence so far', sentence('outcome', true, sides18), 'A is ahead by 18% so far');
check('sentence final', sentence('outcome', false, sides18), 'A won by 18%');
check('sentence deal', sentence('deal', false, sides18), 'A won by 18% on the day');
check('sentence even', sentence('outcome', true, sidesEven), 'An even trade so far');
check('sentence fleece', sentence('outcome', false, sidesFleece), 'A fleeced B by 76%');
check('sentence fleece so far', sentence('outcome', true, sidesFleece), 'A is fleecing B by 76% so far');
check('verdict takes the headline', run(`tradeVerdict({ deal: { status: "graded", sides: ${sides18} }, outcome: { status: "pending" } })`), 'A won by 18% on the day');
check('verdict with nothing earned yet', run('tradeVerdict({ deal: { status: "na" }, outcome: { status: "progress", empty: true, sides: [] } })'), 'Neither side has anything to show for it yet');
check('verdict without a grade', run('tradeVerdict({ deal: { status: "na" }, outcome: { status: "nodata", sides: [] } })'), 'Not graded');
run('var gradedTrade = outcome => { const row = []; tradeGradeCache.set(row, { deal: { status: "na" }, outcome }); return { row }; };');
const three = `[gradedTrade({ status: "graded", sides: ${sides18} }), gradedTrade({ status: "progress", sides: ${sidesEven} }), gradedTrade({ status: "nodata", sides: [] })]`;
check('record of the winner', run(`tradeRecordOf("A", ${three})`), { w: 1, l: 0, t: 1, open: 1 });
check('record of the other side', run(`tradeRecordOf("B", ${three})`), { w: 0, l: 1, t: 1, open: 1 });
const told = (w, l, t, open, at = '') => run(`tradesWonText({ w: ${w}, l: ${l}, t: ${t}, open: ${open} }, "${at}")`);
check('record in words', [told(2, 5, 0, 0), told(0, 3, 0, 0), told(1, 1, 1, 2, ' in Test')], ['Won 2 of 7 trades', 'Won none of 3 trades', 'Won 1 of 5 trades in Test, 1 even, 2 not graded yet']);
check('one trade in words', [told(1, 0, 0, 0), told(0, 1, 0, 0), told(0, 0, 1, 0, ' in Test'), told(0, 0, 0, 1)], ['Won that trade', 'Lost that trade', 'An even trade in Test', 'Not graded yet']);
check('trades without any grade in words', told(0, 0, 0, 3), 'Not graded yet');

check('highlights empty', run('pickTradeHighlights([])'), { best: null, worst: null });
check('highlights one win is best', run('pickTradeHighlights([{ id: "w", margin: 0.18 }])').best.id, 'w');
check('highlights one win has no worst', run('pickTradeHighlights([{ id: "w", margin: 0.18 }])').worst, null);
check('highlights one loss is worst, not best', run('(() => { const h = pickTradeHighlights([{ id: "l", margin: -0.3 }]); return [h.best, h.worst && h.worst.id]; })()'), [null, 'l']);
check('highlights even is not a worst', run('pickTradeHighlights([{ id: "a", margin: 0.18 }, { id: "b", margin: -0.05 }]).worst'), null);
check('highlights clear loss is worst', run('pickTradeHighlights([{ id: "a", margin: 0.18 }, { id: "b", margin: -0.1 }]).worst.id'), 'b');
check('highlights keeps the bigger win as best', run('pickTradeHighlights([{ id: "a", margin: 0.12 }, { id: "b", margin: 0.4 }]).best.id'), 'b');

// Picks in short trade text: used, unused and removed
check('short used pick', run('shortTradeItem("2026 Round 1st Pick (originally from B (b)) -> Resulted in drafting: X Y (WR)")'), '2026 Rd 1 pick (used on X Y, WR)');
check('short unused pick', run('shortTradeItem("2021 Round 5th Pick (originally from A (a)) -> pick unused")'), '2021 Rd 5 pick (never used)');
check('short removed pick drops the reason', run('shortTradeItem("2025 Round 4th Pick -> pick removed (league moved to 3 rounds)")'), '2025 Rd 4 pick (removed)');

if (failures.length) {
  console.error('trade grade math FAILED:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log('trade grade math passed');
