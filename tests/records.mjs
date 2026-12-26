// Hall of Records in a made-up league (no browser needed): a win over a team that had stopped setting a lineup is no
// blowout, on the page, in Record watch or anywhere that reads them. Its points still count for everything else.
// tests/consolation.mjs has the games that never count, tests/smoke.mjs the page with the saved games.
// Run with: npm run test:records   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({ document: { addEventListener() {} } }); // all that ui.js asks for while it loads
const scripts = [...readFileSync(join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="([^"?]+)/g)].map(m => m[1]);
for (const f of scripts.filter(f => f !== 'app.js')) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// --- Two seasons of four teams. B stopped in Week 1 of both, D in Week 2 of the second one ---
const game = (season, weekNum, t1, s1, s2, t2) => ({ league: 'Test', season, week: `Week ${weekNum}`, weekNum, t1, s1, t2, s2, playoffCounts: false, round: '' });
const GAMES = [
  game(2024, 1, 'C', 180, 0, 'B'), game(2024, 2, 'A', 120, 70, 'D'),
  game(2025, 1, 'A', 190, 0, 'B'), game(2025, 2, 'C', 170, 19.99, 'D'),
  game(2025, 3, 'A', 130, 20, 'C'), game(2025, 4, 'B', 101, 100.5, 'D')
];
ctx.globalMasterData = {};
ctx.searchIndex = () => ({ managers: { A: {}, B: {}, C: {}, D: {} } }); // the real one reads the page's menu
const cards = games => {
  vm.runInContext('recordsDetailStore = []', ctx);
  const html = ctx.gameRecords({ games, all: false });
  const list = title => vm.runInContext('recordsDetailStore', ctx).find(c => c.title === title).entries.map(e => `${e.name} ${e.value}`);
  return { html, list };
};
const { list } = cards(GAMES);
check('blowouts: only over teams with 20 points or more', list('Biggest blowout'), ['A +110.00', 'A +50.00', 'B +0.50']);
check('those scores still count', list('Highest score').slice(0, 3), ['A 190.00 pts', 'C 180.00 pts', 'C 170.00 pts']);
check('so do those wins', list('Nail-Biter').length, 6);
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
check('no blowout yet', /Biggest blowout Largest win over a team with 20 points or more\. No win like that yet\./.test(text(cards(GAMES.slice(0, 1)).html[1])), true);
check('Record watch goes by the same games', ctx.recordWatchItems(GAMES, 2025).filter(r => r.title === 'Biggest blowout').map(r => r.text),
  ['A won by 110.00 (Week\u00a03). The old record was 50.00 by A in 2024 Week\u00a02.']);
check('the page explains it', /A team under 20 points had stopped setting a lineup\. So its score is left out of the lowest scores, and a win over it out of the blowouts\./.test(text(ctx.recordRulesHtml({ games: GAMES, all: false }))), true);

if (failures.length) { console.error('records FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('records passed');
