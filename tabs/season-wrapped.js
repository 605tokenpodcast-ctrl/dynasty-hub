// tabs/season-wrapped.js: Season Wrapped: one manager's season across every league, made to be shared.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

let wrappedRecap = ''; // the text behind "Copy as text"

function initWrapped() {
    const hub = buildHubData(), link = new URLSearchParams(window.location.search);
    const owners = [...new Set(hub.games.flatMap(g => [g.t1, g.t2]))].sort((a, b) => a.localeCompare(b));
    const seasons = [...new Set(hub.games.map(g => g.season))].sort((a, b) => b - a);
    document.getElementById('wrapped-manager').innerHTML = owners.map(o => `<option value="${escHtml(o)}">${escHtml(o)}</option>`).join('');
    document.getElementById('wrapped-season').innerHTML = seasons.map(s => `<option value="${s}">${s}</option>`).join('');
    // From a copied link (without one, the address names nobody yet), else the last one looked at, else whoever this device belongs to
    [link.get('owner'), chatStore('wrappedManager'), chatStore('chatWho'), 'Smokers Haven'].some(o => pickOption('wrapped-manager', o));
    pickOption('wrapped-season', link.get('season'));
    renderWrapped();
}

function wrappedData(owner, season) {
    const hub = buildHubData();
    const out = { owner, season, leagues: [], w: 0, l: 0, t: 0, pf: 0, games: 0 };
    Object.values(hub.seasons).filter(st => st.season === season && st.teams[owner]).forEach(st => {
        const t = st.teams[owner];
        out.leagues.push(st);
        out.w += t.w; out.l += t.l; out.t += t.t; out.pf += t.pf; out.games += t.w + t.l + t.t;
    });
    if (!out.leagues.length) return null;

    // Weeks: best, worst, lineup calls (no-bench leagues have no lineup calls to make). History-only leagues have
    // no lineups, so their weeks come from the games.
    const mine = hub.lineups.filter(l => l.owner === owner && l.season === season);
    const weeks = [...mine, ...hub.games.filter(g => g.season === season && isHistoryOnly(g.league) && (g.t1 === owner || g.t2 === owner))
        .map(g => ({ league: g.league, weekNum: g.weekNum, score: g.t1 === owner ? g.s1 : g.s2 }))];
    out.best = weeks.reduce((b, l) => (!b || l.score > b.score ? l : b), null);
    out.worst = weeks.filter(l => l.score >= 20).reduce((b, l) => (!b || l.score < b.score ? l : b), null);
    const calls = mine.filter(l => !hasNoBench(l.league));
    const sc = calls.reduce((a, l) => a + l.score, 0), opt = calls.reduce((a, l) => a + l.optimal, 0);
    out.iq = opt ? sc / opt : null;
    out.benchLeft = opt - sc;
    out.blunder = calls.reduce((b, l) => (!b || l.optimal - l.score > b.optimal - b.score ? l : b), null);
    // MVP: most starting points for them this season, all leagues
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

    // Rivals this season: who beat them most, and who they beat most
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

// Shows the picked season, or the manager's newest one when they didn't play that year
function renderWrapped() {
    const owner = document.getElementById('wrapped-manager').value, sel = document.getElementById('wrapped-season');
    const played = new Set(Object.values(buildHubData().seasons).filter(st => st.teams[owner]).map(st => String(st.season)));
    [...sel.options].forEach(o => { o.disabled = !played.has(o.value); });
    if (!played.has(sel.value)) sel.value = [...sel.options].find(o => !o.disabled).value;
    chatStore('wrappedManager', owner);
    if (currentActiveTab === 'wrapped') updateUrlParams();
    const d = wrappedData(owner, Number(sel.value)), { good, bad } = wrappedMoments(d);
    wrappedRecap = wrappedText(d, [...good, ...bad]);
    document.getElementById('wrapped-content').innerHTML = `
        <div class="space-y-3">${wrappedHeroHtml(d, good)}${wrappedShareHtml(d)}</div>
        <div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            <div class="${d.leagues.length > 1 ? 'space-y-6' : 'contents'}">
                <section class="card card-pad space-y-2"><h2 class="section-title">Lowlights</h2>${wrappedListHtml([...wrappedSackos(d), ...bad])}</section>
                ${wrappedLuckHtml(d)}
            </div>
            ${d.leagues.length > 1 ? wrappedLeaguesHtml(d) : ''}
        </div>`;
}

const wrappedTitle = d => `${d.season} season${d.leagues.every(st => st.complete) ? '' : ' so far'}`;
const wrappedWinRate = d => d.games ? Math.round((d.w + d.t / 2) / d.games * 100) : 0;

const wrappedAlive = (st, owner) => inPlayoffs(st) && st.bracket.alive.includes(owner);

// How the season ended, best news first: [the words before the leagues, those leagues]
function wrappedFinishes({ owner, leagues }) {
    const at = fits => leagues.filter(fits);
    const top = [['🏆 Champion of', at(st => st.champ === owner)], ['Still alive in', at(st => wrappedAlive(st, owner))]].filter(x => x[1].length);
    if (top.length) return top;
    const next = [['🥈 Runner-up in', at(st => st.runner === owner)], ['🥉 3rd place in', at(st => st.third === owner)],
        ['Made the playoffs in', at(st => st.complete ? st.teams[owner].madePlayoffs : inPlayoffs(st) && st.bracket.field.includes(owner))]].find(x => x[1].length);
    if (next) return [next];
    if (leagues.length === 1) return [['Played in', leagues]];
    const best = [...leagues].sort((a, b) => wrappedPlace(a, owner) - wrappedPlace(b, owner))[0];
    return [[`Best ${best.complete ? 'finish' : 'so far'}: ${ordinalSuffix(best.teams[owner].seed)} of ${best.ranked.length} in`, [best]]];
}
// 0.1 for 1st of 10
const wrappedPlace = (st, owner) => st.teams[owner].seed / st.ranked.length;

// The good and the bad of a season, in plain text: { mark, label, value, detail }. open(text) makes the value a link
function wrappedMoments(d) {
    const { owner, season } = d, times = n => n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;
    const where = (league, word = ' in') => d.leagues.length > 1 ? `${word} ${league}` : ''; // no need to say it when there is only one
    const week = (mark, label, w, value) => {
        const g = buildHubData().games.find(x => x.league === w.league && x.season === season && x.weekNum === w.weekNum && (x.t1 === owner || x.t2 === owner));
        return { mark, label, value, detail: `Week ${w.weekNum}${g ? ` against ${g.t1 === owner ? g.t2 : g.t1}` : ''}${where(w.league)}${g ? '' : ', without a game'}`, open: g && (text => gameLink(w.league, season, w.weekNum, owner, text)) };
    };
    const trade = (mark, label, { t, h, margin, letter, others }) => ({
        mark, label, letter, value: marginText(margin).replace('won', h.progress ? 'Ahead' : 'Won').replace('lost', h.progress ? 'Behind' : 'Lost').replace('even', 'Even'),
        detail: `with ${others}${where(t.league)}${h.kind === 'deal' ? ', graded on the day' : h.progress ? ', so far' : ''}`,
        open: text => tradeLink(buildHubData().trades.indexOf(t), text, { cls: 'name-link' })
    });
    const rival = (mark, label, { opp }, detail) => ({ mark, label, value: opp, detail, open: text => rivalryLink(owner, opp, text, { cls: 'name-link' }) });
    const player = (mark, label, name, detail) => ({ mark, label, value: name, detail, open: () => playerLink(name) });
    const of = d.trades > 1 ? ` of ${d.trades} trades` : ' trade', { best, worst, mvp, pickup, victim, nemesis, blunder } = d;
    return {
        good: [
            best && week('💥', 'Best week', best, `${best.score.toFixed(2)} points`),
            mvp && player('⭐', 'MVP', mvp.name, `${mvp.pts.toFixed(1)} points in ${plural(mvp.starts, 'start')}`),
            pickup && pickup.pts > 0 && player('🎣', 'Best pickup', pickup.player.name, `${pickup.pts.toFixed(1)} points in ${plural(pickup.starts, 'start')}${where(pickup.league, ',')}`),
            d.bestTrade && trade('🤝', `Best${of}`, d.bestTrade),
            victim && rival('🎯', 'Favorite victim', victim, `beat them ${times(victim.w)}${victim.l ? `, lost to them ${times(victim.l)}` : ''}`)
        ].filter(Boolean),
        bad: [
            worst && week('🥶', 'Worst week', worst, `${worst.score.toFixed(2)} points`),
            blunder && blunder.optimal - blunder.score > 0.5 && week('🤦', 'Worst lineup call', blunder, `${(blunder.optimal - blunder.score).toFixed(1)} points benched`),
            d.worstTrade && trade('💸', `Worst${of}`, d.worstTrade),
            nemesis && rival('😈', 'Nemesis', nemesis, `lost to them ${times(nemesis.l)}${nemesis.w ? `, beat them ${times(nemesis.w)}` : ''}`)
        ].filter(Boolean)
    };
}

// Last places. The copied text has them next to their leagues
function wrappedSackos({ owner, season, leagues }) {
    const last = leagues.filter(st => st.sacko === owner), [st] = last;
    return !st ? [] : [{
        mark: '💩', label: 'Sacko', value: last.length > 1 ? `${last.length} last places` : teamRecord(st.teams[owner]), detail: `last in ${nameList(last.map(x => x.league))}`,
        open: last.length === 1 && (text => teamLink(st.league, season, owner, { label: text }))
    }];
}

// --- The cards ---

const wrappedListHtml = list => `<ul class="divided">${list.map(({ mark, label, value, detail, letter, open }) => `
    <li class="flex items-start gap-3 py-3 last:pb-0">
        <span class="text-xl leading-7" aria-hidden="true">${mark}</span>
        <div class="min-w-0 flex-1">
            <p class="flex flex-wrap items-baseline justify-between gap-x-3"><span class="text-sm text-slate-300">${label}</span><span class="font-display text-lg text-white">${letter ? `${gradeBadge(letter)} ` : ''}${open ? open(escHtml(value)) : escHtml(value)}</span></p>
            <p class="note first-letter:uppercase">${escHtml(detail)}</p>
        </div>
    </li>`).join('')}</ul>`;

function wrappedHeroHtml(d, good) {
    const { owner, season, leagues } = d, [only] = leagues;
    const numbers = [
        [fmtRecord(d), `${wrappedWinRate(d)}% won`],
        leagues.length > 1 ? [leagues.length, 'leagues'] : [ordinalSuffix(only.teams[owner].seed), `of ${only.ranked.length} teams`],
        [Math.round(d.pf).toLocaleString(), 'points']
    ];
    // Every title by name; a long list of leagues only by its number
    const names = list => list.length > 2 ? `${list.length} of ${leagues.length} leagues` : nameList(list.map(st => teamLink(st.league, season, owner, { label: escHtml(st.league) })));
    return `
        <section class="card grid grid-cols-1 lg:grid-cols-2">
            <div class="p-5 sm:p-6 lg:self-center">
                <p class="text-sm font-semibold text-accent">${wrappedTitle(d)}</p>
                <h2 class="mt-1 font-display text-4xl font-bold leading-tight text-white [overflow-wrap:anywhere] sm:text-5xl xl:text-6xl">${managerLink(owner, { cls: 'text-left hover:text-accent' })}</h2>
                ${wrappedFinishes(d).map(([words, list]) => `<p class="mt-2 leading-relaxed ${words.startsWith('🏆') ? 'font-semibold text-amber-300' : 'text-slate-300'}">${words} ${names(list)}</p>`).join('')}
                <dl class="mt-5 grid grid-cols-[auto_auto_auto] gap-3 border-t border-line pt-4">${numbers.map(([value, label]) => `
                    <div class="flex flex-col-reverse justify-end"><dt class="note">${label}</dt><dd class="whitespace-nowrap font-display text-3xl font-bold leading-none tabular-nums text-white sm:text-4xl xl:text-5xl">${value}</dd></div>`).join('')}</dl>
            </div>
            <div class="border-t border-line px-5 pb-5 pt-2 sm:px-6 lg:border-l lg:border-t-0 lg:py-4">${wrappedListHtml(good)}</div>
        </section>`;
}

function wrappedShareHtml(d) {
    const { owner, best, mvp } = d, titles = d.leagues.filter(st => st.champ === owner).length;
    const url = AWARD_CARD_ENDPOINT ? awardShareUrl('🎁', `${d.season} Wrapped`, {
        name: owner, value: `${fmtRecord(d)}${titles ? ` · ${titles}🏆` : ''}`,
        detail: [best && `Best week ${best.score.toFixed(1)}`, mvp && `MVP ${mvp.name}`, Math.abs(d.luck) >= 1 && wrappedLuck(d)[0]].filter(Boolean).join(' • ')
    }) : '';
    return `
        <div class="hide-on-broadcast flex flex-wrap items-center gap-2">
            ${url ? `<button type="button" onclick="copyText(this, this.dataset.url, 'Link copied')" data-url="${escHtml(url)}" class="btn btn-primary">${icon('link')}<span>Copy picture link</span></button>` : ''}
            <button type="button" onclick="copyText(this, wrappedRecap)" class="btn">${icon('copy')}<span>Copy as text</span></button>
            ${url ? '<p class="note w-full sm:w-auto sm:px-2">In a group chat, the link shows up as a picture of this season.</p>' : ''}
        </div>`;
}

// [in short, in a sentence]
function wrappedLuck({ luck }) {
    const n = Math.abs(luck).toFixed(1);
    return luck >= 1 ? [`${n} lucky wins`, 'More wins than their scores deserved.'] : luck <= -1 ? [`${n} unlucky losses`, 'Fewer wins than their scores deserved.'] : ['About even', 'As many wins as their scores deserved.'];
}

function wrappedLuckHtml(d) {
    const [short, long] = wrappedLuck(d);
    const row = (label, value, detail) => `<div><p class="flex flex-wrap items-baseline justify-between gap-x-3"><span class="text-sm text-slate-300">${label}</span><span class="font-display text-lg font-semibold text-white">${value}</span></p>${detail}</div>`;
    return `
        <section class="card card-pad space-y-4">
            <h2 class="section-title">${d.iq === null ? 'Luck' : 'Luck and lineups'}</h2>
            ${row(d.iq === null ? 'Regular season' : 'Luck', short, `<p class="note">${long}</p>`)}
            ${d.iq === null ? '' : row('Lineups', `${Math.round(d.iq * 100)}% of the best possible`, `<div class="my-2">${meter(d.iq)}</div><p class="note">${Math.round(d.benchLeft).toLocaleString()} points stayed on the bench all season.</p>`)}
            <details class="fold"><summary>How this is worked out</summary><div class="note mt-1 space-y-2">
                <p>Luck: every regular-season week, their score is measured against all the other teams in the league, not only their opponent. That gives the wins an average schedule would have brought. More wins than that is good luck, fewer is bad luck.</p>
                ${d.iq === null ? '' : '<p>Lineups: the points they scored, as a share of the best lineup they could have started each week. The Analytics page calls this Lineup IQ. Leagues without a bench don\'t count.</p>'}
            </div></details>
        </section>`;
}

function wrappedLeaguesHtml({ owner, season, leagues }) {
    // Champion, runner-up, 3rd place, still alive, then by place
    const order = st => [st.champ, st.runner, st.third, wrappedAlive(st, owner) && owner, owner].indexOf(owner);
    return `
        <section class="card card-pad space-y-2">
            <h2 class="section-title">League by league</h2>
            <ul class="divided">${[...leagues].sort((a, b) => order(a) - order(b) || wrappedPlace(a, owner) - wrappedPlace(b, owner)).map(st => `
                <li class="flex items-center justify-between gap-3 py-3 last:pb-0">
                    <div class="min-w-0"><p class="break-words">${teamLink(st.league, season, owner, { label: escHtml(st.league) })}</p>
                        <p class="note">${teamRecord(st.teams[owner])}, ${ordinalSuffix(st.teams[owner].seed)} of ${st.ranked.length}</p></div>
                    ${finishTag(st, owner)}
                </li>`).join('')}</ul>
        </section>`;
}

// The same season as text, for a group chat
function wrappedText(d, moments) {
    const { owner, season } = d, low = text => text[0].toLowerCase() + text.slice(1);
    return [
        `🎁 ${owner}: ${wrappedTitle(d)}`,
        `${fmtRecord(d)} (${wrappedWinRate(d)}% won) in ${plural(d.leagues.length, 'league')}`,
        ...d.leagues.map(st => `• ${st.league}: ${teamRecord(st.teams[owner])}, ${low(teamFinish(st, owner).text)}`),
        ...moments.map(m => `${m.mark} ${m.label}: ${m.value}${m.letter ? `, grade ${m.letter}` : ''} (${m.detail})`),
        `🍀 Luck: ${low(wrappedLuck(d)[0])}`,
        ...(d.iq === null ? [] : [`🧠 Lineups: ${Math.round(d.iq * 100)}% of the best possible, ${Math.round(d.benchLeft).toLocaleString()} points left on the bench`]),
        `${location.origin}${location.pathname}?${new URLSearchParams({ tab: 'wrapped', owner, season })}`
    ].join('\n');
}
