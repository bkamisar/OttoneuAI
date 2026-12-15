"""Player-day Statcast records for each cached MLB season (rolling-trends test input).

Usage:  python trends_days.py [--seasons 2020 ... 2026] [--force]
Writes cache/trends/days_<season>.json.gz; a season whose file exists is skipped
unless --force. Reads only the local game-feed cache. No network.
"""
import argparse
import gzip
import json
import os
import time

from psmodel import http, trends

OUT_DIR = os.path.join(http.CACHE_DIR, "trends")


def days_path(season):
    return os.path.join(OUT_DIR, f"days_{season}.json.gz")


def load_days(season):
    with gzip.open(days_path(season), "rt", encoding="utf-8") as fh:
        return json.load(fh)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", type=int, nargs="+", default=list(range(2020, 2027)))
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    os.makedirs(OUT_DIR, exist_ok=True)
    for s in a.seasons:
        path = days_path(s)
        if os.path.exists(path) and not a.force:
            print(f"{s}: done already ({path})")
            continue
        t0 = time.time()
        days = trends.season_days(s)
        tmp = path + ".tmp"
        with gzip.open(tmp, "wt", encoding="utf-8") as fh:
            json.dump(days, fh, separators=(",", ":"))
        os.replace(tmp, path)
        hit = {pid for d in days.values() for pid in d["hitters"]}
        pit = {pid for d in days.values() for pid in d["pitchers"]}
        print(f"{s}: {len(trends.tracking.season_games(s, 1))} games, {len(days)} dates, "
              f"{len(hit)} hitters, {len(pit)} pitchers, {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
