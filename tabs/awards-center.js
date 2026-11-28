// tabs/awards-center.js: Awards Center tab (weekly, annual, career). Award builders stay in app.js (shared with show notes and chat).
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB: AWARDS CENTER (weekly, annual, career) ---
function populateAwardWeeks() {
    const sel = document.getElementById('awardcenter-week');
    if (!sel) return;
    const league = document.getElementById('awardcenter-league').value;
    const season = parseInt(document.getElementById('awardcenter-season').value, 10);
    const weeks = [...new Set(buildHubData().games.filter(g => g.season === season && (league === 'ALL' || g.league === league)).map(g => g.weekNum))].sort((a, b) => a - b);
    sel.innerHTML = '';
    weeks.forEach(w => sel.appendChild(new Option(`Week ${w}`, w)));
    if (weeks.length) sel.value = String(weeks[weeks.length - 1]);
}

function onAwardsLeagueChange() {
    populateSeasonSelect('awardcenter-season', 'awardcenter-league', false);
    populateAwardWeeks();
    renderAwardsCenter();
}

function onAwardsSeasonChange() {
    populateAwardWeeks();
    renderAwardsCenter();
}

function renderAwardsCenter() {
    const league = document.getElementById('awardcenter-league').value;
    const season = parseInt(document.getElementById('awardcenter-season').value, 10);
    const week = parseInt(document.getElementById('awardcenter-week').value, 10);
    document.getElementById('weekly-awards-grid').innerHTML = weeklyAwardCards(league, season, week).join('');
    document.getElementById('annual-awards-grid').innerHTML = annualAwardCards(league, season).join('');
    document.getElementById('career-awards-grid').innerHTML = careerAwardCards(league).join('');
    document.getElementById('weekly-awards-title').innerText = `📅 Weekly Awards • ${season} Week ${week || '?'}`;
    document.getElementById('annual-awards-title').innerText = `🗓️ Annual Awards • ${season}`;
    renderSleeperPosts(league, season, week);
}
