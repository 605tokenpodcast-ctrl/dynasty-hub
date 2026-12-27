import sys, datetime as dt
sys.path.insert(0,'scripts')
import sync_trade_values as s
h=s.History(); t=dt.date.today(); out=[]
for d in ('2022-02-17','2022-03-25','2026-03-03','2026-03-13','2026-05-05'):
    y,m,x=map(int,d.split('-')); raw=h.raw(dt.date(y,m,x),t,exact=True); sn=s.Snapshot(raw[1],raw[2],True)
    out.append(f'== {d} {raw[0]}'); out.append(raw[2].split('\n')[0]); out+=raw[2].split('\n')[1:75]
    out.append(str({k:[round(v) for v in vs] for k,vs in sorted(sn.tier_picks.items())}))
open('tmp-rso/picks.txt','w').write('\n'.join(out))
