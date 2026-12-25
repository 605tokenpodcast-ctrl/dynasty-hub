// Script load-order check (no browser needed): the site is plain classic scripts, so order matters.
//  - config.js is the first local script (constants every other script may use)
//  - utils.js comes next, then values.js (trade values + manager aliases; runs loadValueData at load), then league-rules.js, hub-data.js (shared stats layer), awards.js (award builders), matchups.js (matchups, live scores, playoff sim), trade-grades.js (deal and outcome trade grades), ui.js (shared building blocks), then every tabs/*.js file, chat.js (league chatbot), then app.js last
//  - every tabs/*.js file on disk is referenced in index.html (and every reference exists)
//  - no top-level name (const, let, class, function, var) is declared in more than one script.
//    Classic scripts share one global scope: a repeated const/let throws and stops that script loading,
//    and a repeated function silently replaces the earlier one.
// Run with: npm run test:scripts   (also runs first in npm run test:page)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const failures = [];

// Local (non-CDN) script tags in document order, without ?v= cache-busting queries
const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)]
  .map(m => m[1])
  .filter(src => !/^(https?:)?\/\//.test(src))
  .map(src => src.split('?')[0]);

const idx = f => scripts.indexOf(f);
const tabFiles = readdirSync(join(ROOT, 'tabs')).filter(f => f.endsWith('.js')).map(f => `tabs/${f}`);

if (scripts[0] !== 'config.js') failures.push(`config.js must be the first local script (found: ${scripts[0]})`);
if (idx('utils.js') !== 1) failures.push('utils.js must be the second local script, right after config.js');
if (scripts[scripts.length - 1] !== 'app.js') failures.push(`app.js must be the last local script (found: ${scripts[scripts.length - 1]})`);
if (existsSync(join(ROOT, 'values.js'))) {
  // Player/pick values and getMasterOwner: right after utils.js (its load-time loadValueData call needs config.js and utils.js),
  // before every other script, since they all look values and owners up
  if (idx('values.js') === -1) failures.push('values.js exists but is not loaded by index.html');
  else if (idx('values.js') !== 2) failures.push('values.js must be the third local script, right after config.js and utils.js');
}
if (existsSync(join(ROOT, 'league-rules.js'))) {
  // League rules: after utils.js, before hub-data.js, awards.js, every tab file and app.js
  const lr = idx('league-rules.js');
  if (lr === -1) failures.push('league-rules.js exists but is not loaded by index.html');
  else if (lr < idx('utils.js') || ['hub-data.js', 'awards.js', ...tabFiles].some(f => idx(f) !== -1 && idx(f) < lr)) failures.push('league-rules.js must load after utils.js and before hub-data.js, awards.js and every tabs/*.js file');
}
if (existsSync(join(ROOT, 'hub-data.js'))) {
  // Shared stats layer: after utils.js, before every tab file and app.js
  if (idx('hub-data.js') === -1) failures.push('hub-data.js exists but is not loaded by index.html');
  else if (idx('hub-data.js') < idx('utils.js') || tabFiles.some(f => idx(f) !== -1 && idx(f) < idx('hub-data.js'))) failures.push('hub-data.js must load after utils.js and before every tabs/*.js file');
}
if (existsSync(join(ROOT, 'awards.js'))) {
  // Award builders: after hub-data.js, before every tab file and app.js
  if (idx('awards.js') === -1) failures.push('awards.js exists but is not loaded by index.html');
  else if (idx('awards.js') < idx('hub-data.js') || tabFiles.some(f => idx(f) !== -1 && idx(f) < idx('awards.js'))) failures.push('awards.js must load after hub-data.js and before every tabs/*.js file');
}
if (existsSync(join(ROOT, 'matchups.js'))) {
  // Matchups, live scores and playoff simulation: after awards.js, before every tab file and app.js
  if (idx('matchups.js') === -1) failures.push('matchups.js exists but is not loaded by index.html');
  else if (idx('matchups.js') < idx('awards.js') || tabFiles.some(f => idx(f) !== -1 && idx(f) < idx('matchups.js'))) failures.push('matchups.js must load after awards.js and before every tabs/*.js file');
}
if (existsSync(join(ROOT, 'trade-grades.js'))) {
  // Trade grades (deal + outcome): after hub-data.js (seasonOf, sectionRows), before every tab file
  if (idx('trade-grades.js') === -1) failures.push('trade-grades.js exists but is not loaded by index.html');
  else if (idx('trade-grades.js') < idx('hub-data.js') || tabFiles.some(f => idx(f) !== -1 && idx(f) < idx('trade-grades.js'))) failures.push('trade-grades.js must load after hub-data.js and before every tabs/*.js file');
}
if (existsSync(join(ROOT, 'ui.js'))) {
  // Shared building blocks (icons, tables, the details panel): before every tab file and app.js
  if (idx('ui.js') === -1) failures.push('ui.js exists but is not loaded by index.html');
  else if (idx('ui.js') < idx('utils.js') || tabFiles.some(f => idx(f) !== -1 && idx(f) < idx('ui.js'))) failures.push('ui.js must load after utils.js and before every tabs/*.js file');
}
if (existsSync(join(ROOT, 'chat.js'))) {
  // League chatbot: after matchups.js (it reads live-score helpers at runtime) and every tab file, right before app.js
  if (idx('chat.js') === -1) failures.push('chat.js exists but is not loaded by index.html');
  else if (idx('chat.js') < idx('matchups.js') || tabFiles.some(f => idx(f) !== -1 && idx(f) > idx('chat.js')) || idx('chat.js') > idx('app.js')) failures.push('chat.js must load after matchups.js and every tabs/*.js file, and before app.js');
}
for (const f of tabFiles) {
  if (idx(f) === -1) failures.push(`${f} exists but is not loaded by index.html`);
  else if (idx(f) < idx('utils.js') || idx(f) > idx('app.js')) failures.push(`${f} must load after utils.js and before app.js`);
}
for (const s of scripts) {
  if (!existsSync(join(ROOT, s))) failures.push(`index.html loads ${s}, which does not exist`);
}
const dupes = scripts.filter((s, i) => scripts.indexOf(s) !== i);
if (dupes.length) failures.push(`loaded more than once: ${[...new Set(dupes)].join(', ')}`);

// Duplicate top-level names, without a parser dependency:
//  1. Run every script in order in ONE empty context. Declaring a const/let/class name that an earlier
//     script already declared (or a function that collides with one) is a SyntaxError raised before the
//     script runs. Other errors are expected (no window/document here) and ignored: declarations are
//     created before any top-level code executes, so a runtime error doesn't hide later declarations.
//  2. Run each script alone in its own empty context and compare the global-object names it creates
//     (function declarations and var). Two scripts creating the same one means a silent override.
const sources = scripts.filter(s => existsSync(join(ROOT, s))).map(s => [s, readFileSync(join(ROOT, s), 'utf8')]);
const runQuietly = (ctx, file, code) => {
  try { vm.runInContext(code, ctx, { filename: file, timeout: 2000 }); }
  catch (e) { if (e && e.name === 'SyntaxError') return e; }
  return null;
};
const shared = vm.createContext({});
for (const [file, code] of sources) {
  const err = runQuietly(shared, file, code);
  if (err) failures.push(`${file}: ${err.message} (declared again, or a syntax error)`);
}
const owner = {};
for (const [file, code] of sources) {
  const ctx = vm.createContext({});
  const builtins = new Set(Object.getOwnPropertyNames(ctx));
  runQuietly(ctx, file, code);
  for (const name of Object.getOwnPropertyNames(ctx)) {
    if (builtins.has(name)) continue;
    if (owner[name]) failures.push(`${name} is declared in both ${owner[name]} and ${file}`);
    else owner[name] = file;
  }
}

if (failures.length) {
  console.error('script load-order / duplicate-name check FAILED:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log(`script load-order and duplicate-name check passed (${scripts.length} scripts, ${Object.keys(owner).length} global functions/vars: ${scripts.join(', ')})`);
