import unittest

from psmodel import trends


def pitch(code, zone, ptype="FF", speed=95.0, spin=2300.0, ivb=16.0, ext=6.5, hb=5.0, **hit):
    e = {"isPitch": True, "details": {"code": code, "type": {"code": ptype}},
         "pitchData": {"zone": zone, "startSpeed": speed, "extension": ext,
                       "breaks": {"spinRate": spin, "breakVerticalInduced": ivb, "breakHorizontal": hb}}}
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
        self.assertEqual(h(r, 1, "air_bbe"), 1)          # fly ball / line drive exit velo
        self.assertEqual(h(r, 1, "air_ev_sum"), 101.0)
        self.assertEqual(h(r, 1, "air_ev_sq"), 101.0 ** 2)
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
        # contact allowed (luck gap): the 101-mph barrel off pitcher 9
        self.assertEqual(p(r, 9, "bip_a"), 1)
        self.assertEqual(p(r, 9, "hard_a"), 1)
        self.assertEqual(p(r, 9, "barrels_a"), 1)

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


def hrec(**kw):
    v = [0] * len(trends.H_FIELDS)
    for k, x in kw.items():
        if k != "evs":
            v[trends.H_FIELDS.index(k)] = x
    return {"v": v, "evs": kw.get("evs", [])}


def prec(fb=None, mix=None, **kw):
    v = [0] * len(trends.P_FIELDS)
    for k, x in kw.items():
        v[trends.P_FIELDS.index(k)] = x
    return {"v": v, "fb": fb or {}, "mix": mix or {}}


def fbvec(speeds):
    out = [0] * len(trends.FB_FIELDS)
    out[0] = len(speeds)
    out[1] = sum(speeds)
    out[2] = sum(s * s for s in speeds)
    return out


class Signal(unittest.TestCase):
    def test_rate_change_z(self):
        m = trends.METRICS["h_whiff_pct"]
        ch = trends.change(m, hrec(whiffs=30, swings=50), hrec(whiffs=40, swings=100))
        self.assertAlmostEqual(ch["delta"], 0.2, places=12)
        self.assertAlmostEqual(ch["z"], 0.2 / (0.24 * (1 / 50 + 1 / 100)) ** 0.5, places=9)
        self.assertEqual((ch["n_w"], ch["n_b"]), (50, 100))

    def test_sd_change_launch_angle_spread(self):
        m = {"role": "H", "kind": "sd", "n": "bbe", "sum": "la_sum", "sq": "la_sq", "better": -1, "base_min": 50}
        # window: 50 balls, sd 20 (mean 10); baseline: 100 balls, sd 30 (mean 10)
        w = hrec(bbe=50, la_sum=500, la_sq=50 * (100 + 400))
        b = hrec(bbe=100, la_sum=1000, la_sq=100 * (100 + 900))
        ch = trends.change(m, w, b)
        self.assertAlmostEqual(ch["delta"], -10.0, places=9)
        self.assertAlmostEqual(ch["z"], -10.0 / (30 * ((1 / 50 + 1 / 100) / 2) ** 0.5), places=9)
        self.assertEqual(trends.flag(m, ch, {"z": 1.0, "min": 5.0}), 1)    # tighter = better

    def test_mean_change_uses_baseline_sd(self):
        m = trends.METRICS["p_fb_speed"]
        base = prec(fb={"FF": fbvec([94.0, 96.0] * 30)}, mix={"FF": 60}, pitches=60)
        win = prec(fb={"FF": fbvec([97.0] * 30)}, mix={"FF": 30}, pitches=30)
        ch = trends.change(m, win, base)
        self.assertAlmostEqual(ch["delta"], 2.0, places=9)
        self.assertAlmostEqual(ch["z"], 2.0 / (1.0 * (1 / 30 + 1 / 60) ** 0.5), places=9)

    def test_ev90_quantile_and_se(self):
        m = trends.METRICS["h_ev90"]
        base_evs = [float(x) for x in range(80, 110)] * 2      # 60 balls
        win_evs = [float(x) for x in range(85, 115)]            # 30 balls
        val, n, sd = trends.metric_value(m, hrec(bbe=30, evs=win_evs))
        self.assertAlmostEqual(val, 85 + 0.9 * 29, places=9)    # linear interpolation at 0.9*(n-1)
        ch = trends.change(m, hrec(bbe=30, evs=win_evs), hrec(bbe=60, evs=base_evs))
        spread = trends._quantile(base_evs, 0.95) - trends._quantile(base_evs, 0.85)
        self.assertAlmostEqual(ch["z"], ch["delta"] / (3.0 * spread * (1 / 30 + 1 / 60) ** 0.5), places=9)

    def test_no_flag_without_baseline(self):
        m = trends.METRICS["h_hard_pct"]
        self.assertIsNone(trends.change(m, hrec(hard=20, bbe=40), hrec(hard=3, bbe=10)))

    def test_position_player_pitching_not_flagged(self):
        m = trends.METRICS["p_fb_speed"]
        base = prec(fb={"FF": fbvec([70.0] * 30)}, mix={"FF": 30}, pitches=30)
        win = prec(fb={"FF": fbvec([75.0] * 30)}, mix={"FF": 30}, pitches=30)
        self.assertIsNone(trends.change(m, win, base))

    def test_flag_respects_min_and_direction(self):
        m = trends.METRICS["h_whiff_pct"]
        cut = {"z": 2.0, "min": 0.02}
        self.assertEqual(trends.flag(m, {"delta": -0.05, "z": -3.0}, cut), 1)
        self.assertEqual(trends.flag(m, {"delta": 0.05, "z": 3.0}, cut), -1)
        self.assertEqual(trends.flag(m, {"delta": -0.005, "z": -3.0}, cut), 0)
        self.assertEqual(trends.flag(m, None, cut), 0)
        la = trends.METRICS["h_la"]
        self.assertEqual(trends.flag(la, {"delta": -4.0, "z": -3.0}, {"z": 2.0, "min": 2.0}), -1)

    def test_mix_shift(self):
        m = trends.METRICS["p_mix_shift"]
        base = prec(mix={"FF": 150, "SL": 50}, pitches=200)
        win = prec(mix={"FF": 60, "SL": 20, "ST": 20}, pitches=100)
        ch = trends.change(m, win, base)
        self.assertAlmostEqual(ch["delta"], 0.20, places=9)
        self.assertEqual(ch["type"], "ST")
        self.assertEqual(trends.flag(m, ch, {"z": 0, "min": 0.10}), 1)

    def test_sum_days_inclusive(self):
        d = {"2025-06-01": trends.day_records(game()), "2025-06-02": trends.day_records(game()),
             "2025-06-03": trends.day_records(game())}
        for day in ("2025-06-02", "2025-06-03"):
            d[day]["date"] = day
        s = trends.sum_days(d, "2025-06-02", "2025-06-03")
        self.assertEqual(s["hitters"]["1"]["v"][trends.H_FIELDS.index("bbe")], 2)
        self.assertEqual(trends.sum_days(d, "2025-07-01", "2025-07-02"), {"hitters": {}, "pitchers": {}})

    def test_baseline_adds_prior_and_season(self):
        b = trends.baseline(hrec(bbe=40, hard=10, evs=[90.0]), hrec(bbe=20, hard=5, evs=[95.0]))
        self.assertEqual(b["v"][trends.H_FIELDS.index("bbe")], 60)
        self.assertEqual(b["evs"], [90.0, 95.0])
        self.assertEqual(trends.baseline(None, hrec(bbe=20))["v"][trends.H_FIELDS.index("bbe")], 20)
        self.assertIsNone(trends.baseline(None, None))


class Evaluation(unittest.TestCase):
    def test_outcome_formulas(self):
        o = trends.outcome("H", hrec(pa=10, ab=8, h=4, d2=1, d3=0, hr=1, bb=1, hbp=1, sf=0))
        self.assertAlmostEqual(o["ops"], 6 / 10 + (4 + 1 + 3) / 8, places=12)
        self.assertAlmostEqual(o["hr_rate"], 0.1, places=12)
        o = trends.outcome("P", prec(bf=40, outs=27, er=3, h=8, bb=2, k=10))
        self.assertAlmostEqual(o["era"], 3.0, places=12)
        self.assertAlmostEqual(o["whip"], 10 / 9, places=12)
        self.assertAlmostEqual(o["k_pct"], 0.25, places=12)

    def _row(self, imp, flagged_z, q=0, nb=0, role="H", pid="1", season=2022, cp="06-01"):
        return {"season": season, "cp": cp, "pid": pid, "role": role, "metric": "h_hard_pct", "win": 30,
                "delta": 0.1 if flagged_z > 0 else 0.0, "z": flagged_z, "q": q, "nb": nb, "imp": imp, "imp2": 0.0}

    def test_controls_same_stratum(self):
        flagged = [self._row(0.04, 3.0)]
        pool = [self._row(0.01, 0.0), self._row(0.03, 0.0),            # same stratum -> mean 0.02
                self._row(0.50, 0.0, q=4), self._row(0.50, 0.0, role="P"), self._row(0.50, 0.0, nb=2),
                self._row(0.50, 0.0, cp="07-01")]
        ctrl = trends.match_controls(flagged, pool)
        self.assertAlmostEqual(ctrl[0]["imp"], 0.02, places=12)
        self.assertAlmostEqual(ctrl[0]["hit"], 1.0, places=12)
        self.assertIsNone(trends.match_controls([self._row(0.04, 3.0, q=3)], pool)[0])

    def test_grade_lift_against_controls(self):
        rows = [self._row(0.040, 3.0, pid=str(i)) for i in range(4)] + \
               [self._row(0.010, 0.0, pid=str(10 + i)) for i in range(4)]
        g = trends.grade(rows, "h_hard_pct", 30, {"z": 2.0, "min": 0.05}, 1, boot=0)
        self.assertEqual(g["n"], 4)
        self.assertAlmostEqual(g["lift"], 0.030, places=12)
        self.assertAlmostEqual(g["hit_rate"], 1.0)
        self.assertAlmostEqual(g["ctrl_hit_rate"], 1.0)

    def test_verdict_rules(self):
        fit = {"n": 500, "lift": 0.02, "lift_ci": [0.005, 0.035]}
        self.assertEqual(trends.verdict(fit, {"n": 60, "lift": 0.01}, 1), "tested")
        self.assertEqual(trends.verdict(fit, {"n": 30, "lift": 0.01}, 1), "weak")
        self.assertEqual(trends.verdict(fit, {"n": 60, "lift": 0.005}, 1), "weak")   # kept under a third of the fit lift
        self.assertEqual(trends.verdict(fit, {"n": 60, "lift": -0.01}, 1), "weak")
        self.assertEqual(trends.verdict({"n": 500, "lift": 0.02, "lift_ci": [-0.01, 0.05]}, {"n": 60, "lift": 0.01}, 1), "weak")
        self.assertEqual(trends.verdict({"n": 500, "lift": -0.02, "lift_ci": [-0.03, -0.01]}, {"n": 60, "lift": 0.01}, 1), "drop")
        self.assertEqual(trends.verdict({"n": 500, "lift": -0.02, "lift_ci": [-0.03, -0.01]}, {"n": 60, "lift": -0.01}, -1), "tested")

    def test_no_lookahead(self):
        days = {}
        for i, d in enumerate(["2025-05-01", "2025-05-10", "2025-05-20", "2025-06-10"]):
            r = trends.day_records(game())
            r["date"] = d
            days[d] = r
        prior = trends.sum_days(days, "2025-05-01", "2025-05-20")    # stand-in prior season
        prior["hitters"]["1"]["v"][trends.H_FIELDS.index("hard")] = 1   # 1 of 3 hard: a non-degenerate base rate
        ms = {"h_hard_pct": dict(trends.METRICS["h_hard_pct"], base_min=1)}
        a = trends.checkpoint_rows(2025, "2025-06-01", days, prior, grade_min=False, metrics=ms)
        self.assertTrue(a)
        boom = trends.day_records(game())
        boom["hitters"]["1"]["v"][trends.H_FIELDS.index("hard")] += 50
        days["2025-06-01"] = boom   # the checkpoint day itself must not leak in
        b = trends.checkpoint_rows(2025, "2025-06-01", days, prior, grade_min=False, metrics=ms)
        strip = lambda rows: sorted((r["pid"], r["metric"], r["win"], r["delta"], r["z"]) for r in rows)
        self.assertEqual(strip(a), strip(b))

    def test_metric_own_windows(self):
        self.assertEqual(trends.metric_windows(trends.METRICS["p_fb_speed7"]), (7,))
        self.assertEqual(trends.metric_windows(trends.METRICS["p_fb_speed"]), trends.WINDOWS)
        self.assertEqual(trends.metric_windows(trends.METRICS["p_fb_speed7"], (14, 30)), ())
        self.assertEqual(trends.metric_windows(trends.METRICS["p_fb_speed"], (7,)), (7,))
        days = {}
        for d in ["2025-05-01", "2025-05-10", "2025-05-20", "2025-05-28", "2025-06-10"]:
            r = trends.day_records(game())
            r["date"] = d
            days[d] = r
        prior = trends.sum_days(days, "2025-05-01", "2025-05-20")
        prior["hitters"]["1"]["v"][trends.H_FIELDS.index("hard")] = 1
        hp = dict(trends.METRICS["h_hard_pct"], base_min=1)
        ms = {"h_hard_pct": hp, "h_hard7": dict(hp, windows=(7,))}
        rows = trends.checkpoint_rows(2025, "2025-06-01", days, prior, grade_min=False, metrics=ms)
        wins = {m: sorted({r["win"] for r in rows if r["metric"] == m}) for m in ms}
        self.assertEqual(wins, {"h_hard_pct": [14, 30], "h_hard7": [7]})


if __name__ == "__main__":
    unittest.main()


class PitchTypeTests(unittest.TestCase):
    """Secondary-pitch spin and the good-pitch mix gain (tested in trends_pitch.py, 2026-12-15)."""

    def test_pitch_type_block_counts_spin_swings_whiffs(self):
        g = {"gameData": {"datetime": {"officialDate": "2025-05-01"}},
             "liveData": {"plays": {"allPlays": [play(1, 9, [
                 pitch("S", 5, "SL", speed=86.0, spin=2500.0), pitch("F", 5, "SL", speed=86.0, spin=2600.0),
                 pitch("B", 12, "SL", speed=86.0, spin=None), pitch("C", 5, "FF")])]}}}
        pt = trends.day_records(g)["pitchers"]["9"]["pt"]
        self.assertEqual(pt["SL"], [2, 5100.0, 2500.0 ** 2 + 2600.0 ** 2, 2, 1])   # spinless pitch skipped
        self.assertEqual(pt["FF"], [1, 2300.0, 2300.0 ** 2, 0, 0])

    @staticmethod
    def _rec(pt):
        return {"v": [0] * len(trends.P_FIELDS), "fb": {}, "mix": {}, "pt": pt}

    def test_secondary_spin_change_uses_baselines_main_secondary(self):
        sl = lambda n, m: [n, n * m, n * (m * m + 100.0 ** 2), 0, 0]      # mean m, sd 100
        base = self._rec({"FF": sl(900, 2300.0), "SL": sl(300, 2400.0), "CH": sl(150, 1700.0)})
        win = self._rec({"FF": sl(300, 2300.0), "SL": sl(100, 2550.0)})
        ch = trends.change(trends.METRICS["p2_spin"], win, base)
        self.assertEqual(ch["type"], "SL")
        self.assertAlmostEqual(ch["delta"], 150.0)
        self.assertAlmostEqual(ch["z"], 150.0 / (100.0 * (1 / 100 + 1 / 300) ** 0.5))
        self.assertEqual(trends.flag(trends.METRICS["p2_spin"], ch, {"z": 3.0, "min": 76.15}), 1)

    def test_mix_gain_counts_only_a_good_pitch(self):
        lw = trends.LEAGUE_WHIFF["SL"]
        def rec(ff, sl, sl_sw, sl_wh):
            return self._rec({"FF": [ff, 0, 0, 0, 0], "SL": [sl, 0, 0, sl_sw, sl_wh]})
        base, spec = rec(300, 100, 50, int(50 * lw) + 10), trends.METRICS["p_mix_gain_good"]
        good = trends.change(spec, rec(100, 100, 40, int(40 * lw) + 10), base)   # SL 25% -> 50%, whiffs above league
        self.assertEqual(good["type"], "SL")
        self.assertAlmostEqual(good["delta"], 0.25)
        bad = trends.change(spec, rec(100, 100, 40, 0), rec(300, 100, 50, 0))   # same gain, no whiffs
        self.assertEqual(bad["delta"], 0.0)
        lose = trends.change(spec, rec(200, 0, 0, 0), base)                       # biggest shift is a loss
        self.assertEqual(lose["delta"], 0.0)
        self.assertEqual(trends.flag(spec, good, {"z": 0.0, "min": 0.15}), 1)
