import unittest
from unittest import mock

from psmodel import http, savant_bat, trends

CSV = ('﻿"id","name","swings_competitive","percent_swings_competitive","contact","avg_bat_speed",'
       '"hard_swing_rate","squared_up_per_bat_contact","squared_up_per_swing","blast_per_bat_contact",'
       '"blast_per_swing","swing_length","swords","batter_run_value","whiffs","whiff_per_swing",'
       '"batted_ball_events","batted_ball_event_per_swing"\n'
       '"665833","Cruz, Oneil","100","0.9","70","75.5","0.5","0.3","0.25","0.2","0.15","7.5","1","2","30","0.3","40","0.4"\n')


def brec(swings, bs, hard=0.0, sl=7.0):
    v = [0.0] * len(savant_bat.B_FIELDS)
    v[savant_bat.B_FIELDS.index("swings")] = swings
    v[savant_bat.B_FIELDS.index("bs_sum")] = bs * swings
    v[savant_bat.B_FIELDS.index("sl_sum")] = sl * swings
    v[savant_bat.B_FIELDS.index("hard_sw")] = hard * swings
    return {"v": v}


class Parse(unittest.TestCase):
    def test_parse_maps_columns_to_sums(self):
        r = savant_bat.parse_bat(CSV)["665833"]["v"]
        f = savant_bat.B_FIELDS
        self.assertEqual(r[f.index("swings")], 100)
        self.assertAlmostEqual(r[f.index("bs_sum")], 7550.0)
        self.assertAlmostEqual(r[f.index("sl_sum")], 750.0)
        self.assertAlmostEqual(r[f.index("hard_sw")], 50.0)
        self.assertAlmostEqual(r[f.index("sq_up")], 25.0)
        self.assertAlmostEqual(r[f.index("blast")], 15.0)

    def test_ignored_date_param_raises(self):
        seen = {}
        with mock.patch.object(http, "fetch_text", return_value=CSV):
            savant_bat.bat_window(2025, "2025-05-01", "2025-05-31", seen)
            with self.assertRaises(http.DataError):
                savant_bat.bat_window(2025, "2025-07-01", "2025-07-31", seen)

    def test_nested_ranges_may_match(self):
        seen = {}   # 2024 has no bat tracking before April, so Mar 20-Apr 30 == Apr 1-30 legitimately
        with mock.patch.object(http, "fetch_text", return_value=CSV):
            savant_bat.bat_window(2024, "2024-04-01", "2024-04-30", seen)
            savant_bat.bat_window(2024, "2024-03-20", "2024-04-30", seen)

    def test_url_carries_season_and_dates(self):
        u = savant_bat.bat_url(2025, "2025-05-01", "2025-05-31")
        for part in ("dateStart=2025-05-01", "dateEnd=2025-05-31", "seasonStart=2025", "seasonEnd=2025",
                     "minSwings=1", "csv=true"):
            self.assertIn(part, u)


class BatMetrics(unittest.TestCase):
    def test_bat_speed_change_and_flag_without_z(self):
        m = trends.METRICS["b_bat_speed"]
        ch = trends.change(m, brec(60, 74.0), brec(300, 72.0))
        self.assertAlmostEqual(ch["delta"], 2.0)
        self.assertIsNone(ch["z"])
        self.assertEqual(trends.flag(m, ch, {"z": 0, "min": 1.5}), 1)
        self.assertEqual(trends.flag(m, {"delta": -2.0, "z": None}, {"z": 0, "min": 1.5}), -1)
        self.assertEqual(trends.flag(m, {"delta": 1.0, "z": None}, {"z": 0, "min": 1.5}), 0)

    def test_bat_needs_swings(self):
        m = trends.METRICS["b_bat_speed"]
        self.assertIsNone(trends.change(m, brec(60, 74.0), brec(50, 72.0)))
        self.assertIsNone(trends.change(m, brec(20, 74.0), brec(300, 72.0)))

    def test_hard_swing_rate_is_a_rate(self):
        m = trends.METRICS["b_hard_swing_pct"]
        ch = trends.change(m, brec(100, 74.0, hard=0.6), brec(300, 72.0, hard=0.4))
        self.assertAlmostEqual(ch["delta"], 0.2)
        self.assertIsNotNone(ch["z"])

    def test_baseline_adds_bat_records(self):
        b = trends.baseline(brec(100, 70.0), brec(100, 74.0))
        val, n, _ = trends.metric_value(trends.METRICS["b_bat_speed"], b)
        self.assertEqual(n, 200)
        self.assertAlmostEqual(val, 72.0)


if __name__ == "__main__":
    unittest.main()
