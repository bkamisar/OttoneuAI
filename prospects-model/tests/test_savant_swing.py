import unittest

from psmodel import savant_bat, trends

SWING = ('"id","name","side","avg_bat_speed","swing_tilt","attack_angle","attack_direction",'
         '"ideal_attack_angle_rate","avg_intercept_y_vs_plate","avg_intercept_y_vs_batter",'
         '"avg_batter_y_position","avg_batter_x_position","competitive_swings"\n'
         '"1","Switch, A","L","72","30","8","-2","0.4","10","30","28","20","80"\n'
         '"1","Switch, A","R","71","31","12","1","0.5","10","30","27","21","20"\n'
         '"2","Righty, B","R","74","33","15","3","0.6","10","30","26","22","100"\n')
STANCE = ('"id","name","bat_side","side","avg_batter_y_position","avg_batter_x_position","avg_foot_sep",'
          '"avg_stance_angle","avg_intercept_y_vs_batter","avg_intercept_y_vs_plate"\n'
          '"1","Switch, A","S","L","28","20","30","-5","30","10"\n'
          '"1","Switch, A","S","R","27","21","35","10","30","10"\n'
          '"2","Righty, B","R","R","26","22","25","-20","30","10"\n')


def val(rec, role, field):
    f = trends.A_FIELDS if role == "A" else trends.S_FIELDS
    return rec["v"][f.index(field)]


class SwingParse(unittest.TestCase):
    def test_swing_uses_main_side_and_sums(self):
        r, sides = savant_bat.parse_swing(SWING)
        self.assertEqual(sides, {"1": "L", "2": "R"})
        self.assertEqual(val(r["1"], "A", "sw"), 80)
        self.assertAlmostEqual(val(r["1"], "A", "aa_sum"), 8 * 80)
        self.assertAlmostEqual(val(r["2"], "A", "ideal_sum"), 0.6 * 100)

    def test_stance_weighted_by_swings_on_same_side(self):
        sw, sides = savant_bat.parse_swing(SWING)
        st = savant_bat.parse_stance(STANCE, sw, sides)
        self.assertEqual(val(st["1"], "S", "st_n"), 80)
        self.assertAlmostEqual(val(st["1"], "S", "foot_sum"), 30 * 80)
        self.assertAlmostEqual(val(st["2"], "S", "angle_sum"), -20 * 100)

    def test_stance_metrics_are_averages(self):
        sw, sides = savant_bat.parse_swing(SWING)
        st = savant_bat.parse_stance(STANCE, sw, sides)
        v, n, _ = trends.metric_value(trends.METRICS["s_foot_sep"], st["2"])
        self.assertEqual((v, n), (25.0, 100))
        v, n, _ = trends.metric_value(trends.METRICS["a_attack_angle"], sw["2"])
        self.assertEqual((v, n), (15.0, 100))
        v, n, _ = trends.metric_value(trends.METRICS["a_ideal_aa_pct"], sw["2"])
        self.assertAlmostEqual(v, 0.6)
        b = trends.baseline(st["2"], st["2"])
        self.assertEqual(trends.metric_value(trends.METRICS["s_foot_sep"], b)[1], 200)


if __name__ == "__main__":
    unittest.main()
