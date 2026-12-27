// config.js: shared constants and lookup tables (no logic that touches app state).
// Loaded first (before utils.js, tabs/*.js and app.js). These are top-level const declarations in a classic
// script, so every later script sees them as globals. Each name must be declared ONLY here: a duplicate
// const/let declaration in another script throws a SyntaxError and stops that script from loading.

// Offline fallback only: used when ktc_values.json can't be fetched. Live values REPLACE this table
// (never merge), otherwise stale entries like "Marvin Harrison Jr." shadow the live "Marvin Harrison Jr".
const FALLBACK_PLAYER_VALUES = {
    "Bijan Robinson": 9999, "Ja'Marr Chase": 9950, "Justin Jefferson": 9850, "CeeDee Lamb": 9600,
    "Jahmyr Gibbs": 9550, "Malik Nabers": 9450, "Amon-Ra St. Brown": 9400, "Puka Nacua": 9250,
    "Ashton Jeanty": 9200, "Brock Bowers": 9150, "Josh Allen": 9100, "Jayden Daniels": 9000,
    "Lamar Jackson": 8850, "Breece Hall": 8600, "Marvin Harrison Jr.": 8550, "De'Von Achane": 8500,
    "Drake Maye": 8450, "Jaxon Smith-Njigba": 8400, "Brian Thomas Jr.": 8350, "Trey McBride": 8300,
    "Nico Collins": 8250, "Garrett Wilson": 8150, "Drake London": 8100, "Jalen Hurts": 8050,
    "Saquon Barkley": 8000, "Ladd McConkey": 7950, "Rome Odunze": 7900, "Tetairoa McMillan": 7850,
    "Omarion Hampton": 7800, "Jeremiyah Love": 7750, "Sam LaPorta": 7650, "Patrick Mahomes": 7600,
    "Joe Burrow": 7550, "C.J. Stroud": 7450, "Jonathan Taylor": 7400, "Rashee Rice": 7350,
    "Kyren Williams": 7300, "Kenneth Walker III": 7200, "Bucky Irving": 7150, "James Cook III": 7100,
    "A.J. Brown": 7050, "DeVonta Smith": 7000, "Chris Olave": 6900, "Tee Higgins": 6850,
    "Jordan Love": 6800, "Caleb Williams": 6750, "Bo Nix": 6700, "TreVeyon Henderson": 6650,
    "Quinshon Judkins": 6600, "Luther Burden III": 6550, "Travis Hunter": 6500, "Emeka Egbuka": 6450,
    "Colston Loveland": 6400, "Tyler Warren": 6350, "Zay Flowers": 6300, "George Pickens": 6250,
    "Jameson Williams": 6200, "Brandon Aiyuk": 6100, "DK Metcalf": 6050, "Jordan Addison": 6000,
    "Xavier Worthy": 5950, "Josh Jacobs": 5900, "Christian McCaffrey": 5850, "Chuba Hubbard": 5750,
    "Justin Herbert": 5700, "Brock Purdy": 5650, "Kyler Murray": 5600, "Jaylen Waddle": 5550,
    "Cam Skattebo": 5500, "Kaleb Johnson": 5450, "RJ Harvey": 5400, "Carnell Tate": 5350,
    "Jordyn Tyson": 5300, "Makai Lemon": 5250, "Arch Manning": 5200, "Fernando Mendoza": 5100,
    "Dalton Kincaid": 5050, "George Kittle": 5000, "Tucker Kraft": 4950, "T.J. Hockenson": 4900,
    "Derrick Henry": 4850, "David Montgomery": 4800, "Chase Brown": 4750, "D'Andre Swift": 4700,
    "Terry McLaurin": 4650, "DJ Moore": 4600, "Keon Coleman": 4550, "Ricky Pearsall": 4500,
    "Jayden Reed": 4450, "Khalil Shakir": 4400, "Matthew Golden": 4350, "Tre' Harris": 4300,
    "Jayden Higgins": 4250, "Bhayshul Tuten": 4200, "Dylan Sampson": 4150, "Woody Marks": 4100,
    "Zachariah Branch": 4050, "Denzel Boston": 4000, "KC Concepcion Jr.": 3950, "Kenyon Sadiq": 3900,
    "Harold Fannin Jr.": 3850, "Jaxson Dart": 3800, "Cam Ward": 3750, "Tyler Shough": 3700,
    "Michael Penix Jr.": 3650, "Bryce Young": 3600, "Trevor Lawrence": 3550, "Dak Prescott": 3500,
    "Baker Mayfield": 3450, "Jared Goff": 3400, "Sam Darnold": 3300, "Travis Etienne Jr.": 3250,
    "Rhamondre Stevenson": 3200, "Javonte Williams": 3150, "Brian Robinson Jr.": 3100, "Jaylen Warren": 3050,
    "Jordan Mason": 3000, "Rachaad White": 2950, "Zach Charbonnet": 2900, "Trey Benson": 2850,
    "Blake Corum": 2800, "Braelon Allen": 2750, "Tyrone Tracy Jr.": 2700, "Isiah Pacheco": 2650,
    "Alvin Kamara": 2600, "Aaron Jones Sr.": 2500, "Davante Adams": 2450, "Mike Evans": 2400,
    "Courtland Sutton": 2350, "Michael Pittman Jr.": 2300, "Deebo Samuel Sr.": 2250, "Chris Godwin Jr.": 2200,
    "Jerry Jeudy": 2150, "Jakobi Meyers": 2100, "Christian Watson": 2050, "Romeo Doubs": 2000,
    "Josh Downs": 1950, "Wan'Dale Robinson": 1900, "Quentin Johnston": 1850, "Jauan Jennings": 1800,
    "Alec Pierce": 1750, "Rashid Shaheed": 1700, "Kyle Pitts Sr.": 2400, "Mark Andrews": 2300,
    "Jake Ferguson": 2250, "David Njoku": 2100, "Isaiah Likely": 2050, "Pat Freiermuth": 1900,
    "Cade Otton": 1800, "Brandon Aubrey": 1500
};

// Pick keys from FantasyCalc look like "2027 1st", "2027 1st (Mid)" or "2028 3rd (Early)"
const PICK_KEY_RE = /^(20\d\d) (\d+)(?:st|nd|rd|th)(?: \((Early|Mid|Late)\))?$/;

// Weekly power score, 0-100: each part is scaled within the league (best team = 1, worst = 0)
const POWER_WEIGHTS = { allPlay: 0.30, ppg: 0.20, recent: 0.15, winPct: 0.15, value: 0.20 };

const POWER_RECENT_WEEKS = 3;

// One button turns the synced data into talking points for the podcast: each league's week
// (scores, upsets, power moves, the playoff race, records in danger, trades, next week's game
// to watch, the Gazette's lead) plus an "around the hub" segment across every league.
// Leagues the show doesn't cover are left out: SFB16 by name, or exclude_from_podcast in leagues.json.
const PODCAST_SKIP = /sfb16|super mario kart/i;

// Playoff week, playoff spots and 3rd-place games per league. Edit leagues.json, not this code.
const DEFAULT_LEAGUE_RULES = { type: 'dynasty', playoff_start_week: { '0': 15 }, playoff_teams: 6, third_place_game: true };

// Every league plays its championship in week 17; week 18 is unused.
const LAST_PLAYOFF_WEEK = 17;

// NFL dates for the offseason countdowns: { draft: first day, city, kickoff }. A date that isn't listed is estimated
// and shown as "expected" (nflDate in utils.js), so this only needs a line once the NFL announces the real one.
const NFL_DATES = {
    2027: { draft: '2027-04-29', city: 'Washington, D.C.' }
};

// The offseason home page starts this many days after the title games even if a result is still missing somewhere
const OFFSEASON_GRACE_DAYS = 4;

// A team scoring less than this was abandoned (or is a data gap): its games still count, but not as blowouts
const ABANDONED_SCORE = 20;

// After deploying workers/award-cards, paste its URL here. Empty = no share links.
const AWARD_CARD_ENDPOINT = 'https://dynasty-award-cards.605tokenpodcast.workers.dev';

// Dark-surface categorical palette (fixed order; validated for adjacent pairs)
const SERIES_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];

// Title Race lines cross all the time, so every pair has to stay apart for colorblind readers too. Three colors
// from the palette above do (checked on the card background); no set of four does, so every other team is gray.
const RACE_COLORS = [SERIES_COLORS[0], SERIES_COLORS[3], SERIES_COLORS[4]];

// After deploying workers/league-bot, paste its URL here to show the weekly Gazette articles.
const LEAGUE_BOT_ENDPOINT = 'https://dynasty-league-bot.605tokenpodcast.workers.dev';

// Each badge: id, icon, name, kind (good / shame), rule text, and a test that returns a count (0 = not earned)
// or a short detail string. Built from finished games, final standings, trades and the Title Belt.
const BADGE_RULES = [
    { icon: '🏆', name: 'Champion', kind: 'gold', rule: 'Won a league title.', test: m => m.titles },
    { icon: '🔁', name: 'Back-to-Back', kind: 'gold', rule: 'Won the same league two seasons in a row.', test: m => m.repeats },
    { icon: '🥈', name: 'Bridesmaid', kind: 'good', rule: 'Finished runner-up two or more times.', test: m => m.runners >= 2 ? m.runners : 0 },
    { icon: '🎟️', name: 'Playoff Regular', kind: 'good', rule: 'Made the playoffs five or more times.', test: m => m.playoffs >= 5 ? m.playoffs : 0 },
    { icon: '📈', name: 'Points Machine', kind: 'good', rule: 'Scored the most regular-season points in a league.', test: m => m.pfTitles },
    { icon: '💥', name: 'Record Setter', kind: 'gold', rule: "Holds a league's record for the highest score in a game.", test: m => m.highGame },
    { icon: '🔥', name: 'Heater', kind: 'good', rule: 'Won eight or more games in a row in one league. A streak carries over to the next season.', test: m => m.winStreak >= 8 ? m.winStreak : 0, count: v => `${v} straight` },
    { icon: '💯', name: 'Winning Machine', kind: 'good', rule: 'Won at least 60% of 50 or more games.', test: m => (m.games >= 50 && m.winPct >= 0.6) ? m.winPct : 0, count: v => pct1(v) },
    { icon: '🥊', name: 'Belt Holder', kind: 'good', rule: 'Has held a Title Belt. The number says how many times.', test: m => m.beltReigns },
    { icon: '🛡️', name: 'Belt Legend', kind: 'gold', rule: 'Defended a Title Belt ten or more times in a row.', test: m => m.beltBest >= 10 ? m.beltBest : 0, count: v => `${v} defenses` },
    { icon: '🤝', name: 'Wheeler-Dealer', kind: 'good', rule: 'Made 25 or more trades.', test: m => m.trades >= 25 ? m.trades : 0 },
    { icon: '🎖️', name: 'Veteran', kind: 'good', rule: 'Played ten or more seasons, counting each league by itself.', test: m => m.seasons >= 10 ? m.seasons : 0 },
    { icon: '🌎', name: 'Globetrotter', kind: 'good', rule: 'Played in four or more of these leagues.', test: m => m.leagues >= 4 ? m.leagues : 0 },
    { icon: '💔', name: 'Heartbreak Kid', kind: 'shame', rule: 'Lost five or more games by less than two points.', test: m => m.heartbreaks >= 5 ? m.heartbreaks : 0 },
    { icon: '🥶', name: 'Ice Cold', kind: 'shame', rule: 'Lost ten or more games in a row in one league. A streak carries over to the next season.', test: m => m.lossStreak >= 10 ? m.lossStreak : 0, count: v => `${v} straight` },
    { icon: '💩', name: 'Sacko', kind: 'shame', rule: 'Finished last in the regular season.', test: m => m.sackos }
];

// After deploying worker.js to Cloudflare, paste the Worker URL here.
const CHAT_ENDPOINT = 'https://league-chat.605tokenpodcast.workers.dev';

// Trades are built into rows only a page at a time: grading every trade at once took seconds on phones
const TRADES_PAGE_SIZE = 25;

// Outcome grade window: dynasty trades are final this many years after the trade (picks-only trades after the
// rookies' first this-many seasons); redraft trades at the end of that season. See the trade grade settings below.
const TRADE_GRADE_YEARS = 3;


// Rows come from each league's DRAFT HISTORY section (the syncs save every pick of every draft):
// Season, Draft (Rookie / Startup / Redraft), Round, Pick, Team / Manager (who made the pick), Player,
// Original Owner (only when the pick was someone else's), Notes (Keeper, auction price like "$12").
const DRAFT_GRADE_YEARS = 3;        // rookie and startup picks are judged on their first 3 seasons

const DRAFT_POINTS_WEIGHT = 0.6;    // once those seasons are played; the rest is dynasty value today, as for trades

// An average pick's worth added to both sides of a manager's produced / expected ratio, so one late hit
// on a single pick doesn't read as an A+ draft
const DRAFT_GRADE_SHRINK = 1;

const DRAFT_SCORE_CAP = 4;          // a pick returns at most 4x an early-round pick of its class on either measure

const DRAFT_UNGRADED_POS = /^(K|DEF|D\/ST|DST)$/;

const DRAFT_SKILL_MIN_DRAFTS = 3;   // fewer graded drafts than this: listed, not ranked

// A rookie pick is a hit when the player started 8+ games in one season in that league (for any team)
// within his first 3 seasons, and a miss when he never started more than 3 in any of them. Only classes
// whose rookie season is finished and has lineup history count.
const HIT_STARTS = 8, MISS_STARTS = 3;

const HIT_BUCKETS = [
    { label: 'Picks 1.01-1.03', test: p => p.round === 1 && p.inRound <= 3 },
    { label: 'Picks 1.04-1.06', test: p => p.round === 1 && p.inRound >= 4 && p.inRound <= 6 },
    { label: 'Picks 1.07-1.09', test: p => p.round === 1 && p.inRound >= 7 && p.inRound <= 9 },
    { label: 'Picks 1.10 and later', test: p => p.round === 1 && p.inRound >= 10 },
    { label: 'Round 2', test: p => p.round === 2 },
    { label: 'Round 3', test: p => p.round === 3 },
    { label: 'Round 4 and later', test: p => p.round >= 4 }
];

const MATCHUP_LIVE_TTL = 60 * 1000;

// Fleaflicker sends no CORS headers, so live Fleaflicker data goes through workers/fleaflicker-proxy/.
// Paste the deployed proxy URL here; leave empty to skip live Fleaflicker scores.
const FLEA_PROXY = 'https://dawn-pine-2ee2.605tokenpodcast.workers.dev';

// After deploying workers/live-scores, paste its URL here. Empty = every browser calls Sleeper/Fleaflicker itself.
const LIVE_SCORES_ENDPOINT = 'https://dynasty-live-scores.605tokenpodcast.workers.dev/';

// The Matchups view of every close game, as the manager list and a page link name it. Links copied before 2026-12-25
// say __nailbiters__, which a chat app can take for formatting, so matchups.js still reads that
const NAIL_BITERS = 'nail-biters';
const NAIL_BITERS_OLD = '__nailbiters__';

const NAIL_MARGIN = 5;          // a final decided by less than this is a nail-biter

const NAIL_ODDS = [0.4, 0.6];   // a live game with odds in this range is a nail-biter

const TOSSUP_ODDS = [0.45, 0.55]; // an upcoming game this even is a toss-up (pre-game odds are rarely lopsided)

const PLAYOFF_SIMS = 10000;

// Simulated seasons behind every week of the Title Race replay (a week's odds are good to about a point)
const RACE_SIMS = 4000;

// How long the Title Race replay stays on each week, in milliseconds
const RACE_STEP_MS = 650;

// --- Trade grades (trade-grades.js): a deal grade (fair on the day?) and an outcome grade (how it played out) ---
// Deal grade: each side's items valued on the trade date (DynastyProcess, trade_values.json "deal"), then
// curved so quality beats quantity: side score = sum of (value / 1000) ^ DEAL_STUD_POWER. With 1.25, one
// 8,000 player outscores two 4,000 players about 54/46 instead of an even 50/50.
const DEAL_STUD_POWER = 1.25;
// Small-stakes cushion: before splitting shares, each side gets this much on top (only when someone got
// something), so a trade of two throw-ins can't read as a fleece. Deal: one 250-value item's curved score.
const DEAL_PRIOR_VALUE = 250;
// Outcome cushions per measure: 30 points over replacement, 0.5 curved value (about a 575-value player),
// a quarter of a playoff point
const OUTCOME_PRIORS = { por: 30, value: 0.5, success: 0.25 };
// Outcome grade: blend of each side's share of three things (a part nobody earned on either side drops out
// and the rest is re-weighted): points over replacement in started weeks, dynasty value still on the team at
// the grading date (or today while pending, same curve as the deal grade), and team success.
const OUTCOME_WEIGHTS = { por: 0.5, value: 0.35, success: 0.15 };
// Replacement level per position per league-season: this percentile of every starter's weekly score at that
// position (0.25 = roughly the worst regular starter). A start only earns the points above it.
const REPLACEMENT_PERCENTILE = 0.25;
// Team success counts a season for a side only when the players it got started at least this many weeks for it
const SUCCESS_MIN_STARTS = 4;
const SUCCESS_PLAYOFFS = 1;   // made the playoffs that season
const SUCCESS_TITLE = 2;      // won the title (on top of the playoff point)
// Letters from the margin: a side's share of the trade minus the other side's (two teams; scaled the same way
// for more), so +0.18 = "won by 18%". Near-even trades are a B for both sides; A+ and F need about an 85/15 split.
// Thresholds on the size of the margin: [size, winner's letter, loser's letter]; under the smallest = B (even).
const GRADE_LETTER_STEPS = [[0.7, 'A+', 'F'], [0.45, 'A', 'D'], [0.25, 'A-', 'C'], [0.1, 'B+', 'B-']];

// --- The deal grade in the RSO leagues, where players come with contracts (rsoDealGrade in trade-grades.js) ---
// What a player with a trade value would cost at an auction, per year: (scale * (value / 1000) ^ power - less) of the salary cap,
// and 1.4 times that for anyone but a receiver. Fitted on about 1,000 players bought at the auctions of the two older leagues
// from 2019 to 2026, with their superflex trade values that August. Money is in millions of dollars here.
const RSO_PRICE = { scale: 0.055, power: 0.44, less: 0.0063, notReceiver: 1.4, min: 0.5 };
// RSO takes over the NFL's salary cap. A year that isn't listed yet takes the last one
const RSO_CAP = { 2019: 188.2, 2020: 198.2, 2021: 182.5, 2022: 208.2, 2023: 224.8, 2024: 255.4, 2025: 279.2, 2026: 301.2 };
// What a rookie gets over his 4 years goes by his pick. first: the first pick's pay by draft year (before 2023 and after 2026 a
// guess, 6% a year). share: what picks 1-4, 5-8 and 9-12 of each round get of that
const RSO_ROOKIE_PAY = {
    first: { 2019: 33.9, 2020: 36, 2021: 38.1, 2022: 40.3, 2023: 42.7, 2024: 45.3, 2025: 48.2, 2026: 52.2, 2027: 55.4, 2028: 58.7, 2029: 62.2 },
    share: { 1: { Early: 0.944, Mid: 0.699, Late: 0.521 }, 2: { Early: 0.238, Mid: 0.226, Late: 0.212 }, 3: { Early: 0.138, Mid: 0.136, Late: 0.134 } }
};
// Small-stakes cushion, like DEAL_PRIOR_VALUE: this much is added to each side
const RSO_PRIOR_WORTH = 20;
