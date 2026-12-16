"""Attack-angle (swing path) and batting-stance rows for the trends test, 2024-2026.

Usage:  python trends_swing.py [--force] [--interval 10]
About 200 requests (per season: 8 checkpoints x 2 windows x {window, before-window}
x {swing path, stance}, plus the prior season's two boards), cached by psmodel/http.py,
so a stopped run resumes where it left off. Bat tracking reaches back to mid-2023, so
2023 serves as the prior season for 2024. Rows reuse each hitter's pre-level and
rest-of-season improvement from cache/trends/eval_<season>.json, like trends_bat.py.
Writes cache/trends/eval_swing_<season>.json.
"""
import argparse
import json
import os
import time

import trends_days
import trends_run
from psmodel import http, savant_bat, trends

SEASONS = [2024, 2025, 2026]


def swing_rows(season):
    days = trends_days.load_days(season)
    start = min(days)
    pd = trends_days.load_days(season - 1)
    p_sw, p_st = savant_bat.swing_stance_window(season - 1, min(pd), max(pd))
    with open(trends_run.eval_path(season), encoding="utf-8") as fh:
        hit = {(r["cp"], r["pid"]): r for r in json.load(fh) if r["role"] == "H"}
    metrics = {k: v for k, v in trends.METRICS.items() if v["role"] in ("A", "S")}
    rows = []
    for cp in trends_run.CHECKPOINTS:
        cp_date = f"{season}-{cp}"
        eve = trends._shift(cp_date, -1)
        for win in trends.WINDOWS:
            wstart = trends._shift(cp_date, -win)
            w_sw, w_st = savant_bat.swing_stance_window(season, wstart, eve)
            b_end = trends._shift(wstart, -1)
            b_sw, b_st = savant_bat.swing_stance_window(season, start, b_end) if b_end >= start else ({}, {})
            for name, spec in metrics.items():
                win_recs, prior, before = (w_sw, p_sw, b_sw) if spec["role"] == "A" else (w_st, p_st, b_st)
                for pid, wrec in win_recs.items():
                    p = hit.get((cp, pid))
                    if p is None:
                        continue
                    ch = trends.change(spec, wrec, trends.baseline(prior.get(pid), before.get(pid)))
                    if ch is None:
                        continue
                    rows.append({"season": season, "cp": cp, "pid": pid, "role": spec["role"], "metric": name,
                                 "win": win, "delta": ch["delta"], "z": ch["z"], "type": None,
                                 **{k: p[k] for k in ("pre", "pre_n", "imp", "imp2", "q", "nb")}})
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--interval", type=float, default=10.0)
    a = ap.parse_args()
    http.MIN_INTERVAL_S = a.interval
    for s in SEASONS:
        path = os.path.join(trends_days.OUT_DIR, f"eval_swing_{s}.json")
        if os.path.exists(path) and not a.force:
            print(f"{s}: done already")
            continue
        t0 = time.time()
        rows = swing_rows(s)
        with open(path + ".tmp", "w", encoding="utf-8") as fh:
            json.dump(rows, fh, separators=(",", ":"))
        os.replace(path + ".tmp", path)
        print(f"{s}: {len(rows)} swing/stance rows, {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
