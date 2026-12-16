"""Baseball Savant bat tracking (2024+) by date range, as summable records.

The bat-tracking leaderboard honors dateStart/dateEnd only when seasonStart and
seasonEnd are also set (savant_bat_probe.py, 2026-12-15). Rows become sums over
competitive swings (average x swings) so windows and baselines add like the
game-feed records in trends.py. Guard: two different ranges in one season must
not come back byte-identical when they don't overlap (Savant has silently ignored
parameters before); overlapping ones may, since 2024 has no bat tracking before April.
"""
import csv
import hashlib
import io

from . import http
from .trends import B_FIELDS

URL = ("https://baseballsavant.mlb.com/leaderboard/bat-tracking?dateStart={start}&dateEnd={end}"
       "&gameType=Regular&minSwings=1&minGroupSwings=1&seasonStart={season}&seasonEnd={season}"
       "&type=batter&csv=true")
_COLS = ["id", "swings_competitive", "avg_bat_speed", "swing_length", "hard_swing_rate",
         "squared_up_per_swing", "blast_per_swing"]


def bat_url(season, start, end):
    return URL.format(season=season, start=start, end=end)


def _f(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return 0.0


def parse_bat(text):
    """{player_id: {"v": B_FIELDS sums}} from one bat-tracking CSV."""
    rows = list(csv.DictReader(io.StringIO(text.lstrip("﻿"))))
    if rows:
        http.require_keys(rows, _COLS, "savant bat tracking")
    out = {}
    for r in rows:
        n = _f(r["swings_competitive"])
        if n <= 0:
            continue
        vals = {"swings": n, "bs_sum": _f(r["avg_bat_speed"]) * n, "sl_sum": _f(r["swing_length"]) * n,
                "hard_sw": _f(r["hard_swing_rate"]) * n, "sq_up": _f(r["squared_up_per_swing"]) * n,
                "blast": _f(r["blast_per_swing"]) * n}
        out[str(r["id"])] = {"v": [vals[f] for f in B_FIELDS]}
    return out


def bat_window(season, start, end, _seen=None):
    text = http.fetch_text(bat_url(season, start, end), ".csv")
    if _seen is not None:
        d = hashlib.sha256(text.encode("utf-8")).hexdigest()
        key = (season, d)
        prev = _seen.get(key)
        disjoint = prev is not None and (end < prev[0] or start > prev[1])
        # nested/overlapping ranges can match legitimately (no bat tracking before April 2024)
        if prev is not None and disjoint and text.count("\n") > 1:
            raise http.DataError(f"Savant bat tracking {season} {start}..{end} identical to {_seen[key]} "
                                 f"-- date range ignored?")
        _seen.setdefault(key, (start, end))
    return parse_bat(text)
