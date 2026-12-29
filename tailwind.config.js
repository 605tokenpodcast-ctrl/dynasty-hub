// Tailwind settings for styles.css. docs/design.md explains when to use which color and font.
const { fontFamily } = require('tailwindcss/defaultTheme');

// Large text (the class text-large on <html>) makes everything 15% bigger, so a screen has room for as much as one that is
// 15% narrower. The variants below take that into account
const NORMAL = ':where(html:not(.text-large)) &', LARGE = ':where(html.text-large) &';

// Every color of the site in the dark and in the light theme. The names are those of the dark one: white is the strongest text,
// which is nearly black in the light theme, and slate-400 is the quietest in both. In CSS and in charts: rgb(var(--slate-400))
const COLORS = {
  darkbg: ['#0b1220', '#f2f5fa'],      // the page
  cardbg: ['#131c2e', '#ffffff'],      // cards, the menu and panels
  well: ['#0d1524', '#f6f8fc'],        // boxes and controls inside a card
  raised: ['#1c2840', '#e5ebf5'],      // hovered, selected or on top of a card
  line: ['#26344d', '#dae1ec'],        // borders and dividers
  field: ['#3d4f70', '#9aa7bc'],       // borders of what takes input: they stand out more than those of a box
  accent: ['#6ba6ff', '#1d56c9'],      // links and marks
  white: ['#ffffff', '#0f172a'],
  'slate-50': ['#f8fafc', '#0f172a'],
  'slate-100': ['#f1f5f9', '#1b263b'],
  'slate-200': ['#e2e8f0', '#2a3850'],
  'slate-300': ['#cbd5e1', '#3a4963'],
  'slate-400': ['#94a3b8', '#526077'],
  'slate-500': ['#64748b', '#64748b'],
  'slate-600': ['#475569', '#8290a8'],
  'emerald-200': ['#a7f3d0', '#065040'],
  'emerald-300': ['#6ee7b7', '#056246'],
  'rose-200': ['#fecdd3', '#961338'],
  'rose-300': ['#fda4af', '#b01139'],
  'amber-200': ['#fde68a', '#7c3f0c'],
  'amber-300': ['#fcd34d', '#8f4508'],
  gold: ['#fcd34d', '#b7791f'], // the same as a surface: a bar or a dot, not text
  'sky-200': ['#bae6fd', '#0b5077'],
  scrollbar: ['#33425f', '#b4bfd0']
};
const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(' ');
const variables = theme => Object.fromEntries(Object.entries(COLORS).map(([name, themes]) => [`--${name}`, channels(themes[theme])]));
const color = name => `rgb(var(--${name}) / <alpha-value>)`;
const shades = hue => Object.fromEntries(Object.keys(COLORS).filter(name => name.startsWith(`${hue}-`)).map(name => [name.slice(hue.length + 1), color(name)]));

module.exports = {
  // Every file that builds markup: classes used only in JS (tab renderers, chat, awards) need to be here too
  content: ['./index.html', './*.js', './tabs/**/*.js'],
  darkMode: 'class',
  plugins: [({ addVariant, addBase }) => {
    addBase({ ':root': variables(0), 'html.light': variables(1) });
    addVariant('xs', [`@media (min-width: 360px) { ${NORMAL} }`, '@media (min-width: 414px) { & }']); // as much room as most phones have
    addVariant('narrow', ['@media (max-width: 379px) { & }', `@media (max-width: 439px) { ${LARGE} }`]); // a phone with no room for two lists side by side
    addVariant('tight', ['@media (max-width: 359px) { & }', `@media (max-width: 413px) { ${LARGE} }`]); // less room than that: the opposite of xs:
    addVariant('stacked', '@media (max-width: 1471px) { &:is(html.text-large *) }'); // large text on a laptop, where boxes side by side get too narrow. It wins from lg: and xl:
  }],
  theme: {
    extend: {
      colors: {
        ...Object.fromEntries(Object.keys(COLORS).filter(name => !name.includes('-') && name !== 'accent').map(name => [name, color(name)])),
        accent: { DEFAULT: color('accent'), strong: '#2563eb' }, // strong: behind on-accent, in both themes
        'on-accent': '#ffffff',
        ...Object.fromEntries(['slate', 'emerald', 'rose', 'amber', 'sky'].map(hue => [hue, shades(hue)])) // their other shades are Tailwind's own, the same in both themes
      },
      fontFamily: {
        sans: ['Inter', ...fontFamily.sans],
        display: ['"Barlow Semi Condensed"', 'Inter', ...fontFamily.sans]
      }
    }
  }
};
