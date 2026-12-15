import unittest

from psmodel import trends


def pitch(code, zone, ptype="FF", speed=95.0, spin=2300.0, ivb=16.0, ext=6.5, **hit):
    e = {"isPitch": True, "details": {"code": code, "type": {"code": ptype}},
         "pitchData": {"zone": zone, "startSpeed": speed, "extension": ext,
                       "breaks": {"spinRate": spin, "breakVerticalInduced": ivb}}}
    if hit:
        e["hitData"] = {"launchSpeed": hit["ev"], "launchAngle": hit["la"], "trajectory": hit["traj"],
                        "coordinates": {"coordX": hit["x"], "coordY": hit["y"]}}
    return e


def play(batter, pitcher, events, side="R"):
    return {"matchup": {"batter": {"id": batter}, "pitcher": {"id": pitcher},
                        "batSide": {"code": side}, "pitchHand": {"code": "R"}},
            "playEvents": events}


def game():
    plays = [
        # batter 1: ball out of zone (no swing), chase whiff (SL), in-zone barrel pulled fly ball
        play(1, 9, [pitch("B", 13), pitch("S", 14, ptype="SL", speed=85.0),
                    pitch("X", 5, speed=97.0, ev=101.0, la=27.0, traj="fly_ball", x=60.0, y=80.0)]),
        # batter 2: called strike in zone
        play(2, 9, [pitch("C", 2)]),
    ]
    box = {"teams": {
        "home": {"players": {"ID1": {"person": {"id": 1}, "stats": {"batting": {
            "plateAppearances": 1, "atBats": 1, "hits": 1, "doubles": 0, "triples": 0, "homeRuns": 1,
            "baseOnBalls": 0, "hitByPitch": 0, "sacFlies": 0}, "pitching": {}}},
            "ID2": {"person": {"id": 2}, "stats": {"batting": {
                "plateAppearances": 1, "atBats": 0, "hits": 0, "doubles": 0, "triples": 0, "homeRuns": 0,
                "baseOnBalls": 1, "hitByPitch": 0, "sacFlies": 0}, "pitching": {}}}}},
        "away": {"players": {"ID9": {"person": {"id": 9}, "stats": {"batting": {}, "pitching": {
            "battersFaced": 2, "outs": 0, "earnedRuns": 1, "hits": 1, "baseOnBalls": 1,
            "hitByPitch": 0, "strikeOuts": 0}}}}}}}
    return {"gameData": {"datetime": {"officialDate": "2025-06-01"}},
            "liveData": {"plays": {"allPlays": plays}, "boxscore": box}}


def h(rec, pid, field):
    return rec["hitters"][str(pid)]["v"][trends.H_FIELDS.index(field)]


def p(rec, pid, field):
    return rec["pitchers"][str(pid)]["v"][trends.P_FIELDS.index(field)]


class DayRecords(unittest.TestCase):
    def test_hitter_counts(self):
        r = trends.day_records(game())
        self.assertEqual(r["date"], "2025-06-01")
        self.assertEqual(h(r, 1, "pitches"), 3)
        self.assertEqual(h(r, 1, "swings"), 2)
        self.assertEqual(h(r, 1, "whiffs"), 1)
        self.assertEqual(h(r, 1, "ooz"), 2)
        self.assertEqual(h(r, 1, "chases"), 1)
        self.assertEqual(h(r, 1, "zswings"), 1)
        self.assertEqual(h(r, 1, "zcontact"), 1)
        self.assertEqual(h(r, 1, "bbe"), 1)
        self.assertEqual(h(r, 1, "ev_sum"), 101.0)
        self.assertEqual(h(r, 1, "ev_sq"), 101.0 ** 2)
        self.assertEqual(h(r, 1, "hard"), 1)
        self.assertEqual(h(r, 1, "barrels"), 1)
        self.assertEqual(h(r, 1, "sweet"), 1.0)
        self.assertEqual(h(r, 1, "pulled_air"), 1)
        self.assertEqual(r["hitters"]["1"]["evs"], [101.0])
        self.assertEqual(h(r, 2, "zone"), 1)
        self.assertEqual(h(r, 2, "swings"), 0)

    def test_pitcher_fb_by_type(self):
        r = trends.day_records(game())
        pr = r["pitchers"]["9"]
        self.assertEqual(pr["mix"], {"FF": 3, "SL": 1})
        self.assertEqual(pr["fb"]["FF"][0:3], [3, 95.0 + 97.0 + 95.0, 95.0 ** 2 + 97.0 ** 2 + 95.0 ** 2])
        self.assertNotIn("SL", pr["fb"])
        self.assertEqual(p(r, 9, "pitches"), 4)
        self.assertEqual(p(r, 9, "called"), 1)
        self.assertEqual(p(r, 9, "whiffs"), 1)
        self.assertEqual(p(r, 9, "chases"), 1)

    def test_foul_tip_is_whiff(self):
        g = game()
        g["liveData"]["plays"]["allPlays"].append(play(3, 9, [pitch("T", 5)]))
        r = trends.day_records(g)
        self.assertEqual(h(r, 3, "whiffs"), 1)
        self.assertEqual(h(r, 3, "zcontact"), 0)
        self.assertEqual(p(r, 9, "whiffs"), 2)

    def test_box_outcomes(self):
        r = trends.day_records(game())
        self.assertEqual(h(r, 1, "hr"), 1)
        self.assertEqual(h(r, 2, "bb"), 1)
        self.assertEqual(h(r, 1, "pa"), 1)
        self.assertEqual(p(r, 9, "er"), 1)
        self.assertEqual(p(r, 9, "outs"), 0)
        self.assertEqual(p(r, 9, "bf"), 2)

    def test_doubleheader_adds(self):
        r = trends.day_records(game())
        m = trends.merge_day(r, trends.day_records(game()))
        self.assertEqual(h(m, 1, "bbe"), 2)
        self.assertEqual(m["hitters"]["1"]["evs"], [101.0, 101.0])
        self.assertEqual(m["pitchers"]["9"]["mix"], {"FF": 6, "SL": 2})
        self.assertEqual(m["pitchers"]["9"]["fb"]["FF"][0], 6)
        self.assertEqual(p(m, 9, "er"), 2)
        self.assertEqual(h(r, 1, "bbe"), 1)   # inputs not mutated


class SeasonDays(unittest.TestCase):
    def test_season_days_merges_by_date(self):
        from unittest import mock
        g = game()
        with mock.patch.object(trends.tracking, "season_games", return_value=[1, 2]), \
             mock.patch.object(trends.pbp, "load_game", return_value=g):
            days = trends.season_days(2025)
        self.assertEqual(list(days), ["2025-06-01"])
        self.assertEqual(h(days["2025-06-01"], 1, "bbe"), 2)


if __name__ == "__main__":
    unittest.main()
