"""How much of their value players keep one and two seasons later (MLB 2015-26 season totals, cached).
Usage (from prospects-model/):  python value_kept_by_role.py
Players are picked on season t-1 so that t and t+k are both unselected; players who vanish count as 0.
Value = standings gain over a replacement line (SGP_DENOMS, league rates moved to each season).
Feeds NEXT_YEAR_KEEP / YEAR_AFTER_KEEP in shared.js. Nothing is downloaded: a missing season stops the run.
"""
import os, random, sys
from collections import defaultdict
from psmodel import statsapi, http

YEARS, BASE = range(2015, 2027), 2026
for s in YEARS:
    for g in ('hitting', 'pitching'):
        if not os.path.exists(http.cache_path(statsapi.season_url(s, g, 1, 0), '.json')):
            sys.exit(f'not cached: {s} {g}')

def totals(rows, keys):
    out = {}
    for r in rows:
        b = out.setdefault(r['player_id'], defaultdict(float))
        for k in keys: b[k] += r[k]
        if 'obp' in r: b['on'] += r['obp'] * r['pa']; b['tb'] += r['slg'] * r['ab']
        else: b['er'] += r['era'] * r['ip'] / 9; b['wh'] += r['whip'] * r['ip']
    return out
H = {s: totals(statsapi.season_stats(s, 'hitting', 1), ('pa', 'ab', 'hr', 'r')) for s in YEARS}
P = {s: totals(statsapi.season_stats(s, 'pitching', 1), ('ip', 'so', 'hr', 'g', 'gs')) for s in YEARS}
def shifts(D, pairs):
    lg = lambda s, n, m: sum(b[n] for b in D[s].values()) / sum(b[m] for b in D[s].values())
    return {s: [lg(s, n, m) - lg(BASE, n, m) for n, m in pairs] for s in YEARS}
HS = shifts(H, [('hr', 'pa'), ('r', 'pa'), ('on', 'pa'), ('tb', 'ab')])
PS = shifts(P, [('so', 'ip'), ('er', 'ip'), ('wh', 'ip'), ('hr', 'ip')])
def hit(b, s):
    if not b or not b['pa']: return 0.
    pa, c, slg = b['pa'], HS[s], b['tb'] / b['ab'] if b['ab'] else 0
    return ((b['hr'] - (15.3 / 600 + c[0]) * pa) / 34.1 + (b['r'] - (68.3 / 600 + c[1]) * pa) / 54.8
            + (b['on'] / pa - .311 - c[2]) * pa / 7800 / .00725 + (slg - .381 - c[3]) * pa / 7800 / .0164)
def arm(k, e, w, h):
    def f(b, s):
        if not b or not b['ip']: return 0.
        ip, c = b['ip'], PS[s]
        return ((b['so'] - (k / 9 + c[0]) * ip) / 112 + ((e / 9 + c[1]) * ip - b['er']) * 9 / 1400 / .331
                + ((w + c[2]) * ip - b['wh']) / 1400 / .0523 + ((h / 9 + c[3]) * ip - b['hr']) * 9 / 1400 / .119)
    return f
GROUPS = [('H', H, hit, 200, lambda b: b['pa'] >= 150),
          ('SP', P, arm(8.1, 4.40, 1.32, 1.32), 110, lambda b: b['ip'] >= 60 and b['gs'] / max(b['g'], 1) >= .6),
          ('RP', P, arm(9.9, 3.75, 1.27, 1.08), 70, lambda b: b['ip'] >= 30 and b['gs'] / max(b['g'], 1) < .2)]
random.seed(1)
for floor in (True, False):
    print('\nseasons below replacement count as', '0 (as in the dollar values)' if floor else 'negative (cross-check)')
    for lag in (1, 2):
        for name, D, val, top, ok in GROUPS:
            by = defaultdict(list)
            for t in range(2016, 2027 - lag):
                if {t - 1, t, t + lag} & {2020}: continue
                ids = sorted((i for i in D[t - 1] if ok(D[t - 1][i])), key=lambda i: -val(D[t - 1][i], t - 1))[:top]
                for i in ids:
                    v = [val(D[t].get(i), t), val(D[t + lag].get(i), t + lag)]
                    by[i].append([max(0, x) for x in v] if floor else v)
            ratio = lambda keys: (lambda a, b: b / a)(*[sum(v[j] for k in keys for v in by[k]) for j in (0, 1)])
            boot = sorted(ratio(random.choices(list(by), k=len(by))) for _ in range(400))
            print(f'  {name:2} +{lag}y  kept {ratio(list(by)):.2f}  90% range {boot[20]:.2f}-{boot[380]:.2f}  (n={sum(map(len, by.values()))})')
