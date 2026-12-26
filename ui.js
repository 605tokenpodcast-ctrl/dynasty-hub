// ui.js: shared building blocks for every page: icons, names that open their details, tables with rows that open, long
// lists with a "Show all" button, the details panel and the buttons for a page's sections. One click handler at the bottom
// runs all of them.
// docs/design.md shows when to use each one, with examples.
// Classic script, loaded after trade-grades.js and before tabs/*.js and app.js (see index.html). Top-level code here
// only declares functions and state and adds that click handler; calls into other scripts happen at runtime.

// An icon from the sprite at the top of index.html, sized and colored like the text around it
const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

// --- Names that open something ---
// Every one of these is a real button or link, so it works with a keyboard and inside a clickable row or card too.

const openButton = (kind, data, html, cls) => `<button type="button" data-open="${kind}"${Object.entries(data)
    .map(([k, v]) => ` data-${k}="${escHtml(v)}"`).join('')} class="${cls}">${NAME_KINDS.includes(kind) ? withYouSign(html) : html}</button>`;

// --- Your own name ---
// The name picked on Home or in the chat. Every button that says it gets a small sign, which a screen reader reads as
// "you", and so does the row of a table that is about them (.you in styles/tailwind.css)
const NAME_KINDS = ['manager', 'team', 'rivalry', 'pair']; // what a button with a manager's name on it can open
const YOU_SIGN = '<span class="you"><svg class="icon" role="img" aria-label="(you)"><use href="#i-user"></use></svg></span>';
let pickedName = null; // read from this device once
const myName = () => pickedName ??= chatStore('chatWho') || '';

// label: escaped text, one name or two ("Kronik vs JayLeno", "Kronik and JayLeno")
function withYouSign(label) {
    const mine = myName() && escHtml(myName());
    if (!mine || !label.includes(mine)) return label;
    return label === mine ? label + YOU_SIGN : label.split(/( vs | and )/).map(part => part === mine ? part + YOU_SIGN : part).join('');
}

// Another name, or '' for none. What is already drawn changes with it
function setMyName(owner) {
    pickedName = owner;
    chatStore('chatWho', owner);
    document.querySelectorAll(NAME_KINDS.map(kind => `[data-open="${kind}"]`).join()).forEach(btn => {
        btn.querySelectorAll('.you').forEach(sign => sign.remove());
        if (!btn.childElementCount && btn.textContent.includes(owner)) btn.innerHTML = withYouSign(escHtml(btn.textContent));
    });
    renderedTabs.delete('analytics'); // its charts start on this name
}

// --- One league for the whole site ---
// A league picked in any League list (a select with name="league") is the one every page opens on, until another one is
// picked. An address or a link that names a league comes first, for that view only. app.js does the picking and following.
let pickedLeague = null, namedLeague = null; // read from this device once
const siteLeague = () => pickedLeague ??= chatStore('siteLeague') || ''; // a league or 'ALL', and '' as long as nobody has picked one
const lastNamedLeague = () => namedLeague ??= chatStore('siteLeagueNamed') || ''; // for what can't show all of them at once

// everywhere: for the whole site, and not only for what shows one league at a time
function setSiteLeague(league, { everywhere = true } = {}) {
    if (everywhere) chatStore('siteLeague', pickedLeague = league);
    if (league === 'ALL') return;
    chatStore('siteLeagueNamed', namedLeague = league);
    if (currentActiveTab !== 'analytics') renderedTabs.delete('analytics'); // Schedule swap has it in a list of its own
}

// Sets a League list. One that doesn't have the league shows all of them, or else the last one that was picked by name
const showLeague = (id, league) => [league, 'ALL', lastNamedLeague()].some(l => pickOption(id, l));

// Fills a League list, in the same order everywhere. all: with "All leagues" first. A list that was filled before keeps its league
function fillLeagueList(id, leagues, { all = true } = {}) {
    const sel = document.getElementById(id), before = sel.value, order = Object.keys(globalMasterData);
    sel.replaceChildren(...(all ? [new Option('All leagues', 'ALL')] : []), ...[...leagues].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map(l => new Option(l, l)));
    if (pickOption(id, before)) return;
    const league = leagueInAddress(new URLSearchParams(window.location.search), id) || siteLeague();
    if (league) showLeague(id, league);
}

// These open the details panel (tabs/details.js), the last three a page. label: escaped text or markup to show instead of the name
const managerLink = (owner, { label = escHtml(owner), cls = 'name-link' } = {}) => openButton('manager', { owner }, label, cls);
const leagueLink = (league, { label = escHtml(league), cls = 'name-link' } = {}) => openButton('league', { league }, label, cls);
// One team's season in one league: every week's result
const teamLink = (league, season, owner, { label = escHtml(owner), cls = 'name-link' } = {}) => openButton('team', { league, season, owner }, label, cls);
// One game, with both lineups. owner: either of the two managers
const gameLink = (league, season, week, owner, label, { cls = 'name-link' } = {}) => openButton('game', { league, season, week, owner }, label, cls);
// One trade with its grades. idx: its place in buildHubData().trades
const tradeLink = (idx, label, { cls = 'link' } = {}) => openButton('trade', { idx }, label, cls);
// A player's page (Player Journey)
const playerLink = (name, { label = escHtml(name), cls = 'name-link' } = {}) => openButton('player', { player: name }, label, cls);
// A league's season on the Season Review page
const seasonLink = (league, season, { label = String(season), cls = 'name-link' } = {}) => openButton('season', { league, season }, label, cls);
// Two managers on the Head-to-Head page
const rivalryLink = (a, b, label, { cls = 'link' } = {}) => openButton('rivalry', { a, b }, label, cls);

// A link to another page, and optionally a section on it: pageLink('awardcenter', 'All annual awards', { to: 'career-awards-grid' })
const pageLink = (tab, label, { to = '', cls = 'link-row' } = {}) => `<a href="?tab=${tab}" data-go="${tab}"${to ? ` data-to="${to}"` : ''} class="${cls}">${label}${cls === 'link-row' ? icon('arrow-right') : ''}</a>`;

// A manager's name as a link where it is one. Some lists also hold pairs ("Kronik vs JayLeno") or players
const nameHtml = name => searchIndex().managers[name] ? managerLink(name) : escHtml(name);

// --- Small pieces ---

const emptyNote = text => `<p class="empty">${escHtml(text)}</p>`;

// value and note are markup, so escape any name in them
const statTile = (label, value, note = '') => `<div class="stat"><p class="stat-label">${label}</p><p class="stat-value">${value}</p>${note ? `<p class="stat-note">${note}</p>` : ''}</div>`;

// share: 0 to 1. cls colors the filled part
const meter = (share, cls = '') => `<span class="meter"><span class="${cls}" style="width:${(100 * Math.max(0, Math.min(1, share || 0))).toFixed(1)}%"></span></span>`;

// A titled box that opens: explanations, and sections most visitors can skip
const expander = (title, body, { open = false } = {}) => `<details class="expander"${open ? ' open' : ''}><summary>${title}</summary><div class="expander-body">${body}</div></details>`;

const RESULT_TAGS = { W: 'tag-good', L: 'tag-bad', T: '' };
const resultTag = res => `<span class="tag ${RESULT_TAGS[res]} w-7 justify-center px-0">${res}</span>`;

// Marks one button of a .seg or .pill-row as picked (buttons carry data-value)
function pickSegment(box, value) {
    const el = typeof box === 'string' ? document.getElementById(box) : box;
    if (el) el.querySelectorAll('button[data-value]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === String(value))));
}

// Copies text and says so on the button for a moment. The button can have an icon, with its label in a <span>
async function copyText(btn, text, done = 'Copied') {
    try {
        await navigator.clipboard.writeText(text);
    } catch (e) {
        window.prompt('Copy this:', text);
        return;
    }
    if (btn.dataset.copied) return; // still saying so from the last time
    btn.dataset.copied = '1';
    const label = btn.querySelector('span') || btn, use = btn.querySelector('use');
    const was = label.textContent, wasIcon = use && use.getAttribute('href');
    label.textContent = done;
    if (use) use.setAttribute('href', '#i-check');
    setTimeout(() => {
        label.textContent = was;
        if (use) use.setAttribute('href', wasIcon);
        delete btn.dataset.copied;
    }, 2000);
}

// --- Share, next to every Copy button ---
// Opens the phone's own share menu with the same text or link that Copy copies. Most computers don't have one, and then
// there is no button. Closing the menu again is fine; if it can't open, the text is there to copy by hand
async function shareText(text) {
    try {
        await navigator.share(/^https?:\/\/\S+$/.test(text) ? { url: text } : { text });
    } catch (e) {
        if (!['AbortError', 'InvalidStateError'].includes(e.name)) window.prompt('Copy this:', text); // InvalidState: it's already open
    }
}

// onclick: a call of shareText, or of a function that ends in one. data: markup of a data- attribute it reads.
// label: '' for the icon alone, where there is little room. The one in the header and the one in the show notes are in index.html
const shareButton = (onclick, { label = 'Share', data = '', cls = 'btn btn-sm' } = {}) => !navigator.share ? ''
    : `<button type="button" onclick="${onclick}" ${data} class="share ${cls}"${label ? '' : ' aria-label="Share"'}>${icon('share')}${label ? `<span>${label}</span>` : ''}</button>`;

// Android's back button closes whatever is open instead of leaving the page, where the browser supports it.
// Returns a function to call once it's closed some other way. (A <dialog> does this by itself.)
function closeOnBack(close) {
    if (!window.CloseWatcher) return () => {};
    const watcher = new CloseWatcher();
    watcher.onclose = close;
    return () => watcher.destroy();
}

// --- Charts ---
// They're drawn in pixels of normal text, and shown as much bigger as the text on the page is (large text in display.js, or
// a setting of the browser). So the numbers in them grow like everything else
const textScale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
const chartSpace = (box, least = 280) => Math.max(least, Math.round(box.clientWidth / textScale())); // how wide a chart in box can be
const chartSize = (W, H) => `width="${+(W * textScale()).toFixed(1)}" height="${+(H * textScale()).toFixed(1)}" viewBox="0 0 ${W} ${H}"`; // for its <svg>, with the classes "h-auto max-w-full"

// --- Award and record cards ---
// The leader, the next two and a link to the whole list, which opens in the details panel. On a phone it's a compact row
// with the leader only (.rank-card in styles/tailwind.css lays out both).
// entries: [{ name, value, detail }], best first, all plain text. player: true makes the name a player's. An entry about
// one game or one team's season can name it, and its value then opens it: game: { league, season, week, owner } or
// team: { league, season, owner }.
// kind and idx: what openAwardModal or openRecordModal opens. extra: a link of its own at the bottom, wide screens only.
function rankCard({ emoji, title, blurb, entries, kind, idx, empty = 'Not enough data yet.', extra = '' }) {
    const [top, ...others] = entries, rest = others.slice(0, 2);
    const more = entries.length > 3 ? `<span class="link-row">See the top ${entries.length}${icon('arrow-right')}</span>` : '';
    return `
        <article class="card rank-card ${top ? 'card-link' : ''}">
            <span class="rank-mark" aria-hidden="true">${emoji}</span>
            <h3 class="rank-title card-title">${top ? `<button type="button" data-open="${kind}" data-idx="${idx}" class="stretch text-left">${escHtml(title)}</button>` : escHtml(title)}</h3>
            <p class="rank-blurb note">${escHtml(blurb)}</p>
            ${top ? `
            <p class="rank-value">${entryValue(top)}</p>
            <div class="rank-lead">
                <p class="break-words"><span class="relative z-10">${entryName(top)}</span></p>
                <p class="note">${detailHtml(top.detail)}</p>
            </div>
            ${icon('right', 'rank-open text-accent')}
            ${rest.length ? `<ol class="rank-rest">${rest.map((e, i) => `
                <li class="flex items-start gap-2.5">
                    <span class="w-3 shrink-0 tabular-nums text-slate-400">${i + 2}</span>
                    <div class="min-w-0 flex-1">
                        <p class="break-words"><span class="relative z-10">${entryName(e)}</span></p>
                        <p class="note">${detailHtml(e.detail)}</p>
                    </div>
                    <span class="shrink-0 whitespace-nowrap font-semibold tabular-nums text-slate-200">${entryValue(e)}</span>
                </li>`).join('')}</ol>` : ''}
            ${more || extra ? `<div class="rank-more">${more}${extra ? `<span class="relative z-10 ml-auto">${extra}</span>` : ''}</div>` : ''}`
            : `<p class="rank-lead text-sm text-slate-400">${escHtml(empty)}</p>`}
        </article>`;
}

const entryName = e => e.player ? playerLink(e.name) : nameHtml(e.name);

// A record like 40-16 never breaks over two lines: a sentence with records in it as markup, and one record inside other markup
const detailHtml = text => escHtml(text).replace(/\d+-\d+(-\d+)?/g, '<span class="whitespace-nowrap">$&</span>');
const recordHtml = r => `<span class="whitespace-nowrap">${fmtRecord(r)}</span>`;

function entryValue({ value, game, team }) {
    const cls = 'relative z-10 underline decoration-slate-500/60 decoration-dotted decoration-1 underline-offset-4 hover:text-accent';
    return game ? gameLink(game.league, game.season, game.week, game.owner, escHtml(value), { cls })
        : team ? teamLink(team.league, team.season, team.owner, { label: escHtml(value), cls }) : escHtml(value);
}

// The whole list, for the details panel
const rankedList = entries => entries.length ? `<ol class="divided">${entries.map((e, i) => `
    <li class="flex items-start gap-3 py-3">
        <span class="w-6 shrink-0 text-right text-sm font-semibold tabular-nums leading-6 text-slate-400">${i + 1}</span>
        <div class="min-w-0 flex-1">
            <p class="break-words">${entryName(e)}</p>
            <p class="note">${detailHtml(e.detail)}</p>
        </div>
        <span class="shrink-0 whitespace-nowrap font-semibold tabular-nums ${i ? 'text-slate-200' : 'text-white'}">${entryValue(e)}</span>
    </li>`).join('')}</ol>` : emptyNote('Not enough data yet.');

// --- Long lists ---
const uiLists = {}; // list id -> { items, render, first, noun }

// The first few items, with a button for the rest: moreList('belts', belts, beltRowHtml, { first: 5, noun: 'belts' })
function moreList(id, items, render, { first = 5, noun = '', cls = 'space-y-2' } = {}) {
    uiLists[id] = { items, render, first, noun };
    const fits = items.length <= first + 1; // a button that shows one more item isn't worth it
    return `<div class="${cls}" data-list="${escHtml(id)}">${(fits ? items : items.slice(0, first)).map(render).join('')}</div>
        ${fits ? '' : `<button type="button" data-more="${escHtml(id)}" aria-expanded="false" class="btn btn-sm mt-3">${moreLabel(uiLists[id])}</button>`}`;
}
const moreLabel = l => `Show all ${l.items.length.toLocaleString()}${l.noun ? ` ${l.noun}` : ''}`;

function toggleMoreList(btn) {
    const l = uiLists[btn.dataset.more], box = btn.previousElementSibling, open = btn.getAttribute('aria-expanded') !== 'true';
    box.innerHTML = (open ? l.items : l.items.slice(0, l.first)).map(l.render).join('');
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? 'Show fewer' : moreLabel(l);
    if (!open) btn.scrollIntoView({ block: 'nearest' });
}

// --- Tables ---
// A table that fits every screen: columns with `from` only show from that screen width up (xs 360, sm 640, md 768,
// lg 1024), and tapping a row shows the ones that were left out, plus whatever `detail` adds. With large text xs is 414.
//   dataTable({
//     id: 'luck',                    // unique on the site
//     rows: [...],                   // in the order to show them
//     cols: [{
//       label: 'Record',             // short, sentence case
//       html: (row, i) => '...',     // the cell, escaped
//       value: row => 12,            // number or text to sort by; leave out for a column that can't be sorted
//       num: true,                   // numbers: right-aligned
//       from: 'md',                  // hidden on narrower screens, where the opened row shows it instead
//       fold: false,                 // leave it out of the opened row, when another cell already says it there
//       full: 'Regular-season record', // longer name for the opened row and as a tooltip on the heading
//       asc: true                    // the first tap sorts from low to high
//     }],
//     rank: true,                    // number the rows in the order given
//     detail: row => '...',          // more markup for the opened row, built when it opens
//     first: 10, noun: 'managers',   // show 10, then "Show all 34 managers"
//     sorted: 2                      // the column (by position) the rows are already sorted by
//   })
const uiTables = {};
const COL_SHOW = { xs: 'hidden xs:table-cell', sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' };
const COL_FOLD = { xs: 'xs:hidden', sm: 'sm:hidden', md: 'md:hidden', lg: 'lg:hidden' };
// Rows that only open to show those columns look like any other row once there's room for all of them
const ROW_FOLD = { 'xs:hidden': 'xs:!cursor-auto xs:hover:!bg-transparent', 'sm:hidden': 'sm:!cursor-auto sm:hover:!bg-transparent', 'md:hidden': 'md:!cursor-auto md:hover:!bg-transparent', 'lg:hidden': 'lg:!cursor-auto lg:hover:!bg-transparent' };

function dataTable(t) {
    const old = uiTables[t.id], cols = t.cols.map(c => c.label).join('|');
    const kept = old && old.tapped && old.labels === cols; // a new filter keeps the sorting someone chose
    uiTables[t.id] = {
        first: 0, noun: '', sorted: -1, all: false, ...t, labels: cols, tapped: !!kept,
        sort: kept ? old.sort : t.sorted ?? -1, down: kept ? old.down : !(t.cols[t.sorted] || {}).asc
    };
    return `<div data-table="${escHtml(t.id)}" class="relative overflow-x-auto">${tableHtml(uiTables[t.id])}</div>`;
}

function tableHtml(t) {
    let rows = t.rows.map((row, i) => ({ row, i }));
    if (t.tapped) {
        const by = t.cols[t.sort].value, dir = t.down ? -1 : 1;
        const blank = v => v === null || v === undefined || v === '' || Number.isNaN(v);
        rows.sort((a, b) => {
            const x = by(a.row), y = by(b.row);
            if (blank(x) || blank(y)) return blank(x) - blank(y); // nothing to compare: always last
            return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir || a.i - b.i;
        });
    }
    const more = !t.all && t.first && rows.length > t.first + 1, total = rows.length;
    if (more) rows = rows.slice(0, t.first);
    const opens = tableOpens(t);
    const head = t.cols.map((c, n) => {
        const on = n === t.sort, tip = c.full ? ` title="${escHtml(c.full)}"` : '';
        const text = c.value ? `<button type="button" data-sort="${n}"${tip}>${escHtml(c.label)}${on ? icon('down', `h-3.5 w-3.5${t.down ? '' : ' rotate-180'}`) : ''}</button>` : `<span${tip}>${escHtml(c.label)}</span>`;
        return `<th scope="col" class="${c.num ? 'num' : ''} ${c.from ? COL_SHOW[c.from] : ''}"${on ? ` aria-sort="${t.down ? 'descending' : 'ascending'}"` : ''}>${text}</th>`;
    }).join('');
    return `
        <table class="dt">
            <thead><tr>${t.rank ? '<th scope="col" class="rank"><span class="sr-only">Rank</span></th>' : ''}${head}${opens ? `<th scope="col" class="chev ${opens}"><span class="sr-only">Details</span></th>` : ''}</tr></thead>
            <tbody>${rows.map(({ row, i }) => `
                <tr data-row="${i}" class="${opens ? `opens ${ROW_FOLD[opens] || ''}` : ''}">${t.rank ? `<td class="rank">${i + 1}</td>` : ''}${t.cols.map(c => `<td class="${c.num ? 'num' : ''} ${c.from ? COL_SHOW[c.from] : ''}">${c.html(row, i)}</td>`).join('')}${opens ? `<td class="chev ${opens}"><button type="button" aria-expanded="false" aria-label="Details">${icon('down')}</button></td>` : ''}</tr>`).join('')}
            </tbody>
        </table>
        ${t.first && total > t.first + 1 ? `<div class="border-t border-line px-4 py-3"><button type="button" data-rows aria-expanded="${!more}" class="btn btn-sm">${more ? `Show all ${total.toLocaleString()}${t.noun ? ` ${t.noun}` : ''}` : 'Show fewer'}</button></div>` : ''}`;
}

// '' when rows don't open, otherwise the class that hides the arrow on screens where no column is left out
function tableOpens(t) {
    if (t.detail) return 'table-cell';
    const from = ['lg', 'md', 'sm', 'xs'].find(b => t.cols.some(c => c.from === b && c.fold !== false));
    return from ? COL_FOLD[from] : '';
}

function toggleTableRow(tr) {
    const t = uiTables[tr.closest('[data-table]').dataset.table], open = !tr.classList.contains('opened');
    const next = tr.nextElementSibling, btn = tr.querySelector('.chev button');
    if (open && btn && !btn.offsetParent) return; // every column fits on this screen, so there is nothing to open
    if (next && next.classList.contains('detail')) next.remove();
    tr.classList.toggle('opened', open);
    if (btn) btn.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const i = +tr.dataset.row, row = t.rows[i], folded = t.cols.filter(c => c.from && c.fold !== false);
    const hidden = folded.map(c => `<div class="${COL_FOLD[c.from]} flex items-baseline justify-between gap-4 py-1"><dt class="text-slate-400">${escHtml(c.full || c.label)}</dt><dd class="text-right tabular-nums text-slate-100">${c.html(row, i)}</dd></div>`).join('');
    // w-0 min-w-full: it takes the width of the table, so opening a row doesn't move the columns
    tr.insertAdjacentHTML('afterend', `<tr class="detail ${t.detail ? '' : tableOpens(t)}"><td colspan="${tr.cells.length}"><div class="w-0 min-w-full">${hidden ? `<dl>${hidden}</dl>` : ''}${t.detail ? t.detail(row, i) : ''}</div></td></tr>`);
}

// btn: the button in the table that was picked. It is drawn again too, and keeps the focus
function redrawTable(btn, change) {
    const box = btn.closest('[data-table]'), t = uiTables[box.dataset.table], { sort } = btn.dataset;
    change(t);
    box.innerHTML = tableHtml(t);
    const again = box.querySelector(sort === undefined ? '[data-rows]' : `[data-sort="${sort}"]`);
    again.focus({ preventScroll: true });
    again.scrollIntoView({ block: 'nearest' }); // "Show fewer" ends up far above the screen
}

// --- The details panel: a drawer on a computer, a sheet from the bottom on a phone ---
// openPanel({ title, sub, body, ready }): title is plain text, sub and body are markup (body can be a function). A table
// or list in it needs an id of its own (one per league, say): the view below it keeps its rows for when someone goes Back.
// ready(el) runs once it's on screen, for charts and data that takes a moment. Something opened from inside the panel
// goes on top, with a Back button.
const panelViews = [];

function openPanel(view) {
    const box = document.getElementById('panel');
    if (!box.open) panelViews.length = 0;
    else if (panelViews.length) panelViews[panelViews.length - 1].y = document.getElementById('panel-body').scrollTop;
    panelViews.push(view);
    drawPanel();
    if (!box.open) box.showModal();
    document.getElementById('panel-title').focus({ preventScroll: true });
}

function drawPanel() {
    const view = panelViews[panelViews.length - 1], body = document.getElementById('panel-body'), sub = document.getElementById('panel-sub');
    document.getElementById('panel-title').textContent = view.title;
    sub.innerHTML = view.sub || '';
    sub.hidden = !view.sub;
    document.getElementById('panel-back').hidden = panelViews.length < 2;
    body.innerHTML = typeof view.body === 'function' ? view.body() : view.body;
    body.scrollTop = view.y || 0;
    if (view.ready) view.ready(body);
}

function panelBack() {
    panelViews.pop();
    if (!panelViews.length) return closePanel();
    drawPanel();
    document.getElementById('panel-title').focus({ preventScroll: true });
}

function closePanel() {
    const box = document.getElementById('panel');
    if (box.open) box.close();
}

// --- The buttons that jump to the sections of a long page ---
// They sit in the page's <nav class="section-bar"> (PAGE_SECTIONS in app.js) and stay on screen from there on. The button
// of the section that has reached them is marked, and next to them is one back to the top.
const sectionBarHtml = sections => `
    <div>${sections.map(([id, label]) => `<button type="button" data-section="${id}" class="pill">${label}</button>`).join('')}</div>
    <button type="button" data-section="" aria-label="Top of the page" class="btn btn-sm btn-quiet">${icon('arrow-up')}Top</button>`;

// The section that spotlight() (tabs/search.js) went to last: { id, y }. Its button stays marked until someone scrolls on
// from there, also where the page is too short to bring it up to the buttons
let sectionJump = null;

function updateSectionBar() {
    const bar = document.querySelector(`#tab-${currentActiveTab} > .section-bar`);
    if (!bar) return;
    const spots = [...bar.querySelectorAll('.pill')].map(btn => {
        const id = btn.dataset.section, el = document.getElementById(id), there = !!el && el.getClientRects().length > 0;
        if (btn.hidden === there) btn.hidden = !there; // this league, season or pair has no such section
        return there && { id, btn, top: el.getBoundingClientRect().top };
    }).filter(Boolean);
    if (bar.hidden !== spots.length < 3) bar.hidden = spots.length < 3;
    const { top, bottom } = bar.getBoundingClientRect(), stuck = bottom > top && Math.abs(top - parseFloat(getComputedStyle(bar).top)) < 1;
    bar.classList.toggle('stuck', stuck);
    let on = null;
    if (stuck) {
        const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
        spots.forEach(s => { if ((atEnd || s.top <= bottom + 24) && (!on || s.top > on.top + 1)) on = s; }); // of two side by side, the first
        if (sectionJump && Math.abs(sectionJump.y - window.scrollY) < 4) on = spots.find(s => s.id === sectionJump.id) || on;
        else sectionJump = null;
    }
    const row = bar.firstElementChild, was = row.querySelector('[aria-current]');
    if (was === (on && on.btn)) return;
    if (was) was.removeAttribute('aria-current');
    if (on) on.btn.setAttribute('aria-current', 'true');
    row.scrollTo({ left: on ? on.btn.offsetLeft - (row.clientWidth - on.btn.offsetWidth) / 2 : 0 }); // into view, in the middle
}

// app.js calls it on every scroll, and whenever the page gets longer or shorter
let sectionBarWaits = false;
function queueSectionBar() {
    if (sectionBarWaits) return;
    sectionBarWaits = true;
    requestAnimationFrame(() => { sectionBarWaits = false; updateSectionBar(); });
}

function jumpToSection(id) {
    if (id) return spotlight(document.getElementById(id));
    window.scrollTo(0, 0);
    focusPageTitle();
}

// --- Charts drawn at the screen's real width ---
// Call it each time the chart is drawn: redrawOnResize('analytics', drawEloChart). A phone turned sideways, or a window
// made smaller, draws it again while that page is open.
const widthRedraws = {}; // page -> Set of functions
function redrawOnResize(tab, draw) {
    (widthRedraws[tab] = widthRedraws[tab] || new Set()).add(draw);
}

// --- The click handler ---
// It runs before any onclick further up the page, so a name inside a clickable card opens the name, not the card.
const OPENERS = {
    manager: d => openManager(d.owner),
    league: d => openLeague(d.league),
    team: d => openTeam(d.league, Number(d.season), d.owner),
    game: d => openGame(d.league, Number(d.season), Number(d.week), d.owner),
    player: d => goToPlayer(d.player),
    season: d => openSeasonReview(d.league, d.season),
    rivalry: d => goToRivalry(d.a, d.b),
    award: d => openAwardModal(Number(d.idx)),
    record: d => openRecordModal(Number(d.idx)),
    pair: d => openTradeModal(Number(d.idx)),
    trade: d => openTrade(Number(d.idx))
};

document.addEventListener('click', e => {
    const hit = e.target.closest('[data-open], [data-go], [data-section], [data-sort], [data-rows], [data-more], [data-row], a, button, input, select, label, summary');
    if (!hit) return;
    const { dataset: d } = hit;
    if (d.go !== undefined && (e.ctrlKey || e.metaKey || e.shiftKey || e.button)) return; // a new browser tab
    if (d.open) OPENERS[d.open](d);
    else if (d.go !== undefined) goToPage(d.go, d.to || '');
    else if (d.section !== undefined) jumpToSection(d.section);
    else if (d.sort !== undefined) redrawTable(hit, t => {
        const n = Number(d.sort);
        t.down = t.sort === n && (t.tapped || t.sorted === n) ? !t.down : !t.cols[n].asc;
        Object.assign(t, { sort: n, tapped: true });
    });
    else if (d.rows !== undefined) redrawTable(hit, t => { t.all = !t.all; });
    else if (d.more) toggleMoreList(hit);
    else {
        const row = hit.closest('tr[data-row].opens');
        if (!row || (hit !== row && !hit.closest('.chev'))) return; // some other link or button: its own handler runs
        toggleTableRow(row);
    }
    e.preventDefault();
    e.stopPropagation();
}, true);
