"""
Apply user-provided drafted-player fills for traded picks automatic inference couldn't place.

Loaded from manual_pick_fills.json (repo root) and run by sync_fleaflicker.fill_open_picks after
fill_from_draft_history and infer_from_slots. If a pick already has a different "Resulted in
drafting" player, the automatic fill is kept and the conflict is logged.

Also used by scripts/import_manual_fills.py for a local preview against a master copy.
"""
from __future__ import annotations

import json
import os
import re
import unicodedata

import pick_lineage
import pick_slots

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILLS_FILE = os.path.join(ROOT, 'manual_pick_fills.json')

DATE_RE = re.compile(r'(\d{1,2})/(\d{1,2})/(\d{4})')


def load_fills(path=None):
    """Return the fills list from manual_pick_fills.json (empty if the file is missing)."""
    path = path or FILLS_FILE
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except (OSError, ValueError):
        return []
    fills = data.get('fills') if isinstance(data, dict) else data
    return list(fills or [])


def _norm(name):
    n = unicodedata.normalize('NFKD', str(name) or '').encode('ascii', 'ignore').decode().lower()
    n = re.sub(r'\b(jr|sr|ii|iii|iv|v)\b\.?', '', n)
    n = re.sub(r'\([^)]*\)', '', n)
    return re.sub(r'[^a-z]', '', n)


def _same_player(a, b):
    return bool(a and b and _norm(a) == _norm(b))


def _date_tuple(s):
    m = DATE_RE.search(str(s) or '')
    return (int(m.group(3)), int(m.group(1)), int(m.group(2))) if m else None


def _fmt_date(tup):
    if not tup:
        return ''
    y, mo, d = tup
    return f'{mo}/{d}/{y}'


def _league_matches(fill, league_name):
    if not league_name:
        return True
    want = (league_name or '').strip().lower()
    have = (fill.get('league') or '').strip().lower()
    if have and have == want:
        return True
    pid = (fill.get('pick_id') or '').split('|', 1)[0].replace('-', ' ').lower()
    # "branden s league" vs "branden's league"
    compact = re.sub(r'[^a-z0-9]', '', want)
    return compact and compact == re.sub(r'[^a-z0-9]', '', have or pid)


def _inferred_orig(m):
    return m['orig'] if m.get('orig') else m.get('giver')


def _expand_chain(universe, seeds):
    """Add earlier/later hops of the same pick, walking giver/recv links from `seeds`."""
    chosen = list(seeds)
    ids = {id(m) for m in chosen}
    changed = True
    while changed:
        changed = False
        for m in universe:
            if id(m) in ids:
                continue
            later = any(m['giver'] == s['recv'] and m['date'] > s['date'] for s in chosen)
            earlier = any(m['recv'] == s['giver'] and m['date'] < s['date'] for s in chosen)
            if later or earlier:
                chosen.append(m)
                ids.add(id(m))
                changed = True
    return chosen


def _expand_later(universe, seeds):
    """Like _expand_chain, but only later retrades (a team often holds several same-round picks,
    so walking earlier would attach a different original owner's pick)."""
    chosen = list(seeds)
    ids = {id(m) for m in chosen}
    changed = True
    while changed:
        changed = False
        for m in universe:
            if id(m) in ids:
                continue
            if any(m['giver'] == s['recv'] and m['date'] > s['date'] for s in chosen):
                chosen.append(m)
                ids.add(id(m))
                changed = True
    return chosen


def _moves_for_fill(moves, fill, owner):
    year, rnd = int(fill['year']), int(fill['round'])
    orig = owner(fill['orig']) if fill.get('orig') else None
    full = [m for m in moves if m['year'] == year and m['round'] == rnd]
    universe = full
    if orig:
        matched = [m for m in full if _inferred_orig(m) == orig]
        if matched:
            universe = matched
    cands = universe
    date_set = {_date_tuple(d) for d in (fill.get('dates') or []) if _date_tuple(d)}
    if not date_set and fill.get('anchor_date'):
        t = _date_tuple(fill['anchor_date'])
        if t:
            date_set = {t}
    if date_set:
        dated = [m for m in cands if m['date'] in date_set]
        if dated:
            cands = dated
    # Later retrades often drop "originally from". If the fill already listed that date,
    # walk the giver/recv chain through all same-round moves and keep hops on those dates.
    added_later = False
    if cands and date_set:
        ids = {id(m) for m in cands}
        extras = [m for m in _expand_later(full, list(cands)) if m['date'] in date_set and id(m) not in ids]
        if extras:
            cands = list(cands) + extras
            added_later = True
    holder = owner(fill['holder']) if fill.get('holder') else None
    # If we already attached later retrades from the listed dates, don't walk the
    # rest of this original owner's same-round picks (messy logs reuse the same orig).
    if holder and not added_later:
        held = [m for m in cands if m.get('recv') == holder]
        if held:
            cands = _expand_chain(universe, held)
    return cands


def apply_manual_fills(rows, owner, fills=None, league_name='', fills_path=None):
    """Write '-> Resulted in drafting: X' for each manual fill that matches an open traded pick
    in this league block. `rows` is edited in place. Returns (applied, conflicts, unmatched),
    where applied entries are shaped like pick_slots inferences (method from the fill, default 'manual')."""
    if fills is None:
        fills = load_fills(fills_path)
    fills = [f for f in fills if _league_matches(f, league_name)]
    if not fills:
        return [], [], []

    secs = pick_lineage.sections(rows)
    trades = next((v for k, v in secs.items() if 'TRADE HISTORY' in k), [])
    moves = pick_slots._pick_moves(trades, owner)

    applied, conflicts, unmatched = [], [], []
    for fill in fills:
        is_unused = (str(fill.get('method') or '').lower() == 'unused'
                     or str(fill.get('status') or '').lower() == 'unused')
        player = 'pick unused' if is_unused else (fill.get('player') or '').strip()
        if not player:
            continue
        target = _moves_for_fill(moves, fill, owner)
        if not target:
            unmatched.append(fill)
            continue
        existing = [(m, (m.get('lineage') or '').strip()) for m in target if (m.get('lineage') or '').strip()]
        clash = next((m for m, who in existing if not _same_player(who, player)), None)
        if clash is not None:
            conflicts.append({
                'pick_id': fill.get('pick_id'),
                'player': player,
                'existing': (clash.get('lineage') or '').strip(),
                'year': fill.get('year'),
                'round': fill.get('round'),
                'orig': fill.get('orig'),
            })
            continue
        wrote = 0
        note = 'pick unused' if is_unused else None
        for m in target:
            if (m.get('lineage') or '').strip():
                continue
            if pick_slots._write(m, player, owner, note=note):
                m['lineage'] = player
                wrote += 1
        dates = []
        for m in target:
            d = _fmt_date(m.get('date')) or (m['row'][1] if m.get('row') else '')
            if d and d not in dates:
                dates.append(d)
        last = target[-1]
        reason = ('unused — no player left to assign' if is_unused
                  else 'manual fill from the missing-picks sheet')
        if fill.get('notes'):
            reason += f" ({fill['notes']})"
        applied.append({
            'year': int(fill['year']),
            'round': int(fill['round']),
            'orig': owner(fill['orig']) if fill.get('orig') else last.get('orig'),
            'team': last.get('recv') or owner(fill.get('holder') or ''),
            'player': player,
            'confidence': fill.get('method') or 'manual',
            'method': fill.get('method') or 'manual',
            'reason': reason,
            'dates': dates,
            'pick_id': fill.get('pick_id') or '',
            'wrote': wrote,
        })
    return applied, conflicts, unmatched


def merge_manual(path, league, found):
    """Append this run's manual fills to pick_inferences.json (same file as slot inferences)."""
    if not found:
        return 0
    n = pick_slots.merge_inferences(path, league, found)
    try:
        with open(path, encoding='utf-8') as f:
            saved = json.load(f)
    except (OSError, ValueError):
        return n
    about = saved.get('_about') or ''
    changed = False
    if 'manual_pick_fills' not in about:
        saved['_about'] = (
            (about.rstrip().rstrip('.') + '. ') if about else ''
        ) + 'Fills from manual_pick_fills.json are included with their method (manual, auto-single-option, or unused).'
        changed = True
    # merge_inferences only copies a fixed key set; reattach pick_id.
    by = {(i.get('league'), i.get('year'), i.get('round'), i.get('orig'), i.get('player')): i
          for i in saved.get('inferred') or []}
    for f in found:
        entry = by.get((league, f.get('year'), f.get('round'), f.get('orig'), f.get('player')))
        if entry is not None and f.get('pick_id') and entry.get('pick_id') != f['pick_id']:
            entry['pick_id'] = f['pick_id']
            changed = True
    if changed:
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(saved, f, indent=1, ensure_ascii=False)
            f.write('\n')
    return n
