"""Freeze each dynasty trade's dynasty values as of its 3-year grading date into trade_values.json.

The Trade Log grades a dynasty trade 3 years after it happened, partly on what the players (and the
players its picks became) were worth at that point. FantasyCalc only serves today's values, so the
values come from DynastyProcess (github.com/dynastyprocess/data), whose git history keeps a weekly
snapshot of every player and pick value back to 2019:

  - a trade that reaches its 3-year mark is frozen on the next run from the current snapshot;
  - a trade whose mark passed before it was frozen (the backfill, or a missed run) is looked up in the
    snapshot history, which is cloned on demand. Snapshots before June 2020 only carry rankings (ECR),
    so their values are read off the ranking -> value curve of the first snapshot that has both.

Frozen entries are kept, so a trade's grade never moves once set. Redraft leagues are skipped: they
are graded on points alone.

It also keeps every dynasty trade's values on the day of the trade, so the grade can show how each
side's value moved.

Deal values (for the Trade Log's deal grade, "was it fair on the day?"): every dynasty trade since the
history starts also gets "deal": {"v", "as_of", "values", "tiers"}, valued from the snapshot on or before
the trade date with the newer item rules (DEAL_VERSION): every traded pick is valued as a pick (it was
traded before it was used), at an Early/Mid/Late tier projected from the original owner's record at the
time (tier_at), and players DynastyProcess lists under another name are found through Sleeper ids.
Kept once set, recomputed only when DEAL_VERSION changes. For the outcome grade's "value still held":
finished trades get "final": {"v", "mark", "as_of", "values", "tiers"} on the grading date, and pending
trades get "now": {"as_of", "values", "tiers"}, today's values, refreshed every run. Both use the same rules
except that a used pick counts as the player it became (an unused one stays a pick until Sept 1).
In weeks when the source's pick values are off (FLAT_PICKS), these values take the picks from the last normal snapshot.

The trades of the RSO leagues (rso_history.json) only get "deal": their grade weighs these values against the
players' contracts (rsoWorth in trade-grades.js), and RSO has no lineups for an outcome grade.

Output: {"source", "trades": {key: {"trade_day": {"as_of", "values"}, "grade": {"mark", "as_of", "values"},
"deal": {...}, "final": {...}, "now": {...}}}} with values = {item key: value}, as_of = the snapshot date and
mark = the grading date. The item key is the label, or "side index|label" when the same label is on more
than one side (a same-round swap of own picks).
where key = "league||season||date||breakdown" (see tradeValueKey in index.html).
"""
import csv
import datetime as dt
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import league_config  # noqa: E402

OUTPUT = 'trade_values.json'
MASTER = 'sleeper_leagues_master.json'
RSO = 'rso_history.json'  # all superflex leagues
KTC = 'ktc_values.json'
GRADE_YEARS = 3
DP_REPO = 'https://github.com/dynastyprocess/data.git'
DP_RAW = 'https://raw.githubusercontent.com/dynastyprocess/data/master/files/'
CURRENT_WINDOW_DAYS = 21  # a mark this recent is valued from the current snapshot
EARLIEST_SNAPSHOT = dt.date(2019, 4, 6)  # first DynastyProcess snapshot
REFERENCE_SNAPSHOT = dt.date(2020, 6, 1)  # an early snapshot with both rankings and values
ROUND_SUFFIX = {1: '1st', 2: '2nd', 3: '3rd'}
DEAL_VERSION = 2  # bump to recompute every saved deal value after changing the deal item rules
FLAT_PICKS = 0.07  # a 3rd-round pick is worth 1 to 6% of a 1st. In some weeks, every February among them, the source has 8% or far more
DP_IDS = DP_RAW + 'db_playerids.csv'
META = 'player_meta.json'
LEAGUES_FILE = 'leagues.json'
TIERS = ('Early', 'Mid', 'Late')


def normalize_name(name):
    """Same as normalizePlayerName in index.html."""
    s = re.sub(r"[.']", '', str(name or '').lower())
    s = re.sub(r'\b(jr|sr|ii|iii|iv|v)\b', '', s)
    return re.sub(r'\s+', ' ', s).strip()


def trade_rows(rows):
    section = ''
    for r in rows:
        c0 = str(r[0] if r else '').strip()
        if c0.startswith('---'):
            section = 'trades' if 'TRADE HISTORY' in c0 else ''
            continue
        if section == 'trades' and c0 and c0 != 'Season' and len(r) > 4 and r[3] and r[4]:
            yield r


def trade_date(r):
    m = re.match(r'^(\d{1,2})/(\d{1,2})/(\d{4})$', str(r[1] or ''))
    if m:
        return dt.date(int(m[3]), int(m[1]), int(m[2]))
    yr = int(r[0]) if str(r[0]).isdigit() else 0
    return dt.date(yr, 1, 1) if yr else None


def add_years(d, years):
    try:
        return d.replace(year=d.year + years)
    except ValueError:  # Feb 29
        return d.replace(year=d.year + years, day=28)


def trade_key(league, r):
    return f"{league}||{r[0]}||{r[1]}||{r[4]}"


def frozen_by_trade(frozen):
    """(league, season, breakdown) -> [(trade date, entry)] for the frozen entries, to find a trade whose date moved."""
    out = {}
    for key, entry in frozen.items():
        parts = key.split('||', 3)
        if len(parts) == 4:
            d = trade_date([parts[1], parts[2]])
            out.setdefault((parts[0], parts[1], parts[3]), []).append((d, entry))
    return out


def moved_entry(by_trade, league, r, traded, mark):
    """The frozen entry of this trade from before its date moved by a day (dates went from UTC to Central
    time), so its values aren't looked up again; its grading date moves with it. {} if there is none."""
    for d, entry in by_trade.get((league, str(r[0]), str(r[4])), []):
        if d and traded and abs((d - traded).days) <= 1:
            entry = dict(entry)
            grade = entry.get('grade')
            if grade and grade.get('mark'):
                old_mark = dt.date.fromisoformat(grade['mark'])
                if abs((old_mark - mark).days) <= 1:
                    entry['grade'] = {**grade, 'mark': mark.isoformat()}
            return entry
    return {}


def trade_items(breakdown):
    """Every received item label, in order, from 'A received: [x, y] <---> B received: [z]'."""
    out = []
    for side in str(breakdown or '').split(' <---> '):
        m = re.match(r'^(.*?) received: \[(.*)\]$', side)
        if m and m[2] != 'Nothing':
            out += [s.strip() for s in re.split(r',\s*(?![^()]*\))', m[2])]
    return out


class Snapshot:
    """One DynastyProcess snapshot: player values by normalized name, pick values by (year, round)."""

    def __init__(self, players_csv, picks_csv, superflex=False, reference_curve=None):
        """reference_curve: ECR -> value pairs for snapshots that only have rankings (before June 2020)."""
        col = 'value_2qb' if superflex else 'value_1qb'
        # 2019 files name the columns mergename / dynoECR / dyno2QBECR
        ecr_cols = ('ecr_2qb', 'dyno2QBECR') if superflex else ('ecr_1qb', 'dynoECR')
        self.players, self.curve = {}, []
        for row in csv.DictReader(io.StringIO(players_csv.lstrip('\ufeff'))):
            ecr, value = ranking(row, ecr_cols), number(row.get(col))
            if value is None and ecr is not None and reference_curve:
                value = interpolate(reference_curve, ecr)
            if value is None:
                continue
            self.players[normalize_name(row.get('player') or row.get('mergename'))] = value
            if ecr is not None:
                self.curve.append((ecr, value))
        self.curve.sort()
        curve = reference_curve if reference_curve and col not in players_csv.split('\n', 1)[0] else self.curve
        # Picks only carry a ranking (ECR); read their value off the players' ECR -> value curve
        self.picks = {}
        self.tier_picks = {}  # (year, round, 'Early' | 'Mid' | 'Late') -> [values]
        self.aliases = None   # normalized name -> other names DynastyProcess may list the player under
        for row in csv.DictReader(io.StringIO(picks_csv.lstrip('\ufeff'))):
            name = str(row.get('player') or row.get('mergename') or '').strip()
            # "2026 Pick 1.01", "2027 Early 1st", "2027 1st", and in 2019 "2019 Pick 14" (overall, 12 teams)
            m = re.match(r'^(20\d\d) (?:Pick (\d+)\.(\d+)|Pick (\d+)|(?:(Early|Mid|Late) )?(\d+)(?:st|nd|rd|th))$', name)
            ecr = ranking(row, ecr_cols)
            if not m or ecr is None:
                continue
            if m[2]:
                rnd, slot = int(m[2]), int(m[3])
            elif m[4]:
                rnd, slot = (int(m[4]) - 1) // 12 + 1, (int(m[4]) - 1) % 12 + 1
            else:
                rnd, slot = int(m[6]), None
            value = interpolate(curve, ecr)
            self.picks.setdefault((int(m[1]), rnd), []).append(value)
            # Slots 1-4 / 5-8 / 9-12 of a 12-team round are its Early / Mid / Late picks
            tier = m[5] or (TIERS[min(2, (slot - 1) // 4)] if slot else None)
            if tier:
                self.tier_picks.setdefault((int(m[1]), rnd, tier), []).append(value)

    def player(self, name):
        return self.players.get(normalize_name(name), 0)

    def player_any(self, name):
        """Like player(), but a name DynastyProcess doesn't list is retried under the other names its
        Sleeper id is known by (e.g. "William Fuller" -> "Will Fuller V"), when aliases are loaded."""
        key = normalize_name(name)
        if key in self.players:
            return self.players[key]
        for alt in (self.aliases or {}).get(key, ()):
            if alt in self.players:
                return self.players[alt]
        return 0

    def pick_tier(self, year, rnd, tier):
        """Average value of that year's round at an Early/Mid/Late tier (nearest listed year with tiers),
        falling back to the round average when no snapshot year lists tiers for that round."""
        if tier:
            years = sorted({y for y, r, t in self.tier_picks if r == rnd and t == tier}, key=lambda y: (abs(y - year), -y))
            if years:
                vals = self.tier_picks[(years[0], rnd, tier)]
                return sum(vals) / len(vals)
        return self.pick(year, rnd)

    def pick(self, year, rnd):
        """Average value of that year's round; nearest listed year when the year itself isn't listed."""
        years = sorted({y for y, r in self.picks if r == rnd}, key=lambda y: (abs(y - year), -y))
        if not years:
            return 0
        vals = self.picks[(years[0], rnd)]
        return sum(vals) / len(vals)


    def flat_picks(self):
        """True when this snapshot's pick values can't be used: 3rd-round picks close to 1sts, or no picks at all"""
        last = max((y for y, _ in self.picks), default=0)
        return self.pick(last, 3) >= FLAT_PICKS * self.pick(last, 1)


def number(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def ranking(row, cols):
    for c in cols:
        if number(row.get(c)) is not None:
            return number(row.get(c))
    return None


def interpolate(curve, x):
    if not curve:
        return 0
    if x <= curve[0][0]:
        return curve[0][1]
    for (x0, y0), (x1, y1) in zip(curve, curve[1:]):
        if x0 <= x <= x1:
            return y0 if x1 == x0 else y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return curve[-1][1]


def item_value(label, snapshot, as_of):
    """Value of one traded item on the grading date (same item rules as tradeItemPlayerName in index.html)."""
    s = label.strip()
    pick = re.match(r'^(\d{4})\s+Round\s+(\d+)', s, re.I)
    # Rookie drafts are done by June: before that a pick is valued as a pick, even if we know who it became
    if pick and as_of < dt.date(int(pick[1]), 6, 1):
        return snapshot.pick(int(pick[1]), int(pick[2]))
    drafted = re.search(r'Resulted in drafting:\s*(.+?)\s*(?:\([A-Z/]+\))?\s*$', s)
    if drafted:
        return snapshot.player(drafted[1])
    if pick:
        return 0  # a pick from a finished draft with no recorded player
    m = re.match(r'^(.*?)\s*\(([A-Z/]+)(?:\s*-\s*[A-Z]+)?\)$', s)
    return snapshot.player(m[1] if m else s)


def deal_item_value(label, snapshot, as_of, tier=None, at_trade=True, cfg=None):
    """Value of one traded item by the newer rules (deal, final and now values). Like item_value, plus:
    - a pick is valued at its projected tier (Early/Mid/Late) when one is known;
    - on the trade date (at_trade) a pick is always a pick: a pick shows up in a trade only before it is used,
      and the "Resulted in drafting" note is hindsight added later;
    - otherwise a pick with no recorded player is still a pick until Sept 1 of its year (rookie drafts can run
      into August; item_value gives it 0 from June 1), and a used pick counts as the player it became;
    - a player DynastyProcess lists under another name is found through his Sleeper id (player_any);
    - a pick past a league's max_rookie_rounds is 0 for the outcome (it was never drafted). For the deal
      grade it is 0 only if the cap was already in effect on the trade date; earlier trades keep the
      pick value, which is what was believed then;
    - a pick labeled "-> pick unused" (it existed, but no player was drafted) is still a pick on the
      trade date and 0 for the outcome and later values. That is distinct from "pick removed"."""
    s = label.strip()
    pick = re.match(r'^(\d{4})\s+Round\s+(\d+)', s, re.I)
    drafted = re.search(r'Resulted in drafting:\s*(.+?)\s*(?:\(([A-Z/]+)\))?\s*$', s)
    unused = bool(re.search(r'->\s*pick unused', s, re.I))
    if pick:
        year, rnd = int(pick[1]), int(pick[2])
        if league_config.pick_is_removed(cfg, year, rnd):
            if not at_trade or league_config.pick_removed_as_of(cfg, year, rnd, as_of):
                return 0
        if unused and not at_trade:
            return 0
        if at_trade or as_of < dt.date(year, 6, 1) or (not drafted and as_of < dt.date(year, 9, 1)):
            return snapshot.pick_tier(year, rnd, tier)
    if drafted:
        return snapshot.player_any(drafted[1])
    if pick:
        return 0
    m = re.match(r'^(.*?)\s*\(([A-Z/]+)(?:\s*-\s*[A-Z]+)?\)$', s)
    return snapshot.player_any(m[1] if m else s)


def side_item_keys(sides):
    """Key per (side index, label): the label, or 'i|label' when the same label is on more than one side
    (e.g. a same-round swap of own picks, '2025 Round 1st Pick' both ways), so their values can differ."""
    seen = {}
    for i, (_, items) in enumerate(sides):
        for lbl in items:
            seen.setdefault(lbl, set()).add(i)
    return {(i, lbl): (f'{i}|{lbl}' if len(seen[lbl]) > 1 else lbl) for i, (_, items) in enumerate(sides) for lbl in items}


def trade_sides(breakdown):
    """[(team label, [item labels])] from 'A received: [x, y] <---> B received: [z]'."""
    out = []
    for side in str(breakdown or '').split(' <---> '):
        m = re.match(r'^(.*?) received: \[(.*)\]$', side)
        if m:
            out.append((m[1].strip(), [] if m[2] == 'Nothing' else [x.strip() for x in re.split(r',\s*(?![^()]*\))', m[2])]))
    return out


def pick_original_owner(label, team, sides, aliases):
    """Manager whose record decides where a traded pick lands: the "originally from" team, else (two-team
    trade) the side that gave it up."""
    m = re.search(r'\(originally from ((?:[^()]|\([^()]*\))*)\)', label)
    if m:
        return league_config.master_owner(m[1], aliases)
    others = [t for t, _ in sides if t != team]
    return league_config.master_owner(others[0], aliases) if len(others) == 1 else None


def nfl_week_sunday(season, week):
    """Sunday of an NFL week (week 1 = the Sunday after Labor Day), as nflWeekSunday in tabs/trades.js."""
    sept1 = dt.date(season, 9, 1)
    labor_day = sept1 + dt.timedelta(days=(7 - sept1.weekday()) % 7)
    return labor_day + dt.timedelta(days=6 + 7 * (week - 1))


def league_games(rows, aliases):
    """[(season, week, owner1, owner2, score1, score2)] from a league's MATCHUPS section."""
    out, section = [], ''
    for r in rows:
        c0 = str(r[0] if r else '').strip()
        if c0.startswith('---'):
            section = 'matchups' if 'MATCHUPS' in c0 else ''
            continue
        if section != 'matchups' or not c0.isdigit() or len(r) < 7 or str(r[2]).strip() in ('', '0'):
            continue
        wk = re.search(r'\d+', str(r[1]))
        try:
            s1, s2 = float(r[4] or 0), float(r[6] or 0)
        except ValueError:
            continue
        if wk:
            out.append((int(c0), int(wk[0]), league_config.master_owner(r[3], aliases), league_config.master_owner(r[5], aliases), s1, s2))
    return out


def tier_at(games, cfg, owner, pick_year, as_of):
    """Early / Mid / Late for a pick in `pick_year`'s rookie draft, from the original owner's regular-season
    record (wins, then points for) in the season before that draft as it stood on `as_of`: bottom third of
    the league = Early pick, top third = Late. None when fewer than 4 weeks of that season were played by
    then (too early to tell, so the round average is used) or the owner isn't found."""
    season = pick_year - 1
    ps = league_config.playoff_start(cfg, season)
    rec, weeks = {}, set()
    for s, wk, o1, o2, s1, s2 in games:
        if s != season or wk >= ps or not (s1 > 0 or s2 > 0) or nfl_week_sunday(s, wk) + dt.timedelta(days=2) > as_of:
            continue
        weeks.add(wk)
        for o, a, b in ((o1, s1, s2), (o2, s2, s1)):
            w, pf = rec.get(o, (0, 0.0))
            rec[o] = (w + (a > b) + 0.5 * (a == b), pf + a)
    if len(weeks) < 4 or owner not in rec:
        return None
    order = sorted(rec, key=lambda o: rec[o])  # worst record first = earliest pick
    pos, n = order.index(owner) + 1, len(order)
    return 'Early' if pos * 3 <= n else 'Mid' if pos * 3 <= 2 * n else 'Late'


def load_aliases(today):
    """normalized name -> [other normalized names] from player_meta.json Sleeper ids and DynastyProcess's
    id table (db_playerids.csv), or {} when either is missing."""
    try:
        with open(META, encoding='utf-8') as f:
            ids = json.load(f).get('ids') or {}
        rows = csv.DictReader(io.StringIO(fetch_text(DP_IDS).lstrip('\ufeff')))
    except Exception as e:  # noqa: BLE001 - optional: names alone still work
        print(f"No DynastyProcess id table ({e}); matching players by name only")
        return {}
    dp = {}
    for row in rows:
        sid = str(row.get('sleeper_id') or '').strip()
        if sid and sid != 'NA':
            dp.setdefault(sid, set()).update(normalize_name(row.get(c)) for c in ('name', 'merge_name') if row.get(c))
    out = {}
    for sid, label in ids.items():
        name = normalize_name(re.sub(r'\s*\([^()]*\)\s*$', '', str(label)))
        alts = dp.get(str(sid), set()) - {name}
        if alts:
            out.setdefault(name, set()).update(alts)
    return {k: sorted(v) for k, v in out.items()}


class History:
    """DynastyProcess snapshots by date: the current files, or the git history when a date is older."""

    def __init__(self):
        self.repo = None
        self.commits = None
        self.cache = {}
        self.current = None  # today's files
        self.reference = {}

    def _git(self, *args):
        return subprocess.run(['git', '-C', self.repo, *args], check=True, capture_output=True, text=True).stdout

    def _ensure_repo(self):
        if self.repo:
            return
        self.repo = tempfile.mkdtemp(prefix='dp-')
        subprocess.run(['git', 'clone', '-q', '--filter=blob:none', '--no-checkout', DP_REPO, self.repo], check=True)
        log = self._git('log', '--format=%H %cs', '--', 'files/values-players.csv').split('\n')
        self.commits = sorted((dt.date.fromisoformat(d), h) for h, d in (l.split() for l in log if l.strip()))

    def raw(self, date, today, exact=False):
        """(as_of date, players csv, picks csv) for the latest snapshot on or before `date`. A date in the last
        CURRENT_WINDOW_DAYS uses today's files unless `exact` (deal values must not see later values)."""
        if date >= today or (not exact and (today - date).days <= CURRENT_WINDOW_DAYS):
            if not self.current:
                self.current = (today, fetch_text(DP_RAW + 'values-players.csv'), fetch_text(DP_RAW + 'values-picks.csv'))
            return self.current
        self._ensure_repo()
        before = [c for c in self.commits if c[0] <= date]
        if not before:
            return None
        when, commit = before[-1]
        if when not in self.cache:
            show = lambda f: self._git('show', f'{commit}:files/{f}')  # noqa: E731
            self.cache[when] = (when, show('values-players.csv'), show('values-picks.csv'))
        return self.cache[when]


    def reference_curve(self, superflex, today):
        """ECR -> value pairs from the first snapshot that has both, for pre-June-2020 snapshots."""
        if superflex not in self.reference:
            raw = self.raw(REFERENCE_SNAPSHOT, today)
            self.reference[superflex] = Snapshot(raw[1], '', superflex).curve if raw else None
        return self.reference[superflex]


def fetch_text(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=30) as response:
        return response.read().decode('utf-8')


def grading_date(r):
    """3 years after the trade; for a picks-only trade, June 1 after the rookies' first 3 seasons
    (the latest pick's year + 3), matching windowedTradeGrade in index.html."""
    items = trade_items(r[4])
    years = [re.match(r'^(\d{4})\s+Round', i, re.I) for i in items]
    if items and all(years):
        return dt.date(max(int(y[1]) for y in years) + GRADE_YEARS, 6, 1)
    d = trade_date(r)
    return add_years(d, GRADE_YEARS) if d else None


def dynasty_trades(master):
    """(key, league, trade row, trade date, grading date) for every dynasty trade."""
    redraft = {lg['name'] for lg in league_config.leagues() if lg.get('type') == 'redraft'}
    for league, rows in master.items():
        if league in redraft or not isinstance(rows, list):
            continue
        for r in trade_rows(rows):
            d = trade_date(r)
            if d:
                yield trade_key(league, r), league, r, d, grading_date(r)


def due_trades(master, today):
    """(key, league, trade row, grading date) for every dynasty trade whose grading date has passed."""
    for key, league, r, _, mark in dynasty_trades(master):
        if mark <= today:
            yield key, league, r, mark


def main(today=None):
    today = today or dt.date.today()
    with open(MASTER, encoding='utf-8') as f:
        master = json.load(f)
    try:
        with open(KTC, encoding='utf-8') as f:
            formats = json.load(f).get('league_formats', {})
    except (OSError, ValueError):
        formats = {}
    try:
        with open(OUTPUT, encoding='utf-8') as f:
            frozen = json.load(f).get('trades', {})
    except (OSError, ValueError):
        frozen = {}

    try:
        with open(RSO, encoding='utf-8') as f:
            rso = json.load(f)
    except (OSError, ValueError):
        rso = {}

    history, snapshots = History(), {}

    def snapshot(raw, superflex):
        key = (raw[0], superflex)
        if key not in snapshots:
            ref = history.reference_curve(superflex, today) if raw[0] < REFERENCE_SNAPSHOT else None
            snapshots[key] = Snapshot(raw[1], raw[2], superflex, ref)
        return snapshots[key]

    def with_normal_picks(raw, superflex):
        """The latest snapshot up to this one whose pick values can be used (this one if none can)"""
        found = raw
        while found and snapshot(found, superflex).flat_picks():
            found = history.raw(found[0] - dt.timedelta(days=1), today, exact=True)
        return snapshot(found or raw, superflex)

    def values_on(date, league, r):
        """{'as_of', 'values'} from the latest snapshot on or before `date`, or None before the history starts."""
        raw = history.raw(date, today) if date >= EARLIEST_SNAPSHOT else None
        if not raw:
            return None
        snap = snapshot(raw, '_sf_' in formats.get(league, ''))
        return {'as_of': raw[0].isoformat(), 'values': {lbl: round(item_value(lbl, snap, raw[0])) for lbl in trade_items(r[4])}}

    aliases, games, cfgs = load_aliases(today), {}, {lg['name']: lg for lg in league_config.leagues()}
    owner_aliases = league_config.manager_aliases()

    def deal_values_on(date, league, r, at_trade):
        """{'as_of', 'values', 'tiers'} by the newer item rules (tiers projected as of `date`), or None.
        at_trade: values on the trade date (picks stay picks; snapshot strictly on or before the date)."""
        raw = history.raw(date, today, exact=at_trade) if date >= EARLIEST_SNAPSHOT else None
        if not raw:
            return None
        superflex = league in rso or '_sf_' in formats.get(league, '')
        snap = snapshot(raw, superflex)
        snap.aliases = aliases
        pick_snap = with_normal_picks(raw, superflex)
        if league not in games:
            games[league] = league_games(master.get(league) or rso.get(league) or [], owner_aliases)
        sides = trade_sides(r[4])
        keys = side_item_keys(sides)
        values, tiers = {}, {}
        for i, (team, items) in enumerate(sides):
            for lbl in items:
                pick = re.match(r'^(\d{4})\s+Round', lbl, re.I)
                tier = None
                if pick:
                    owner = pick_original_owner(lbl, team, sides, owner_aliases)
                    tier = tier_at(games[league], cfgs.get(league), owner, int(pick[1]), date) if owner else None
                    if tier:
                        tiers[keys[(i, lbl)]] = tier
                values[keys[(i, lbl)]] = round(deal_item_value(lbl, pick_snap if pick else snap, raw[0], tier, at_trade, cfgs.get(league)))
        return {'as_of': raw[0].isoformat(), 'values': values, 'tiers': tiers}

    out, counts = {}, {'trade_day': 0, 'grade': 0, 'deal': 0, 'final': 0, 'now': 0}
    by_trade = frozen_by_trade(frozen)
    for key, league, r, traded, mark in dynasty_trades(master):
        old, entry = frozen.get(key) or moved_entry(by_trade, league, r, traded, mark), {}
        # Trade-day values: on the day the trade happened, so the grade can be compared against them
        entry['trade_day'] = old.get('trade_day') or values_on(traded, league, r)
        if entry['trade_day'] and not old.get('trade_day'):
            counts['trade_day'] += 1
        # Grade values: on the grading date, once it has passed. Kept unless frozen for another grading date
        if mark <= today:
            entry['grade'] = old['grade'] if (old.get('grade') or {}).get('mark') == mark.isoformat() else None
            if not entry['grade']:
                got = values_on(mark, league, r)
                entry['grade'] = {'mark': mark.isoformat(), **got} if got else None
                counts['grade'] += bool(got)
        # Deal values: on the trade date by the deal rules; kept unless DEAL_VERSION changed
        entry['deal'] = old.get('deal') if (old.get('deal') or {}).get('v') == DEAL_VERSION else None
        if not entry['deal']:
            got = deal_values_on(traded, league, r, True)
            entry['deal'] = {'v': DEAL_VERSION, **got} if got else None
            counts['deal'] += bool(got)
        # Final values: on the grading date by the same rules as "now", for the finished outcome grade
        # (grade above keeps the older rules for the old grade). Kept unless the mark or DEAL_VERSION changed
        if mark <= today:
            fin = old.get('final') or {}
            entry['final'] = fin if fin.get('v') == DEAL_VERSION and fin.get('mark') == mark.isoformat() else None
            if not entry['final']:
                got = deal_values_on(mark, league, r, False)
                entry['final'] = {'v': DEAL_VERSION, 'mark': mark.isoformat(), **got} if got else None
                counts['final'] += bool(got)
        # Today's values while the trade is still pending, for the in-progress outcome grade
        if mark > today:
            entry['now'] = deal_values_on(today, league, r, False)
            counts['now'] += bool(entry['now'])
        entry = {k: v for k, v in entry.items() if v}
        if entry:
            out[key] = entry

    for key, league, r, traded, _ in dynasty_trades(rso):
        deal = (frozen.get(key) or {}).get('deal') or {}
        if deal.get('v') != DEAL_VERSION:
            got = deal_values_on(traded, league, r, True)
            deal = {'v': DEAL_VERSION, **got} if got else None
            counts['deal'] += bool(got)
        if deal:
            out[key] = {'deal': deal}

    with open(OUTPUT, 'w', encoding='utf-8') as f:
        json.dump({'source': 'DynastyProcess', 'trades': dict(sorted(out.items()))}, f, indent=1, ensure_ascii=False)
    print(f"{OUTPUT}: {len(out)} trades ({counts['trade_day']} trade-day, {counts['grade']} grade and {counts['deal']} deal and "
          f"{counts['final']} final values newly frozen; {counts['now']} pending trades valued today)")


if __name__ == '__main__':
    main()
