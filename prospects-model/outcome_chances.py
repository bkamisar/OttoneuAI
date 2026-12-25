"""Chance that a player's real season is worth at least $X, given his projected $ (writes data/outcome_chances.json).
Usage (from prospects-model/, in the offseason):  python outcome_chances.py [--write]     without --write: only the test
Learned from preseason Steamer 2016-26 (2020 left out) and real MLB results; players who never played count as $0.
  - Valued like the live tool: pitcher innings x0.8, SGP_DENOMS, dollars matched by rank to today's values
    (audit/tools/dump_season_values.js), separately for hitters, starters and relievers.
  - Logistic fits per dollar bar on log($), $ and, for hitters, age 33+. Tested on seasons held out.
  - Players back from a missed year: their $ is first cut by RETURNING.
Inputs: private/fangraphs/steamer_* (paid exports, git-ignored, never commit). The output holds only fitted numbers
and names taken from MLB season totals. Rerun after a change that moves projected values a lot.
"""
import csv, json, subprocess, sys
import numpy as np
from collections import defaultdict
from psmodel import statsapi

D, SEASON = '../private/fangraphs', 2027                         # SEASON = the one being projected
YEARS = [y for y in range(2016, SEASON) if y != 2020]
BARS = [1, 2, 3, 5, 8, 10, 12, 15, 20, 25, 30, 35, 40, 50, 60, 70, 80]
RETURNING = {'H': .94, 'SP': .70, 'RP': .90}
PLAYED = {'H': (200, 450), 'SP': (60, 110), 'RP': (20, 45)}      # under the first last year, over the second in one of the 2 before
KEYS = {'H': ('hr', 'r', 'obp', 'slg'), 'P': ('k', 'era', 'whip', 'hr9')}
GAP = {'hr': .0082, 'r': .0097, 'obp': .021, 'slg': .049, 'k': .081, 'era': -.42, 'whip': -.090, 'hr9': -.10}   # pool average minus replacement
def num(x):
    try: return float(x)
    except (TypeError, ValueError): return 0.
_c = {}
def actual(t, s):
    if (t, s) in _c: return _c[t, s]
    v, out = ('pa' if t == 'H' else 'ip'), {}
    for r in statsapi.season_stats(s, 'hitting' if t == 'H' else 'pitching', 1):
        x, w = out.setdefault(int(r['player_id']), defaultdict(float, name=r['name'])), r[v]
        x['v'] += w; x['age'] = r['age'] or x['age']; x['w_slg'] += r['ab'] if t == 'H' else 0; x['g'] += r['g']
        if t == 'H': x['hr'] += r['hr']; x['r'] += r['r']; x['obp'] += r['obp'] * w; x['slg'] += r['slg'] * r['ab']
        else: x['gs'] += r['gs']; x['k'] += r['so']; x['era'] += r['era'] * w; x['whip'] += r['whip'] * w; x['hr9'] += r['hr'] * 9
    for x in out.values():
        for k in KEYS[t]: x[k] /= max(1e-9, x['w_slg'] if k == 'slg' else x['v'])
    _c[t, s] = out
    return out
def steamer(t, y):
    out, v = {}, 'PA' if t == 'H' else 'IP'
    for r in csv.DictReader(open(f'{D}/steamer_{y}_hitters.csv' if t == 'H' else f'{D}/steamer_pitchers_{y}.csv', encoding='utf-8-sig')):
        n = num(r[v])
        if not r['MLBAMID'] or n <= 0: continue
        p = dict(v=n, role='H' if t == 'H' else 'SP' if num(r['GS']) >= .5 * num(r['G']) else 'RP')
        if t == 'H': p.update(hr=num(r['HR']) / n, r=num(r['R']) / n, obp=num(r['OBP']), slg=num(r['SLG']))
        else: p.update(k=num(r['SO']) / n, era=num(r['ERA']), whip=num(r['WHIP']), hr9=num(r['HR/9']))
        i = int(r['MLBAMID'])
        if i not in out or out[i]['v'] < n: out[i] = p
    return out
def points(t, v, x, mean):
    d = {k: x[k] - mean[k] + GAP[k] for k in KEYS[t]}
    if t == 'H': return d['hr'] * v / 34.1 + d['r'] * v / 54.8 + d['obp'] * v / 7800 / .00725 + d['slg'] * v / 7800 / .0164
    return d['k'] * v / 85 - d['era'] * v / 1500 / .17 - d['whip'] * v / 1500 / .035 - d['hr9'] * v / 1500 / .07
def missed(role, pv): lo, hi = PLAYED[role]; return pv[0] < lo and max(pv[1:]) >= hi

def history():
    H, big = [], {'H': 250, 'SP': 80, 'RP': 40}
    for t in 'HP':
        for y in YEARS:
            s, a = steamer(t, y), actual(t, y); reg = [i for i, p in s.items() if p['v'] >= big[p['role']]]
            ms = {k: np.average([s[i][k] for i in reg], weights=[s[i]['v'] for i in reg]) for k in KEYS[t]}
            got = [i for i in reg if i in a and a[i]['v'] > .25 * s[i]['v']]
            ma = {k: np.average([a[i][k] for i in got], weights=[a[i]['v'] for i in got]) for k in KEYS[t]}
            for i, p in s.items():
                v = p['v'] * (1 if t == 'H' else .8); real = a.get(i); past = [actual(t, y - k).get(i) for k in (1, 2, 3)]
                pv = [(q['v'] if q else 0) * (2.7 if y - k == 2020 else 1) for k, q in zip((1, 2, 3), past)]
                age = next((q['age'] + k for k, q in zip((1, 2, 3), past) if q and q['age']), 24)
                H.append(dict(role=p['role'], y=y, v=v, P=points(t, v, p, ms), va=real['v'] if real else 0,
                              A=points(t, real['v'], real, ma) if real and real['v'] else 0., age=age, back=missed(p['role'], pv)))
    return H
def to_dollars(H, live):
    """$ = 1 + c * (points - s * volume), c and s chosen so each role's $ by rank matches today's."""
    for role, n, vol in (('H', 150, 600), ('SP', 80, 150), ('RP', 50, 55)):
        want = np.array(sorted([p['value'] for p in live if p['role'] == role], reverse=True)[:n]); G = [h for h in H if h['role'] == role]
        by = [(np.array([h['P'] for h in G if h['y'] == y]), np.array([h['v'] for h in G if h['y'] == y])) for y in YEARS]; best = None
        for s in np.arange(-1, 1.51, .05):
            cur = np.mean([np.sort(P - s * V / vol)[::-1][:n] for P, V in by], 0).clip(0); c = cur @ (want - 1) / (cur @ cur)
            e = np.mean((1 + c * cur - want) ** 2)
            if best is None or e < best[0]: best = (e, c, s / vol)
        e, c, s = best; print(f'{role}: past $ match today by rank within ${e ** .5:.1f}')
        for h in G: h['D'] = 1 + c * (h['P'] - s * h['v']); h['R'] = 1 + c * (h['A'] - s * h['va']) if h['va'] else 0.
    return [h for h in H if h['D'] >= 2]
def features(role, G):
    d = np.maximum(1, [h['D'] * (RETURNING[role] if h['back'] else 1) for h in G])
    return np.c_[np.ones(len(d)), np.log(d), d / 30, [float(role == 'H' and h['age'] >= 33) for h in G]]
def logit(X, z):
    b, L = np.zeros(4), np.diag([1e-3, .05, .05, .5])
    for _ in range(100):
        p = 1 / (1 + np.exp(-X @ b)); st = np.linalg.solve(X.T @ (X * (p * (1 - p))[:, None]) + L, X.T @ (z - p) - L @ b); b += st
        if np.abs(st).max() < 1e-7: break
    return b

live = json.loads(subprocess.run(['node', '../audit/tools/dump_season_values.js'], capture_output=True, text=True, check=True, encoding='utf-8').stdout)
H = to_dollars(history(), live); fit = {}
for role in ('H', 'SP', 'RP'):
    G = [h for h in H if h['role'] == role]; X = features(role, G); R = np.array([h['R'] for h in G]); y = np.array([h['y'] for h in G]); D_ = np.array([h['D'] for h in G])
    fit[role] = [[b] + [round(float(v), 4) for v in logit(X, (R >= b).astype(float))] for b in BARS]
    test = {b: np.zeros(len(G)) for b in (5, 15, 30)}
    for b in test:
        for s in YEARS: test[b][y == s] = 1 / (1 + np.exp(-X[y == s] @ logit(X[y != s], (R[y != s] >= b).astype(float))))
    print(f'{role}: said / real on seasons held out (n {len(G)})')
    for lo, hi in ((5, 10), (10, 15), (15, 20), (20, 30), (30, 40), (40, 200)):
        m = (D_ >= lo) & (D_ < hi)
        if m.sum() >= 20: print(f'   ${lo}-{hi} n{m.sum():4d}  bust {1 - test[5][m].mean():.0%}/{np.mean(R[m] < 5):.0%}  solid {test[15][m].mean():.0%}/{np.mean(R[m] >= 15):.0%}  star {test[30][m].mean():.0%}/{np.mean(R[m] >= 30):.0%}')
# Players back from a missed year, by name from MLB totals. A name two players share is left out.
back = {'H': [], 'P': []}
for t in 'HP':
    seasons = [actual(t, SEASON - k) for k in (1, 2, 3)]; names = defaultdict(set)
    for s in seasons:
        for i, x in s.items(): names[x['name']].add(i)
    for n, ids in names.items():
        if len(ids) > 1: continue
        i = next(iter(ids)); pv = [s[i]['v'] if i in s else 0 for s in seasons]; g = sum(s[i]['g'] for s in seasons if i in s); gs = sum(s[i]['gs'] for s in seasons if i in s) if t == 'P' else 0
        if missed('H' if t == 'H' else 'SP' if gs >= .5 * g else 'RP', pv): back[t].append(n)
print('back from a missed year:', {t: len(v) for t, v in back.items()})
if '--write' in sys.argv:
    json.dump(dict(season=SEASON, returning=RETURNING, fit=fit, back={t: sorted(v) for t, v in back.items()}), open('../data/outcome_chances.json', 'w', encoding='utf-8', newline='\n'), ensure_ascii=False, separators=(',', ':'))
    print('wrote data/outcome_chances.json')
