// tabs/offseason.js: Offseason home at the top of the Trophy Room tab: champions, countdowns, value risers and fallers, latest trades.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- TAB 1: OFFSEASON HOME ---
const OFFSEASON_MOVERS = 5, OFFSEASON_TRADES = 3;
let draftDates = null; // league -> { next: { season, status, start }, last: { season, start } }, see loadDraftDates

// { on, preview, season }: on from the moment every league has its champion (or a few days after the title games, if
// one result is late) until the next season kicks off. ?offseason=1 shows the page early, with the last finished season.
// Leagues that can't sync (RSO) don't hold it back: their results are added by hand, whenever that happens.
function offseasonState(now = Date.now()) {
    const played = Object.values(buildHubData().seasons).filter(st => !isHistoryOnly(st.league) && st.ranked.some(t => t.w + t.l + t.t > 0));
    const season = Math.max(0, ...played.map(st => st.season));
    if (!season) return { on: false, preview: false, season: 0 };
    const latest = played.filter(st => st.season === season);
    const over = latest.every(st => st.complete) || now > nflWeekSunday(season, LAST_PLAYOFF_WEEK) + OFFSEASON_GRACE_DAYS * 86400000;
    if (over && now < nflDate(season + 1, 'kickoff').ts) return { on: true, preview: false, season };
    const preview = new URLSearchParams(window.location.search).get('offseason') === '1' && played.some(st => st.season === season - 1);
    return { on: preview, preview, season: preview ? season - 1 : season };
}

function renderOffseasonHome() {
    const box = document.getElementById('offseason-home'), state = offseasonState();
    box.classList.toggle('hidden', !state.on);
    document.getElementById('nav-dashboard').textContent = state.on ? '🏆 Offseason & Trophies' : '🏆 Trophy Room';
    if (!state.on) { box.innerHTML = ''; return; }
    const seasons = Object.values(buildHubData().seasons).filter(st => st.season === state.season && st.ranked.length && (st.champ || !isHistoryOnly(st.league)));
    const crowned = seasons.filter(st => st.champ), kickoff = nflDate(currentOffseasonYear(state), 'kickoff');
    const titles = {};
    crowned.forEach(st => { titles[st.champ] = (titles[st.champ] || 0) + 1; });
    const most = Object.entries(titles).sort((a, b) => b[1] - a[1])[0], tied = Object.values(titles).filter(n => most && n === most[1]).length;
    const headline = !most ? '' : most[1] > 1 && tied === 1 ? `${most[0]} took ${most[1]} of the ${crowned.length} titles.`
        : most[1] === 1 ? `${crowned.length} leagues, ${crowned.length} different champions.` : `${crowned.length} titles went to ${Object.keys(titles).length} managers.`;
    box.innerHTML = `
        ${state.preview ? `<div class="bg-amber-500/10 border border-amber-500/40 rounded-xl p-4 text-sm text-amber-100">👀 <strong>Preview.</strong> The home page switches to this by itself once every ${state.season + 1} title game is final. Until then the champions shown are from ${state.season}; the rest is current. <a href="${window.location.pathname}" class="underline font-semibold">Back to the normal page</a></div>` : ''}
        <div>
            <h2 class="text-2xl font-bold">🏖️ The ${state.season} season is in the books</h2>
            <p class="text-slate-400 text-sm">${escHtml(headline)} The next kickoff is ${countdownWords(kickoff.ts)}.</p>
        </div>
        <section class="space-y-3">
            <h3 class="text-lg font-bold text-amber-300">🏆 The ${state.season} champions</h3>
            <div id="offseason-champs" class="grid grid-cols-2 lg:grid-cols-4 gap-3">${seasons.sort((a, b) => a.league.localeCompare(b.league)).map(championCard).join('')}</div>
            <div id="offseason-coaches" class="grid grid-cols-1 sm:grid-cols-2 gap-3">${['overall', 'regular'].map(mode => coachCard(state.season, mode)).join('')}</div>
        </section>
        <section class="space-y-3">
            <h3 class="text-lg font-bold text-slate-200">⏳ Countdown</h3>
            <div id="offseason-countdown"></div>
        </section>
        <section class="space-y-3">
            <h3 class="text-lg font-bold text-slate-200">💹 Dynasty value: risers and fallers</h3>
            <div id="offseason-movers"><p class="text-sm text-slate-400">Loading value history...</p></div>
        </section>
        <section class="space-y-3">
            <div class="flex justify-between items-baseline gap-3">
                <h3 class="text-lg font-bold text-slate-200">🤝 Latest trades</h3>
                <button type="button" onclick="switchTab('trades'); window.scrollTo(0, 0)" class="text-xs font-semibold text-accent hover:underline">All trades →</button>
            </div>
            <div id="offseason-trades" class="bg-cardbg border border-slate-700 rounded-xl p-4"><p class="text-sm text-slate-400">Grading the latest trades...</p></div>
        </section>`;
    renderCountdowns(state);
    renderOffseasonMovers(state);
    setTimeout(renderOffseasonTrades, 60); // grading takes a moment, and it's far down the page
    loadDraftDates().then(changed => { if (changed && document.getElementById('offseason-countdown')) renderCountdowns(state); });
}

// The year everything here counts down to: the draft and kickoff that come next
const currentOffseasonYear = state => state.season + (state.preview ? 2 : 1);

// "in 126 days", "tomorrow", "today"
function countdownWords(ts) {
    const d = daysUntil(ts);
    return d > 1 ? `in ${d} days` : d === 1 ? 'tomorrow' : 'today';
}

function championCard(st) {
    const label = `<p class="text-[11px] text-accent font-bold uppercase tracking-wider leading-tight">${escHtml(st.league)}</p>`;
    if (!st.champ) return `<div class="bg-cardbg border border-slate-700 rounded-xl p-3 sm:p-4 space-y-1.5 min-w-0">${label}<p class="text-sm text-slate-400">The champion isn't in the data yet.</p></div>`;
    const past = Object.values(buildHubData().seasons).filter(s => s.champ === st.champ && s.season <= st.season);
    const here = past.filter(s => s.league === st.league).length, defended = past.some(s => s.league === st.league && s.season === st.season - 1);
    const rounds = st.bracket.rounds, final = rounds.length && rounds[rounds.length - 1].name === 'Championship' ? rounds[rounds.length - 1].games[0] : null;
    const chip = (text, gold) => `<span class="inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold border ${gold ? 'bg-amber-500/15 border-amber-500/40 text-amber-200' : 'bg-slate-700/60 border-slate-600 text-slate-200'}">${text}</span>`;
    const chips = [
        defended ? chip('🔁 Back to back', true) : '',
        past.length === 1 ? chip('🎉 First title ever', true) : here === 1 ? chip('First title here') : chip(`${ordinalSuffix(here)} title here`)
    ].join('');
    return `
        <div class="bg-cardbg border border-amber-500/40 rounded-xl p-3 sm:p-4 flex flex-col gap-1.5 min-w-0">
            ${label}
            <p class="font-extrabold text-white text-base sm:text-lg leading-tight break-words">🏆 ${escHtml(st.champ)}</p>
            <p class="text-xs text-slate-300">${final ? `beat ${escHtml(st.runner)}, <span class="whitespace-nowrap">${Math.max(final.s1, final.s2).toFixed(2)} to ${Math.min(final.s1, final.s2).toFixed(2)}</span>` : st.runner ? `beat ${escHtml(st.runner)}` : ''}</p>
            <p class="flex flex-wrap gap-1">${chips}</p>
            <p class="flex flex-wrap gap-x-3 text-[11px] text-slate-400">${[st.third && `🥉 ${escHtml(st.third)}`, st.sacko && `💩 ${escHtml(st.sacko)}`].filter(Boolean).map(x => `<span class="whitespace-nowrap">${x}</span>`).join('')}</p>
            <button type="button" data-league="${escHtml(st.league)}" onclick="${isHistoryOnly(st.league) ? 'openSeasonReview' : 'goToRace'}(this.dataset.league, ${st.season})" class="mt-auto pt-1 text-left text-xs font-semibold text-accent hover:underline">How it was won →</button>
        </div>`;
}

function coachCard(season, mode) {
    const M = OVERALL_COACH_MODES[mode], S = overallCoachStandings(season, mode), top = S.rows[0];
    if (!top) return '';
    return `
        <button type="button" onclick="goToPage('awardcenter', '${mode === 'regular' ? 'regular-coach' : 'overall-coach'}')" class="text-left bg-cardbg border border-slate-700 hover:border-accent rounded-xl p-4 space-y-1 transition">
            <span class="block text-xs text-slate-400 font-semibold">${M.icon} ${M.title}${S.complete ? '' : ' (so far)'}</span>
            <span class="block font-extrabold text-white text-lg">${escHtml(top.owner)} <span class="text-sm font-semibold text-slate-400">${top.score.toFixed(1)}</span></span>
            <span class="block text-xs text-slate-300">${escHtml(overallCoachDetail(top, mode))}${S.rows[1] ? ` <span class="text-slate-400">• 2nd: ${escHtml(S.rows[1].owner)}</span>` : ''}</span>
            ${S.complete ? '' : `<span class="block text-xs text-amber-300">Waiting for the results of ${escHtml(S.waiting.join(', '))}</span>`}
        </button>`;
}

// Every Sleeper league's next and last draft, read from Sleeper itself: a commissioner can move a draft any time, and
// the data sync only runs once a week in the offseason. The last answer is kept for when Sleeper can't be reached.
function savedDraftDates() {
    if (!draftDates) try { draftDates = JSON.parse(chatStore('draftDates')) || {}; } catch (e) { draftDates = {}; }
    return draftDates;
}

// Resolves to true when Sleeper had something new
async function loadDraftDates() {
    const before = JSON.stringify(savedDraftDates());
    const leagues = Object.keys(globalMasterData).filter(lg => Array.isArray(globalMasterData[lg]) && leagueRules(lg).platform === 'sleeper');
    await Promise.all(leagues.map(async league => {
        try {
            const drafts = await chatFetchJson(`https://api.sleeper.app/v1/league/${leagueProfile(league)['League ID']}/drafts`);
            const pack = d => d && { season: Number(d.season), status: d.status, start: Number(d.start_time) || 0 };
            const newest = done => drafts.filter(d => (d.status === 'complete') === done).sort((a, b) => b.season - a.season || (b.start_time || 0) - (a.start_time || 0))[0];
            draftDates[league] = { next: pack(newest(false)) || null, last: pack(newest(true)) || null };
        } catch (e) { /* keep what we had */ }
    }));
    const after = JSON.stringify(draftDates);
    chatStore('draftDates', after);
    return after !== before;
}

// The next draft of a league: { kind: 'done' | 'live' | 'date' | 'none', ts, last }
function nextDraft(league, year) {
    const saved = savedDraftDates()[league] || {}, next = saved.next && saved.next.season === year ? saved.next : null;
    const last = saved.last && saved.last.start ? saved.last : null, typed = centralTime(leagueRules(league).rookie_draft_date);
    if ((last && last.season === year) || sectionRows(league, 'drafts').some(r => String(r[0]).trim() === String(year) && /^(rookie|redraft)/i.test(r[1]))) return { kind: 'done', ts: 0, last };
    if (next && ['drafting', 'paused'].includes(next.status)) return { kind: 'live', ts: next.start, last };
    const ts = typed || (next && next.start) || 0;
    return ts && daysUntil(ts) >= 0 ? { kind: 'date', ts, last } : { kind: 'none', ts: 0, last };
}

function renderCountdowns(state) {
    const box = document.getElementById('offseason-countdown'), year = currentOffseasonYear(state);
    const when = (ts, clock) => new Date(ts).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', ...(clock ? { hour: 'numeric', minute: '2-digit' } : {}) }) + (clock ? ' CT' : '');
    const days = ts => { const d = daysUntil(ts); return d > 0 ? `<span class="text-3xl font-black text-white">${d}</span> <span class="text-xs text-slate-400">day${d === 1 ? '' : 's'}</span>` : '<span class="text-xl font-black text-emerald-300">Today</span>'; };
    const tile = (icon, title, note, ts) => `
        <div class="bg-cardbg border border-slate-700 rounded-xl p-4 min-w-0">
            <p class="text-xs text-slate-400 font-semibold">${icon} ${title}</p>
            <p class="py-0.5">${days(ts)}</p>
            <p class="text-xs text-slate-300">${note}</p>
        </div>`;
    const draft = nflDate(year, 'draft'), kickoff = nflDate(year, 'kickoff');
    const tiles = [
        daysUntil(draft.ts) >= 0 ? tile('🎓', 'NFL Draft', `${when(draft.ts)}${draft.expected ? ' (expected)' : ''}${draft.city ? `, ${escHtml(draft.city)}` : ''}`, draft.ts) : '',
        tile('🏈', 'NFL kickoff', `${when(kickoff.ts)}${kickoff.expected ? ' (expected)' : ''}`, kickoff.ts)
    ];
    // A redraft league only shows up once its draft has a date, and so does a league that can't sync
    const drafts = Object.keys(globalMasterData).filter(lg => Array.isArray(globalMasterData[lg]) && (!isHistoryOnly(lg) || leagueRules(lg).rookie_draft_date))
        .map(league => ({ league, dynasty: leagueRules(league).type !== 'redraft', ...nextDraft(league, year) }))
        .filter(d => d.dynasty || d.kind === 'live' || d.kind === 'date');
    const order = { live: 0, date: 1, none: 2, done: 3 };
    drafts.sort((a, b) => order[a.kind] - order[b.kind] || a.ts - b.ts || a.league.localeCompare(b.league));
    const noDates = drafts.every(d => d.kind === 'none');
    box.innerHTML = `
        <div class="grid grid-cols-2 gap-3 pb-3">${tiles.join('')}</div>
        <div class="bg-cardbg border border-slate-700 rounded-xl p-4 space-y-3">
            <div>
                <h4 class="font-bold text-white">🎯 ${year} ${drafts.every(d => d.dynasty) ? 'rookie drafts' : 'drafts'}</h4>
                <p class="text-xs text-slate-400">${noDates ? 'No dates yet. A countdown starts here as soon as a commissioner sets the draft time on Sleeper.' : 'Straight from each league\'s draft room on Sleeper, in Central time.'}</p>
            </div>
            <div id="offseason-drafts" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">${drafts.map(d => draftRowHtml(d, year, when, days, noDates)).join('')}</div>
            <button type="button" onclick="switchTab('picks'); window.scrollTo(0, 0)" class="text-xs font-semibold text-accent hover:underline">Full draft order and every traded pick →</button>
        </div>`;
}

function draftRowHtml(d, year, when, days, noDates) {
    const pick = (slot, text, note = '') => `<span class="whitespace-nowrap"><span class="font-mono font-bold text-amber-300">${slot}</span> ${escHtml(text)}${note ? ` <span class="text-slate-400">${escHtml(note)}</span>` : ''}</span>`;
    let line = '', picks = [];
    if (d.kind === 'done') {
        line = `Done${d.last && d.last.season === year ? `, ${when(d.last.start)}` : ''}`;
        picks = sectionRows(d.league, 'drafts').filter(r => String(r[0]).trim() === String(year) && /^(rookie|redraft)$/i.test(String(r[1]).trim())).sort((a, b) => a[3] - b[3]).slice(0, 3)
            .map(r => pick(`${r[2]}.${String(r[3]).padStart(2, '0')}`, String(r[5]).replace(/\s*\([^()]*\)$/, ''), `to ${getMasterOwner(r[4])}`));
    } else {
        line = d.kind === 'live' ? 'The draft room is open' : d.kind === 'date' ? when(d.ts, true) : noDates ? '' : 'No date yet';
        if (d.kind === 'none' && d.last) line += `${line ? '. ' : ''}Last one: ${new Date(d.last.start).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' })}`;
        const top = d.dynasty ? rookieTopPicks(d.league) : null;
        if (top && top.year === year) picks = top.picks.map(p => pick(p.slot, p.holder, p.via ? `via ${p.via}` : ''));
    }
    return `
        <div class="flex items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-lg px-3 py-2.5">
            <div class="min-w-0 space-y-1">
                <p class="font-bold text-sm text-white">${escHtml(d.league)}</p>
                ${line ? `<p class="text-xs text-slate-300">${escHtml(line)}</p>` : ''}
                ${picks.length ? `<p class="text-xs text-slate-200 flex flex-wrap gap-x-3 gap-y-0.5">${picks.join('')}</p>` : ''}
            </div>
            <div class="shrink-0 text-right">${d.kind === 'live' ? '<span class="text-sm font-black text-emerald-300">On now</span>' : d.kind === 'date' ? days(d.ts) : d.kind === 'done' ? '✅' : ''}</div>
        </div>`;
}

// Dynasty teams that gained and lost the most, since the season ended or, right after it, over the last month
async function renderOffseasonMovers(state) {
    const history = await loadValueHistory(), box = document.getElementById('offseason-movers');
    if (!box) return;
    const days = Object.keys(history).sort(), last = days[days.length - 1];
    const shift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
    const end = new Date(nflWeekSunday(state.season, LAST_PLAYOFF_WEEK) + 36 * 3600000).toISOString().slice(0, 10);
    const sinceEnd = last && !state.preview && last >= shift(end, 14);
    const from = last && days.filter(d => d <= (sinceEnd ? end : shift(last, -30))).pop();
    const leagues = Object.keys(globalMasterData).filter(lg => Array.isArray(globalMasterData[lg]) && leagueRules(lg).type !== 'redraft');
    const movers = from ? valueMovers(history, from, last, leagues) : [];
    if (movers.length < 2) { box.innerHTML = '<p class="text-sm text-slate-400">No value history to compare yet.</p>'; return; }
    const k = v => `${(v / 1000).toFixed(1)}k`, label = d => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const up = movers.filter(m => m.diff > 0).slice(0, OFFSEASON_MOVERS), down = movers.filter(m => m.diff < 0).reverse().slice(0, OFFSEASON_MOVERS);
    const max = Math.max(...[...up, ...down].map(m => Math.abs(m.pct)));
    const row = (m, rise) => `
        <div class="space-y-1">
            <p class="flex justify-between gap-3 text-sm"><span class="min-w-0 truncate"><strong class="text-white">${escHtml(m.owner)}</strong> <span class="text-xs text-slate-400">${escHtml(m.league)}</span></span><span class="shrink-0 font-bold ${rise ? 'text-emerald-300' : 'text-rose-300'}">${rise ? '▲' : '▼'} ${Math.abs(100 * m.pct).toFixed(1)}%</span></p>
            <div class="flex items-center gap-2"><div class="flex-1 h-1.5 rounded bg-slate-900"><div class="h-1.5 rounded ${rise ? 'bg-emerald-500' : 'bg-rose-500'}" style="width:${(100 * Math.abs(m.pct) / max).toFixed(1)}%"></div></div><span class="shrink-0 w-24 text-right text-[11px] text-slate-400">${k(m.then)} to ${k(m.now)}</span></div>
        </div>`;
    const card = (title, list, rise, id) => `
        <div class="bg-cardbg border border-slate-700 rounded-xl p-4 space-y-3 min-w-0">
            <h4 class="font-bold text-white">${title}</h4>
            <div id="${id}" class="space-y-3">${list.map(m => row(m, rise)).join('') || '<p class="text-sm text-slate-400">Nobody.</p>'}</div>
        </div>`;
    box.innerHTML = `
        <p class="text-xs text-slate-400 pb-3">Roster and future picks together, ${sinceEnd ? 'since the season ended' : 'over the last 30 days'} (${label(from)} to ${label(last)}).</p>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">${card('📈 Biggest risers', up, true, 'offseason-risers')}${card('📉 Biggest fallers', down, false, 'offseason-fallers')}</div>`;
}

function renderOffseasonTrades() {
    const box = document.getElementById('offseason-trades');
    if (!box) return;
    const trades = [...buildHubData().trades].sort((a, b) => b.ts - a.ts).slice(0, OFFSEASON_TRADES);
    box.innerHTML = trades.length
        ? `<div class="space-y-4 divide-y divide-slate-700">${trades.map(t => { const g = hubTradeGrades(t); return tradeCardHtml(t.row, t.league, dealGradeHtml(g.deal) + outcomeGradeHtml(g.outcome)); }).join('')}</div>`
        : '<p class="text-sm text-slate-400">No trades yet.</p>';
}
