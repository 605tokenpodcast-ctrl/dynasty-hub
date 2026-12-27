"""Temporary: DynastyProcess values of the auctioned and traded RSO players, to fit prices. Removed before the pull request."""
import csv, datetime as dt, io, json, os, sys
sys.path.insert(0, 'scripts')
import league_config
import sync_trade_values as s
today = dt.date.today()
h, al = s.History(), s.load_aliases(today)
def snap(date):
    raw = h.raw(date, today, exact=True)
    out = []
    for sf in (True, False):
        x = s.Snapshot(raw[1], raw[2], sf, h.reference_curve(sf, today) if raw[0] < s.REFERENCE_SNAPSHOT else None)
        x.aliases = al
        out.append(x)
    return raw, out
out = {'auctions': [], 'top': {}, 'trades': []}
for line in open('tmp-rso/auctions.txt'):
    head, rest = line.strip().split(': ', 1)
    lg, y = head.split()
    raw, (sf, one) = snap(dt.date(int(y), 8, 15))
    out['auctions'].append({'league': lg, 'season': int(y), 'as_of': raw[0].isoformat(), 'rows': [
        [*p.strip().split(','), round(sf.player_any(p.strip().split(',')[0])), round(one.player_any(p.strip().split(',')[0]))] for p in rest.split(';') if p.strip()]})
    if y not in out['top']:
        rows = [(r.get('player') or r.get('mergename'), r.get('pos') or '', r.get('age') or '') for r in csv.DictReader(io.StringIO(raw[1].lstrip('\ufeff')))]
        out['top'][y] = sorted([[n, p, a, round(sf.player(n)), round(one.player(n))] for n, p, a in rows], key=lambda r: -r[3])[:320]
m = json.load(open('rso_history.json'))
ali = league_config.manager_aliases()
cfgs = {lg['name']: lg for lg in league_config.leagues()}
for lg, rows in m.items():
    games = s.league_games(rows, ali)
    for r in s.trade_rows(rows):
        d = s.trade_date(r)
        if d < s.EARLIEST_SNAPSHOT: continue
        raw, (sf, one) = snap(d)
        sides, items = s.trade_sides(r[4]), []
        for i, (team, labels) in enumerate(sides):
            for l in labels:
                tier = None
                if l[:4].isdigit():
                    o = s.pick_original_owner(l, team, sides, ali)
                    tier = s.tier_at(games, cfgs[lg], o, int(l[:4]), d) if o else None
                items.append([i, l, tier, round(s.deal_item_value(l, sf, raw[0], tier, True, cfgs[lg])), round(s.deal_item_value(l, one, raw[0], tier, True, cfgs[lg]))])
        out['trades'].append({'league': lg, 'row': r[:4], 'as_of': raw[0].isoformat(), 'items': items})
json.dump(out, open('tmp-rso/values.json', 'w'), indent=0, ensure_ascii=False)
print(len(out['auctions']), len(out['trades']))
