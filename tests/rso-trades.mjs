// Trades in the RSO leagues (no browser needed): they come with contracts, and aren't graded.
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

// --- One made-up trade: a star on a rookie deal nobody knows the pay of, for a veteran and a pick ---
const LEAGUE = 'Winner_take_all', OTHER = 'Roundhouse';
const TRADE = ['2026', '10/21/2026', 'Week 7', 'Ann & Bob', 'Ann received: [Al Able (QB), Bo Best (WR), 2027 Round 3rd Pick] <---> Bob received: [Cy Cole (RB), Di Dean (TE)]',
  'Al Able (QB): $78,120,000 through 2028; Bo Best (WR): $500,000 through 2026; Cy Cole (RB): rookie contract through 2027'];
const season = (...trades) => [
  ['--- PAST SEASONS STANDINGS & CHAMPIONS ---'], ['Season', 'Team / Manager', 'Record', 'Points For (PF)', 'Playoff Finish / Placement'],
  ...['Ann', 'Bob', 'Cat', 'Dan'].map((o, i) => ['2026', o, i % 2 ? '0-1' : '1-0', '100.00', 'Regular Season']),
  ['--- ALL-TIME MATCHUPS & SCHEDULE (ALL SEASONS) ---'], ['Season', 'Week', 'Matchup ID', 'Team 1', 'Team 1 Score', 'Team 2', 'Team 2 Score'],
  ['2026', 'Week 7', '1', 'Ann', '100.00', 'Bob', '90.00'], ['2026', 'Week 7', '2', 'Cat', '100.00', 'Dan', '80.00'],
  ['--- TRADE HISTORY (ALL-TIME & ALL SEASONS) ---'], ['Season', 'Date', 'Week', 'Teams Involved', 'Trade Breakdown', 'Contracts'], ...trades
];
ctx.loadLeagueConfig(saved('leagues.json'));
ctx.globalMasterData = { [LEAGUE]: season(TRADE), [OTHER]: season([...TRADE.slice(0, 5), '1427860806397067264']) };

check('contracts by player', ctx.tradeContracts(TRADE), {
  'Al Able (QB)': { pay: 78120000, through: 2028 }, 'Bo Best (WR)': { pay: 500000, through: 2026 }, 'Cy Cole (RB)': { pay: null, through: 2027 }
});
check('a trade number from Sleeper is no contract', ctx.tradeContracts(['2026', '', '', '', '', '1427860806397067264']), {});
check('pay, shortened', vm.runInContext('[78120000, 4174164, 999999, 500000, 147058].map(payText)', ctx), ['$78.1M', '$4.2M', '$1.0M', '$500K', '$147K']);

const card = words(ctx.tradeCardHtml(TRADE, LEAGUE, ''));
check('the card has the contracts', /got Al Able QB \(\$78\.1M through 2028\), Bo Best WR \(\$500K through 2026\), 2027 round 3 pick/.test(card) && /got Cy Cole RB \(rookie deal through 2027\), Di Dean TE/.test(card), true);
check('and no grade', /Not graded/.test(card), true);
const cell = words(ctx.tradeGradeCell(TRADE, LEAGUE, ctx.tradeTimestamp(TRADE)));
check('opened, it lists the contracts', /Al Able QB \$78\.1M 2028 Bo Best WR \$500K 2026/.test(cell) && /Cy Cole RB rookie deal 2027 Di Dean TE – –/.test(cell) && !/round 3/.test(cell), true);
check('and says why there are no grades', /contract/.test(cell) && !/Deal grade|Outcome grade|lineups/.test(cell), true);
const picks = [...TRADE.slice(0, 4), 'Ann received: [2027 Round 1st Pick] <---> Bob received: [2027 Round 2nd Pick]', ''];
check('only picks: no list of contracts', /Only picks/.test(words(ctx.tradeGradeCell(picks, LEAGUE, 0))) && !/Signed/.test(words(ctx.tradeGradeCell(picks, LEAGUE, 0))), true);
check('a synced league keeps its grades', /Deal grade.*Outcome grade/.test(words(ctx.tradeGradeCell(ctx.globalMasterData[OTHER].at(-1), OTHER, ctx.tradeTimestamp(TRADE)))), true);

// --- As text: show notes, a copied trade, the chat bot ---
const line = 'Al Able (QB, $78.1M through 2028), Bo Best (WR, $500K through 2026), 2027 Rd 3 pick';
const hub = ctx.buildHubData(), mine = hub.trades.findIndex(t => t.league === LEAGUE);
check('show notes', ctx.leagueShowNotes(LEAGUE, 2026, 7, { season: 2026, values: {} }).find(l => l.startsWith('🔁')),
  `🔁 Trade (10/21/2026): Ann gets ${line}; Bob gets Cy Cole (RB, rookie deal through 2027), Di Dean (TE).`);
check('copied', ctx.tradeText(mine).split('\n').slice(1), ['Ann got Al Able (QB, $78.1M through 2028), Bo Best (WR, $500K through 2026) and 2027 Rd 3 pick', 'Bob got Cy Cole (RB, rookie deal through 2027) and Di Dean (TE)']);
check('chat', ctx.chatTradeText(TRADE, LEAGUE), `Ann got ${line} / Bob got Cy Cole (RB, rookie deal through 2027), Di Dean (TE)`);

// --- Awards: the most trades can be counted, how good they were can't ---
check('Trade Baron', ctx.annualAwards(LEAGUE, 2026).baron.map(e => [e.name, e.value]), [['Ann', '1 trade'], ['Bob', '1 trade']]);
check('awards of an RSO league', vm.runInContext(`awardsIn('${LEAGUE}', [{ title: 'Trade Baron' }, { title: 'MVP', needs: 'rosters' }]).map(a => a.title)`, ctx), ['Trade Baron']);
check('Season Review', /Oct 21, 2026.*Ann got Al Able/.test(words(ctx.reviewTradesHtml(hub.seasons[`${LEAGUE}||2026`]))), true);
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
