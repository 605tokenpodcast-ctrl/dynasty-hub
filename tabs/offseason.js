// tabs/offseason.js: the top of the Home page from the last title game until the next kickoff: countdowns, the champions,
// the coming rookie drafts, value risers and fallers, the latest trades and the best coaches.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// --- HOME: OFFSEASON ---
const OFFSEASON_MOVERS = 5;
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
    const box = document.getElementById('offseason-home'), state = offseasonState(), { season } = state;
    box.classList.toggle('hidden', !state.on);
    if (!state.on) { box.innerHTML = ''; return; }
    const seasons = Object.values(buildHubData().seasons).filter(st => st.season === season && st.ranked.length && (st.champ || !isHistoryOnly(st.league)))
        .sort((a, b) => a.league.localeCompare(b.league));
    document.getElementById('home-head').innerHTML = offseasonHeadHtml(state, seasons);
    box.innerHTML = `
        <div id="offseason-tiles" class="flex flex-wrap gap-3 *:flex-1 *:basis-36"></div>
        <section id="offseason-champions" class="space-y-4 rounded-xl">
            <div>
                <h2 class="section-title">The ${season} champions</h2>
                <p class="section-sub">Pick a league to see how the title was won.</p>
            </div>
            <div id="offseason-champs" class="card divided md:grid md:grid-cols-2 md:gap-3 md:border-0 md:bg-transparent lg:grid-cols-3">${seasons.map(championCard).join('')}</div>
            <p>${pageLink('dashboard', 'Every champion and Sacko')}</p>
        </section>
        <section id="offseason-countdown" class="space-y-4 rounded-xl"></section>
        <section id="offseason-movers" class="space-y-4 rounded-xl">${moversHead('Loading the value history.')}</section>
        <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section id="offseason-trades" class="card card-pad flex flex-col gap-4">
                <h2 class="section-title">Latest trades</h2>
                <div id="home-trades" class="divided"><p class="note">Grading the latest trades.</p></div>
                <p class="mt-auto">${pageLink('trades', 'All trades')}</p>
            </section>
            <section id="offseason-coaches" class="card card-pad flex flex-col gap-4">
                <div>
                    <h2 class="section-title">Best coaches of ${season}</h2>
                    <p class="section-sub">Scored on standings and points across all their leagues. Overall also counts playoffs and titles.</p>
                </div>
                <div class="divided">${['overall', 'regular'].map(mode => coachHtml(season, mode)).join('')}</div>
                <p class="mt-auto">${pageLink('awardcenter', 'Full standings and past winners', { to: 'overall-coach' })}</p>
            </section>
        </div>`;
    renderCountdowns(state);
    renderOffseasonMovers(state);
    setTimeout(renderHomeTrades, 60); // grading takes a moment, and it's far down the page
    loadDraftDates().then(changed => { if (changed && document.getElementById('offseason-countdown')) renderCountdowns(state); });
}

function offseasonHeadHtml({ season, preview }, seasons) {
    const titles = titlesLine(seasons.map(st => st.champ).filter(Boolean));
    return `
        ${preview ? `
        <div class="card card-pad flex items-start gap-3 text-sm text-slate-300">
            ${icon('info', 'text-accent')}
            <p>This is a preview. Home switches to this page once every ${season + 1} title game is final. The champions and coaches below are from ${season}, and the rest is current. <a href="?tab=home" class="link">Back to the normal page</a></p>
        </div>` : ''}
        <div class="page-head">
            <div>
                <p class="text-sm font-semibold text-accent">Offseason</p>
                <h1 class="page-title mt-1">The ${season} season is in the books</h1>
                ${titles ? `<p class="page-sub">${titles}</p>` : ''}
            </div>
            <div class="flex flex-wrap gap-2">
                <a href="?tab=picks" data-go="picks" class="btn btn-primary">${icon('ticket')}Draft picks</a>
                <a href="?tab=awardcenter" data-go="awardcenter" class="btn">${icon('medal')}Annual awards</a>
            </div>
        </div>`;
}

// "KillerCards won 2 of the 9 titles.", "9 leagues, 9 different champions."
function titlesLine(champs) {
    const count = {};
    champs.forEach(o => { count[o] = (count[o] || 0) + 1; });
    const [most, next] = Object.entries(count).sort((a, b) => b[1] - a[1]);
    if (champs.length < 2) return '';
    if (most[1] === 1) return `${champs.length} leagues, ${champs.length} different champions.`;
    return next && next[1] === most[1] ? `${champs.length} titles went to ${Object.keys(count).length} managers.` : `${managerLink(most[0])} won ${most[1]} of the ${champs.length} titles.`;
}

// The year everything here counts down to: the draft and kickoff that come next
const currentOffseasonYear = state => state.season + (state.preview ? 2 : 1);

// --- The champions ---
// Picking a card opens how the title was won: the title race, or the season review where there is no race to show
function championCard(st) {
    const { league, season, champ, runner } = st, final = titleGame(st);
    const past = Object.values(buildHubData().seasons).filter(s => s.champ === champ && s.season <= season), here = past.filter(s => s.league === league);
    const tags = `${here.some(s => s.season === season - 1) ? '<span class="tag tag-gold">Back to back</span>' : ''}
        ${past.length === 1 ? '<span class="tag tag-gold">First title ever</span>' : `<span class="tag">${here.length === 1 ? 'First' : ordinalSuffix(here.length)} title here</span>`}`;
    const score = final && gameLink(league, season, final.weekNum, champ, `${Math.max(final.s1, final.s2).toFixed(2)} – ${Math.min(final.s1, final.s2).toFixed(2)}`, { cls: 'relative z-10 whitespace-nowrap underline decoration-slate-500/60 decoration-dotted underline-offset-4 hover:text-accent' });
    return `
        <div class="relative flex items-center gap-3 px-4 py-2 md:rounded-xl md:border md:border-line md:bg-cardbg md:py-4 md:hover:border-accent/60 md:hover:bg-raised/60">
            <div class="min-w-0 flex-1">
                <h3 class="note"><button type="button" data-league="${escHtml(league)}" onclick="${isHistoryOnly(league) ? 'openSeasonReview' : 'goToRace'}(this.dataset.league, ${season})" class="stretch text-left">${escHtml(league)}</button></h3>
                ${champ ? `
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p class="flex min-w-0 gap-2"><span aria-hidden="true">🏆</span>${managerLink(champ, { cls: 'name-link relative z-10 min-w-0 break-words' })}</p>
                    ${tags}
                </div>
                <p class="note">${[score, runner && `over ${managerLink(runner, { cls: 'name-link relative z-10 font-normal text-slate-400' })}`].filter(Boolean).join(' ')}</p>` : '<p class="text-sm text-slate-300">The result of the final isn\'t in yet.</p>'}
            </div>
            ${icon('right', 'text-slate-400')}
        </div>`;
}

function coachHtml(season, mode) {
    const M = OVERALL_COACH_MODES[mode], S = overallCoachStandings(season, mode), [top, ...others] = S.rows;
    if (!top) return '';
    return `
        <div class="space-y-1 py-4 first:pt-0 last:pb-0">
            <h3 class="card-title"><span class="mr-1.5" aria-hidden="true">${M.icon}</span>${M.title}</h3>
            <p class="flex items-baseline justify-between gap-4">${managerLink(top.owner)}<span class="font-display text-2xl font-semibold tabular-nums text-white">${top.score.toFixed(1)}</span></p>
            <p class="note">${detailHtml(overallCoachDetail(top, mode))}</p>
            ${others.length ? `<p class="note">${others.slice(0, 2).map((r, i) => `${ordinalSuffix(i + 2)}: ${managerLink(r.owner)}, ${r.score.toFixed(1)}`).join('. ')}.</p>` : ''}
            ${S.complete ? '' : `<p class="note !text-amber-300">So far. Still waiting for the results of ${nameList(S.waiting.map(escHtml))}.</p>`}
        </div>`;
}

// --- Countdowns and drafts ---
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

const daysLeft = ts => daysUntil(ts) > 0 ? plural(daysUntil(ts), 'day') : 'Today';
const centralDay = (ts, options) => new Date(ts).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', ...options });
const draftClock = ts => `${centralDay(ts, { weekday: 'short', hour: 'numeric', minute: '2-digit' })} CT`;

// The countdown tiles at the top, and the section with every league's coming rookie draft
function renderCountdowns(state) {
    const year = currentOffseasonYear(state), nfl = { draft: nflDate(year, 'draft'), kickoff: nflDate(year, 'kickoff') };
    // A redraft league only shows up once its draft has a date, and so does a league that can't sync
    const drafts = Object.keys(globalMasterData).filter(lg => Array.isArray(globalMasterData[lg]) && (!isHistoryOnly(lg) || leagueRules(lg).rookie_draft_date))
        .map(league => ({ league, dynasty: leagueRules(league).type !== 'redraft', ...nextDraft(league, year) }))
        .filter(d => d.dynasty || d.kind === 'live' || d.kind === 'date');
    const order = { live: 0, date: 1, none: 2, done: 3 }, next = drafts.sort((a, b) => order[a.kind] - order[b.kind] || a.ts - b.ts || a.league.localeCompare(b.league))[0];
    const nflTile = (name, { ts, city, expected }) => statTile(name, daysLeft(ts), `${centralDay(ts, { weekday: 'short' })}${expected ? ' (expected)' : ''}${city ? ` in ${escHtml(city)}` : ''}`);
    document.getElementById('offseason-tiles').innerHTML = [
        next && next.kind === 'live' ? statTile(`${escHtml(next.league)} draft`, 'On now', 'The draft room is open') : '',
        next && next.kind === 'date' ? statTile(`${escHtml(next.league)} draft`, daysLeft(next.ts), draftClock(next.ts)) : '',
        daysUntil(nfl.draft.ts) >= 0 ? nflTile('NFL Draft', nfl.draft) : '',
        nflTile('NFL kickoff', nfl.kickoff)
    ].join('');
    const all = kind => drafts.every(d => d.kind === kind), done = all('done');
    document.getElementById('offseason-countdown').innerHTML = `
        <div>
            <h2 class="section-title">${year} ${drafts.every(d => d.dynasty) ? 'rookie drafts' : 'drafts'}</h2>
            <p class="section-sub">${done ? 'All done. These were the first three picks.' : `Who has the first three picks, trades included.${all('none') ? ' No dates yet: a countdown starts here once a commissioner sets the draft time on Sleeper.' : ''}`}</p>
        </div>
        <div id="offseason-drafts" class="card overflow-hidden">${draftsTableHtml(drafts, year, all('none'), done)}</div>
        <p>${done ? pageLink('drafts', 'Every pick, graded') : pageLink('picks', 'Full draft order and every traded pick')}</p>`;
}

function draftsTableHtml(drafts, year, noDates, done) {
    const rows = drafts.map(d => ({ ...d, when: draftWhen(d, year, noDates), picks: firstPicks(d, year) }));
    const left = { live: () => '<span class="tag tag-live">On now</span>', date: d => `<span class="whitespace-nowrap font-semibold text-white">${daysLeft(d.ts)}</span>`, done: () => '<span class="tag tag-good">Done</span>', none: () => '–' };
    const pick = (label, i, from) => ({ label, from, html: d => d.picks[i] ? `<div class="min-w-[7rem]">${d.picks[i]}</div>` : '–' });
    return dataTable({
        id: 'offseason-drafts', rows, cols: [
            { label: 'League', html: d => `${leagueLink(d.league)}${d.when ? `<span class="note block md:hidden">${d.when}</span>` : ''}` },
            ...(rows.some(d => d.when) ? [{ label: 'Draft day', from: 'md', fold: false, html: d => d.when || '–' }] : []),
            ...(noDates || done ? [] : [{ label: 'Countdown', html: d => left[d.kind](d) }]),
            pick('1.01', 0, noDates || done ? undefined : 'sm'), pick('1.02', 1, 'md'), pick('1.03', 2, 'md')
        ]
    });
}

function draftWhen({ kind, ts, last }, year, noDates) {
    const day = last ? centralDay(last.start, { year: 'numeric' }) : '';
    if (kind === 'live') return 'The draft room is open';
    if (kind === 'date') return draftClock(ts);
    if (kind === 'done') return last && last.season === year ? day : '';
    return [!noDates && 'No date yet', day && `Last one: ${day}`].filter(Boolean).join('. ');
}

// The first three picks of a league's draft: who holds them or, once it's over, who was taken
function firstPicks({ league, kind, dynasty }, year) {
    const under = (word, owner) => `<span class="note block">${word} ${managerLink(owner, { cls: 'text-left hover:text-accent' })}</span>`;
    if (kind === 'done') return sectionRows(league, 'drafts').filter(r => String(r[0]).trim() === String(year) && /^(rookie|redraft)$/i.test(String(r[1]).trim())).sort((a, b) => a[3] - b[3]).slice(0, 3)
        .map(r => playerLink(String(r[5]).replace(/\s*\([^()]*\)$/, '')) + under('to', getMasterOwner(r[4])));
    const top = dynasty ? rookieTopPicks(league) : null;
    return top && top.year === year ? top.picks.map(p => managerLink(p.holder) + (p.via ? under('via', p.via) : '')) : [];
}

// --- Value risers and fallers ---
const moversHead = text => `
    <div>
        <h2 class="section-title">Risers and fallers</h2>
        <p class="section-sub">${text}</p>
    </div>`;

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
    if (movers.length < 2) { box.innerHTML = moversHead('There are no older values to compare with yet.'); return; }
    const label = d => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    box.innerHTML = `
        ${moversHead(`How much teams gained or lost in trade value ${sinceEnd ? 'since the season ended' : 'over the last 30 days'} (${label(from)} to ${label(last)}), players and future picks together.`)}
        <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
            ${moversCard('Risers', 'offseason-risers', movers.filter(m => m.diff > 0))}
            ${moversCard('Fallers', 'offseason-fallers', movers.filter(m => m.diff < 0).reverse())}
        </div>
        <p><button type="button" onclick="goToValueTrend()" class="link-row">Every team's value over time${icon('arrow-right')}</button></p>`;
}

function moversCard(title, id, movers) {
    const k = v => `${(v / 1000).toFixed(1)}k`;
    return `
        <div class="card card-pad">
            <h3 class="card-title">${title}</h3>
            <ol id="${id}" class="divided mt-1">${movers.slice(0, OFFSEASON_MOVERS).map(m => `
                <li class="flex items-start justify-between gap-4 py-2.5 text-sm last:pb-0">
                    <span class="min-w-0 break-words">${managerLink(m.owner)}<span class="note block">${leagueLink(m.league, { cls: 'text-left hover:text-accent' })}</span></span>
                    <span class="shrink-0 text-right tabular-nums"><span class="font-bold ${m.diff > 0 ? 'text-emerald-300' : 'text-rose-300'}">${m.diff > 0 ? '▲' : '▼'} ${Math.abs(100 * m.pct).toFixed(1)}%</span><span class="note block">${k(m.then)} to ${k(m.now)}</span></span>
                </li>`).join('') || '<li class="note py-2.5">Nobody.</li>'}</ol>
        </div>`;
}

// Power Rankings, on the chart of every team's value over time
function goToValueTrend() {
    chatStore('powerMode', 'trend');
    document.getElementById('power-mode').value = 'trend';
    renderedTabs.delete('power');
    goToPage('power');
}
