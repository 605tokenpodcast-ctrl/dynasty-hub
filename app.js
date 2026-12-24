// =============================================================================
// Multi-League Dynasty Hub — app.js
// =============================================================================
// Structure (search for the section headers below):
//   1. GLOBAL STATE & CONFIG
//   2. VALUE & PLAYER HELPERS
//   3. DATA LOADING & PARSING
//   4. TAB RENDERERS
//   5. UI HELPERS (nav, broadcast, deep links)
//
// Pure utilities can later move to utils.js. For now everything stays here
// so the site remains stable.
// =============================================================================

// --- 1. GLOBAL STATE & CONFIG ---
let globalMasterData = {};
        // Leagues without a sync (rso_history.json, from scripts/build_rso.py): league name -> rows, added by initApp
        let historyOnlyLeagues = {};
        let currentLeagueFilter = 'all';
        let currentActiveTab = 'home';
        let lineageOnlyMode = false;

        // Manager aliases (aliasOverrides, exactAliases): moved to values.js; the loader below fills them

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

        // FALLBACK_PLAYER_VALUES: moved to config.js
        // ktcPickValues, value formats and the value/owner helpers (loadValueData, getValueFormat, getMasterOwner,
        // scoreDraftPickKTC, scorePlayerKTC): moved to values.js (loaded right after utils.js; see index.html)


        // --- 3. DATA LOADING & PARSING ---
window.addEventListener('DOMContentLoaded', async () => {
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
        let releaseMenuBack = null;
        function toggleNavMenu(force) {
            const nav = document.getElementById('main-nav'), was = nav.classList.contains('open');
            const open = nav.classList.toggle('open', force);
            if (open === was) return;
            document.getElementById('nav-backdrop').hidden = !open;
            document.documentElement.classList.toggle('overflow-hidden', open); // the page behind it stays put
            const toggles = ['nav-toggle', 'nav-toggle-phone'].map(id => document.getElementById(id));
            toggles.forEach(btn => btn.setAttribute('aria-expanded', String(open)));
            if (open) {
                releaseMenuBack = closeOnBack(() => toggleNavMenu(false));
                (nav.querySelector('.nav-item[aria-current]') || nav.querySelector('.nav-item')).focus({ preventScroll: true });
            } else {
                releaseMenuBack();
                if (nav.contains(document.activeElement)) (toggles.find(btn => btn.offsetParent) || document.body).focus({ preventScroll: true });
            }
        }

        // Phones show wide tables as one card per row: each cell gets its column name as a label.
        // Runs after any render (see the observer below), skipping rows it has already labeled.
        function labelPhoneTables() {
            document.querySelectorAll('main table:not(.keep-table)').forEach(table => {
                if (!table.classList.contains('phone-cards')) {
                    // Only tables much wider than the phone; a slightly wide one just scrolls a little.
                    // Hidden tables are measured when their tab opens (switchTab calls this again).
                    if (window.innerWidth >= 640 || table.offsetParent === null) return;
                    if (table.scrollWidth < window.innerWidth * 1.15) return;
                    table.classList.add('phone-cards');
                }
                let heads = table.tHead && table.tHead.rows.length
                    ? [...table.tHead.rows[table.tHead.rows.length - 1].cells].map(c => c.textContent.trim()) : [];
                [...table.tBodies].forEach(tb => [...tb.rows].forEach(row => {
                    const cells = [...row.cells];
                    // Column-name rows inside the body (League Browser) set the labels for the rows below them
                    if (row.dataset.pcHead || (cells.length > 1 && cells.every(c => c.tagName === 'TH'))) {
                        heads = cells.map(c => c.textContent.trim());
                        row.classList.add('pc-head');
                        return;
                    }
                    if (row.dataset.pc) return;
                    row.dataset.pc = '1';
                    if (row.classList.contains('pc-kv')) return;
                    let col = 0;
                    cells.forEach(c => {
                        c.setAttribute('data-label', c.colSpan > 1 ? '' : (heads[col] || ''));
                        col += c.colSpan;
                        if (c.querySelector('div, ul, p, br, table')) c.classList.add('pc-block');
                    });
                }));
            });
        }
        let phoneTablesQueued = false;
        new MutationObserver(() => {
            if (phoneTablesQueued) return;
            phoneTablesQueued = true;
            requestAnimationFrame(() => { phoneTablesQueued = false; labelPhoneTables(); });
        }).observe(document.querySelector('main'), { childList: true, subtree: true });

        // =============================================================================
        // --- 5. UI HELPERS: tab switching, deep links, broadcast mode, nav ---
        // switchTab() shows a tab and renders it lazily via TAB_RENDERERS (see "4. TAB RENDERERS").
        // =============================================================================

        // Every page: the elements in index.html whose id starts with "tab-"
        const PAGES = [...document.querySelectorAll('[id^="tab-"]')].map(el => el.id.slice(4));

        function switchTab(tabId, skipUrlUpdate = false) {
            if (!PAGES.includes(tabId)) tabId = 'home'; // an old or mistyped link
            closePanel();
            toggleNavMenu(false);
            currentActiveTab = tabId;
            // Before rendering: some tabs update the URL while they render, which must not replace this entry
            if (!skipUrlUpdate) updateUrlParams(true);
            PAGES.forEach(t => document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== tabId));
            markMenu(tabId);
            ensureTabRendered(tabId);
            requestAnimationFrame(labelPhoneTables);
            if (tabId === 'matchups') renderMatchups();
            else stopMatchupRefresh();
            if (tabId === 'h2h') calculateH2H();
            if (tabId === 'playoffs') renderPlayoffOdds();
            else stopRace();
            if (['analytics', 'weeklyawards', 'awardcenter', 'review'].includes(tabId)) ensureAnalyticsTab();
            if (tabId === 'analytics') renderAnalytics();
            if (tabId === 'weeklyawards') renderWeeklyAwardsTab();
            if (tabId === 'awardcenter') renderAwardsCenter();
            if (tabId === 'review') renderSeasonReview();
        }

        // The open page's name in the menu, the bar on a phone and the browser tab
        function markMenu(tabId) {
            document.querySelectorAll('.nav-item, .bar-item[data-go]').forEach(a => {
                if (a.dataset.go === tabId) a.setAttribute('aria-current', 'page');
                else a.removeAttribute('aria-current');
            });
            document.title = tabId === 'home' ? 'Dynasty Hub' : `${document.getElementById(`nav-${tabId}`).textContent.trim()} · Dynasty Hub`;
        }

        // Back / forward buttons move between tabs (each tab switch adds a history entry)
        window.addEventListener('popstate', () => {
            if (!Object.keys(globalMasterData).length) return;
            const params = new URLSearchParams(window.location.search);
            const tab = params.get('tab') || 'home';
            if (tab === 'h2h') { // the two managers the link was for
                pickOption('h2h-mgr-1', params.get('m1'));
                pickOption('h2h-mgr-2', params.get('m2'));
            }
            if (tab === 'journey') {
                document.getElementById('journey-search').value = params.get('player') || '';
                if (renderedTabs.has('journey')) renderPlayerJourney();
            }
            if (tab === 'playoffs') pickTitleRace(params);
            closeSearch();
            switchTab(tab, true);
        });

        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            closeSearch();
            toggleNavMenu(false);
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

        // Charts drawn at the screen's real width are drawn again when it changes (a phone turned sideways)
        let chartWidth = window.innerWidth;
        window.addEventListener('resize', () => {
            if (window.innerWidth === chartWidth) return; // phones also fire this when the address bar hides
            chartWidth = window.innerWidth;
            if (chartWidth >= 1280) toggleNavMenu(false); // the menu is a column from here
            (widthRedraws[currentActiveTab] || []).forEach(draw => draw()); // redrawOnResize in ui.js
        });
        if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { fitSearchPanel(); fitChatPanel(); });

        function toggleBroadcastMode() {
            document.body.classList.toggle('broadcast-mode');
            const exitBtn = document.getElementById('exit-broadcast-btn');
            exitBtn.classList.toggle('hidden');
        }

        // newEntry adds a browser history entry (a tab switch) instead of replacing the current one
        function updateUrlParams(newEntry = false) {
            const url = new URL(window.location);
            if (currentActiveTab === 'home') url.searchParams.delete('tab');
            else url.searchParams.set('tab', currentActiveTab);
            if (currentActiveTab === 'h2h') {
                const m1 = document.getElementById('h2h-mgr-1')?.value;
                const m2 = document.getElementById('h2h-mgr-2')?.value;
                if (m1) url.searchParams.set('m1', m1);
                if (m2) url.searchParams.set('m2', m2);
            } else {
                url.searchParams.delete('m1');
                url.searchParams.delete('m2');
            }
            const player = document.getElementById('journey-search').value.trim();
            if (currentActiveTab === 'journey' && player) url.searchParams.set('player', player);
            else url.searchParams.delete('player');
            const mOwner = document.getElementById('matchups-owner')?.value;
            if (currentActiveTab === 'matchups' && mOwner) url.searchParams.set('owner', mOwner);
            else url.searchParams.delete('owner');
            ['league', 'season', 'week'].forEach(k => url.searchParams.delete(k));
            if (currentActiveTab === 'playoffs') {
                url.searchParams.set('league', document.getElementById('playoffs-league').value);
                const season = document.getElementById('race-season');
                if (season && season.selectedIndex > 0) url.searchParams.set('season', season.value); // the newest one goes without saying
            }
            if (newEntry && url.href !== window.location.href) window.history.pushState({}, '', url);
            else window.history.replaceState({}, '', url);
        }

        function copyDeepLink() {
            updateUrlParams();
            copyText(document.getElementById('copy-link-btn'), window.location.href, 'Link copied');
        }

        function setLeagueViewFilter(filter) {
            currentLeagueFilter = filter;
            ['all', 'standings', 'rosters', 'trades'].forEach(f => document.getElementById(`lfilter-${f}`).setAttribute('aria-pressed', String(f === filter)));
            renderSelectedLeague();
        }

        function initApp() {
            globalMasterData = { ...globalMasterData, ...historyOnlyLeagues };
            applyScoreCorrections();
            hubCache = null;
            allGamesCache = null;
            hitRateCache = null;
            draftGradeCache = null;
            searchIndexCache = null;
            Object.keys(marketTopCache).forEach(k => delete marketTopCache[k]);
            document.getElementById('upload-screen').classList.add('hidden');
            document.getElementById('app-container').classList.remove('hidden');

            const leagueNames = Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k]));
            Object.keys(leagueProfileCache).forEach(k => delete leagueProfileCache[k]);
            allSeasonsCache = null;
            openWeekCache = null;
            Object.keys(undraftedPickYearsCache).forEach(k => delete undraftedPickYearsCache[k]);
            playerMetaNorm = null;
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

            // Populate all league dropdowns
            ['league-selector', 'power-league-selector', 'awards-league-filter', 'luck-league-filter', 'records-league-filter'].forEach(id => {
                const sel = document.getElementById(id);
                if (!sel) return;
                const keepFirst = id !== 'league-selector';
                const firstOpt = keepFirst ? sel.options[0] : null;
                sel.innerHTML = '';
                if (firstOpt) sel.appendChild(firstOpt);
                leagueNames.forEach(name => {
                    if (id === 'records-league-filter' && isAwardExcluded(name)) return;
                    if (['power-league-selector', 'awards-league-filter'].includes(id) && isHistoryOnly(name)) return; // rosters and lineups only
                    sel.appendChild(new Option(name, name));
                });
            });

            const params = new URLSearchParams(window.location.search);
            // Shared state other tabs rely on; each tab's own content renders the first time it is
            // opened (see TAB_RENDERERS)
            initExposureFilter();
            initH2HDropdowns();
            initMatchupsTab(params.get('owner'));
            initPlayoffsTab();
            renderedTabs.clear();

            // Check deep link params on initial load
            let tabParam = params.get('tab');
            // Links from before the award tabs split (pasted Sleeper posts) point a week at the old Awards Center
            if (tabParam === 'awardcenter' && params.get('week')) tabParam = 'weeklyawards';
            pickOption('h2h-mgr-1', params.get('m1'));
            pickOption('h2h-mgr-2', params.get('m2'));
            document.getElementById('journey-search').value = params.get('player') || '';
            if (tabParam === 'playoffs') pickTitleRace(params);
            switchTab(tabParam || currentActiveTab, true);
            if (params.get('notes')) openShowNotes();
        }

        // The Analytics, Weekly Awards, Annual Awards and Season Review dropdowns need the shared stats layer
        // (every lineup and waiver move), so it is built the first time one of those tabs opens.
        let analyticsReady = false;
        function ensureAnalyticsTab() {
            if (analyticsReady) return;
            analyticsReady = true;
            initAnalyticsTab();
        }

        // Tabs whose content is built the first time they are opened instead of all at page load.
        // A tab's dropdowns re-render it directly, so each one only needs building once per data load.
        // --- TAB REGISTRY: tab id -> renderer (lazy, rendered once on first visit) ---
        // home -> renderOffseasonHome (offseason only) + renderHome   dashboard -> renderTrophyRoom / renderTitleBelt / renderSackoWall
        // power -> renderPowerRankings (value rankings, weekly power, value trend)   owners -> renderOwners
        // exposure -> renderPlayerExposure   awards -> renderWeeklyAwards   luck -> renderLuckIndex
        // records -> renderRecords   picks -> renderDraftPicksMatrix + renderDraftOrder   drafts -> renderDraftHistory
        // trades -> renderTrades   synergy -> renderTradeSynergy   leagues -> renderSelectedLeague
        // journey / wrapped / matchups / playoffs / analytics / weeklyawards / awardcenter / review: see their TAB sections below
        const TAB_RENDERERS = {
            home: () => { renderOffseasonHome(); renderHome(); },
            dashboard: () => {
                renderTrophyRoom(Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k])));
                renderSackoWall();
                renderTitleBelt();
            },
            power: () => renderPowerRankings(),
            owners: () => { renderOwners(); renderBadgeLegend(); },
            exposure: () => renderPlayerExposure(),
            journey: () => initPlayerJourney(),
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

        function ensureTabRendered(tabId) {
            if (renderedTabs.has(tabId) || !TAB_RENDERERS[tabId]) return;
            renderedTabs.add(tabId);
            TAB_RENDERERS[tabId]();
        }

        // =============================================================================
        // --- 4. TAB RENDERERS (one section per tab, in roughly nav order) ---
        // =============================================================================

        // --- TAB 1: TROPHY ROOM ---
        // moved to tabs/trophy-room.js (loaded before app.js; see index.html)

        // --- TAB 1 (cont.): DASHBOARD LEAGUE CARDS ---
        // moved to tabs/dashboard.js (loaded before app.js; see index.html)

        // --- TAB 2: POWER RANKINGS ---
        // moved to tabs/power-rankings.js (loaded before app.js; see index.html)

        // --- PODCAST SHOW NOTES ---
        // moved to tabs/show-notes.js (loaded before app.js; see index.html)

        // --- TAB 3: UNIFIED MANAGERS ---
        // moved to tabs/managers.js (loaded before app.js; see index.html)

        // --- TAB 4: MULTI-LEAGUE PLAYER EXPOSURE MATRIX ---
        // moved to tabs/player-exposure.js (loaded before app.js; see index.html)

        // --- TAB 5: THIS SEASON'S BENCH BLUNDERS & WEEKLY AWARDS ---
        // moved to tabs/weekly-awards.js (loaded before app.js; see index.html)

        // --- TAB 6: TRUE ALL-PLAY & SCHEDULE LUCK INDEX ---
        // moved to tabs/luck-index.js (loaded before app.js; see index.html)

        // --- LEAGUE RULES (leagues.json) ---
        // moved to league-rules.js (loaded before hub-data.js; see index.html)

        // --- TAB: HALL OF RECORDS ---
        // isAwardExcluded, playoffStartWeek, playoffTeamCount: moved to league-rules.js

        // madePlayoffs: moved to utils.js

        // Hall of Records tab (collectRecordsData ... renderRecords, recordsDetailStore):
        // moved to tabs/records.js (loaded before app.js; see index.html)

        // --- SHARED STATS LAYER: lineups, waiver moves, season tables, Elo, hindsight trade values ---
        // moved to hub-data.js (loaded before app.js; see index.html)

        // Shared detail modal (same look as the Hall of Records top-10 modal)
        // moved to awards.js (loaded before tabs/ and app.js; see index.html)

        // pct1, seasonSort: moved to utils.js

        // --- TAB: ANALYTICS ---
        // moved to tabs/analytics.js (loaded before app.js; see index.html)

        // --- TAB: AWARDS CENTER (weekly, annual, career) ---
        // moved to tabs/awards-center.js (loaded before app.js; see index.html)

        // --- POST TO SLEEPER ---
        // moved to awards.js (loaded before tabs/ and app.js; see index.html)

        // --- TAB: SEASON IN REVIEW ---
        // moved to tabs/season-review.js (loaded before app.js; see index.html)

        // --- TROPHY ROOM: SACKO HALL OF SHAME ---
        // renderSackoWall: moved to tabs/sacko-wall.js (loaded before app.js; see index.html)


        // --- TROPHY ROOM: THE TITLE BELT (one lineal belt per league) ---
        // moved to tabs/title-belt.js (loaded before app.js; see index.html)

        // --- MANAGERS TAB: ACHIEVEMENT BADGES ---
        // moved to tabs/manager-badges.js (loaded before app.js; see index.html)

        // --- LEAGUE CHATBOT ---
        // moved to chat.js (loaded before app.js; see index.html)

        // --- TAB 7: DRAFT PICKS MATRIX ---
        // moved to tabs/draft-picks-matrix.js (loaded before app.js; see index.html)

        // --- PROJECTED ROOKIE DRAFT ORDER & TANK WATCH (Draft Picks tab) ---
        // moved to tabs/draft-order.js (loaded before app.js; see index.html)

        // --- TAB 8: STRICT TRADE LOG & DRAFT PICK LINEAGE ---
        // moved to tabs/trades.js (loaded before app.js; see index.html)

        // --- DRAFT HISTORY & GRADES ---
        // moved to tabs/draft-history.js (loaded before app.js; see index.html)

        // --- H2H TAB: CAREER COMPARISON ---
        // moved to tabs/h2h.js (loaded before app.js; see index.html)

        // --- TAB: WEEKLY MATCHUP CENTER ---
        // moved to matchups.js (with live scores, Nail-Biters and the playoff simulation; loaded before tabs/ and app.js)

        // rookieDraftOrder: moved to utils.js

        // pct: moved to utils.js

        // Playoff Odds tab UI (initPlayoffsTab, renderPlayoffOdds):
        // moved to tabs/playoff-odds.js (loaded before app.js; see index.html)

        // --- TAB: PLAYER JOURNEY ---
        // moved to tabs/player-journey.js (loaded before app.js; see index.html)

        // --- TAB: SEASON WRAPPED ---
        // moved to tabs/season-wrapped.js (loaded before app.js; see index.html)

        // ordinalSuffix: moved to utils.js

        // --- TAB 10: TRADE PARTNER SYNERGY MATRIX ---
        // moved to tabs/trade-synergy.js (loaded before app.js; see index.html)

        // --- TAB 11: RAW LEAGUE SHEETS ---
        // moved to tabs/league-sheets.js (loaded before app.js; see index.html)
