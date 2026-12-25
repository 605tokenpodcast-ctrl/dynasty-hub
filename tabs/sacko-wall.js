// tabs/sacko-wall.js: the Sacko in the Trophy Room: who finished last most often, and where.
// Classic script, loaded after utils.js and before app.js (see index.html). Top-level code here only
// declares functions/state; calls into app.js functions happen at runtime, after every script has loaded.

function renderSackoWall() {
    const rows = Object.values(managerFinishes()).filter(r => r.sacko.length)
        .sort((a, b) => b.sacko.length - a.sacko.length || a.owner.localeCompare(b.owner));
    document.getElementById('sacko-ranking').innerHTML = !rows.length ? emptyNote('No finished seasons yet.') : `<div class="card overflow-hidden">${dataTable({
        id: 'sacko-ranking', rows, first: 8, noun: 'managers', cols: [
            { label: 'Manager', html: r => managerLink(r.owner) },
            { label: 'Sackos', num: true, html: r => `💩 ${r.sacko.length}` }
        ],
        detail: r => finishList('Last place', r.sacko)
    })}</div>`;
}
