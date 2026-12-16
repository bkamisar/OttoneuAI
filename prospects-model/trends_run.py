"""Rolling Statcast trends: which skill changes hold up? (calibration against past seasons)

Usage:
    python trends_run.py [--force]          # rows for 2021-2026, then fit/holdout grid
    python trends_run.py --seasons 2027     # grade a live season's flags with the committed cuts

Phase 1 (checkpointed): cache/trends/eval_<season>.json, one row per player x metric
x window x checkpoint (8 checkpoints, May 1 - Aug 15). Phase 2: for each metric and
direction, pick window/z/min on 2021-2024 (most lift over matched controls with >= 30
flags per fit season), then score that one cell on 2025-2026. Never picked on holdout.
Writes cache/statcast_trends_report.txt and ../data/statcast_calibration.json.
Reads only cache/trends/days_<season>.json.gz (trends_days.py). No network.
"""
import argparse
import datetime
import json
import os
import statistics
import time

import trends_days
from psmodel import http, trends

FIT = [2021, 2022, 2023, 2024]
HOLD = [2025, 2026]
CHECKPOINTS = ["05-01", "05-15", "06-01", "06-15", "07-01", "07-15", "08-01", "08-15"]
Z_GRID = [1.5, 2.0, 2.5, 3.0]
MIN_MULT = [0.5, 1.0, 1.5]          # x the spread (sd) of that metric's changes in the fit seasons
MIX_MIN = [0.05, 0.10, 0.15]        # usage-share shift for a pitch-mix flag
MIN_FLAGS_PER_SEASON = 30
# Same evidence with a tenth of the flags (trends_pitch.py, 2026-12-15): show only the filtered signal.
SUPERSEDED = {"p_mix_shift": "p_mix_gain_good"}
BAT_FIT, BAT_HOLD = [2024], [2025, 2026]
SAVANT_ROLES = ("B", "A", "S")   # Savant bat tracking starts in 2024: thin, and reported as such
REPORT = os.path.join(http.CACHE_DIR, "statcast_trends_report.txt")
CALIB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "statcast_calibration.json")


def eval_path(season):
    return os.path.join(trends_days.OUT_DIR, f"eval_{season}.json")


def season_rows(season, force=False):
    path = eval_path(season)
    if os.path.exists(path) and not force:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    t0 = time.time()
    days = trends_days.load_days(season)
    prior = trends.sum_days(trends_days.load_days(season - 1), "0000", "9999")
    rows = []
    for cp in CHECKPOINTS:
        rows.extend(trends.checkpoint_rows(season, f"{season}-{cp}", days, prior))
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(rows, fh, separators=(",", ":"))
    os.replace(tmp, path)
    print(f"{season}: {len(rows)} rows, {time.time() - t0:.0f}s", flush=True)
    return rows


def _index(rows):
    out = {}
    for r in rows:
        out.setdefault((r["metric"], r["win"]), []).append(r)
    return out


def _cuts(name, fit_cell_rows):
    spec = trends.METRICS[name]
    if spec["kind"] in ("mix", "mixgood"):
        return [{"z": 0.0, "min": m} for m in MIX_MIN]
    deltas = [r["delta"] for r in fit_cell_rows]
    sd = statistics.pstdev(deltas) if len(deltas) > 1 else 0.0
    return [{"z": z, "min": round(m * sd, 6)} for z in Z_GRID for m in MIN_MULT]


def _directions(spec):
    return [1] if spec["kind"] in ("mix", "mixgood") else [1, -1]


def calibrate(fit_rows, hold_rows):
    fi, hi = _index(fit_rows), _index(hold_rows)
    out = {}
    for name, spec in trends.METRICS.items():
        out[name] = {}
        for sign in _directions(spec):
            best = None
            for win in trends.metric_windows(spec):
                cell = fi.get((name, win), [])
                for cut in _cuts(name, cell):
                    g = trends.grade(cell, name, win, cut, sign, boot=0)
                    n_fit = len(BAT_FIT) if spec["role"] in SAVANT_ROLES else len(FIT)
                    if g["n"] < MIN_FLAGS_PER_SEASON * n_fit or g["lift"] is None:
                        continue
                    # direction-neutral metrics (launch angle, mix) are judged by the size of the lift
                    expect = sign if spec["better"] != 0 else (1 if g["lift"] > 0 else -1)
                    score = expect * g["lift"]
                    if best is None or score > best[0]:
                        best = (score, win, cut, expect)
            key = "up" if sign == 1 else "down"
            if best is None:
                out[name][key] = {"role": spec["role"], "verdict": "drop", "reason": "too few flags"}
                continue
            _, win, cut, expect = best
            fit = trends.grade(fi[(name, win)], name, win, cut, sign, boot=1000)
            hold = trends.grade(hi.get((name, win), []), name, win, cut, sign, boot=0)
            v = trends.verdict(fit, hold, expect)
            src = hold if hold["n"] >= trends.HOLD_MIN_N else fit
            real = src["hit_rate"] if expect > 0 else 1 - src["hit_rate"]
            base = src["ctrl_hit_rate"] if expect > 0 else 1 - src["ctrl_hit_rate"]
            out[name][key] = {"role": spec["role"], "win": win, "cut": cut, "expect": expect,
                              "fit": fit, "hold": hold, "verdict": v,
                              "real_pct": round(real, 3), "base_pct": round(base, 3)}
    return out


def _fmt_lift(role, x):
    if x is None:
        return "    -"
    return f"{x:+.2f}" if role == "P" else f"{x:+.3f}"


def report(cal, n_fit, n_hold):
    lines = [f"Rolling Statcast trends: calibration {datetime.date.today().isoformat()}",
             f"fit {FIT[0]}-{FIT[-1]} ({n_fit} rows), holdout {HOLD[0]}-{HOLD[-1]} ({n_hold} rows)",
             "lift = flagged players' rest-of-season improvement minus matched unflagged players'",
             "  hitters: OPS (+ = better); pitchers: ERA drop in runs (+ = better)",
             "real% = share of flagged players who moved the flagged way (improved for 'up', declined for 'down'); base% = same for controls",
             ""]
    for role, title in (("H", "HITTERS"), ("B", "HITTERS: SAVANT BAT TRACKING (fit 2024, holdout 2025-26)"),
                        ("A", "HITTERS: SWING PATH / ATTACK ANGLE (fit 2024, holdout 2025-26)"),
                        ("S", "HITTERS: BATTING STANCE (fit 2024, holdout 2025-26)"), ("P", "PITCHERS")):
        lines.append(title)
        lines.append(f"{'metric':18} {'dir':4} {'win':>3} {'z':>4} {'min':>8}  {'fit n':>6} {'fit lift [95% CI]':>26}  "
                     f"{'hold n':>6} {'hold lift':>9}  {'real%':>5} {'base%':>5}  verdict")
        for name, dirs in cal.items():
            if trends.METRICS[name]["role"] != role:
                continue
            for key, c in dirs.items():
                if "fit" not in c:
                    lines.append(f"{name:18} {key:4}  -- {c['reason']}")
                    continue
                ci = c["fit"]["lift_ci"]
                ci_s = f"[{_fmt_lift(role, ci[0])}, {_fmt_lift(role, ci[1])}]" if ci else ""
                lines.append(f"{name:18} {key:4} {c['win']:>3} {c['cut']['z']:>4} {c['cut']['min']:>8.4g}  "
                             f"{c['fit']['n']:>6} {_fmt_lift(role, c['fit']['lift']):>9} {ci_s:>16}  "
                             f"{c['hold']['n']:>6} {_fmt_lift(role, c['hold']['lift']):>9}  "
                             f"{100 * c['real_pct']:>5.0f} {100 * c['base_pct']:>5.0f}  {c['verdict']}")
        lines.append("")
    return "\n".join(lines)


def _bat_rows(seasons):
    """Rows from trends_bat.py / trends_swing.py, if they have run (those metrics are then calibrated too)."""
    out = []
    for s in seasons:
        for kind in ("bat", "swing"):
            path = os.path.join(trends_days.OUT_DIR, f"eval_{kind}_{s}.json")
            if os.path.exists(path):
                with open(path, encoding="utf-8") as fh:
                    out.extend(json.load(fh))
    return out


def grade_live(seasons):
    with open(CALIB, encoding="utf-8") as fh:
        cal = json.load(fh)["metrics"]
    for s in seasons:
        idx = _index(season_rows(s, force=True))
        print(f"{s}: live grading with committed cuts")
        for name, dirs in cal.items():
            for key, c in dirs.items():
                if "cut" not in c:
                    continue
                g = trends.grade(idx.get((name, c["win"]), []), name, c["win"], c["cut"], 1 if key == "up" else -1, boot=0)
                print(f"  {name:18} {key:4} n={g['n']:>4} lift={g['lift']}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", type=int, nargs="+")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    if a.seasons:
        grade_live(a.seasons)
        return
    fit_rows = [r for s in FIT for r in season_rows(s, a.force)] + _bat_rows(BAT_FIT)
    hold_rows = [r for s in HOLD for r in season_rows(s, a.force)] + _bat_rows(BAT_HOLD)
    cal = calibrate(fit_rows, hold_rows)
    for old, new in SUPERSEDED.items():     # the board shows only "tested"; keep the old numbers for reference
        if cal.get(new, {}).get("up", {}).get("verdict") == "tested" and cal.get(old, {}).get("up", {}).get("verdict") == "tested":
            cal[old]["up"]["verdict"] = "superseded"
            cal[old]["up"]["by"] = new
    text = report(cal, len(fit_rows), len(hold_rows))
    with open(REPORT, "w", encoding="utf-8") as fh:
        fh.write(text)
    with open(CALIB, "w", encoding="utf-8") as fh:
        json.dump({"generated": datetime.date.today().isoformat(), "fit_seasons": FIT, "hold_seasons": HOLD,
                   "definition": "real = rest-of-season OPS (hitters) / ERA (pitchers) beats own pre-flag level, "
                                 "graded against matched unflagged players",
                   "metrics": cal}, fh, indent=1)
    print(text)


if __name__ == "__main__":
    main()
