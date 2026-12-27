# Temporary: work out the deal values with flat pick values again. Removed before the pull request.
import sys, json, re
sys.path.insert(0, 'scripts')
import sync_trade_values as s
rows = [l.split() for l in open('tmp-rso/flat2.txt')]
flat = {(r[0], r[1] == 'sf') for r in rows if s.FLAT_PICKS <= int(r[6]) / max(1, int(r[4])) < .1}
print(sorted(flat))
f = json.load(open(s.KTC)).get('league_formats', {}); d = json.load(open(s.OUTPUT)); n = 0; rso = json.load(open(s.RSO))
for k, e in d['trades'].items():
    lg = k.split('||')[0]
    if e.get('deal') and (e['deal']['as_of'], lg in rso or '_sf_' in f.get(lg, '')) in flat and any(re.match(r'(\d\|)?\d{4} Round', x) for x in e['deal']['values']):
        del e['deal']; n += 1; print(k[:90])
print(n, 'to redo')
json.dump(d, open(s.OUTPUT, 'w'), indent=1, ensure_ascii=False)
