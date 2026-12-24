// utils.js — Pure, side-effect-free helpers
// These functions do not reference any variables defined in app.js

function normalizePlayerName(name) {
    return String(name || '')
        .toLowerCase()
        .replace(/[.'']/g, '')
        .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function getSectionType(col0) {
    const s = String(col0 || '').trim().toUpperCase();
    if (!s.startsWith('---')) return null;
    if (s.includes('LEAGUE PROFILE')) return 'profile';
    if (s.includes('STANDINGS')) return 'standings';
    if (s.includes('CURRENT ROSTERS')) return 'rosters';
    if (s.includes('TRADE HISTORY')) return 'trades';
    if (s.includes('WEEKLY LINEUPS')) return 'lineups';
    if (s.includes('FREE AGENT MOVES')) return 'moves';
    if (s.includes('BOX SCORES')) return 'boxscores';
    if (s.includes('MATCHUPS')) return 'matchups';
    if (s.includes('DRAFT HISTORY')) return 'drafts';
    return 'other';
}

// True for the column-header row at the top of each section of the master JSON, so parsers skip it.
// Current sync headers start with "Season" (standings, trades, matchups, lineups, moves, drafts),
// "Week" (box scores) or "Team / Manager" (rosters); exact matches only, so "Week 1" or "Current Season" stay data.
// tests/headers.mjs checks this against every section of sleeper_leagues_master.json.
function isColumnHeaderRow(col0) {
    const c = String(col0 || '').trim().toLowerCase();
    return c === 'team' || c === 'owner' || c === 'manager' || c.includes('player') || c === 'position' ||
        c === 'season' || c === 'week' || c === 'team / manager';
}

// ---- Moved from app.js (pure helpers: no DOM, no app.js state) ----

function highlightTrend(btn) {
    const card = btn.closest('[data-trend-league]');
    const owner = btn.dataset.owner;
    const on = card.dataset.hl !== owner;
    card.dataset.hl = on ? owner : '';
    card.querySelectorAll('polyline').forEach(pl => {
        const me = pl.dataset.owner === owner;
        pl.setAttribute('stroke-width', on && me ? '4' : '2');
        pl.setAttribute('opacity', on && !me ? '0.2' : '1');
    });
    card.querySelectorAll('button[data-owner]').forEach(b => b.classList.toggle('bg-slate-800', on && b.dataset.owner === owner));
}

function powerMoveHtml(move, hasPrev) {
    if (!hasPrev || move === null) return '<span class="text-slate-500 text-xs font-bold w-8 text-center">—</span>';
    if (move > 0) return `<span class="text-emerald-400 text-xs font-bold w-8 text-center">▲${move}</span>`;
    if (move < 0) return `<span class="text-rose-400 text-xs font-bold w-8 text-center">▼${-move}</span>`;
    return '<span class="text-slate-500 text-xs font-bold w-8 text-center">•</span>';
}

// Current streak per manager in one league this season: { owner: { kind: 'W' | 'L', n } }
function notesStreaks(games) {
    const by = {};
    [...games].sort((a, b) => a.weekNum - b.weekNum).forEach(g => {
        [[g.t1, g.s1, g.s2], [g.t2, g.s2, g.s1]].forEach(([o, my, op]) => {
            const res = my > op ? 'W' : my < op ? 'L' : 'T';
            const s = by[o];
            by[o] = s && s.kind === res ? { kind: res, n: s.n + 1 } : { kind: res, n: 1 };
        });
    });
    return by;
}

function notesSectionHtml(idx, title, lines) {
    return `
        <section class="well space-y-2 p-3 sm:p-4">
            <div class="flex items-center justify-between gap-2">
                <h3 class="card-title">${escHtml(title)}</h3>
                <button type="button" onclick="copyShowNotes(this, ${idx})" class="btn btn-quiet btn-sm -mr-2 shrink-0">${icon('copy')}<span>Copy</span></button>
            </div>
            <ul id="notes-list-${idx}" class="space-y-2 leading-relaxed text-slate-300">${lines.map(l => `<li>${escHtml(l)}</li>`).join('')}</ul>
        </section>`;
}

// One week's scores as [[who, points], ...] -> [[who, 'w' | 'l' | 't'], ...] against the week's median
function medianResults(list) {
    const sorted = list.map(x => x[1]).sort((a, b) => a - b);
    const n = sorted.length;
    if (n < 2) return [];
    const med = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    return list.map(([who, pts]) => [who, pts > med ? 'w' : pts < med ? 'l' : 't']);
}

// Backup check: a podium placement always counts as a playoff appearance.
// The main rule (top 6 / top 7 in All Flex Zone) is applied in collectRecordsData.
function madePlayoffs(placement) {
    const p = String(placement || '').toLowerCase();
    if (!p.trim()) return false;
    if (/miss|did not|dnq|no playoff|non-playoff/.test(p)) return false;
    return /champion|runner|3rd|4th|playoff/.test(p);
}

// Who made the playoffs, from the standings rows of one league-season ({ owner, w, l, pf }): the top `spots` by
// record, points for breaking ties. When a tie decides the last spot, the first playoff week's games have the
// final say, because not every league breaks ties on points (Fleaflicker goes by head-to-head): a tied team
// that plays a sure playoff team is in, and one that plays a team that surely missed is out.
// RSO leagues give their last spots to the most points, so their standings name who missed and that decides it.
// Returns the owners in seed order.
function playoffField(rows, spots, firstWeekGames) {
    const ranked = [...rows].sort((a, b) => (b.w - a.w) || (a.l - b.l) || (b.pf - a.pf));
    if (rows.some(s => /missed/i.test(s.placement))) return ranked.filter(s => madePlayoffs(s.placement)).map(s => s.owner);
    const bar = ranked[spots - 1], next = ranked[spots];
    if (!bar || !next || bar.w !== next.w || bar.l !== next.l) return ranked.slice(0, spots).map(s => s.owner);
    const above = ranked.filter(s => s.w > bar.w || (s.w === bar.w && s.l < bar.l));
    const tied = ranked.filter(s => s.w === bar.w && s.l === bar.l);
    const sure = {}; // owner -> -1 surely in, 1 surely out
    ranked.forEach(s => { if (!tied.includes(s)) sure[s.owner] = above.includes(s) ? -1 : 1; });
    const hint = s => {
        const g = firstWeekGames.find(x => x.t1 === s.owner || x.t2 === s.owner);
        return (g && sure[g.t1 === s.owner ? g.t2 : g.t1]) || 0;
    };
    return above.concat([...tied].sort((a, b) => hint(a) - hint(b) || b.pf - a.pf)).slice(0, spots).map(s => s.owner);
}

// What a playoff round is called, from how many teams are still in it
function playoffRoundName(alive) {
    return alive <= 2 ? 'Championship' : alive <= 4 ? 'Semifinal' : alive <= 8 ? 'Quarterfinal' : 'First round';
}

// Retraces a playoff bracket from its games ({ weekNum, t1, s1, t2, s2 }, playoff weeks only). field: owners in
// seed order. A game between two teams still alive knocks the loser out (a tie goes to the better seed).
// Everything else is a consolation game, except the semifinal losers' 3rd place game when the league plays one.
// Returns { rounds: [{ week, name, games, out }], alive: owners who can still win it, third: the game or null }.
function retraceBracket(field, games, thirdPlaceGame) {
    let alive = [...field], semiLosers = [], third = null;
    const rounds = [];
    [...new Set(games.map(g => g.weekNum))].sort((a, b) => a - b).forEach(week => {
        const wk = games.filter(g => g.weekNum === week);
        if (thirdPlaceGame && semiLosers.length === 2 && !third) {
            third = wk.find(g => semiLosers.includes(g.t1) && semiLosers.includes(g.t2)) || null;
        }
        const real = wk.filter(g => alive.includes(g.t1) && alive.includes(g.t2));
        if (!real.length) return;
        const out = real.map(g => g.s1 === g.s2 ? (field.indexOf(g.t1) < field.indexOf(g.t2) ? g.t2 : g.t1) : g.s1 > g.s2 ? g.t2 : g.t1);
        const name = playoffRoundName(alive.length);
        if (name === 'Semifinal') semiLosers = out;
        rounds.push({ week, name, games: real, out });
        alive = alive.filter(o => !out.includes(o));
    });
    return { rounds, alive, third };
}

// Longest run of consecutive wins ('W') or losses ('L') for one manager inside one league (carries across seasons)
function findStreaks(games, kind) {
    const byKey = {};
    games.forEach(g => {
        [[g.t1, g.s1, g.s2], [g.t2, g.s2, g.s1]].forEach(([owner, my, opp]) => {
            const k = g.league + '||' + owner;
            (byKey[k] = byKey[k] || []).push({ g, res: my > opp ? 'W' : (my < opp ? 'L' : 'T') });
        });
    });

    const best = [];
    Object.keys(byKey).forEach(k => {
        const [league, owner] = k.split('||');
        const arr = byKey[k].sort((a, b) => (a.g.season - b.g.season) || (a.g.weekNum - b.g.weekNum));
        let len = 0, start = null, last = null, top = null;
        const close = () => { if (len > 0 && (!top || len > top.len)) top = { league, owner, len, start, end: last }; };
        arr.forEach(x => {
            if (x.res === kind) {
                if (len === 0) start = x.g;
                len++; last = x.g;
            } else { close(); len = 0; }
        });
        close();
        if (top) best.push(top);
    });
    return best.sort((a, b) => b.len - a.len);
}

function findPlayoffStreaks(standings) {
    const byKey = {};
    standings.forEach(s => {
        if (!s.complete) return; // ignore seasons still in progress
        const k = s.league + '||' + s.owner;
        if (!byKey[k]) byKey[k] = {};
        byKey[k][s.season] = s.madePlayoffs;
    });

    const best = [];
    Object.keys(byKey).forEach(k => {
        const [league, owner] = k.split('||');
        const seasons = Object.keys(byKey[k]).map(Number).sort((a, b) => a - b);
        let len = 0, startSeason = 0, prev = null, top = null;
        seasons.forEach(season => {
            const made = byKey[k][season];
            if (made && prev !== null && season === prev + 1 && len > 0) {
                len++;
            } else if (made) {
                len = 1; startSeason = season;
            } else {
                len = 0;
            }
            if (len > 0 && (!top || len > top.len)) top = { league, owner, len, startSeason, endSeason: season };
            prev = season;
        });
        if (top) best.push(top);
    });
    return best.sort((a, b) => b.len - a.len);
}

// "Josh Allen (QB) 30.00; Bijan Robinson (RB) 20.00" -> [{ name, pos, pts }]
function parseLineupList(text) {
    return String(text || '').split('; ').map(s => {
        const m = s.match(/^(.*) \(([^()]+)\) (-?[\d.]+)$/);
        return m ? { name: m[1].trim(), pos: m[2], pts: parseFloat(m[3]) || 0 } : null;
    }).filter(Boolean);
}

// "Bench Guy (WR), Other Guy (RB)" -> [{ name, pos }]
function parseNameList(text) {
    return String(text || '').split(/,\s*(?![^()]*\))/).map(s => {
        const m = s.trim().match(/^(.*?)\s*\(([^()]+)\)$/);
        return m ? { name: m[1].trim(), pos: m[2] } : (s.trim() ? { name: s.trim(), pos: '' } : null);
    }).filter(Boolean);
}

// Elo over every game since 2015, one rating per manager across all leagues.
// K = 24, a quarter of the gap to 1500 is given back at the start of each season.
function computeElo(games, leagueFilter) {
    const K = 24, BASE = 1500, REGRESS = 0.25;
    const ratings = {}, peak = {}, record = {}, history = {};
    let curSeason = null;
    [...games].filter(g => !leagueFilter || leagueFilter === 'ALL' || g.league === leagueFilter)
        .sort((a, b) => (a.season - b.season) || (a.weekNum - b.weekNum))
        .forEach(g => {
            if (g.season !== curSeason) {
                if (curSeason !== null) Object.keys(ratings).forEach(o => { (history[o] = history[o] || []).push({ season: curSeason, rating: ratings[o] }); });
                Object.keys(ratings).forEach(o => { ratings[o] += (BASE - ratings[o]) * REGRESS; });
                curSeason = g.season;
            }
            const ra = ratings[g.t1] ?? BASE, rb = ratings[g.t2] ?? BASE;
            const exp = 1 / (1 + Math.pow(10, (rb - ra) / 400));
            const res = g.s1 > g.s2 ? 1 : g.s1 < g.s2 ? 0 : 0.5;
            ratings[g.t1] = ra + K * (res - exp);
            ratings[g.t2] = rb - K * (res - exp);
            [[g.t1, res], [g.t2, 1 - res]].forEach(([o, r]) => {
                const rec = record[o] = record[o] || { w: 0, l: 0, t: 0, games: 0 };
                rec.games++;
                if (r === 1) rec.w++; else if (r === 0) rec.l++; else rec.t++;
                if (!peak[o] || ratings[o] > peak[o].rating) peak[o] = { rating: ratings[o], season: g.season, week: g.week, league: g.league };
            });
        });
    if (curSeason !== null) Object.keys(ratings).forEach(o => { (history[o] = history[o] || []).push({ season: curSeason, rating: ratings[o] }); });
    const table = Object.keys(ratings).map(o => ({ owner: o, rating: ratings[o], peak: peak[o], ...record[o], history: history[o] || [] }))
        .sort((a, b) => b.rating - a.rating);
    return { table, ratings };
}

// Sleeper chat shows plain text, so drop the Markdown the Gazette is written in
function gazettePlainText(md) {
    return String(md || '').replace(/\r/g, '')
        .replace(/^#{1,6}\s*/gm, '')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/\*(\S[^*]*?)\*/g, '$1')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
        .replace(/^\s*[-*]\s+/gm, '• ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

// Season Review badge: the trade's outcome grade (marked "So far" until it's final), or its deal grade before the
// outcome has anything to count; same wording and letters as the Trades tab
function hindsightBadge(t) {
    const h = tradeHeadlineGrade(hubTradeGrades(t));
    if (!h) return '<span class="text-slate-500">• not graded</span>';
    const label = h.kind === 'deal' ? '🤝 Deal: ' : h.progress ? '📈 So far: ' : '📈 ';
    const tip = h.kind === 'deal' ? 'Deal grade: was it fair on the trade date (see the Trades tab)' : h.progress ? 'Outcome grade so far: the window is still open (see the Trades tab)' : 'Final outcome grade (see the Trades tab)';
    return `<span class="ml-1 bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 px-1.5 py-0.5 rounded font-bold" title="${tip}">${label}${escHtml(gradeVerdictText(h.g.sides))}</span>
        <span class="text-slate-500 ml-1">${h.g.sides.map(s => `${gradeBadge(s.letter)}${escHtml(s.owner)}`).join(' <span class="mx-1">vs</span> ')}</span>`;
}

function beltWhen(p) {
    return p.weekNum ? `${p.season} Wk ${p.weekNum}` : String(p.season);
}

function chatEscape(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// "2027 Round 3rd Pick (originally from Team (user)) -> Resulted in drafting: X (WR)" -> "2027 Rd 3 pick -> drafted X (WR)"
function shortTradeItem(label) {
    return String(label || '')
        .replace(/\s*\(originally from (?:[^()]|\([^()]*\))*\)/, '')
        .replace(/ Round (\d+)\w* Pick/i, ' Rd $1 pick')
        .replace(/\s*-> Resulted in drafting:\s*/, ' -> drafted ')
        .replace(/\s*-> pick removed\s*(?:\([^)]*\))?/i, ' -> pick removed')
        .replace(/\s*-> pick unused\s*/i, ' -> pick unused');
}

// "2027 Mid Round 1" -> { yr: 2027, rd: 1 }
function parsePickSlot(s) {
    const m = String(s || '').match(/\b(20\d\d)\s+(?:(?:Early|Mid|Late)\s+)?Round\s+(\d+)/i);
    return m ? { yr: +m[1], rd: +m[2] } : null;
}

function tradeValueKey(leagueName, r) {
    return `${leagueName}||${r[0]}||${r[1]}||${r[4]}`;
}

// The player a traded item stands for: the player himself, or who a pick was used on (null for an unused pick)
function tradeItemPlayerName(item) {
    const s = String(item || '').trim();
    const drafted = s.match(/Resulted in drafting:\s*(.+?)\s*(?:\([A-Z/]+\))?\s*$/);
    if (drafted) return drafted[1];
    if (/^\d{4}\s+Round/i.test(s)) return null;
    const m = s.match(/^(.*?)\s*\(([A-Z/]+)(?:\s*-\s*[A-Z]+)?\)$/);
    return m ? m[1] : s;
}

// Letter grade from a side's share of the trade, scaled so an even split is 50% however many teams
function tradeLetter(share, sides) {
    const s = share * sides / 2;
    return s >= 0.70 ? 'A+' : s >= 0.62 ? 'A' : s >= 0.55 ? 'B' : s >= 0.45 ? 'C' : s >= 0.38 ? 'D' : 'F';
}

// Draft years of a picks-only trade (every item on every side is a pick), else null
function pickOnlyYears(breakdown) {
    const items = String(breakdown || '').split(' <---> ').flatMap(side => {
        const m = side.match(/^(.*?) received: \[(.*)\]$/);
        return m && m[2] !== 'Nothing' ? m[2].split(/,\s*(?![^()]*\))/) : [];
    });
    const years = items.map(i => (String(i).trim().match(/^(\d{4})\s+Round/i) || [])[1]);
    return items.length && years.every(Boolean) ? years.map(Number) : null;
}

function draftPickLetter(diff) {
    return diff >= 1.5 ? 'A+' : diff >= 0.6 ? 'A' : diff >= 0.2 ? 'B' : diff >= -0.35 ? 'C' : diff >= -1 ? 'D' : 'F';
}

// One draft swings a lot; a career of drafts evens out, so its scale is tighter
function draftRatioLetter(r, career = false) {
    const [aPlus, a, b, c, d] = career ? [1.3, 1.18, 1.07, 0.93, 0.82] : [1.6, 1.3, 1.1, 0.9, 0.7];
    return r >= aPlus ? 'A+' : r >= a ? 'A' : r >= b ? 'B' : r >= c ? 'C' : r >= d ? 'D' : 'F';
}

function draftGradeBadge(gr, title = '') {
    const color = gr.startsWith('A') ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' : gr === 'B' ? 'text-sky-300 border-sky-500/30 bg-sky-500/10'
        : gr === 'C' ? 'text-slate-300 border-slate-600 bg-slate-800' : gr === 'D' ? 'text-amber-300 border-amber-500/30 bg-amber-500/10' : 'text-rose-300 border-rose-500/30 bg-rose-500/10';
    return `<span class="inline-block min-w-[2rem] text-center border rounded font-bold px-1 ${color}"${title ? ` title="${escHtml(title)}"` : ''}>${gr}</span>`;
}

function draftPickLabel(p) {
    return `${p.round}.${String(p.inRound).padStart(2, '0')}`;
}

function draftOwnerChips(d) {
    const owners = Object.values(d.owners || {}).sort((a, b) => b.ratio - a.ratio);
    if (!owners.length) return '';
    return `<div class="flex flex-wrap gap-2">${owners.map(o => `<div class="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs flex items-center gap-2">
        ${draftGradeBadge(o.grade)}<span class="font-semibold text-slate-200">${escHtml(o.owner)}</span>
        <span class="font-mono text-slate-400" title="What their picks produced vs what those slots should have">${o.ratio.toFixed(2)}×</span></div>`).join('')}</div>`;
}

function draftTitle(d) {
    return `${d.season} ${escHtml(d.kind)} Draft`;
}

// One head-to-head series in numbers. games: oldest first, each { mine, theirs, margin, res: 'W' | 'L' | 'T' } from
// one manager's side. run = the streak they are on now, best = their longest streaks, bigW / bigL / close = games.
// Games where either team was abandoned count in the record but never as a blowout.
function seriesSummary(games) {
    const s = { n: games.length, w: 0, l: 0, t: 0, pf: 0, pa: 0, run: { res: '', n: 0 }, best: { W: 0, L: 0 }, bigW: null, bigL: null, close: null };
    games.forEach(g => {
        s[g.res.toLowerCase()]++;
        s.pf += g.mine; s.pa += g.theirs;
        s.run = { res: g.res, n: s.run.res === g.res ? s.run.n + 1 : 1 };
        if (g.res === 'T') return;
        s.best[g.res] = Math.max(s.best[g.res], s.run.n);
        if (!s.close || Math.abs(g.margin) < Math.abs(s.close.margin)) s.close = g;
        if (Math.min(g.mine, g.theirs) < ABANDONED_SCORE) return;
        const big = g.res === 'W' ? 'bigW' : 'bigL';
        if (!s[big] || Math.abs(g.margin) > Math.abs(s[big].margin)) s[big] = g;
    });
    return s;
}

// The one lineup change that would have added the most points, bench player for a starter at the same position (so
// it was always allowed): { in, out, gain }, or null when no bench player outscored a starter at their position
function bestBenchSwap(starters, bench) {
    let best = null;
    bench.forEach(b => starters.forEach(st => {
        if (b.pos !== st.pos || !b.pos || /flex/i.test(b.pos)) return; // FLEX: the real position wasn't saved
        const gain = b.pts - st.pts;
        if (gain > 0 && (!best || gain > best.gain)) best = { in: b, out: st, gain };
    }));
    return best;
}

// Text as search compares it: no accents, case or punctuation ("Ja'Marr Chase" -> "jamarr chase")
function searchKey(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/['\u2019.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

// How well a name matches what was typed, both as searchKey text: 0 the same, 1 starts with it, 2 a later word
// starts with it, 3 every typed word starts a word of the name, 4 it's somewhere inside, -1 no match
function searchRank(name, query) {
    if (!query || !name) return -1;
    if (name === query) return 0;
    if (name.startsWith(query)) return 1;
    if (name.includes(' ' + query)) return 2;
    const words = name.split(' ');
    if (query.split(' ').every(q => words.some(w => w.startsWith(q)))) return 3;
    if (query.length >= 3 && name.includes(query)) return 4;
    const joined = query.replace(/ /g, ''); // "amonra", "all flexzone"
    return joined.length >= 4 && name.replace(/ /g, '').includes(joined) ? 4 : -1;
}

// "kronik vs jayleno" or just "kronik jayleno" -> every way to read it as two names: [["kronik", "jayleno"], ...]
function searchPairs(query) {
    const versus = String(query || '').toLowerCase().split(/\s+(?:vs?\.?|versus|and|&|x|against)\s+/).map(searchKey).filter(Boolean);
    if (versus.length === 2) return [versus];
    const words = searchKey(query).split(' ').filter(Boolean);
    return words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
}

// Picks `value` in a dropdown when it's one of the options, and says whether it was
function pickOption(id, value) {
    const sel = document.getElementById(id);
    const there = !!sel && [...sel.options].some(o => o.value === value);
    if (there) sel.value = value;
    return there;
}

function escHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function weekNumber(w) {
    const m = String(w || '').match(/(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
}

// Standard normal CDF (Abramowitz-Stegun 7.1.26)
function normalCdf(z) {
    const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
    const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
    return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

function meanSd(xs) {
    if (!xs.length) return { mean: 0, sd: 0 };
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const v = xs.length > 1 ? xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1) : 0;
    return { mean, sd: Math.sqrt(v) };
}

// Score model from this season's finals, shrunk toward the league average so 2-3 games don't dominate
function scoreModel(teamRow, leagueScores) {
    const lg = meanSd(leagueScores);
    const lgMean = lg.mean || 110, lgSd = lg.sd || 25;
    const scores = teamRow ? teamRow.scores : [];
    const own = meanSd(scores);
    const n = scores.length, k = 3;
    const mean = (own.mean * n + lgMean * k) / (n + k);
    const sd = Math.sqrt(((n > 1 ? own.sd ** 2 : lgSd ** 2) * n + lgSd ** 2 * k) / (n + k));
    return { mean, sd, se: sd / Math.sqrt(n + k) }; // se = uncertainty in the team's true average
}

// "Nov 20, 2026", from a saved date ("11/20/2026" or "2026-11-20") or a time
function shortDate(d) {
    const day = new Date(/^\d{4}-\d\d-\d\d$/.test(d) ? `${d}T12:00:00` : d); // noon: a bare date would count as midnight in London
    return Number.isNaN(day.getTime()) ? String(d ?? '') : day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtRecord(r) {
    return `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`;
}

function isSleeperLeagueId(id) { return /^\d{12,}$/.test(id); }

function isFleaLeagueId(id) { return /^\d{4,9}$/.test(id); }

function fleaNum(x) {
    if (x && typeof x === 'object') x = x.value ?? x.formatted;
    const n = parseFloat(String(x ?? '').replace(/,/g, ''));
    return isNaN(n) ? 0 : n;
}

// Plays out a playoff field (team indexes in seed order). Each round the top seeds take any byes
// and the rest pair best vs worst, reseeded every round. play(a, b) -> [winner, loser].
// Returns { champ, ru, third } (undefined when the field is too small).
function simulateBracket(field, play, thirdGame) {
    let alive = field.slice();
    let semis = [], ru;
    const seedIdx = t => field.indexOf(t);
    while (alive.length > 1) {
        let size = 1;
        while (size < alive.length) size *= 2;
        const byes = size - alive.length;
        const next = alive.slice(0, byes), rest = alive.slice(byes), losers = [];
        for (let i = 0; i < rest.length / 2; i++) {
            const [w, l] = play(rest[i], rest[rest.length - 1 - i]);
            next.push(w); losers.push(l);
        }
        next.sort((a, b) => seedIdx(a) - seedIdx(b));
        if (next.length === 1) ru = losers[0];
        else if (next.length === 2) semis = losers.slice().sort((a, b) => seedIdx(a) - seedIdx(b));
        alive = next;
    }
    let third;
    if (semis.length === 2) third = thirdGame ? play(semis[0], semis[1])[0] : semis[0];
    else if (semis.length === 1) third = semis[0];
    return { champ: alive[0], ru, third };
}

// "2027-05-08" or "2027-05-08 19:00" on a Central time clock, as a timestamp (a date alone counts as noon)
function centralTime(text) {
    const m = String(text || '').trim().match(/^(\d{4})-(\d\d?)-(\d\d?)(?:[ T](\d\d?):(\d\d))?$/);
    if (!m) return null;
    const wall = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] ?? 12), +(m[5] ?? 0));
    const shown = Date.parse(new Date(wall).toLocaleString('sv-SE', { timeZone: 'America/Chicago' }).replace(' ', 'T') + 'Z');
    return wall + (wall - shown);
}

// Whole days from now until a moment, both on the Central time calendar (0 = today, negative = past)
function daysUntil(ts, now = Date.now()) {
    const day = t => Date.parse(new Date(t).toLocaleDateString('sv-SE', { timeZone: 'America/Chicago' })) / 86400000;
    return day(ts) - day(now);
}

// First day of the NFL Draft ('draft') or the NFL season ('kickoff') in a year: { ts, expected, city }. Dates come from
// NFL_DATES in config.js; otherwise the usual ones: the Thursday between April 23 and 29, and the Thursday after Labor Day.
function nflDate(year, what) {
    const known = NFL_DATES[year] || {};
    if (known[what]) return { ts: centralTime(known[what]), expected: false, city: what === 'draft' ? known.city || '' : '' };
    const first = (month, from, weekday) => { let d = from; while (new Date(Date.UTC(year, month, d)).getUTCDay() !== weekday) d++; return d; };
    const day = what === 'draft' ? `04-${first(3, 23, 4)}` : `09-${String(first(8, 1, 1) + 3).padStart(2, '0')}`;
    return { ts: centralTime(`${year}-${day}`), expected: true, city: '' };
}

// How much every team's value moved between two saved days: [{ league, owner, then, now, diff, pct }], biggest gain
// (as a share of what the team was worth) first. days: value_history.json's "days"
function valueMovers(days, from, to, leagues) {
    const total = (day, league, owner) => { const v = ((days[day] || {})[league] || {})[owner]; return v ? v[0] + v[1] : 0; };
    return leagues.flatMap(league => Object.keys((days[to] || {})[league] || {}).map(owner => {
        const then = total(from, league, owner), now = total(to, league, owner);
        return { league, owner, then, now, diff: now - then, pct: then ? (now - then) / then : 0 };
    })).filter(m => m.then > 0 && m.now > 0).sort((a, b) => b.pct - a.pct);
}

// A small seeded random number generator (mulberry32): the same seed always gives the same numbers from 0 to 1
function seededRandom(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Playoff and title odds of every team after each week of a season, using only what was known at that point: the
// scores so far, the schedule still to come and, once it's set, the real bracket. The random numbers are drawn once
// and shared by every week, so a team's odds only move when results moved them, and never change on a reload.
//   n: how many teams (they are numbered 0 to n-1); spots: playoff spots; median: the league median is a second game
//   regular: the whole regular season, [{ week, a, b, sa, sb, done }]
//   later: finished postseason games, [{ week, a, b, sa, sb }], which only feed the scoring averages
//   field: the playoff teams in seed order, or null while the regular season is still going
//   rounds: [{ week, pairs: [[a, b]], out: [teams knocked out] }], with out empty for a round still to be played
// Returns [{ week, playoff: [odds], title: [odds] }], from week 0 (before the season, everyone equal) on.
function titleRaceOdds({ n, spots, median, regular, later = [], field = null, rounds = [] }, sims = RACE_SIMS) {
    const ROUNDS = 5, perTeam = n * (1 + ROUNDS);
    const schedule = [...regular].sort((x, y) => y.week - x.week); // last week first, so a game keeps its random numbers
    const per = perTeam + 2 * schedule.length;
    const z = new Float32Array(sims * per + 1), random = seededRandom(20150910);
    for (let i = 0; i < sims * per; i += 2) {
        const r = Math.sqrt(-2 * Math.log(1 - random())), angle = 2 * Math.PI * random();
        z[i] = r * Math.cos(angle);
        z[i + 1] = r * Math.sin(angle);
    }

    // What has really happened so far
    const wins = new Float64Array(n), pf = new Float64Array(n), scores = Array.from({ length: n }, () => []), all = [];
    const mean = new Float64Array(n), sd = new Float64Array(n), se = new Float64Array(n), strength = new Float64Array(n);
    const learn = games => {
        games.forEach(g => { scores[g.a].push(g.sa); scores[g.b].push(g.sb); all.push(g.sa, g.sb); });
        scores.forEach((list, i) => { const m = scoreModel({ scores: list }, all); mean[i] = m.mean; sd[i] = m.sd; se[i] = m.se; });
    };
    const record = games => {
        games.forEach(g => {
            pf[g.a] += g.sa; pf[g.b] += g.sb;
            if (g.sa > g.sb) wins[g.a]++; else if (g.sb > g.sa) wins[g.b]++; else { wins[g.a] += 0.5; wins[g.b] += 0.5; }
        });
        if (median) medianResults(games.flatMap(g => [[g.a, g.sa], [g.b, g.sb]])).forEach(([i, res]) => { wins[i] += res === 'w' ? 1 : res === 't' ? 0.5 : 0; });
    };
    const drawStrength = at => { for (let i = 0; i < n; i++) strength[i] = mean[i] + se[i] * z[at + i]; };

    // Plays the bracket out from the first `left` teams of `live` (still in it, in seed order), starting in round r.
    // pairs: that round's real games, when they are known; otherwise the best seeds left get any byes and the rest
    // pair best against worst. Returns the champion. (Plain loops here: this runs tens of thousands of times.)
    const live = new Int32Array(n), lost = new Uint8Array(n);
    const playGame = (a, b, draw) => { lost[strength[a] + sd[a] * z[draw + a] >= strength[b] + sd[b] * z[draw + b] ? b : a] = 1; };
    const playOut = (left, pairs, r, at) => {
        for (; left > 1; r++, pairs = null) {
            const draw = at + n * (1 + Math.min(r, ROUNDS - 1));
            if (pairs && pairs.length) pairs.forEach(([a, b]) => playGame(a, b, draw));
            else {
                let size = 1;
                while (size < left) size *= 2;
                for (let i = size - left, j = left - 1; i < j; i++, j--) playGame(live[i], live[j], draw);
            }
            let still = 0;
            for (let i = 0; i < left; i++) {
                const t = live[i];
                if (lost[t]) lost[t] = 0; else live[still++] = t;
            }
            left = still;
        }
        return live[0];
    };

    const home = Int32Array.from(schedule, g => g.a), away = Int32Array.from(schedule, g => g.b), weekOf = Int32Array.from(schedule, g => g.week);
    const simWins = new Float64Array(n), simPf = new Float64Array(n), order = new Int32Array(n);
    // One simulated week of the league median: everyone above it gets a win
    const wkTeams = new Int32Array(2 * schedule.length), wkScores = new Float64Array(2 * schedule.length);
    const medianWeek = k => {
        const sorted = wkScores.slice(0, k).sort(), med = k % 2 ? sorted[(k - 1) / 2] : (sorted[k / 2 - 1] + sorted[k / 2]) / 2;
        for (let i = 0; i < k; i++) simWins[wkTeams[i]] += wkScores[i] > med ? 1 : wkScores[i] === med ? 0.5 : 0;
    };
    // Odds after `week`, with the rest of the regular season still to play
    const midSeason = week => {
        const playoff = new Array(n).fill(0), title = new Array(n).fill(0);
        const left = schedule.filter(g => g.week > week).length;
        for (let s = 0; s < sims; s++) {
            const at = s * per;
            drawStrength(at);
            simWins.set(wins); simPf.set(pf);
            for (let k = 0, inWeek = 0; k < left; k++) {
                const a = home[k], b = away[k], draw = at + perTeam + 2 * k;
                const sa = strength[a] + sd[a] * z[draw], sb = strength[b] + sd[b] * z[draw + 1];
                simPf[a] += sa; simPf[b] += sb;
                simWins[sa > sb ? a : b]++;
                if (!median) continue;
                wkTeams[inWeek] = a; wkScores[inWeek++] = sa;
                wkTeams[inWeek] = b; wkScores[inWeek++] = sb;
                if (k + 1 === left || weekOf[k + 1] !== weekOf[k]) { medianWeek(inWeek); inWeek = 0; }
            }
            // Standings: record, then points for
            for (let i = 0; i < n; i++) {
                let j = i;
                for (; j > 0; j--) {
                    const t = order[j - 1];
                    if (simWins[t] > simWins[i] || (simWins[t] === simWins[i] && simPf[t] >= simPf[i])) break;
                    order[j] = t;
                }
                order[j] = i;
            }
            for (let i = 0; i < spots; i++) { live[i] = order[i]; playoff[order[i]]++; }
            title[playOut(spots, null, 0, at)]++;
        }
        return { week, playoff: playoff.map(x => x / sims), title: title.map(x => x / sims) };
    };
    // Odds once the field is set, with `alive` left and round r next
    const inBracket = (week, alive, r) => {
        const title = new Array(n).fill(0);
        for (let s = 0; s < sims; s++) {
            drawStrength(s * per);
            live.set(alive);
            title[playOut(alive.length, rounds[r] && rounds[r].pairs, r, s * per)]++;
        }
        return { week, playoff: title.map((_, i) => field.includes(i) ? 1 : 0), title: title.map(x => x / sims) };
    };

    const out = [{ week: 0, playoff: new Array(n).fill(Math.min(1, spots / n)), title: new Array(n).fill(1 / n) }];
    const weeks = [...new Set(regular.map(g => g.week))].sort((x, y) => x - y);
    for (const week of weeks) {
        const games = regular.filter(g => g.week === week);
        if (games.some(g => !g.done)) break;
        const real = games.filter(g => g.sa || g.sb); // 0-0: neither side played, and no league counts it
        record(real);
        learn(real);
        const over = week === weeks[weeks.length - 1];
        if (!over) out.push(midSeason(week));
        else if (field) out.push(inBracket(week, [...field], 0));
    }
    if (!field) return out;
    let alive = [...field];
    rounds.forEach((round, r) => {
        if (!round.out.length) return;
        learn(later.filter(g => g.week === round.week && (g.sa || g.sb)));
        alive = alive.filter(t => !round.out.includes(t));
        out.push(inBracket(round.week, alive, r + 1));
    });
    return out;
}

// order: teams in regular-season standings order (best first); fin: { champ, ru, third }.
// Returns teams in draft order (first pick first). Podium teams that aren't known yet are skipped.
function rookieDraftOrder(order, fin, rule) {
    const podium = (rule === 'standings' ? [] : rule === 'finals' ? [fin.ru, fin.champ] : [fin.third, fin.ru, fin.champ])
        .filter(t => t !== undefined && t !== null);
    const rest = order.filter(t => !podium.includes(t)).reverse();
    return rest.concat(podium);
}

function pct(p) {
    if (p === null || p === undefined) return '—';
    if (p >= 0.9995) return '100%';
    if (p > 0 && p < 0.005) return '<1%';
    if (p < 1 && p > 0.995) return '>99%';
    return `${Math.round(p * 100)}%`;
}

function ordinalSuffix(n) {
    const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// Small formatting/sort helpers (moved from app.js)
const pct1 = x => `${(x * 100).toFixed(1)}%`;
const seasonSort = (a, b) => b - a;
// 1 trade, 2 trades. many: for words that don't just take an s ("finishes")
const plural = (n, word, many = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : many}`;
