"""Exploratory tests on the swing-path / stance data (no network; everything is cached):

1. Combo: hitters whose EV90 rose (calibrated cut) with vs without a swing-path or
   stance change in the same window. Does the change mark the gains that last?
2. Reversion (the Tatis 2026 pattern): a hitter whose stance had drifted away from
   his prior-season stance earlier this season and has moved back toward it in the
   window, vs one drifting further away. Graded like every other flag: rest-of-season
   OPS change against unflagged hitters in the same stratum.

Pooled 2024-2026 (only seasons with stance data), so there is no holdout: read
results as leads, not verdicts. Usage:  python trends_combo.py
"""
import json
import os
import random

import trends_days
import trends_run
from psmodel import savant_bat, trends

CAL = json.load(open(trends_run.CALIB, encoding="utf-8"))["metrics"]
SEASONS = [2024, 2025, 2026]
# stance-reversion thresholds: how far it had drifted (away) and how far it came back
REV = {"s_stance_angle": (10.0, 7.0), "s_foot_sep": (3.0, 2.0), "a_attack_angle": (3.0, 2.0)}


def load(kind, s):
    p = os.path.join(trends_days.OUT_DIR, f"eval_{kind}_{s}.json") if kind else trends_run.eval_path(s)
    return json.load(open(p, encoding="utf-8"))


def summarize(label, pairs, seed=0):
    if not pairs:
        print(f"  {label:58} n=0")
        return
    d = [r["imp"] - c for r, c in pairs]
    lift = sum(d) / len(d)
    hit = sum(r["imp"] > 0 for r, _ in pairs) / len(pairs)
    by = {}
    for (r, c), x in zip(pairs, d):
        by.setdefault((r["season"], r["pid"]), []).append(x)
    g = list(by.values()); rng = random.Random(seed); st = []
    for _ in range(1000):
        f = [x for k in (g[rng.randrange(len(g))] for _ in g) for x in k]
        st.append(sum(f) / len(f))
    st.sort()
    print(f"  {label:58} n={len(pairs):4}  lift {lift:+.3f} OPS [{st[25]:+.3f}, {st[974]:+.3f}]  improved {100 * hit:.0f}%")


def controls(rows, flagged_keys):
    pool = [r for r in rows if (r["season"], r["cp"], r["pid"], r["win"]) not in flagged_keys]
    by = {}
    for r in pool:
        by.setdefault((r["season"], r["cp"], r["win"], r["q"], r["nb"]), []).append(r["imp"])
    return {k: sum(v) / len(v) for k, v in by.items()}


def pair(flagged, ctrl):
    out = []
    for r in flagged:
        c = ctrl.get((r["season"], r["cp"], r["win"], r["q"], r["nb"]))
        if c is not None:
            out.append((r, c))
    return out


def combo():
    c90 = CAL["h_ev90"]["up"]
    ev = [r for s in SEASONS for r in load(None, s) if r["metric"] == "h_ev90" and r["win"] == c90["win"]]
    sw = [r for s in SEASONS for r in load("swing", s) if r["win"] == c90["win"]]
    changed = {}
    for r in sw:
        cut = CAL[r["metric"]]["up" if r["delta"] > 0 else "down"].get("cut")
        if cut and abs(r["delta"]) >= cut["min"]:
            changed.setdefault((r["season"], r["cp"], r["pid"], r["win"]), set()).add(r["metric"])
    up = [r for r in ev if trends.flag(trends.METRICS["h_ev90"], r, c90["cut"]) == 1]
    keys = {(r["season"], r["cp"], r["pid"], r["win"]) for r in up}
    ctrl = controls(ev, keys)
    k = lambda r: (r["season"], r["cp"], r["pid"], r["win"])
    print(f"1. EV90 up ({c90['win']}-day window, cut {c90['cut']}) with vs without a swing/stance change, 2024-26")
    summarize("EV90 up, any swing/stance change", pair([r for r in up if k(r) in changed], ctrl))
    summarize("EV90 up, no swing/stance change", pair([r for r in up if k(r) not in changed], ctrl))
    for m in ("a_attack_angle", "s_stance_angle", "s_foot_sep"):
        summarize(f"EV90 up + {m} change", pair([r for r in up if m in changed.get(k(r), ())], ctrl))
    allh = [r for r in ev]
    ctrl_all = controls(allh, set(changed))
    summarize("swing/stance change, EV90 NOT up", pair([r for r in allh if k(r) in changed and k(r) not in keys], ctrl_all))


def reversion():
    print("\n2. Stance reversion (drifted from last year's stance, now moving back) vs further drift, 2024-26")
    for metric, (away_min, back_min) in REV.items():
        role = trends.METRICS[metric]["role"]
        spec = trends.METRICS[metric]
        rev, drift, allrows = [], [], []
        for s in SEASONS:
            hit = {(r["cp"], r["pid"]): r for r in load(None, s) if r["role"] == "H" and r["metric"] == "h_ev"}
            days = trends_days.load_days(s)
            start = min(days)
            pdays = trends_days.load_days(s - 1)
            p_sw, p_st = savant_bat.swing_stance_window(s - 1, min(pdays), max(pdays))
            prior = p_sw if role == "A" else p_st
            for cp in trends_run.CHECKPOINTS:
                cp_date = f"{s}-{cp}"
                for win in trends.WINDOWS:
                    wstart = trends._shift(cp_date, -win)
                    w_sw, w_st = savant_bat.swing_stance_window(s, wstart, trends._shift(cp_date, -1))
                    b_end = trends._shift(wstart, -1)
                    if b_end < start:
                        continue
                    b_sw, b_st = savant_bat.swing_stance_window(s, start, b_end)
                    W, B = (w_sw, b_sw) if role == "A" else (w_st, b_st)
                    for pid, wrec in W.items():
                        h = hit.get((cp, pid))
                        if h is None or pid not in prior or pid not in B:
                            continue
                        vp, np_, _ = trends.metric_value(spec, prior[pid])
                        vb, nb, _ = trends.metric_value(spec, B[pid])
                        vw, nw, _ = trends.metric_value(spec, wrec)
                        if min(np_, nb) < 100 or nw < 50:
                            continue
                        row = dict(h, win=win)
                        allrows.append(row)
                        away, back = abs(vb - vp), abs(vw - vp)
                        if away >= away_min and back <= away - back_min:
                            rev.append(row)
                        elif back >= away + back_min and back >= away_min:
                            drift.append(row)
        keys = {(r["season"], r["cp"], r["pid"], r["win"]) for r in rev + drift}
        ctrl = controls(allrows, keys)
        summarize(f"{metric}: moved back toward last year's", pair(rev, ctrl))
        summarize(f"{metric}: drifted further from last year's", pair(drift, ctrl))


if __name__ == "__main__":
    combo()
    reversion()
