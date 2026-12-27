// Trades in the RSO leagues (no browser needed): they come with contracts, and their grade counts those.
// scripts/build_rso.py writes them (tests/test_rso.py), and here is what the pages make of them.
// Run with: npm run test:rso-trades   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({ document: { addEventListener() {} } }); // all that ui.js asks for while it loads
const scripts = [...readFileSync(join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="([^"?]+)/g)].map(m => m[1]);
for (const f of scripts.filter(f => f !== 'app.js')) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
vm.runInContext("matchupGames = []; var tradeValuesAtGrade = {}, playerMetaIds = {};", ctx);
const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const words = html => html.replace(/<[^>]*>/g, ' ').replace(/&#39;/g, '\'').replace(/\s+/g, ' ').replace(/ ([,.)])/g, '$1').trim();
const saved = f => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));

// --- Made-up trades: OPEN has a player whose contract nobody knows, TRADE can be graded ---
const LEAGUE = 'Winner_take_all', OTHER = 'Roundhouse';
const PAY = 'Al Able (QB): $30,000,000 / $31,000,000 through 2027; Bo Best (WR): $500,000 through 2026; Cy Cole (RB): about $2,000,000 / $2,500,000 through 2027';
const TRADE = ['2026', '10/21/2026', 'Week 7', 'Ann & Bob', 'Ann received: [Al Able (QB), 2027 Round 3rd Pick] <---> Bob received: [Cy Cole (RB), Di Dean (TE)]',
  `${PAY.replace(/Bo[^;]+; /, '')}; Di Dean (TE): $10,000,000 through 2026`];
const OPEN = ['2026', '10/21/2026', 'Week 7', 'Ann & Bob', 'Ann received: [Al Able (QB), Bo Best (WR), 2027 Round 3rd Pick] <---> Bob received: [Cy Cole (RB), Di Dean (TE)]', PAY];
const season = (...trades) => [
  ['--- PAST SEASONS STANDINGS & CHAMPIONS ---'], ['Season', 'Team / Manager', 'Record', 'Points For (PF)', 'Playoff Finish / Placement'],
  ...['Ann', 'Bob', 'Cat', 'Dan'].map((o, i) => ['2026', o, i % 2 ? '0-1' : '1-0', '100.00', 'Regular Season']),
  ['--- ALL-TIME MATCHUPS & SCHEDULE (ALL SEASONS) ---'], ['Season', 'Week', 'Matchup ID', 'Team 1', 'Team 1 Score', 'Team 2', 'Team 2 Score'],
  ['2026', 'Week 7', '1', 'Ann', '100.00', 'Bob', '90.00'], ['2026', 'Week 7', '2', 'Cat', '100.00', 'Dan', '80.00'],
  ['--- TRADE HISTORY (ALL-TIME & ALL SEASONS) ---'], ['Season', 'Date', 'Week', 'Teams Involved', 'Trade Breakdown', 'Contracts'], ...trades
];
ctx.loadLeagueConfig(saved('leagues.json'));
ctx.globalMasterData = { [LEAGUE]: season(OPEN), [OTHER]: season([...OPEN.slice(0, 5), '1427860806397067264']) };
const values = (r, v, tiers = {}) => { ctx.tradeValuesAtGrade[ctx.tradeValueKey(LEAGUE, r)] = { deal: { v: 2, as_of: '2026-10-16', values: v, tiers } }; };
values(TRADE, { 'Al Able (QB)': 9000, '2027 Round 3rd Pick': 60, 'Cy Cole (RB)': 500, 'Di Dean (TE)': 0 }, { '2027 Round 3rd Pick': 'Late' });
values(OPEN, { 'Al Able (QB)': 9000, 'Bo Best (WR)': 100, '2027 Round 3rd Pick': 60, 'Cy Cole (RB)': 500, 'Di Dean (TE)': 0 });

check('contracts by player', ctx.tradeContracts(OPEN), {
  'Al Able (QB)': { pay: [30000000, 31000000], through: 2027, about: false }, 'Bo Best (WR)': { pay: [500000], through: 2026, about: false },
  'Cy Cole (RB)': { pay: [2000000, 2500000], through: 2027, about: true }
});
check('a trade number from Sleeper is no contract', ctx.tradeContracts(['2026', '', '', '', '', '1427860806397067264']), {});
check('pay, shortened', vm.runInContext('[78120000, 4174164, 999999, 500000, 147058].map(payText)', ctx), ['$78.1M', '$4.2M', '$1.0M', '$500K', '$147K']);

// --- What a player or a pick is worth, in millions: the price at an auction less the pay, for every year left ---
const round = (n, d = 1) => Number(n.toFixed(d));
check('price of a star quarterback', round(ctx.auctionPrice(9000, 'QB', 2026)), 58.3);     // 301.2 x (0.055 x 9^0.44 - 0.0063) x 1.4
check('of a receiver, who goes for less', round(ctx.auctionPrice(9000, 'WR', 2026)), 41.7);
check('of the same player when the cap was lower', round(ctx.auctionPrice(9000, 'QB', 2019)), 36.4);
check('a year without a cap yet takes the last one', ctx.auctionPrice(9000, 'QB', 2031), ctx.auctionPrice(9000, 'QB', 2026));
check('nobody costs less than the minimum', [ctx.auctionPrice(0, 'RB', 2026), ctx.auctionPrice(1, 'RB', 2026)], [0.5, 0.5]);
const able = { pay: [30000000, 31000000], through: 2027 };
check('worth in the summer: both years', round(ctx.contractWorth(able, 9000, 'QB', 2026, 1)), 55.7);   // (58.3 - 30) + (58.3 - 31)
check('worth in week 7: 11 of this season\'s 17 weeks, and next year', round(ctx.contractWorth(able, 9000, 'QB', 2026, 7)), 45.7);
check('a bad contract is worth less than nothing', round(ctx.contractWorth({ pay: [20000000], through: 2026 }, 0, 'QB', 2026, 1)), -19.5);
check('a pick: four years of a cheap rookie', round(ctx.pickWorth(60, 2027, 3, 'Late', 2026)), 4.2);  // 4 x 2.9 - 7.4
check('an early 1st is worth more', ctx.pickWorth(5000, 2027, 1, 'Early', 2026) > 25, true);

const grade = ctx.dealGrade(TRADE, LEAGUE, ctx.tradeTimestamp(TRADE));
check('the grade', [grade.status, ...grade.sides.map(s => [s.owner, round(s.value), round(s.margin, 2), s.letter])], ['graded', ['Ann', 49.9, 0.31, 'A-'], ['Bob', 13.8, -0.31, 'C']]);
check('and what is behind it', grade.sides[1].items.map(x => [x.label, round(x.price), x.contract.pay[0], round(x.worth)]), [['Cy Cole (RB)', 14.4, 2000000, 20], ['Di Dean (TE)', 0.5, 10000000, -6.1]]);
check('taking on a bad contract loses the trade', (() => {
  const dump = ['2026', '5/6/2026', 'Week 1', 'Ann & Bob', 'Ann received: [Nothing] <---> Bob received: [Di Dean (TE)]', 'Di Dean (TE): $40,000,000 / $40,000,000 through 2027'];
  values(dump, { 'Di Dean (TE)': 0 });
  return ctx.dealGrade(dump, LEAGUE, 0).sides.map(s => s.letter);
})(), ['A', 'D']);
const missing = [...OPEN.slice(0, 5), PAY.replace(/Al Able[^;]+; /, '')];
values(missing, {});
const why = (r, ts = ctx.tradeTimestamp(r)) => { const g = ctx.dealGrade(r, LEAGUE, ts); return [g.status, g.reason]; };
check('no grade without every contract', why(OPEN), ['na', 'Di Dean\'s contract isn\'t known']);
check('nor when several are missing', why(missing), ['na', 'the contracts of Al Able and Di Dean aren\'t known']);
check('or before the trade values start', why(['2018', '5/6/2018', ...TRADE.slice(2)]), ['na', 'trade values only go back to April 2019']);
check('RSO has no lineups for the other grade', ctx.outcomeGrade(TRADE, LEAGUE, ctx.tradeTimestamp(TRADE)).status, 'na');

const card = words(ctx.tradeCardHtml(TRADE, LEAGUE, ''));
check('the card has the contracts', /A- Ann got Al Able QB \(\$30\.0M through 2027\), 2027 round 3 pick C Bob got Cy Cole RB \(about \$2\.0M through 2027\), Di Dean TE \(\$10\.0M through 2026\)/.test(card), true);
check('and who won', /Ann won by 31% on the day/.test(card), true);
const cell = words(ctx.tradeGradeCell(TRADE, LEAGUE, ctx.tradeTimestamp(TRADE)));
check('opened, it shows the price, the pay and the worth', /A- Ann \+\$49\.9M Al Able QB Auction price \$58\.3M, salary \$30\.0M through 2027 \+\$45\.7M 2027 round 3 pick \(late\) \+\$4\.2M/.test(cell)
  && /Cy Cole RB Auction price \$14\.4M, salary about \$2\.0M through 2027 \+\$20\.0M Di Dean TE Auction price \$500K, salary \$10\.0M through 2026 -\$6\.1M/.test(cell), true);
check('it says that only the rest of the season counts', [TRADE, [TRADE[0], '5/6/2026', 'Week 1', ...TRADE.slice(3)]].map(r => {
  ctx.tradeValuesAtGrade[ctx.tradeValueKey(LEAGUE, r)] = ctx.tradeValuesAtGrade[ctx.tradeValueKey(LEAGUE, TRADE)];
  return /for every year left on the contract\. In 2026 only the weeks after the trade count\./.test(words(ctx.tradeGradeCell(r, LEAGUE, ctx.tradeTimestamp(r))));
}), [true, false]);
check('and no outcome grade', /Outcome/.test(cell), false);
const open = words(ctx.tradeGradeCell(OPEN, LEAGUE, ctx.tradeTimestamp(OPEN)));
check('without a grade, it lists the contracts and says why', /Al Able QB \$30\.0M 2027 Bo Best WR \$500K 2026/.test(open) && /Cy Cole RB about \$2\.0M 2027 Di Dean TE – –/.test(open)
  && /Not graded: Di Dean's contract isn't known\./.test(open) && !/round 3/.test(open), true);
const picks = [...TRADE.slice(0, 4), 'Ann received: [2027 Round 1st Pick] <---> Bob received: [2027 Round 2nd Pick]', ''];
check('only picks, without values: no list of contracts', /Not graded: the trade values for that day aren't in yet\./.test(words(ctx.tradeGradeCell(picks, LEAGUE, ctx.tradeTimestamp(TRADE)))) && !/Signed/.test(words(ctx.tradeGradeCell(picks, LEAGUE, 0))), true);
check('a synced league keeps its grades', /Deal grade.*Outcome grade/.test(words(ctx.tradeGradeCell(ctx.globalMasterData[OTHER].at(-1), OTHER, ctx.tradeTimestamp(TRADE)))), true);

// --- A pick that could have been used on one of several players ---
const oneOf = '2026 Round 3rd Pick -> Drafted one of: Ed Eel (TE) or Flo Fox (RB) or Gus Gnu (WR)';
check('one of several, on the page', words(ctx.tradeItemHtml(oneOf, 'Bob', 'Ann', ',')), '2026 round 3 pick, used on Ed Eel, Flo Fox or Gus Gnu,');
check('and as text', ctx.shortTradeItem(oneOf), '2026 Rd 3 pick (used on Ed Eel, Flo Fox or Gus Gnu)');
check('nobody knows which player it stands for', ctx.tradeItemPlayer(oneOf), null);

// --- As text: show notes, a copied trade, the chat bot ---
const line = 'Al Able (QB, $30.0M through 2027), Bo Best (WR, $500K through 2026), 2027 Rd 3 pick', cole = 'Cy Cole (RB, about $2.0M through 2027)';
const hub = ctx.buildHubData(), mine = hub.trades.findIndex(t => t.league === LEAGUE);
check('show notes', ctx.leagueShowNotes(LEAGUE, 2026, 7, { season: 2026, values: {} }).find(l => l.startsWith('🔁')),
  `🔁 Trade (10/21/2026): Ann gets ${line}; Bob gets ${cole}, Di Dean (TE). Deal: n/a (Di Dean's contract isn't known)`);
check('copied', ctx.tradeText(mine).split('\n').slice(1), ['Ann got Al Able (QB, $30.0M through 2027), Bo Best (WR, $500K through 2026) and 2027 Rd 3 pick', `Bob got ${cole} and Di Dean (TE)`, 'Not graded']);
check('chat', /^Ann got Al Able \(QB, \$30\.0M through 2027\), 2027 Rd 3 pick \/ Bob got .*Deal: ✅ Ann won by 31% \(Ann: A-, Bob: C\)$/.test(ctx.chatTradeText(TRADE, LEAGUE)), true);

// --- Awards: the most trades ---
check('Trade Baron', ctx.annualAwards(LEAGUE, 2026).baron.map(e => [e.name, e.value]), [['Ann', '1 trade'], ['Bob', '1 trade']]);
check('awards of an RSO league', vm.runInContext(`awardsIn('${LEAGUE}', [{ title: 'Trade Baron' }, { title: 'MVP', needs: 'rosters' }]).map(a => a.title)`, ctx), ['Trade Baron']);
check('Season Review', /Not graded.*Ann got Al Able.*Oct 21, 2026/.test(words(ctx.reviewTradesHtml(hub.seasons[`${LEAGUE}||2026`]))), true);
// Without rosters nobody knows who had a player when, so these trades stay out of the player pages
vm.runInContext(`journeyIndex = null; while (!journeyIndex || journeyIndex.todo.length) addToJourneys();`, ctx);
check('player pages', vm.runInContext(`Object.values(journeyIndex.players).flatMap(p => p.events).filter(e => e.league === '${LEAGUE}').length`, ctx), 0);

// --- The real ones ---
const real = saved('rso_history.json'), off = [];
let trades = 0, players = 0, known = 0;
ctx.globalMasterData = real;
Object.keys(real).forEach(league => ctx.sectionRows(league, 'trades').forEach(r => {
  const sides = ctx.tradeSidesOf(r[4]), contracts = ctx.tradeContracts(r), people = sides.flatMap(s => s.items).filter(x => !/^\d{4} Round/.test(x));
  trades++; players += people.length; known += people.filter(p => contracts[p]).length;
  if (sides.length !== 2 || sides[0].owner === sides[1].owner || !sides.some(s => s.items.length)) off.push(`${league} ${r[1]}: ${r[4]}`);
  if (Object.keys(contracts).some(p => !people.includes(p))) off.push(`${league} ${r[1]}: contracts of somebody else: ${r[5]}`);
  if (!ctx.tradeTimestamp(r)) off.push(`${league}: no date in ${r[1]}`);
}));
check('every saved trade reads right', off, []);
check('there are plenty, and most contracts are known', trades > 50 && known / players > 0.8, true);

if (failures.length) { console.error('RSO trades FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log(`RSO trades passed (${trades} trades, ${known} of ${players} contracts)`);
