"""Live-format files for the Hot board's Statcast trends (same layout the Apps Script jobs write).

Usage:
    python trends_live_files.py --baseline 2027                 # data/statcast/baseline_2027.json from 2026
    python trends_live_files.py --replay 2026-07-15 --out ../data/statcast_replay

Files (under the out folder):
    baseline_<season>.json  prior full season per player (game feed + Savant bat/swing/stance) + names
    days/<date>.json        one day record + names (the last 30 days)
    season_<season>.json    season-to-date sums through the day before as-of, with "dates"
    savant_<season>.json    Savant 14/30-day windows and the season-to-date before each window
The page builds windows from the day files and gets "before" as season minus window.
Savant requests go through the cache at 10 s intervals (a replay of a checkpoint date is fully cached).
"""
import argparse
import json
import os

import trends_days
from psmodel import http, pbp, savant_bat, trends, tracking

HERE = os.path.dirname(os.path.abspath(__file__))
LIVE_DIR = os.path.join(HERE, "..", "data", "statcast")


def season_file(season, days, through):
    dates = sorted(d for d in days if d <= through)
    s = trends.sum_days(days, "0000", through)
    return {"season": season, "through": through, "dates": dates, "hitters": s["hitters"], "pitchers": s["pitchers"]}


def day_file(rec, names):
    ids = set(rec["hitters"]) | set(rec["pitchers"])
    return {**rec, "names": {k: v for k, v in names.items() if k in ids}}


def savant_ranges(asof, season_start):
    eve = trends._shift(asof, -1)
    out = {}
    for win in trends.WINDOWS:
        ws = trends._shift(asof, -win)
        out[str(win)] = {"window": [ws, eve], "before": [season_start, trends._shift(ws, -1)]}
    return out


def _savant(season, start, end):
    sw, st = savant_bat.swing_stance_window(season, start, end)
    return {"bat": savant_bat.bat_window(season, start, end), "swing": sw, "stance": st}


def savant_file(season, asof, season_start):
    out = {"season": season, "asof": asof, "windows": {}, "before": {}}
    for win, r in savant_ranges(asof, season_start).items():
        out["windows"][win] = {"range": r["window"], **_savant(season, *r["window"])}
        out["before"][win] = {"range": r["before"], **_savant(season, *r["before"])}
    return out


def names_for(season, dates):
    """{id: full name} from the cached game feeds on these dates."""
    want, names = set(dates), {}
    for pk in tracking.season_games(season, 1):
        g = pbp.load_game(season, 1, pk)
        if ((g.get("gameData") or {}).get("datetime") or {}).get("officialDate") not in want:
            continue
        for p in ((g.get("gameData") or {}).get("players") or {}).values():
            names[str(p.get("id"))] = p.get("fullName")
    return names


def baseline_file(prior_season):
    days = trends_days.load_days(prior_season)
    tot = trends.sum_days(days, "0000", "9999")
    return {"season": prior_season + 1, "from": prior_season, "hitters": tot["hitters"], "pitchers": tot["pitchers"],
            "savant": _savant(prior_season, min(days), max(days)), "names": names_for(prior_season, list(days))}


def _write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, separators=(",", ":"))
    print(f"wrote {os.path.relpath(path)} ({os.path.getsize(path) / 1024:.0f} KB)")


def replay(asof, out):
    season = int(asof[:4])
    days = trends_days.load_days(season)
    eve = trends._shift(asof, -1)
    last30 = [d for d in days if trends._shift(asof, -30) <= d <= eve]
    names = names_for(season, last30)
    _write(os.path.join(out, f"baseline_{season}.json"), baseline_file(season - 1))
    _write(os.path.join(out, f"season_{season}.json"), season_file(season, days, eve))
    for d in last30:
        _write(os.path.join(out, "days", f"{d}.json"), day_file(days[d], names))
    _write(os.path.join(out, f"savant_{season}.json"), savant_file(season, asof, min(days)))
    _write(os.path.join(out, "manifest.json"), {"season": season, "asof": asof, "days": last30})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--baseline", type=int)
    ap.add_argument("--replay")
    ap.add_argument("--out", default=LIVE_DIR)
    ap.add_argument("--interval", type=float, default=10.0)
    a = ap.parse_args()
    http.MIN_INTERVAL_S = a.interval
    if a.baseline:
        _write(os.path.join(a.out, f"baseline_{a.baseline}.json"), baseline_file(a.baseline - 1))
    if a.replay:
        replay(a.replay, a.out)


if __name__ == "__main__":
    main()
