import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import league_config  # noqa: E402

# The leagues come from leagues.json. Each league's season comes from Sleeper itself, so nothing
# here needs editing when a new season starts: a renewed league is found and its new ID saved.
SLEEPER_LEAGUES = league_config.leagues('sleeper')
LEAGUE_IDS = [lg['id'] for lg in SLEEPER_LEAGUES]
REDRAFT_LEAGUE_IDS = [lg['id'] for lg in SLEEPER_LEAGUES if lg.get('type') == 'redraft']
FUTURE_PICK_YEARS = 3  # how many draft classes to list per team
LAST_PLAYOFF_WEEK = 17  # every league's championship is week 17; week 18 is unused
LINEUPS_HEADER = "--- WEEKLY LINEUPS & OPTIMAL SCORES (ALL SEASONS) ---"
MOVES_HEADER = "--- WAIVER & FREE AGENT MOVES (ALL SEASONS) ---"
TRADE_DATES_KEY = "Trade Dates Central"  # profile row: seasons whose trade dates are in Central time (not UTC)
PAST_TRADES_KEY = "Past Trades Synced"  # profile row: earlier seasons whose Sleeper trades were read
PLACEMENT_LABELS = {1: "🏆 League Champion", 2: "🥈 Runner-Up", 3: "🥉 3rd Place"}

# URLs that still failed after all retries. Any entry here means the sync is incomplete,
# so the run refuses to overwrite sleeper_leagues_master.json and exits non-zero.
FAILED_URLS = []

def fetch_json(url, retries=4):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=20) as response:
                return json.loads(response.read().decode('utf-8'))
        except Exception as e:
            wait = 2 ** (attempt + 1)
            print(f"Fetch failed ({attempt + 1}/{retries}) {url}: {e}")
            if attempt < retries - 1:
                time.sleep(wait)
    FAILED_URLS.append(url)
    return None

_LEAGUES = {}

def fetch_league(league_id):
    """A Sleeper league object, fetched once per run (several steps walk the same previous seasons)."""
    if league_id not in _LEAGUES:
        _LEAGUES[league_id] = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}")
    return _LEAGUES[league_id]

def played_score(row):
    """Score column (4) of a lineup row as a number, 0 for an unplayed week."""
    try:
        return float(row[3])
    except (IndexError, TypeError, ValueError):
        return 0.0

def matchup_played(row):
    """True once either side of a matchup row (scores in columns 5 and 7) has points.
    Unplayed weeks are saved as 0.00 vs 0.00 placeholders, and Sleeper re-pairs (or drops)
    those when the playoff bracket fills in, so they can legitimately shrink."""
    for i in (4, 6):
        try:
            if float(row[i]) > 0:
                return True
        except (IndexError, TypeError, ValueError):
            pass
    return False

def count_rows(rows, section_word, season, with_tx_id=False, played_only=False):
    """Count data rows for `season` inside the section whose header contains `section_word`.
    With with_tx_id, only rows carrying a Sleeper transaction_id (column 6) are counted.
    With played_only, only played rows are counted: lineups with points, or matchups where
    either team has points."""
    count, active = 0, False
    for row in rows or []:
        c0 = str(row[0] if row else '').strip()
        if c0.startswith('---'):
            active = section_word in c0.upper()
            continue
        if active and c0 == season and (not with_tx_id or (len(row) > 5 and str(row[5]).strip())) \
                and (not played_only or (matchup_played(row) if section_word == 'MATCHUPS'
                                         else played_score(row) > 0)):
            count += 1
    return count

LINEAGE_RE = re.compile(r' -> (?:Resulted in drafting:[^,\]]*|pick removed(?: \([^)]*\))?|pick unused)')

def trade_content_key(row):
    """Season + breakdown with lineage notes, whitespace and item order normalized."""
    breakdown = re.sub(r'\s+', ' ', LINEAGE_RE.sub('', str(row[4]))).strip()
    sides = []
    for side in breakdown.split(' <---> '):
        m = re.match(r'^(.*? received: )\[(.*)\]$', side)
        sides.append(m.group(1) + ', '.join(sorted(m.group(2).split(', '))) if m else side)
    return (str(row[0]).strip(), ' <---> '.join(sides))

def drop_duplicate_trades(trades):
    """Remove ID-less legacy copies of trades that also exist with a Sleeper transaction_id.

    The old sync re-added the same trade with a shifted date or a renamed team, so its copies
    can't be matched by date. A copy is only dropped when its season and full breakdown match an
    ID-backed row exactly; its "Resulted in drafting" lineage is kept on the surviving row.
    """
    with_id = {trade_content_key(r): r for r in trades if str(r[5]).strip()}
    kept, removed = [], 0
    for r in trades:
        twin = None if str(r[5]).strip() else with_id.get(trade_content_key(r))
        if twin is None:
            kept.append(r)
            continue
        if 'Resulted in drafting:' in str(r[4]) and 'Resulted in drafting:' not in str(twin[4]):
            twin[4] = r[4]
        removed += 1
    return kept, removed

def ordinal(n):
    return f"{n}{'tsnrhtdd'[(n//10%10!=1)*(n%10<4)*n%10::4]}"

# Lineup slots each roster position can hold. Fixed slots are filled first, then flex slots
# from the most to the least restrictive, which gives the best possible lineup for these slot types.
SLOT_ELIGIBILITY = {
    "QB": {"QB"}, "RB": {"RB"}, "WR": {"WR"}, "TE": {"TE"}, "K": {"K"}, "DEF": {"DEF"},
    "DL": {"DL"}, "LB": {"LB"}, "DB": {"DB"},
    "REC_FLEX": {"WR", "TE"}, "WRRB_FLEX": {"WR", "RB"}, "FLEX": {"RB", "WR", "TE"},
    "IDP_FLEX": {"DL", "LB", "DB"}, "SUPER_FLEX": {"QB", "RB", "WR", "TE"},
}
NON_LINEUP_SLOTS = {"BN", "IR", "TAXI"}

def player_positions(pid, players_data):
    p_info = players_data.get(str(pid), {})
    positions = set(p_info.get('fantasy_positions') or [])
    if p_info.get('position'):
        positions.add(p_info['position'])
    if not positions and not str(pid).isdigit():
        positions.add('DEF')  # team defenses use the team abbreviation as their ID
    return positions

def optimal_score(roster_positions, pool, players_data):
    """Best possible starting score from `pool` ({pid: points}) for the league's roster slots."""
    slots = [s for s in roster_positions if s not in NON_LINEUP_SLOTS]
    slots.sort(key=lambda s: len(SLOT_ELIGIBILITY.get(s, {s})))
    remaining = sorted(pool.items(), key=lambda kv: -kv[1])
    total = 0.0
    for slot in slots:
        allowed = SLOT_ELIGIBILITY.get(slot, {slot})
        for i, (pid, pts) in enumerate(remaining):
            if player_positions(pid, players_data) & allowed:
                total += pts
                remaining.pop(i)
                break
    return total

def build_player_meta(players_data):
    """Age, position, NFL team and years in the league for every active skill player, a
    Sleeper ID -> name map (the bot names players in trade alerts with it, the site's chat bot
    names starters with it) and Sleeper's injury tags (Q, D, O, IR) for the chat bot."""
    meta, ids, injuries = {}, {}, {}
    for pid, p in players_data.items():
        pos = p.get('position')
        if pos == 'DEF':
            name = f"{p.get('first_name', '')} {p.get('last_name', '')}".strip() or pid
            ids[pid] = f"{name} (DEF)"
            continue
        name = p.get('full_name')
        if not name or pos not in ('QB', 'RB', 'WR', 'TE', 'K') or not p.get('active'):
            continue
        age = p.get('age')
        meta[name] = [age if isinstance(age, (int, float)) else None, pos, p.get('team') or 'FA', p.get('years_exp')]
        ids[pid] = f"{name} ({pos})"
        if p.get('injury_status'):
            injuries[pid] = p['injury_status']
    return meta, ids, injuries

def lineup_row(season, week, mgr, m, roster_positions, players_data):
    """Full lineup in slot order, plus the best lineup the roster could have started.
    Starters and bench are "Name (Pos) Pts" entries joined by "; "."""
    players_pts = m.get('players_points') or {}
    if not players_pts:
        return None
    pts = float(m.get('points') or 0.0)
    def entry(pid):
        p_name, p_pos, _ = get_player_label(pid, players_data)
        return f"{p_name} ({p_pos}) {float(players_pts.get(pid) or 0.0):.2f}"
    starter_ids = [pid for pid in (m.get('starters') or []) if pid and pid != '0']
    bench_ids = sorted((pid for pid in players_pts if pid not in starter_ids),
                       key=lambda pid: -float(players_pts.get(pid) or 0.0))
    pool = {pid: float(v or 0.0) for pid, v in players_pts.items()}
    best = max(optimal_score(roster_positions, pool, players_data), pts)
    return [str(season), f"Week {week}", mgr, f"{pts:.2f}", f"{best:.2f}",
            "; ".join(entry(pid) for pid in starter_ids),
            "; ".join(entry(pid) for pid in bench_ids)]

def move_row(season, week, tx, roster_to_manager, players_data):
    """A completed waiver claim or free-agent pickup, or None for anything else."""
    if tx.get('type') not in ('waiver', 'free_agent') or tx.get('status') != 'complete':
        return None
    rid = (tx.get('roster_ids') or [None])[0]
    def names(d):
        return ", ".join("{} ({})".format(*get_player_label(pid, players_data)[:2]) for pid in (d or {}))
    bid = (tx.get('settings') or {}).get('waiver_bid')
    return [str(season), f"Week {week}", league_config.central_date(tx.get('created')),
            roster_to_manager.get(rid, f"Team {rid}"),
            "Waiver" if tx.get('type') == 'waiver' else "Free Agent",
            names(tx.get('adds')), names(tx.get('drops')),
            str(bid) if bid is not None else ""]

def trade_row(season, week, tx, roster_to_manager, players_data):
    """A completed trade as a Trade History row (Sleeper transaction_id in column 6), else None."""
    if tx.get('type') != 'trade' or tx.get('status') != 'complete':
        return None
    dt_str = league_config.central_date(tx.get('created'))
    rids = tx.get('roster_ids') or []
    if len(rids) < 2:
        return None
    teams_involved = " & ".join(roster_to_manager.get(rid, f"Team {rid}") for rid in rids)
    adds = tx.get('adds') or {}
    side_strs = []
    for rid in rids:
        mgr = roster_to_manager.get(rid, f"Team {rid}")
        received_items = []
        for pid, target_rid in adds.items():
            if target_rid == rid:
                p_name, p_pos, _ = get_player_label(pid, players_data)
                received_items.append(f"{p_name} ({p_pos})")
        for dp in tx.get('draft_picks') or []:
            if dp.get('owner_id') == rid:
                orig_mgr = roster_to_manager.get(dp.get('roster_id'), f"Team {dp.get('roster_id')}")
                received_items.append(f"{dp.get('season')} Round {ordinal(dp.get('round', 1))} Pick (originally from {orig_mgr})")
        items_joined = ", ".join(received_items) if received_items else "Nothing"
        side_strs.append(f"{mgr} received: [{items_joined}]")
    return [str(season), dt_str, f"Week {week}", teams_involved, " <---> ".join(side_strs),
            str(tx.get('transaction_id') or ''), ""]

def trade_items_key(row):
    """What each side received, without team names, pick owners or draft results: the same trade
    stored under other team names (or a renamed team) gives the same key."""
    sides = []
    for side in LINEAGE_RE.sub('', str(row[4])).split(' <---> '):
        m = re.match(r'^.*? received: \[(.*)\]$', side.strip())
        items = re.sub(r'\s*\(originally from (?:[^()]|\([^()]*\))*\)', '', m.group(1) if m else side)
        sides.append(tuple(sorted(i.strip() for i in items.split(', ') if i.strip() and i.strip() != 'Nothing')))
    return tuple(sorted(sides))

def row_date(row):
    try:
        return datetime.strptime(str(row[1]).strip(), "%m/%d/%Y")
    except ValueError:
        return None

def merge_past_trades(trades, found):
    """Add Sleeper trades from past seasons (`found`, rows with a transaction_id) to `trades`.

    Past seasons' trades were first loaded without IDs. A found trade within a week of a stored
    ID-less row that has the same items (or mostly the same, as a player may be spelled another
    way) is that row: the row just gets the ID. Returns how many trades were new."""
    known = {str(r[5]).strip() for r in trades if str(r[5]).strip()}
    legacy = [r for r in trades if not str(r[5]).strip()]

    def close(r, f):
        a, b = row_date(r), row_date(f)
        return abs((a - b).days) <= 7 if a and b else str(r[0]) == str(f[0])

    def overlap(r, f):
        a = {i for side in trade_items_key(r) for i in side}
        b = {i for side in trade_items_key(f) for i in side}
        return len(a & b) / len(a | b) if a | b else 0.0

    added = 0
    for f in found:
        if f[5] in known:
            continue
        near = [r for r in legacy if close(r, f)]
        twin = next((r for r in near if trade_items_key(r) == trade_items_key(f)), None) or \
            max((r for r in near if overlap(r, f) >= 0.5), key=lambda r: overlap(r, f), default=None)
        if twin is not None:
            twin[5] = f[5]
            legacy.remove(twin)
        else:
            trades.append(f)
            added += 1
        known.add(f[5])
    return added

def backfill_past_trades(league_info, done_seasons, players_data):
    """Trades from earlier Sleeper seasons of this league (via previous_league_id), for seasons
    not in done_seasons. Returns (rows, seasons fully read); failed requests are logged, not fatal."""
    rows, done = [], set()
    prev_id = league_info.get('previous_league_id')
    while prev_id and prev_id != '0':
        prev = optional_fetches(lambda: fetch_league(prev_id))
        if not prev:
            break
        season = str(prev.get('season', ''))
        if season and season not in done_seasons:
            def read():
                labels = manager_labels(prev_id)
                found = []
                for week in range(1, 19):
                    for tx in fetch_json(f"https://api.sleeper.app/v1/league/{prev_id}/transactions/{week}") or []:
                        row = trade_row(season, week, tx, labels, players_data)
                        if row:
                            found.append(row)
                return found
            found = optional_fetches(read)
            if found is not None:
                print(f"  {season}: {len(found)} trade(s) on Sleeper (league {prev_id})")
                rows.extend(found)
                done.add(season)
        prev_id = prev.get('previous_league_id')
    return rows, done

DRAFTS_KEY = "Draft Results Checked"  # profile row: seasons whose finished rookie draft was read
# A traded Sleeper pick that names its original owner and has no draft result yet
OPEN_PICK_RE = re.compile(r'\b(\d{4}) Round (\d+)\w* Pick \(originally from ((?:[^()]|\([^()]*\))*)\)(?! -> (?:Resulted in drafting|pick removed|pick unused))')

def open_pick_years(trades, season, cfg=None):
    """Draft years up to `season` that traded picks without a draft result are waiting on.
    Picks past a league's max_rookie_rounds are void, not waiting."""
    return {m.group(1) for r in trades for m in OPEN_PICK_RE.finditer(str(r[4]))
            if int(m.group(1)) <= int(season) and not league_config.pick_is_removed(cfg, m.group(1), m.group(2))}

STARTUP_ROUNDS = 8  # a draft with more rounds than this is a startup (every player), not a rookie draft

def draft_results(league_info, years, players_data, rookie_only=False, pickers=None):
    """(season, round, original owner's owner_key) -> "Name (POS)" from the finished drafts of
    `years`, read from this league and its earlier seasons, plus the seasons whose draft was done.
    The original owner is whoever held the draft slot (draft_order: user -> slot), not who made the pick.
    rookie_only skips startup drafts (their picks aren't the rookie picks a trade named).
    `pickers`, if given, is filled with the owner_key of who made each pick, by the same key."""
    out, done = {}, set()
    info, league_id = league_info, str(league_info.get('league_id'))
    while info and years - done:
        season = str(info.get('season', ''))
        if season in years:
            users = {u.get('user_id'): u.get('display_name', '') for u in
                     fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/users") or []}
            for d in fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/drafts") or []:
                slot_owner = {str(slot): owner_key(users.get(uid) or '') for uid, slot in (d.get('draft_order') or {}).items()}
                if d.get('status') != 'complete' or str(d.get('season')) != season or not slot_owner:
                    continue
                if rookie_only and int((d.get('settings') or {}).get('rounds') or 0) > STARTUP_ROUNDS:
                    print(f"  {season} draft is a startup ({d['settings']['rounds']} rounds); its picks aren't matched")
                    done.add(season)
                    continue
                for p in fetch_json(f"https://api.sleeper.app/v1/draft/{d.get('draft_id')}/picks") or []:
                    owner = slot_owner.get(str(p.get('draft_slot')))
                    if not owner or not p.get('player_id') or not p.get('round'):
                        continue
                    meta = p.get('metadata') or {}
                    if str(p['player_id']) in players_data or not meta.get('last_name'):
                        name, pos, _ = get_player_label(p['player_id'], players_data)
                    else:   # without the players database (the Fleaflicker sync), the pick's own name
                        name, pos = f"{meta.get('first_name', '')} {meta['last_name']}".strip(), meta.get('position') or 'FLEX'
                    out.setdefault((season, int(p['round']), owner), f"{name} ({pos})")
                    if pickers is not None and users.get(p.get('picked_by')):
                        pickers.setdefault((season, int(p['round']), owner), owner_key(users[p['picked_by']]))
                done.add(season)
        prev = str(info.get('previous_league_id') or '')
        if prev in ('', '0', 'None') or season <= min(years):
            break
        league_id, info = prev, fetch_league(prev)
    return out, done

def add_draft_lineage(trades, drafted):
    """Append "-> Resulted in drafting: X" to traded picks whose draft is in `drafted`; returns how many."""
    added = 0
    def fill(m):
        nonlocal added
        player = drafted.get((m.group(1), int(m.group(2)), owner_key(m.group(3))))
        if not player:
            return m.group(0)
        added += 1
        return f"{m.group(0)} -> Resulted in drafting: {player}"
    for r in trades:
        r[4] = OPEN_PICK_RE.sub(fill, str(r[4]))
    return added

def league_people(league_id):
    """(roster_id -> label, user_id -> label) for one Sleeper league, labels as "Team Name (display)"."""
    rosters = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/rosters") or []
    users = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/users") or []
    user_map = {}
    for u in users:
        display = u.get('display_name', 'Unknown').strip()
        team_name = ((u.get('metadata') or {}).get('team_name') or '').strip()
        user_map[u.get('user_id')] = f"{team_name} ({display})" if team_name and team_name.lower() != display.lower() else display
    return {r.get('roster_id'): user_map.get(r.get('owner_id'), f"Team {r.get('roster_id')}") for r in rosters}, user_map

def manager_labels(league_id):
    """roster_id -> "Team Name (display)" for one Sleeper league."""
    return league_people(league_id)[0]

DRAFTS_HEADER = "--- DRAFT HISTORY (ALL SEASONS) ---"
DRAFTS_COLUMNS = ["Season", "Draft", "Round", "Pick", "Team / Manager", "Player", "Original Owner", "Notes"]
DRAFT_BOARDS_KEY = "Sleeper Drafts Synced"  # profile row: seasons whose finished drafts are saved in full

def draft_kind(rounds, is_redraft):
    """Rookie, Startup (more rounds than a rookie draft has) or Redraft."""
    if is_redraft:
        return "Redraft"
    return "Startup" if int(rounds or 0) > STARTUP_ROUNDS else "Rookie"

def season_draft_rows(league_id, season, is_redraft, players_data):
    """One row per pick (DRAFTS_COLUMNS) of the league's finished drafts for `season`, in pick order.
    The team is the one that made the pick (pick.roster_id); the original owner, filled in only when
    it's someone else, is whoever held that draft slot (draft_order: user -> slot)."""
    drafts = [d for d in fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/drafts") or []
              if d.get('status') == 'complete' and str(d.get('season')) == str(season)]
    if not drafts:
        return []
    roster_label, user_label = league_people(league_id)
    rows, seen = [], {}
    for d in sorted(drafts, key=lambda d: d.get('start_time') or 0):
        kind = draft_kind((d.get('settings') or {}).get('rounds'), is_redraft)
        seen[kind] = seen.get(kind, 0) + 1
        if seen[kind] > 1:   # a second draft of the same kind in one season (rare): keep them apart
            kind = f"{kind} {seen[kind]}"
        auction = d.get('type') == 'auction'
        slot_user = {} if auction else {str(slot): uid for uid, slot in (d.get('draft_order') or {}).items()}
        picks = fetch_json(f"https://api.sleeper.app/v1/draft/{d.get('draft_id')}/picks") or []
        for p in sorted(picks, key=lambda p: int(p.get('pick_no') or 0)):
            if not p.get('player_id'):
                continue
            meta = p.get('metadata') or {}
            if str(p['player_id']) in players_data or not meta.get('last_name'):
                name, pos, _ = get_player_label(p['player_id'], players_data)
            else:
                name, pos = f"{meta.get('first_name', '')} {meta['last_name']}".strip(), meta.get('position') or 'FLEX'
            team = roster_label.get(p.get('roster_id')) or user_label.get(p.get('picked_by')) or f"Team {p.get('roster_id')}"
            orig = user_label.get(slot_user.get(str(p.get('draft_slot'))), '')
            if orig and owner_key(orig) == owner_key(team):
                orig = ''
            notes = (["Keeper"] if p.get('is_keeper') else []) + ([f"${meta['amount']}"] if auction and meta.get('amount') else [])
            rows.append([str(season), kind, str(p.get('round') or ''), str(p.get('pick_no') or ''),
                         team, f"{name} ({pos})", orig, "; ".join(notes)])
    return rows

def backfill_drafts(league_info, done_seasons, is_redraft, players_data):
    """Draft rows for this season and the league's earlier Sleeper seasons not in done_seasons:
    ({season: rows}, seasons now done). A past season with no finished draft counts as done (nothing
    to save); this season stays open until its draft is over. Failed requests skip that season."""
    found, done = {}, set()
    current = str(league_info.get('season') or '')
    info, league_id = league_info, str(league_info.get('league_id'))
    while info:
        season = str(info.get('season') or '')
        if season and season not in done_seasons:
            rows = optional_fetches(lambda: season_draft_rows(league_id, season, is_redraft, players_data))
            if rows is not None:
                if rows:
                    found[season] = rows
                if rows or season != current:
                    done.add(season)
                print(f"  {season} draft: {len(rows)} pick(s) (league {league_id})")
        prev = str(info.get('previous_league_id') or '')
        if prev in ('', '0', 'None'):
            break
        league_id, info = prev, optional_fetches(lambda: fetch_league(prev))
    return found, done

def draft_sort_key(row):
    """Newest season first, then each draft in pick order."""
    try:
        return (-int(row[0]), str(row[1]), int(row[3] or 0))
    except (TypeError, ValueError):
        return (0, str(row[1]), 0)

def backfill_past_seasons(league_info, have_seasons, players_data):
    """Lineups and waiver moves for earlier Sleeper seasons of this league (via previous_league_id).
    Runs once per season: seasons already in the master file are skipped. Old seasons are a
    nice-to-have, so their failed requests are logged but don't block the sync."""
    failed_before = len(FAILED_URLS)
    lineups, moves = [], []
    prev_id = league_info.get('previous_league_id')
    while prev_id and prev_id != '0':
        prev = fetch_league(prev_id)
        if not prev:
            break
        season = str(prev.get('season', ''))
        if season and season not in have_seasons:
            print(f"  backfilling {season} lineups and moves from league {prev_id}")
            labels = manager_labels(prev_id)
            positions = prev.get('roster_positions') or []
            for week in range(1, LAST_PLAYOFF_WEEK + 1):
                for m in fetch_json(f"https://api.sleeper.app/v1/league/{prev_id}/matchups/{week}") or []:
                    row = lineup_row(season, week, labels.get(m.get('roster_id'), f"Team {m.get('roster_id')}"), m, positions, players_data)
                    if row and float(row[3]) > 0:
                        lineups.append(row)
            for week in range(1, 19):
                for tx in fetch_json(f"https://api.sleeper.app/v1/league/{prev_id}/transactions/{week}") or []:
                    row = move_row(season, week, tx, labels, players_data)
                    if row:
                        moves.append(row)
        prev_id = prev.get('previous_league_id')
    if len(FAILED_URLS) > failed_before:
        print(f"  WARNING: {len(FAILED_URLS) - failed_before} backfill request(s) failed; dropping this backfill and retrying next run")
        del FAILED_URLS[failed_before:]
        return [], []
    return lineups, moves

def optional_fetches(fn):
    """Run fn() for data the sync can live without: its failed requests are logged, not fatal."""
    failed_before = len(FAILED_URLS)
    result = fn()
    if len(FAILED_URLS) > failed_before:
        print(f"  WARNING: {len(FAILED_URLS) - failed_before} optional request(s) failed; skipped this run")
        del FAILED_URLS[failed_before:]
        return None
    return result

def find_renewed_league(league_info, nfl_state):
    """Next season's league if this Sleeper league has renewed (its previous_league_id points here), else None.

    Sleeper gives a renewed league a new ID and no forward link, so look through the next season's
    leagues of a few of this league's members."""
    season = int(league_info.get('season') or 0)
    if not season or int((nfl_state or {}).get('league_season') or 0) <= season:
        return None
    league_id = str(league_info.get('league_id'))
    users = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/users") or []
    for u in users[:3]:
        for lg in fetch_json(f"https://api.sleeper.app/v1/user/{u.get('user_id')}/leagues/nfl/{season + 1}") or []:
            if str(lg.get('previous_league_id')) == league_id:
                return lg
    return None

def open_week(nfl_state, season):
    """Sleeper's current NFL week as a string while `season` is being played, else ''."""
    st = nfl_state or {}
    if str(st.get('season') or '') != str(season) or st.get('season_type') != 'regular':
        return ''
    week = int(st.get('week') or 0)
    return str(week) if 1 <= week <= LAST_PLAYOFF_WEEK else ''

def owner_key(label):
    """Sleeper display name from a "Team Name (display)" label, so a renamed team still matches."""
    m = re.search(r'\(([^()]*)\)\s*$', str(label))
    return (m.group(1) if m else str(label)).strip().lower()

def bracket_placements(league_id, roster_labels, third_place_game=True):
    """owner_key -> placement label from Sleeper's winners bracket, once the title game is final.
    Bracket games carry p = the place they decide: p 1 is the final, p 3 the 3rd-place game.
    Leagues that play no 3rd-place game (third_place_game: false in leagues.json) get no 3rd place."""
    out = {}
    for g in fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/winners_bracket") or []:
        if g.get('p') == 1 and g.get('w') and g.get('l'):
            out[owner_key(roster_labels.get(g['w'], ''))] = PLACEMENT_LABELS[1]
            out[owner_key(roster_labels.get(g['l'], ''))] = PLACEMENT_LABELS[2]
        elif g.get('p') == 3 and g.get('w') and third_place_game:
            out[owner_key(roster_labels.get(g['w'], ''))] = PLACEMENT_LABELS[3]
    return out if PLACEMENT_LABELS[1] in out.values() else {}

def apply_placements(standings_rows, placements):
    """Write placements onto matching standings rows; returns how many rows changed."""
    changed = 0
    for row in standings_rows:
        place = placements.get(owner_key(row[1]))
        if place:
            row[4] = place
            changed += 1
    return changed

def profile_value(profile_rows, key):
    for row in profile_rows:
        if str(row[0]).strip() == key:
            return str(row[1])
    return ''

def set_profile(profile_rows, key, value):
    for row in profile_rows:
        if str(row[0]).strip() == key:
            row[1] = value
            return
    profile_rows.append([key, value, "", "", "", "", ""])

def get_player_label(pid, players_data):
    p_info = players_data.get(str(pid), {})
    p_name = p_info.get('full_name') or f"{p_info.get('first_name', '')} {p_info.get('last_name', '')}".strip() or str(pid)
    p_pos = p_info.get('position') or 'FLEX'
    p_team = p_info.get('team') or 'FA'
    return p_name, p_pos, p_team

def build_master_data():
    master_data = {}
    if os.path.exists('sleeper_leagues_master.json'):
        try:
            with open('sleeper_leagues_master.json', 'r', encoding='utf-8') as f:
                master_data = json.load(f)
            print("Loaded existing sleeper_leagues_master.json to preserve history.")
        except Exception as e:
            print(f"Could not parse existing master JSON: {e}")

    existing_key_map = {k.strip().lower(): k for k in master_data.keys()}

    print("Fetching NFL players database from Sleeper...")
    players_data = fetch_json("https://api.sleeper.app/v1/players/nfl") or {}
    if not players_data:
        print("ERROR: Sleeper players DB unavailable; aborting without touching the master file.")
        sys.exit(1)

    nfl_state = optional_fetches(lambda: fetch_json("https://api.sleeper.app/v1/state/nfl"))

    for cfg in SLEEPER_LEAGUES:
        league_id = cfg['id']
        print(f"Processing league ID: {league_id}")
        league_info = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}")
        if not league_info:
            continue

        renewed = optional_fetches(lambda: find_renewed_league(league_info, nfl_state))
        if renewed:
            new_id = str(renewed['league_id'])
            new_info = fetch_json(f"https://api.sleeper.app/v1/league/{new_id}")
            if not new_info:
                continue
            print(f"  league renewed for {new_info.get('season')}: {league_id} -> {new_id} (saved to leagues.json)")
            league_config.set_league_id(league_id, new_id)
            league_id, league_info = new_id, new_info

        season = str(league_info.get('season') or '').strip()
        if not season:
            print(f"ERROR: league {league_id} has no season; skipping")
            FAILED_URLS.append(f"no season: {league_id}")
            continue

        raw_name = league_info.get('name', f"League {league_id}").strip()
        # Filed under the leagues.json name, so a league renamed on Sleeper (often at renewal)
        # keeps its history, playoff rules and Gazette instead of starting a new, empty block
        league_key = existing_key_map.get(cfg['name'].strip().lower(), cfg['name'])
        existing_rows = master_data.get(league_key, [])
        
        is_redraft = cfg.get('type') == 'redraft'

        draft_rounds = league_info.get('settings', {}).get('draft_rounds', 4)
        rosters = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/rosters") or []
        users = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/users") or []
        traded_picks = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/traded_picks") or []

        user_map = {}
        for u in users:
            uid = u.get('user_id')
            display = u.get('display_name', 'Unknown').strip()
            metadata = u.get('metadata') or {}
            team_name = (metadata.get('team_name') or '').strip()
            if team_name and team_name.lower() != display.lower():
                user_map[uid] = f"{team_name} ({display})"
            else:
                user_map[uid] = display

        roster_to_manager = {}
        all_roster_ids = []
        for r in rosters:
            rid = r.get('roster_id')
            if rid is not None:
                all_roster_ids.append(rid)
            uid = r.get('owner_id')
            roster_to_manager[rid] = user_map.get(uid, f"Team {rid}")

        # --- 1. ACCURATE FUTURE DRAFT PICK ENGINE (Dynasty Only) ---
        # Until this season's rookie draft is done, its picks are still future picks
        first_pick_year = int(season) + (0 if league_info.get('status') in ('pre_draft', 'drafting') else 1)
        future_pick_seasons = [str(y) for y in range(first_pick_year, first_pick_year + FUTURE_PICK_YEARS)]
        pick_ownership = {}
        if not is_redraft:
            for yr in future_pick_seasons:
                for rnd in range(1, draft_rounds + 1):
                    for rid in all_roster_ids:
                        pick_ownership[(yr, rnd, rid)] = rid

            for tp in traded_picks:
                yr = str(tp.get('season', ''))
                rnd = tp.get('round')
                orig_rid = tp.get('roster_id')
                curr_rid = tp.get('owner_id')
                if yr in future_pick_seasons and rnd and orig_rid is not None and curr_rid is not None:
                    pick_ownership[(yr, rnd, orig_rid)] = curr_rid

        # --- 2. BUILD CURRENT ROSTERS & STANDINGS ---
        if is_redraft:
            new_roster_rows = [
                ["--- CURRENT ROSTERS ---", "", "", "", "", "", ""],
                ["Team / Manager", "Record", "Points For (PF)", "Current Roster (Name Pos Team)", "", "", ""]
            ]
        else:
            new_roster_rows = [
                ["--- CURRENT ROSTERS & DRAFT PICKS ---", "", "", "", "", "", ""],
                ["Team / Manager", "Record", "Points For (PF)", "Current Roster (Name Pos Team)", "Future Draft Picks", "Acquired Picks (from)", ""]
            ]
            
        live_standings = []

        for r in rosters:
            rid = r.get('roster_id')
            mgr_label = roster_to_manager.get(rid, f"Team {rid}")
            settings = r.get('settings') or {}
            wins = settings.get('wins', 0)
            losses = settings.get('losses', 0)
            ties = settings.get('ties', 0) or 0
            fpts = (settings.get('fpts', 0) or 0) + ((settings.get('fpts_decimal', 0) or 0) / 100.0)

            live_standings.append([
                season, mgr_label, league_config.record_str(wins, losses, ties), f"{fpts:.2f}", "Regular Season", "", ""
            ])

            player_strs = []
            for pid in (r.get('players') or []):
                p_name, p_pos, p_team = get_player_label(pid, players_data)
                player_strs.append(f"{p_name} ({p_pos} - {p_team})")

            if is_redraft:
                new_roster_rows.append([
                    mgr_label, league_config.record_str(wins, losses, ties), f"{fpts:.2f}", ", ".join(player_strs), "", "", ""
                ])
            else:
                owned_picks = []
                acquired = []  # picks that started as another team's, so the site can project where they land
                for (yr, rnd, orig_rid), owner_rid in sorted(pick_ownership.items()):
                    if owner_rid == rid:
                        owned_picks.append(f"{yr} Mid Round {rnd}")
                        if orig_rid != rid:
                            acquired.append(f"{yr} Round {rnd} from {roster_to_manager.get(orig_rid, f'Team {orig_rid}')}")

                picks_str = ", ".join(owned_picks) if owned_picks else "None"
                new_roster_rows.append([
                    mgr_label, league_config.record_str(wins, losses, ties), f"{fpts:.2f}", ", ".join(player_strs), picks_str,
                    " | ".join(acquired), ""
                ])

        # Final placements, once the championship game is decided
        third_place_game = cfg.get('third_place_game') is not False
        placements = optional_fetches(lambda: bracket_placements(league_id, roster_to_manager, third_place_game)) or {}
        apply_placements(live_standings, placements)

        # --- 3. FETCH THIS SEASON'S WEEKLY BOX SCORES & MATCHUPS (WEEKS 1-17) ---
        new_boxscore_rows = [
            [f"--- {season} WEEKLY PLAYER BOX SCORES & TOP PERFORMERS ---", "", "", "", "", "", ""],
            ["Week", "Team / Manager", "Total Score", "Top Starting Scorer", "Best Bench Scorer", "", ""]
        ]
        new_matchup_rows = []
        new_lineup_rows = []
        roster_positions = league_info.get('roster_positions') or []

        for week in range(1, LAST_PLAYOFF_WEEK + 1):
            matchups = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/matchups/{week}") or []
            matchup_map = {}
            for m in matchups:
                mid = m.get('matchup_id')
                rid = m.get('roster_id')
                mgr = roster_to_manager.get(rid, f"Team {rid}")
                pts = float(m.get('points') or 0.0)

                starters = m.get('starters') or []
                players_pts = m.get('players_points') or {}

                top_st_str = "None (0.00)"
                top_st_pts = -1.0
                top_bn_str = "None (0.00)"
                top_bn_pts = -1.0

                for pid, pval in players_pts.items():
                    pval_f = float(pval or 0.0)
                    p_name, p_pos, _ = get_player_label(pid, players_data)
                    label = f"{p_name} ({p_pos}) ({pval_f:.2f})"
                    if pid in starters:
                        if pval_f > top_st_pts:
                            top_st_pts = pval_f
                            top_st_str = label
                    else:
                        if pval_f > top_bn_pts:
                            top_bn_pts = pval_f
                            top_bn_str = label

                new_boxscore_rows.append([
                    f"Week {week}", mgr, f"{pts:.2f}", top_st_str, top_bn_str, "", ""
                ])

                row = lineup_row(season, week, mgr, m, roster_positions, players_data)
                if row and played_score(row) > 0:  # unplayed weeks come back as all-zero lineups
                    new_lineup_rows.append(row)

                if mid is not None:
                    matchup_map.setdefault(mid, []).append({'mgr': mgr, 'pts': pts})

            for mid, pair in sorted(matchup_map.items()):
                if mid and len(pair) == 2:  # no matchup_id (or 0): a bye / eliminated team, not a game
                    new_matchup_rows.append([
                        season, f"Week {week}", str(mid),
                        pair[0]['mgr'], f"{pair[0]['pts']:.2f}",
                        pair[1]['mgr'], f"{pair[1]['pts']:.2f}"
                    ])

        # --- 4. FETCH THIS SEASON'S TRADES ---
        live_trades = []
        new_move_rows = []
        for week in range(1, 19):
            txns = fetch_json(f"https://api.sleeper.app/v1/league/{league_id}/transactions/{week}") or []
            for tx in txns:
                row = move_row(season, week, tx, roster_to_manager, players_data)
                if row:
                    new_move_rows.append(row)
                row = trade_row(season, week, tx, roster_to_manager, players_data)
                if row:
                    live_trades.append(row)

        # --- 5. MERGE WITH HISTORICAL SECTIONS SAFELY ---
        # A league that isn't in the master file yet starts with empty history and a generated
        # profile, so it gets the same sections (and League ID) as every other league.
        historical_standings = []
        historical_trades = []
        historical_matchups = []
        historical_lineups = []
        historical_moves = []
        historical_drafts = []
        profile_rows = []

        if existing_rows:
            active_sec = None
            for row in existing_rows:
                c0 = str(row[0] if row else '').strip()
                u0 = c0.upper()
                if u0.startswith('---'):
                    if 'PROFILE' in u0: active_sec = 'profile'
                    elif 'STANDINGS' in u0: active_sec = 'standings'
                    elif 'ROSTERS' in u0: active_sec = 'rosters'
                    elif 'TRADE' in u0: active_sec = 'trades'
                    elif 'LINEUPS' in u0: active_sec = 'lineups'
                    elif 'FREE AGENT' in u0: active_sec = 'moves'
                    elif 'BOX SCORES' in u0: active_sec = 'boxscores'
                    elif 'MATCHUPS' in u0: active_sec = 'matchups'
                    elif 'DRAFT HISTORY' in u0: active_sec = 'drafts'
                    else: active_sec = 'other'
                    continue

                if not any(str(cell).strip() for cell in row):
                    continue

                if active_sec == 'profile':
                    profile_rows.append(row)
                elif active_sec == 'standings':
                    if c0 not in ('Season', season):
                        historical_standings.append(row)
                elif active_sec == 'trades':
                    if c0 != 'Season':
                        historical_trades.append(row)
                elif active_sec == 'matchups':
                    # Matchup ID 0 rows were never games (older syncs paired up teams without one)
                    if c0 not in ('Season', season) and str(row[2] if len(row) > 2 else '').strip() not in ('', '0'):
                        historical_matchups.append(row)
                elif active_sec == 'lineups':
                    if c0 not in ('Season', season):
                        historical_lineups.append(row)
                elif active_sec == 'moves':
                    if c0 not in ('Season', season):
                        historical_moves.append(row)
                elif active_sec == 'drafts':
                    if c0 != 'Season':
                        historical_drafts.append(row)

        have_seasons = {str(r[0]).strip() for r in historical_lineups}
        past_lineups, past_moves = backfill_past_seasons(league_info, have_seasons, players_data)
        historical_lineups = past_lineups + historical_lineups
        historical_moves = past_moves + historical_moves

        if not profile_rows:
            profile_rows = [
                ["League Name", raw_name, "", "", "", "", ""],
                ["League Type", "Redraft" if is_redraft else "Dynasty", "", "", "", "", ""],
            ]
        # Kept current on every run: the site reads the League ID for live scores and the playoff
        # settings for this season's playoff week and cutoff.
        league_settings = league_info.get('settings') or {}
        set_profile(profile_rows, "League ID", league_id)
        set_profile(profile_rows, "Current Season", season)
        if league_settings.get('playoff_week_start'):
            set_profile(profile_rows, "Playoff Start Week", str(league_settings['playoff_week_start']))
        if league_settings.get('playoff_teams'):
            set_profile(profile_rows, "Playoff Teams", str(league_settings['playoff_teams']))
        # Sleeper's "league median" setting: every week each team also plays the median score. The site
        # adds that second result to records, seeds and playoff odds.
        set_profile(profile_rows, "League Median", "Yes" if league_settings.get('league_average_match') else "No")
        # The NFL week still being played (empty outside the season). The site counts that week's
        # games as unfinished, so a sync on Monday morning doesn't record Sunday-only scores as final.
        if nfl_state is not None:
            set_profile(profile_rows, "Open Week", open_week(nfl_state, season))

        # Last season's placements, if the sync never saw its title game (e.g. it renewed first)
        prev_season = str(int(season) - 1)
        prev_rows = [r for r in historical_standings if str(r[0]).strip() == prev_season]
        prev_id = str(league_info.get('previous_league_id') or '')
        if prev_rows and prev_id not in ('', '0', 'None') and not any('Champion' in str(r[4]) for r in prev_rows):
            prev_places = optional_fetches(lambda: bracket_placements(prev_id, manager_labels(prev_id), third_place_game)) or {}
            if apply_placements(prev_rows, prev_places):
                print(f"  recorded {prev_season} placements from league {prev_id}")

        # Dedupe on Sleeper's transaction_id (stored in column 6). Legacy rows written before
        # IDs were stored fall back to (season, date, teams) and get the ID backfilled once.
        merged_trades = [list(r) + [""] * (7 - len(r)) for r in historical_trades]
        known_tx_ids = {str(r[5]).strip() for r in merged_trades if str(r[5]).strip()}
        legacy_by_sig = {
            (str(r[0]).strip(), str(r[1]).strip(), str(r[3]).strip()): r
            for r in merged_trades if not str(r[5]).strip()
        }
        by_tx_id = {str(r[5]).strip(): r for r in merged_trades if str(r[5]).strip()}
        for lt in live_trades:
            tx_id = lt[5]
            if tx_id and tx_id in known_tx_ids:
                if tx_id in by_tx_id and lt[1]:
                    by_tx_id[tx_id][1] = lt[1]   # dates are now Central time (older rows were UTC)
                continue
            legacy = legacy_by_sig.pop((lt[0], lt[1], lt[3]), None)
            if legacy is not None:
                legacy[5] = tx_id
            else:
                merged_trades.insert(0, lt)
            if tx_id:
                known_tx_ids.add(tx_id)
        # Earlier Sleeper seasons' trades, read once per season (the profile row lists those done)
        done_trades = set(re.findall(r'\d{4}', profile_value(profile_rows, PAST_TRADES_KEY)))
        found, newly_done = backfill_past_trades(league_info, done_trades, players_data)
        if found:
            print(f"  past seasons: {merge_past_trades(merged_trades, found)} trade(s) were missing and added")
            merged_trades.sort(key=lambda r: (str(r[0]), row_date(r) or datetime(int(r[0]), 1, 1)), reverse=True)
        if newly_done:
            set_profile(profile_rows, PAST_TRADES_KEY, ", ".join(sorted(done_trades | newly_done)))
        # One time per season: re-date trades saved before dates were Central time (they were UTC,
        # so an evening trade showed the next day). Seasons just read above are already Central.
        dated = set(re.findall(r'\d{4}', profile_value(profile_rows, TRADE_DATES_KEY))) | newly_done | {season}
        redated, dated_now = backfill_past_trades(league_info, dated, players_data)
        by_tx_id = {str(r[5]).strip(): r for r in merged_trades if str(r[5]).strip()}
        moved = 0
        for f in (found or []) + redated:   # found: legacy rows that just got their ID keep their old date
            row = by_tx_id.get(str(f[5]).strip())
            if row is not None and f[1] and row[1] != f[1]:
                row[1] = f[1]
                moved += 1
        if moved:
            print(f"  {moved} past trade date(s) moved to Central time")
        set_profile(profile_rows, TRADE_DATES_KEY, ", ".join(sorted(dated | dated_now)))
        merged_trades, dupes = drop_duplicate_trades(merged_trades)
        if dupes:
            print(f"{league_key}: removed {dupes} duplicate legacy trade row(s)")
        # Which player each traded pick became, once its draft is done (read once per draft season)
        if not is_redraft:
            checked = set(re.findall(r'\d{4}', profile_value(profile_rows, DRAFTS_KEY)))
            waiting = open_pick_years(merged_trades, season, cfg) - checked
            got = optional_fetches(lambda: draft_results(league_info, waiting, players_data)) if waiting else None
            if got:
                drafted, done = got
                print(f"  draft results {sorted(done)}: {add_draft_lineage(merged_trades, drafted)} traded pick(s) filled in")
                if done:
                    set_profile(profile_rows, DRAFTS_KEY, ", ".join(sorted(checked | done)))
            marked = league_config.mark_removed_picks(merged_trades, cfg)
            if marked:
                print(f"  {marked} traded pick(s) marked removed (league moved to a shorter rookie draft)")

        # Every pick of every finished draft, read once per season (the profile row lists those saved).
        # Rows of other seasons are kept, including the Fleaflicker-era drafts of a merged league.
        done_drafts = set(re.findall(r'\d{4}', profile_value(profile_rows, DRAFT_BOARDS_KEY)))
        new_drafts, drafts_done = backfill_drafts(league_info, done_drafts, is_redraft, players_data)
        draft_rows = [r for r in historical_drafts if str(r[0]).strip() not in new_drafts]
        for rows in new_drafts.values():
            draft_rows.extend(rows)
        draft_rows.sort(key=draft_sort_key)
        if drafts_done:
            set_profile(profile_rows, DRAFT_BOARDS_KEY, ", ".join(sorted(done_drafts | drafts_done)))

        compiled_rows = (
            [["--- LEAGUE PROFILE ---", "", "", "", "", "", ""]] +
            profile_rows +
            [["--- PAST SEASONS STANDINGS & CHAMPIONS ---", "", "", "", "", "", ""],
             ["Season", "Team / Manager", "Record", "Points For (PF)", "Playoff Finish / Placement", "", ""]] +
            live_standings +
            historical_standings +
            [["", "", "", "", "", "", ""]] +
            new_roster_rows +
            [["", "", "", "", "", "", ""],
             ["--- TRADE HISTORY (ALL-TIME & ALL SEASONS) ---", "", "", "", "", "", ""],
             ["Season", "Date", "Week", "Teams Involved", "Trade Breakdown", "", ""]] +
            merged_trades +
            [["", "", "", "", "", "", ""]] +
            new_boxscore_rows +
            [["", "", "", "", "", "", ""],
             ["--- ALL-TIME MATCHUPS & SCHEDULE (ALL SEASONS) ---", "", "", "", "", "", ""],
             ["Season", "Week", "Matchup ID", "Team 1", "Team 1 Score", "Team 2", "Team 2 Score"]] +
            new_matchup_rows +
            historical_matchups +
            [["", "", "", "", "", "", ""],
             [LINEUPS_HEADER, "", "", "", "", "", ""],
             ["Season", "Week", "Team / Manager", "Score", "Optimal Score", "Starters (Name (Pos) Pts)", "Bench (Name (Pos) Pts)"]] +
            new_lineup_rows +
            historical_lineups +
            [["", "", "", "", "", "", ""],
             [MOVES_HEADER, "", "", "", "", "", "", ""],
             ["Season", "Week", "Date", "Team / Manager", "Type", "Added", "Dropped", "FAAB Bid"]] +
            new_move_rows +
            historical_moves +
            [["", "", "", "", "", "", ""],
             [DRAFTS_HEADER, "", "", "", "", "", "", ""],
             DRAFTS_COLUMNS] +
            draft_rows
        )
        # Never replace current-season data with less of it: a shrinking row count means
        # some API call silently returned nothing.
        # Trades count only ID-backed rows, so removing legacy duplicates doesn't trip the guard.
        # Lineups and matchups count only played weeks: unplayed weeks are 0-0 placeholders, and
        # Sleeper drops eliminated / bye teams from future playoff weeks once the bracket fills in.
        shrunk = [
            sec for sec, ids_only in (('MATCHUPS', False), ('TRADE', True), ('LINEUPS', False), ('FREE AGENT', False))
            if count_rows(compiled_rows, sec, season, ids_only, sec in ('LINEUPS', 'MATCHUPS'))
            < count_rows(existing_rows, sec, season, ids_only, sec in ('LINEUPS', 'MATCHUPS'))
        ]
        if shrunk:
            print(f"ERROR: {league_key}: {season} rows shrank in {shrunk}; keeping existing data.")
            FAILED_URLS.append(f"row-count guard: {league_key} {shrunk}")
        else:
            master_data[league_key] = compiled_rows

    if FAILED_URLS:
        print(f"ERROR: {len(FAILED_URLS)} request(s) failed; sleeper_leagues_master.json was NOT updated:")
        for url in FAILED_URLS:
            print(f"  - {url}")
        sys.exit(1)

    with open('sleeper_leagues_master.json', 'w', encoding='utf-8') as f:
        json.dump(master_data, f, separators=(',', ':'))

    meta, ids, injuries = build_player_meta(players_data)
    with open('player_meta.json', 'w', encoding='utf-8') as f:
        json.dump({"generated_at": int(time.time()), "fields": ["age", "pos", "team", "years_exp"],
                   "players": meta, "ids": ids, "injuries": injuries}, f, separators=(',', ':'))

    print("Successfully merged live Sleeper data while locking out future picks for redraft leagues!")

if __name__ == '__main__':
    build_master_data()
