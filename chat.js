// chat.js: league chatbot (chat UI, chatStore/chatFetchJson/chatFormat helpers, static summary and live context builders, chat endpoint calls)
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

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
        ? 'ml-8 rounded-xl bg-accent-strong px-3.5 py-2.5 text-on-accent'
        : 'mr-4 rounded-xl border border-line bg-well px-3.5 py-2.5 text-slate-200';
    el.innerHTML = role === 'user' ? chatEscape(text).replace(/\n/g, '<br>') : chatFormat(text);
    box.appendChild(el);
    showChatBubble(el);
    return el;
}

// Scrolls to the newest message. It starts at its first line when it's longer than the window
function showChatBubble(el) {
    const box = el.parentElement;
    box.scrollTop = el.offsetTop - box.offsetTop - 16;
}

let releaseChatBack = null; // Android's back button closes the chat
let chatOpener = null;      // the button that opened it gets the focus back
function toggleChat() {
    const panel = document.getElementById('chat-panel'), opening = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !opening);
    panel.classList.toggle('flex', opening);
    document.getElementById('chat-backdrop').hidden = !opening;
    if (!opening) {
        releaseChatBack();
        if (chatOpener) chatOpener.focus({ preventScroll: true });
        return;
    }
    chatOpener = document.activeElement;
    releaseChatBack = closeOnBack(toggleChat);
    if (!chatOpenedOnce) { chatOpenedOnce = true; initChatUi(); }
    fitChatPanel();
    // On a phone the keyboard would cover the suggested questions, so it waits until someone picks the field
    document.getElementById(matchMedia('(pointer: coarse)').matches ? 'chat-title' : 'chat-input').focus();
}

// The chat stays above an on-screen keyboard. On a phone it's a sheet that covers most of the screen
function fitChatPanel() {
    const panel = document.getElementById('chat-panel'), view = window.visualViewport;
    if (!view) return;
    const keyboard = Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)), phone = window.innerWidth < 640;
    panel.style.bottom = phone || keyboard ? `${keyboard}px` : '';
    panel.style.height = phone ? `${Math.round(view.height * 0.94)}px` : '';
    panel.style.maxHeight = !phone && keyboard ? `${Math.round(view.height)}px` : '';
}

function initChatUi() {
    const sel = document.getElementById('chat-who');
    const src = document.getElementById('h2h-mgr-1');
    sel.innerHTML = '<option value="">Pick your name</option>';
    if (src) Array.from(src.options).forEach(o => sel.appendChild(new Option(o.value, o.value)));
    sel.value = chatStore('chatWho') || '';
    sel.onchange = () => {
        setMyName(sel.value);
        if (renderedTabs.has('home')) renderHomeYou(); // it's about the same person
    };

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
    document.getElementById('chat-messages').insertAdjacentHTML('beforeend', `<div id="chat-chips" class="flex flex-wrap gap-2">${chips.map(c =>
        `<button type="button" onclick="sendChat(this.innerText)" class="rounded-full border border-line bg-raised px-3 py-2 text-left text-[0.8125rem] leading-snug text-slate-200 transition-colors hover:border-slate-500 hover:text-white">${c}</button>`
    ).join('')}</div>`);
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
    const lines = [`Rule for all of the leagues: ${consolationRule()} A team's bye week doesn't count either. All of that is left out of every record, head-to-head, streak and award below.`];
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
        if (isHistoryOnly(p.name)) lines.push(`Reality Sports Online league: only scores, standings and trades here, with scores through ${leagueProfile(p.name)['Results Through']}. No rosters or live scores. Players have contracts: a trade lists each player's salary that season and the last year of the contract.`);
        if (current.length) lines.push('Current records: ' + current.join('; '));
        // The JSON is not in date order, so sort before picking the newest
        const recent = trades.sort((a, b) => tradeTimestamp(b) - tradeTimestamp(a)).slice(0, 8)
            .map(r => `${r[1]}: ${chatTradeText(r, p.name)}`);
        if (recent.length) lines.push(`Recent trades (newest first; drafted picks show the player taken; Deal = fair on the trade date${isHistoryOnly(p.name) ? ', counting the contracts (a cheap star is worth the most, a bad contract counts against you)' : ', Outcome = how it played out, "so far" while its window is open'}, letters per side as in the Trade Log):\n${recent.join('\n')}`);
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
    const lines = ['## All-time head-to-head (every league combined, playoffs included, consolation games left out)',
        'Each line is the first manager\'s record against each opponent, so flip it for the other side. "PO" = playoff games (also counted in the total). "last" = season they last met.'];
    owners.forEach(o => {
        lines.push(`${o}: ` + byOwner[o].sort((x, y) => (y.w + y.l + y.t) - (x.w + x.l + x.t)).map(p =>
            `vs ${p.b} ${p.w}-${p.l}${p.t ? '-' + p.t : ''}${p.pw + p.pl ? ` (PO ${p.pw}-${p.pl})` : ''} last ${p.last.season}${p.leagues.size > 1 ? ` [${p.leagues.size} leagues]` : ''}`).join('; '));
    });
    return lines;
}

// Award winners from the award pages, good and bad: career (all leagues and per league),
// every season's annual awards, and this season's weekly awards. Labels are short and
// explained once, to keep the context small.
function chatAwardLines() {
    const fmt = (e, n, withDetail) => e.slice(0, n).map(x => `${x.name} ${x.value}${withDetail && x.detail ? ` (${x.detail})` : ''}`).join(' | ');
    const pick = (A, defs, n) => defs.map(([k, label, withDetail]) => A[k] && A[k].length ? `${label}: ${fmt(A[k], n, withDetail)}` : null).filter(Boolean);
    const career = [['elo', 'Elo'], ['rings', 'Ring Rate', true], ['ice', 'Ice Veins'], ['allplay', 'All-Play'],
        ['sackos', 'Sacko Collector', true], ['cursed', 'Cursed Career'], ['iron', 'Iron Man'], ['shark', 'Trade Shark', true], ['hof', 'HOF Coach']];
    const annual = [['fraud', 'Fraud', true], ['cursed', 'Cursed'], ['improved', 'Improved', true],
        ['average', 'Mr. Average'], ['baron', 'Trade Baron', true], ['coach', 'Coach'], ['mvp', 'MVP', true], ['wizard', 'Waiver Wizard', true], ['spender', 'Big Spender']];
    const weekly = [['belt', 'Belt', true], ['toilet', 'Toilet', true], ['robbed', 'Robbed', true], ['lucky', 'Lucky', true],
        ['upset', 'Upset'], ['army', 'Army', true], ['blunder', 'Blunder', true], ['hero', 'Waiver Hero', true]];

    const hub = buildHubData();
    const leagues = [...new Set(Object.values(hub.seasons).map(s => s.league))].sort();
    const lines = ['## Awards (same as on the site\'s Weekly Awards and Annual Awards pages; the bad ones count too)',
        'Career: Elo = current all-time Elo rating; Ring Rate = titles per finished season; Ice Veins = playoff win% minus regular-season win%; All-Play = win% vs every team every week; Sacko Collector = most last places; Cursed Career = most points against; Iron Man = most seasons; Trade Shark = best average outcome-grade margin on finished trades (negative = got fleeced; deal margin breaks ties); HOF Coach = best career Lineup IQ (actual / best possible points).',
        'Season: Fraud = #1 seed that lost its first playoff game; Cursed = most points against; Improved = biggest jump in win%; Mr. Average = closest to .500 and median points; Trade Baron = most trades (with how many of them they won); Coach = best Lineup IQ; MVP = most starting points by one player for one team; Waiver Wizard = most starting points from pickups; Big Spender = most FAAB. Last place is in the season finishes above.',
        'Weekly: Belt = top score; Toilet = lowest score; Robbed = 2nd-best score and still lost; Lucky = won with one of the lowest scores; Upset = beat a team averaging more; Army = biggest share of a team score from one player; Blunder = lost, but the best lineup on the bench would have won; Waiver Hero = best game from a pickup.',
        '### Career, all leagues (top 3)', ...pick(careerAwards('ALL'), career, 3)];
    // Overall Best Coach and Regular Season Coach: one winner per season across every league (coaches in 3+ leagues)
    const coachSeasons = [...new Set(Object.values(hub.seasons).map(s => s.season))].filter(Boolean).sort((a, b) => a - b);
    const coachLine = mode => coachSeasons.map(s => overallCoachStandings(s, mode)).filter(x => x.rows.length)
        .map(x => `${x.season}${x.complete ? '' : ' (race so far)'} ${x.rows[0].owner} ${x.rows[0].score.toFixed(1)}${x.rows[1] ? `, 2nd ${x.rows[1].owner} ${x.rows[1].score.toFixed(1)}` : ''}`).join(' | ');
    if (coachSeasons.length) lines.push(
        'Overall Best Coach (one per season across all leagues, coaches in 3+ leagues; Coach Score = average of standings finish, points rank and playoffs per league, +15 per title): ' + coachLine('overall'),
        'Regular Season Coach (same coaches, regular season only: standings finish 60 + points rank 40, averaged over their leagues): ' + coachLine('regular'),
        'Cinderella (one per season across all leagues: the champion from the lowest seed, or lowest standings place in RSO leagues; ties go to the worse record, then fewer points): ' + coachSeasons.map(s => {
            const C = seasonCinderella(s), r = C.rows[0];
            return r ? `${s}${C.complete ? '' : ' (so far)'} ${r.owner} ${cinderellaSeed(r)} ${r.w}-${r.l}${r.t ? '-' + r.t : ''} in ${r.league}` : null;
        }).filter(Boolean).join(' | '));
    leagues.forEach(lg => {
        lines.push(`### ${lg}`, 'Career (top 2): ' + pick(careerAwards(lg), career, 2).join(' || '));
        const seasons = Object.values(hub.seasons).filter(s => s.league === lg && s.season).map(s => s.season).sort((a, b) => a - b);
        seasons.forEach(season => {
            const a = pick(annualAwards(lg, season), annual, 1);
            if (a.length) lines.push(`${season}${seasonOf(lg, season).complete ? '' : ' (in progress)'}: ${a.join(' || ')}`);
        });
        if (isHistoryOnly(lg)) return; // no weekly awards, to keep the context small
        const current = seasons[seasons.length - 1];
        const weeks = [...new Set(hub.games.filter(g => g.league === lg && g.season === current).map(g => g.weekNum))].sort((a, b) => a - b);
        weeks.forEach(w => {
            const a = pick(weeklyAwards(lg, current, w), weekly, 1);
            if (a.length) lines.push(`${current} wk ${w}: ${a.join(' || ')}`);
        });
    });
    return lines;
}

// What a playoff week's game is for, so the bot doesn't talk up a consolation game. '' in the regular season
const chatRound = g => `${matchupRound(g).toLowerCase()}${matchupCounts(g) ? '' : ' that counts for nothing'}`;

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
            const round = chatRound(g);
            lines.push(`  ${g.o1} (${rec(lg, g.o1)}) vs ${g.o2} (${rec(lg, g.o2)})${round ? `, ${round}` : ''}: ${series}${overall}`);
        });
    });
    return lines;
}

// shortTradeItem: moved to utils.js

// Whole trade in one compact line with its deal and outcome grades, so multi-pick trades are never cut off
function chatTradeText(r, leagueName) {
    const sides = hindsightTrade(r[4], leagueName);
    if (!sides.length) return String(r[4] || '');
    const items = sides.map(sd => `${sd.owner} got ${tradeItemTexts(sd.items, r).join(', ') || 'nothing'}`).join(' / ');
    const ts = tradeTimestamp(r);
    return `${items} — ${tradeGradeText({ deal: dealGrade(r, leagueName, ts), outcome: outcomeGrade(r, leagueName, ts) })}`;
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
        const [o1, o2] = groups[id].map(m => ownerByRoster[m.roster_id]), round = chatRound({ league: p.name, season, week, o1, o2 });
        lines.push(`${round ? `[${round}] ` : ''}${sides.join('\n   VS   ')}`);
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
        const round = chatRound(g);
        lines.push(`${round ? `[${round}] ` : ''}${g.o1} ${fmt(a)}   VS   ${g.o2} ${fmt(b)}${odds}`);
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
        addChatBubble('bot', "I'm not connected yet. My address goes into CHAT_ENDPOINT in config.js.");
        return;
    }

    chatBusy = true;
    input.value = '';
    const chips = document.getElementById('chat-chips');
    if (chips) chips.remove();
    addChatBubble('user', text);
    chatHistory.push({ role: 'user', content: text });
    const pending = addChatBubble('bot', 'Pulling up the receipts…');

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
        // fetch throws a TypeError when nobody answers, with a different text in every browser
        pending.innerHTML = chatFormat(e instanceof TypeError ? "I can't be reached right now. Check your connection, then ask again." : `That didn't work: ${e.message}`);
        chatHistory.pop(); // let them retry the same question
    } finally {
        chatBusy = false;
        showChatBubble(pending);
    }
}
