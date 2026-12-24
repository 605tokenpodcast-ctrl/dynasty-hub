// tabs/season-wrapped.js: Season Wrapped tab (per-manager season recap; no playoff-simulation state).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB: SEASON WRAPPED ---
function initWrapped() {
    const hub = buildHubData();
    const mSel = document.getElementById('wrapped-manager'), sSel = document.getElementById('wrapped-season');
    const owners = [...new Set(hub.games.flatMap(g => [g.t1, g.t2]))].sort((a, b) => a.localeCompare(b));
    const seasons = [...new Set(hub.games.map(g => g.season))].sort((a, b) => b - a);
    mSel.innerHTML = owners.map(o => `<option value="${escHtml(o)}">${escHtml(o)}</option>`).join('');
    sSel.innerHTML = seasons.map(s => `<option value="${s}">${s}</option>`).join('');
    const saved = chatStore('wrappedManager');
    if (saved && owners.includes(saved)) mSel.value = saved;
    else if (owners.includes('Smokers Haven')) mSel.value = 'Smokers Haven';
    renderWrapped();
}

function wrappedData(owner, season) {
    const hub = buildHubData();
    const out = { owner, season, leagues: [], w: 0, l: 0, t: 0, pf: 0, games: 0 };
    // Records and finishes per league
    Object.values(hub.seasons).filter(st => st.season === season && st.teams[owner]).forEach(st => {
        const t = st.teams[owner];
        out.leagues.push({ league: st.league, rec: fmtRecord(t), seed: t.seed, of: st.ranked.length, placement: t.placement || '', champ: st.champ === owner, sacko: st.sacko === owner, complete: st.complete });
        out.w += t.w; out.l += t.l; out.t += t.t; out.pf += t.pf; out.games += t.w + t.l + t.t;
    });
    if (!out.leagues.length) return null;
    out.titles = out.leagues.filter(x => x.champ).length;

    // Weeks: best, worst, lineup calls (no-bench leagues have no lineup calls to make). History-only leagues have
    // no lineups, so their weeks come from the games.
    const mine = hub.lineups.filter(l => l.owner === owner && l.season === season);
    const weeks = [...mine, ...hub.games.filter(g => g.season === season && isHistoryOnly(g.league) && (g.t1 === owner || g.t2 === owner))
        .map(g => ({ league: g.league, week: g.week, score: g.t1 === owner ? g.s1 : g.s2 }))];
    out.best = weeks.reduce((b, l) => (!b || l.score > b.score ? l : b), null);
    out.worst = weeks.filter(l => l.score >= 20).reduce((b, l) => (!b || l.score < b.score ? l : b), null);
    const calls = mine.filter(l => !hasNoBench(l.league));
    const sc = calls.reduce((a, l) => a + l.score, 0), opt = calls.reduce((a, l) => a + l.optimal, 0);
    out.iq = opt ? sc / opt : null;
    out.benchLeft = opt - sc;
    out.blunder = calls.reduce((b, l) => (!b || l.optimal - l.score > b.optimal - b.score ? l : b), null);
    // MVP: most starting points for him this season, all leagues
    const mvp = {};
    mine.forEach(l => l.starters.forEach(p => {
        const k = normalizePlayerName(p.name);
        const m = mvp[k] = mvp[k] || { name: p.name, pos: p.pos, pts: 0, starts: 0 };
        m.pts += p.pts; m.starts++;
    }));
    out.mvp = Object.values(mvp).sort((a, b) => b.pts - a.pts)[0] || null;

    // Luck: wins against all-play expected wins (regular season)
    let expW = 0, realW = 0;
    const byWeek = {};
    hub.games.filter(g => g.season === season && g.weekNum < playoffStartWeek(g.league, g.season)).forEach(g => {
        const k = `${g.league}||${g.weekNum}`;
        (byWeek[k] = byWeek[k] || []).push([g.t1, g.s1, g.t2, g.s2], [g.t2, g.s2, g.t1, g.s1]);
    });
    Object.values(byWeek).forEach(rows => {
        const me = rows.find(r => r[0] === owner);
        if (!me) return;
        const others = rows.filter(r => r[0] !== owner);
        expW += others.filter(r => me[1] > r[1]).length / Math.max(1, others.length) + others.filter(r => me[1] === r[1]).length / Math.max(1, others.length) / 2;
        realW += me[1] > me[3] ? 1 : me[1] === me[3] ? 0.5 : 0;
    });
    out.luck = realW - expW;

    // Rivals this season: who beat him most, who he beat most
    const vs = {};
    hub.games.filter(g => g.season === season && (g.t1 === owner || g.t2 === owner)).forEach(g => {
        const opp = g.t1 === owner ? g.t2 : g.t1, my = g.t1 === owner ? g.s1 : g.s2, th = g.t1 === owner ? g.s2 : g.s1;
        const v = vs[opp] = vs[opp] || { opp, w: 0, l: 0 };
        if (my > th) v.w++; else if (my < th) v.l++;
    });
    const vsList = Object.values(vs);
    out.nemesis = vsList.filter(v => v.l).sort((a, b) => b.l - a.l || a.w - b.w)[0] || null;
    out.victim = vsList.filter(v => v.w).sort((a, b) => b.w - a.w || a.l - b.l)[0] || null;

    // Best pickup and trades
    out.pickup = hub.pickups.filter(p => p.owner === owner && p.season === season).sort((a, b) => b.pts - a.pts)[0] || null;
    const trades = hub.trades.filter(t => t.season === season && t.sides.some(s => s.owner === owner));
    out.trades = trades.length;
    const scored = trades.map(t => {
        const h = tradeHeadlineGrade(hubTradeGrades(t));
        const side = h && h.g.sides.find(s => s.owner === owner);
        if (!side || typeof side.margin !== 'number') return null;
        return { t, h, margin: side.margin, letter: side.letter, others: t.sides.filter(s => s.owner !== owner).map(s => s.owner).join(' & ') };
    }).filter(Boolean);
    const highlights = pickTradeHighlights(scored);
    out.bestTrade = highlights.best;
    out.worstTrade = highlights.worst;
    return out;
}

function renderWrapped() {
    const owner = document.getElementById('wrapped-manager').value;
    const season = parseInt(document.getElementById('wrapped-season').value, 10);
    chatStore('wrappedManager', owner);
    const box = document.getElementById('wrapped-content');
    const d = wrappedData(owner, season);
    if (!d) { box.innerHTML = `<p class="text-sm text-slate-400">${escHtml(owner)} didn't play in ${season}.</p>`; return; }
    const tile = (icon, label, big, sub) => `
        <div class="bg-cardbg border border-slate-700 rounded-xl p-4 space-y-1">
            <p class="text-[11px] uppercase tracking-wider text-slate-400 font-bold">${icon} ${label}</p>
            <p class="text-lg font-extrabold text-white leading-tight">${big}</p>
            ${sub ? `<p class="text-xs text-slate-400">${sub}</p>` : ''}
        </div>`;
    const rec = fmtRecord(d);
    const winPct = d.games ? Math.round((d.w + d.t / 2) / d.games * 100) : 0;
    const luckTxt = d.luck >= 1 ? `+${d.luck.toFixed(1)} wins of luck` : d.luck <= -1 ? `${d.luck.toFixed(1)} wins of bad luck` : 'Right where the scores said';
    const tiles = [
        tile('🏆', 'Season', `${rec} · ${winPct}%`, `${d.leagues.length} league${d.leagues.length === 1 ? '' : 's'}${d.titles ? ` · ${d.titles} title${d.titles === 1 ? '' : 's'}` : ''} · ${d.pf.toFixed(0)} PF`),
        d.best && tile('💥', 'Best week', `${d.best.score.toFixed(2)} pts`, `${escHtml(d.best.league)} · ${escHtml(d.best.week)}`),
        d.worst && tile('🪫', 'Worst week', `${d.worst.score.toFixed(2)} pts`, `${escHtml(d.worst.league)} · ${escHtml(d.worst.week)}`),
        d.mvp && tile('⭐', 'MVP', escHtml(d.mvp.name), `${d.mvp.pts.toFixed(1)} pts in ${d.mvp.starts} starts`),
        tile('🍀', 'Luck', luckTxt, 'Real wins against all-play expected wins, regular season'),
        d.iq !== null && tile('🧠', 'Lineup IQ', `${Math.round(d.iq * 100)}%`, `${d.benchLeft.toFixed(0)} pts left on the bench all season`),
        d.blunder && d.blunder.optimal - d.blunder.score > 0.5 && tile('🤦', 'Worst lineup call', `${(d.blunder.optimal - d.blunder.score).toFixed(1)} pts on the bench`, `${escHtml(d.blunder.league)} · ${escHtml(d.blunder.week)}`),
        d.pickup && d.pickup.pts > 0 && tile('🛒', 'Best pickup', escHtml(d.pickup.player.name), `${d.pickup.pts.toFixed(1)} pts in ${d.pickup.starts} starts · ${escHtml(d.pickup.league)}`),
        d.bestTrade && tile('🤝', `Best trade (${d.trades} total)`, `${gradeBadge(d.bestTrade.letter)}${escHtml(marginText(d.bestTrade.margin))}`, `With ${escHtml(d.bestTrade.others)} · ${escHtml(d.bestTrade.t.league)} · ${escHtml(headlineKindLabel(d.bestTrade.h))}`),
        d.worstTrade && tile('🧯', 'Worst trade', `${gradeBadge(d.worstTrade.letter)}${escHtml(marginText(d.worstTrade.margin))}`, `With ${escHtml(d.worstTrade.others)} · ${escHtml(d.worstTrade.t.league)} · ${escHtml(headlineKindLabel(d.worstTrade.h))}`),
        d.nemesis && tile('😈', 'Nemesis', escHtml(d.nemesis.opp), `Beat ${escHtml(owner)} ${d.nemesis.l} time${d.nemesis.l === 1 ? '' : 's'}${d.nemesis.w ? `, lost ${d.nemesis.w}` : ''}`),
        d.victim && tile('🎯', 'Favorite victim', escHtml(d.victim.opp), `Beat ${d.victim.w} time${d.victim.w === 1 ? '' : 's'}${d.victim.l ? `, lost ${d.victim.l}` : ''}`),
    ].filter(Boolean);
    const finishes = d.leagues.map(x => `<li><strong class="text-white">${escHtml(x.league)}</strong>: ${escHtml(x.rec)}, ${x.champ ? '🏆 champion' : x.placement && !/regular season/i.test(x.placement) ? escHtml(x.placement.replace(/^\W+/, '')) : `${ordinalSuffix(x.seed)} of ${x.of}${x.complete ? '' : ' so far'}`}${x.sacko ? ' · 🚽 last place' : ''}</li>`).join('');

    // Copy text and share card
    const lines = [`🎁 ${owner}'s ${season} Wrapped`, `${rec} (${winPct}%) in ${d.leagues.length} league${d.leagues.length === 1 ? '' : 's'}${d.titles ? `, ${d.titles} title${d.titles === 1 ? '' : 's'}` : ''}`];
    d.leagues.forEach(x => lines.push(`• ${x.league}: ${x.rec}${x.champ ? ', champion' : ''}${x.sacko ? ', last place' : ''}`));
    if (d.best) lines.push(`Best week: ${d.best.score.toFixed(2)} (${d.best.league}, ${d.best.week})`);
    if (d.worst) lines.push(`Worst week: ${d.worst.score.toFixed(2)} (${d.worst.league}, ${d.worst.week})`);
    if (d.mvp) lines.push(`MVP: ${d.mvp.name}, ${d.mvp.pts.toFixed(1)} pts`);
    lines.push(`Luck: ${luckTxt}`);
    if (d.iq !== null) lines.push(`Lineup IQ: ${Math.round(d.iq * 100)}%, ${d.benchLeft.toFixed(0)} pts left on the bench`);
    if (d.pickup && d.pickup.pts > 0) lines.push(`Best pickup: ${d.pickup.player.name} (${d.pickup.pts.toFixed(1)} pts)`);
    if (d.bestTrade) lines.push(`Best trade: ${marginText(d.bestTrade.margin)} (${d.bestTrade.letter}) with ${d.bestTrade.others} in ${d.bestTrade.t.league} — ${headlineKindLabel(d.bestTrade.h)}`);
    if (d.worstTrade) lines.push(`Worst trade: ${marginText(d.worstTrade.margin)} (${d.worstTrade.letter}) with ${d.worstTrade.others} in ${d.worstTrade.t.league} — ${headlineKindLabel(d.worstTrade.h)}`);
    if (d.nemesis) lines.push(`Nemesis: ${d.nemesis.opp}`);
    lines.push(`${location.origin}${location.pathname}?tab=wrapped`);
    const shareUrl = AWARD_CARD_ENDPOINT ? awardShareUrl('🎁', `${season} Wrapped`, {
        name: owner, value: `${rec}${d.titles ? ` · ${d.titles}🏆` : ''}`,
        detail: [d.best && `Best week ${d.best.score.toFixed(1)}`, d.mvp && `MVP ${d.mvp.name}`, luckTxt].filter(Boolean).join(' • ')
    }) : '';
    box.innerHTML = `
        <div class="bg-gradient-to-br from-slate-900 to-slate-800 border border-accent/40 rounded-2xl p-5 space-y-4">
            <div class="flex flex-wrap justify-between items-start gap-3">
                <div>
                    <p class="text-xs uppercase tracking-widest text-accent font-bold">${season} Wrapped</p>
                    <h3 class="text-2xl font-extrabold text-white">${escHtml(owner)}</h3>
                </div>
                <div class="flex flex-wrap gap-2">
                    ${sleeperCopyButton(lines.join('\n'), '📋 Copy')}
                    ${shareUrl ? `<button type="button" onclick="copyAwardLink(event, this)" data-url="${escHtml(shareUrl)}" class="bg-slate-900 border border-slate-700 hover:border-accent rounded-lg px-3 py-1.5 text-xs font-bold text-slate-200">📤 Share card</button>` : ''}
                </div>
            </div>
            <ul class="text-sm text-slate-300 space-y-0.5">${finishes}</ul>
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">${tiles.join('')}</div>
        </div>`;
}
