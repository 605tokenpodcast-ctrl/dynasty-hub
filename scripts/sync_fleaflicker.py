"""
Fleaflicker -> sleeper_leagues_master.json sync.

Builds the same sections the Sleeper sync produces, so index.html treats the
Fleaflicker league like any other league:

  --- LEAGUE PROFILE ---
  --- PAST SEASONS STANDINGS & CHAMPIONS ---     (every season since START_SEASON)
  --- CURRENT ROSTERS & DRAFT PICKS ---
  --- TRADE HISTORY (ALL-TIME & ALL SEASONS) --- (every completed trade)
  --- ALL-TIME MATCHUPS & SCHEDULE (ALL SEASONS) --- (every game, every season)
  --- WEEKLY LINEUPS & OPTIMAL SCORES (ALL SEASONS) --- (current season, plus a few
      older seasons backfilled per run)
  --- WAIVER & FREE AGENT MOVES (ALL SEASONS) ---        (current season, plus every older
      season that has none yet)
  --- DRAFT HISTORY (ALL SEASONS) ---                    (every pick of every draft board, each
      past season read once)

Finished draft boards (past seasons, and this season's once the NFL season kicks off) are saved in
fleaflicker_drafts.json and read from there instead of asking Fleaflicker again on every run. The
same goes for the Sleeper drafts a merge_into league's traded picks were used in. Run the workflow
with "full refresh" ticked (FLEA_FULL_REFRESH=1) to read everything from Fleaflicker again.

A merge_into league (Fleaflicker years of a league that moved to Sleeper) gets the same
history, spliced into the Sleeper league's block for its Fleaflicker seasons.

Set FLEA_DEBUG=1 to also dump the first raw response of every endpoint into
./fleaflicker_debug/ (the workflow uploads that folder as a build artifact).
"""
import json
from collections import Counter
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import league_config  # noqa: E402
import pick_lineage  # noqa: E402
import pick_slots  # noqa: E402
import pick_manual  # noqa: E402

# From leagues.json. A league with merge_into ran on Fleaflicker and then moved to Sleeper: its
# history is spliced into that existing block instead of getting its own.
LEAGUES_TO_SYNC = league_config.leagues("fleaflicker")

MASTER_FILE = "sleeper_leagues_master.json"
API_BASE = "https://www.fleaflicker.com/api/"
REQUEST_DELAY = 0.8           # seconds between calls - Fleaflicker answers HTTP 403 if you go faster
RETRY_BACKOFF = [5, 20, 60, 120]   # seconds to wait before each retry of a refused/failed call
SEASON_RETRY_COOLDOWN = 150   # extra cooldown before re-trying a season that failed outright
LAST_PLAYOFF_WEEK = 17        # every league's championship is week 17; week 18 is unused
FALLBACK_REG_SEASON_WEEKS = 14
FUTURE_PICK_SEASONS = 3       # how many upcoming draft classes to list per team
LINEUP_BACKFILL_PER_RUN = 5  # older seasons of lineups fetched per run (one boxscore call per game)
MAX_TRANSACTION_PAGES = 3000  # FetchLeagueTransactions pages read per run (newest first, all seasons)
DEBUG = os.environ.get("FLEA_DEBUG") == "1"
FULL_REFRESH = os.environ.get("FLEA_FULL_REFRESH") == "1"  # re-fetch finished seasons and drafts too
DRAFT_CACHE_FILE = "fleaflicker_drafts.json"   # finished draft boards, so they're read only once
DEBUG_DIR = "fleaflicker_debug"

# If the automatic champion / runner-up / 3rd-place detection ever gets a season
# wrong (e.g. two-week championship), pin it here by Fleaflicker team id:
#   PLACEMENT_OVERRIDES = {"2019": {"champion": 123456, "runner_up": 234567, "third": 345678}}
PLACEMENT_OVERRIDES = {}

BLANK = ["", "", "", "", "", "", ""]
LINEUPS_HEADER = "--- WEEKLY LINEUPS & OPTIMAL SCORES (ALL SEASONS) ---"
MOVES_HEADER = "--- WAIVER & FREE AGENT MOVES (ALL SEASONS) ---"
# Profile rows listing the past seasons whose lineups / waiver moves were fully looked up, so a
# season Fleaflicker has nothing for isn't asked for on every run
LINEUPS_CHECKED = "Fleaflicker Lineups Checked"
MOVES_CHECKED = "Fleaflicker Moves Checked"
DRAFTS_CHECKED = "Fleaflicker Drafts Checked"
DRAFTS_HEADER = "--- DRAFT HISTORY (ALL SEASONS) ---"
DRAFTS_COLUMNS = ["Season", "Draft", "Round", "Pick", "Team / Manager", "Player", "Original Owner", "Notes"]
STARTUP_ROUNDS = 8  # a draft with more rounds than this is a startup (every player), not a rookie draft
_debug_seen = set()


# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #
def current_season():
    now = datetime.now(timezone.utc)
    return now.year if now.month >= 3 else now.year - 1


def ordinal(n):
    try:
        n = int(n)
    except (TypeError, ValueError):
        return str(n)
    return f"{n}{'tsnrhtdd'[(n // 10 % 10 != 1) * (n % 10 < 4) * n % 10::4]}"


def num(x, default=0.0):
    """Fleaflicker wraps numbers as {"value": 1.0, "formatted": "1"}."""
    if isinstance(x, dict):
        x = x.get("value", x.get("formatted"))
    try:
        return float(str(x).replace(",", ""))
    except (TypeError, ValueError):
        return default


class FleaError(Exception):
    """A call kept failing after all retries (rate limit, outage...). Distinct from 'no such season'."""


def api(endpoint, **params):
    query = {"sport": "NFL"}
    query.update({k: v for k, v in params.items() if v is not None})
    url = API_BASE + endpoint + "?" + urllib.parse.urlencode(query)
    data = None
    for attempt in range(len(RETRY_BACKOFF) + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (dynasty-hub sync)"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as e:
            if e.code in (400, 404):      # season/league doesn't exist - not worth retrying
                print(f"  {endpoint} {params}: HTTP {e.code}")
                return None
            print(f"  {endpoint} {params}: HTTP {e.code} (attempt {attempt + 1})")
        except Exception as e:  # network hiccup, bad JSON...
            print(f"  {endpoint} {params}: {e} (attempt {attempt + 1})")
        if attempt < len(RETRY_BACKOFF):
            time.sleep(RETRY_BACKOFF[attempt])
    else:
        raise FleaError(f"{endpoint} {params} kept failing")
    time.sleep(REQUEST_DELAY)
    dbg_key = (endpoint, params.get("league_id"))
    if data is not None and DEBUG and dbg_key not in _debug_seen:
        _debug_seen.add(dbg_key)
        os.makedirs(DEBUG_DIR, exist_ok=True)
        with open(os.path.join(DEBUG_DIR, f"{endpoint}_{params.get('league_id', '')}.json"), "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1)
            f.write("\n")
    return data


# --------------------------------------------------------------------------- #
# finished drafts, saved once
# --------------------------------------------------------------------------- #
_draft_cache = None      # {"boards": {"league:season": trimmed board}, "sleeper": {...}}
_draft_cache_dirty = False
_boards_this_run = {}    # (league id, season) -> board, so one board is never read twice in a run


def reset_draft_cache():
    """Forget what was loaded or read this run (the next call reads fleaflicker_drafts.json again)."""
    global _draft_cache, _draft_cache_dirty
    _draft_cache, _draft_cache_dirty = None, False
    _boards_this_run.clear()


def draft_cache():
    global _draft_cache
    if _draft_cache is None:
        _draft_cache = {"boards": {}, "sleeper": {}}
        try:
            with open(DRAFT_CACHE_FILE, "r", encoding="utf-8") as f:
                saved = json.load(f)
            for k in _draft_cache:
                if isinstance(saved.get(k), dict):
                    _draft_cache[k] = saved[k]
        except (OSError, ValueError):
            pass
    return _draft_cache


def save_draft_cache():
    if not _draft_cache_dirty:
        return
    out = {"_about": "Finished draft boards saved by scripts/sync_fleaflicker.py so each is read once. "
                     "Delete an entry (or run Auto-Sync with full refresh) to read it again.",
           **draft_cache()}
    with open(DRAFT_CACHE_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), sort_keys=True)
        f.write("\n")


def draft_finished(season, today=None):
    """A season's rookie draft is over once the NFL season kicks off (past seasons always are)."""
    today = today or date.today()
    cur = current_season()
    return season < cur or (season == cur and today >= nfl_kickoff(cur))


def _trim_team(t):
    if not isinstance(t, dict):
        return t
    owners = [{"displayName": (o or {}).get("displayName")} for o in (t.get("owners") or [])[:1]]
    return {k: v for k, v in (("id", t.get("id")), ("name", t.get("name")), ("owners", owners)) if v}


def _trim_cell(c):
    if not c:
        return c   # empty cells keep their place: the column index is the draft slot
    out = {k: c[k] for k in ("slot", "fromOtherTeam", "descending") if k in c}
    if "team" in c:
        out["team"] = _trim_team(c["team"])
    if c.get("player"):
        pro = unwrap_player(c["player"])
        out["player"] = {"proPlayer": {k: pro[k] for k in ("nameFull", "nameFirst", "nameLast", "position") if pro.get(k)}}
    return out


def trim_board(data):
    """Only the parts of a FetchLeagueDraftBoard response the parsers read (keeps the file small)."""
    data = data or {}
    out = {}
    if data.get("draftOrder"):
        out["draftOrder"] = [_trim_team(t) for t in data["draftOrder"]]
    if data.get("rows"):
        out["rows"] = [{**({"round": r["round"]} if "round" in r else {}),
                        "cells": [_trim_cell(c) for c in r.get("cells") or []]} for r in data["rows"]]
    if data.get("orderedSelections"):
        out["orderedSelections"] = [_trim_cell(c) for c in data["orderedSelections"]]
    return out


def draft_board(league_id, season):
    """One season's draft board: from fleaflicker_drafts.json when that draft is finished and saved,
    otherwise from Fleaflicker (and saved once the draft is finished). FLEA_FULL_REFRESH reads anew."""
    global _draft_cache_dirty
    key = (str(league_id), int(season))
    if key in _boards_this_run:
        return _boards_this_run[key]
    boards = draft_cache()["boards"]
    ckey = f"{key[0]}:{key[1]}"
    if not FULL_REFRESH and ckey in boards:
        board = boards[ckey]
    else:
        board = trim_board(api("FetchLeagueDraftBoard", league_id=league_id, season=season))
        if draft_finished(key[1]):
            boards[ckey] = board   # empty too: a season with no board (or drafted elsewhere) stays empty
            _draft_cache_dirty = True
    _boards_this_run[key] = board
    return board


def team_label(team):
    """'Team Name (OwnerName)' - same shape the Sleeper sync uses."""
    team = team or {}
    name = (team.get("name") or "").strip()
    owners = team.get("owners") or []
    display = ((owners[0] or {}).get("displayName") or "").strip() if owners else ""
    if name and display and name.lower() != display.lower():
        return f"{name} ({display})"
    return name or display or f"Team {team.get('id', '?')}"


def player_label(pro, with_team=False):
    pro = pro or {}
    name = pro.get("nameFull") or f"{pro.get('nameFirst', '')} {pro.get('nameLast', '')}".strip() or "Unknown"
    pos = pro.get("position") or "FLEX"
    if with_team:
        return f"{name} ({pos} - {pro.get('proTeamAbbreviation') or 'FA'})"
    return f"{name} ({pos})"


def unwrap_player(p):
    """Trade/roster entries nest the player a few different ways."""
    p = p or {}
    for key in ("proPlayer",):
        if key in p:
            return p[key]
    lp = p.get("leaguePlayer")
    if isinstance(lp, dict):
        return lp.get("proPlayer") or lp
    return p


def epoch_to_dt(raw):
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return None
    if v <= 0:
        return None
    if v < 1e11:      # seconds, not ms
        v *= 1000.0
    return datetime.fromtimestamp(v / 1000.0, tz=timezone.utc)


def nfl_kickoff(season):
    d = date(season, 9, 1)
    while d.weekday() != 0:       # Labor Day = first Monday in September
        d += timedelta(days=1)
    return d + timedelta(days=3)  # Thursday night opener


def season_and_week(dt):
    """Season a trade belongs to + NFL week (offseason = Week 1, matches Sleeper rows)."""
    season = dt.year if dt.month >= 3 else dt.year - 1
    kickoff = nfl_kickoff(season)
    if dt.date() < kickoff:
        week = 1
    else:
        week = min(18, (dt.date() - kickoff).days // 7 + 1)
    return season, week


# --------------------------------------------------------------------------- #
# standings + scoreboard (one season)
# --------------------------------------------------------------------------- #
def fetch_standings(league_id, season):
    data = api("FetchLeagueStandings", league_id=league_id, season=season)
    if not data:
        return []
    teams = []
    divisions = data.get("divisions") or []
    for div in divisions:
        teams.extend(div.get("teams") or [])
    if not teams:
        teams = data.get("teams") or []

    out = []
    for t in teams:
        rec = t.get("recordOverall") or (t.get("record") or {}).get("overall") or t.get("record") or {}
        out.append({
            "id": t.get("id"),
            "label": team_label(t),
            "wins": int(num(rec.get("wins"))),
            "losses": int(num(rec.get("losses"))),
            "ties": int(num(rec.get("ties"))),
            "pf": num(t.get("pointsFor") if t.get("pointsFor") is not None else rec.get("pointsFor")),
            "api_rank": int(num(rec.get("rank"), 0)),
        })
    return out


def fetch_scoreboard(league_id, season, keep_unplayed=False):
    """Returns {period: [game, ...]} with normalised games.

    keep_unplayed keeps scheduled games that haven't been played yet (written as 0-0),
    so the current season carries its full schedule like the Sleeper leagues do.
    """
    periods = {}
    seen_ids = set()
    max_period = LAST_PLAYOFF_WEEK
    for p in range(1, LAST_PLAYOFF_WEEK + 1):
        if p > max_period:
            break
        data = api("FetchLeagueScoreboard", league_id=league_id, season=season, scoring_period=p)
        if not data:
            break
        if p == 1:
            ordinals = [int(num(e.get("ordinal", e.get("value")), 0)) for e in (data.get("eligibleSchedulePeriods") or [])]
            ordinals = [o for o in ordinals if o > 0]
            if ordinals:
                max_period = min(max(ordinals), LAST_PLAYOFF_WEEK)
        games = []
        for g in data.get("games") or []:
            home, away = g.get("home") or {}, g.get("away") or {}
            if not home.get("id") or not away.get("id"):
                continue  # bye
            hs = num((g.get("homeScore") or {}).get("score", g.get("homeScore")))
            as_ = num((g.get("awayScore") or {}).get("score", g.get("awayScore")))
            final = bool(g.get("isFinalScore") or g.get("isFinal"))
            if not final and hs == 0 and as_ == 0 and not keep_unplayed:
                continue  # not played yet
            games.append({
                "gid": str(g.get("id") or f"{p}-{home.get('id')}-{away.get('id')}"),
                "home": home, "away": away,
                "hs": hs, "as": as_, "final": final,
                # Only present on playoff games; used to pin champion / 3rd place exactly
                "champ_game": bool(g.get("isChampionshipGame")),
                "third_game": bool(g.get("isThirdPlaceGame")),
            })
        ids = {g["gid"] for g in games}
        if not games or ids <= seen_ids:
            break
        seen_ids |= ids
        periods[p] = games
    return periods


def rank_teams(rows):
    rows.sort(key=lambda r: (-r["wins"], r["losses"], -r["pf"]))
    for i, r in enumerate(rows, 1):
        r["rank"] = i
    return rows


def infer_placements(season, rows, periods, reg_weeks):
    """champion / runner_up / third -> team id. Needs finished playoff weeks."""
    ov = PLACEMENT_OVERRIDES.get(str(season))
    if ov:
        return ov
    rank = {r["id"]: r["rank"] for r in rows}
    playoff_periods = sorted(p for p in periods if p > reg_weeks)
    if not playoff_periods:
        return {}
    last = playoff_periods[-1]
    last_games = periods[last]
    if not all(g["final"] for g in last_games):
        return {}  # season still in progress

    def winner_loser(g):
        if g["hs"] == g["as"]:
            return None, None
        return (g["home"]["id"], g["away"]["id"]) if g["hs"] > g["as"] else (g["away"]["id"], g["home"]["id"])

    # Fleaflicker flags the championship / 3rd place games itself; trust that over the bracket heuristic
    flagged_champ = [g for p in playoff_periods for g in periods[p] if g.get("champ_game") and g["final"]]
    if flagged_champ:
        w, l = winner_loser(flagged_champ[-1])
        if w is not None:
            result = {"champion": w, "runner_up": l}
            flagged_third = [g for p in playoff_periods for g in periods[p] if g.get("third_game") and g["final"]]
            if flagged_third:
                w3, _ = winner_loser(flagged_third[-1])
                if w3 is not None:
                    result["third"] = w3
            return result

    prev_w, prev_l = set(), set()
    if len(playoff_periods) > 1:
        for g in periods[playoff_periods[-2]]:
            w, l = winner_loser(g)
            if w is not None:
                prev_w.add(w)
                prev_l.add(l)

    def strength(g):
        return rank.get(g["home"]["id"], 99) + rank.get(g["away"]["id"], 99)

    if prev_w:
        champ_c = [g for g in last_games if g["home"]["id"] in prev_w and g["away"]["id"] in prev_w]
        third_c = [g for g in last_games if g["home"]["id"] in prev_l and g["away"]["id"] in prev_l]
    else:
        champ_c, third_c = list(last_games), []
    if not champ_c:
        champ_c = list(last_games)

    champ_game = min(champ_c, key=strength)
    w, l = winner_loser(champ_game)
    if w is None:
        return {}
    result = {"champion": w, "runner_up": l}
    third_c = [g for g in third_c if g is not champ_game]
    if third_c:
        w3, _ = winner_loser(min(third_c, key=strength))
        if w3 is not None:
            result["third"] = w3
    return result


def build_season(league_id, season):
    rows = fetch_standings(league_id, season)
    if not rows:
        return None
    periods = fetch_scoreboard(league_id, season, keep_unplayed=(season == current_season()))

    # --- safety net: if the standings payload carried no usable record/PF,
    # rebuild them from the scoreboard (regular-season weeks only).
    if rows and not any(r["wins"] + r["losses"] + r["ties"] for r in rows) and periods:
        print(f"  {season}: standings had no records, deriving from scoreboard")
        by_id = {r["id"]: r for r in rows}
        for p, games in periods.items():
            if p > FALLBACK_REG_SEASON_WEEKS:
                continue
            for g in games:
                if not g["final"]:
                    continue
                for tid, mine, theirs in ((g["home"]["id"], g["hs"], g["as"]), (g["away"]["id"], g["as"], g["hs"])):
                    r = by_id.get(tid)
                    if not r:
                        continue
                    r["pf"] += mine
                    if mine > theirs:
                        r["wins"] += 1
                    elif mine < theirs:
                        r["losses"] += 1
                    else:
                        r["ties"] += 1

    rank_teams(rows)
    reg_weeks = max((r["wins"] + r["losses"] + r["ties"] for r in rows), default=0) or FALLBACK_REG_SEASON_WEEKS
    placements = infer_placements(season, rows, periods, reg_weeks)
    return {"rows": rows, "periods": periods, "reg_weeks": reg_weeks, "placements": placements}


def placement_label(team_id, placements):
    if placements.get("champion") == team_id:
        return "🏆 League Champion"
    if placements.get("runner_up") == team_id:
        return "🥈 Runner-Up"
    if placements.get("third") == team_id:
        return "🥉 3rd Place"
    return "Regular Season"


# --------------------------------------------------------------------------- #
# trades
# --------------------------------------------------------------------------- #
def fetch_all_trades(league_id):
    trades, offset, seen_offsets = [], None, set()
    for _ in range(300):
        data = api("FetchTrades", league_id=league_id, filter="TRADES_COMPLETED", result_offset=offset)
        if not data:
            break
        trades.extend(data.get("trades") or [])
        nxt = data.get("resultOffsetNext")
        if nxt is None or nxt in seen_offsets:
            break
        seen_offsets.add(nxt)
        offset = nxt
    return trades


# --------------------------------------------------------------------------- #
# draft results (which player each traded pick turned into)
# --------------------------------------------------------------------------- #
PICK_RE = re.compile(r"(\d{4} Round \d+\w* Pick(?: \(originally from (?:[^()]|\([^()]*\))*\))?)( -> (?:Resulted in drafting: [^,\]]*|pick removed(?: \([^)]*\))?|pick unused))?")


def parse_draft_board(data, season, traded=None, pickers=None):
    """
    (season, round, original owner id) -> "Player (POS)" from one FetchLeagueDraftBoard response.
    Picks come either as `rows` of `cells` (one row per round) or as a flat `orderedSelections`
    list. `team` is whoever made the pick, so the original owner comes from the draft order. Older
    seasons have no `draftOrder`; there the owner of each slot is the team that used it most often.
    Cells may be listed by column or by pick order (and snake rounds run backwards), so use
    whichever reading agrees best with the picks nobody traded.
    `traded` ({(season, round, original owner id): id of the team that ended up with it}) fills in
    picks whose slot owner can't be read off the board, e.g. a team that traded away a whole round.
    `pickers`, if given, is filled with the id of the team that made each pick, by the same key.
    Some boards name each slot's original owner as the team instead; when every pick was made by
    its slot's owner although trades moved some of them, the board says nothing about who made them.
    """
    data = data or {}
    order = [team_id_of(t) for t in data.get("draftOrder") or []]
    cells = []   # (column index or None, round, cell)
    for r in data.get("rows") or []:
        for i, c in enumerate(r.get("cells") or []):
            if c:
                cells.append((i, int(num((c.get("slot") or {}).get("round") or r.get("round"), 0)), c))
    if not cells:
        for c in data.get("orderedSelections") or []:
            if c:
                cells.append((None, int(num((c.get("slot") or {}).get("round"), 0)), c))
    if not cells:
        return {}

    n = len(order) or max((int(num((c.get("slot") or {}).get("slot"), 0)) for _, _, c in cells), default=0)
    if not n:
        # Only an overall pick number: the busiest round gives the league size
        per_round = Counter(rnd for _, rnd, _ in cells)
        n = max(per_round.values())

    per_round = Counter(rnd for _, rnd, _ in cells)
    gap = {}   # round -> slot left out of a round one pick short (its later slots are numbered one lower)

    def slot_of(c, rnd=None):
        sl = c.get("slot") or {}
        s_ = int(num(sl.get("slot"), 0))
        if not s_ and n:
            overall = int(num(sl.get("overall"), 0))
            s_ = (overall - 1) % n + 1 if overall else 0
        return s_ + 1 if rnd in gap and s_ >= gap[rnd] else s_

    def owner(c):
        return team_id_of(c.get("team"))

    def untraded(c):
        return not c.get("fromOtherTeam") and owner(c)

    def snake_pos(rnd, c):
        # Position in the round-1 order: snake rounds reverse it
        s_ = slot_of(c, rnd)
        backwards = c.get("descending") if "descending" in c else rnd % 2 == 0
        return n + 1 - s_ if backwards else s_

    def from_order(pos):
        return order[pos - 1] if order and 1 <= pos <= n else None

    def inferred(position):
        votes = {}
        for i, rnd, c in cells:
            if untraded(c):
                votes.setdefault(position(i, rnd, c), Counter())[owner(c)] += 1
        best = {pos: cnt.most_common(1)[0][0] for pos, cnt in votes.items() if pos}
        return lambda i, rnd, c: best.get(position(i, rnd, c))

    def holder(rnd, o):
        return (traded or {}).get((int(season), rnd, o), o)

    teams = (set(order) | {owner(c) for _, _, c in cells} |
             {k[2] for k in traded or {} if k[0] == int(season)}) - {None}

    def assigned(position, rounds=None):
        # The slot order that best explains who made each pick: each position goes to the team whose
        # pick, after the trades, was most often in the hands of the team picking there
        score = Counter()
        for i, rnd, c in cells:
            pos = position(i, rnd, c)
            if pos and (rounds is None or rnd in rounds):
                for o in teams:
                    if holder(rnd, o) == owner(c):
                        score[(pos, o)] += 1
        best, taken = {}, set()
        for (pos, o), _ in sorted(score.items(), key=lambda kv: (-kv[1], str(kv[0]))):
            if pos not in best and o not in taken:
                best[pos] = o
                taken.add(o)
        return lambda i, rnd, c: best.get(position(i, rnd, c))

    linear_pos = lambda i, rnd, c: slot_of(c, rnd)
    snake = lambda i, rnd, c: snake_pos(rnd, c)

    def agreement(f):
        return sum(1 for i, rnd, c in cells if f(i, rnd, c) and holder(rnd, f(i, rnd, c)) == owner(c))

    # A round one pick short (a pick nobody made) numbers its slots without the gap: put the gap
    # where it best fits the order the full rounds show
    full = {rnd for rnd, k in per_round.items() if k == n}
    if full and len(full) < len(per_round):
        guide = max([assigned(linear_pos, full), assigned(snake, full)], key=agreement)
        for rnd in [r for r, k in per_round.items() if k == n - 1]:
            def fit(g):
                gap[rnd] = g
                return sum(1 for i, r, c in cells if r == rnd and guide(i, r, c) and holder(r, guide(i, r, c)) == owner(c))
            gap[rnd] = max(range(1, n + 1), key=fit)

    strategies = []
    if order:
        strategies += [
            lambda i, rnd, c: order[i] if i is not None and i < n else None,   # by column
            lambda i, rnd, c: from_order(slot_of(c, rnd)),                     # by slot
            lambda i, rnd, c: from_order(snake_pos(rnd, c)),                   # snake by slot
        ]
    strategies += [inferred(linear_pos), inferred(snake), assigned(linear_pos), assigned(snake)]

    orig_of = max(strategies, key=agreement)
    out, unplaced, slots, made_by = {}, [], {}, {}
    for i, rnd, c in cells:
        if not c.get("player"):
            continue
        pro = unwrap_player(c["player"])
        if not (pro.get("nameFull") or pro.get("nameLast")) or not rnd:
            continue
        orig = orig_of(i, rnd, c)
        key = (int(season), rnd, orig)
        pos = (slot_of(c, rnd), snake_pos(rnd, c))
        if orig and key not in out:
            out[key] = player_label(pro)
            made_by[key] = owner(c)
            slots.setdefault(orig, set()).update({("linear", pos[0]), ("snake", pos[1])})
        else:
            unplaced.append((rnd, owner(c), pos, player_label(pro)))
    # A traded pick the board couldn't place: the team that made it is the one the trades say ended up
    # with it. When that team ended up with several, the original owner's slot in other rounds decides.
    for rnd, picker, pos, label in unplaced:
        cands = [k for k, to in (traded or {}).items()
                 if k[0] == int(season) and k[1] == rnd and to == picker and k not in out]
        if len(cands) > 1:
            cands = [k for k in cands if slots.get(k[2], set()) & {("linear", pos[0]), ("snake", pos[1])}] or cands
        if len(cands) == 1:
            out[cands[0]] = label
            made_by[cands[0]] = picker
    moved = any(k[0] == int(season) and to != k[2] for k, to in (traded or {}).items())
    if pickers is not None and (not moved or any(by != k[2] for k, by in made_by.items())):
        pickers.update(made_by)
    return out


def trade_time(t):
    return num(t.get("approvedOn") or t.get("tradeTime") or t.get("createdOn"))


def settle_from_drafts(ordered, pickers, board_years, later_moves=(), max_nodes=200000):
    """For picks of drafts in `board_years`, the original owners that best fit the draft board.
    Each year and round is a small puzzle: every trade sent one of the picks the sender held then,
    and after the last trade each pick must be in the hands of the team the board shows making it.
    Picks are tried oldest trade first, the sender's own pick before others; a pick the sender
    doesn't seem to hold (the feed misses some trades) costs one; a pick that ends up with a team
    other than the one that made it costs two. Every cheapest answer is kept: where they agree the
    pick is settled; where they don't, or it still ends up with a team that didn't make it, it
    stays unknown. `later_moves` are trades the feed doesn't
    have, as (time, receiving team id, year, round, original owner id): a merge_into league's trades
    made after it moved to Sleeper. Returns {id(pick record): original owner id or ""}."""
    groups = {}
    for n_, (when, recv, yr, rnd, orig) in enumerate(later_moves):
        if yr in board_years and orig and recv:
            groups.setdefault((yr, rnd), []).append((when, ("later", n_), {}, None, recv, orig))
    for t in ordered:
        sides = t.get("teams") or []
        for side in sides:
            recv = team_id_of(side.get("team"))
            others = [o for o in sides if o is not side]
            giver = team_id_of(others[0].get("team")) if len(others) == 1 else None
            for pk in side.get("picksObtained") or []:
                yr, rnd, orig = pick_key_parts(pk)
                if yr in board_years and rnd and recv:
                    groups.setdefault((yr, rnd), []).append((trade_time(t), id(t), pk, giver, recv, orig))
    out = {}
    for (yr, rnd), moves in groups.items():
        moves = [m[1:] for m in sorted(moves, key=lambda m: m[0])]
        made = {k[2]: p for k, p in pickers.items() if k[:2] == (yr, rnd) and k[2]}   # slot owner -> picker
        best, nodes = [None, []], [0]

        def options(giver, recv, orig, holder):
            if orig or not giver:
                return [(orig, 0)]
            held = sorted((o for o in set(made) | set(holder) | {giver} if holder.get(o, o) == giver),
                          key=lambda o: (o != giver, o))
            return [(o, 0) for o in held] + [(o, 1) for o in sorted(made) if made[o] == recv and o not in held]

        def search(i, holder, cost, choice, before):
            # `before`: who held what when this trade started (a trade can't send back what it brings in)
            nodes[0] += 1
            if nodes[0] > max_nodes or (best[0] is not None and cost > best[0]):
                return
            if i == len(moves):
                cost += sum(2 for o, by in made.items() if holder.get(o, o) != by)
                if best[0] is None or cost < best[0]:
                    best[0], best[1] = cost, [choice]
                elif cost == best[0] and len(best[1]) < 200:
                    best[1].append(choice)
                return
            tid, _, giver, recv, orig = moves[i]
            if i and moves[i - 1][0] != tid:
                before = holder
            for o, c in options(giver, recv, orig, before):
                if o and o in choice[len(choice) - sum(1 for m in moves[:i] if m[0] == tid):]:
                    continue   # one pick can't go twice in the same trade
                search(i + 1, {**holder, o: recv} if o else holder, cost + c, choice + (o,), before)

        search(0, {}, 0, (), {})
        if nodes[0] > max_nodes or not best[1]:
            continue   # too many possibilities: leave these picks to the step-by-step tracking
        # A pick whose last move leaves it with a team that didn't make it: the trades we have can't
        # explain its path (one is missing, or HMJC's picks were re-entered by hand on Sleeper)
        last_move, holder = {}, {}
        for i, (o, (_, _, _, recv, _)) in enumerate(zip(best[1][0], moves)):
            if o:
                last_move[o], holder[o] = i, recv
        unexplained = {last_move[o] for o in last_move if o in made and holder[o] != made[o]}
        # Picks one team got in one trade can swap places without changing anything: settle them as a set
        together = {}
        for i, (tid, _, _, recv, orig) in enumerate(moves):
            if not orig:
                together.setdefault((tid, recv), []).append(i)
        for idx in together.values():
            picks = {tuple(sorted(str(sol[i]) for i in idx)) for sol in best[1]}
            for n_, i in enumerate(idx):
                if len(picks) == 1 and i not in unexplained:
                    agreed = {sol[i] for sol in best[1]}
                    value = agreed.pop() if len(agreed) == 1 else sorted(str(best[1][0][j]) for j in idx)[n_]
                    out[id(moves[i][1])] = value if value not in (None, "None") else ""
                else:
                    out[id(moves[i][1])] = ""
    return out


def resolve_pick_origins(trades, pickers=None, board_years=None, later_moves=()):
    """Fill in the original owner of traded picks that Fleaflicker left it off (every trade before
    2024 or so), as pk["_orig"]. Picks of drafts on a board we have (`board_years`, default every
    year in `pickers`) are settled against who made each pick (settle_from_drafts, which also takes
    `later_moves`). Others are
    tracked trade by trade: the pick sent is one of the sender's own and the ones it picked up in
    earlier trades of that year and round; the one candidate the receiving team went on to draft
    with decides (when `pickers` knows), else its own while it still has it, else the single one it
    picked up; with several picked up the pick gets no owner rather than a wrong one."""
    pickers = pickers or {}
    board_years = set(board_years) if board_years is not None else {k[0] for k in pickers}
    ordered = sorted(trades, key=trade_time)
    settled = settle_from_drafts(ordered, pickers, board_years, later_moves) if pickers else {}
    holder = {}   # (year, round, original owner id) -> id of the team holding it, for picks that moved
    for t in ordered:
        sides = t.get("teams") or []
        moves = []
        for side in sides:
            recv = team_id_of(side.get("team"))
            for pk in side.get("picksObtained") or []:
                yr, rnd, orig = pick_key_parts(pk)
                if not orig and id(pk) in settled:
                    orig = settled[id(pk)] or None
                    pk["_orig"] = orig or ""
                elif not orig and len(sides) == 2 and yr and rnd:
                    giver = team_id_of((sides[1] if side is sides[0] else sides[0]).get("team"))
                    held = [k[2] for k, h in holder.items() if k[:2] == (yr, rnd) and h == giver and k[2] != giver]
                    drafted_by_recv = [c for c in [giver] + held if pickers.get((yr, rnd, c)) == recv]
                    if len(drafted_by_recv) == 1:
                        orig = drafted_by_recv[0]
                    elif holder.get((yr, rnd, giver), giver) == giver:
                        orig = giver
                    else:
                        orig = held[0] if len(held) == 1 else None
                    pk["_orig"] = orig or ""
                if yr and rnd and orig and recv:
                    moves.append(((yr, rnd, orig), recv))
        for key, recv in moves:
            holder[key] = recv


def traded_pick_key(pk, side, sides):
    """(year, round, original owner id) for a pick in a trade. Fleaflicker leaves the original
    owner off a team's own pick, so in a two-team trade it came from the other side (unless
    resolve_pick_origins worked out it was one the other side had picked up)."""
    yr, rnd, orig = pick_key_parts(pk)
    if "_orig" in pk:
        return yr, rnd, pk["_orig"] or None
    if not orig and len(sides) == 2:
        other = sides[1] if side is sides[0] else sides[0]
        orig = team_id_of(other.get("team"))
    return yr, rnd, orig


def fetch_draft_results(league_id, trades, first, last):
    """Draft boards for every season whose picks were traded (finished drafts only): the player
    drafted with each pick, the seasons that couldn't be read, and who made each pick."""
    seasons = set()
    for t in trades:
        for side in t.get("teams") or []:
            for pk in side.get("picksObtained") or []:
                yr = pick_key_parts(pk)[0]
                if first <= yr <= last:
                    seasons.add(yr)
    # Who ended up with each traded pick (newest trade wins), to place picks the board can't
    traded = {}
    for t in sorted(trades, key=trade_time):
        sides = t.get("teams") or []
        for side in sides:
            for pk in side.get("picksObtained") or []:
                key = traded_pick_key(pk, side, sides)
                if all(key):
                    traded[key] = team_id_of(side.get("team"))
    out, failed, pickers = {}, set(), {}
    saved = {k for k in draft_cache()["boards"] if not FULL_REFRESH}
    from_file = [y for y in sorted(seasons) if f"{league_id}:{y}" in saved]
    if from_file:
        print(f"  draft boards {from_file} read from {DRAFT_CACHE_FILE}")
    for season in sorted(seasons):
        try:
            data = draft_board(league_id, season)
            got = parse_draft_board(data, season, traded, pickers)
        except FleaError as e:
            print(f"  draft {season} skipped: {e}")
            failed.add(season)
            continue
        out.update(got)
        if season in from_file:
            continue
        print(f"  draft {season}: {len(got)} picks made")
        if not got and season < current_season():
            # Unexpected response shape: log enough to fix the parser from the run log
            data = data or {}
            sample = (data.get("orderedSelections") or [None])[0] or \
                     next((c for r in data.get("rows") or [] for c in r.get("cells") or [] if c), None)
            print(f"  (draft board keys: {sorted(data.keys())[:12]}; "
                  f"pick keys: {sorted(sample.keys())[:12] if isinstance(sample, dict) else None})")
    return out, failed, pickers


def draft_board_rows(data, season, labels, redraft=False, traded=None):
    """Every pick on one FetchLeagueDraftBoard response as draft-history rows (DRAFTS_COLUMNS), in pick
    order. `labels` maps team id -> "Team (owner)" for that season. The original owner, filled in only
    when another team made the pick, comes from parse_draft_board's reading of the slot order."""
    data = data or {}
    cells = [c for r in data.get("rows") or [] for c in r.get("cells") or [] if c]
    ordered = bool(not cells)
    if ordered:
        cells = [c for c in data.get("orderedSelections") or [] if c]
    picks = []
    for i, c in enumerate(cells):
        pro = unwrap_player(c.get("player")) if c.get("player") else {}
        sl = c.get("slot") or {}
        rnd = int(num(sl.get("round"), 0))
        if not rnd or not (pro.get("nameFull") or pro.get("nameLast")):
            continue
        picks.append((rnd, int(num(sl.get("overall"), 0)), int(num(sl.get("slot"), 0)), i, c, player_label(pro)))
    if not picks:
        return []
    n = max(Counter(p[0] for p in picks).values())
    # Pick order: the overall number when the board has it, else the round, then the slot (or list order)
    picks.sort(key=lambda p: (p[1] or (p[0] - 1) * n + (p[2] or 0), p[0], p[3] if ordered else p[2], p[3]))
    origin = {(rnd, label): orig for (_, rnd, orig), label in parse_draft_board(data, season, traded).items()}
    # Rookie drafts here often run a few uneven extra rounds (teams passing), so count picks, not rounds
    kind = "Redraft" if redraft else "Startup" if len(picks) > STARTUP_ROUNDS * n else "Rookie"
    rows = []
    for overall, (rnd, _, _, _, c, label) in enumerate(picks, 1):
        tid = team_id_of(c.get("team"))
        team = labels.get(tid) or team_label(c.get("team"))
        orig = origin.get((rnd, label))
        orig_label = labels.get(orig, "") if orig and orig != tid else ""
        rows.append([str(season), kind, str(rnd), str(overall), team, label, orig_label, ""])
    return rows


def fetch_draft_history(league, seasons, labels_by_season, trades):
    """Draft-history rows for `seasons` and the seasons whose board was read (empty boards included,
    e.g. a season drafted elsewhere), so past seasons are only asked for once."""
    traded = {}
    for t in sorted(trades, key=trade_time):
        sides = t.get("teams") or []
        for side in sides:
            for pk in side.get("picksObtained") or []:
                key = traded_pick_key(pk, side, sides)
                if all(key):
                    traded[key] = team_id_of(side.get("team"))
    rows, done = [], set()
    for season in sorted(seasons):
        try:
            data = draft_board(league["id"], season)
            labels = labels_by_season.get(season) or {str(r["id"]): r["label"]
                                                       for r in fetch_standings(league["id"], season) if r["id"] is not None}
        except FleaError as e:
            print(f"  draft board {season} skipped: {e}")
            continue
        got = draft_board_rows(data, season, labels, league.get("type") == "redraft", traded)
        print(f"  draft board {season}: {len(got)} picks")
        rows.extend(got)
        done.add(season)
    return rows, done


def log_unmatched_picks(trades, drafted):
    """Traded picks from a draft we have that still found no player: log what the board has instead."""
    have = {(y, r) for y, r, _ in drafted}
    missing = sorted({traded_pick_key(pk, side, t.get("teams") or [])
                      for t in trades for side in t.get("teams") or []
                      for pk in side.get("picksObtained") or []} - set(drafted), key=str)
    for yr, rnd, orig in (k for k in missing if all(k)):
        if (yr, rnd) in have:
            owners = sorted(o for y, r, o in drafted if (y, r) == (yr, rnd))
            print(f"  unmatched pick {yr} round {rnd} from team {orig}; board round has teams {owners}")


SLEEPER_PICK_RE = re.compile(r"(\d{4}) Round (\d+)\w* Pick \(originally from ((?:[^()]|\([^()]*\))*)\)")


def sleeper_era_moves(rows, team_of, manager, last):
    """Pick moves from the merge target's trade rows after `last` (trades made on Sleeper), as
    (time, receiving team id, year, round, original owner id) with Fleaflicker team ids."""
    moves = []
    for r in rows or []:
        if int(num(r[0], 0)) <= last:
            continue
        when = trade_date(r).replace(tzinfo=timezone.utc).timestamp() * 1000
        for side in str(r[4]).split(" <---> "):
            m = re.match(r"^(.*?) received: \[(.*)\]$", side, re.S)
            recv = m and team_of.get(manager(m.group(1)))
            for p in SLEEPER_PICK_RE.finditer(m.group(2) if m else ""):
                orig = team_of.get(manager(p.group(3)))
                if recv and orig:
                    moves.append((when, recv, int(p.group(1)), int(p.group(2)), orig))
    return moves


def saved_sleeper_drafts(target_name, years, picked):
    """(drafted, done) like sync_leagues.draft_results, from fleaflicker_drafts.json, when every one
    of `years` is saved there (else None). Fills `picked` with who made each pick."""
    saved = draft_cache()["sleeper"].get(target_name.strip().lower()) or {}
    if FULL_REFRESH or not years or any(str(y) not in saved for y in years):
        return None
    drafted = {}
    for y in years:
        for rnd, owner, player, by in saved[str(y)]:
            drafted[(str(y), int(rnd), owner)] = player
            if by:
                picked[(str(y), int(rnd), owner)] = by
    return drafted, {str(y) for y in years}


def save_sleeper_drafts(target_name, drafted, done, picked):
    """Save the finished seasons of a sync_leagues.draft_results read (startup drafts as no picks)."""
    global _draft_cache_dirty
    saved = draft_cache()["sleeper"].setdefault(target_name.strip().lower(), {})
    for season in done:
        if not draft_finished(int(season)):
            continue
        saved[str(season)] = sorted([rnd, owner, player, picked.get((s_, rnd, owner), "")]
                                    for (s_, rnd, owner), player in drafted.items() if s_ == str(season))
        _draft_cache_dirty = True


def sleeper_draft_results(league, trades, last, history_rows=None):
    """Draft results for picks of drafts held after a merge_into league moved to Sleeper (e.g.
    HMJC's 2021-2023 picks traded on Fleaflicker, used in Sleeper drafts), keyed like
    fetch_draft_results by Fleaflicker team id. The Sleeper draft names the manager who held each
    slot; a Fleaflicker team is the same manager under the aliases in managers_config.json.
    Also returns the years that couldn't be read, so stored results for them are kept, who made
    each pick (as a Fleaflicker team id), and the picks' moves in later Sleeper trades (from the
    merge target's trade rows in `history_rows`; see sleeper_era_moves)."""
    years = {pick_key_parts(pk)[0] for t in trades for side in t.get("teams") or [] for pk in side.get("picksObtained") or []}
    years = {y for y in years if last < y <= current_season()}
    target = next((lg for lg in league_config.leagues("sleeper")
                   if lg["name"].strip().lower() == str(league.get("merge_into") or "").strip().lower()), None)
    if not years or not target:
        return {}, set(), {}, []
    picked = {}
    got = saved_sleeper_drafts(target["name"], years, picked)
    if got:
        print(f"  Sleeper drafts {sorted(years)} read from {DRAFT_CACHE_FILE}")
    else:
        import sync_leagues   # only needed here; it reads the Sleeper league list on import
        info = sync_leagues.optional_fetches(lambda: sync_leagues.fetch_league(target["id"]))
        got = info and sync_leagues.optional_fetches(
            lambda: sync_leagues.draft_results(info, {str(y) for y in years}, {}, rookie_only=True, pickers=picked))
        if not got:
            print(f"  Sleeper drafts {sorted(years)} could not be read; stored results kept")
            return {}, years, {}, []
        save_sleeper_drafts(target["name"], got[0], got[1], picked)
    drafted, done = got
    aliases = league_config.manager_aliases()
    manager = lambda user: league_config.master_owner(user, aliases).lower()  # noqa: E731
    # Fleaflicker team id -> manager: the last season's standings name each team's owner
    managers = {}
    for t in trades:
        for side in t.get("teams") or []:
            if team_id_of(side.get("team")):
                managers[team_id_of(side.get("team"))] = team_label(side.get("team"))
    try:
        managers.update({team_id_of(r["id"]): r["label"] for r in fetch_standings(league["id"], last)})
    except FleaError as e:
        print(f"  standings {last} for team owners: {e}")
    team_of = {}
    for tid, label in managers.items():
        team_of.setdefault(manager(label), tid)
    out, pickers = {}, {}
    for (season, rnd, user), player in drafted.items():
        tid = team_of.get(manager(user))
        if tid and int(season) > last:
            out[(int(season), rnd, tid)] = player
            by = team_of.get(manager(picked.get((season, rnd, user), "")))
            if by:
                pickers[(int(season), rnd, tid)] = by
    later = sleeper_era_moves(existing_section_rows(history_rows, "TRADE"), team_of, manager, last)
    print(f"  Sleeper drafts {sorted(int(y) for y in done)}: {len(out)} picks of Fleaflicker teams, "
          f"{len(later)} later Sleeper pick moves")
    return out, years - {int(y) for y in done}, pickers, later


def copy_lineage(kept_rows, fresh_rows, keep_years=()):
    """Stored trade rows (kept for their old team names) get the draft results from the
    freshly built copy of the same trade: same date and the same picks in the same order.
    The fresh result replaces a stored one, so a corrected pick owner fixes old rows too; only
    picks from keep_years (drafts that couldn't be read this run) keep what was stored."""
    def picks(row):
        return [m.group(1).split(" (originally")[0] for m in PICK_RE.finditer(str(row[4]))]

    by_date = {}
    for f in fresh_rows:
        by_date.setdefault(f[1], []).append(f)
    out = []
    for k in kept_rows:
        match = next((f for f in by_date.get(k[1], []) if picks(f) == picks(k) and picks(k)), None)
        if not match:
            out.append(k)
            continue
        lineage = iter([m.group(2) or "" for m in PICK_RE.finditer(str(match[4]))])

        def fill(m):
            fresh = next(lineage, "")   # advance for every pick so they stay paired
            if not fresh and int(m.group(1)[:4]) in keep_years:
                return m.group(0)
            return m.group(1) + fresh
        text = PICK_RE.sub(fill, str(k[4]))
        out.append([*k[:4], text, *k[5:]])
    return out


def build_trade_rows(trades, season_labels, latest_label, drafted=None):
    def label_for(team, season):
        tid = (team or {}).get("id")
        return season_labels.get(season, {}).get(tid) or latest_label.get(tid) or team_label(team)

    rows = []
    for t in trades:
        dt = epoch_to_dt(t.get("approvedOn") or t.get("tradeTime") or t.get("createdOn"))
        if not dt:
            continue
        season, week = season_and_week(dt)
        sides = t.get("teams") or []
        if len(sides) < 2:
            continue

        teams_involved = " & ".join(label_for(s.get("team"), season) for s in sides)
        parts = []
        for s in sides:
            mgr = label_for(s.get("team"), season)
            items = []
            for p in s.get("playersObtained") or []:
                items.append(player_label(unwrap_player(p)))
            for pk in s.get("picksObtained") or []:
                slot = pk.get("slot") or {}
                rnd = slot.get("round") or pk.get("round") or 1
                desc = f"{pk.get('season', '')} Round {ordinal(rnd)} Pick"
                orig = pk.get("originalOwner") or pk.get("originalTeam")
                if orig:
                    desc += f" (originally from {label_for(orig, season)})"
                player = (drafted or {}).get(traded_pick_key(pk, s, sides))
                if player:
                    desc += f" -> Resulted in drafting: {player}"
                items.append(desc.strip())
            parts.append(f"{mgr} received: [{', '.join(items) if items else 'Nothing'}]")

        local = dt.astimezone(league_config.CENTRAL)   # dated in the leagues' time zone, not UTC
        date_str = f"{local.month}/{local.day}/{local.year}"
        rows.append((dt, [str(season), date_str, f"Week {week}", teams_involved, " <---> ".join(parts), "", ""]))

    rows.sort(key=lambda x: x[0], reverse=True)   # newest first, like the Sleeper block
    return [r for _, r in rows]


# --------------------------------------------------------------------------- #
# rosters + picks (current season only)
# --------------------------------------------------------------------------- #
def fetch_roster_str(league_id, team_id, season):
    try:
        data = api("FetchRoster", league_id=league_id, team_id=team_id, season=season)
    except FleaError:
        return ""
    names = []
    if data:
        for grp in data.get("groups") or []:
            for slot in grp.get("slots") or []:
                lp = slot.get("leaguePlayer")
                if lp:
                    names.append(player_label(unwrap_player(lp), with_team=True))
    return ", ".join(names)


def team_id_of(x):
    """Team id as a string from either a team dict or a bare id (None if missing)."""
    if isinstance(x, dict):
        x = x.get("id")
    return str(x) if x not in (None, "") else None


def pick_key_parts(pk):
    """(year, round, original-owner id) for a pick record from FetchTeamPicks or a trade."""
    yr = int(num(pk.get("season"), 0))
    slot = pk.get("slot") or {}
    rnd = int(num(slot.get("round") or pk.get("round"), 0))
    orig = team_id_of(pk.get("originalOwner") or pk.get("originalTeam") or slot.get("originalOwner"))
    return yr, rnd, orig


def latest_pick_owners(trades):
    """
    Who holds each traded pick right now, according to trade history.
    Key = (year, round, original owner id) -> id of the team that received it in the newest trade.
    """
    latest = {}
    for t in trades:
        dt = epoch_to_dt(t.get("approvedOn") or t.get("tradeTime") or t.get("createdOn"))
        if not dt:
            continue
        for side in t.get("teams") or []:
            recv = team_id_of(side.get("team"))
            for pk in side.get("picksObtained") or []:
                yr, rnd, orig = pick_key_parts(pk)
                if not (yr and rnd and orig and recv):
                    continue
                key = (yr, rnd, orig)
                if key not in latest or dt > latest[key][0]:
                    latest[key] = (dt, recv)
    return {k: v[1] for k, v in latest.items()}


def fetch_team_picks_raw(league_id, team_id, season):
    """Every future pick Fleaflicker lists for a team (it can include picks the team traded away)."""
    try:
        data = api("FetchTeamPicks", league_id=league_id, team_id=team_id)
    except FleaError:
        return []
    # This year's rookie picks stay listed until the NFL season starts (the rookie draft is over by
    # then); the season itself rolls over on March 1, months before the draft.
    first_year = season if date.today() < nfl_kickoff(season) else season + 1
    out = []
    for pk in (data or {}).get("picks") or []:
        yr, rnd, orig = pick_key_parts(pk)
        if not (rnd and first_year <= yr < first_year + FUTURE_PICK_SEASONS):
            continue
        owner = team_id_of(pk.get("ownedBy") or pk.get("owner") or pk.get("currentOwner"))
        out.append({"yr": yr, "rnd": rnd, "orig": orig, "owner": owner})
    return out


def resolve_pick_strings(raw_by_team, trade_owner, labels=None, acquired_out=None):
    """
    Keep each pick only on the team that actually holds it now.
    Order of evidence: an explicit owner field on the pick, then the newest trade
    involving that pick, then 'listed by two teams -> the original owner traded it away'.
    With acquired_out (a dict), also fills team id -> "2027 Round 1 from <original team> | ..."
    for the picks a team got from someone else (labels: team id -> team label).
    """
    listed = {}
    for tid, picks in raw_by_team.items():
        for pk in picks:
            listed.setdefault((pk["yr"], pk["rnd"], pk["orig"] or tid), set()).add(tid)

    result, dropped = {}, 0
    for tid, picks in raw_by_team.items():
        kept = {}
        for pk in picks:
            orig = pk["orig"] or tid
            key = (pk["yr"], pk["rnd"], orig)
            if pk["owner"]:
                keep = pk["owner"] == tid
            elif key in trade_owner:
                keep = trade_owner[key] == tid
            else:
                keep = len(listed[key]) <= 1 or orig != tid
            if keep:
                kept[key] = (pk["yr"], pk["rnd"])
            else:
                dropped += 1
        ordered = sorted(kept.values())
        result[tid] = ", ".join(f"{y} Mid Round {r}" for y, r in ordered) if ordered else "None"
        if acquired_out is not None:
            acquired_out[tid] = " | ".join(
                f"{y} Round {r} from {(labels or {}).get(o, f'Team {o}')}"
                for y, r, o in sorted(kept) if o != tid)
    print(f"  picks: dropped {dropped} listing(s) of picks the team no longer holds")
    return result


# --------------------------------------------------------------------------- #
# lineups + waiver moves
# --------------------------------------------------------------------------- #
def optimal_points(slot_eligibility, pool):
    """Best starting score: slots (lists of allowed positions) filled from pool [(pos, pts)],
    most restrictive slot first."""
    remaining = sorted(pool, key=lambda x: -x[1])
    total = 0.0
    for allowed in sorted(slot_eligibility, key=len):
        for i, (pos, pts) in enumerate(remaining):
            if pos in allowed:
                total += pts
                remaining.pop(i)
                break
    return total


def fetch_lineup_rows(league_id, season, periods, labels):
    """One row per team per played week, same columns as the Sleeper sync, and how many
    games could not be read (a season with any is not saved, so the next run tries it again)."""
    rows, failed = [], 0
    for p in sorted(periods):
        for g in periods[p]:
            if not g["final"] and g["hs"] == 0 and g["as"] == 0:
                continue
            try:
                # No season here: Fleaflicker answers FetchLeagueBoxscore with HTTP 400 when it's given
                # one. The game id already pins the season; the week is dropped too if that call fails.
                box = (api("FetchLeagueBoxscore", league_id=league_id, scoring_period=p, fantasy_game_id=g["gid"])
                       or api("FetchLeagueBoxscore", league_id=league_id, fantasy_game_id=g["gid"]))
            except FleaError as e:
                print(f"  lineup {season} week {p}: {e}")
                failed += 1
                continue
            if not box:
                failed += 1
                continue
            sides = {"home": {"start": [], "bench": [], "slots": []}, "away": {"start": [], "bench": [], "slots": []}}
            for grp in box.get("lineups") or []:
                starting = str(grp.get("group") or "").upper() == "START"
                for slot in grp.get("slots") or []:
                    pos = slot.get("position") or {}
                    elig = pos.get("eligibility") or [pos.get("label")]
                    for side in ("home", "away"):
                        if starting:
                            sides[side]["slots"].append(set(elig))
                        lp = slot.get(side)
                        if not lp:
                            continue
                        pro = unwrap_player(lp)
                        pts = num(lp.get("viewingActualPoints"))
                        sides[side]["start" if starting else "bench"].append((pro.get("position") or "FLEX", pts, player_label(pro)))
            for side, score in (("home", g["hs"]), ("away", g["as"])):
                d = sides[side]
                if not d["start"] and not d["bench"]:
                    continue
                pool = [(pos, pts) for pos, pts, _ in d["start"] + d["bench"]]
                # Fleaflicker works out the best lineup itself (pointsHome / pointsAway); prefer it
                optimum = num((((box.get("points" + side.capitalize()) or {}).get("scoringPeriod") or {}).get("optimum")))
                best = max(optimum or optimal_points(d["slots"], pool), score)
                fmt = lambda xs: "; ".join(f"{label} {pts:.2f}" for _, pts, label in xs)
                rows.append([str(season), f"Week {p}", labels.get(g[side]["id"]) or team_label(g[side]),
                             f"{score:.2f}", f"{best:.2f}", fmt(d["start"]),
                             fmt(sorted(d["bench"], key=lambda x: -x[1]))])
    return rows, failed


def fetch_move_rows(league_id, labels_by_season, seasons, season_param=None):
    """Waiver claims and free-agent adds for `seasons`, newest first, plus the seasons whose list
    is complete (the feed went past them or ran out). Fleaflicker lists the drop that goes with an
    add as its own item, so a team's drops within a minute of an add are joined to it."""
    rows, drops, offset, seen = [], [], None, set()
    oldest, done = min(seasons), False
    for _ in range(MAX_TRANSACTION_PAGES):
        data = api("FetchLeagueTransactions", league_id=league_id, season=season_param, result_offset=offset)
        if not data:
            break
        older = False
        for item in data.get("items") or []:
            tx = item.get("transaction") or {}
            dt = epoch_to_dt(item.get("timeEpochMilli"))
            if not dt:
                continue
            tx_season, week = season_and_week(dt)
            if tx_season < oldest:
                older = True
                continue
            if tx_season not in seasons:
                continue
            kind = str(tx.get("type") or "")
            team = tx.get("team") or {}
            if kind == "TRANSACTION_DROP":
                drops.append((dt, team.get("id"), player_label(unwrap_player(tx.get("player")))))
                continue
            if kind not in ("TRANSACTION_CLAIM", "TRANSACTION_ADD"):
                continue
            bid = tx.get("bidAmount") if tx.get("bidAmount") is not None else (tx.get("waiverBid") or "")
            labels = labels_by_season.get(tx_season) or {}
            local = dt.astimezone(league_config.CENTRAL)
            rows.append([str(tx_season), f"Week {week}", f"{local.month}/{local.day}/{local.year}",
                         labels.get(team.get("id")) or team_label(team),
                         "Waiver" if kind == "TRANSACTION_CLAIM" else "Free Agent",
                         player_label(unwrap_player(tx.get("player"))), "", f"{num(bid, 0):g}" if bid != "" else "",
                         (dt, team.get("id"))])
        nxt = data.get("resultOffsetNext")
        if older or nxt is None or nxt in seen:
            done = True
            break
        seen.add(nxt)
        offset = nxt
    # Without reaching the end of the feed, the oldest season in it may be cut short
    complete = set(seasons) if done else {s_ for s_ in seasons if any(int(r[0]) < s_ for r in rows)}
    return [attach_drops(r, drops) for r in rows if int(r[0]) in complete], complete


def fetch_season_moves(league_id, labels_by_season, seasons):
    """fetch_move_rows over the whole feed, then once per season still empty with a season
    parameter (in case Fleaflicker only lists one season's transactions at a time)."""
    rows, complete = fetch_move_rows(league_id, labels_by_season, set(seasons))
    found = {int(r[0]) for r in rows}
    for season in sorted(set(seasons) - found):
        more, _ = fetch_move_rows(league_id, labels_by_season, {season}, season_param=season)
        rows.extend(more)
        if more:
            complete.add(season)
    return rows, complete


def attach_drops(row, drops):
    """Fill the Dropped column of an add row (its last item is (time, team id)) from drops made
    by the same team within a minute of it."""
    (dt, team_id), out = row[8], row[:8]
    out[6] = ", ".join(label for t, tid, label in drops
                       if tid == team_id and abs((t - dt).total_seconds()) <= 60)
    return out


def existing_section_rows(rows, word):
    """Data rows of the section whose header contains `word` (upper case)."""
    out, active = [], False
    for r in rows or []:
        c0 = str(r[0] if r else "").strip()
        if c0.upper().startswith("---"):
            active = word in c0.upper()
            continue
        if active and c0 and c0 != "Season":
            out.append(r)
    return out


def checked_seasons(rows, key):
    """Seasons listed on the profile row `key` (a comma-separated list) of a league block."""
    for r in rows or []:
        c0 = str(r[0] if r else "").strip()
        if c0.upper().startswith("---") and "PROFILE" not in c0.upper():
            break
        if c0 == key:
            return {int(x) for x in re.findall(r"\d{4}", str(r[1]))}
    return set()


def set_checked(rows, key, seasons):
    """Write `seasons` to the profile row `key`, merged with what it lists; adds the row if needed."""
    seasons = sorted(set(seasons) | checked_seasons(rows, key))
    if not seasons:
        return rows
    value = ", ".join(str(y) for y in seasons)
    end = len(rows)
    for i, r in enumerate(rows):
        c0 = str(r[0] if r else "").strip()
        if c0 == key:
            rows[i] = [key, value, *([""] * 5)]
            return rows
        if i and c0.upper().startswith("---"):
            end = i
            break
    while end > 1 and not any(str(c).strip() for c in rows[end - 1]):
        end -= 1   # before the blank line that ends the profile
    rows.insert(end, [key, value, *([""] * 5)])
    return rows


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #
def finished_seasons(rows, first, last):
    """{season: (standings rows, matchup rows)} for seasons in `rows` that already have a champion.
    A finished season never changes, so the sync reuses these rows instead of re-fetching them."""
    standings = existing_section_rows(rows, "STANDINGS")
    matchups = existing_section_rows(rows, "MATCHUPS")
    out = {}
    for season in range(first, last + 1):
        st = [r for r in standings if str(r[0]).strip() == str(season)]
        mu = [r for r in matchups if str(r[0]).strip() == str(season)]
        if st and mu and any("League Champion" in str(r[4]) for r in st):
            out[season] = (st, mu)
    return out


def trade_date(row):
    try:
        return datetime.strptime(str(row[1]), "%m/%d/%Y")
    except ValueError:
        return datetime(int(row[0]), 1, 1)


def collect_league(league, existing_rows=None, cache_rows=None):
    """Pull standings / matchups / trades (and rosters if it's a live season), lineups and waiver
    moves. Older seasons' lineups and moves already in the file are kept, and missing ones are
    backfilled: a few seasons of lineups per run, all seasons of moves at once.
    Finished seasons found in `cache_rows` (this league's current block, or the merge target's)
    are reused, not re-fetched."""
    league_id, name = league["id"], league["name"]
    last = league.get("end_season") or current_season()
    cur = current_season()
    first = league["start_season"]
    print(f"== {name} ({league_id}), seasons {first}-{last}")

    standings_rows, matchup_rows = [], []
    season_labels, latest_label = {}, {}
    current_rows = []
    # A merge_into league's lineups and moves live in the target block, next to the Sleeper seasons
    history = cache_rows if league.get("merge_into") else existing_rows
    own_season = lambda r: first <= int(num(r[0], 0)) <= last and str(r[0]) != str(cur)  # noqa: E731
    old_lineups = [r for r in existing_section_rows(history, "LINEUPS") if own_season(r)]
    old_moves = [r for r in existing_section_rows(history, "FREE AGENT") if own_season(r)]
    old_drafts = [r for r in existing_section_rows(history, "DRAFT HISTORY") if first <= int(num(r[0], 0)) <= last]
    checked = {key: checked_seasons(history, key) for key in (LINEUPS_CHECKED, MOVES_CHECKED, DRAFTS_CHECKED)}
    past = range(first, min(last, cur - 1) + 1)
    have_lineups = {int(r[0]) for r in old_lineups} | checked[LINEUPS_CHECKED]
    backfill = sorted((y for y in past if y not in have_lineups), reverse=True)[:LINEUP_BACKFILL_PER_RUN]
    have_moves = {int(r[0]) for r in old_moves} | checked[MOVES_CHECKED]
    moves_backfill = [y for y in past if y not in have_moves]
    refresh = set(backfill) | set(moves_backfill)   # seasons whose team names this run needs
    lineup_rows = []
    cached = {} if FULL_REFRESH else finished_seasons(cache_rows, first, min(last, cur - 1))
    if cached:
        print(f"  reusing {len(cached)} finished season(s) already in the file: {sorted(cached)}")
    if backfill or moves_backfill:
        print(f"  backfilling lineups {sorted(backfill)} and waiver moves {moves_backfill}")

    def load_season(season):
        if season in cached and season not in refresh:
            standings_rows.extend(cached[season][0])
            matchup_rows.extend(cached[season][1])
            return
        print(f"- season {season}")
        info = build_season(league_id, season)
        if not info:
            print("  no data (league didn't exist for this season)")
            return
        rows, periods, placements = info["rows"], info["periods"], info["placements"]
        season_labels[season] = {r["id"]: r["label"] for r in rows}
        latest_label.update(season_labels[season])
        if season == cur:
            current_rows.extend(rows)

        for r in rows:
            standings_rows.append([
                str(season), r["label"], league_config.record_str(r['wins'], r['losses'], r['ties']), f"{r['pf']:.2f}",
                placement_label(r["id"], placements), "", "",
            ])

        n_games = 0
        for p in sorted(periods):
            for idx, g in enumerate(periods[p], 1):
                lab = season_labels[season]
                h = lab.get(g["home"]["id"]) or team_label(g["home"])
                a = lab.get(g["away"]["id"]) or team_label(g["away"])
                matchup_rows.append([str(season), f"Week {p}", str(idx), h, f"{g['hs']:.2f}", a, f"{g['as']:.2f}"])
                n_games += 1
        if season == cur or season in backfill:
            new_rows, missed = fetch_lineup_rows(league_id, season, periods, season_labels[season])
            if missed and season != cur:
                print(f"  {missed} game(s) had no box score; {season} lineups will be retried next run")
            else:
                lineup_rows.extend(new_rows)
                lineups_done.add(season)
            print(f"  {len(new_rows)} lineup rows")
        print(f"  {len(rows)} teams, {n_games} games, regular season = {info['reg_weeks']} wks, placements = {placements or 'n/a'}")

    def drop_partial(season):
        s_ = str(season)
        standings_rows[:] = [r for r in standings_rows if r[0] != s_]
        matchup_rows[:] = [r for r in matchup_rows if r[0] != s_]
        season_labels.pop(season, None)

    lineups_done = set()
    failed = []
    for season in range(first, last + 1):
        try:
            load_season(season)
        except FleaError as e:
            print(f"  !! season {season} failed ({e}); will retry after a cooldown")
            drop_partial(season)
            failed.append(season)

    if failed:
        print(f"Cooling down {SEASON_RETRY_COOLDOWN}s before retrying seasons {failed}")
        time.sleep(SEASON_RETRY_COOLDOWN)
        still = []
        for season in failed:
            try:
                load_season(season)
            except FleaError as e:
                print(f"  !! season {season} failed again ({e})")
                drop_partial(season)
                still.append(season)
        if still:
            raise FleaError(f"{name}: seasons {still} could not be loaded; existing data left untouched")

    if not standings_rows:
        return None

    # newest season first (matches Sleeper block); keep original order inside a season
    standings_rows.sort(key=lambda r: -int(r[0]))
    matchup_rows.sort(key=lambda r: -int(r[0]))

    print("- trades")
    trades = fetch_all_trades(league_id)
    resolve_pick_origins(trades)
    drafted, draft_failed, pickers = fetch_draft_results(league_id, trades, league["start_season"], min(last, cur))
    later_moves = []
    if league.get("merge_into") and last < cur:
        later, later_failed, later_pickers, later_moves = sleeper_draft_results(league, trades, last, cache_rows)
        drafted.update(later)
        draft_failed |= later_failed
        pickers.update(later_pickers)
    # Now that the drafts say who made each pick, work the traded picks' original owners out again
    resolve_pick_origins(trades, pickers, {k[0] for k in pickers}, later_moves)
    log_unmatched_picks(trades, drafted)
    trade_rows = build_trade_rows(trades, season_labels, latest_label, drafted)
    # a league that has an end_season must not pick up trades from later seasons
    trade_rows = [t for t in trade_rows if int(t[0]) <= last]
    # Reused seasons keep their stored trade rows, which were labelled with that season's team names
    reused = {s for s in cached if s not in refresh}
    if reused:
        kept = copy_lineage([t for t in existing_section_rows(cache_rows, "TRADE") if int(t[0]) in reused],
                            trade_rows, draft_failed)
        trade_rows = sorted([t for t in trade_rows if int(t[0]) not in reused] + kept, key=trade_date, reverse=True)
    print(f"  {len(trade_rows)} completed trades")

    roster_rows = []
    if current_rows:
        print("- current rosters & picks")
        raw_picks = {str(r["id"]): fetch_team_picks_raw(league_id, r["id"], cur) for r in current_rows}
        acquired = {}
        pick_strs = resolve_pick_strings(raw_picks, latest_pick_owners(trades),
                                         {str(r["id"]): r["label"] for r in current_rows}, acquired)
        for r in current_rows:
            roster_rows.append([
                r["label"], league_config.record_str(r['wins'], r['losses'], r['ties']), f"{r['pf']:.2f}",
                fetch_roster_str(league_id, r["id"], cur),
                pick_strs.get(str(r["id"]), "None"),
                acquired.get(str(r["id"]), ""), "",
            ])
    move_rows, moves_done = [], set()
    move_seasons = set(moves_backfill) | ({cur} if current_rows else set())
    if move_seasons:
        print(f"- waiver & free agent moves {sorted(move_seasons)}")
        labels = {y: season_labels.get(y) or latest_label for y in move_seasons}
        try:
            move_rows, moves_done = fetch_season_moves(league_id, labels, move_seasons)
        except FleaError as e:
            print(f"  moves skipped: {e}")
        print(f"  {len(move_rows)} moves")
    # Every draft board: past seasons once (the profile row lists those read), this season on every run
    draft_seasons = [y for y in range(first, min(last, cur) + 1) if FULL_REFRESH or y not in checked[DRAFTS_CHECKED]]
    draft_rows, drafts_done = [], set()
    if draft_seasons:
        print(f"- draft boards {draft_seasons}")
        draft_rows, drafts_done = fetch_draft_history(
            league, draft_seasons, {y: {str(k): v for k, v in lab.items()} for y, lab in season_labels.items()}, trades)
    fresh_draft_seasons = {r[0] for r in draft_rows}
    draft_rows += [r for r in old_drafts if str(r[0]) not in fresh_draft_seasons]
    draft_rows.sort(key=lambda r: (-int(num(r[0], 0)), str(r[1]), int(num(r[3], 0))))
    # This season's board is read again every run until the NFL season kicks off (a slow draft can take weeks)
    if not draft_finished(cur):
        drafts_done -= {cur}
    move_rows.sort(key=lambda r: (-int(r[0]), -trade_date([r[0], r[2]]).timestamp()))
    lineup_rows.sort(key=lambda r: (-int(r[0]), int(r[1].split()[-1])))
    fresh_lineup_seasons = {r[0] for r in lineup_rows}
    old_lineups = [r for r in old_lineups if str(r[0]) not in fresh_lineup_seasons]
    old_moves = [r for r in old_moves if int(r[0]) not in moves_done]
    return {"standings": standings_rows, "matchups": matchup_rows, "trades": trade_rows,
            "rosters": roster_rows, "last": last,
            "lineups": lineup_rows + old_lineups, "moves": move_rows + old_moves, "drafts": draft_rows,
            # Seasons looked up in full, even when they came back empty, so they aren't asked for again
            "checked": {LINEUPS_CHECKED: checked[LINEUPS_CHECKED] | (lineups_done - {cur}),
                        MOVES_CHECKED: checked[MOVES_CHECKED] | (moves_done - {cur}),
                        DRAFTS_CHECKED: checked[DRAFTS_CHECKED] | drafts_done}}


def build_standalone_block(league, data):
    cur = current_season()
    return [
        ["--- LEAGUE PROFILE ---", "", "", "", "", "", ""],
        ["League Name", league["name"], "", "", "", "", ""],
        ["League ID", league["id"], "", "", "", "", ""],
        ["League Type", league["type"].capitalize(), "", "", "", "", ""],
        ["Current Season", str(cur), "", "", "", "", ""],
    ] + [[key, ", ".join(str(y) for y in sorted(seasons)), "", "", "", "", ""]
         for key, seasons in data.get("checked", {}).items() if seasons] + [
        BLANK,
        ["--- PAST SEASONS STANDINGS & CHAMPIONS ---", "", "", "", "", "", ""],
        ["Season", "Team / Manager", "Record", "Points For (PF)", "Playoff Finish / Placement", "", ""],
    ] + data["standings"] + [
        BLANK,
        ["--- CURRENT ROSTERS & DRAFT PICKS ---", "", "", "", "", "", ""],
        ["Team / Manager", "Record", "Points For (PF)", "Current Roster (Name Pos Team)", "Future Draft Picks", "Acquired Picks (from)", ""],
    ] + data["rosters"] + [
        BLANK,
        ["--- TRADE HISTORY (ALL-TIME & ALL SEASONS) ---", "", "", "", "", "", ""],
        ["Season", "Date", "Week", "Teams Involved", "Trade Breakdown", "", ""],
    ] + data["trades"] + [
        BLANK,
        ["--- ALL-TIME MATCHUPS & SCHEDULE (ALL SEASONS) ---", "", "", "", "", "", ""],
        ["Season", "Week", "Matchup ID", "Team 1", "Team 1 Score", "Team 2", "Team 2 Score"],
    ] + data["matchups"] + [
        BLANK,
        [LINEUPS_HEADER, "", "", "", "", "", ""],
        ["Season", "Week", "Team / Manager", "Score", "Optimal Score", "Starters (Name (Pos) Pts)", "Bench (Name (Pos) Pts)"],
    ] + data["lineups"] + [
        BLANK,
        [MOVES_HEADER, "", "", "", "", "", "", ""],
        ["Season", "Week", "Date", "Team / Manager", "Type", "Added", "Dropped", "FAAB Bid"],
    ] + data["moves"] + [
        BLANK,
        [DRAFTS_HEADER, "", "", "", "", "", "", ""],
        DRAFTS_COLUMNS,
    ] + data.get("drafts", [])


def merge_into_existing(rows, data, first_season, last_season):
    """
    Splice Fleaflicker-era history into an existing (Sleeper) block.
    Removes any rows already present for those seasons (placeholders or a previous
    run of this script) and appends the fresh ones at the end of each section.
    """
    seasons = {str(y) for y in range(first_season, last_season + 1)}
    wanted = {"standings": data["standings"], "trades": data["trades"], "matchups": data["matchups"],
              "lineups": data.get("lineups") or [], "moves": data.get("moves") or [],
              "drafts": data.get("drafts") or []}

    kept, sec = [], None
    last_idx = {}   # section -> index in `kept` of its last non-blank row
    for r in rows:
        c0 = str(r[0] if r else "").strip()
        u0 = c0.upper()
        if u0.startswith("---"):
            if "PROFILE" in u0: sec = "profile"
            elif "STANDINGS" in u0: sec = "standings"
            elif "ROSTERS" in u0: sec = "rosters"
            elif "TRADE" in u0: sec = "trades"
            elif "LINEUPS" in u0: sec = "lineups"
            elif "FREE AGENT" in u0: sec = "moves"
            elif "BOX SCORES" in u0: sec = "boxscores"
            elif "MATCHUPS" in u0: sec = "matchups"
            elif "DRAFT HISTORY" in u0: sec = "drafts"
            else: sec = "other"
            kept.append(r)
            last_idx[sec] = len(kept) - 1
            continue
        if sec in wanted and c0 in seasons:
            continue                      # replaced by fresh data
        kept.append(r)
        if any(str(c).strip() for c in r):
            last_idx[sec] = len(kept) - 1

    if "drafts" not in last_idx and wanted["drafts"]:
        # A block written before draft history existed: start the section at the end
        kept += [BLANK, [DRAFTS_HEADER, "", "", "", "", "", "", ""], DRAFTS_COLUMNS]
        last_idx["drafts"] = len(kept) - 1
    missing = [k for k in wanted if k not in last_idx and wanted[k]]
    if missing:
        print(f"!! target block has no {missing} section(s); those rows were not merged")

    for sec_name in sorted((k for k in wanted if k in last_idx), key=lambda k: -last_idx[k]):
        pos = last_idx[sec_name] + 1
        kept[pos:pos] = wanted[sec_name]
    for key, done in (data.get("checked") or {}).items():
        set_checked(kept, key, done)
    return kept


def fill_open_picks(rows, league_name=""):
    """Traded picks the draft boards couldn't place, settled from the block's own draft history where only
    one answer fits (pick_lineage.fill_from_draft_history), then from the board's slots
    (pick_slots.infer_from_slots, listed in pick_inferences.json as inferred), then from
    manual_pick_fills.json (method 'manual'). Logs each one.
    Voided picks past a league's max_rookie_rounds are labeled 'pick removed' and not treated as missing."""
    aliases = league_config.manager_aliases()
    owner = lambda label: league_config.master_owner(label, aliases).lower()  # noqa: E731
    cfg = next((lg for lg in league_config.leagues() if lg.get('name') == league_name), {})
    marked = league_config.mark_removed_picks(rows, cfg)
    if marked:
        print(f"  {marked} traded pick(s) marked removed (league moved to a shorter rookie draft)")
    for when, pick, player in pick_lineage.fill_from_draft_history(rows, owner, cfg):
        print(f"  pick from draft history: {when} {pick} -> {player}")
    found = pick_slots.infer_from_slots(rows, owner)
    for f in found:
        print(f"  pick inferred ({f['confidence']}, {f['method']}): {', '.join(f['dates'])} {f['year']} Round {f['round']} -> {f['player']}")
    if found:
        pick_slots.merge_inferences(pick_slots.INFERENCES_FILE, league_name, found)
    manual, conflicts, unmatched = pick_manual.apply_manual_fills(rows, owner, league_name=league_name)
    for f in manual:
        print(f"  pick filled (manual): {', '.join(f['dates'])} {f['year']} Round {f['round']} -> {f['player']}")
    for c in conflicts:
        print(f"  !! manual fill skipped (already filled as {c['existing']}): {c.get('pick_id')} wanted {c['player']}")
    for u in unmatched:
        print(f"  !! manual fill unmatched: {u.get('pick_id')} {u.get('player')}")
    if manual:
        pick_manual.merge_manual(pick_slots.INFERENCES_FILE, league_name, manual)


def sync_fleaflicker():
    if not os.path.exists(MASTER_FILE):
        print(f"{MASTER_FILE} not found!")
        sys.exit(1)
    with open(MASTER_FILE, "r", encoding="utf-8") as f:
        master = json.load(f)

    ok = False
    failures = []
    key_lookup = {k.strip().lower(): k for k in master}
    for league in LEAGUES_TO_SYNC:
        try:
            own_rows = master.get(key_lookup.get(league["name"].strip().lower(), league["name"]))
            target_key = key_lookup.get((league.get("merge_into") or "").strip().lower())
            data = collect_league(league, own_rows, master.get(target_key) if league.get("merge_into") else own_rows)
        except FleaError as e:
            print(f"!! {league['name']}: {e}")
            failures.append(league["name"])
            continue
        if not data:
            print(f"!! No data loaded for {league['name']} - leaving existing data untouched.")
            continue
        target = league.get("merge_into")
        if target:
            key = key_lookup.get(target.strip().lower())
            if not key:
                print(f"!! merge target '{target}' not found in {MASTER_FILE}; skipped")
                continue
            master[key] = merge_into_existing(master[key], data, league["start_season"], data["last"])
            print(f"Merged {league['name']} into '{key}'")
        else:
            key = league["name"]
            master[key] = build_standalone_block(league, data)
        fill_open_picks(master[key], key)
        ok = True

    if ok:
        with open(MASTER_FILE, "w", encoding="utf-8") as f:
            json.dump(master, f, separators=(",", ":"))
    save_draft_cache()
    if failures:
        print(f"Fleaflicker sync INCOMPLETE - not updated: {failures}. Re-run the workflow in a few minutes.")
        sys.exit(1)
    if not ok:
        print("Fleaflicker sync FAILED: nothing was loaded.")
        sys.exit(1)
    print("Fleaflicker sync completed.")


if __name__ == "__main__":
    sync_fleaflicker()
