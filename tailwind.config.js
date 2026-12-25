// Tailwind settings for styles.css. docs/design.md explains when to use which color and font.
const { fontFamily } = require('tailwindcss/defaultTheme');

module.exports = {
  // Every file that builds markup: classes used only in JS (tab renderers, chat, awards) need to be here too
  content: ['./index.html', './*.js', './tabs/**/*.js'],
  darkMode: 'class',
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
