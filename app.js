// app.js: loads the data, starts the site and moves between its pages: the menu, openPage, addresses that name what a page
// shows, Broadcast Mode, and which page renders when (TAB_RENDERERS). The pages themselves are in tabs/ and matchups.js.
// Classic script, loaded last (see index.html), so everything the other scripts declare is there.

let globalMasterData = {};
        // Leagues without a sync (rso_history.json, from scripts/build_rso.py): league name -> rows, added by initApp
        let historyOnlyLeagues = {};
        let currentActiveTab = 'home';
        let lineageOnlyMode = false;

        // Filled from player_meta.json by the loader below; read by hub-data.js and several tabs
        let playerMeta = {}; // player name -> [age, pos, team, years_exp], from player_meta.json
        let playerMetaIds = {}; // Sleeper id -> "Name (POS)", from player_meta.json
        let playerMetaInjuries = null; // Sleeper id -> injury tag (Q, D, O, IR), from player_meta.json
        // Filled from trade_values.json by the loader; read by the trade grades in tabs/trades.js.
        // Dynasty values frozen on each trade's date and grading date (scripts/sync_trade_values.py, from DynastyProcess):
        // { "league||season||date||breakdown": { trade_day: { as_of, values }, grade: { mark, as_of, values } } },
        // values = { item label: value }
        let tradeValuesAtGrade = {};

        let managerMeta = {
            "Smokers Haven": { tagline: "The 2027 1st-Round Draft Capital Kingpin", color: "#3b82f6" },
            "Kronik": { tagline: "Multi-League Perennial Title Contender", color: "#10b981" },
            "DerrickFish": { tagline: "The Fish's League Commissioner", color: "#f59e0b" },
            "Dontiddy": { tagline: "High-Volume Blockbuster Deal Maker", color: "#8b5cf6" },
            "lilfishy": { tagline: "Multi-League Dynasty Veteran", color: "#ec4899" }
        };

        // --- Loading ---
window.addEventListener('DOMContentLoaded', async () => {
            showDisplay();
            window.addEventListener('storage', followDisplay);
            try {
                const [masterRes, ktcRes, mgrRes, metaRes, leaguesRes, tradeValuesRes, historyRes] = await Promise.allSettled([
                    fetch('sleeper_leagues_master.json'),
                    fetch('ktc_values.json'),
                    fetch('managers_config.json'),
                    fetch('player_meta.json'),
                    fetch('leagues.json'),
                    fetch('trade_values.json'),
                    fetch('rso_history.json')
                ]);

                if (historyRes.status === 'fulfilled' && historyRes.value.ok) {
                    try { historyOnlyLeagues = await historyRes.value.json(); } catch (e) { /* the synced leagues still load */ }
                }

                if (tradeValuesRes.status === 'fulfilled' && tradeValuesRes.value.ok) {
                    try { tradeValuesAtGrade = (await tradeValuesRes.value.json()).trades || {}; } catch (e) { /* grades fall back to today's values */ }
                }

                if (leaguesRes.status === 'fulfilled' && leaguesRes.value.ok) {
                    try { loadLeagueConfig(await leaguesRes.value.json()); } catch (e) { /* defaults apply */ }
                }

                if (metaRes.status === 'fulfilled' && metaRes.value.ok) {
                    try {
                        const meta = await metaRes.value.json();
                        playerMeta = meta.players || {};
                        playerMetaIds = meta.ids || {};
                        playerMetaInjuries = meta.injuries || null;
                    } catch (e) { /* ages are optional */ }
                }

                if (ktcRes.status === 'fulfilled' && ktcRes.value.ok) {
                    const ktcData = await ktcRes.value.json();
                    if (ktcData.players || ktcData.formats) loadValueData(ktcData);
                }

                if (mgrRes.status === 'fulfilled' && mgrRes.value.ok) {
                    const mgrData = await mgrRes.value.json();
                    if (mgrData.aliasOverrides) Object.assign(aliasOverrides, mgrData.aliasOverrides);
                    if (mgrData.exactAliases) Object.assign(exactAliases, mgrData.exactAliases);
                    if (mgrData.managers) Object.assign(managerMeta, mgrData.managers);
                }

                if (masterRes.status === 'fulfilled' && masterRes.value.ok) {
                    globalMasterData = await masterRes.value.json();
                    initApp();
                    onDataLoaded(masterRes.value);
                } else {
                    throw new Error('Could not fetch sleeper_leagues_master.json');
                }
            } catch (err) {
                console.warn('The league data did not load:', err);
                document.getElementById('loading-title').textContent = "The league data didn't load";
                document.getElementById('loading-desc').textContent = 'Check your connection and try again.';
                document.getElementById('loading-mark').classList.remove('animate-pulse');
                document.getElementById('loading-failed').hidden = false;
            }
        });

        document.getElementById('json-file-input').addEventListener('change', function(event) {
            const file = event.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = function(e) {
                try {
                    globalMasterData = JSON.parse(e.target.result);
                    initApp();
                } catch (err) {
                    document.getElementById('loading-desc').textContent = "That file isn't a copy of the league data. Try another one.";
                }
            };
            reader.readAsText(file);
        });

        // The menu on tablets (a drawer) and phones (a sheet). On a wide screen it's always there
        let releaseMenuBack = null, navOpener = null;
        function toggleNavMenu(force) {
            const nav = document.getElementById('main-nav'), was = nav.classList.contains('open');
            const open = nav.classList.toggle('open', force);
            if (open === was) return;
            document.getElementById('nav-backdrop').hidden = !open;
            if (open) navOpener = document.activeElement; // gets the focus back
            document.getElementById('page').inert = open; // the page behind it can't be reached
            const toggles = ['nav-toggle', 'nav-toggle-phone'].map(id => document.getElementById(id));
            toggles.forEach(btn => btn.setAttribute('aria-expanded', String(open)));
            if (open) {
                releaseMenuBack = closeOnBack(() => toggleNavMenu(false));
                (nav.querySelector('.nav-item[aria-current]') || nav.querySelector('.nav-item')).focus();
            } else {
                releaseMenuBack();
                if (nav.contains(document.activeElement)) (navOpener.matches('button') && navOpener.checkVisibility() ? navOpener : toggles.find(btn => btn.offsetParent) || document.body).focus({ preventScroll: true });
            }
        }

        // --- Moving between pages ---

        // Every page: the elements in index.html whose id starts with "tab-"
        const PAGES = [...document.querySelectorAll('[id^="tab-"]')].map(el => el.id.slice(4));
        // Pages that belong together share an entry of the menu, which opens the first of them, and have a tab for each on top
        const PAGE_GROUPS = [['weeklyawards', 'awardcenter', 'awards'], ['analytics', 'luck'], ['journey', 'exposure'], ['trades', 'synergy'], ['picks', 'drafts']];
        const pageGroup = tabId => PAGE_GROUPS.find(pages => pages.includes(tabId)) || [tabId];
        // The link in the menu that stands for a page. Raw Data Sheets has none
        const menuEntry = tabId => document.getElementById(`nav-${pageGroup(tabId)[0]}`);
        // A page's name is its heading. The one on Home changes with the season
        const pageName = tabId => tabId === 'home' ? 'Home' : document.querySelector(`#tab-${tabId} h1`).textContent.trim();

        PAGE_GROUPS.forEach(pages => pages.forEach(open => document.getElementById(`tab-${open}`).insertAdjacentHTML('afterbegin', `
            <nav aria-label="${menuEntry(open).textContent.trim()}" class="page-tabs hide-on-broadcast">${pages.map(tab => `
                <a href="?tab=${tab}" data-go="${tab}"${tab === open ? ' aria-current="page"' : ''}>${escHtml(pageName(tab))}</a>`).join('')}
            </nav>`)));

        // What the buttons for a page's sections say and where they lead, in the order of the page: [id, label]. A page has them
        // if it has an empty <nav class="section-bar"> in index.html. One that isn't on the page right now gets no button
        const PAGE_SECTIONS = {
            home: [['offseason-champions', 'Champions'], ['offseason-countdown', 'Rookie drafts'], ['offseason-movers', 'Risers and fallers'], ['offseason-trades', 'Trades'], ['offseason-coaches', 'Best coaches'],
                ['home-you', 'Your teams'], ['home-standings', 'Leagues'], ['home-awards', 'Awards'], ['home-latest', 'Trades'], ['home-coach', 'Best coach'], ['home-more', 'More']],
            analytics: [['elo-chart', 'Elo ratings'], ['schedule-swap', 'Schedule swap'], ['consistency-chart', 'Consistency'], ['contender-chart', 'Contender or rebuilder'], ['lineup-iq', 'Lineup IQ'], ['best-ball', 'Best ball'], ['pickup-report', 'Waiver wire']],
            h2h: [['rivalry-games', 'Game by game'], ['rivalry-meetings', 'Playoffs'], ['rivalry-places', 'Leagues'], ['rivalry-trades', 'Trades'], ['rivalry-all', 'Every game'], ['h2h-career-card', 'Careers']],
            drafts: [['drafts-boards', 'Drafts'], ['drafts-skill', 'Best drafters'], ['drafts-steals', 'Steals and busts'], ['drafts-hit-rates', 'Rookie hit rates']],
            dashboard: [['most-titles', 'Most titles'], ['league-champions', 'Champions by league'], ['title-belt-grid', 'Title Belts'], ['sacko-wall', 'The Sacko']],
            awardcenter: [['season-awards', 'Season'], ['overall-coach', 'Best coach'], ['award-history', 'Past winners'], ['career-awards', 'Career']],
            records: [['records-watch', 'Record watch'], ['records-games', 'Single games'], ['records-seasons', 'Seasons'], ['records-streaks', 'Streaks'], ['records-titles', 'Titles'], ['records-rivalries', 'Rivalries'], ['bench-regret', 'Bench regrets']],
            review: [['review-playoffs', 'Playoffs'], ['review-standings', 'Standings'], ['review-awards', 'Awards'], ['review-weeks', 'Weeks'], ['review-trades', 'Trades'], ['review-gazette', 'Gazette']]
        };
        Object.entries(PAGE_SECTIONS).forEach(([tab, sections]) => { document.querySelector(`#tab-${tab} > .section-bar`).innerHTML = sectionBarHtml(sections); });

        // Opens a page that someone picked. Drawing it can take a slow phone a moment, so the menu, its title and a loading
        // line answer first, and it's drawn once they are on the screen. A page that was drawn before is there right away.
        // then: what to do when it's all there, like going to one of its sections
        function openPage(tabId, then, skipUrlUpdate = false) {
            const opening = showPage(tabId, skipUrlUpdate), there = renderedTabs.has(currentActiveTab);
            const finish = () => {
                if (opening !== pageOpenings) return; // someone has gone on to another page
                drawPage();
                focusPageTitle();
                then();
            };
            if (there && !DRAWN_EACH_TIME.includes(currentActiveTab)) return finish();
            if (!there) addLoadingLine();
            window.scrollTo(0, 0);
            requestAnimationFrame(() => setTimeout(finish)); // after the next paint
        }

        // The same in one go
        function switchTab(tabId, skipUrlUpdate = false) {
            showPage(tabId, skipUrlUpdate);
            drawPage();
            if (!skipUrlUpdate) focusPageTitle();
        }

        let pageOpenings = 0;
        function showPage(tabId, skipUrlUpdate) {
            if (!PAGES.includes(tabId)) tabId = 'home'; // an old or mistyped link
            closePanel();
            toggleNavMenu(false);
            currentActiveTab = tabId;
            // Before rendering: some tabs update the URL while they render, which must not replace this entry
            if (!skipUrlUpdate) updateUrlParams(true);
            PAGES.forEach(t => document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== tabId));
            document.querySelectorAll('.page-loading').forEach(line => line.remove()); // of a page that was left too soon
            markMenu(tabId);
            if (tabId !== 'matchups') stopMatchupRefresh();
            if (tabId !== 'playoffs') stopRace();
            return ++pageOpenings;
        }

        function drawPage() {
            const tabId = currentActiveTab, line = document.querySelector(`#tab-${tabId} > .page-loading`);
            if (line) line.remove(); // before anything is drawn: a chart needs to know how wide it is
            if (SEASON_PAGES.includes(tabId)) ensureAnalyticsTab();
            if (!renderedTabs.has(tabId) || DRAWN_EACH_TIME.includes(tabId)) {
                renderedTabs.add(tabId);
                TAB_RENDERERS[tabId]();
            }
            redrawStaleCharts();
            updateUrlParams(); // with what the page only knows now
        }

        // Right below the title of the open page. What comes after it stays hidden as long as it's there (tailwind.css)
        function addLoadingLine() {
            const page = document.getElementById(`tab-${currentActiveTab}`), line = '<p class="page-loading">Loading the page.</p>';
            let head = page.querySelector('h1');
            while (head && head.parentElement !== page) head = head.parentElement;
            if (head) head.insertAdjacentHTML('afterend', line);
            else page.insertAdjacentHTML('afterbegin', line); // Home writes its title itself
        }

        // Keyboards and screen readers carry on from the top of the page that was just opened
        function focusPageTitle() {
            const title = document.querySelector(`#tab-${currentActiveTab} h1`);
            title.tabIndex = -1;
            title.focus({ preventScroll: true });
        }

        // The open page in the menu, the bar on a phone and the browser tab
        function markMenu(tabId) {
            const entry = menuEntry(tabId);
            document.querySelectorAll('.nav-item, .bar-item[data-go]').forEach(a => {
                if (a.dataset.go === tabId) a.setAttribute('aria-current', 'page');
                else if (a === entry) a.setAttribute('aria-current', 'true'); // it leads to another page of the same group
                else a.removeAttribute('aria-current');
            });
            if (entry) entry.scrollIntoView({ block: 'nearest' }); // the menu can be taller than the screen
            document.title = tabId === 'home' ? 'Dynasty Hub' : `${pageName(tabId)} · Dynasty Hub`;
        }

        // Back / forward buttons move between tabs (each tab switch adds a history entry)
        window.addEventListener('popstate', () => {
            if (!Object.keys(globalMasterData).length) return;
            const params = new URLSearchParams(window.location.search), tab = params.get('tab') || 'home';
            closeSearch();
            closeShowNotes();
            pickFromLink(tab, params);
            switchTab(tab, true); // in one go: right after this the browser scrolls to where someone was
            focusPageTitle();
        });

        // A link inside the site that names what the page shows, with the names of LINK_FIELDS: openLink('review', { league, season })
        function openLink(tab, named) {
            const { href } = addressOf(tab, named);
            if (href !== window.location.href) window.history.pushState({}, '', href);
            pickFromLink(tab, new URLSearchParams(window.location.search));
            openPage(tab, () => window.scrollTo(0, 0), true);
        }

        // Escape closes what is on top, and only that. (A <dialog> closes by itself.)
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
            const shown = id => !document.getElementById(id).classList.contains('hidden');
            const close = shown('search-modal') ? closeSearch
                : document.getElementById('main-nav').classList.contains('open') ? () => toggleNavMenu(false)
                    : shown('chat-panel') ? toggleChat
                        : document.body.classList.contains('broadcast-mode') ? toggleBroadcastMode : null;
            if (!close) return;
            e.preventDefault(); // or the browser would close the next thing too (closeOnBack in ui.js)
            close();
        });
        document.addEventListener('keydown', onSearchShortcut);

        // The installed app (pwa.js)
        window.addEventListener('beforeinstallprompt', e => {
            e.preventDefault(); // offered in the page's own words instead (offerInstall)
            pwa.installEvent = e;
            setTimeout(offerInstall, INSTALL_OFFER_AFTER);
        });
        window.addEventListener('appinstalled', () => document.getElementById('install-link').classList.add('hidden'));
        document.addEventListener('visibilitychange', checkForUpdate);
        window.addEventListener('online', checkForUpdate);

        // Charts are drawn at the page's real width, so they are drawn again when it changes (a phone turned sideways):
        // the open page's right away, the others' when they open
        let chartWidth = window.innerWidth;
        const staleCharts = new Set(); // pages
        function pageWidthChanged() {
            Object.keys(widthRedraws).forEach(tab => staleCharts.add(tab)); // redrawOnResize in ui.js
            redrawStaleCharts();
        }
        function redrawStaleCharts() {
            if (staleCharts.delete(currentActiveTab)) widthRedraws[currentActiveTab].forEach(draw => draw());
        }
        window.addEventListener('resize', () => {
            if (window.innerWidth === chartWidth) return; // phones also fire this when the address bar hides
            chartWidth = window.innerWidth;
            if (chartWidth >= 1280) toggleNavMenu(false); // the menu is a column from here
            pageWidthChanged();
        });
        if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { fitSearchPanel(); fitChatPanel(); });

        // The buttons for the page's sections (ui.js) follow the scrolling, and a page that gets longer or shorter: another
        // page, a new filter, something that arrived late
        window.addEventListener('scroll', queueSectionBar, { passive: true });
        new ResizeObserver(queueSectionBar).observe(document.getElementById('app-container'));

        function toggleBroadcastMode() {
            const on = document.body.classList.toggle('broadcast-mode'), exit = document.getElementById('exit-broadcast-btn');
            exit.classList.toggle('hidden', !on);
            (on ? exit : document.getElementById('broadcast-btn')).focus({ preventScroll: true });
            pageWidthChanged(); // the menu's column goes away
        }

        // What a page's address names, so that a copied link and the back button show the same thing again:
        // name in the address -> id of its list or text field. A second League list on a page has a name of its own (futures,
        // hits), which is only there when it shows something else than the first one
        const LINK_FIELDS = {
            h2h: { m1: 'h2h-mgr-1', m2: 'h2h-mgr-2' },
            journey: { player: 'journey-search' },
            matchups: { owner: 'matchups-owner', league: 'matchups-league' },
            power: { league: 'power-league-selector' },
            playoffs: { league: 'playoffs-league', season: 'race-season' },
            weeklyawards: { league: 'weeklyawards-league', season: 'weeklyawards-season', week: 'weeklyawards-week' },
            awards: { league: 'awards-league-filter' },
            luck: { league: 'luck-league-filter', season: 'luck-season-filter' },
            analytics: { league: 'analytics-league', season: 'analytics-season' },
            wrapped: { owner: 'wrapped-manager', season: 'wrapped-season' },
            exposure: { owner: 'exposure-mgr-filter' },
            trades: { league: 'trades-league' },
            picks: { league: 'draft-order-league', futures: 'picks-league' },
            drafts: { league: 'drafts-league', owner: 'drafts-owner', season: 'drafts-season', hits: 'drafts-hit-league' },
            awardcenter: { league: 'awardcenter-league', season: 'awardcenter-season' },
            records: { league: 'records-league-filter' },
            review: { league: 'review-league', season: 'review-season' },
            leagues: { league: 'league-selector' }
        };
        // A list that isn't on screen in this view of the page
        const isSetAside = el => !!el.closest('.field[hidden], .field.hidden');
        document.querySelector('main').addEventListener('change', e => {
            if (e.target.name === 'league') pickSiteLeague(e.target);
            updateUrlParams();
        });

        // named: what the page shows, with the names of LINK_FIELDS. Anything else in the address stays
        function addressOf(tab, named) {
            const url = new URL(window.location);
            new Set(['tab', ...Object.values(LINK_FIELDS).flatMap(Object.keys)]).forEach(name => url.searchParams.delete(name));
            Object.entries({ tab: tab === 'home' ? '' : tab, ...named }).forEach(([name, value]) => { if (value) url.searchParams.set(name, value); });
            return url;
        }

        // newEntry adds a browser history entry (a tab switch) instead of replacing the current one
        function updateUrlParams(newEntry = false) {
            const named = {};
            Object.entries(LINK_FIELDS[currentActiveTab] || {}).forEach(([name, id]) => {
                const field = document.getElementById(id);
                if (field.name === 'league' && name !== 'league' && [undefined, field.value].includes(named.league)) return;
                if (!isSetAside(field) || id === 'matchups-owner') named[name] = field.value.trim(); // that one also stands for Nail-Biters
            });
            if (currentActiveTab === 'playoffs' && document.getElementById('race-season').selectedIndex < 1) named.season = ''; // the newest one goes without saying
            const { href } = addressOf(currentActiveTab, named);
            if (newEntry && href !== window.location.href) window.history.pushState({}, '', href);
            else window.history.replaceState({}, '', href);
        }

        // Sets a page's lists to what an address names. If that changes something, the page is drawn again when it opens
        function pickFromLink(tab, params) {
            const { league, ...fields } = LINK_FIELDS[tab] || {}, shown = () => [draftMode, ...Object.values(fields).map(id => document.getElementById(id).value)].join('|'), before = shown();
            if (params.get('league')) setPageLeague(tab, params.get('league'), params);
            else followLeague(tab);
            if (tab === 'playoffs') race.want = params.get('season') || matchupCurrentSeason();
            else if (tab === 'matchups') pickMatchupOwner(params.get('owner'));
            else if (tab === 'journey') document.getElementById('journey-search').value = params.get('player') || '';
            else if (tab === 'drafts') pickDraftsFromLink(params);
            else if (SEASON_PAGES.includes(tab)) {
                if (analyticsReady) pickSeasonFromLink(params, tab); // otherwise initAnalyticsTab does it
            } else Object.entries(fields).forEach(([name, id]) => pickOption(id, params.get(name)));
            if (shown() !== before) renderedTabs.delete(tab);
        }

        // The league that an address names for a League list of its page
        function leagueInAddress(params, id) {
            const [name] = Object.entries(LINK_FIELDS[params.get('tab')] || {}).find(([, field]) => field === id) || [];
            return name && (params.get(name) || params.get('league'));
        }

        // Shows a league in the League lists of a page, or what an address names for each of them. If that changes one, the page
        // is drawn again when it opens
        function setPageLeague(tab, league, params = new URLSearchParams()) {
            const lists = [...document.querySelectorAll(`#tab-${CSS.escape(tab)} select[name="league"]`)], shown = () => lists.map(sel => sel.value).join('|'), before = shown();
            lists.forEach(sel => showLeague(sel.id, leagueInAddress(params, sel.id) || league));
            if (shown() === before) return;
            if (SEASON_PAGES.includes(tab)) fillSeasons(tab);
            renderedTabs.delete(tab);
        }

        // A page that is opened without naming a league shows the one picked for the whole site (ui.js), or all of them
        function followLeague(tab) {
            setPageLeague(tab, siteLeague() || 'ALL');
        }

        // Someone picked a league in this list. A second list on the page follows right away, while the first one stays where
        // it is on the screen. The other pages follow when they open
        function pickSiteLeague(sel) {
            const league = sel.value, first = !siteLeague(), top = sel.getBoundingClientRect().top;
            setSiteLeague(league);
            document.querySelectorAll(`#tab-${currentActiveTab} select[name="league"]`).forEach(other => {
                const was = other.value;
                [league, 'ALL'].some(l => pickOption(other.id, l));
                if (other.value !== was && !isSetAside(other)) other.onchange();
            });
            window.scrollBy(0, sel.getBoundingClientRect().top - top);
            if (first && league !== 'ALL' && !document.getElementById('app-note')) appNote(`The other pages show <strong>${escHtml(league)}</strong> too now, until you pick another league or all of them.`);
        }

        function copyDeepLink() {
            updateUrlParams();
            copyText(document.getElementById('copy-link-btn'), window.location.href, 'Link copied');
        }

        function shareDeepLink() {
            updateUrlParams();
            shareText(window.location.href);
        }
        // The Share buttons in index.html, where there is a share menu to open
        if (navigator.share) document.querySelectorAll('.share').forEach(btn => { btn.hidden = false; });

        function initApp() {
            globalMasterData = { ...globalMasterData, ...historyOnlyLeagues };
            applyScoreCorrections();
            dropUncountedPlaces();
            hubCache = null;
            allGamesCache = null;
            hitRateCache = null;
            draftGradeCache = null;
            searchIndexCache = null;
            [marketTopCache, leagueProfileCache, undraftedPickYearsCache, seasonPointsCache, tradeStartsCache, tradeRosterCache, tradePickCache]
                .forEach(cache => Object.keys(cache).forEach(k => delete cache[k]));
            document.getElementById('upload-screen').classList.add('hidden');
            document.getElementById('app-container').classList.remove('hidden');

            const leagueNames = Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k]));
            allSeasonsCache = null;
            openWeekCache = null;
            playerMetaNorm = null;
            journeyIndex = null;
            recordsSnapshot = [];
            analyticsReady = false;
            const past = leagueNames.filter(isHistoryOnly).length;
            document.getElementById('sync-banner').textContent = `${plural(leagueNames.length - past, 'active league')}${past ? `, and the history of ${past} RSO leagues` : ''}`;

            // Season labels and the Luck tab's season list come from the data, not a hardcoded year
            const hubSeason = latestSeason();
            document.querySelectorAll('.season-label').forEach(el => { if (hubSeason) el.textContent = hubSeason; });
            const luckSeason = document.getElementById('luck-season-filter');
            allSeasons().forEach((yr, i) => {
                const opt = new Option(yr, yr);
                if (i === 0) luckSeason.insertBefore(opt, luckSeason.firstChild); else luckSeason.appendChild(opt);
            });
            luckSeason.value = allSeasons()[0] || 'ALL';

            // The League lists of the pages that don't fill their own
            const live = leagueNames.filter(lg => !isHistoryOnly(lg)); // with rosters and lineups
            fillLeagueList('league-selector', leagueNames, { all: false });
            fillLeagueList('power-league-selector', live);
            fillLeagueList('awards-league-filter', live);
            fillLeagueList('luck-league-filter', leagueNames);
            fillLeagueList('records-league-filter', leagueNames.filter(lg => !isAwardExcluded(lg)));

            const params = new URLSearchParams(window.location.search);
            // Shared state other tabs rely on; each tab's own content renders the first time it is
            // opened (see TAB_RENDERERS)
            initExposureFilter();
            initH2HDropdowns();
            initMatchupsTab(params.get('tab') === 'matchups' && params.get('owner'));
            initPlayoffsTab();
            renderedTabs.clear();

            // Check deep link params on initial load
            let tabParam = params.get('tab');
            // Links from before the award tabs split (pasted Sleeper posts) point a week at the old Awards Center
            if (tabParam === 'awardcenter' && params.get('week')) tabParam = 'weeklyawards';
            pickFromLink(tabParam, params);
            switchTab(tabParam || currentActiveTab, true);
            if (params.get('notes')) openShowNotes();
            prepareTables();
        }

        // Every lineup since 2015 goes into the tables that the heavy pages use, which takes a slow phone a second or two. So
        // once the first page is up they're built a league at a time, whenever the browser has nothing else to do. A page that
        // someone opens before that builds what it's missing
        function prepareTables() {
            const data = globalMasterData, leagues = Object.keys(data).filter(k => Array.isArray(data[k]));
            const steps = [buildHubData, ...leagues.map(league => () => tradeStartsIndex(league)), ...leagues.map(league => () => leaguePlayerSeasonPoints(league)),
                buildDraftGrades, rookieHitPicks, ...leagues.map(() => addToJourneys)];
            const whenIdle = window.requestIdleCallback || (run => setTimeout(run, 100)); // Safari has no such thing
            const next = () => {
                if (!steps.length || data !== globalMasterData) return;
                steps.shift()();
                whenIdle(next);
            };
            whenIdle(next);
        }

        // The Analytics, Weekly Awards, Annual Awards and Season Review dropdowns need the shared stats layer
        // (every lineup and waiver move), so it is built the first time one of those tabs opens.
        let analyticsReady = false;
        function ensureAnalyticsTab() {
            if (analyticsReady) return;
            analyticsReady = true;
            initAnalyticsTab();
        }

        // Pages are built the first time they open instead of all at once. Their filters render them again, so once per data
        // load is enough
        const TAB_RENDERERS = {
            home: () => { renderOffseasonHome(); renderHome(); },
            matchups: () => renderMatchups(),
            playoffs: () => renderPlayoffOdds(),
            weeklyawards: () => renderWeeklyAwardsTab(),
            awardcenter: () => renderAwardsCenter(),
            analytics: () => renderAnalytics(),
            h2h: () => calculateH2H(),
            review: () => renderSeasonReview(),
            dashboard: () => {
                renderTrophyRoom();
                renderSackoWall();
                renderTitleBelt();
            },
            power: () => renderPowerRankings(),
            owners: () => { renderOwners(); renderBadgeLegend(); },
            exposure: () => renderPlayerExposure(),
            journey: () => renderPlayerJourney(),
            wrapped: () => initWrapped(),
            awards: () => renderWeeklyAwards(),
            records: () => renderRecords(),
            luck: () => renderLuckIndex(),
            picks: () => { initDraftOrderSection(); renderDraftPicksMatrix(); },
            drafts: () => initDraftHistoryTab(),
            trades: () => renderTrades(),
            synergy: () => renderTradeSynergy(),
            leagues: () => renderSelectedLeague()
        };
        const renderedTabs = new Set();
        const DRAWN_EACH_TIME = ['matchups', 'playoffs', 'weeklyawards', 'review']; // the scores, the odds or the Gazette may be newer
