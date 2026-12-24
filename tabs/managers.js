// tabs/managers.js: Managers tab (unified owner cards: titles, records, draft capital, podiums, KTC value, career timeline)
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

let showInactiveOwners = false; // managers in no league right now stay hidden until asked for

// The button that shows or hides managers who are in no league now
function toggleInactiveOwners(show = !showInactiveOwners) {
    showInactiveOwners = show;
    const cards = [...document.querySelectorAll('#owners-grid > [data-inactive]')];
    cards.forEach(c => c.classList.toggle('hidden', !show));
    const btn = document.getElementById('owners-inactive-toggle');
    btn.classList.toggle('hidden', !cards.length);
    btn.textContent = `${show ? 'Hide' : 'Show'} inactive managers (${cards.length})`;
}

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

    const known = searchIndex().managers; // who is in which league now, the same answer the search box gives
    sortedOwners.forEach(masterName => {
        const data = unifiedOwners[masterName];
        const active = known[masterName].now.size > 0;
        const totalGames = data.totalWins + data.totalLosses + data.totalTies;
        const winPct = totalGames > 0 ? (((data.totalWins + data.totalTies / 2) / totalGames) * 100).toFixed(1) : "0.0";
        const totalKtcEmpire = data.ktcRosterCapital + data.ktcPickCapital;

        const card = document.createElement('div');
        card.dataset.owner = masterName; // search scrolls to it
        if (!active) card.dataset.inactive = '';
        card.className = "bg-cardbg border border-slate-700 rounded-xl p-6 shadow-sm flex flex-col justify-between space-y-4";
        card.innerHTML = `
                    <div class="space-y-3">
                        <div class="flex justify-between items-start gap-2">
                            <div>
                                <h3 class="text-xl font-bold text-accent">${escHtml(masterName)}</h3>
                                ${active ? '' : `<p class="text-xs text-slate-400">Inactive, last played in ${Math.max(...known[masterName].seasons)}</p>`}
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
                    <button type="button" onclick="goToRivalry(this.closest('[data-owner]').dataset.owner)" class="self-start text-xs text-accent hover:underline font-semibold">⚔️ Rivalries →</button>
                `;
        grid.appendChild(card);
    });
    toggleInactiveOwners(showInactiveOwners);
}
