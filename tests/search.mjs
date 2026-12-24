// Search matching (no browser needed): searchKey, searchRank and searchPairs in utils.js.
// tests/smoke.mjs checks the search box itself against the real managers, players and leagues.
// Run with: npm run test:search   (also part of npm run test:page)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = vm.createContext({});
for (const f of ['config.js', 'utils.js']) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
const { searchKey, searchRank, searchPairs } = ctx;
const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const rank = (name, typed) => searchRank(searchKey(name), searchKey(typed));

// --- What gets compared: case, accents, apostrophes and other punctuation never matter ---
check('apostrophe', searchKey("Ja'Marr Chase"), 'jamarr chase');
check('curly apostrophe and initials', searchKey('D\u2019Andre T.J. Swift'), 'dandre tj swift');
check('accents and emoji', searchKey('\u{1F3C6} Jos\u00e9 Ram\u00edrez'), 'jose ramirez');
check('dashes split words', searchKey('Amon-Ra St. Brown'), 'amon ra st brown');
check('nothing typed', searchKey('  ?! '), '');

// --- Better matches come first ---
check('the same name', rank('Kronik', 'kronik'), 0);
check('starts with it', rank('Kronik', 'kro'), 1);
check('a later word starts with it', rank('Patrick Mahomes', 'maho'), 2);
check('part of two words', rank("Ja'Marr Chase", 'ja ch'), 3);
check('words in any order', rank('Josh Allen', 'allen josh'), 3);
check('inside a word', rank('MadKats', 'kat'), 4);
check('two letters inside a word are not enough', rank('MadKats', 'dk'), -1);
check('typed without the dash', rank('Amon-Ra St. Brown', 'amonra'), 4);
check('typed without the space', rank('All Flex Zone', 'flexzone'), 4);
check('no match', rank('Kronik', 'lilfishy'), -1);
check('nothing typed matches nothing', rank('Kronik', ''), -1);

// --- Two managers at once ---
check('vs', searchPairs('Kronik vs JayLeno'), [['kronik', 'jayleno']]);
check('v. and names with spaces', searchPairs('smokers haven v. kronik'), [['smokers haven', 'kronik']]);
check('and', searchPairs('kronik and jayleno'), [['kronik', 'jayleno']]);
check('just two names, split every way', searchPairs('smokers haven kronik'), [['smokers', 'haven kronik'], ['smokers haven', 'kronik']]);
check('one name', searchPairs('kronik'), []);
check('half typed', searchPairs('kronik vs '), [['kronik', 'vs']]);

if (failures.length) { console.error('search check FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('search check passed');
