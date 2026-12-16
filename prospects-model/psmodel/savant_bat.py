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
from .trends import A_FIELDS, B_FIELDS, S_FIELDS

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


SWING_URL = ("https://baseballsavant.mlb.com/leaderboard/bat-tracking/swing-path-attack-angle?dateStart={start}"
             "&dateEnd={end}&gameType=Regular&minSwings=1&seasonStart={season}&seasonEnd={season}&type=batter&csv=true")
STANCE_URL = ("https://baseballsavant.mlb.com/visuals/batting-stance?dateStart={start}&dateEnd={end}"
              "&gameType=Regular&minSwings=1&seasonStart={season}&seasonEnd={season}&type=batter&csv=true")


def _csv_rows(text):
    return list(csv.DictReader(io.StringIO(text.lstrip("\ufeff"))))


def parse_swing(text):
    """({player_id: {"v": A_FIELDS sums}}, {player_id: side}). A switch hitter keeps only
    the side he swung from most in this range, so a shifting platoon mix can't fake a
    change in his swing."""
    best = {}
    for r in _csv_rows(text):
        n = _f(r.get("competitive_swings"))
        if n > 0 and n > best.get(r["id"], (0, None))[0]:
            best[r["id"]] = (n, r)
    recs, sides = {}, {}
    for pid, (n, r) in best.items():
        vals = {"sw": n, "aa_sum": _f(r["attack_angle"]) * n, "adir_sum": _f(r["attack_direction"]) * n,
                "tilt_sum": _f(r["swing_tilt"]) * n, "ideal_sum": _f(r["ideal_attack_angle_rate"]) * n}
        recs[str(pid)] = {"v": [vals[f] for f in A_FIELDS]}
        sides[str(pid)] = r["side"]
    return recs, sides


def parse_stance(text, swing_recs, sides):
    """{player_id: {"v": S_FIELDS sums}}: the stance board has no counts, so each player's
    averages are weighted by his competitive swings (same range, same side) from the
    swing-path board. Players missing there are skipped."""
    out = {}
    for r in _csv_rows(text):
        pid = str(r["id"])
        if pid not in swing_recs or sides.get(pid) != r.get("side"):
            continue
        n = swing_recs[pid]["v"][A_FIELDS.index("sw")]
        vals = {"st_n": n, "foot_sum": _f(r["avg_foot_sep"]) * n, "angle_sum": _f(r["avg_stance_angle"]) * n,
                "depth_sum": _f(r["avg_batter_y_position"]) * n, "off_sum": _f(r["avg_batter_x_position"]) * n}
        out[pid] = {"v": [vals[f] for f in S_FIELDS]}
    return out


def swing_stance_window(season, start, end):
    """(swing-path records, stance records) for one date range: 2 requests, cached."""
    sw, sides = parse_swing(http.fetch_text(SWING_URL.format(season=season, start=start, end=end), ".csv"))
    st = parse_stance(http.fetch_text(STANCE_URL.format(season=season, start=start, end=end), ".csv"), sw, sides)
    return sw, st
