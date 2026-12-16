"""Parity fixture for statcasttrends.js: Python's change/flag on real replay players.

Usage:  python trends_fixture.py   (reads data/statcast_replay + data/statcast_calibration.json; no network)
Writes audit/test/fixtures/statcast_parity.json: field lists, metric specs, and per case the
window record, baseline record, Python's change and its flag under each calibrated cut.
"""
import json
import os

import trends_days
from psmodel import trends

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
REPLAY = os.path.join(ROOT, "data", "statcast_replay")
OUT = os.path.join(ROOT, "audit", "test", "fixtures", "statcast_parity.json")


def _load(name):
    with open(os.path.join(REPLAY, name), encoding="utf-8") as fh:
        return json.load(fh)


def main():
    cal = json.load(open(os.path.join(ROOT, "data", "statcast_calibration.json"), encoding="utf-8"))["metrics"]
    man = _load("manifest.json")
    base_file, season, sav = _load("baseline_2026.json"), _load("season_2026.json"), _load("savant_2026.json")
    days = {d: _load(os.path.join("days", f"{d}.json")) for d in man["days"]}
    win = trends.sum_days(days, "0000", "9999")                      # the 30-day game-feed window
    all_days = trends_days.load_days(2026)
    before = trends.sum_days(all_days, "0000", trends._shift(man["days"][0], -1))
    cases = []
    pick = {"H": sorted(win["hitters"], key=lambda p: -win["hitters"][p]["v"][trends.H_FIELDS.index("bbe")])[:8],
            "P": sorted(win["pitchers"], key=lambda p: -win["pitchers"][p]["v"][trends.P_FIELDS.index("pitches")])[:8]}
    for role, group in (("H", "hitters"), ("P", "pitchers")):
        for pid in pick[role]:
            b = trends.baseline(base_file[group].get(pid), before[group].get(pid))
            for name, spec in trends.METRICS.items():
                if spec["role"] == role:
                    cases.append(_case(name, spec, pid, win[group][pid], b, cal))
    sw, sb = sav["windows"]["30"], sav["before"]["30"]
    for role, key in (("B", "bat"), ("A", "swing"), ("S", "stance")):
        ids = sorted(sw[key], key=lambda p: -sw[key][p]["v"][0])[:6]
        for pid in ids:
            b = trends.baseline(base_file["savant"][key].get(pid), sb[key].get(pid))
            for name, spec in trends.METRICS.items():
                if spec["role"] == role:
                    cases.append(_case(name, spec, pid, sw[key][pid], b, cal))
    fx = {"fields": {"H": trends.H_FIELDS, "P": trends.P_FIELDS, "FB": trends.FB_FIELDS, "B": trends.B_FIELDS,
                     "A": trends.A_FIELDS, "S": trends.S_FIELDS},
          "metrics": trends.METRICS, "cases": cases,
          "subtract": {"season": season["hitters"][pick["H"][0]], "window": win["hitters"][pick["H"][0]],
                       "before": before["hitters"][pick["H"][0]]},
          "subtract_p": {"season": season["pitchers"][pick["P"][0]], "window": win["pitchers"][pick["P"][0]],
                         "before": before["pitchers"][pick["P"][0]]}}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(fx, fh, separators=(",", ":"))
    print(f"{len(cases)} cases -> {OUT} ({os.path.getsize(OUT) / 1024:.0f} KB)")


def _case(name, spec, pid, w, b, cal):
    ch = trends.change(spec, w, b)
    flags = {}
    for d, c in cal.get(name, {}).items():
        if "cut" in c:
            flags[d] = {"cut": c["cut"], "flag": trends.flag(spec, ch, c["cut"])}
    return {"metric": name, "pid": pid, "w": w, "b": b, "change": ch, "flags": flags}


if __name__ == "__main__":
    main()
