"""Parity fixtures for scripts/statcastdaily.gs (no network; cached data only).

Writes audit/test/fixtures/game_feed_min.json (one real 2025 game trimmed to 25 plays,
full boxscore kept), its Python day_records, and savant_min.json (header + 6 rows of
each cached Savant board with Python's parse output).
Usage:  python trends_gas_fixtures.py
"""
import json
import os

from psmodel import http, pbp, savant_bat, trends, tracking

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "audit", "test", "fixtures")


def main():
    pk = tracking.season_games(2025, 1)[100]
    g = pbp.load_game(2025, 1, pk)
    plays = g["liveData"]["plays"]["allPlays"][:25]
    box = {"teams": {side: {"players": {k: {"person": {"id": p["person"]["id"]},
                                             "stats": {"batting": p.get("stats", {}).get("batting", {}),
                                                       "pitching": p.get("stats", {}).get("pitching", {})}}
                                         for k, p in t["players"].items()}}
                     for side, t in g["liveData"]["boxscore"]["teams"].items()}}
    mini = {"gameData": {"datetime": {"officialDate": g["gameData"]["datetime"]["officialDate"]},
                         "status": g["gameData"].get("status"),
                         "players": {k: {"id": p["id"], "fullName": p["fullName"]} for k, p in g["gameData"]["players"].items()}},
            "liveData": {"plays": {"allPlays": plays}, "boxscore": box}}
    with open(os.path.join(OUT, "game_feed_min.json"), "w", encoding="utf-8") as fh:
        json.dump(mini, fh, separators=(",", ":"))
    with open(os.path.join(OUT, "game_feed_min.expected.json"), "w", encoding="utf-8") as fh:
        json.dump(trends.day_records(mini), fh, separators=(",", ":"))
    a, b = "2025-07-01", "2025-07-31"
    texts = {"bat": http.fetch_text(savant_bat.bat_url(2025, a, b), ".csv"),
             "swing": http.fetch_text(savant_bat.SWING_URL.format(season=2025, start=a, end=b), ".csv"),
             "stance": http.fetch_text(savant_bat.STANCE_URL.format(season=2025, start=a, end=b), ".csv")}
    trim = {k: "\n".join(v.lstrip("\ufeff").splitlines()[:7]) + "\n" for k, v in texts.items()}
    sw, sides = savant_bat.parse_swing(trim["swing"])
    st_lines = texts["stance"].lstrip("﻿").splitlines()      # stance rows for the same players
    trim["stance"] = "\n".join([st_lines[0]] + [ln for ln in st_lines[1:]
                                                if ln.split(",")[0].strip('"') in sides]) + "\n"
    exp = {"bat": savant_bat.parse_bat(trim["bat"]), "swing": sw, "sides": sides,
           "stance": savant_bat.parse_stance(trim["stance"], sw, sides)}
    with open(os.path.join(OUT, "savant_min.json"), "w", encoding="utf-8") as fh:
        json.dump({"text": trim, "expected": exp}, fh, separators=(",", ":"))
    print("fixtures written:", pk, {k: len(v) for k, v in exp.items()})


if __name__ == "__main__":
    main()
