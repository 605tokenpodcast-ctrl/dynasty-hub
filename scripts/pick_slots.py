"""
Fills "-> Resulted in drafting: X" for traded picks of rookie drafts that have a draft board but that the
sync's solver (and pick_lineage.fill_from_draft_history) left open, by reading the board's slots.

A linear rookie draft gives each original owner one slot per round, so a pick (round R, original owner O)
was board pick number (R-1) x teams + slot(O), and whoever made that pick held it at the draft:
  - slot(O) comes from the board: a team's own picks (blank Original Owner) and the Original Owner column
    of traded ones give the pick's position within the round. A board that contradicts itself (snake
    draft, re-ordered round, two owners on a slot) is not used for slots.
  - the pick is filled when the trade log carries it from O to exactly the team that made that pick: a
    direct trade, or one unambiguous chain of later trades.  confidence high, method draft-slot.
  - without usable slots the Original Owner column alone can name it: exactly one row of that round
    credits O.  confidence medium, method board-original-owner.
Picks of seasons with no draft rows at all (the 2017/2018 Fleaflicker boards) can't be settled this way.
Every inference is returned with its confidence and reason so the sync can list them (pick_inferences.json).
Pure functions; the caller writes the file.
"""
import json
import os
import re
from collections import defaultdict

import pick_lineage

INFERENCES_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'pick_inferences.json')
PICK_ITEM_RE = re.compile(
    r'^(\d{4}) Round (\d+)\w* Pick(?: \(originally from ((?:[^()]|\([^()]*\))*)\))?'
    r'( -> (?:Resulted in drafting: (.*)|pick removed(?: \([^)]*\))?|pick unused))?$'
)
CLOSED_RE = re.compile(r' -> (?:Resulted in drafting:|pick removed|pick unused)')


def _lineage_of(m):
    """Drafted player, 'pick unused', 'pick removed', or '' if the pick is still open."""
    suffix = m.group(4) or ''
    if 'Resulted in drafting' in suffix:
        return (m.group(5) or '').strip()
    if 'pick unused' in suffix:
        return 'pick unused'
    if 'pick removed' in suffix:
        return 'pick removed'
    return ''

LINEUP_TEAM_COL = 2


def _items(s):
    return [x.strip() for x in re.split(r',\s*(?![^()]*\))', s) if x.strip()]


def _num(x):
    return int(re.sub(r'\D', '', str(x)) or 0)


def _pick_moves(trades, owner):
    """Every pick that changed hands, oldest first: dicts with year, round, giver, recv, orig (None when the
    row doesn't say), lineage text, and the trade row."""
    out = []
    for idx, r in enumerate(trades):
        sides = []
        for part in str(r[4]).split(' <---> '):
            m = pick_lineage.SIDE_RE.match(part)
            if m:
                sides.append((owner(m.group(1)), m.group(2)))
        if len(sides) != 2:
            continue
        for i, (recv, items) in enumerate(sides):
            for it in _items(items):
                m = PICK_ITEM_RE.match(it)
                if m:
                    out.append({'date': pick_lineage._date_key(r[1]), 'idx': idx, 'year': int(m.group(1)), 'round': int(m.group(2)),
                                'giver': sides[1 - i][0], 'recv': recv, 'recv_raw': recv, 'orig': owner(m.group(3)) if m.group(3) else None,
                                'lineage': _lineage_of(m), 'row': r, 'item': it})
    out.sort(key=lambda x: (x['date'], -x['idx']))
    return out


def _handovers(lineups, year, owner):
    """{old manager: new manager} when exactly one team left the league since the season before and one
    joined (a franchise changing hands): picks traded under the old name belong to the new one."""
    def teams(season, week=None):
        return {owner(r[LINEUP_TEAM_COL]) for r in lineups if str(r[0]) == str(season) and (week is None or _num(r[1]) == week)}
    gone, new = sorted(teams(year - 1) - teams(year, 1)), sorted(teams(year, 1) - teams(year - 1))
    return {gone[0]: new[0]} if len(gone) == 1 and len(new) == 1 else {}


def _slots(rows, owner):
    """({original owner: slot}, teams, {(round, pick): (team, player)}) for one season's rookie draft rows,
    or (None, ...) when the board doesn't describe a linear draft."""
    teams = len({owner(r[4]) for r in rows})
    seen = defaultdict(set)
    for r in rows:
        if teams:
            seen[owner(r[6]) if r[6] else owner(r[4])].add((_num(r[3]) - 1) % teams + 1)
    board = {(_num(r[2]), _num(r[3])): (owner(r[4]), str(r[5]).strip()) for r in rows}
    if teams < 2 or any(len(v) != 1 for v in seen.values()):
        return None, teams, board
    slot = {o: next(iter(v)) for o, v in seen.items()}
    if len(set(slot.values())) != len(slot):
        return None, teams, board
    return slot, teams, board


def infer_from_slots(rows, owner, years=None, apply=True):
    """Settle open traded picks of one league block (rows edited in place when apply). `owner(label)` maps a
    team label to its manager. Returns [{date, year, round, orig, team, player, confidence, method, reason}]."""
    secs = pick_lineage.sections(rows)
    section = lambda word: next((v for k, v in secs.items() if word in k), [])  # noqa: E731
    trades = [r for r in section('TRADE HISTORY') if r and str(r[0])[:1].isdigit() and len(r) > 4 and ' received: [' in str(r[4])]
    lineups = [r for r in section('LINEUPS') if r and str(r[0])[:1].isdigit() and len(r) > 2]
    drafts = [r for r in section('DRAFT HISTORY') if r and str(r[0])[:1].isdigit() and len(r) > 6 and str(r[1]) == 'Rookie']
    moves = _pick_moves(trades, owner)
    used = {m['lineage'] for m in moves if m['lineage']}
    found = []
    for year in sorted({m['year'] for m in moves} & {int(r[0]) for r in drafts}):
        if years is not None and year not in years:
            continue
        alias = _handovers(lineups, year, owner)
        al = lambda t: alias.get(t, t)  # noqa: E731
        year_rows = [r for r in drafts if int(r[0]) == year]
        slot, teams, board = _slots(year_rows, lambda x: al(owner(x)))
        credited = defaultdict(list)    # (round, original owner per the Original Owner column) -> [(team, player)]
        for r in year_rows:
            if r[6]:
                credited[(_num(r[2]), al(owner(r[6])))].append((al(owner(r[4])), str(r[5]).strip()))
        ym = [m for m in moves if m['year'] == year]
        for i, m in enumerate(ym):
            if m['lineage']:
                continue
            orig = al(m['orig']) if m['orig'] else al(m['giver'])
            confidence, method = 'high', 'draft-slot'
            if slot and orig in slot:
                number = (m['round'] - 1) * teams + slot[orig]
                pick = board.get((m['round'], number))
                why = f"{orig}'s slot is {slot[orig]}, so its round {m['round']} pick was #{number}"
            elif len(credited.get((m['round'], orig), [])) == 1:
                pick, confidence, method = credited[(m['round'], orig)][0], 'medium', 'board-original-owner'
                why = f"the draft board credits exactly one round {m['round']} pick to {orig}"
            else:
                continue
            if not pick or pick[1] in used:
                continue
            # follow the pick through later trades until it reaches the team that made it
            chain, holder = [m], al(m['recv'])
            while holder != pick[0]:
                later = [x for x in ym[i + 1:] if x['round'] == m['round'] and al(x['giver']) == holder
                         and (al(x['orig']) == orig if x['orig'] else orig in (holder, al(x['giver'])))
                         and x['row'] is not chain[-1]['row']]
                if len(later) != 1 or later[0] in chain:
                    chain = None
                    break
                chain.append(later[0])
                holder = al(later[0]['recv'])
            if not chain:
                continue
            # and it can't have moved on from the team that made it
            if any(x['round'] == m['round'] and al(x['giver']) == pick[0] and x['row'] is not chain[-1]['row'] and x['date'] >= chain[-1]['date']
                   and (al(x['orig']) == orig if x['orig'] else orig == pick[0]) for x in ym):
                continue
            used.add(pick[1])
            found.append({'date': chain[-1]['row'][1], 'year': year, 'round': m['round'], 'orig': orig, 'team': pick[0],
                          'player': pick[1], 'confidence': confidence, 'method': method, 'reason': f'{why}, made by {pick[0]}',
                          'moves': chain})
    if apply:
        for f in found:
            for m in f['moves']:
                _write(m, f['player'], owner)
    for f in found:
        f['dates'] = [m['row'][1] for m in f.pop('moves')]
    return found


def _write(m, player, owner, note=None):
    """Add the lineage text to this move's pick item in its trade row.

    `note` (e.g. 'pick unused') writes '-> pick unused' instead of a drafted player.
    Already-closed items (drafted, removed, or unused) are left alone.
    """
    r = m['row']
    suffix = note if note else f'Resulted in drafting: {player}'
    parts = str(r[4]).split(' <---> ')
    for j, part in enumerate(parts):
        mm = pick_lineage.SIDE_RE.match(part)
        if not mm or owner(mm.group(1)) != m['recv_raw']:
            continue
        items = _items(mm.group(2))
        for k, it in enumerate(items):
            if it == m['item'] and not CLOSED_RE.search(it):
                items[k] = f'{it} -> {suffix}'
                parts[j] = f'{mm.group(1)} received: [{", ".join(items)}]'
                r[4] = ' <---> '.join(parts)
                m['item'] = items[k]
                return True
    return False


def merge_inferences(path, league, found):
    """Add this run's inferences for `league` to the saved list (kept across runs: once a pick carries its
    lineage the next run no longer re-derives it). {"inferred": [{league, ...}]}; returns the new total."""
    try:
        with open(path, encoding='utf-8') as f:
            saved = json.load(f)
    except (OSError, ValueError):
        saved = {}
    items = saved.get('inferred') or []
    have = {(i['league'], i['year'], i['round'], i['orig'], i['player']) for i in items}
    for f in found:
        entry = {'league': league, **{k: f[k] for k in ('year', 'round', 'orig', 'team', 'player', 'confidence', 'method', 'reason', 'dates')}}
        if (league, f['year'], f['round'], f['orig'], f['player']) not in have:
            items.append(entry)
    saved = {'_about': 'Draft picks whose "Resulted in drafting" lineage was inferred (scripts/pick_slots.py), not read from a draft board link. '
                       'confidence: high = the draft board slot proves it; medium = the board credits one pick of that round to the original owner.',
             'inferred': items}
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(saved, f, indent=1, ensure_ascii=False)
        f.write('\n')
    return len(items)
