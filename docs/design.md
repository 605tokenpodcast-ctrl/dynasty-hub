# How the site looks and reads

Everything on the site is built from the same few pieces, so a new section looks right without new styling. The classes
are in `styles/tailwind.css`, the functions in `ui.js`. Run `npm run build:css` after using a class for the first time,
and write class names out in full: Tailwind only finds whole names (`'text-' + color` doesn't work).

## The page

```html
<div id="tab-luck" class="hidden space-y-8">
    <div class="page-head">
        <div>
            <h1 class="page-title">Luck & All-Play</h1>
            <p class="page-sub">One sentence on what this page answers.</p>
        </div>
        <div class="toolbar">
            <label class="field"><span>League</span><select id="..." name="league" onchange="..." class="control"></select></label>
        </div>
    </div>
    <section class="space-y-4">
        <div class="section-head">
            <div><h2 class="section-title">Luckiest teams</h2><p class="section-sub">What the numbers mean, in a line.</p></div>
        </div>
        <div class="card">...</div>
    </section>
</div>
```

- Headings: `h1.page-title` once per page, `h2.section-title` for sections, `h3.card-title` in cards. Small labels are `.eyebrow`.
- Boxes: `.card` on the page (`.card-pad` for its padding), `.well` inside a card. Never a card in a card. `.divided` puts lines between its children.
- Space: `space-y-8` to `space-y-10` between sections, `space-y-4` inside one, `gap-4` between cards.
- The most useful thing comes first. How something is worked out goes in an `expander` at the end of its section.

### How a page opens

- A page that someone picks opens with `openPage(tab, then)` (`app.js`, `goToPage` and `openLink` use it): its title, its filters and "Loading the page." show right away, and the rest is drawn once they are on the screen. So the title and the filters stand in `index.html`. What comes after that, like going to a section, belongs in `then`.
- `switchTab(tab)` does the same in one go: for the first page, for Back, and in the tests.
- A page is drawn the first time it opens, and after that by its own filters only. Whatever else changes what it shows takes it out of `renderedTabs`. The pages where every visit can bring something new, like scores, are in `DRAWN_EACH_TIME`.
- Going through every lineup since 2015 takes a slow phone a while. `lineupOf(row)` reads each one only once. A table that several pages need goes in `prepareTables` (`app.js`), a league at a time: it's then built in the background, while nobody is waiting for it.

## Colors and type

| Use | Class |
| --- | --- |
| Page, card, inside a card, hovered | `bg-darkbg`, `bg-cardbg`, `bg-well`, `bg-raised` |
| Borders and dividers, borders of fields | `border-line`, `border-field` (`.control` and `.seg` have it) |
| Main text, normal text, quiet text | `text-white`, `text-slate-200` or `-300`, `text-slate-400` |
| Links and what's selected | `text-accent` |
| Behind white text | `bg-accent-strong` (never `bg-accent`: too light) |
| Good, bad, title | `text-emerald-300`, `text-rose-300`, `text-amber-300` |

- Quiet text is never dimmer than `text-slate-400`, and text is never smaller than `text-xs` (12px). `.note` (13px) is the normal size for details. `tests/layout.mjs` checks both.
- Color says something or isn't there. One color for one meaning: gold is titles, green is good, red is bad, blue is a link. Always with a word or a sign, never color alone.
- Text never leaves a single word on its last line (`text-wrap: pretty`, on the whole page).
- `font-display` is for headings and big single numbers. Numbers in columns get `tabular-nums` (`.num` in tables does it).
- No gradients, glows, colored card backgrounds, thick colored borders or ALL CAPS.

### Dark and light

Someone picks "Dark" or "Light" at the end of the menu (`setTheme` in `display.js`), and `<html>` has the class `light` in
the light theme. Nothing on a page has to know which one it is: each color above has two values, a dark and a light one, in
`COLORS` in `tailwind.config.js`.

- The names are those of the dark theme. `text-white` is the main text, so it's nearly black in the light theme, and `text-slate-400` is still the quietest one.
- White that stays white, on a blue button for example, is `text-on-accent` on `bg-accent-strong`.
- A color without two values, like `text-purple-300`, looks right in one theme only. Add it to `COLORS` first.
- In a chart or a `style`, write `rgb(var(--slate-400))` and not a hex color. Then it changes along, without being drawn again.
- `tests/theme.mjs` opens every page in the light theme and reports text, signs, chart lines and field edges that are too faint. `tests/layout.mjs` does the same in the dark one.

## Pieces

| For | Use |
| --- | --- |
| A manager's name | `managerLink(owner)`: opens their details |
| Your own name | Nothing to do: these functions put a small sign after the name picked on Home (`myName()`, `setMyName(owner)`), and the row of a `dataTable` about them stands out. Where a line in a tight box is nothing but a name, give that line the class `name-line`, so the sign hangs into the space after the name instead of falling to the next line |
| A league, one team's season, one game, one trade | `leagueLink`, `teamLink`, `gameLink`, `tradeLink`: the same panel |
| A player, a league's season, two managers | `playerLink`, `seasonLink`, `rivalryLink`: the page about them |
| A name that may or may not be a manager | `nameHtml(name)`, and `entryName(entry)` in awards and records, where it can be a player too |
| Several names in a sentence | `nameList(names)`: "Kronik, JayLeno and lilfishy" |
| What belongs to someone | `possessive(name)`: "Kronik's", "jarvisevans'" |
| Who got what in a trade | `tradeLinesHtml(sides)` in a line each, `tradeCardHtml` for the whole trade with both grades |
| A record inside a sentence | `detailHtml(text)` escapes the sentence and never breaks a line inside "12-2". Between other markup: `recordHtml(r)` |
| A link to another page or a section on it | `pageLink('records', 'All records', { to: 'bench-regret' })` |
| A page of more than three screens | Buttons that jump to its sections: an empty `<nav aria-label="On this page" class="section-bar"></nav>` right in the page's box, under the title, and a line in `PAGE_SECTIONS` (`app.js`). They stay on screen, mark the section you are in and lead back to the top, all by themselves. A section that isn't there gets no button |
| Pages that belong together | One entry in the menu, which opens the first of them, and a tab for each at the top: a line in `PAGE_GROUPS` (`app.js`) does both |
| A few big numbers | `statTile(label, value, note)` in a grid |
| Who leads in something | `rankCard`: the leader on a phone, the next two as well on wider screens, everyone in the panel (`rankedList`) |
| A table | `dataTable({ ... })`, see below |
| A long list | `moreList(id, items, render, { first: 5, noun: 'trades' })`: the first few and "Show all 34 trades" |
| An explanation, or something most people skip | `expander('How this works', html)`, or `<details class="fold">` inside a card |
| Everything about one thing | `openPanel({ title, sub, body })`: a drawer on a computer, a sheet on a phone, with Back |
| One choice out of two to four | `.seg` with buttons (`data-value`, `aria-pressed`), then `pickSegment(box, value)` |
| One choice out of many | a `.field` with a `select.control` |
| A league | The same with `name="league"`, filled with `fillLeagueList(id, leagues)`. That's all it takes for one league choice on the whole site: the page opens on the league picked last on any page, and a pick here counts for the others. The value for "All leagues" is `ALL`; a list that can't show all of them gets `{ all: false }` |
| Buttons | `.btn`, plus `-primary` (one per page at most), `-quiet`, `-sm`, `-icon`. One that stays on gets `aria-pressed` |
| A status | `.tag`, plus `-gold`, `-good`, `-bad`, `-info`, `-live`. `resultTag('W')` for results |
| A share | `meter(0.4)` next to the number |
| A difference | `plusMinus(1.84, 1)`: "+1.8" |
| Nothing to show | `emptyNote('No trades match "xyz".')` |
| Copying text | `copyText(btn, text)`, and next to it `shareButton('shareText(...)')` with the same text: it only shows where there is a share menu |
| An icon | `icon('trophy')`, one from the sprite at the top of `index.html` |

Names of managers, teams and leagues come from other people: always `escHtml(name)`. The functions above escape the names
they are given; anything called `html`, `body`, `value`, `note` or `label` is markup that you escape.

### Tables

`dataTable` (its options are explained in `ui.js`) fits every screen by itself: give each less important column
`from: 'xs' | 'sm' | 'md' | 'lg'`, and below that width it moves into the row, which opens on tap. Aim for three or four
columns on a phone. `xs` (360px) is for a last number that fits on most phones and not on the narrowest. `detail` adds more to an opened row: that is the place for a breakdown. Put `value` on every column worth sorting,
and `first` on anything longer than about 12 rows. Put the table in a `.card overflow-hidden` without padding.

`from` goes by the width of the screen, not of the box. A laptop has the menu on the left, so two boxes next to each other
at 1280px are narrower than one on a tablet, and the details panel is never wider than 512px. In those, put a status under
the name instead of in a column. A manager name can be 115px wide ("MassiveLegend62"), and shouldn't break.

A table or list in the details panel needs an `id` of its own, with the league in it for example. Otherwise Back shows the
rows of whatever used the same `id` last.

### Drilling down

1. The page shows the answer: the ranking, the winner, the number.
2. A row or card opens in place for the reasons behind it: the breakdown, the games, the players.
3. A name opens the details panel, whatever the page.
4. A link leads to the page that has it all, with its filters already set (`goToLeague`, `goToRivalry`, `goToMatchups`, ...). They all use `openLink('review', { league, season })`, which works like an address with those names in it. A league in it is for that view: it doesn't change the one picked for the whole site.

Never hide what a page is for behind a tap, and never put something in a `title` tooltip only: phones don't have those.

### Keyboards and screen readers

- What opens gets the focus, and what opened it gets it back: `openPanel`, the search, the menu and the chat do this by themselves. Escape closes the top one only.
- A new page puts the focus on its title (`focusPageTitle`). A redrawn table keeps it on the heading or button that was used (`redrawTable`).
- An icon alone needs an `aria-label` on its button. An emoji that only decorates gets `aria-hidden="true"`.

## Phones first

- Design for 390px wide, check 360px and 320px, then use the extra room and check 1280px (a laptop). Nothing scrolls sideways except a `.seg`, a `.pill-row` or a `.section-bar`.
- Things to tap are at least 36px high, 44px for main controls (`.btn` and `.control` already are). Text fields use at least 16px text, or iPhones zoom in.
- A name (`.name-link`, `button.link`) has 36px of height for a finger by itself, 14px up from its middle and 22px down, without taking more room on the page. So put names at least 28px apart. Another button right below a name keeps its own room.
- No boxes that scroll inside the page: use `moreList`, `first` or an `expander`.
- A list shows its choice in full. Two fields share a row of a `.toolbar` from 380px on; below that each gets a row of its own. Something wide in a toolbar that isn't a field takes `field-wide`, not `col-span-2`.
- "Pick" or "open", not "click", "tap" or "hover".

### Narrow phones and large text

Someone picks "Large" next to "Text size" in the menu (`setTextSize` in `display.js`), and `<html>` gets the class
`text-large`, which makes everything 15% bigger: all sizes are in rem, so the space around the text grows
too, and a screen then has room for as much as one that is 15% narrower. These variants know that, a plain `max-[379px]:`
doesn't:

| Variant | From or up to | Large text | For |
| --- | --- | --- | --- |
| `xs:` | from 360px | from 414px | what fits on most phones, and not on the narrowest |
| `tight:` | under 360px | under 414px | the opposite: the narrowest phones |
| `narrow:` | under 380px | under 440px | a phone with no room for two lists side by side |
| `stacked:` | never | under 1472px | boxes side by side on a laptop (`lg:`, `xl:`) that large text makes too narrow |

Under 360px, large text is only 5% bigger, because the tables have no room for more.

A chart is drawn as wide as its box and in px, so its numbers don't grow by themselves: take the width from
`chartSpace(box)` and the size of the `<svg>` from `chartSize(W, H)` (both in `ui.js`), and draw it again with `redrawOnResize`.

`tests/layout.mjs` opens every page from 320px up, and once more with large text. It reports text that lies on other text,
ends in "…" or is hidden by the edge of its box.

## Writing

- Plain, short, correct sentences, from the reader's side: what it tells them, not how it was built. No mention of syncs, files, feeds or fields.
- Page names in Title Case ("Trade Log"). Everything else, buttons and headings included, in sentence case ("Show all trades"). Names of awards keep their capitals ("Overall Best Coach").
- Buttons say what happens: "Show all 34 managers", "Copy recap". Links say where they lead.
- `plural(n, 'title')` for every count: "1 title", "2 titles". "No titles", not "0 titles", where it's a sentence.
- "points", or "pts" in tight spots. "trade value" for player and pick values, never KTC or KeepTradeCut. "Week 5" in text, "Wk 5" in tables.
- Dates: `shortDate(d)`, "Nov 20, 2026". Scores and records: "142.4 – 122.0", "12-2". Below zero with a real minus: "−4%" (`plusMinus` does it). Percentages without decimals unless they matter. Elo ratings without a comma: "1691". "–" where there is no value.
- No em dashes, no exclamation marks, no "simply" or "just". Managers are "they".
- Emoji belong to awards, badges and trophies. Not in page titles, section headings, buttons or menus.
- An empty state says what's missing and when it comes: "No games yet. Week 1 starts September 10."
- Trash talk is welcome in award blurbs, in one short line.

## Charts

- Lines for time, bars for amounts, dots for two measures. One axis each. A table or list next to it has every number.
- Draw them at the real width: measure `clientWidth`, and call `redrawOnResize(tab, draw)`. Text in them at least 11px at every width.
- Colors from `SERIES_COLORS` in `config.js`, in that order, one per manager or league, at most eight. More than that: gray lines with the picked one in color.
- 2px lines, thin `line`-colored grid, text in slate, never in the color of a line. Name lines at their end where they fit, otherwise a legend.
- Values show on hover and on focus, and pointing at them needs no precision (24px).

## Adding something

- A page: a `tab-<id>` box in `index.html`, a file in `tabs/`, a line in `TAB_RENDERERS` (`app.js`), words in `SEARCH_TAB_WORDS` (`tabs/search.js`), and a place in the menu. The menu has 15 entries and fits a phone without scrolling, so see first if the page belongs to one of them: then it goes into that line of `PAGE_GROUPS` (`app.js`) and gets a page tab by itself. A page of its own needs a link with `id="nav-<id>"`. `tests/pages.mjs` knows both lists.
- A filter that belongs in the page's link: a line in `LINK_FIELDS` (`app.js`). Changing the field updates the address by itself. Something that isn't a field calls `updateUrlParams()`. A League list always belongs there, or the same link would show everyone their own league. A second one on the page has a name of its own there, like `futures` and `hits`.
- A section people may look for by name: a line in `SEARCH_SECTIONS` (`tabs/search.js`), and in `PAGE_SECTIONS` (`app.js`) if its page has buttons for its sections.
- A data file: also in `DATA_FILES` (`pwa.js`), or it won't be there offline.
- An icon: copy its shapes from [Lucide](https://lucide.dev) into a new `<symbol id="i-name" viewBox="0 0 24 24">` in the sprite.
- A rule in `styles/tailwind.css`: never `.hidden`, `.flex` or another class that an `@apply` uses in its selector, or it's copied to all of them. Write `[class~='hidden']`.
- A changed script or style: a new `?v=` in `index.html`.

Then `npm run build:css`, `npm run test:layout` (or `node tests/layout.mjs <page>`), `npm run test:keyboard`,
`npm run test:yours`, `npm run test:league`, `npm run test:opening`, `npm run test:theme` and `npm run test:page`, and look at it in both themes at 360, 390,
820 and 1440px.
