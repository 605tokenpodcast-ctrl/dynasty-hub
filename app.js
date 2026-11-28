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
        // CHAT_ENDPOINT: moved to config.js

        let chatHistory = [];
        let chatBusy = false;
        let chatOpenedOnce = false;
        let chatContextCache = { ts: 0, text: '' };
        let recordsSnapshot = [];

        // All-league Hall of Records for the chat bot, built the first time the bot needs it
        function ensureRecordsSnapshot() {
            if (recordsSnapshot.length) return;
            const filter = document.getElementById('records-league-filter');
            const prev = filter.value;
            filter.value = 'ALL';
            renderRecords();
            recordsSnapshot = recordsDetailStore.slice();
            if (prev === 'ALL') renderedTabs.add('records');
            else {
                filter.value = prev;
                if (renderedTabs.has('records')) renderRecords();
            }
        }

        function chatStore(key, val) {
            try {
                if (val === undefined) return localStorage.getItem(key);
                localStorage.setItem(key, val);
            } catch (e) {}
            return null;
        }

        // chatEscape: moved to utils.js

        // Bot replies can echo team names and trade text from the leagues, so markdown output is sanitized
        function chatFormat(s) {
            if (typeof marked !== 'undefined' && marked.parse && typeof DOMPurify !== 'undefined') {
                return DOMPurify.sanitize(marked.parse(String(s || '')));
            }
            return chatEscape(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
        }

        function addChatBubble(role, text) {
            const box = document.getElementById('chat-messages');
            const el = document.createElement('div');
            el.className = role === 'user'
                ? 'ml-8 bg-accent/20 border border-accent/30 text-slate-100 rounded-lg px-3 py-2'
                : 'mr-8 bg-slate-900 border border-slate-800 text-slate-200 rounded-lg px-3 py-2';
            el.innerHTML = role === 'user' ? chatEscape(text).replace(/\n/g, '<br>') : chatFormat(text);
            box.appendChild(el);
            box.scrollTop = box.scrollHeight;
            return el;
        }

        function toggleChat() {
            const panel = document.getElementById('chat-panel');
            const opening = panel.classList.contains('hidden');
            panel.classList.toggle('hidden', !opening);
            panel.classList.toggle('flex', opening);
            document.getElementById('chat-fab').classList.toggle('hidden', opening);
            if (opening && !chatOpenedOnce) { chatOpenedOnce = true; initChatUi(); }
            if (opening) document.getElementById('chat-input').focus();
        }

        function initChatUi() {
            const sel = document.getElementById('chat-who');
            const src = document.getElementById('h2h-mgr-1');
            sel.innerHTML = '<option value="">Who are you? (so I can roast the right person)</option>';
            if (src) Array.from(src.options).forEach(o => sel.appendChild(new Option(o.value, o.value)));
            sel.value = chatStore('chatWho') || '';
            sel.onchange = () => chatStore('chatWho', sel.value);

            const moodSel = document.getElementById('chat-mood');
            if (moodSel) {
                moodSel.value = chatStore('chatMood') || 'default';
                moodSel.onchange = () => chatStore('chatMood', moodSel.value);
            }

            addChatBubble('bot', "I know every league's history plus this week's live matchups and injuries. Ask me anything, or ask who's about to get embarrassed.");
            const chips = [
                'Who is most likely to win in my closest matchup this week?',
                'Which starters are hurt this week?',
                'Roast the unluckiest manager',
                'Who has the best trophy case?'
            ];
            document.getElementById('chat-chips').innerHTML = chips.map(c =>
                `<button type="button" onclick="sendChat(this.innerText)" class="text-[11px] bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 px-2 py-1 rounded-full transition">${c}</button>`
            ).join('');
        }

        async function chatFetchJson(url) {
            const r = await fetch(url);
            if (!r.ok) throw new Error(`${r.status} from ${url.split('?')[0]}`);
            return r.json();
        }

        function chatLeagueProfiles() {
            const out = [];
            Object.keys(globalMasterData).forEach(name => {
                const rows = globalMasterData[name];
                if (!Array.isArray(rows) || isAwardExcluded(name)) return;
                let id = '';
                rows.forEach(r => { if (String(r[0] || '').trim() === 'League ID') id = String(r[1] || '').trim(); });
                out.push({ name, id });
            });
            return out;
        }

        // Static facts from the master JSON: current records, recent trades, all-time owner stats, Hall of Records.
        function buildStaticSummary() {
            const lines = [];
            const owners = {};

            chatLeagueProfiles().forEach(p => {
                let section = '';
                const current = [];
                const trades = [];
                globalMasterData[p.name].forEach(r => {
                    const col0 = String(r[0] || '').trim();
                    const sec = getSectionType(col0);
                    if (sec) { section = sec; return; }
                    if (isColumnHeaderRow(col0) || !col0) return;

                    if (section === 'standings' && r[1]) {
                        const o = getMasterOwner(String(r[1]));
                        const d = owners[o] = owners[o] || { t: 0, ru: 0, w: 0, l: 0, ties: 0, lg: new Set() };
                        d.lg.add(p.name);
                        const pl = String(r[4] || '');
                        if (pl.includes('League Champion')) d.t++;
                        else if (pl.includes('Runner-Up')) d.ru++;
                        const rec = String(r[2] || '').split('-');
                        d.w += parseInt(rec[0], 10) || 0;
                        d.l += parseInt(rec[1], 10) || 0;
                        d.ties += parseInt(rec[2], 10) || 0;
                    }
                    if (section === 'rosters') current.push(`${getMasterOwner(col0)} ${r[1] || ''} (${r[2] || '0'} PF)`);
                    if (section === 'trades' && r[3] && r[4]) trades.push(r);
                });
                lines.push(`## ${p.name}`);
                if (current.length) lines.push('Current records: ' + current.join('; '));
                // The JSON is not in date order, so sort before picking the newest
                const recent = trades.sort((a, b) => tradeTimestamp(b) - tradeTimestamp(a)).slice(0, 8)
                    .map(r => `${r[1]}: ${chatTradeText(r[4], p.name)}`);
                if (recent.length) lines.push('Recent trades (newest first; each item shows its FantasyCalc value today, drafted picks count as the player taken):\n' + recent.join('\n'));
            });

            lines.push(...chatPickValueLines());

            lines.push('## All-time manager stats (titles, runner-ups, record)');
            Object.keys(owners).forEach(o => {
                const d = owners[o];
                lines.push(`${o}: ${d.t} titles, ${d.ru} runner-ups, ${d.w}-${d.l}${d.ties ? "-" + d.ties : ""} all-time, in ${d.lg.size} leagues`);
            });

            lines.push(...chatSeasonFinishLines());
            lines.push(...chatHeadToHeadLines());
            lines.push(...chatAwardLines());

            ensureRecordsSnapshot();
            if (recordsSnapshot.length) {
                lines.push('## Hall of Records (top 3 each)');
                recordsSnapshot.forEach(x => {
                    lines.push(`${x.title}: ` + x.entries.slice(0, 3).map(e => `${e.name} ${e.value} (${e.detail})`).join(' | '));
                });
            }
            return lines.join('\n');
        }

        // Every manager's finish in every season, one line per manager per league, so streaks
        // ("runner-up five years running") can be read straight off the data
        function chatSeasonFinishLines() {
            const byLeague = {};
            Object.values(buildHubData().seasons).forEach(st => {
                if (!st.season || !st.ranked || !st.ranked.length) return;
                (byLeague[st.league] = byLeague[st.league] || []).push(st);
            });
            const leagues = Object.keys(byLeague);
            if (!leagues.length) return [];
            const lines = ['## Season-by-season finishes',
                'Each entry is season, regular-season rank out of the league size, then the playoff result (champion, runner-up, 3rd, or last = the Sacko, last in the regular season). "in progress" means the season is not finished. Someone who "finished 2nd" may mean 2nd in the regular season or runner-up in the playoffs, so check both and say which.'];
            leagues.forEach(league => {
                const owners = {};
                byLeague[league].sort((a, b) => a.season - b.season).forEach(st => {
                    st.ranked.forEach(t => {
                        let tag = '';
                        if (st.champ === t.owner) tag = ' champion';
                        else if (st.runner === t.owner) tag = ' runner-up';
                        else if (st.third === t.owner) tag = ' 3rd';
                        if (st.sacko === t.owner) tag += ' last';
                        (owners[t.owner] = owners[t.owner] || []).push(`${st.season} #${t.seed}/${st.ranked.length}${tag}${st.complete ? '' : ' in progress'}`);
                    });
                });
                lines.push(`${league}:`);
                Object.keys(owners).forEach(o => lines.push(`  ${o}: ${owners[o].join(', ')}`));
            });
            return lines;
        }

        // All-time head-to-head for every pair that has played, across all leagues, each pair listed once
        function chatHeadToHeadLines() {
            const pairs = {};
            buildHubData().games.forEach(g => {
                const [a, b] = [g.t1, g.t2].sort((x, y) => x.localeCompare(y));
                const [sa, sb] = a === g.t1 ? [g.s1, g.s2] : [g.s2, g.s1];
                const p = pairs[`${a}||${b}`] = pairs[`${a}||${b}`] || { a, b, w: 0, l: 0, t: 0, pw: 0, pl: 0, leagues: new Set(), last: null };
                const po = g.playoffCounts;
                if (sa > sb) { p.w++; if (po) p.pw++; } else if (sa < sb) { p.l++; if (po) p.pl++; } else p.t++;
                p.leagues.add(g.league);
                const key = g.season * 100 + g.weekNum;
                if (!p.last || key > p.last.key) p.last = { key, season: g.season };
            });
            const byOwner = {};
            Object.values(pairs).forEach(p => (byOwner[p.a] = byOwner[p.a] || []).push(p));
            const owners = Object.keys(byOwner).sort((x, y) => x.localeCompare(y));
            if (!owners.length) return [];
            const lines = ['## All-time head-to-head (every league combined, playoffs included)',
                'Each line is the first manager\'s record against each opponent, so flip it for the other side. "PO" = playoff games (also counted in the total). "last" = season they last met.'];
            owners.forEach(o => {
                lines.push(`${o}: ` + byOwner[o].sort((x, y) => (y.w + y.l + y.t) - (x.w + x.l + x.t)).map(p =>
                    `vs ${p.b} ${p.w}-${p.l}${p.t ? '-' + p.t : ''}${p.pw + p.pl ? ` (PO ${p.pw}-${p.pl})` : ''} last ${p.last.season}${p.leagues.size > 1 ? ` [${p.leagues.size} leagues]` : ''}`).join('; '));
            });
            return lines;
        }

        // Award winners from the Awards tab, good and bad: career (all leagues and per league),
        // every season's annual awards, and this season's weekly awards. Labels are short and
        // explained once, and details drop the league name, to keep the context small.
        function chatAwardLines() {
            const detail = x => String(x.detail || '').replace(/\s*•\s*[^•]*$/, '').trim();
            const fmt = (e, n, withDetail) => e.slice(0, n).map(x => `${x.name} ${x.value}${withDetail && detail(x) ? ` (${detail(x)})` : ''}`).join(' | ');
            const pick = (A, defs, n) => defs.map(([k, label, withDetail]) => A[k] && A[k].length ? `${label}: ${fmt(A[k], n, withDetail)}` : null).filter(Boolean);
            const career = [['elo', 'Elo'], ['rings', 'Ring Rate', true], ['ice', 'Ice Veins'], ['allplay', 'All-Play'],
                ['sackos', 'Sacko Collector', true], ['cursed', 'Cursed Career'], ['iron', 'Iron Man'], ['shark', 'Trade Shark', true], ['hof', 'HOF Coach']];
            const annual = [['fraud', 'Fraud', true], ['cinderella', 'Cinderella'], ['cursed', 'Cursed'], ['improved', 'Improved', true],
                ['average', 'Mr. Average'], ['baron', 'Trade Baron', true], ['coach', 'Coach'], ['mvp', 'MVP', true], ['wizard', 'Waiver Wizard', true], ['spender', 'Big Spender']];
            const weekly = [['belt', 'Belt', true], ['toilet', 'Toilet', true], ['robbed', 'Robbed', true], ['lucky', 'Lucky', true],
                ['upset', 'Upset'], ['army', 'Army', true], ['blunder', 'Blunder', true], ['hero', 'Waiver Hero', true]];

            const hub = buildHubData();
            const leagues = [...new Set(Object.values(hub.seasons).map(s => s.league))].sort();
            const lines = ['## Awards (same as the site\'s Awards tab; the bad ones count too)',
                'Career: Elo = current all-time Elo rating; Ring Rate = titles per finished season; Ice Veins = playoff win% minus regular-season win%; All-Play = win% vs every team every week; Sacko Collector = most last places; Cursed Career = most points against; Iron Man = most seasons; Trade Shark = best hindsight trade value at today\'s values (negative = got fleeced); HOF Coach = best career Lineup IQ (actual / best possible points).',
                'Season: Fraud = #1 seed that lost its first playoff game; Cinderella = champion from the lowest seed; Cursed = most points against; Improved = biggest jump in win%; Mr. Average = closest to .500 and median points; Trade Baron = most trades (net value today); Coach = best Lineup IQ; MVP = most starting points by one player for one team; Waiver Wizard = most starting points from pickups; Big Spender = most FAAB. Last place is in the season finishes above.',
                'Weekly: Belt = top score; Toilet = lowest score; Robbed = 2nd-best score and still lost; Lucky = won with a bottom-3 score; Upset = beat a team averaging more; Army = biggest share of a team score from one player; Blunder = lost, but the best lineup on the bench would have won; Waiver Hero = best game from a pickup.',
                '### Career, all leagues (top 3)', ...pick(careerAwards('ALL'), career, 3)];
            leagues.forEach(lg => {
                lines.push(`### ${lg}`, 'Career (top 2): ' + pick(careerAwards(lg), career, 2).join(' || '));
                const seasons = Object.values(hub.seasons).filter(s => s.league === lg && s.season).map(s => s.season).sort((a, b) => a - b);
                seasons.forEach(season => {
                    const a = pick(annualAwards(lg, season), annual, 1);
                    if (a.length) lines.push(`${season}${seasonOf(lg, season).complete ? '' : ' (in progress)'}: ${a.join(' || ')}`);
                });
                const current = seasons[seasons.length - 1];
                const weeks = [...new Set(hub.games.filter(g => g.league === lg && g.season === current).map(g => g.weekNum))].sort((a, b) => a - b);
                weeks.forEach(w => {
                    const a = pick(weeklyAwards(lg, current, w), weekly, 1);
                    if (a.length) lines.push(`${current} wk ${w}: ${a.join(' || ')}`);
                });
            });
            return lines;
        }

        // Next week's pairings with this season's records and the all-time series (in that league and overall)
        function chatNextWeekLines(liveWeek) {
            if (!matchupGames) buildMatchupGames();
            const season = matchupCurrentSeason();
            if (!season) return [];
            const upcoming = matchupGames.filter(g => g.season === season && !g.played && g.week > liveWeek);
            if (!upcoming.length) return [`## Next week: no more scheduled matchups in the ${season} data.`];
            const nextWeek = Math.min(...upcoming.map(g => g.week));
            const records = {};
            matchupGames.filter(g => g.season === season && isFinal(g) && g.week < playoffStartWeek(g.league, season)).forEach(g => {
                [[g.o1, g.s1, g.s2], [g.o2, g.s2, g.s1]].forEach(([o, s, a]) => {
                    const r = records[`${g.league}|${o}`] = records[`${g.league}|${o}`] || { w: 0, l: 0, t: 0 };
                    if (s > a) r.w++; else if (s < a) r.l++; else r.t++;
                });
            });
            const rec = (lg, o) => fmtRecord(records[`${lg}|${o}`] || { w: 0, l: 0, t: 0 });
            const lines = [`## ${liveWeek ? "Next week's" : 'Upcoming'} matchups (${season} week ${nextWeek}; records are this regular season, H2H is all-time from the first manager's side)`];
            const byLeague = {};
            upcoming.filter(g => g.week === nextWeek).forEach(g => (byLeague[g.league] = byLeague[g.league] || []).push(g));
            Object.keys(byLeague).sort().forEach(lg => {
                lines.push(`${lg}:`);
                byLeague[lg].forEach(g => {
                    const here = headToHead(g.o1, g.o2, lg), all = headToHead(g.o1, g.o2);
                    const series = here.w + here.l + here.t ? `H2H in this league ${fmtRecord(here)}` : 'first meeting in this league';
                    const overall = all.w + all.l + all.t > here.w + here.l + here.t ? `, all leagues ${fmtRecord(all)}` : '';
                    lines.push(`  ${g.o1} (${rec(lg, g.o1)}) vs ${g.o2} (${rec(lg, g.o2)}): ${series}${overall}`);
                });
            });
            return lines;
        }

        // shortTradeItem: moved to utils.js

        // Whole trade in one compact line with values, so multi-pick trades are never cut off
        function chatTradeText(breakdown, leagueName) {
            const sides = hindsightTrade(breakdown, leagueName);
            if (!sides.length) return String(breakdown || '');
            return sides.map(sd => `${sd.owner} got ${sd.items.length
                ? sd.items.map(i => `${shortTradeItem(i.label)} [${Math.round(i.value)}]`).join(', ')
                : 'nothing'} (total ${Math.round(sd.value)})`).join(' / ');
        }

        // Future draft pick values per value format, by year, round and early/mid/late slot
        function chatPickValueLines() {
            const byFormat = {};
            chatLeagueProfiles().forEach(p => {
                const picks = getValueFormat(p.name).picks || {};
                if (!Object.keys(picks).length) return;
                const key = leagueValueFormats[p.name.trim().toLowerCase()] || defaultValueFormat;
                (byFormat[key] = byFormat[key] || { picks, leagues: [] }).leagues.push(p.name);
            });
            const lines = [];
            Object.values(byFormat).forEach(({ picks, leagues }) => {
                const years = [...new Set(Object.values(picks).flatMap(y => Object.keys(y)))].sort();
                const rounds = Object.keys(picks).sort((a, b) => a - b).slice(0, 4);
                const rows = years.map(yr => `${yr}: ` + rounds.map(rd => {
                    const slot = (picks[rd] || {})[yr];
                    if (!slot) return null;
                    const v = ['Early', 'Mid', 'Late'].map(t => slot[t]).filter(Boolean);
                    return `Rd ${rd} ${v.length ? v.map(Math.round).join('/') : Math.round(slot.base || 0)}`;
                }).filter(Boolean).join(', '));
                lines.push(`Draft pick values for ${leagues.join(', ')} (early/mid/late; picks further out than listed use the last year): ` + rows.join(' | '));
            });
            if (lines.length) lines.unshift('## Future draft pick values (FantasyCalc, same scale as player values)');
            return lines;
        }

        async function getChatPlayers() {
            // The daily sync's player_meta.json has names and injury tags, which saves every browser
            // downloading Sleeper's full player list
            if (playerMetaInjuries && Object.keys(playerMetaIds).length) {
                const map = {};
                Object.entries(playerMetaIds).forEach(([id, label]) => {
                    const m = String(label).match(/^(.*) \(([^()]+)\)$/);
                    map[id] = { n: m ? m[1] : label, p: m ? m[2] : '', i: playerMetaInjuries[id] || '' };
                });
                return map;
            }
            try {
                const cached = JSON.parse(chatStore('sleeperPlayersTrim') || 'null');
                if (cached && Date.now() - cached.ts < 6 * 3600 * 1000) return cached.map;
            } catch (e) {}
            const raw = await chatFetchJson('https://api.sleeper.app/v1/players/nfl');
            const keep = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);
            const map = {};
            Object.keys(raw).forEach(id => {
                const p = raw[id];
                if (!p || !keep.has(p.position)) return;
                if (p.position !== 'DEF' && !p.team && !p.injury_status) return;
                map[id] = {
                    n: p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim() || id,
                    p: p.position,
                    i: p.injury_status || ''
                };
            });
            chatStore('sleeperPlayersTrim', JSON.stringify({ ts: Date.now(), map }));
            return map;
        }

        // proj = Sleeper projection stats by player (shared with the Matchup Center), scored with this league's format
        async function getLeagueLiveText(p, season, week, players, proj) {
            const field = projectionField(p.name);
            // The live-scores worker's snapshot first (shared with the Matchups tab), Sleeper directly if it's missing
            const snap = await liveSnapshot(season, week);
            const cached = snap && snap.sleeper && snap.sleeper[p.id];
            const [labels, matchups] = await Promise.all([
                cached ? cached.labels : getRosterLabels(p.id),
                cached ? cached.matchups : chatFetchJson(`https://api.sleeper.app/v1/league/${p.id}/matchups/${week}`)
            ]);
            const ownerByRoster = {};
            Object.entries(labels).forEach(([rid, label]) => { ownerByRoster[rid] = getMasterOwner(label); });

            const groups = {};
            matchups.forEach(m => {
                if (m.matchup_id == null) return;
                (groups[m.matchup_id] = groups[m.matchup_id] || []).push(m);
            });

            const lines = [`## ${p.name} - Week ${week} matchups`];
            Object.keys(groups).forEach(id => {
                const sides = groups[id].map(m => {
                    let total = 0, anyProj = false;
                    const starters = (m.starters || []).filter(s => s && s !== '0').map(s => {
                        const pl = players[s] || { n: s, p: '', i: '' };
                        const st = proj[s];
                        const pr = st ? (st[field] ?? st.pts_half_ppr ?? st.pts_ppr ?? null) : null;
                        if (pr != null) { total += pr; anyProj = true; }
                        return `${pl.n} (${pl.p}${pl.i ? ' ' + pl.i : ''}${pr != null ? ' ' + pr.toFixed(1) : ''})`;
                    });
                    const live = m.points > 0 ? `, live score ${m.points}` : '';
                    return `${ownerByRoster[m.roster_id] || 'Team ' + m.roster_id} [${anyProj ? 'proj ' + total.toFixed(1) : 'no projection'}${live}]: ${starters.join(', ')}`;
                });
                lines.push(sides.join('\n   VS   '));
            });
            return lines.join('\n');
        }

        // Fleaflicker leagues: live scores and Fleaflicker's own projections via the Matchup Center loader
        async function getFleaLiveText(p, season, week) {
            const games = (matchupGames || []).filter(g => g.league === p.name && g.season === String(season) && g.week === week);
            if (!games.length) return `## ${p.name} - Week ${week}: no matchups scheduled`;
            await loadLiveLeague(games[0]);
            const sides = (matchupLiveCache[`${p.id}|${week}`] || {}).sides || {};
            const lines = [`## ${p.name} - Week ${week} matchups (Fleaflicker, team totals only)`];
            games.forEach(g => {
                const a = sides[g.o1], b = sides[g.o2];
                const fmt = s => s ? `[${s.hasProj ? 'proj ' + s.projected.toFixed(1) : 'no projection'}${s.points > 0 ? ', live score ' + s.points : ''}, ${s.left} players left]` : '[no live data]';
                let odds = '';
                if (a && b && a.hasProj && b.hasProj) {
                    const sd = Math.sqrt(a.sd ** 2 + b.sd ** 2);
                    const pa = sd > 0 ? normalCdf((a.projected - b.projected) / sd) : (a.projected > b.projected ? 1 : a.projected < b.projected ? 0 : 0.5);
                    odds = ` (${g.o1} win chance ${Math.round(pa * 100)}%)`;
                }
                lines.push(`${g.o1} ${fmt(a)}   VS   ${g.o2} ${fmt(b)}${odds}`);
            });
            return lines.join('\n');
        }

        async function buildChatContext() {
            if (Date.now() - chatContextCache.ts < 10 * 60 * 1000 && chatContextCache.text) return chatContextCache.text;
            const parts = [`Today: ${new Date().toDateString()}`, buildStaticSummary()];
            let liveWeek = 0;

            try {
                const state = await chatFetchJson('https://api.sleeper.app/v1/state/nfl');
                const week = state.week || state.display_week || 1;
                const profiles = chatLeagueProfiles();
                const hasFeed = p => isSleeperLeagueId(p.id) || (FLEA_PROXY && isFleaLeagueId(p.id));
                const live = profiles.filter(hasFeed);
                const noFeed = profiles.filter(p => !hasFeed(p)).map(p => p.name);

                const [players, proj] = await Promise.all([getChatPlayers(), getMatchupProjections(state.season, week)]);
                const results = await Promise.allSettled(live.map(p => isSleeperLeagueId(p.id)
                    ? getLeagueLiveText(p, state.season, week, players, proj)
                    : getFleaLiveText(p, state.season, week)));
                parts.push(`# LIVE DATA (NFL ${state.season_type} week ${week}). Injury tags come from Sleeper (Q = questionable, D = doubtful, O = out, IR). Projections use each league's own scoring (PPR, half PPR or standard).`);
                results.forEach((r, i) => {
                    parts.push(r.status === 'fulfilled' ? r.value : `## ${live[i].name}: live data failed to load`);
                });
                if (noFeed.length) parts.push(`No live matchup feed for: ${noFeed.join(', ')} (history and records only).`);
                liveWeek = week;
            } catch (e) {
                parts.push(`Live Sleeper data was unavailable (${e.message}). Say so if asked about this week's matchups or injuries.`);
            }
            try {
                parts.push(chatNextWeekLines(liveWeek).join('\n'));
            } catch (e) {}

            chatContextCache = { ts: Date.now(), text: parts.join('\n\n') };
            return chatContextCache.text;
        }

        async function postChat(body) {
            const send = () => {
                const headers = { 'Content-Type': 'application/json' };
                const code = chatStore('chatPasscode');
                if (code) headers['x-passcode'] = code;
                return fetch(CHAT_ENDPOINT, { method: 'POST', headers, body: JSON.stringify(body) });
            };
            let res = await send();
            if (res.status === 401) {
                const code = window.prompt('Enter the league passcode:');
                if (!code) throw new Error('A passcode is needed to use the bot.');
                chatStore('chatPasscode', code.trim());
                res = await send();
            }
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                if (res.status === 401) chatStore('chatPasscode', '');
                throw new Error(data.error || `Chat server returned ${res.status}`);
            }
            return data.reply;
        }

        async function sendChat(presetText) {
            const input = document.getElementById('chat-input');
            const text = String(presetText || input.value || '').trim();
            if (!text || chatBusy) return;

            if (CHAT_ENDPOINT.includes('YOUR-WORKER')) {
                addChatBubble('bot', "I'm not connected yet. Deploy worker.js and paste its URL into CHAT_ENDPOINT in index.html.");
                return;
            }

            chatBusy = true;
            input.value = '';
            document.getElementById('chat-chips').innerHTML = '';
            addChatBubble('user', text);
            chatHistory.push({ role: 'user', content: text });
            const pending = addChatBubble('bot', 'Pulling up the receipts...');

            try {
                const context = await buildChatContext();
                const moodEl = document.getElementById('chat-mood');
                const mood = moodEl ? moodEl.value : (chatStore('chatMood') || 'default');
                const reply = await postChat({
                    messages: chatHistory.slice(-12),
                    context,
                    who: chatStore('chatWho') || '',
                    mood
                });
                pending.innerHTML = chatFormat(reply);
                chatHistory.push({ role: 'assistant', content: reply });
            } catch (e) {
                pending.innerHTML = chatFormat(`Something broke: ${e.message}`);
                chatHistory.pop(); // let them retry the same question
            } finally {
                chatBusy = false;
                const box = document.getElementById('chat-messages');
                box.scrollTop = box.scrollHeight;
            }
        }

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
