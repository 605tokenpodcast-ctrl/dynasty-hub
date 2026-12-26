// display.js: how the site looks on this device: dark or light, and the size of the text. Both are picked at the end of the
// menu and remembered. The script in the <head> of index.html sets the same two classes before anything is drawn.
// Classic script, loaded after ui.js and chat.js and before app.js (see index.html).

// The browser's own bar around the page gets the color of the page
function showDisplay() {
    const light = chatStore('dh-theme') === 'light', large = chatStore('dh-text') === 'large', { classList } = document.documentElement;
    const wasLarge = classList.contains('text-large');
    classList.toggle('light', light);
    classList.toggle('text-large', large);
    const [r, g, b] = getComputedStyle(document.documentElement).getPropertyValue('--darkbg').trim().split(' ').map(Number);
    document.querySelector('meta[name="theme-color"]').content = `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
    pickSegment('theme-choice', light ? 'light' : 'dark');
    pickSegment('text-choice', large ? 'large' : 'normal');
    if (large !== wasLarge) pageWidthChanged(); // the charts have another width then (app.js)
}

// 'dark' or 'light'
function setTheme(theme) {
    chatStore('dh-theme', theme);
    showDisplay();
}

// 'normal' or 'large'
function setTextSize(size) {
    chatStore('dh-text', size);
    showDisplay();
}

// From the end of a page to the two choices. On a wide screen the menu is always there
function showDisplayChoices() {
    if (!matchMedia('(min-width: 1280px)').matches) toggleNavMenu(true);
    document.querySelector('#theme-choice [aria-pressed="true"]').focus();
}
