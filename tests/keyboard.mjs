// The site with a keyboard: where the focus goes when something opens or closes, what Escape closes, and that a table
// keeps the focus when it's sorted.
// Run with: node tests/keyboard.mjs (also part of npm run test:page; needs `npx playwright install chromium` once)
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const failures = [];

const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, path === '/' ? 'index.html' : path);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0);

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 820, height: 900 }, serviceWorkers: 'block' }); // the menu is a drawer here
  const page = await context.newPage(), press = async (...keys) => { for (const k of keys) await page.keyboard.press(k); };
  page.on('pageerror', e => failures.push(`page error: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort()); // no live APIs or workers
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForFunction(() => !document.getElementById('app-container').classList.contains('hidden'), null, { timeout: 60000 });

  const focused = () => page.evaluate(() => { const el = document.activeElement; return el.id || el.innerText.trim(); });
  const expectFocus = async (want, when) => { const got = await focused(); if (got !== want) failures.push(`${when}, the focus is on "${got.slice(0, 60)}" instead of "${want}"`); };
  // What is open, from the bottom up
  const open = () => page.evaluate(() => [document.body.classList.contains('broadcast-mode') && 'broadcast',
    !document.getElementById('chat-panel').classList.contains('hidden') && 'chat', document.getElementById('main-nav').classList.contains('open') && 'menu',
    !document.getElementById('search-modal').classList.contains('hidden') && 'search', document.querySelector('dialog[open]') && document.querySelector('dialog[open]').id].filter(Boolean).join(' '));
  const expectOpen = async (want, when) => { const got = await open(); if (got !== want) failures.push(`${when}, "${got}" is open instead of "${want}"`); };

  // The menu: the focus goes in, stays in, and comes back
  await page.focus('#nav-toggle');
  await press('Enter');
  await expectFocus('nav-home', 'once the menu is open');
  for (let i = 0; i < 30; i++) await press('Tab');
  if (await page.evaluate(() => !!document.activeElement.closest('#page'))) failures.push('Tab leads out of the open menu to the page behind it');
  await press('Escape');
  await expectOpen('', 'after Escape in the menu');
  await expectFocus('nav-toggle', 'once the menu is closed');

  // Another page: its title has the focus, also after Back
  const opened = () => page.waitForFunction(() => !document.querySelector('.page-loading'));
  await page.evaluate(() => goToPage('luck')); await opened();
  await expectFocus(await page.innerText('#tab-luck h1'), 'after opening a page');
  await page.evaluate(() => goToPage('records')); await opened();
  await page.goBack();
  await expectFocus(await page.innerText('#tab-luck h1'), 'after Back');

  // Escape closes one thing at a time
  await page.focus('header [title="Trash Talk Bot"]');
  await press('Enter');
  await expectFocus('chat-input', 'once the chat is open');
  await press('Control+k');
  await expectOpen('chat search', 'with the search over the chat');
  await press('Escape');
  await expectOpen('chat', 'after Escape in the search');
  await expectFocus('chat-input', 'once the search is closed');
  await page.evaluate(() => openManager(document.getElementById('h2h-mgr-1').value));
  await page.waitForTimeout(300);
  await press('Escape');
  await expectOpen('chat', 'after Escape in the details panel');
  await press('Escape');
  await expectOpen('', 'after Escape in the chat');
  await expectFocus('Trash Talk Bot', 'once the chat is closed');
  await page.focus('#broadcast-btn');
  await press('Enter');
  await expectFocus('exit-broadcast-btn', 'in Broadcast Mode');
  await press('Escape');
  await expectOpen('', 'after Escape in Broadcast Mode');
  await expectFocus('broadcast-btn', 'after Broadcast Mode');

  // A table: the heading that sorted it, and the button for more rows, keep the focus
  await page.focus('#tab-luck [data-sort]');
  const heading = await focused();
  await press('Enter', 'Enter');
  await expectFocus(heading, 'after sorting a table twice');
  await page.focus('#tab-luck [data-rows]');
  await press('Enter');
  await expectFocus('Show fewer', 'after showing every row of a table');
  await press('Enter');
  if (!await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })) failures.push('"Show fewer" leaves its own button outside the screen');

  if (!failures.length) console.log('keyboard check passed');
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
