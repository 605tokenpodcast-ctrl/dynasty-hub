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
        let currentLeagueFilter = 'all';
        let currentActiveTab = 'dashboard';
        let lineageOnlyMode = false;

        // Manager aliases come from managers_config.json (aliasOverrides, exactAliases), shared with the syncs
        let aliasOverrides = {};
        // Same person, different username on Fleaflicker vs Sleeper (matched on the exact username, case-insensitive)
        const exactAliases = {};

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

        let ktcPickValues = {
            1: 6500,
            2: 3200,
            3: 1500,
            4: 750,
            5: 400,
            6: 250
        };

        // Values per FantasyCalc format: { formatKey: { players: {name: value}, norm: {normalizedName: value} } }
        let valueFormats = {};
        let defaultValueFormat = 'default';
        let leagueValueFormats = {}; // lowercased league name -> format key

        // --- 2. VALUE & PLAYER HELPERS ---
// normalizePlayerName moved to utils.js

        // PICK_KEY_RE: moved to config.js

        function buildValueFormat(players) {
            const norm = {};
            const picks = {}; // round -> year -> { Early, Mid, Late, base }
            Object.keys(players || {}).forEach(k => {
                const pm = k.match(PICK_KEY_RE);
                if (pm) {
                    const byYear = picks[pm[2]] = picks[pm[2]] || {};
                    const slot = byYear[pm[1]] = byYear[pm[1]] || {};
                    slot[pm[3] || 'base'] = players[k];
                    return;
                }
                norm[normalizePlayerName(k)] = players[k];
            });
            return { players: players || {}, norm, picks };
        }

        function loadValueData(data) {
            valueFormats = {};
            leagueValueFormats = {};
            defaultValueFormat = data.default_format || 'default';
            Object.entries(data.formats || {}).forEach(([key, fmt]) => {
                valueFormats[key] = buildValueFormat(fmt.players);
            });
            if (!valueFormats[defaultValueFormat]) valueFormats[defaultValueFormat] = buildValueFormat(data.players);
            Object.entries(data.league_formats || {}).forEach(([league, key]) => {
                leagueValueFormats[String(league).trim().toLowerCase()] = key;
            });
            if (data.picks) Object.assign(ktcPickValues, data.picks);
        }
        loadValueData({ players: FALLBACK_PLAYER_VALUES });

        function getValueFormat(leagueName) {
            const key = leagueValueFormats[String(leagueName || '').trim().toLowerCase()];
            return valueFormats[key] || valueFormats[defaultValueFormat];
        }

        function getMasterOwner(teamString) {
            const trimmed = String(teamString || '').trim();
            if (!trimmed) return '';
            const lowerTrimmed = trimmed.toLowerCase();
            
            for (let key in aliasOverrides) {
                if (lowerTrimmed.includes(key)) {
                    return aliasOverrides[key];
                }
            }

            const match = trimmed.match(/\(([^)]+)\)\s*$/);
            const username = (match && match[1]) ? match[1].trim() : trimmed;
            const lowerUser = username.toLowerCase();
            if (aliasOverrides[lowerUser]) return aliasOverrides[lowerUser];
            // Exact (case-insensitive) username matches, e.g. Fleaflicker -> Sleeper identities
            if (exactAliases[lowerUser]) return exactAliases[lowerUser];
            return username;
        }

        // getSectionType moved to utils.js

        // isColumnHeaderRow moved to utils.js

        function scoreDraftPickKTC(pickStr, leagueName) {
            // Formats: "2027 Mid Round 1" (rosters) and "2027 Round 1st Pick (originally from ...)" (trades)
            const s = String(pickStr || '');
            const rdMatch = s.match(/Round\s+(\d+)/i);
            if (!rdMatch) return 0;
            const rd = rdMatch[1];
            const yrMatch = s.match(/\b(20\d\d)\b/);
            const tierMatch = s.match(/\b(Early|Mid|Late)\s+Round/i);
            const tier = tierMatch ? tierMatch[1][0].toUpperCase() + tierMatch[1].slice(1).toLowerCase() : 'Mid';
            // Redraft formats carry no picks, so they borrow the default format's pick table
            const byYear = getValueFormat(leagueName).picks[rd] || (valueFormats[defaultValueFormat].picks || {})[rd];
            if (byYear) {
                const years = Object.keys(byYear).map(Number);
                // Exact year if FantasyCalc lists it, otherwise the closest listed year (e.g. 2030 picks use 2029)
                const yr = yrMatch ? Number(yrMatch[1]) : Math.min(...years);
                const best = years.reduce((a, b) => Math.abs(b - yr) < Math.abs(a - yr) ? b : a);
                const slot = byYear[best];
                const v = slot[tier] || slot.Mid || slot.base;
                if (v) return v;
            }
            return ktcPickValues[rd] || 250;
        }

        function scorePlayerKTC(playerEntry, leagueName) {
            // Format: "Kenneth Walker III (RB - KC)"
            const match = String(playerEntry).match(/^(.+?)\s*\(([A-Z]+)\s*-\s*([A-Z]+)\)$/);
            const cleanName = match ? match[1].trim() : String(playerEntry).trim();
            const values = getValueFormat(leagueName);
            if (values.players[cleanName]) return values.players[cleanName];
            const norm = normalizePlayerName(cleanName);
            if (values.norm[norm]) return values.norm[norm];
            // Not in FantasyCalc's market (deep bench, K, DEF, IDP): no trade value. A flat default here
            // used to hand every unknown player 800, more than most players FantasyCalc does rank.
            return 0;
        }

        // --- 3. DATA LOADING & PARSING ---
window.addEventListener('DOMContentLoaded', async () => {
            try {
                const [masterRes, ktcRes, mgrRes, metaRes, leaguesRes, tradeValuesRes] = await Promise.allSettled([
                    fetch('sleeper_leagues_master.json'),
                    fetch('ktc_values.json'),
                    fetch('managers_config.json'),
                    fetch('player_meta.json'),
                    fetch('leagues.json'),
                    fetch('trade_values.json')
                ]);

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
                } else {
                    throw new Error('Could not fetch sleeper_leagues_master.json');
                }
            } catch (err) {
                console.warn('Auto-load fallback triggered:', err);
                document.getElementById('loading-title').innerText = "Manual Upload Required";
                document.getElementById('loading-desc').innerText = "Couldn't auto-fetch JSON from server. Please select your file below:";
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
                    alert('Invalid JSON file format.');
                }
            };
            reader.readAsText(file);
        });

        function toggleNavMenu(force) {
            const nav = document.getElementById('main-nav');
            const btn = document.getElementById('nav-toggle');
            if (!nav || !btn) return;
            const open = nav.classList.toggle('open', force);
            btn.setAttribute('aria-expanded', String(open));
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

        function switchTab(tabId, skipUrlUpdate = false) {
            currentActiveTab = tabId;
            // Before rendering: some tabs update the URL while they render, which must not replace this entry
            if (!skipUrlUpdate) updateUrlParams(true);
            ['dashboard', 'power', 'owners', 'exposure', 'journey', 'wrapped', 'awards', 'awardcenter', 'analytics', 'review', 'records', 'luck', 'picks', 'drafts', 'trades', 'h2h', 'matchups', 'playoffs', 'synergy', 'leagues'].forEach(t => {
                const el = document.getElementById(`tab-${t}`);
                const nav = document.getElementById(`nav-${t}`);
                if (el) el.classList.add('hidden');
                if (nav) {
                    nav.classList.remove('bg-accent', 'text-white');
                    nav.classList.add('hover:bg-slate-800');
                }
            });
            const targetEl = document.getElementById(`tab-${tabId}`);
            if (targetEl) targetEl.classList.remove('hidden');
            ensureTabRendered(tabId);
            const activeNav = document.getElementById(`nav-${tabId}`);
            if (activeNav) {
                activeNav.classList.add('bg-accent', 'text-white');
                activeNav.classList.remove('hover:bg-slate-800');
                const current = document.getElementById('nav-current');
                if (current) current.textContent = activeNav.textContent.trim();
            }
            toggleNavMenu(false);
            requestAnimationFrame(labelPhoneTables);
            if (tabId === 'matchups') renderMatchups();
            else stopMatchupRefresh();
            if (tabId === 'playoffs') renderPlayoffOdds();
            if (['analytics', 'awardcenter', 'review'].includes(tabId)) ensureAnalyticsTab();
            if (tabId === 'analytics') renderAnalytics();
            if (tabId === 'awardcenter') renderAwardsCenter();
            if (tabId === 'review') renderSeasonReview();
        }

        // Back / forward buttons move between tabs (each tab switch adds a history entry)
        window.addEventListener('popstate', () => {
            if (!Object.keys(globalMasterData).length) return;
            const params = new URLSearchParams(window.location.search);
            const tab = params.get('tab') || 'dashboard';
            if (tab === 'h2h') {
                // Bring back the two managers the link was for
                const sel1 = document.getElementById('h2h-mgr-1'), sel2 = document.getElementById('h2h-mgr-2');
                const has = (sel, v) => v && [...sel.options].some(o => o.value === v);
                if (has(sel1, params.get('m1'))) sel1.value = params.get('m1');
                if (has(sel2, params.get('m2'))) sel2.value = params.get('m2');
                calculateH2H();
            }
            switchTab(tab, true);
        });

        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            closeRecordModal();
            closeTradeModal();
        });

        function toggleBroadcastMode() {
            document.body.classList.toggle('broadcast-mode');
            const exitBtn = document.getElementById('exit-broadcast-btn');
            exitBtn.classList.toggle('hidden');
        }

        // newEntry adds a browser history entry (a tab switch) instead of replacing the current one
        function updateUrlParams(newEntry = false) {
            const url = new URL(window.location);
            url.searchParams.set('tab', currentActiveTab);
            if (currentActiveTab === 'h2h') {
                const m1 = document.getElementById('h2h-mgr-1')?.value;
                const m2 = document.getElementById('h2h-mgr-2')?.value;
                if (m1) url.searchParams.set('m1', m1);
                if (m2) url.searchParams.set('m2', m2);
            } else {
                url.searchParams.delete('m1');
                url.searchParams.delete('m2');
            }
            const mOwner = document.getElementById('matchups-owner')?.value;
            if (currentActiveTab === 'matchups' && mOwner) url.searchParams.set('owner', mOwner);
            else url.searchParams.delete('owner');
            ['league', 'season', 'week'].forEach(k => url.searchParams.delete(k));
            if (newEntry && url.href !== window.location.href) window.history.pushState({}, '', url);
            else window.history.replaceState({}, '', url);
        }

        function copyDeepLink() {
            updateUrlParams();
            navigator.clipboard.writeText(window.location.href).then(() => {
                const btn = document.getElementById('copy-link-btn');
                const orig = btn.innerText;
                btn.innerText = '✅ Link Copied!';
                setTimeout(() => btn.innerText = orig, 2000);
            });
        }

        function setLeagueViewFilter(filter) {
            currentLeagueFilter = filter;
            ['all', 'standings', 'rosters', 'trades'].forEach(f => {
                const btn = document.getElementById(`lfilter-${f}`);
                if (!btn) return;
                btn.className = (f === filter)
                    ? "px-3 py-1.5 rounded bg-accent text-white font-medium transition"
                    : "px-3 py-1.5 rounded hover:bg-slate-800 text-slate-300 font-medium transition";
            });
            renderSelectedLeague();
        }

        function initApp() {
            applyScoreCorrections();
            hubCache = null;
            hitRateCache = null;
            draftGradeCache = null;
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
            document.getElementById('sync-banner').innerText = `Synced with Sleeper Master JSON • ${leagueNames.length} Active Leagues`;

            // Season labels and the Luck tab's season list come from the data, not a hardcoded year
            const hubSeason = latestSeason();
            document.querySelectorAll('.season-label').forEach(el => { if (hubSeason) el.textContent = hubSeason; });
            const luckSeason = document.getElementById('luck-season-filter');
            allSeasons().forEach((yr, i) => {
                const opt = new Option(`${yr} Season`, yr);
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
            const tabParam = params.get('tab');
            const m1Param = params.get('m1');
            const m2Param = params.get('m2');
            if (m1Param && document.getElementById('h2h-mgr-1')) {
                document.getElementById('h2h-mgr-1').value = m1Param;
            }
            if (m2Param && document.getElementById('h2h-mgr-2')) {
                document.getElementById('h2h-mgr-2').value = m2Param;
            }
            if (m1Param || m2Param) calculateH2H();
            switchTab(tabParam || currentActiveTab, true);
            if (params.get('notes')) openShowNotes();
        }

        // The Analytics, Awards Center and Season Review dropdowns need the shared stats layer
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
        // dashboard -> renderTrophyRoom / renderDashboardLeagues / renderSackoWall / renderTitleBelt
        // power -> renderPowerRankings (value rankings, weekly power, value trend)   owners -> renderOwners
        // exposure -> renderPlayerExposure   awards -> renderWeeklyAwards   luck -> renderLuckIndex
        // records -> renderRecords   picks -> renderDraftPicksMatrix + renderDraftOrder   drafts -> renderDraftHistory
        // trades -> renderTrades   synergy -> renderTradeSynergy   leagues -> renderSelectedLeague
        // journey / wrapped / matchups / playoffs / analytics / awardcenter / review: see their TAB sections below
        const TAB_RENDERERS = {
            dashboard: () => {
                const names = Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k]));
                renderTrophyRoom(names);
                renderDashboardLeagues(names);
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
        function renderDashboardLeagues(leagueNames) {
            const leaguesGrid = document.getElementById('dashboard-leagues-grid');
            leaguesGrid.innerHTML = '';
            leagueNames.forEach(name => {
                const card = document.createElement('div');
                card.className = "bg-cardbg border border-slate-700 rounded-xl p-4 shadow-sm hover:border-accent transition cursor-pointer flex flex-col justify-between";
                card.onclick = () => {
                    document.getElementById('power-league-selector').value = name;
                    switchTab('power');
                    renderPowerRankings();
                };
                card.innerHTML = `
                    <div>
                        <span class="text-xs text-accent font-bold uppercase tracking-wider">${leagueRules(name).type === 'redraft' ? 'Redraft' : 'Dynasty'} League</span>
                        <h4 class="font-bold text-white mt-1">${escHtml(name)}</h4>
                    </div>
                    <div class="mt-4 flex items-center justify-between text-xs text-slate-400">
                        <span>View Power Rankings &rarr;</span>
                    </div>
                `;
                leaguesGrid.appendChild(card);
            });
        }

        // --- TAB 2: POWER RANKINGS ---
        // moved to tabs/power-rankings.js (loaded before app.js; see index.html)

        // --- PODCAST SHOW NOTES ---
        // moved to tabs/show-notes.js (loaded before app.js; see index.html)

        // --- TAB 3: UNIFIED MANAGERS ---
        function renderOwners() {
            const grid = document.getElementById('owners-grid');
            grid.innerHTML = '';
            const unifiedOwners = {};

            Object.keys(globalMasterData).forEach(leagueName => {
                const rows = globalMasterData[leagueName] || [];
                let section = '';

                rows.forEach(r => {
                    const col0 = String(r[0] || '').trim();
                    const newSec = getSectionType(col0);
                    if (newSec) { section = newSec; return; }
                    if (isColumnHeaderRow(col0)) return;

                    if (section === 'standings' && r[1]) {
                        const rawTeamName = String(r[1]).trim();
                        const masterOwner = getMasterOwner(rawTeamName);

                        if (!unifiedOwners[masterOwner]) {
                            unifiedOwners[masterOwner] = { 
                                leagues: new Set(), champs: 0, runnerUps: 0, thirdPlaces: 0,
                                totalWins: 0, totalLosses: 0, totalTies: 0,
                                firstRoundPicks: 0, totalFuturePicks: 0, ktcPickCapital: 0, ktcRosterCapital: 0
                            };
                        }

                        unifiedOwners[masterOwner].leagues.add(leagueName);

                        const placement = String(r[4] || '');
                        if (placement.includes('League Champion')) unifiedOwners[masterOwner].champs++;
                        else if (placement.includes('Runner-Up')) unifiedOwners[masterOwner].runnerUps++;
                        else if (placement.includes('3rd Place')) unifiedOwners[masterOwner].thirdPlaces++;

                        // "W-L" or "W-L-T"
                        const rec = String(r[2] || '').split('-');
                        if (rec.length === 2 || rec.length === 3) {
                            unifiedOwners[masterOwner].totalWins += parseInt(rec[0], 10) || 0;
                            unifiedOwners[masterOwner].totalLosses += parseInt(rec[1], 10) || 0;
                            unifiedOwners[masterOwner].totalTies += parseInt(rec[2], 10) || 0;
                        }
                    }

                    if (section === 'rosters' && r[0]) {
                        const masterOwner = getMasterOwner(String(r[0]).trim());
                        if (unifiedOwners[masterOwner]) {
                            const players = String(r[3] || '').split(',').map(s => s.trim()).filter(Boolean);
                            players.forEach(p => {
                                unifiedOwners[masterOwner].ktcRosterCapital += scorePlayerKTC(p, leagueName);
                            });

                            const picksRaw = String(r[4] || '').split(',').map(s => s.trim()).filter(Boolean);
                            picksRaw.forEach(p => {
                                if (p.toLowerCase() !== 'none') {
                                    unifiedOwners[masterOwner].totalFuturePicks++;
                                    unifiedOwners[masterOwner].ktcPickCapital += scoreDraftPickKTC(p, leagueName);
                                    if (/Round\s+1\b/i.test(p)) unifiedOwners[masterOwner].firstRoundPicks++;
                                }
                            });
                        }
                    }
                });
            });

            const sortedOwners = Object.keys(unifiedOwners).sort((a, b) => {
                if (unifiedOwners[b].champs !== unifiedOwners[a].champs) return unifiedOwners[b].champs - unifiedOwners[a].champs;
                return (unifiedOwners[b].ktcRosterCapital + unifiedOwners[b].ktcPickCapital) - (unifiedOwners[a].ktcRosterCapital + unifiedOwners[a].ktcPickCapital);
            });

            sortedOwners.forEach(masterName => {
                const data = unifiedOwners[masterName];
                const totalGames = data.totalWins + data.totalLosses + data.totalTies;
                const winPct = totalGames > 0 ? (((data.totalWins + data.totalTies / 2) / totalGames) * 100).toFixed(1) : "0.0";
                const totalKtcEmpire = data.ktcRosterCapital + data.ktcPickCapital;

                const card = document.createElement('div');
                card.className = "bg-cardbg border border-slate-700 rounded-xl p-6 shadow-sm flex flex-col justify-between space-y-4";
                card.innerHTML = `
                    <div class="space-y-3">
                        <div class="flex justify-between items-start gap-2">
                            <div>
                                <h3 class="text-xl font-bold text-accent">${escHtml(masterName)}</h3>
                            </div>
                            <span class="bg-amber-500/10 text-amber-400 border border-amber-500/20 px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap">🏆 ${data.champs} Titles</span>
                        </div>
                        <div class="text-xs text-slate-400">
                            Leagues (${data.leagues.size}): <span class="text-slate-200 font-semibold">${escHtml(Array.from(data.leagues).join(', '))}</span>
                        </div>
                        ${managerBadgesHtml(masterName)}
                    </div>
                    <div class="grid grid-cols-2 gap-3 pt-3 border-t border-slate-800 text-sm">
                        <div>
                            <p class="text-slate-400 text-xs">All-Time Record</p>
                            <p class="font-bold mt-0.5">${fmtRecord({ w: data.totalWins, l: data.totalLosses, t: data.totalTies })} (${winPct}%)</p>
                        </div>
                        <div>
                            <p class="text-slate-400 text-xs">Future Draft Capital</p>
                            <p class="font-bold mt-0.5 text-amber-400">${data.firstRoundPicks}x 1sts <span class="text-slate-400 font-normal text-xs">(${data.totalFuturePicks} picks)</span></p>
                        </div>
                        <div>
                            <p class="text-slate-400 text-xs">Podium Finishes</p>
                            <p class="font-bold mt-0.5 text-slate-200">🏆${data.champs} &bull; 🥈${data.runnerUps} &bull; 🥉${data.thirdPlaces}</p>
                        </div>
                        <div>
                            <p class="text-slate-400 text-xs">Total KTC Empire Value</p>
                            <p class="font-bold mt-0.5 text-emerald-400">${totalKtcEmpire.toLocaleString()} KTC</p>
                        </div>
                    </div>
                    ${managerTimelineHtml(masterName)}
                `;
                grid.appendChild(card);
            });
        }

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
