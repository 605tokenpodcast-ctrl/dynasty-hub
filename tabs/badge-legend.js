// tabs/badge-legend.js: the badges on the Managers page: how each one is earned (BADGE_RULES in config.js), and who has it.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

// Everyone with a badge, the most first: [{ owner, badge }]
function badgeHolders(name) {
    return Object.entries(computeManagerBadges()).map(([owner, badges]) => ({ owner, badge: badges.find(b => b.name === name) }))
        .filter(h => h.badge).sort((a, b) => b.badge.value - a.badge.value || a.owner.localeCompare(b.owner));
}

function renderBadgeLegend() {
    document.getElementById('badge-legend-list').innerHTML = BADGE_RULES.map(rule => {
        const n = badgeHolders(rule.name).length;
        return `
        <li class="py-3">
            <p class="flex items-center justify-between gap-3">${badgeButton(rule)}<span class="note">${n ? plural(n, 'manager') : 'Nobody yet'}</span></p>
            <p class="mt-1.5">${escHtml(rule.rule)}</p>
        </li>`;
    }).join('');
}

function openBadge(name) {
    const rule = BADGE_RULES.find(b => b.name === name), holders = badgeHolders(name), known = searchIndex().managers;
    openPanel({
        title: `${rule.icon} ${rule.name}`,
        sub: escHtml(rule.rule),
        body: !holders.length ? emptyNote('Nobody has earned it yet.') : `<ul class="divided">${holders.map(({ owner, badge }) => `
            <li class="flex items-baseline justify-between gap-3 py-3">
                <div class="min-w-0">
                    <p class="break-words">${managerLink(owner)}</p>
                    ${known[owner].now.size ? '' : `<p class="note">Last played in ${Math.max(...known[owner].seasons)}</p>`}
                </div>
                <span class="whitespace-nowrap font-semibold tabular-nums text-slate-200">${escHtml(badge.label || '×1')}</span>
            </li>`).join('')}</ul>`
    });
}
