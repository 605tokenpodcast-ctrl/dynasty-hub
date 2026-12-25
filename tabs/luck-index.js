// tabs/luck-index.js: Luck & All-Play: every manager's record next to their all-play record, and the games luck decided.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// Wins the schedule has to add or take away before a season counts as lucky or unlucky
const LUCK_LINE = 1.5;
// 1 for lucky, -1 for unlucky, 0 for about right. Goes by the number as shown, so everyone at +1.5 gets the same verdict
const luckSide = luck => {
    const shown = Number(luck.toFixed(1));
    return shown >= LUCK_LINE ? 1 : shown <= -LUCK_LINE ? -1 : 0;
};

function renderLuckIndex() {
    const league = document.getElementById('luck-league-filter').value, season = document.getElementById('luck-season-filter').value;
    const rows = luckRows(league, season), box = document.getElementById('luck-content');
    if (!rows.length) {
        const start = nflDate(Number(season), 'kickoff').ts;
        box.innerHTML = emptyNote(season === 'ALL' || start < Date.now() ? 'No finished games here. Pick another league or season.' : `No games yet. Week 1 starts around ${shortDate(start)}.`);
        return;
    }
    const byLuck = [...rows].sort((a, b) => b.luck - a.luck), lucky = byLuck[0], unlucky = byLuck[byLuck.length - 1];
    const tile = (label, r) => statTile(label, managerLink(r.owner), `${plusMinus(r.luck, 1)} wins from the schedule`);
    const withShare = (record, share) => `<span class="whitespace-nowrap">${record}<span class="hidden text-slate-400 md:inline"> (${pct1(share)})</span></span>`;
    box.innerHTML = `
        ${lucky.luck > 0 && unlucky.luck < 0 ? `<div class="grid grid-cols-2 gap-2 sm:max-w-2xl sm:gap-4">${tile('Luckiest', lucky)}${tile('Unluckiest', unlucky)}</div>` : ''}
        <section class="space-y-3">
            <p class="note">Open a manager to see the games luck decided.</p>
            <div class="card overflow-hidden">${dataTable({
                id: 'luck', rows, sorted: 2, first: 12, noun: 'managers', detail: r => luckHtml(r, league, season), cols: [
                    { label: 'Manager', asc: true, value: r => r.owner, html: r => `${managerLink(r.owner)}<span class="note block sm:hidden">${fmtRecord(r)}</span>` },
                    { label: 'Record', num: true, from: 'sm', fold: false, value: r => r.share, html: r => withShare(fmtRecord(r), r.share) },
                    { label: 'All-play', num: true, value: r => r.allPlay, html: r => withShare(`${r.apW.toLocaleString()}-${r.apL.toLocaleString()}`, r.allPlay) },
                    { label: 'Points for', num: true, from: 'lg', fold: false, value: r => r.pf, html: r => Math.round(r.pf).toLocaleString() },
                    { label: 'Points against', num: true, from: 'lg', fold: false, value: r => r.pa, html: r => Math.round(r.pa).toLocaleString() },
                    { label: 'Luck', num: true, value: r => r.luck, html: r => `<span class="font-semibold ${['text-rose-300', 'text-white', 'text-emerald-300'][luckSide(r.luck) + 1]}">${plusMinus(r.luck, 1)}</span>` },
                    { label: 'Verdict', from: 'md', fold: false, html: r => ['<span class="tag tag-bad">Unlucky</span>', '<span class="tag">About right</span>', '<span class="tag tag-good">Lucky</span>'][luckSide(r.luck) + 1] }
                ]
            })}</div>
        </section>
        ${expander('How luck is worked out', `
            <p>${detailHtml("All-play compares a team's score with every other score in its league that week. The team with the best score of 12 goes 11-0 for the week, the second best goes 10-1, and so on.")}</p>
            <p>A manager who beats 60% of all scores should win 60% of their games. Luck is the difference: with 10 wins in 14 games instead of the 8.4 those scores deserve, it is +1.6 wins. From ${LUCK_LINE} wins either way, a manager counts as lucky or unlucky.</p>
            <p>The lucky wins and unlucky losses of a manager are the games that would have gone the other way against most of the league that week.</p>
            <p>Only finished regular season games count, and a tie is half a win. In a league that adds a second result each week against the median score, this page leaves that result out, because it doesn't depend on the opponent.</p>`)}`;
}

// Every manager's regular season against everyone else's scores, best all-play record first: [{ owner, w, l, t, apW, apL,
// pf, pa, games, share, allPlay, expected, luck, lucky, unlucky }]. The last two are the games luck decided: won with a
// score in the bottom half of the week, and lost with one in the top half
function luckRows(leagueFilter, seasonFilter) {
    const stats = {};
    Object.keys(globalMasterData).filter(l => leagueFilter === 'ALL' || l === leagueFilter).forEach(league => {
        const weeks = {};
        sectionRows(league, 'matchups').forEach(r => {
            const season = String(r[0]).trim(), week = weekNumber(r[1]) || 1, id = String(r[2]).trim();
            if (r.length < 7 || !id || id === '0' || (seasonFilter !== 'ALL' && season !== seasonFilter)) return;
            if (week >= playoffStartWeek(league, season) || isOpenWeek(season, week)) return;
            const a = getMasterOwner(r[3]), b = getMasterOwner(r[5]), sa = parseFloat(r[4]) || 0, sb = parseFloat(r[6]) || 0;
            (weeks[`${season}|${week}`] = weeks[`${season}|${week}`] || []).push(
                { league, season, week, owner: a, opp: b, mine: sa, theirs: sb }, { league, season, week, owner: b, opp: a, mine: sb, theirs: sa });
        });
        Object.values(weeks).forEach(sides => {
            if (sides.filter(x => x.mine > 0).length < sides.length * 0.75) return; // not played yet
            const half = Math.floor(sides.length / 2);
            sides.forEach(x => {
                const s = stats[x.owner] = stats[x.owner] || { owner: x.owner, w: 0, l: 0, t: 0, apW: 0, apL: 0, pf: 0, pa: 0, lucky: [], unlucky: [] };
                const below = sides.filter(y => y.mine < x.mine).length, above = sides.filter(y => y.mine > x.mine).length;
                s[x.mine > x.theirs ? 'w' : x.mine < x.theirs ? 'l' : 't']++;
                s.pf += x.mine;
                s.pa += x.theirs;
                s.apW += below;
                s.apL += above;
                if (x.mine > x.theirs && below < half) s.lucky.push({ ...x, place: below + 1, of: sides.length });
                if (x.mine < x.theirs && above < half) s.unlucky.push({ ...x, place: above + 1, of: sides.length });
            });
        });
    });
    return Object.values(stats).map(s => {
        const games = s.w + s.l + s.t, wins = s.w + s.t / 2, allPlay = s.apW + s.apL ? s.apW / (s.apW + s.apL) : 0;
        return { ...s, games, share: wins / games, allPlay, expected: games * allPlay, luck: wins - games * allPlay };
    }).sort((a, b) => b.allPlay - a.allPlay);
}

// An opened row: what the schedule did in a sentence, then the games that did it
function luckHtml(r, league, season) {
    const size = Math.abs(r.luck).toFixed(1), won = `They won ${r.w}${r.t ? ` and tied ${r.t} (half a win${r.t > 1 ? ' each' : ''})` : ''}`;
    const effect = !Number(size) ? 'so luck evened out' : `so the schedule ${r.luck > 0 ? 'gave them' : 'cost them'} ${size} wins`;
    const list = (key, title, note, word) => !r[key].length ? '' : `
        <div>
            <h3 class="font-semibold text-white">${title}</h3>
            <p class="note">${note}</p>
            ${moreList(`luck-${key}-${r.owner}`, r[key].sort((a, b) => a.place - b.place || b.season - a.season || b.week - a.week), g => `
                <div class="flex items-start justify-between gap-4 py-2">
                    <div class="min-w-0">
                        <p>${gameLink(g.league, g.season, g.week, r.owner, `${g.mine.toFixed(1)} – ${g.theirs.toFixed(1)}`)} <span class="text-slate-300">against ${escHtml(g.opp)}</span></p>
                        <p class="note">${season === 'ALL' ? `${escHtml(g.season)} ` : ''}Week ${g.week}${league === 'ALL' ? `, ${escHtml(g.league)}` : ''}</p>
                    </div>
                    <span class="note shrink-0 pt-px">${g.place > 1 ? `${ordinalSuffix(g.place)} ` : ''}${word} of ${g.of}</span>
                </div>`, { first: 3, noun: 'games', cls: 'divided mt-1' })}
        </div>`;
    const lists = list('unlucky', 'Unlucky losses', `Lost ${plural(r.unlucky.length, 'game')} with a score in the top half of the league.`, 'best')
        + list('lucky', 'Lucky wins', `Won ${plural(r.lucky.length, 'game')} with a score in the bottom half of the league.`, 'lowest');
    return `
        <p class="max-w-2xl pt-1 leading-relaxed text-slate-300">With these scores, an average schedule brings ${r.expected.toFixed(1)} wins in ${plural(r.games, 'game')}. ${won}, ${effect}. They scored ${Math.round(r.pf).toLocaleString()} points and gave up ${Math.round(r.pa).toLocaleString()}.</p>
        ${lists ? `<div class="grid gap-x-12 gap-y-5 pt-4 lg:grid-cols-2">${lists}</div>` : '<p class="note pt-2">Luck decided none of these games: they never lost with a score in the top half of the league or won with one in the bottom half.</p>'}`;
}
