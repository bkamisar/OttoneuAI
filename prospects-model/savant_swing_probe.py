"""Probe: attack angle (swing-path leaderboard) and batting stance by date range. 4-6 requests, 10 s apart.

Usage:  python savant_swing_probe.py
"""
import csv
import io

from psmodel import http

http.MIN_INTERVAL_S = 10
AA = ("https://baseballsavant.mlb.com/leaderboard/bat-tracking/swing-path-attack-angle?dateStart={start}"
      "&dateEnd={end}&gameType=Regular&minSwings=1&seasonStart={season}&seasonEnd={season}&type=batter&csv=true")
ST = ("https://baseballsavant.mlb.com/visuals/batting-stance?dateStart={start}&dateEnd={end}"
      "&gameType=Regular&minSwings=1&seasonStart={season}&seasonEnd={season}&type=batter&csv=true")


def show(label, url):
    try:
        t = http.fetch_text(url, ".csv")
    except Exception as e:      # noqa: BLE001
        print(label, "ERROR", e)
        return None
    if t.lstrip().startswith("<"):
        print(label, "HTML page, not CSV (", len(t), "chars )")
        return None
    r = list(csv.DictReader(io.StringIO(t.lstrip("﻿"))))
    print(label, len(r), "rows;", list(r[0].keys()) if r else t[:200])
    return r


def total(rows):
    for col in ("competitive_swings", "swings_competitive", "pitches", "n", "swings"):
        if rows and col in rows[0]:
            return col, sum(float(x[col] or 0) for x in rows)
    return None, None


for name, tpl in (("ATTACK ANGLE", AA), ("STANCE", ST)):
    a = show(name + " May 2025", tpl.format(season=2025, start="2025-05-01", end="2025-05-31"))
    if a:
        b = show(name + " Jul 2025", tpl.format(season=2025, start="2025-07-01", end="2025-07-31"))
        print(name, "May vs Jul totals:", total(a), total(b))
