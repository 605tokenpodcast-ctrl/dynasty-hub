// tabs/search.js: the search box in the header: jumps to a manager, player, league, page or rivalry (owns searchIndexCache; initApp in app.js resets it).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- SEARCH ---
// Extra words that should find a page, on top of its name and the name of its entry in the menu
const SEARCH_TAB_WORDS = {
    home: 'start front page overview dashboard standings leagues latest trades this week', dashboard: 'championships titles champions podium trophies', power: 'rankings strength team value stock chart risers fallers ktc',
    owners: 'owners profiles badges career timeline', exposure: 'who owns rostered shares', journey: 'player history who had',
    weeklyawards: 'toilet bowl belt upset blunder sleeper post', awardcenter: 'best coach fraud cinderella mvp elo career season',
    awards: 'bench blunders high scores', analytics: 'elo schedule swap consistency contender rebuilder lineup iq best ball waiver faab pickups',
    review: 'standings gazette podium final', wrapped: 'recap my season', records: 'streaks blowouts highest score all time',
    luck: 'all play schedule unlucky lucky', picks: 'rookie draft order tank watch future picks 1.01', drafts: 'draft grades boards hit rates rookies',
    trades: 'trades grades deals lineage', h2h: 'head to head rivalry rivalries versus vs compare career', matchups: 'live scores this week nail biters schedule',
    playoffs: 'playoff odds simulation title race replay clinch bracket', synergy: 'trade partners pairs', leagues: 'raw data sheets'
};

// Sections inside a tab that people look for by name: [tab, element to scroll to, label, extra words]
const SEARCH_SECTIONS = [
    ['home', 'home-head', 'Offseason home', 'countdown rookie draft date nfl draft kickoff champions risers fallers latest trades'],
    ['dashboard', 'league-champions', 'Champions by league', 'who won winners every year title history'],
    ['dashboard', 'title-belt-grid', 'The Title Belts', 'lineal belt holder defenses'],
    ['dashboard', 'sacko-wall', 'The Sacko', 'last place'],
    ['awardcenter', 'overall-coach', 'Overall Best Coach', 'coach of the year award formula'],
    ['awardcenter', 'regular-coach', 'Regular Season Coach', 'coach of the year award'],
    ['awardcenter', 'award-history', 'Past award winners', 'award history past winners who won every year season champion sacko most wins'],
    ['awardcenter', 'career-awards', 'Career awards', 'ice veins trade shark iron man all time'],
    ['weeklyawards', 'sleeper-posts', 'Post the awards to Sleeper', 'copy message league chat gazette'],
    ['analytics', 'elo-chart', 'Elo ratings', 'rating strength all time'],
    ['analytics', 'schedule-swap', 'Schedule swap', 'what if'],
    ['analytics', 'consistency-chart', 'Consistency', 'steady boom bust swing average'],
    ['analytics', 'contender-chart', 'Contender or rebuilder', 'contending rebuilding win now roster value age'],
    ['analytics', 'lineup-iq', 'Lineup IQ', 'lineup decisions perfect weeks bench points team mvp'],
    ['analytics', 'best-ball', 'Best-ball standings', 'optimal lineups what if'],
    ['analytics', 'pickup-report', 'Waiver wire', 'pickups budget faab report'],
    ['picks', 'picks-by-manager', 'Future picks by manager', 'who owns holds first round picks trade value'],
    ['drafts', 'drafts-skill', 'Best drafters', 'drafting skill leaderboard'],
    ['drafts', 'drafts-steals', 'Biggest steals and busts', 'best worst draft picks ever'],
    ['drafts', 'drafts-hit-rates', 'Rookie pick hit rates', 'busts hits'],
    ['trades', 'trades-help', 'How trade grades work', 'deal grade outcome grade letters margin'],
    ['synergy', 'trade-records', 'Trade records', 'best trader won lost fleeced'],
    ['playoffs', 'title-race', 'Title race replay', 'odds by week chart collapse comeback season'],
    ['awards', 'bench-points', 'Points left on the bench', 'most bench points benched players'],
    ['records', 'records-watch', 'Record watch', 'records in danger'],
    ['records', 'records-games', 'Single-game records', 'highest score biggest blowout closest win nail biter heartbreak'],
    ['records', 'records-streaks', 'Longest streaks', 'winning losing playoff streak record'],
    ['records', 'records-rivalries', 'Rivalry records', 'greatest rivalry biggest nemesis lopsided'],
    ['records', 'bench-regret', 'Bench regrets', 'hall left on the bench playoff losses optimal lineup']
];

let searchIndexCache = null;
let searchResults = [];   // what is on screen: [{ ref, icon, title, sub, go, links: [{ label, go }] }]
let searchActive = 0;
let searchOpener = null;  // what had focus before the box opened
let searchBack = null;    // from closeOnBack (ui.js): the back button closes the box

// Managers, leagues, pages and everyone on a roster now. Players from the past are added a moment later
// (searchHistoryNames), so opening the box never waits for them.
function searchIndex() {
    if (searchIndexCache) return searchIndexCache;
    const managers = {}, players = {}, leagues = [];
    const manager = label => {
        const owner = getMasterOwner(label);
        if (!owner) return null;
        const m = managers[owner] = managers[owner] || { owner, key: searchKey(owner), now: new Set(), titles: 0, seasons: new Set(), labels: {} };
        const text = String(label).trim();
        m.labels[searchKey(text)] = text;
        return m;
    };
    Object.keys(globalMasterData).forEach(league => {
        if (!Array.isArray(globalMasterData[league])) return;
        const at = { league, key: searchKey(league), teams: 0, titles: [] };
        sectionRows(league, 'standings').forEach(r => {
            const m = r[1] && manager(r[1]);
            if (!m) return;
            m.seasons.add(parseInt(r[0], 10) || 0);
            if (/league champion/i.test(r[4])) { m.titles++; at.titles.push([parseInt(r[0], 10) || 0, m.owner]); }
        });
        sectionRows(league, 'rosters').forEach(r => {
            const m = manager(r[0]);
            if (!m) return;
            at.teams++;
            m.now.add(league);
            String(r[3] || '').split(',').forEach(x => {
                const p = x.trim().match(/^(.+?)\s*\(([A-Z/]+)\s*-\s*([A-Z]+)\)$/);
                if (!p) return;
                const k = normalizePlayerName(p[1]);
                const e = players[k] = players[k] || { name: p[1], key: searchKey(p[1]), pos: p[2], nfl: p[3], teams: [] };
                e.teams.push({ league, owner: m.owner });
            });
        });
        // A league that can't sync has no rosters here: whoever played its newest season is in it now
        if (isHistoryOnly(league)) {
            const newest = leagueProfile(league)['Current Season'];
            sectionRows(league, 'standings').filter(r => r[1] && String(r[0]).trim() === newest).forEach(r => { at.teams++; manager(r[1]).now.add(league); });
        }
        leagues.push(at);
    });
    // The name of its entry in the menu finds a page too
    const pages = PAGES.map(tab => ({ tab, el: '', label: pageName(tab), key: searchKey(pageName(tab)), words: searchKey(`${menuEntry(tab)?.textContent || ''} ${SEARCH_TAB_WORDS[tab]}`) }))
        .concat(SEARCH_SECTIONS.filter(([, el]) => el !== 'home-head' || offseasonState().on).map(([tab, el, label, words]) => ({ tab, el, label, key: searchKey(label), words: searchKey(words), under: pageName(tab) })));
    if (!isInstalled()) pages.push({ tab: '', el: 'install', label: 'Install as an app', key: 'install as an app', words: 'download home screen offline phone', note: 'opens full screen and works without a connection', go: installApp });
    return (searchIndexCache = { managers, players, leagues, pages, history: false });
}

// Everyone who was ever drafted, started, benched or picked up, one league at a time so typing stays smooth
function searchHistoryNames(done) {
    const idx = searchIndex();
    if (idx.history) return;
    idx.history = true;
    const leagues = idx.leagues.map(l => l.league);
    const step = () => {
        const league = leagues.shift();
        if (!league || searchIndexCache !== idx) return done && done();
        const seen = new Set(); // "Josh Allen (QB)", so each spelling is parsed once
        const addAll = (text, sep) => String(text || '').split(sep).forEach(s => { const i = s.lastIndexOf(')'); if (i > 0) seen.add(s.slice(0, i + 1).trim()); });
        sectionRows(league, 'lineups').forEach(r => { addAll(r[5], '; '); addAll(r[6], '; '); });
        sectionRows(league, 'moves').forEach(r => { addAll(r[5], ', '); addAll(r[6], ', '); });
        sectionRows(league, 'drafts').forEach(r => seen.add(String(r[5] || '').trim()));
        seen.forEach(s => {
            const m = s.match(/^(.+?)\s*\(([^()]+)\)$/);
            const k = m && normalizePlayerName(m[1]);
            if (k && !idx.players[k]) idx.players[k] = { name: m[1], key: searchKey(m[1]), pos: m[2], nfl: '', teams: [] };
        });
        setTimeout(step, 0);
    };
    setTimeout(step, 0);
}

// --- Where a result goes ---

// Scrolls to an element, clear of the header where that stays on screen, and rings it for a moment so it's easy to spot
function spotlight(el) {
    if (!el) return window.scrollTo(0, 0);
    if (el.tabIndex < 0) el.tabIndex = -1; // so that it can have the focus
    el.focus({ preventScroll: true });
    requestAnimationFrame(() => {
        updateSectionBar(); // on a page that has just opened
        // What stays on screen above it: the header on a computer, and the page's section buttons
        const header = document.querySelector('header'), bar = document.querySelector(`#tab-${currentActiveTab} > .section-bar`);
        const covered = Math.max(0, header.offsetHeight + parseFloat(getComputedStyle(header).top)) + (bar && getComputedStyle(bar).position === 'sticky' ? bar.offsetHeight : 0);
        const top = el.getBoundingClientRect().top + window.scrollY - covered - 12;
        window.scrollTo(0, top > 100 ? top : 0); // so close to the top of the page, all of it can stay
        sectionJump = { id: el.id, y: window.scrollY }; // ui.js
        updateSectionBar();
        el.classList.add('ring-2', 'ring-accent', 'ring-offset-4', 'ring-offset-darkbg');
        setTimeout(() => el.classList.remove('ring-2', 'ring-accent', 'ring-offset-4', 'ring-offset-darkbg'), 2200);
    });
}

function goToPage(tab, elementId = '') {
    if (!Object.keys(globalMasterData).length) { // still loading: initApp opens the page the address names
        window.history.replaceState(null, '', `?tab=${tab}`);
        toggleNavMenu(false);
        return markMenu(tab);
    }
    switchTab(tab);
    spotlight(elementId ? document.getElementById(elementId) : null);
}

function goToManager(owner) {
    switchTab('owners');
    if (!searchIndex().managers[owner].now.size) toggleInactiveOwners(true); // their row is hidden until then
    const row = [...document.getElementById('owners-grid').children].find(c => c.dataset.owner === owner);
    row.open = true;
    spotlight(row);
}

function goToPlayer(name) {
    const built = renderedTabs.has('journey');
    document.getElementById('journey-search').value = name;
    switchTab('journey');
    if (built) renderPlayerJourney();
    window.scrollTo(0, 0);
}

// A league's view on one of the tabs that have a league picker, on its newest season
function goToLeague(league, tab = 'power') {
    if (tab === 'review') return openSeasonReview(league);
    const built = renderedTabs.has(tab);
    if (tab === 'power') pickOption('power-league-selector', league);
    if (tab === 'records') pickOption('records-league-filter', league);
    if (tab === 'playoffs') pickTitleRace(new URLSearchParams({ league }));
    switchTab(tab);
    if (built && tab === 'power') renderPowerRankings();
    if (built && tab === 'records') renderRecords();
    if (tab === 'drafts' && pickOption('drafts-league', league)) setDraftMode('league');
    window.scrollTo(0, 0);
}

function goToMatchups(owner) {
    pickMatchupOwner(owner);
    switchTab('matchups');
    window.scrollTo(0, 0);
}

// On the manager's newest season: someone who left has nothing to show for this one
function goToWrapped(owner) {
    ensureTabRendered('wrapped');
    pickOption('wrapped-manager', owner);
    pickOption('wrapped-season', String(Math.max(...searchIndex().managers[owner].seasons)));
    renderWrapped();
    switchTab('wrapped');
    window.scrollTo(0, 0);
}

// --- What a search finds ---

function managerResult(m) {
    const last = Math.max(...m.seasons, 0), playing = m.now.size > 0;
    return {
        ref: `manager:${m.owner}`, icon: 'user', title: m.owner,
        sub: [playing ? `${plural(m.now.size, 'league')} now` : last ? `Last played in ${last}` : '', m.titles ? plural(m.titles, 'title') : '', m.via ? `team name: ${m.via}` : ''].filter(Boolean).join(' · '),
        go: () => goToManager(m.owner),
        links: [playing && { label: 'Matchups', go: () => goToMatchups(m.owner) },
            { label: 'Head-to-Head', go: () => goToRivalry(m.owner) },
            { label: 'Season Wrapped', go: () => goToWrapped(m.owner) }].filter(Boolean)
    };
}

function playerResult(p) {
    const owners = [...new Set(p.teams.map(t => t.owner))];
    return {
        ref: `player:${normalizePlayerName(p.name)}`, icon: 'football', title: p.name,
        sub: [[p.pos, p.nfl].filter(Boolean).join(' · '), p.teams.length ? `on ${plural(p.teams.length, 'roster')}: ${owners.slice(0, 3).join(', ')}${owners.length > 3 ? ` +${owners.length - 3}` : ''}` : 'not rostered now'].filter(Boolean).join(' · '),
        go: () => goToPlayer(p.name), links: []
    };
}

function leagueResult(l) {
    const champ = [...l.titles].sort((a, b) => b[0] - a[0])[0], history = isHistoryOnly(l.league); // no rosters, drafts or odds to show
    return {
        ref: `league:${l.league}`, icon: 'trophy', title: l.league,
        sub: [`${history ? 'RSO, ' : ''}${leagueRules(l.league).type === 'redraft' ? 'Redraft' : 'Dynasty'}, ${plural(l.teams, 'team')}`, champ ? `${champ[0]} champion: ${champ[1]}` : ''].filter(Boolean).join(' · '),
        go: () => goToLeague(l.league, history ? 'review' : 'power'),
        links: [!history && { label: 'Season Review', go: () => goToLeague(l.league, 'review') }, !history && { label: 'Playoff Odds', go: () => goToLeague(l.league, 'playoffs') },
            !history && { label: 'Drafts', go: () => goToLeague(l.league, 'drafts') }, { label: 'Records', go: () => goToLeague(l.league, 'records') }].filter(Boolean)
    };
}

function pageResult(p) {
    return { ref: `page:${p.tab}:${p.el}`, icon: 'right', title: p.label, sub: p.note || (p.under ? `on ${p.under}` : ''), go: p.go || (() => goToPage(p.tab, p.el)), links: [] };
}

function rivalryResult(a, b) {
    const h = headToHead(a, b);
    return { ref: `rivalry:${a}||${b}`, icon: 'swords', title: `${a} vs ${b}`, sub: h.w + h.l + h.t ? `${fmtRecord(h)} all time` : 'never met', go: () => goToRivalry(a, b), links: [] };
}

// A player's best trade value in the leagues that roster them, worked out the first time it's needed
function searchValue(p) {
    if (p.value === undefined) p.value = Math.max(0, ...p.teams.map(t => playerValueByName(p.name, t.league)));
    return p.value;
}

// Best matches first inside each group, and the group with the best match on top
function searchFor(text) {
    const q = searchKey(text), idx = searchIndex();
    if (!q) return [];
    const best = (list, rank, order, max) => list.map(x => ({ x, r: rank(x) })).filter(m => m.r >= 0)
        .sort((a, b) => a.r - b.r || order(a.x, b.x)).slice(0, max);
    const managerRank = (m, query) => {
        const own = searchRank(m.key, query);
        if (own >= 0) return { r: own, via: '' };
        // Team names count too, a step behind the manager's own name
        const viaKey = Object.keys(m.labels).filter(k => searchRank(k, query) >= 0).sort((a, b) => searchRank(a, query) - searchRank(b, query))[0];
        return viaKey ? { r: Math.min(4, searchRank(viaKey, query) + 1), via: m.labels[viaKey].replace(/\s*\([^()]*\)$/, '') } : { r: -1, via: '' };
    };
    const everyone = Object.values(idx.managers);
    const managers = best(everyone.map(m => ({ ...m, via: managerRank(m, q).via })), m => managerRank(m, q).r,
        (a, b) => b.now.size - a.now.size || b.titles - a.titles || a.owner.localeCompare(b.owner), 5);
    // A last name counts as much as a first name, and the best players on a roster today come first
    const players = best(Object.values(idx.players), p => { const r = searchRank(p.key, q); return r === 2 ? 1 : r; },
        (a, b) => !!b.teams.length - !!a.teams.length || searchValue(b) - searchValue(a) || a.name.localeCompare(b.name), 8);
    const leagues = best(idx.leagues, l => searchRank(l.key, q), (a, b) => a.league.localeCompare(b.league), 4);
    const pages = best(idx.pages, p => {
        const own = searchRank(p.key, q);
        if (own >= 0) return own;
        const words = searchRank(p.words, q);
        return words >= 0 && words <= 3 ? 3 : -1;
    }, () => 0, 5);
    const groups = [
        { name: 'Managers', top: managers.length ? managers[0].r : 9, items: managers.map(m => managerResult(m.x)) },
        { name: 'Players', top: players.length ? players[0].r : 9, items: players.map(m => playerResult(m.x)) },
        { name: 'Leagues', top: leagues.length ? leagues[0].r : 9, items: leagues.map(m => leagueResult(m.x)) },
        { name: 'Pages', top: pages.length ? pages[0].r : 9, items: pages.map(m => pageResult(m.x)) }
    ].filter(g => g.items.length).sort((a, b) => a.top - b.top);

    // Two managers typed together open their rivalry; "kronik vs" on its own lists who that manager plays the most
    const one = query => (best(everyone, m => { const r = searchRank(m.key, query); return r <= 2 ? r : -1; }, (a, b) => b.now.size - a.now.size || b.titles - a.titles, 1)[0] || {}).x;
    const half = text.match(/^(.*\S)\s+(?:vs?\.?|versus)\s*$/i), first = half && one(searchKey(half[1]));
    if (first) return [{ name: `${possessive(first.owner)} rivals`, items: rivalList(first.owner).slice(0, 8).map(r => rivalryResult(first.owner, r.owner)) }];
    const pair = searchPairs(text).map(([a, b]) => [one(a), one(b)]).find(([a, b]) => a && b && a.owner !== b.owner);
    if (pair) groups.unshift({ name: 'Rivalry', items: [rivalryResult(pair[0].owner, pair[1].owner)] });
    return groups;
}

// The last things opened from search, kept on this device
function recentSearches() {
    let refs = [];
    try { refs = JSON.parse(chatStore('recentSearches') || '[]'); } catch (e) { /* start over */ }
    const idx = searchIndex();
    return (Array.isArray(refs) ? refs : []).map(ref => {
        const [kind, ...rest] = String(ref).split(':'), id = rest.join(':');
        if (kind === 'manager') return idx.managers[id] && managerResult(idx.managers[id]);
        if (kind === 'player') return idx.players[id] && playerResult(idx.players[id]);
        if (kind === 'league') { const l = idx.leagues.find(x => x.league === id); return l && leagueResult(l); }
        if (kind === 'page') { const p = idx.pages.find(x => `${x.tab}:${x.el}` === id); return p && pageResult(p); }
        const [a, b] = id.split('||');
        return kind === 'rivalry' && idx.managers[a] && idx.managers[b] ? rivalryResult(a, b) : null;
    }).filter(Boolean);
}

// Before anything is typed: recent picks, then every league and current manager, as one-tap chips
function searchStartGroups() {
    const idx = searchIndex();
    return [
        { name: 'Recent', items: recentSearches() },
        { name: 'Leagues', items: idx.leagues.map(leagueResult) },
        { name: 'Managers', items: Object.values(idx.managers).filter(m => m.now.size).sort((a, b) => a.owner.localeCompare(b.owner)).map(managerResult) }
    ].filter(g => g.items.length);
}

// --- The box itself ---

function renderSearch() {
    const text = document.getElementById('search-input').value;
    const groups = searchKey(text) ? searchFor(text) : searchStartGroups();
    searchResults = groups.flatMap(g => g.items);
    searchActive = 0;
    const typed = !!searchKey(text);
    let i = 0;
    const row = r => {
        const n = i++;
        return `
            <div>
                <button type="button" role="option" id="search-option-${n}" onclick="pickSearch(${n})" class="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-raised">
                    <span class="flex w-7 shrink-0 justify-center text-slate-400">${icon(r.icon)}</span>
                    <span class="min-w-0 flex-1">
                        <span class="block truncate font-semibold text-white">${escHtml(r.title)}</span>
                        ${r.sub ? `<span class="block truncate text-[0.8125rem] text-slate-400">${escHtml(r.sub)}</span>` : ''}
                    </span>
                </button>
                ${r.links.length && n < 3 ? `<div class="flex flex-wrap gap-1.5 pb-2 pl-12">${r.links.map((l, j) => `<button type="button" onclick="pickSearch(${n}, ${j})" class="rounded-full border border-line bg-well px-3 py-1.5 text-[0.8125rem] font-medium text-slate-200 hover:border-slate-500">${l.label}</button>`).join('')}</div>` : ''}
            </div>`;
    };
    const chip = r => {
        const n = i++;
        return `<button type="button" role="option" id="search-option-${n}" onclick="pickSearch(${n})" class="rounded-full border border-line bg-well px-3 py-1.5 text-[0.8125rem] font-medium text-slate-200 hover:border-slate-500">${escHtml(r.title)}</button>`;
    };
    document.getElementById('search-results').innerHTML = groups.map(g => `
        <div role="group" aria-label="${escHtml(g.name)}" class="space-y-1">
            <p class="eyebrow px-2 pb-1 pt-2">${escHtml(g.name)}</p>
            ${!typed ? `<div class="flex flex-wrap gap-1.5 px-2 pb-1">${g.items.map(chip).join('')}</div>` : g.items.map(row).join('')}
        </div>`).join('') || `<p class="px-2 py-6 text-center text-sm text-slate-400">Nothing matches "${escHtml(text.trim())}". Try a manager, a player, a league or a page name.</p>`;
    markSearchActive(typed);
}

// Highlights the option the Enter key would open (only once something is typed or the arrow keys are used)
function markSearchActive(on = true) {
    const input = document.getElementById('search-input');
    document.querySelectorAll('#search-results [role="option"]').forEach((el, n) => {
        const me = on && n === searchActive;
        el.setAttribute('aria-selected', String(me));
        el.classList.toggle(el.classList.contains('rounded-full') ? 'border-accent' : 'bg-raised', me);
        if (me) { input.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); }
    });
    if (!on) input.removeAttribute('aria-activedescendant');
}

function openSearch() {
    if (!Object.keys(globalMasterData).length) return; // still loading
    const modal = document.getElementById('search-modal'), input = document.getElementById('search-input');
    if (!modal.classList.contains('hidden')) return;
    closePanel();
    closeShowNotes();
    toggleNavMenu(false);
    searchOpener = document.activeElement;
    input.value = '';
    modal.classList.remove('hidden');
    searchBack = closeOnBack(closeSearch);
    fitSearchPanel();
    renderSearch();
    document.getElementById('search-results').scrollTop = 0;
    input.focus();
    searchHistoryNames(() => { if (searchKey(input.value) && !modal.classList.contains('hidden')) renderSearch(); });
}

function closeSearch() {
    const modal = document.getElementById('search-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    searchBack();
    if (searchOpener && searchOpener.focus) searchOpener.focus({ preventScroll: true });
    searchOpener = null;
}

// Opens result n (or one of its shortcut links) and remembers it for next time
function pickSearch(n, link = -1) {
    const r = searchResults[n];
    if (!r) return;
    let refs = [];
    try { refs = JSON.parse(chatStore('recentSearches') || '[]'); } catch (e) { /* start over */ }
    chatStore('recentSearches', JSON.stringify([r.ref, ...(Array.isArray(refs) ? refs : []).filter(x => x !== r.ref)].slice(0, 6)));
    searchOpener = null; // the page moves, so focus shouldn't jump back to the header
    document.getElementById('search-input').blur();
    closeSearch();
    (link >= 0 && r.links[link] ? r.links[link].go : r.go)();
}

function onSearchKey(e) {
    const last = searchResults.length - 1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const marked = !!document.getElementById('search-input').getAttribute('aria-activedescendant');
        searchActive = !marked ? 0 : e.key === 'ArrowDown' ? Math.min(last, searchActive + 1) : Math.max(0, searchActive - 1);
        markSearchActive();
    } else if (e.key === 'Enter') {
        e.preventDefault();
        if (searchKey(e.target.value) || e.target.getAttribute('aria-activedescendant')) pickSearch(searchActive);
    }
}

// Phones: keep the whole panel above the on-screen keyboard
function fitSearchPanel() {
    const panel = document.getElementById('search-panel'), room = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    panel.parentElement.style.paddingTop = room < 500 ? '0.75rem' : ''; // a phone held sideways
    panel.style.maxHeight = `${Math.max(160, Math.min(room - panel.offsetTop - 12, 640))}px`;
}

// "/" or Ctrl+K opens the box from anywhere that isn't already a text field
function onSearchShortcut(e) {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || '') || e.target.isContentEditable;
    const combo = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
    if (!combo && (e.key !== '/' || typing || e.ctrlKey || e.metaKey || e.altKey)) return;
    e.preventDefault();
    openSearch();
}
