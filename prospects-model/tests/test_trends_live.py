import unittest

import trends_live_files as tlf
from psmodel import trends
from tests.test_trends import game


def days3():
    d = {}
    for day in ("2026-07-01", "2026-07-02", "2026-07-03"):
        r = trends.day_records(game())
        r["date"] = day
        d[day] = r
    return d


class LiveFiles(unittest.TestCase):
    def test_replay_season_equals_sum_of_days(self):
        d = days3()
        s = tlf.season_file(2026, d, "2026-07-02")
        self.assertEqual(s["through"], "2026-07-02")
        self.assertEqual(s["dates"], ["2026-07-01", "2026-07-02"])
        want = trends.sum_days(d, "2026-07-01", "2026-07-02")
        self.assertEqual(s["hitters"], want["hitters"])
        self.assertEqual(s["pitchers"], want["pitchers"])

    def test_day_file_carries_names(self):
        d = days3()
        f = tlf.day_file(d["2026-07-01"], {"1": "A Hitter", "9": "A Pitcher", "77": "Not Playing"})
        self.assertEqual(f["names"], {"1": "A Hitter", "9": "A Pitcher"})
        self.assertEqual(f["date"], "2026-07-01")

    def test_savant_windows_match_checkpoint_ranges(self):
        w = tlf.savant_ranges("2026-07-15", "2026-03-26")
        self.assertEqual(w["14"], {"window": ["2026-07-01", "2026-07-14"], "before": ["2026-03-26", "2026-06-30"]})
        self.assertEqual(w["30"], {"window": ["2026-06-15", "2026-07-14"], "before": ["2026-03-26", "2026-06-14"]})


if __name__ == "__main__":
    unittest.main()
