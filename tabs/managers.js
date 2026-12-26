// tabs/managers.js: the Managers page (tab id "owners"): everyone's titles, record and team value in one list. A heading sorts
// it, and a row opens for the rest: badges and every season (both in manager-badges.js).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

let showInactiveOwners = false; // managers in no league right now stay hidden until asked for
let ownerSort = { by: 'titles', flip: false };
let ownerRows = {}; // owner -> what their row shows

// What each heading sorts by. Picking it again turns the order around
const OWNER_SORTS = {
    name: (a, b) => a.owner.localeCompare(b.owner),
    titles: (a, b) => byTrophies(a, b) || b.value - a.value,
    pct: (a, b) => b.pct - a.pct,
    value: (a, b) => b.value - a.value
};

// The heading and the rows have the same columns. A phone shows the record in the line below the name, a very narrow
// one the share of wins too, and only a wide screen has a column for the badges
const OWNER_COLS = 'grid grid-cols-[minmax(0,1fr)_2.25rem_3rem_2.75rem_1.25rem] tight:grid-cols-[minmax(0,1fr)_2.25rem_2.75rem_1.25rem] items-center gap-x-2 px-4 md:grid-cols-[minmax(0,1fr)_4rem_6rem_4rem_4rem_1.25rem] md:gap-x-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4rem_6rem_4rem_4rem_1.25rem]';

function renderOwners() {
    const finishes = managerFinishes();
    ownerRows = {};
    Object.values(searchIndex().managers).forEach(({ owner, now, seasons }) => {
        ownerRows[owner] = { champ: [], runner: [], third: [], ...finishes[owner], owner, now: [...now], last: Math.max(...seasons), w: 0, l: 0, t: 0, value: 0, picks: 0, firsts: 0 };
    });
    Object.values(buildHubData().seasons).forEach(st => Object.values(st.teams).forEach(t => {
        const m = ownerRows[t.owner];
        if (m) ['w', 'l', 't'].forEach(k => { m[k] += t[k]; });
    }));
    collectValueTeams('ALL').forEach(t => {
        const m = ownerRows[t.owner];
        m.value += t.totalValue; m.picks += t.totalPicks; m.firsts += t.firstRdCount;
    });
    Object.values(ownerRows).forEach(m => { m.pct = winShare(m); });
    document.getElementById('owners-grid').innerHTML = Object.values(ownerRows).map(ownerRowHtml).join('');
    sortOwners();
    toggleInactiveOwners(showInactiveOwners);
}

function ownerRowHtml(m) {
    const tagline = (managerMeta[m.owner] || {}).tagline, { now } = m;
    const best = (computeManagerBadges()[m.owner] || []).filter(b => b.kind === 'gold' && b.name !== 'Champion'); // titles have a column
    const number = (label, text, cls = '') => `<span class="whitespace-nowrap text-right tabular-nums md:row-span-3 ${cls}"><span class="sr-only">${label}: </span>${text}</span>`;
    return `
        <details data-owner="${escHtml(m.owner)}"${now.length ? '' : ' data-inactive'} class="group" ontoggle="fillOwner(this)">
            <summary class="${OWNER_COLS} py-3 text-sm text-slate-200 hover:bg-raised/40 group-open:bg-raised/40">
                <h2 class="name-line min-w-0 break-words">${managerLink(m.owner)}</h2>
                ${number('Titles', m.champ.length, m.champ.length ? 'font-semibold text-white' : 'text-slate-400')}
                ${number('Record', fmtRecord(m), 'hidden md:block')}
                ${number('Win %', m.w + m.l + m.t ? pct1(m.pct) : '–', 'tight:hidden')}
                ${number('Value', m.value ? `${Math.round(m.value / 1000)}k` : '–')}
                ${icon('down', 'text-slate-400 group-open:rotate-180 md:row-span-3')}
                <span class="note col-span-full md:col-span-1">
                    ${tagline ? `<span class="block text-slate-300">${escHtml(tagline)}</span>` : ''}
                    <span class="md:hidden">${recordHtml(m)}${m.w + m.l + m.t ? `<span class="hidden tight:inline"> (${pct1(m.pct)})</span>` : ''} · </span>${!now.length ? `Last played in ${m.last}` : now.length > 2 ? `${now.length} leagues now` : escHtml(now.join(', '))}
                </span>
                <span class="${best.length ? 'mt-1.5 flex' : 'hidden lg:block'} col-span-full flex-wrap gap-1.5 md:col-span-1 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:mt-0">${best.map(b => `<span class="tag tag-gold">${b.icon} ${escHtml(b.name)} ${escHtml(b.label)}</span>`).join('')}</span>
            </summary>
            <div class="space-y-6 bg-raised/40 px-4 pb-5 pt-2"></div>
        </details>`;
}

// The rest of a manager, built when their row opens for the first time
function fillOwner(row) {
    const box = row.lastElementChild, m = ownerRows[row.dataset.owner];
    if (!row.open || box.innerHTML) return;
    const c = careerStats(m.owner);
    box.innerHTML = `
        <div class="grid grid-cols-2 gap-2 ${m.value ? 'sm:grid-cols-3 lg:grid-cols-6' : 'sm:grid-cols-4'}">
            ${statTile('Runner-up finishes', c.runners)}
            ${statTile('3rd-place finishes', c.thirds)}
            ${statTile('Last-place finishes', c.sackos)}
            ${statTile('Playoff trips', c.playoffs, `in ${plural(c.done, 'finished season')}`)}
            ${m.value ? statTile('First-round picks', m.firsts, m.picks ? `of ${plural(m.picks, 'future pick')}` : 'no future picks')
                + statTile('Team value', m.value.toLocaleString(), 'players and picks') : ''}
        </div>
        <div class="grid gap-6 lg:grid-cols-2">
            ${panelSection('Badges', managerBadgesHtml(m.owner))}
            ${managerTimelineHtml(m.owner)}
        </div>
        ${panelLinks({ owner: m.owner }, [
            ['Head-to-Head', 'goToRivalry(this.dataset.owner)'], ['Season Wrapped', 'goToWrapped(this.dataset.owner)'], ['Full profile', 'openManager(this.dataset.owner)']
        ])}`;
}

// Without a heading picked, the list keeps its order
function sortOwners(by = '') {
    if (by) ownerSort = { by, flip: by === ownerSort.by && !ownerSort.flip };
    const order = OWNER_SORTS[ownerSort.by], dir = ownerSort.flip ? -1 : 1;
    const head = (key, label, cls = 'justify-self-end') => {
        const on = ownerSort.by === key, down = (key === 'name') === ownerSort.flip;
        return `<button type="button" onclick="sortOwners('${key}')" aria-pressed="${on}" class="${cls} relative h-9 font-medium hover:text-white aria-pressed:text-white">${label}${on ? icon('down', `absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${key === 'name' ? 'left-full ml-1' : 'right-full mr-0.5'}${down ? '' : ' rotate-180'}`) : ''}</button>`;
    };
    document.getElementById('owners-head').innerHTML = `
        <div class="${OWNER_COLS} text-xs text-slate-400">
            ${head('name', 'Manager', 'justify-self-start')}<span class="hidden lg:block"></span>${head('titles', 'Titles')}<span class="hidden text-right font-medium md:block">Record</span>${head('pct', 'Win %', 'justify-self-end tight:hidden')}${head('value', 'Value')}
        </div>`;
    const grid = document.getElementById('owners-grid'), row = {};
    [...grid.children].forEach(el => { row[el.dataset.owner] = el; });
    grid.append(...Object.values(ownerRows).sort((a, b) => !a.now.length - !b.now.length || order(a, b) * dir).map(m => row[m.owner]));
}

// The button that shows or hides managers who are in no league now
function toggleInactiveOwners(show = !showInactiveOwners) {
    showInactiveOwners = show;
    const rows = [...document.querySelectorAll('#owners-grid > [data-inactive]')], btn = document.getElementById('owners-inactive-toggle');
    rows.forEach(r => r.classList.toggle('hidden', !show));
    btn.parentElement.classList.toggle('hidden', !rows.length);
    btn.textContent = `${show ? 'Hide' : 'Show'} inactive managers (${rows.length})`;
}
