// tabs/title-belt.js: the Title Belts in the Trophy Room, one per league, passed from holder to holder. Also used by the badges,
// the career comparison and a league's details.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TROPHY ROOM: THE TITLE BELT (one lineal belt per league) ---
// Rules (also shown on the page):
//  1. The belt starts with the top scorer of Week 1 in the league's first season.
//  2. The holder defends it in every scheduled head-to-head game that counts: regular season and playoffs, never a consolation game.
//  3. A loss passes the belt to the winner. A win or a tie keeps it. A bye week leaves it alone.
//  4. It carries over from season to season. If the holder leaves the league, the belt goes to the
//     defending champion (or, if they're gone too, the top scorer of Week 1 in the new season).
//  5. Games still being played this week don't count until they're final.
let beltCache = null;
function computeTitleBelts() {
    const hub = buildHubData();
    if (beltCache && beltCache.hub === hub) return beltCache.belts;
    const byLeague = {};
    hub.games.forEach(g => { (byLeague[g.league] = byLeague[g.league] || []).push(g); });
    const belts = {};
    Object.keys(byLeague).forEach(league => {
        const games = byLeague[league].sort((a, b) => (a.season - b.season) || (a.weekNum - b.weekNum));
        const seasons = [...new Set(games.map(g => g.season))];
        const reigns = [];
        let cur = null;
        // start: { season, weekNum }, plus the holder's score, who they beat and with what score, or who had left (beltStartHtml)
        const crown = (owner, start) => {
            cur = { owner, league, start, defenses: 0 };
            reigns.push(cur);
        };
        const week1Leader = season => {
            const sGames = games.filter(g => g.season === season);
            const firstWeek = Math.min(...sGames.map(g => g.weekNum));
            let best = null;
            sGames.filter(g => g.weekNum === firstWeek).forEach(g => {
                [[g.t1, g.s1], [g.t2, g.s2]].forEach(([o, s]) => { if (!best || s > best.s) best = { o, s, weekNum: firstWeek }; });
            });
            return best;
        };
        seasons.forEach(season => {
            const sGames = games.filter(g => g.season === season);
            const playing = new Set(sGames.flatMap(g => [g.t1, g.t2]));
            if (!cur) {
                const w1 = week1Leader(season);
                crown(w1.o, { season, weekNum: w1.weekNum, score: w1.s });
            } else if (!playing.has(cur.owner)) {
                const prev = hub.seasons[`${league}||${season - 1}`] || hub.seasons[`${league}||${seasons[seasons.indexOf(season) - 1]}`];
                if (prev && prev.champ && playing.has(prev.champ)) {
                    crown(prev.champ, { season, weekNum: 1, left: cur.owner });
                } else {
                    const w1 = week1Leader(season);
                    crown(w1.o, { season, weekNum: w1.weekNum, score: w1.s, left: cur.owner });
                }
            }
            sGames.forEach(g => {
                const holderIs1 = g.t1 === cur.owner, holderIs2 = g.t2 === cur.owner;
                if (!holderIs1 && !holderIs2) return;
                const [my, opp, oppName] = holderIs1 ? [g.s1, g.s2, g.t2] : [g.s2, g.s1, g.t1];
                if (my >= opp) { cur.defenses++; return; }
                crown(oppName, { season, weekNum: g.weekNum, score: opp, beat: cur.owner, lost: my });
            });
        });
        if (!cur) return;
        // Per-manager totals for this league
        const owners = {};
        reigns.forEach(r => {
            const o = owners[r.owner] = owners[r.owner] || { owner: r.owner, reigns: 0, defenses: 0, best: 0 };
            o.reigns++; o.defenses += r.defenses; o.best = Math.max(o.best, r.defenses);
        });
        const last = games[games.length - 1];
        belts[league] = {
            league, reigns, holder: cur, owners: Object.values(owners).sort((a, b) => b.defenses - a.defenses || b.reigns - a.reigns),
            longest: reigns.reduce((a, b) => (b.defenses > a.defenses ? b : a), reigns[0]),
            nextGame: beltNextGame(league, cur.owner, last)
        };
    });
    beltCache = { hub, belts };
    return belts;
}

// The holder's next scheduled game: the first unplayed week of the current season (from the synced schedule)
function beltNextGame(league, owner, lastGame) {
    if (!lastGame) return null;
    let next = null;
    sectionRows(league, 'matchups').forEach(r => {
        if ((parseInt(r[0], 10) || 0) !== lastGame.season || String(r[2]).trim() === '0') return;
        const wk = weekNumber(r[1]);
        if (wk <= lastGame.weekNum || (next && wk >= next.weekNum)) return;
        const t1 = getMasterOwner(r[3]), t2 = getMasterOwner(r[5]);
        if (t1 === owner && t2) next = { weekNum: wk, opp: t2 };
        else if (t2 === owner && t1) next = { weekNum: wk, opp: t1 };
    });
    // The championship bracket isn't set yet, so don't guess a playoff opponent
    return next && next.weekNum < playoffStartWeek(league, lastGame.season) ? next : null;
}

const beltDefenses = n => n ? plural(n, 'defense') : 'no defenses';

function renderTitleBelt() {
    const belts = Object.values(computeTitleBelts()).sort((a, b) => a.league.localeCompare(b.league));
    // This season's weeks need no year
    const since = ({ league, start }) => { const st = newestSeason(league); return st.season === start.season && !st.complete ? `Wk ${start.weekNum}` : beltWhen(start); };
    document.getElementById('belt-table').innerHTML = !belts.length ? emptyNote('No finished games yet.') : `<div class="card overflow-hidden">${dataTable({
        id: 'title-belts', rows: belts, sorted: 0, cols: [
            { label: 'League', asc: true, value: b => b.league, html: b => leagueCell(b.league) },
            { label: 'Holder', html: b => `${managerLink(b.holder.owner)}
                <span class="note block">since ${since(b.holder)}<span class="sm:hidden">, <span class="whitespace-nowrap">${beltDefenses(b.holder.defenses)}</span></span></span>
                ${b.nextGame ? `<span class="note block">Next: Wk ${b.nextGame.weekNum} vs ${escHtml(b.nextGame.opp)}</span>` : ''}` },
            { label: 'Defenses', num: true, from: 'sm', fold: false, value: b => b.holder.defenses, html: b => b.holder.defenses },
            { label: 'Longest reign', from: 'md', value: b => b.longest.defenses, html: b => `${managerLink(b.longest.owner)}
                <span class="note block">${beltDefenses(b.longest.defenses)} <span class="whitespace-nowrap">from ${beltWhen(b.longest.start)}</span></span>` }
        ],
        detail: b => `
            <div class="grid gap-x-8 gap-y-6 pt-2 lg:grid-cols-[minmax(0,1fr)_15rem]">
                <div>
                    <p class="eyebrow">${b.reigns.length > 1 ? `Every holder, newest first. It changed hands ${plural(b.reigns.length - 1, 'time')}.` : 'It has never changed hands.'}</p>
                    ${moreList(`belt-${b.league}`, [...b.reigns].reverse(), beltReignHtml, { first: 6, noun: 'reigns', cls: 'divided' })}
                </div>
                <div>
                    <p class="eyebrow">Most defenses</p>
                    <ol class="divided">${b.owners.slice(0, 5).map(o => `
                        <li class="flex items-baseline justify-between gap-3 py-2.5">
                            <span class="min-w-0 break-words">${managerLink(o.owner)}</span>
                            <span class="note whitespace-nowrap">${o.defenses} in ${plural(o.reigns, 'reign')}</span>
                        </li>`).join('')}</ol>
                </div>
            </div>`
    })}</div>`;
}

const beltReignHtml = r => `
    <div class="py-2.5">
        <p class="flex items-baseline justify-between gap-3"><span class="min-w-0 break-words">${managerLink(r.owner)}</span><span class="whitespace-nowrap">${beltDefenses(r.defenses)}</span></p>
        <p class="note">${beltWhen(r.start)}: ${beltStartHtml(r)}</p>
    </div>`;

// How a reign began. The score opens the game
function beltStartHtml({ league, owner, start: s }) {
    const game = label => gameLink(league, s.season, s.weekNum, owner, label, { cls: NOTE_LINK });
    if (s.beat) return `beat ${escHtml(s.beat)} ${game(`${s.score.toFixed(1)} – ${s.lost.toFixed(1)}`)}`;
    const how = s.score ? `top score of the week (${game(s.score.toFixed(1))})` : 'defending champion';
    return s.left ? `${how}, after ${escHtml(s.left)} left the league` : `first holder, with the ${how}`;
}
