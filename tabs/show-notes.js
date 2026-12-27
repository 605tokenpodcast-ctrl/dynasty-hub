// tabs/show-notes.js: Podcast show notes (one-button talking points per league plus an around-the-hub segment).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- PODCAST SHOW NOTES ---
// PODCAST_SKIP: moved to config.js
let showNotesStore = [];   // plain text per section, for the copy buttons
let showNotesToken = 0;    // a newer render cancels Gazette lookups from an older one

function podcastLeagues() {
    return Object.keys(globalMasterData).filter(k => Array.isArray(globalMasterData[k]))
        .filter(l => !PODCAST_SKIP.test(l) && !leagueRules(l).exclude_from_podcast && !isAwardExcluded(l))
        .sort((a, b) => a.localeCompare(b));
}

// Newest season with games in the podcast leagues, and its weeks with final scores
function showNotesSeason() {
    const lg = new Set(podcastLeagues());
    return buildHubData().games.reduce((mx, g) => (lg.has(g.league) && g.season > mx ? g.season : mx), 0);
}
function showNotesWeeks(season) {
    const lg = new Set(podcastLeagues());
    return [...new Set(buildHubData().games.filter(g => lg.has(g.league) && g.season === season).map(g => g.weekNum))].sort((a, b) => a - b);
}

const notesPts = n => Number(n || 0).toFixed(2);

// The leagues without notes for a week. RSO scores are added by hand on Tuesdays, so there a week can still be missing
function notesQuiet(leagues, season, week) {
    const late = leagues.filter(l => isHistoryOnly(l) && !buildHubData().games.some(g => g.league === l && g.season === season && g.weekNum >= week));
    const none = leagues.filter(l => !week || !late.includes(l));
    return [none.length && `nothing new: ${none.join(', ')}`, week && late.length && `Week ${week} scores not in yet: ${late.join(', ')}`].filter(Boolean).join('; ');
}

// Power rankings through a week, with the move from the week before (null when there's no week before)
function notesPower(league, season, week, ctx) {
    if (!ctx.values[league]) {
        const v = {};
        collectValueTeams(league).forEach(t => { v[t.owner] = (v[t.owner] || 0) + t.totalValue; });
        ctx.values[league] = v;
    }
    const now = computeWeeklyPower(league, String(season), week, ctx.values[league]);
    if (!now) return null;
    const prevWeek = now.weeks.length > 1 ? now.weeks[now.weeks.length - 2] : 0;
    const prev = prevWeek ? computeWeeklyPower(league, String(season), prevWeek, ctx.values[league]) : null;
    const prevRank = {};
    if (prev) prev.rows.forEach(r => { prevRank[r.owner] = r.rank; });
    now.rows.forEach(r => { r.move = prevRank[r.owner] ? prevRank[r.owner] - r.rank : null; });
    return now;
}

// notesStreaks: moved to utils.js

function leagueShowNotes(league, season, week, ctx) {
    const hub = buildHubData();
    const lines = [];
    const seasonGames = hub.games.filter(g => g.league === league && g.season === season);
    const games = seasonGames.filter(g => g.weekNum === week);
    const latest = Math.max(0, ...seasonGames.map(g => g.weekNum));
    const isLatest = week === latest;
    const poStart = playoffStartWeek(league, season);
    const inPlayoffs = week >= poStart;
    const power = !inPlayoffs && games.length ? notesPower(league, season, week, ctx) : null;
    const rankOf = {};
    if (power) power.rows.forEach(r => { rankOf[r.owner] = r; });
    const rec = o => rankOf[o] ? fmtRecord(rankOf[o]) : '';

    if (games.length && inPlayoffs) {
        const st = seasonOf(league, season);
        const field = st ? st.bracket.field : [], seed = o => field.includes(o) ? `#${field.indexOf(o) + 1} ` : '';
        const po = games.filter(g => g.playoffCounts);
        const champ = st && st.champ && week === Math.max(...(st.playoffGames || []).map(g => g.weekNum));
        po.forEach(g => {
            const [w, l, sw, sl] = g.s1 >= g.s2 ? [g.t1, g.t2, g.s1, g.s2] : [g.t2, g.t1, g.s2, g.s1];
            const isFinalGame = champ && [w, l].includes(st.champ) && [w, l].includes(st.runner);
            const round = st && st.bracket.rounds.find(r => r.games.includes(g)); // none for a 3rd place game
            lines.push(`${isFinalGame ? '🏆 Championship' : '🎟️ Playoffs'}: ${seed(w)}${w} ${sw === sl
                ? `and ${seed(l)}${l} tied at ${notesPts(sw)}.${round ? ` ${round.out.includes(w) ? l : w} moved on.` : ''}`
                : `beat ${seed(l)}${l}, ${notesPts(sw)} to ${notesPts(sl)}.`}`);
        });
        if (champ) lines.push(`👑 ${st.champ} wins the ${season} title. ${st.sacko ? `${st.sacko} takes the Sacko.` : ''}`.trim());
    }

    if (games.length && !inPlayoffs) {
        // A team under 20 points is abandoned or a data gap: left out of the low score and margins
        const real = games.filter(g => g.s1 >= 20 && g.s2 >= 20);
        const ghosts = new Set(games.flatMap(g => [[g.t1, g.s1], [g.t2, g.s2]]).filter(([, sc]) => sc < 20).map(([o]) => o));
        const sides = games.flatMap(g => [
            { o: g.t1, s: g.s1, opp: g.t2, os: g.s2 }, { o: g.t2, s: g.s2, opp: g.t1, os: g.s1 }]).sort((a, b) => b.s - a.s);
        const realSides = sides.filter(x => x.s >= 20);
        const hi = sides[0], lo = realSides[realSides.length - 1];
        lines.push(`🥊 Top score: ${hi.o} put up ${notesPts(hi.s)} and ${hi.s > hi.os ? 'beat' : 'still lost to'} ${hi.opp} (${notesPts(hi.os)}).`);
        if (lo && lo !== hi && sides.length >= 4) lines.push(`🚽 Low score: ${lo.o} managed ${notesPts(lo.s)} and ${lo.s > lo.os ? 'somehow beat' : 'lost to'} ${lo.opp} (${notesPts(lo.os)}).`);
        const byMargin = [...real].sort((a, b) => Math.abs(a.s1 - a.s2) - Math.abs(b.s1 - b.s2));
        const winLose = g => g.s1 >= g.s2 ? [g.t1, g.t2, g.s1, g.s2] : [g.t2, g.t1, g.s2, g.s1];
        const close = byMargin[0];
        if (close && Math.abs(close.s1 - close.s2) < 10) {
            const [w, l, sw, sl] = winLose(close);
            lines.push(`😬 Closest game: ${w} ${sw === sl ? `and ${l} tied at ${notesPts(sw)}.` : `edged ${l} ${notesPts(sw)} to ${notesPts(sl)}, a ${(sw - sl).toFixed(2)}-point margin.`}`);
        }
        const blow = byMargin[byMargin.length - 1];
        if (blow && blow !== close && Math.abs(blow.s1 - blow.s2) >= 30) {
            const [w, l, sw, sl] = winLose(blow);
            lines.push(`🚜 Blowout: ${w} ran over ${l} by ${(sw - sl).toFixed(2)} (${notesPts(sw)} to ${notesPts(sl)}).`);
        }
        const A = weeklyAwards(league, season, week);
        const top = k => A[k] && A[k][0];
        if (top('upset')) lines.push(`😱 Upset of the week: ${top('upset').name}, who came in averaging ${parseFloat(top('upset').value).toFixed(1)} more points a week.`);
        if (top('robbed') && top('robbed').name !== hi.o) lines.push(`🥷 Robbed: ${top('robbed').name} had the second-best score of the week and still lost.`);
        if (top('blunder')) lines.push(`🤡 Lineup blunder: ${top('blunder').name}. ${top('blunder').detail}.`);
        if (top('hero')) lines.push(`🎣 Waiver hero: ${top('hero').name} got ${parseFloat(top('hero').value).toFixed(2)} points from ${top('hero').detail}.`);
        if (top('army') && !ghosts.has(top('army').name) && parseFloat(top('army').value) >= 30 && parseFloat(top('army').value) < 100) lines.push(`💪 One-man army: ${top('army').name}. ${top('army').detail}.`);
    }

    if (power) {
        const r = power.rows;
        lines.push(`📈 Power rankings: ${r.slice(0, 3).map(x => `${x.rank}. ${x.owner} (${fmtRecord(x)})`).join(', ')}. Bottom: ${r[r.length - 1].owner} (${fmtRecord(r[r.length - 1])}).`);
        const moved = r.filter(x => x.move !== null);
        const up = moved.filter(x => x.move >= 2).sort((a, b) => b.move - a.move)[0];
        const down = moved.filter(x => x.move <= -2).sort((a, b) => a.move - b.move)[0];
        if (up || down) lines.push(`↕️ ${[up && `Riser: ${up.owner} up ${up.move} to #${up.rank}`, down && `Faller: ${down.owner} down ${-down.move} to #${down.rank}`].filter(Boolean).join('. ')}.`);
        const streaks = notesStreaks(seasonGames.filter(g => g.weekNum <= week && g.weekNum < poStart));
        const hot = Object.entries(streaks).filter(([, s]) => s.kind === 'W' && s.n >= 3).sort((a, b) => b[1].n - a[1].n)[0];
        const cold = Object.entries(streaks).filter(([, s]) => s.kind === 'L' && s.n >= 3).sort((a, b) => b[1].n - a[1].n)[0];
        if (hot || cold) lines.push(`🔥 Streaks: ${[hot && `${hot[0]} has won ${hot[1].n} straight`, cold && `${cold[0]} has lost ${cold[1].n} straight`].filter(Boolean).join(', ')}.`);
    }

    // Playoff race: only for the newest week, while regular-season games are left
    if (isLatest && !inPlayoffs && ctx.season === season) {
        const left = matchupGames.filter(g => g.league === league && g.season === String(season) && !isFinal(g) && g.week < poStart);
        if (left.length) {
            try {
                const sim = simulateLeague(league);
                const weeksLeft = new Set(left.map(g => g.week)).size;
                const locks = sim.rows.filter(x => x.playoff >= 0.99).map(x => x.owner);
                const bubble = sim.rows.filter(x => x.playoff > 0.1 && x.playoff < 0.9)
                    .sort((a, b) => Math.abs(a.playoff - 0.5) - Math.abs(b.playoff - 0.5)).slice(0, 5).sort((a, b) => b.playoff - a.playoff);
                const outs = sim.rows.filter(x => x.playoff <= 0.01).map(x => x.owner);
                const parts = [];
                if (locks.length) parts.push(`Basically in: ${nameList(locks)}`);
                if (bubble.length) parts.push(`On the bubble: ${bubble.map(x => `${x.owner} ${pct(x.playoff)}`).join(', ')}`);
                if (outs.length) parts.push(`Done: ${nameList(outs)}`);
                if (parts.length) lines.push(`🎲 Playoff race (${sim.cfg.teams} spots, ${weeksLeft} week${weeksLeft === 1 ? '' : 's'} left): ${parts.join('. ')}.`);
                [...bubble].sort((a, b) => Math.abs(a.playoff - 0.5) - Math.abs(b.playoff - 0.5)).filter(x => x.scenario).slice(0, 2).forEach(x => lines.push(`   ${x.owner}: ${x.scenario}`));
            } catch (e) { /* odds are a bonus */ }
        }
    }

    if (isLatest && ctx.season === season) {
        recordWatchItems(hub.games.filter(g => g.league === league), season).slice(0, 3)
            .forEach(it => lines.push(`${it.icon} ${it.status === 'broken' ? 'New record this season' : 'Record watch'}, ${it.title.toLowerCase()}: ${it.text}`));
    }

    // Trades made since the week's games (or during it)
    hub.trades.filter(t => t.league === league && t.season === season && (t.weekNum === week || t.weekNum === week + 1))
        .sort((a, b) => b.ts - a.ts).slice(0, 3).forEach(t => lines.push(showNotesTradeLine(t)));

    // Next week's game to watch (best combined power score) and a rivalry game, no consolation games
    const next = matchupGames.filter(g => g.league === league && g.season === String(season) && g.week === week + 1 && !isFinal(g) && g.o1 && g.o2 && matchupCounts(g));
    // The next round isn't known: the teams that were left after this week
    if (games.length && inPlayoffs && !next.length) {
        const { field, rounds } = seasonOf(league, season).bracket, out = rounds.filter(r => r.week <= week).flatMap(r => r.out);
        const alive = field.filter(o => !out.includes(o));
        if (alive.length > 1) lines.push(`🎟️ Still alive: ${nameList(alive)}.`);
    }
    if (next.length) {
        const score = o => rankOf[o] ? rankOf[o].score : 0;
        const marquee = [...next].sort((a, b) => (score(b.o1) + score(b.o2)) - (score(a.o1) + score(a.o2)))[0];
        const series = g => {
            const h = headToHead(g.o1, g.o2, league);
            const n = h.w + h.l + h.t;
            if (!n) return { n, text: 'Their first meeting in this league.' };
            const lead = h.w === h.l ? `The series is tied ${fmtRecord(h)}` : h.w > h.l ? `${g.o1} leads the series ${fmtRecord(h)}` : `${g.o2} leads the series ${fmtRecord({ w: h.l, l: h.w, t: h.t })}`;
            return { n, text: `${lead}.` };
        };
        const label = o => `${o}${rankOf[o] ? ` (${rec(o)}, #${rankOf[o].rank})` : ''}`;
        lines.push(`🍿 Game to watch in Week ${week + 1}: ${label(marquee.o1)} vs ${label(marquee.o2)}. ${series(marquee).text}`);
        const rivalry = next.filter(g => g !== marquee).map(g => ({ g, s: series(g) })).sort((a, b) => b.s.n - a.s.n)[0];
        if (rivalry && rivalry.s.n >= 6) lines.push(`⚔️ Rivalry game: ${rivalry.g.o1} vs ${rivalry.g.o2}, meeting number ${rivalry.s.n + 1}. ${rivalry.s.text}`);
    }
    return lines;
}

// Cross-league segment: best and worst of the week anywhere, managers playing in several leagues
function hubShowNotes(leagues, season, week) {
    const set = new Set(leagues);
    const hub = buildHubData();
    const games = hub.games.filter(g => set.has(g.league) && g.season === season && g.weekNum === week);
    if (!games.length) return [];
    const lines = [];
    const sides = games.flatMap(g => [
        { o: g.t1, s: g.s1, os: g.s2, lg: g.league }, { o: g.t2, s: g.s2, os: g.s1, lg: g.league }]).sort((a, b) => b.s - a.s);
    const realSides = sides.filter(x => x.s >= 20); // under 20 = abandoned team or a data gap
    const hi = sides[0], lo = realSides[realSides.length - 1];
    lines.push(`🔥 Highest score anywhere: ${hi.o}, ${notesPts(hi.s)} in ${hi.lg}.`);
    if (lo) lines.push(`🧊 Lowest score anywhere: ${lo.o}, ${notesPts(lo.s)} in ${lo.lg}.`);
    const close = games.filter(g => g.s1 >= 20 && g.s2 >= 20).sort((a, b) => Math.abs(a.s1 - a.s2) - Math.abs(b.s1 - b.s2))[0];
    if (close) {
        const [w, l] = close.s1 >= close.s2 ? [close.t1, close.t2] : [close.t2, close.t1], gap = Math.abs(close.s1 - close.s2);
        lines.push(`😬 Closest finish anywhere: ${w} ${gap ? `over ${l} by ${gap.toFixed(2)}` : `and ${l} tied at ${notesPts(close.s1)}`} in ${close.league}.`);
    }
    // Managers with games in two or more leagues this week
    const multi = {};
    sides.forEach(x => {
        const m = multi[x.o] = multi[x.o] || { w: 0, l: 0, t: 0, leagues: [] };
        if (x.s > x.os) m.w++; else if (x.s < x.os) m.l++; else m.t++;
        m.leagues.push(x.lg);
    });
    const many = Object.entries(multi).filter(([, m]) => m.leagues.length >= 2);
    const sweeps = many.filter(([, m]) => !m.l && !m.t).sort((a, b) => b[1].w - a[1].w).slice(0, 3);
    const swept = many.filter(([, m]) => !m.w && !m.t).sort((a, b) => b[1].l - a[1].l).slice(0, 3);
    if (sweeps.length) lines.push(`🧹 Perfect week: ${sweeps.map(([o, m]) => `${o} went ${m.w}-0 (${nameList(m.leagues)})`).join('; ')}.`);
    if (swept.length) lines.push(`💀 Rough week: ${swept.map(([o, m]) => `${o} went 0-${m.l} (${nameList(m.leagues)})`).join('; ')}.`);
    // Season record across every league for managers in 3 or more
    const seasonRec = {};
    hub.games.filter(g => set.has(g.league) && g.season === season && g.weekNum <= week && g.weekNum < playoffStartWeek(g.league, season)).forEach(g => {
        [[g.t1, g.s1, g.s2], [g.t2, g.s2, g.s1]].forEach(([o, my, op]) => {
            const r = seasonRec[o] = seasonRec[o] || { w: 0, l: 0, t: 0, lg: new Set() };
            if (my > op) r.w++; else if (my < op) r.l++; else r.t++;
            r.lg.add(g.league);
        });
    });
    const wide = Object.entries(seasonRec).filter(([, r]) => r.lg.size >= 3).map(([o, r]) => ({ o, r, pct: (r.w + r.t / 2) / Math.max(1, r.w + r.l + r.t) }));
    if (wide.length >= 2) {
        wide.sort((a, b) => b.pct - a.pct);
        const best = wide[0], worst = wide[wide.length - 1];
        lines.push(`🌎 Across all their leagues this season: ${best.o} is ${fmtRecord(best.r)} in ${best.r.lg.size} leagues, the best of anyone in 3 or more. ${worst.o} has the worst at ${fmtRecord(worst.r)} in ${worst.r.lg.size}.`);
    }
    return lines;
}

// One trade line with its deal and outcome grades (n/a when the deal has no history or is redraft). In an RSO league only the deal,
// with the players' contracts
function showNotesTradeLine(t) {
    const sides = t.sides.map(sd => `${sd.owner} gets ${tradeItemTexts(sd.items, t.row).join(', ') || 'nothing'}`);
    return `🔁 Trade${t.date ? ` (${t.date})` : ''}: ${sides.join('; ')}. ${tradeGradeText(hubTradeGrades(t))}`;
}

// No games yet this season: last season's finish and recent trades
function offseasonShowNotes(league) {
    const hub = buildHubData();
    const lines = [];
    const done = Object.values(hub.seasons).filter(s => s.league === league && s.complete).sort((a, b) => b.season - a.season)[0];
    if (done) lines.push(`🏆 ${done.season}: ${done.champ} won it${done.runner ? ` over ${done.runner}` : ''}.${done.sacko ? ` ${done.sacko} took the Sacko.` : ''}`);
    const monthAgo = Date.now() - 30 * 86400000;
    hub.trades.filter(t => t.league === league && t.ts >= monthAgo).sort((a, b) => b.ts - a.ts).slice(0, 3).forEach(t => {
        lines.push(showNotesTradeLine(t));
    });
    return lines;
}

function openShowNotes() {
    if (!Object.keys(globalMasterData).length) return;
    if (!matchupGames) buildMatchupGames();
    const sel = document.getElementById('notes-week');
    const season = showNotesSeason();
    const weeks = showNotesWeeks(season);
    sel.innerHTML = weeks.length
        ? weeks.slice().reverse().map(w => `<option value="${w}">Week ${w}, ${season}</option>`).join('')
        : '<option value="0">Offseason</option>';
    sel.dataset.season = season;
    closePanel();
    document.getElementById('notes-modal').showModal();
    document.getElementById('notes-title').focus({ preventScroll: true }); // not the Close button
    renderShowNotes();
}

function closeShowNotes() {
    document.getElementById('notes-modal').close();
    showNotesToken++;
}

// notesSectionHtml: moved to utils.js

function renderShowNotes() {
    const sel = document.getElementById('notes-week');
    const body = document.getElementById('notes-body');
    const season = parseInt(sel.dataset.season, 10) || 0;
    const week = parseInt(sel.value, 10) || 0;
    const token = ++showNotesToken;
    const leagues = podcastLeagues();
    const ctx = { season: showNotesSeason(), values: {} };
    const sections = [];
    const quiet = [];
    if (week) {
        const around = hubShowNotes(leagues, season, week);
        if (around.length) sections.push({ title: `🌐 Around the Hub, Week ${week}`, lines: around });
        leagues.forEach(lg => {
            let lines = [];
            try { lines = leagueShowNotes(lg, season, week, ctx); } catch (e) { console.warn('show notes', lg, e); }
            if (lines.length) sections.push({ title: lg, league: lg, lines });
            else quiet.push(lg);
        });
    } else {
        leagues.forEach(lg => {
            const lines = offseasonShowNotes(lg);
            if (lines.length) sections.push({ title: lg, league: lg, lines });
            else quiet.push(lg);
        });
    }
    const header = week ? `Show notes: ${season} Week ${week}` : 'Show notes: offseason';
    document.getElementById('notes-sub').innerText = `${leagues.length} leagues${quiet.length ? ` (${notesQuiet(quiet, season, week)})` : ''}. SFB16 is left out.`;
    showNotesStore = sections.map(s => ({ title: s.title, lines: [...s.lines] }));
    showNotesStore.header = header;
    body.innerHTML = sections.length
        ? sections.map((s, i) => notesSectionHtml(i, s.title, s.lines)).join('')
        : emptyNote('Nothing to talk about yet for this week.');
    body.scrollTop = 0; // another week starts at its top

    // The Gazette's lead for the week, added to each league as it arrives
    if (!week) return;
    sections.forEach((s, i) => {
        if (!s.league) return;
        fetchGazette(s.league, season).then(list => {
            if (token !== showNotesToken) return;
            const a = (list || []).find(x => Number(x.week) === week);
            if (!a) return;
            const lead = gazettePlainText(a.text).split('\n').map(x => x.trim()).filter(Boolean)[0] || '';
            if (!lead) return;
            const line = `📰 Gazette headline: ${lead.length > 180 ? lead.slice(0, 177) + '...' : lead}`;
            showNotesStore[i].lines.push(line);
            const ul = document.getElementById(`notes-list-${i}`);
            if (ul) ul.insertAdjacentHTML('beforeend', `<li>${detailHtml(line)}</li>`);
        }).catch(() => {});
    });
}

function showNotesText(idx) {
    const one = s => `${s.title}\n${s.lines.map(l => l.startsWith('   ') ? `   - ${l.trim()}` : `• ${l}`).join('\n')}`;
    if (idx !== undefined) return one(showNotesStore[idx]);
    return `🎙️ ${showNotesStore.header}\n\n${showNotesStore.map(one).join('\n\n')}`;
}

function copyShowNotes(btn, idx) {
    if (showNotesStore.length) copyText(btn, showNotesText(idx));
}

function shareShowNotes(idx) {
    if (showNotesStore.length) shareText(showNotesText(idx));
}
