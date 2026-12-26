// display.js: how the site looks on this device: dark or light, and the size of the text. Both are picked at the end of the
// menu and remembered. The script in the <head> of index.html sets the same two classes before anything is drawn.
// Classic script, loaded after ui.js and chat.js and before app.js (see index.html).

let displayPicks = {}; // what was picked since the page opened: it counts, even where the browser doesn't let the site remember it
const displayPick = key => displayPicks[key] || chatStore(key);

// The browser's own bar around the page gets the color of the page
function showDisplay() {
    const light = displayPick('dh-theme') === 'light', large = displayPick('dh-text') === 'large', { classList } = document.documentElement;
    const wasLarge = classList.contains('text-large');
    classList.toggle('light', light);
    classList.toggle('text-large', large);
    const [r, g, b] = getComputedStyle(document.documentElement).getPropertyValue('--darkbg').trim().split(' ').map(Number);
    document.querySelector('meta[name="theme-color"]').content = `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
    pickSegment('theme-choice', light ? 'light' : 'dark');
    pickSegment('text-choice', large ? 'large' : 'normal');
    if (large !== wasLarge) pageWidthChanged(); // the charts have another width then (app.js)
}

function pickDisplay(key, value) {
    displayPicks[key] = value;
    chatStore(key, value);
    showDisplay();
}

// 'dark' or 'light'
function setTheme(theme) {
    pickDisplay('dh-theme', theme);
}

// 'normal' or 'large'. The menu gets longer or shorter with it, and the two choices stay in view
function setTextSize(size) {
    pickDisplay('dh-text', size);
    document.querySelector('.nav-look').scrollIntoView({ block: 'nearest' });
}

// Picked in another window of the site
function followDisplay(e) {
    if (!['dh-theme', 'dh-text', null].includes(e.key)) return;
    displayPicks = {};
    showDisplay();
}

// From the end of a page to the two choices. On a wide screen the menu is always there, so they light up for a moment
function showDisplayChoices() {
    if (!matchMedia('(min-width: 1280px)').matches) toggleNavMenu(true);
    document.querySelector('#theme-choice [aria-pressed="true"]').focus();
    const box = document.querySelector('.nav-look');
    box.classList.add('found');
    setTimeout(() => box.classList.remove('found'), 1600);
}
