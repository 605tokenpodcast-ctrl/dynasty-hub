#!/usr/bin/env python3
"""
Merge pick fills into manual_pick_fills.json, and/or apply them to a master file for local preview.

The Google Sheet is not readable from CI or Auto-Sync. After new rows are filled in the sheet,
export the Filled tab (or Missing picks, if any yellow cells are still being completed) as CSV
and run:

  python scripts/import_manual_fills.py --from-csv filled.csv

That updates manual_pick_fills.json (by Pick ID) and resolves Sleeper ids from player_meta.json.
In this environment the bot can also pull the sheet directly and write the JSON.

To preview what Auto-Sync will do, without touching the committed master:

  python scripts/import_manual_fills.py --apply-to sleeper_leagues_master.json --out /tmp/master_filled.json

Auto-Sync applies manual_pick_fills.json after draft-history and slot inference
(scripts/pick_manual.py). Do not commit a filled master from this script; the scheduled
8 AM Central sync writes the live file.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import unicodedata

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import league_config  # noqa: E402
import pick_manual  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILLS_FILE = os.path.join(ROOT, 'manual_pick_fills.json')
META_FILE = os.path.join(ROOT, 'player_meta.json')

TYPOS = {'mchaelgallup': 'michaelgallup'}


def _norm(name):
    n = unicodedata.normalize('NFKD', str(name) or '').encode('ascii', 'ignore').decode().lower()
    n = re.sub(r'\b(jr|sr|ii|iii|iv|v)\b\.?', '', n)
    n = re.sub(r'[^a-z]', '', n)
    return TYPOS.get(n, n)


def _raw_norm(name):
    n = unicodedata.normalize('NFKD', str(name) or '').encode('ascii', 'ignore').decode().lower()
    n = re.sub(r'\b(jr|sr|ii|iii|iv|v)\b\.?', '', n)
    return re.sub(r'[^a-z]', '', n)


def _load_resolver():
    try:
        with open(META_FILE, encoding='utf-8') as f:
            meta = json.load(f)
    except (OSError, ValueError):
        return {}
    by = {}
    for sid, label in (meta.get('ids') or {}).items():
        m = re.match(r'^(.*?)\s*\(([A-Z/]+)\)\s*$', str(label))
        official = m.group(1) if m else str(label)
        pos = m.group(2) if m else ''
        by.setdefault(_norm(official), []).append((str(sid), official, pos, str(label)))
    for pname, rec in (meta.get('players') or {}).items():
        pos = rec[1] if isinstance(rec, list) and len(rec) > 1 else ''
        bucket = by.setdefault(_norm(pname), [])
        if not any(_norm(x[1]) == _norm(pname) for x in bucket):
            official = f'{pname} ({pos})' if pos else pname
            bucket.append((None, pname, pos, official))
    return by


def resolve_player(raw, by=None):
    raw = (raw or '').strip()
    by = by if by is not None else _load_resolver()
    hits = by.get(_norm(raw)) or []
    hits = sorted(hits, key=lambda h: (0 if h[0] else 1, 0 if h[2] else 1))
    if hits:
        sid, official, pos, label = hits[0]
        return {'player': label if pos or '(' in str(label) else official, 'sleeper_id': sid,
                'official_name': official, 'sheet_name': raw, 'pos': pos}
    return {'player': raw, 'sleeper_id': None, 'official_name': raw, 'sheet_name': raw, 'pos': ''}


def _notes_for(raw, resolved, extra=''):
    bits = []
    if 'mchael' in raw.lower() or (_raw_norm(raw) and _raw_norm(raw) != _raw_norm(resolved.get('official_name') or '')):
        bits.append(f"Sheet typo: {raw}; imported as {resolved['player']}.")
    elif raw and resolved.get('official_name') and _norm(raw) == _norm(resolved['official_name']) and raw.replace('.', '') != resolved['official_name']:
        pass  # punctuation-only, like D.J. Moore
    if extra:
        bits.append(extra)
    return ' '.join(bits).strip()


DATE_RE = re.compile(r'(\d{1,2})/(\d{1,2})/(\d{4})')


def parse_dates(text):
    found = []
    for m in DATE_RE.finditer(text or ''):
        token = f'{int(m.group(1))}/{int(m.group(2))}/{m.group(3)}'
        if token not in found:
            found.append(token)
    return found


def fill_from_row(row, by):
    raw = (row.get('Drafted player (fill in)') or row.get('player') or row.get('sheet_name') or '').strip()
    if not raw:
        return None
    pid = (row.get('Pick ID') or row.get('pick_id') or '').strip()
    if not pid:
        return None
    resolved = resolve_player(raw, by)
    dates = parse_dates(row.get('Trade(s) involving it') or row.get('dates') or '')
    if not dates and row.get('anchor_date'):
        dates = parse_dates(str(row['anchor_date']))
    return {
        'pick_id': pid,
        'league': (row.get('League') or row.get('league') or '').strip(),
        'year': int(row.get('Draft year') or row.get('year') or 0),
        'round': int(row.get('Round') or row.get('round') or 0),
        'orig': (row.get('Original owner') or row.get('orig') or '').strip(),
        'holder': (row.get('Owner at draft time') or row.get('holder') or '').strip(),
        'player': resolved['player'],
        'sleeper_id': resolved['sleeper_id'],
        'sheet_name': raw,
        'dates': dates,
        'anchor_date': dates[0] if dates else None,
        'notes': _notes_for(raw, resolved, (row.get('Notes') or row.get('notes') or '').strip()),
        'method': 'manual',
    }


def merge_fills(existing, incoming):
    by_id = {f['pick_id']: f for f in existing if f.get('pick_id')}
    added, updated = 0, 0
    for f in incoming:
        if not f or not f.get('pick_id'):
            continue
        if f['pick_id'] in by_id:
            if by_id[f['pick_id']] != f:
                updated += 1
            by_id[f['pick_id']] = f
        else:
            by_id[f['pick_id']] = f
            added += 1
    return list(by_id.values()), added, updated


def save_fills(fills, path=None):
    path = path or FILLS_FILE
    doc = {
        '_about': (
            "User-provided drafted-player fills for traded picks that automatic inference couldn't place. "
            'Applied by scripts/pick_manual.py during Auto-Sync, after fill_from_draft_history and infer_from_slots. '
            'If an automatic fill already named a different player, the automatic fill is kept and the conflict is logged.'
        ),
        'fills': fills,
    }
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(doc, f, indent=2, ensure_ascii=False)
        f.write('\n')
    return path


def apply_to_master(master, fills=None, fills_path=None):
    aliases = league_config.manager_aliases()
    owner = lambda label: league_config.master_owner(label, aliases).lower()  # noqa: E731
    fills = fills if fills is not None else pick_manual.load_fills(fills_path)
    summary = []
    for key, rows in master.items():
        if not isinstance(rows, list):
            continue
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, owner, fills=fills, league_name=key)
        summary.append({'league': key, 'applied': applied, 'conflicts': conflicts, 'unmatched': unmatched})
    return summary


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--from-csv', help='CSV export of the Filled (or Missing picks) tab')
    p.add_argument('--from-json', help='JSON file with a fills list (or {fills: [...]}) to merge')
    p.add_argument('--fills-file', default=FILLS_FILE, help='manual_pick_fills.json path')
    p.add_argument('--apply-to', help='sleeper_leagues_master.json to apply fills to (a copy)')
    p.add_argument('--out', help='where to write the filled master (default: stdout summary only)')
    args = p.parse_args(argv)

    existing = pick_manual.load_fills(args.fills_file)
    incoming = []
    by = _load_resolver()
    if args.from_csv:
        with open(args.from_csv, encoding='utf-8-sig', newline='') as f:
            for row in csv.DictReader(f):
                item = fill_from_row(row, by)
                if item:
                    incoming.append(item)
    if args.from_json:
        with open(args.from_json, encoding='utf-8') as f:
            data = json.load(f)
        rows = data.get('fills') if isinstance(data, dict) else data
        for row in rows or []:
            if row.get('player') and row.get('pick_id') and row.get('year'):
                incoming.append(row)
            else:
                item = fill_from_row(row, by)
                if item:
                    incoming.append(item)

    if incoming:
        merged, added, updated = merge_fills(existing, incoming)
        save_fills(merged, args.fills_file)
        print(f'Wrote {len(merged)} fills to {args.fills_file} ({added} added, {updated} updated)')
        existing = merged
    elif args.from_csv or args.from_json:
        print('No filled rows found in the input.', file=sys.stderr)
        return 1

    if args.apply_to:
        with open(args.apply_to, encoding='utf-8') as f:
            master = json.load(f)
        summary = apply_to_master(master, fills=existing)
        total = sum(len(s['applied']) for s in summary)
        conflicts = sum(len(s['conflicts']) for s in summary)
        unmatched = sum(len(s['unmatched']) for s in summary)
        print(f'Applied {total} manual fill(s); {conflicts} conflict(s); {unmatched} unmatched')
        for s in summary:
            for c in s['conflicts']:
                print(f"  conflict {s['league']}: {c['pick_id']} wanted {c['player']}, kept {c['existing']}")
            for u in s['unmatched']:
                print(f"  unmatched {s['league']}: {u.get('pick_id')} {u.get('player')}")
        if args.out:
            with open(args.out, 'w', encoding='utf-8') as f:
                json.dump(master, f, indent=1, ensure_ascii=False)
                f.write('\n')
            print(f'Wrote filled master to {args.out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
