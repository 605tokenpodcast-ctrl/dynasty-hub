// Tailwind settings for styles.css. docs/design.md explains when to use which color and font.
const { fontFamily } = require('tailwindcss/defaultTheme');

// Large text (the class text-large on <html>) makes everything 15% bigger, so a screen has room for as much as one that is
// 15% narrower. The variants below take that into account
const NORMAL = ':where(html:not(.text-large)) &', LARGE = ':where(html.text-large) &';

module.exports = {
  // Every file that builds markup: classes used only in JS (tab renderers, chat, awards) need to be here too
  content: ['./index.html', './*.js', './tabs/**/*.js'],
  darkMode: 'class',
  plugins: [({ addVariant }) => {
    addVariant('xs', [`@media (min-width: 360px) { ${NORMAL} }`, '@media (min-width: 414px) { & }']); // as much room as most phones have
    addVariant('narrow', ['@media (max-width: 379px) { & }', `@media (max-width: 439px) { ${LARGE} }`]); // a phone with no room for two lists side by side
    addVariant('tight', ['@media (max-width: 359px) { & }', `@media (max-width: 413px) { ${LARGE} }`]); // less room than that: the opposite of xs:
    addVariant('stacked', '@media (max-width: 1471px) { html.text-large & }'); // large text on a laptop, where boxes side by side get too narrow. It wins from lg: and xl:
  }],
  theme: {
    extend: {
      colors: {
        darkbg: '#0b1220',  // the page
        cardbg: '#131c2e',  // cards, the menu and panels
        well: '#0d1524',    // boxes and controls inside a card
        raised: '#1c2840',  // hovered, selected or on top of a card
        line: '#26344d',    // borders and dividers
        field: '#3d4f70',   // borders of what takes input: a bit brighter, so it stands out from a box
        accent: { DEFAULT: '#6ba6ff', strong: '#2563eb' } // DEFAULT: links and marks. strong: behind white text
      },
      fontFamily: {
        sans: ['Inter', ...fontFamily.sans],
        display: ['"Barlow Semi Condensed"', 'Inter', ...fontFamily.sans]
      }
    }
  }
};
