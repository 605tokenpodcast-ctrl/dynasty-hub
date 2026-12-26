// tabs/trophy-room.js: the Trophy Room (tab id "dashboard"): who has won the most, and every league's champions by year. The
// Sacko and the Title Belts further down are in sacko-wall.js and title-belt.js. The Managers page also uses managerFinishes.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

const TROPHY_ROWS = 10; // managers in the ranking before the button for the rest
const NOTE_LINK = 'whitespace-nowrap tabular-nums underline decoration-slate-500/60 decoration-dotted underline-offset-4 hover:text-accent'; // a year or score in small gray text

// A league in the first column of a table. On a phone a long name takes two lines and leaves the room to the column next to it,
// also one like "Winner_take_all"
const leagueCell = league => leagueLink(league, { label: escHtml(league).replace(/_/g, '_<wbr>'), cls: 'name-link max-w-[7rem] tight:max-w-[6rem] sm:max-w-none' });

// Every season a manager ended first, second, third or last, newest first: { owner: { owner, champ, runner, third, sacko } }
function managerFinishes() {
    const by = {};
    Object.values(buildHubData().seasons).sort((a, b) => b.season - a.season || a.league.localeCompare(b.league)).forEach(st => {
        ['champ', 'runner', 'third', 'sacko'].forEach(place => {
            const owner = st[place];
            if (owner) (by[owner] = by[owner] || { owner, champ: [], runner: [], third: [], sacko: [] })[place].push(st);
        });
    });
    return by;
}

// Most titles first, then second and third places
const byTrophies = (a, b) => b.champ.length - a.champ.length || b.runner.length - a.runner.length || b.third.length - a.third.length;

function renderTrophyRoom() {
    const rows = Object.values(managerFinishes()).filter(r => r.champ.length + r.runner.length + r.third.length)
        .sort((a, b) => byTrophies(a, b) || a.owner.localeCompare(b.owner));
    const place = r => rows.findIndex(x => !byTrophies(x, r)) + 1; // the same trophies share a place
    document.getElementById('trophy-ranking').innerHTML = !rows.length ? emptyNote('No finished seasons yet.') : `
        <div class="card overflow-hidden">
            <div class="flex items-center gap-2 border-b border-line px-4 py-2.5 text-xs font-medium text-slate-400 tight:gap-1.5 tight:px-3 sm:gap-3">
                <span class="min-w-0 flex-1 pl-7 tight:pl-[1.625rem] sm:pl-8">Manager</span><span class="w-8 text-right">Titles</span><span class="w-6 text-right tight:w-5">2nd</span><span class="w-6 text-right tight:w-5">3rd</span><span class="w-5 tight:w-4"></span>
            </div>
            <div id="trophy-room-grid" class="divided">${rows.map((r, i) => `<div class="${i < TROPHY_ROWS ? '' : 'hidden'}">${trophyRow(r, place(r), rows[0].champ.length)}</div>`).join('')}</div>
            ${rows.length > TROPHY_ROWS ? `<div class="border-t border-line px-4 py-3"><button type="button" onclick="toggleTrophyRows(this)" aria-expanded="false" class="btn btn-sm">Show all ${rows.length} managers</button></div>` : ''}
        </div>`;
    renderLeagueChampions();
}

// The name comes first in the markup, where tests and screen readers look for it. most: titles of the manager at the top
function trophyRow(r, place, most) {
    const count = (label, { length }, cls) => `<span class="${cls} shrink-0 text-right tabular-nums ${length ? '' : 'text-slate-400'}"><span class="sr-only">${label}: </span>${length}</span>`;
    return `
        <details class="group">
            <summary class="flex items-center gap-2 px-4 py-3 text-sm text-slate-200 tight:gap-1.5 tight:px-3 sm:gap-3 lg:py-4 hover:bg-raised/40 group-open:bg-raised/40">
                <span class="min-w-0 flex-1 break-words">${managerLink(r.owner)}</span>
                <span class="order-first w-5 shrink-0 text-right text-sm font-semibold tabular-nums text-slate-400">${place}</span>
                <span class="hidden w-1/5 sm:block stacked:lg:hidden">${meter(r.champ.length / most, 'bg-gold')}</span>
                ${count('Titles', r.champ, 'w-8 font-semibold')}
                ${count('2nd', r.runner, 'w-6 tight:w-5')}
                ${count('3rd', r.third, 'w-6 tight:w-5')}
                ${icon('down', 'w-5 tight:w-4 text-slate-400 group-open:rotate-180')}
            </summary>
            <div class="grid gap-x-8 gap-y-4 bg-raised/40 px-4 pb-4 pt-1 sm:grid-cols-3 lg:grid-cols-1">
                ${finishList('🏆 Titles', r.champ)}${finishList('🥈 Runner-up', r.runner)}${finishList('🥉 3rd place', r.third)}
            </div>
        </details>`;
}

// What a manager did in which league, the most first. Every year opens that Season Review
function finishList(title, seasons) {
    const leagues = {};
    seasons.forEach(st => { (leagues[st.league] = leagues[st.league] || []).push(st.season); });
    return !seasons.length ? '' : `
        <div>
            <p class="eyebrow">${title}</p>
            <ul class="mt-1 text-sm">${Object.entries(leagues).sort((a, b) => b[1].length - a[1].length).map(([league, years]) => `
                <li class="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-1.5">
                    <span class="min-w-0 break-words text-slate-300">${escHtml(league)}</span>
                    <span class="ml-auto flex flex-wrap justify-end gap-x-3 gap-y-2 tabular-nums">${years.map(y => seasonLink(league, y)).join('')}</span>
                </li>`).join('')}</ul>
        </div>`;
}

// Unlike moreList, every row is on the page from the start, because tests look managers up in it
function toggleTrophyRows(btn) {
    const rows = [...document.getElementById('trophy-room-grid').children], all = btn.getAttribute('aria-expanded') !== 'true';
    rows.forEach((row, i) => row.classList.toggle('hidden', !all && i >= TROPHY_ROWS));
    btn.setAttribute('aria-expanded', String(all));
    btn.textContent = all ? 'Show fewer' : `Show all ${rows.length} managers`;
    if (!all) btn.scrollIntoView({ block: 'nearest' });
}

// --- Champions by league ---
function renderLeagueChampions() {
    const all = Object.values(buildHubData().seasons).filter(st => st.champ).sort((a, b) => b.season - a.season);
    const rows = homeSeasons().map(({ league, season }) => ({ league, season, won: all.filter(st => st.league === league) }));
    document.getElementById('champions-table').innerHTML = `<div class="card overflow-hidden">${dataTable({
        id: 'league-champions', rows, cols: [
            { label: 'League', html: r => leagueCell(r.league) },
            { label: 'Champion', html: ({ league, won: [st] }) => !st ? '<span class="note">None yet</span>' : `${managerLink(st.champ)}
                <span class="note block">${seasonLink(league, st.season, { cls: NOTE_LINK })}${st.runner ? `, <span class="whitespace-nowrap tight:whitespace-normal">over ${escHtml(st.runner)}</span>` : ''}</span>` }
        ],
        detail: r => !r.won.length ? `<p class="note">The first champion comes at the end of the ${r.season} season.</p>` : `
            <p class="eyebrow">Every champion, and who they beat in the final</p>
            <ul class="tabular-nums">${r.won.map(st => `
                <li class="flex items-baseline gap-3 pt-3">
                    ${seasonLink(r.league, st.season)}
                    <span class="min-w-0 break-words">${managerLink(st.champ)}${st.runner ? ` <span class="text-slate-400">over</span> ${managerLink(st.runner)}` : ''}</span>
                </li>`).join('')}</ul>`
    })}</div>`;
}
