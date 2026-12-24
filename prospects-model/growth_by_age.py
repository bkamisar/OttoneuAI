"""Real next-season change for MLB hitters by age (delta method), 2015-26 Stats API season totals.
Usage (from prospects-model/):  python growth_by_age.py
Regulars only (300+ PA in season t); 2020 pairs skipped. Writes cache/real_growth_by_age.json, which
audit/tools/model_growth_check.js compares with the model's 2027 -> 2028 step.
Note: selecting on a 300-PA season includes some regression to the mean, so real rate changes read a
little low; the playing-time ratio is the robust number.
"""
import json, sys
from collections import defaultdict
from psmodel import statsapi
seasons = {}
for s in range(2015, 2027):
    rows = statsapi.season_stats(s, 'hitting', 1)
    by = defaultdict(lambda: {'pa': 0, 'ab': 0, 'h': 0, 'bb': 0, 'hr': 0, 'r': 0, 'obp_n': 0.0, 'tb': 0.0, 'age': None})
    for r in rows:   # a traded player can have several rows; sum them
        b = by[r['player_id']]
        for k in ('pa', 'ab', 'h', 'bb', 'hr', 'r'): b[k] += r[k]
        b['obp_n'] += r['obp'] * r['pa']; b['tb'] += r['slg'] * r['ab']
        b['age'] = r['age'] or b['age']
    seasons[s] = by
    print(s, len(by), sum(1 for b in by.values() if b['pa'] >= 300), file=sys.stderr)
acc = defaultdict(lambda: defaultdict(float))
for s in range(2015, 2026):
    t = s + 1
    if 2020 in (s, t): continue
    for pid, a in seasons[s].items():
        b = seasons[t].get(pid)
        if a['pa'] < 300 or not a['age']: continue
        age_next = int(a['age']) + 1
        bucket = min(max(age_next, 22), 35)
        g = acc[bucket]
        g['n0'] += 1
        if not b or b['pa'] < 100:            # did not hold a job next year
            g['lost'] += 1; continue
        w = 2 / (1 / a['pa'] + 1 / b['pa'])
        obp = lambda x: x['obp_n'] / x['pa']; slg = lambda x: x['tb'] / x['ab'] if x['ab'] else 0
        hr = lambda x: x['hr'] / x['pa']; rr = lambda x: x['r'] / x['pa']
        g['w'] += w; g['n'] += 1
        g['dobp'] += w * (obp(b) - obp(a)); g['dslg'] += w * (slg(b) - slg(a))
        g['dhr'] += w * (hr(b) - hr(a)) * 600; g['dr'] += w * (rr(b) - rr(a)) * 600
        g['pa_ratio'] += b['pa'] / a['pa']
out = {}
for age in sorted(acc):
    g = acc[age]
    if not g['n']: continue
    out[age] = {'n_start': int(g['n0']), 'kept_job': round(1 - g['lost'] / g['n0'], 3), 'n': int(g['n']),
                'dOBP': round(g['dobp'] / g['w'], 4), 'dSLG': round(g['dslg'] / g['w'], 4),
                'dHR_per600': round(g['dhr'] / g['w'], 2), 'dR_per600': round(g['dr'] / g['w'], 2),
                'pa_ratio': round(g['pa_ratio'] / g['n'], 3)}
json.dump(out, open('cache/real_growth_by_age.json', 'w'), indent=1)
print('age(next)  start  kept  n    dOBP    dSLG   dHR/600 dR/600  PA ratio')
for a, v in out.items():
    print(f"{a:>5}  {v['n_start']:>6} {v['kept_job']:.2f} {v['n']:>4}  {v['dOBP']:+.4f} {v['dSLG']:+.4f}  {v['dHR_per600']:+5.2f} {v['dR_per600']:+5.2f}   {v['pa_ratio']:.2f}")
