import sys, json, datetime as dt
sys.path.insert(0,'scripts')
import sync_trade_values as s
h=s.History(); t=dt.date.today(); h._ensure_repo(); out=[]; ref=None
for i,(when,commit) in enumerate(h.commits):
    if i and when==h.commits[i-1][0]: continue
    try:
        raw=h.raw(when,t,exact=True)
        r=h.reference_curve(True,t) if when<s.REFERENCE_SNAPSHOT else None
        sn=s.Snapshot(raw[1],raw[2],True,r)
        ys=sorted({y for y,_ in sn.picks})
        out.append(f"{when} "+' '.join(f"{y}:"+'/'.join(str(round(sn.pick(y,k))) for k in (1,2,3) if (y,k) in sn.picks) for y in ys))
    except Exception as e: out.append(f'{when} {e!r}')
open('tmp-rso/flat.txt','w').write('\n'.join(out))
