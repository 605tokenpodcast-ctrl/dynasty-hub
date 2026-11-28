// values.js: player and pick trade values (FantasyCalc formats from ktc_values.json, per-league format, pick tables),
// manager alias mapping (getMasterOwner, filled from managers_config.json) and the value lookups every tab uses.
// Classic script, loaded right after config.js and utils.js (it needs FALLBACK_PLAYER_VALUES, PICK_KEY_RE and
// normalizePlayerName) and before every other script. The only code that runs at load is
// loadValueData({ players: FALLBACK_PLAYER_VALUES }) so values are never empty; the loader in app.js then calls
// loadValueData(ktc_values.json) and fills aliasOverrides/exactAliases before initApp renders anything.

// Manager aliases come from managers_config.json (aliasOverrides, exactAliases), shared with the syncs
let aliasOverrides = {};
// Same person, different username on Fleaflicker vs Sleeper (matched on the exact username, case-insensitive)
const exactAliases = {};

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
