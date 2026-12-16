"""Bat-tracking rows for the trends test: Savant windows at each checkpoint, 2024-2026.

Usage:  python trends_bat.py [--force] [--interval 10]
About 98 requests (per season: 8 checkpoints x 2 windows x {window, before-window},
plus the prior full season), cached by psmodel/http.py, so a stopped run resumes
where it left off. Rows reuse each hitter's pre-level and rest-of-season improvement
from cache/trends/eval_<season>.json (trends_run.py phase 1), so bat flags are graded
on exactly the same outcome as the game-feed flags.
Writes cache/trends/eval_bat_<season>.json.
"""
import argparse
import json
import os
import time

import trends_days
import trends_run
from psmodel import http, savant_bat, trends

SEASONS = [2024, 2025, 2026]


def bat_rows(season, seen):
    days = trends_days.load_days(season)
    start, end = min(days), max(days)
    prior = {}
    if season - 1 >= 2024:
        pd = trends_days.load_days(season - 1)
        prior = savant_bat.bat_window(season - 1, min(pd), max(pd), seen)
    with open(trends_run.eval_path(season), encoding="utf-8") as fh:
        hit = {(r["cp"], r["pid"]): r for r in json.load(fh) if r["role"] == "H"}
    bat_metrics = {k: v for k, v in trends.METRICS.items() if v["role"] == "B"}
    rows = []
    for cp in trends_run.CHECKPOINTS:
        cp_date = f"{season}-{cp}"
        eve = trends._shift(cp_date, -1)
        for win in trends.WINDOWS:
            wstart = trends._shift(cp_date, -win)
            window = savant_bat.bat_window(season, wstart, eve, seen)
            b_end = trends._shift(wstart, -1)
            before = savant_bat.bat_window(season, start, b_end, seen) if b_end >= start else {}
            for pid, wrec in window.items():
                p = hit.get((cp, pid))
                if p is None:
                    continue
                base = trends.baseline(prior.get(pid), before.get(pid))
                for name, spec in bat_metrics.items():
                    ch = trends.change(spec, wrec, base)
                    if ch is None:
                        continue
                    rows.append({"season": season, "cp": cp, "pid": pid, "role": "B", "metric": name, "win": win,
                                 "delta": ch["delta"], "z": ch["z"], "type": None,
                                 **{k: p[k] for k in ("pre", "pre_n", "imp", "imp2", "q", "nb")}})
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--interval", type=float, default=10.0)
    a = ap.parse_args()
    http.MIN_INTERVAL_S = a.interval
    seen = {}
    for s in SEASONS:
        path = os.path.join(trends_days.OUT_DIR, f"eval_bat_{s}.json")
        if os.path.exists(path) and not a.force:
            print(f"{s}: done already")
            continue
        t0 = time.time()
        rows = bat_rows(s, seen)
        with open(path + ".tmp", "w", encoding="utf-8") as fh:
            json.dump(rows, fh, separators=(",", ":"))
        os.replace(path + ".tmp", path)
        print(f"{s}: {len(rows)} bat rows, {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
