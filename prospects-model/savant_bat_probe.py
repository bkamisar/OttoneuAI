"""Probe: can Baseball Savant give bat tracking and stance by date range? (6 requests, cached)

Usage:  python savant_bat_probe.py
Prints, per board: row count, columns, and whether two different date ranges return
different numbers (Savant has silently ignored parameters before).
"""
import csv
import io

from psmodel import http

BAT = ("https://baseballsavant.mlb.com/leaderboard/bat-tracking?attackZone=&batSide=&contactType=&count="
       "&dateStart={start}&dateEnd={end}&gameType=Regular&isHardHit=&minSwings=1&minGroupSwings=1"
       "&pitchHand=&pitchType=&seasonStart=&seasonEnd=&team=&type=batter&csv=true")
STANCE = "https://baseballsavant.mlb.com/leaderboard/batting-stance?year={year}&csv=true"
STANCE_RANGE = ("https://baseballsavant.mlb.com/leaderboard/batting-stance?year={year}"
                "&dateStart={start}&dateEnd={end}&csv=true")


def rows(url):
    try:
        text = http.fetch_text(url, ".csv")
    except Exception as e:      # noqa: BLE001 -- a probe reports, it doesn't crash
        return None, f"ERROR {e}"
    r = list(csv.DictReader(io.StringIO(text.lstrip("﻿"))))
    return r, f"{len(r)} rows; columns: {list(r[0].keys())[:25] if r else text[:200]!r}"


def compare(a, b, key_guess=("id", "player_id", "batter_id")):
    if not a or not b:
        return "cannot compare"
    k = next((c for c in key_guess if c in a[0]), None)
    if k is None:
        return f"no id column in {list(a[0])[:10]}"
    num = [c for c in a[0] if c != k and a[0][c].replace(".", "", 1).replace("-", "", 1).isdigit()]
    ia = {r[k]: r for r in a}
    same = diff = 0
    for r in b:
        o = ia.get(r[k])
        if o is None:
            continue
        if all(o[c] == r[c] for c in num):
            same += 1
        else:
            diff += 1
    return f"shared players: {same + diff}; identical {same}, different {diff} (numeric cols {num[:8]})"


def main():
    a, ma = rows(BAT.format(start="2025-05-01", end="2025-05-31"))
    b, mb = rows(BAT.format(start="2025-07-01", end="2025-07-31"))
    print("BAT May 2025:", ma)
    print("BAT Jul 2025:", mb)
    print("BAT ranges differ?", compare(a, b))
    c, mc = rows(BAT.format(start="2024-07-01", end="2024-07-31"))
    print("BAT Jul 2024:", mc)
    s, ms = rows(STANCE.format(year=2025))
    print("STANCE 2025:", ms)
    s1, m1 = rows(STANCE_RANGE.format(year=2025, start="2025-05-01", end="2025-05-31"))
    print("STANCE May 2025 (date params):", m1)
    print("STANCE range differs from season?", compare(s, s1))


if __name__ == "__main__":
    main()
