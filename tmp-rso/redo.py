# Temporary: work out the deal values with flat pick values again. Removed before the pull request.
import sys, json, re, datetime as dt
sys.path.insert(0, 'scripts')
import sync_trade_values as s
h = s.History(); t = dt.date.today(); h._ensure_repo(); out = []; flat = {}
for i, (when, commit) in enumerate(h.commits):
    if i and when == h.commits[i - 1][0]: continue
    raw = h.raw(when, t, exact=True)
    for sf in (False, True):
        sn = s.Snapshot(raw[1], raw[2], sf, h.reference_curve(sf, t) if when < s.REFERENCE_SNAPSHOT else None)
        flat[when.isoformat(), sf] = sn.flat_picks(); last = max((y for y, _ in sn.picks), default=0)
        out.append(f"{when} {'sf' if sf else '1qb'} {'FLAT' if sn.flat_picks() else 'ok'} {last} {sn.pick(last, 1):.0f} {sn.pick(last, 2):.0f} {sn.pick(last, 3):.0f}")
open('tmp-rso/flat2.txt', 'w').write('\n'.join(out))
f = json.load(open(s.KTC)).get('league_formats', {}); d = json.load(open(s.OUTPUT)); n = 0
rso = json.load(open(s.RSO))
for k, e in d['trades'].items():
    lg = k.split('||')[0]
    if lg in rso or not e.get('deal'): continue
    if flat.get((e['deal']['as_of'], '_sf_' in f.get(lg, ''))) and any(re.match(r'(\d\|)?\d{4} Round', x) for x in e['deal']['values']):
        del e['deal']; n += 1; print(k[:90])
print(n, 'to redo')
json.dump(d, open(s.OUTPUT, 'w'), indent=1, ensure_ascii=False)
