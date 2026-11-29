"""
Fills in "-> Resulted in drafting: X" for traded picks the syncs couldn't place, from a league's own
DRAFT HISTORY rows (used by sync_fleaflicker.py after it writes the master file).

The Fleaflicker draft boards say who MADE each pick but not whose pick it was, and the sync's puzzle
solver leaves a pick unknown when more than one answer fits. Many of those can still be settled from
the team that ended up with the pick:
  - follow the pick to its last holder: the team that received it, unless a later trade shows that team
    sending a pick of the same year and round away (then it is left alone);
  - that team's picks in that round of that year's rookie draft, minus players another traded pick
    already resulted in, are the candidates;
  - if the team gave its own pick of that round away, every candidate is a received pick: fill when
    exactly one candidate is left for exactly one open pick;
  - if it kept its own pick, fill only when exactly one candidate is credited to another team by the
    draft history's "Original Owner" column.
Picks from drafts with no rows (2017/2018 boards are empty on Fleaflicker), startup drafts and rounds a
team didn't use are left as they are. Pure functions; the caller writes the file.
"""
import re

import league_config

PICK_RE = re.compile(r'(?<![\w-])(\d{4}) Round (\d+)\w* Pick(?: \(originally from ((?:[^()]|\([^()]*\))*)\))?(?! -> (?:Resulted in drafting|pick removed|pick unused))')
DRAFTED_RE = re.compile(r'Resulted in drafting: ([^,\]]+)')
SIDE_RE = re.compile(r'^(.*?) received: \[(.*)\]$', re.S)


def sections(rows):
    """{section header: [rows]} for one league block (header rows starting with '---')."""
    out, cur = {}, None
    for r in rows:
        if r and str(r[0]).startswith('---'):
            cur = str(r[0])
            out[cur] = []
        elif cur is not None:
            out[cur].append(r)
    return out


def _date_key(s):
    m = re.match(r'(\d+)/(\d+)/(\d{4})', str(s))
    return (int(m[3]), int(m[1]), int(m[2])) if m else (0, 0, 0)


def fill_from_draft_history(rows, owner, cfg=None):
    """Fill open traded picks in one league block (list of rows, edited in place). `owner(label)` maps a
    team label to its manager. `cfg` is the league's leagues.json entry (voided picks past
    max_rookie_rounds are left alone). Returns [(trade date, pick text, player)] for every pick filled."""
    secs = sections(rows)
    trades = next((v for k, v in secs.items() if 'TRADE HISTORY' in k), [])
    drafts = next((v for k, v in secs.items() if 'DRAFT HISTORY' in k), [])
    trades = [r for r in trades if r and str(r[0])[:1].isdigit() and len(r) > 4 and ' received: [' in str(r[4])]
    # year -> round -> [(picker, player, original owner or '')] from rookie drafts
    board = {}
    for r in drafts:
        if not r or not str(r[0])[:1].isdigit() or len(r) < 7 or str(r[1]) != 'Rookie':
            continue
        board.setdefault(int(r[0]), {}).setdefault(int(r[2] or 0), []).append((owner(r[4]), str(r[5]).strip(), owner(r[6]) if r[6] else ''))
    used = {m.strip() for r in trades for m in DRAFTED_RE.findall(str(r[4]))}

    def sides_of(r):
        out = []
        for part in str(r[4]).split(' <---> '):
            m = SIDE_RE.match(part)
            if m:
                out.append((owner(m.group(1)), m.group(2)))
        return out

    # Every pick move: (date, receiver, giver or None, year, round, original owner, open?, row, match span)
    moves = []
    for r in trades:
        sd = sides_of(r)
        for i, (recv, items) in enumerate(sd):
            giver = sd[1 - i][0] if len(sd) == 2 else None
            for m in re.finditer(r'(\d{4}) Round (\d+)\w* Pick(?: \(originally from ((?:[^()]|\([^()]*\))*)\))?( -> (?:Resulted in drafting|pick removed|pick unused))?', items):
                orig = owner(m.group(3)) if m.group(3) else giver
                moves.append({'date': _date_key(r[1]), 'recv': recv, 'giver': giver, 'year': int(m.group(1)),
                              'round': int(m.group(2)), 'orig': orig, 'open': not m.group(4), 'row': r})
    filled = []
    for mv in moves:
        if (not mv['open'] or league_config.pick_is_removed(cfg, mv['year'], mv['round']) or
                mv['year'] not in board or mv['round'] not in board[mv['year']]):
            continue
        t, y, rd = mv['recv'], mv['year'], mv['round']
        # The pick moved on later (or the same day in another trade): its last holder is unknown
        if any(o['row'] is not mv['row'] and o['giver'] == t and o['year'] == y and o['round'] == rd and o['date'] >= mv['date'] for o in moves):
            continue
        open_here = [o for o in moves if o['open'] and o['recv'] == t and o['year'] == y and o['round'] == rd
                     and not any(x['row'] is not o['row'] and x['giver'] == t and x['year'] == y and x['round'] == rd and x['date'] >= o['date'] for x in moves)]
        own_gone = any(o['giver'] == t and o['orig'] == t and o['year'] == y and o['round'] == rd for o in moves)
        cands = [c for c in board[y][rd] if c[0] == t and c[1] not in used]
        pick = None
        if own_gone and len(open_here) == 1 and len(cands) == 1:
            pick = cands[0]
        elif not own_gone and len(open_here) == 1:
            credited = [c for c in cands if c[2] and c[2] != t]
            if len(credited) == 1 and len(cands) == 2:
                pick = credited[0]
        if not pick:
            continue
        r = mv['row']
        player = pick[1]
        # Add the lineage to this move's pick text (first open pick of that year/round on the receiving side)
        parts = str(r[4]).split(' <---> ')
        for j, part in enumerate(parts):
            m = SIDE_RE.match(part)
            if not m or owner(m.group(1)) != t:
                continue
            done = [False]

            def add(pm):
                if done[0] or int(pm.group(1)) != y or int(pm.group(2)) != rd:
                    return pm.group(0)
                done[0] = True
                return f"{pm.group(0)} -> Resulted in drafting: {player}"
            new_items = PICK_RE.sub(add, m.group(2))
            if done[0]:
                parts[j] = f"{m.group(1)} received: [{new_items}]"
                r[4] = ' <---> '.join(parts)
                used.add(player)
                mv['open'] = False
                filled.append((r[1], f"{y} Round {rd}", player))
            break
    return filled
