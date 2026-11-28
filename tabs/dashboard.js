// tabs/dashboard.js: Dashboard league cards (one card per league, click opens that league's Power Rankings)
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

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
