"""Parity fixture for statcasttrends.js stLuckFeatures: Python's luck_features on real replay players.
Usage:  python trends_luck_fixture.py   (reads data/statcast_replay/season_2026.json; no network)
Writes audit/test/fixtures/statcast_luck_parity.json.
"""
import json
import os

from psmodel import trends

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SEASON = os.path.join(ROOT, "data", "statcast_replay", "season_2026.json")
OUT = os.path.join(ROOT, "audit", "test", "fixtures", "statcast_luck_parity.json")


def main():
    with open(SEASON, encoding="utf-8") as fh:
        season = json.load(fh)
    cases = []
    for role, g in (("H", "hitters"), ("P", "pitchers")):
        have, none = [], []
        for pid in sorted(season[g]):
            rec = {"v": season[g][pid]["v"], "evs": season[g][pid].get("evs", [])}
            x = trends.luck_features(role, rec)
            (have if x is not None else none).append({"id": pid, "role": role, "rec": rec, "x": x})
        cases += have[:15] + none[:2]
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"names": trends.LUCK_FEATURES, "cases": cases}, fh, separators=(",", ":"))
    print(f"{len(cases)} cases -> {OUT}")


if __name__ == "__main__":
    main()
