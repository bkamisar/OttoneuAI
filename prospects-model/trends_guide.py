"""Write docs/statcast-signals-guide.md from data/statcast_calibration.json.

Plain-English guide to every rolling Statcast signal we graded: what it is, whether a
change has historically carried into rest-of-season results, and how the Hot board shows it.
Rerun after any regrade (trends_run.py).  Usage: python trends_guide.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAL = ROOT / "data" / "statcast_calibration.json"
OUT = ROOT / "docs" / "statcast-signals-guide.md"

NAMES = {
    "h_ev": "Average exit velocity", "h_ev90": "EV90 (90th-pct exit velo)",
    "h_la": "Average launch angle", "h_hard_pct": "Hard-hit% (95+ mph)",
    "h_barrel_pct": "Barrel%", "h_sweet_pct": "Sweet-spot% (LA 8-32)",
    "h_pulled_air_pct": "Pulled air-ball%", "h_chase_pct": "Chase%",
    "h_whiff_pct": "Whiff%", "h_zcontact_pct": "Zone contact%", "h_air_ev": "Fly-ball / line-drive exit velo",
    "p_fb_speed": "Fastball velocity", "p_fb_speed7": "Fastball velocity (7-day read)", "p_fb_spin": "Fastball spin",
    "p_fb_ivb": "Fastball induced vertical break", "p_fb_ext": "Extension",
    "p_whiff_pct": "Whiff%", "p_csw_pct": "CSW% (called + swinging strikes)",
    "p_zone_pct": "Zone%", "p_chase_pct": "Chase% induced",
    "p_mix_shift": "Pitch-mix shift (any pitch)", "p2_spin": "Main secondary pitch spin",
    "p_mix_gain_good": "Throwing more of a whiff pitch",
    "b_bat_speed": "Bat speed", "b_swing_length": "Swing length",
    "b_hard_swing_pct": "Hard-swing% (75+ mph swings)", "b_squared_up_pct": "Squared-up%",
    "b_blast_pct": "Blast%", "a_attack_angle": "Attack angle",
    "a_attack_direction": "Attack direction", "a_swing_tilt": "Swing tilt",
    "a_ideal_aa_pct": "Ideal attack-angle%", "s_foot_sep": "Stance: foot separation",
    "s_stance_angle": "Stance angle", "s_depth": "Stance: depth in box",
    "s_off_plate": "Stance: distance off plate",
}
GROUPS = [
    ("Hitters - batted ball and plate discipline (game feeds, 2021-26)", "h_"),
    ("Hitters - bat tracking (Savant, fit 2024, holdout 2025-26)", "b_"),
    ("Hitters - swing path (Savant)", "a_"),
    ("Hitters - stance (Savant)", "s_"),
    ("Pitchers (game feeds, 2021-26)", "p"),
]
SHOWN = {"tested": "Always (▲/▼)", "weak": "Toggle (▴/▾)",
         "drop": "Never", "superseded": "Never (replaced)"}


def _lift(x, pitcher):
    return f"{x:+.2f}" if pitcher else f"{x:+.3f}".replace("0.", ".")


def _row(name, d, r):
    p = name.startswith("p")
    f, h = r.get("fit") or {}, r.get("hold") or {}
    ci = f.get("lift_ci")
    ci_s = f" [{_lift(ci[0], p)} to {_lift(ci[1], p)}]" if ci else ""
    shown = SHOWN.get(r["verdict"], r["verdict"])
    if r["verdict"] == "weak" and name[0] in "as":
        shown = "Toggle, only with results (△/▽)"
    arrow = "up" if d == "up" else "down"
    real = f"{r['real_pct']:.0%} vs {r['base_pct']:.0%}" if r.get("real_pct") is not None else ""
    return (f"| {NAMES.get(name, name)} | {arrow} | {r['win']}d | **{r['verdict']}** | "
            f"{_lift(f.get('lift', 0), p)}{ci_s} ({f.get('n', 0)}) | "
            f"{_lift(h.get('lift', 0), p)} ({h.get('n', 0)}) | {real} | {shown} |")


def build(cal):
    m = cal["metrics"]
    counts = {}
    for v in m.values():
        for r in v.values():
            if isinstance(r, dict) and "verdict" in r:
                counts[r["verdict"]] = counts.get(r["verdict"], 0) + 1
    L = [
        "# Statcast signals: what we tested and what held up",
        "",
        f"Generated {cal['generated']} from `data/statcast_calibration.json` by "
        "`prospects-model/trends_guide.py`. Rerun after any regrade. Method: MODEL.md §10.",
        "",
        "## How to read this",
        "",
        "- **The question.** A player's 14- or 30-day number moved well away from his own baseline "
        "(last season plus this season before the window). Did his *rest-of-season* results follow?",
        "- **Lift** = rest-of-season change vs matched players who weren't flagged (same season, date, "
        "starting level, sample size). Hitters: OPS points (+.030 = 30 points of OPS). "
        "Pitchers: ERA runs saved (+0.54 = ERA half a run lower). Down signals should show negative "
        "hitter lift / negative pitcher lift.",
        f"- **Fit** = {cal['fit_seasons'][0]}-{cal['fit_seasons'][-1]}, where the window and cut were "
        f"chosen; brackets are the 95% range. **Holdout** = {cal['hold_seasons'][0]}-"
        f"{cal['hold_seasons'][-1]}, never used to choose. (n) = flags.",
        "- **Followed through** = share of flagged players whose results moved the predicted way, vs "
        "the matched controls (holdout years when 40+ flags, else fit years). It can disagree with "
        "the lift, which also counts how far results moved.",
        "- **Verdicts.** *tested*: the fit range excludes zero AND the holdout keeps at least 1/3 of "
        "the fit lift with 40+ flags. *weak*: right direction in the fit years but misses that bar. "
        "*drop*: wrong direction even in the fit years. *superseded*: replaced by a sharper version.",
        "",
        "Counts: " + ", ".join(f"{k} {v}" for k, v in sorted(counts.items())) + ".",
        "",
        "## Bottom line",
        "",
        "- **Real and worth acting on:** EV90 up (biggest, most stable hitter signal), hard-swing% up, "
        "bat speed up; fastball velocity up and a jump in a whiff pitch for pitchers; CSW% down as a "
        "pitcher warning.",
        "- **Real but small:** hard-hit% up (+17 OPS points in the fit years, +7 in holdout), avg EV, "
        "LA down, barrel% down, whiff% down.",
        "- **Did not hold up:** barrel% up (strong in 2021-24, gone in 2025-26), squared-up%, chase, "
        "zone contact, fastball spin/IVB/extension, pitcher whiff% up, every swing-path and stance "
        "metric on its own.",
        "",
    ]
    for title, pre in GROUPS:
        L += [f"## {title}", "",
              "| Signal | Dir | Window | Verdict | Fit lift [range] (n) | Holdout lift (n) "
              "| Followed through | On the Hot board |",
              "|---|---|---|---|---|---|---|---|"]
        for name, v in m.items():
            if not name.startswith(pre) or (pre == "p" and not name.startswith(("p_", "p2"))):
                continue
            for d in ("up", "down"):
                if d in v and isinstance(v[d], dict) and "verdict" in v[d]:
                    L.append(_row(name, d, v[d]))
        L.append("")
    L += [
        "## Tested outside this file",
        "",
        "- **Early evidence** (`data/statcast_early.json`, shown by default as ↺/★; 2027 is its first "
        "true holdout):",
        "  - Stance angle back toward last season's (drifted 10°+, came back 7°+): +.054 OPS, n 100, "
        "66% improved vs 50%. +.092 when last season's OPS beat this season's by .050+. "
        "Drifting further away: −.024.",
        "  - EV90 up together with a stance change: +.059 OPS, n 42.",
        "- **Pitcher extras** (`trends_pitch.py`, 2026-12-15): secondary-pitch velocity, vertical "
        "and horizontal movement, secondary whiff%, and release height/side (arm slot) all came "
        "back weak or wrong-way. Not built.",
        "- **Earlier flags** (`trends_early.py`, 2026-12-16; report in "
        "`prospects-model/cache/statcast_early_report.txt`):",
        "  - *7-day window.* Fastball velocity up passes at 7 days and is now on the board as its own "
        "signal ('velo (7d)', in the pitcher table above); it steps aside when the 30-day velo flag fires. "
        "Nothing else passes. Hitter batted-ball metrics can't be read at 7 days at all: a week is "
        "~15-20 batted balls, under the 25 the window needs, which is the noise floor working as "
        "intended. For hitters, 14 days is the earliest read.",
        "  - *Hot and backed* (top 20% of 14-day results vs own level, matched on hotness): a hot hitter "
        "with a tested skill-up flag beat other hot hitters by +.022 OPS (2021-24) / +.017 (2025-26); "
        "hot with a skill-down flag trailed by −.020 / −.024. Same direction and size in both periods, "
        "but only ~135 / 60 such hitters, so the range touches zero: **weak**, not proven. Pitchers "
        "and 7-day hot streaks were too thin to read.",
        "  - *Leads: hot plus a near-miss* (`trends_early.py --near`, report "
        "`cache/statcast_leads_report.txt`): hot hitters whose EV, EV90 or hard-hit% moved the right way "
        "past half the tested bar did no better than equally hot hitters with no move: +.018 / +.005 OPS "
        "(158 / 87 hitters); at three-quarters of the bar, +.006 / +.006. Pitchers came out the wrong way. "
        "**No signal: not built.** A near-miss adds nothing over the hot streak itself.",
        "- **Expert-article hypotheses** (`trends_hyp.py`, 2026-12-23; report "
        "`prospects-model/cache/statcast_hyp_report.txt`). Sources: Dynasty Dugout Statcast 101 "
        "(exit velocity; barrels and launch angle) and Pitcher List's Out% review.",
        "  - **Luck gap: the strongest result we have.** Season-to-date OPS vs an expected OPS built "
        "from skill inputs (contact quality, xBA, walk, whiff and ball-in-play rates; R² .62). Hitters "
        ".120+ below expected beat hitters with the same OPS by +.054 / +.039 the rest of the way "
        "(buy low); .120+ above expected trailed by −.075 / −.071 (sell high). Pitchers 1.5+ runs of "
        "ERA worse than expected: +1.05 / +1.12 ERA better afterwards; 1.5+ better than expected: "
        "−0.67 / −0.58. All four **tested**. Pitcher List's 'lucky outs' share alone: weak.",
        "    - Still tested when controls are also matched on last season's level (hitters +.050 / +.027 "
        "buy, −.065 / −.058 sell), so it is mostly new information, not 'good players having a bad year'.",
        "    - **On the board as Buy low / Sell high** (`data/statcast_luck.json`, refit on stats the daily "
        "job collects, no xBA): hitters 120 OPS points under skills → +.055 / +.029; 100 over → −.060 / "
        "−.045; pitchers 2 runs of ERA over skills → +1.69 / +1.53; 1 run under → −0.71 / −0.51. "
        "Minimum 100 PA / 30 IP season to date.",
        "  - **Fly-ball / line-drive exit velo** (the Dynasty Dugout idea): tested both ways and now a "
        "live signal ('fly-ball EV' in the hitter table above).",
        "  - **Barrels per PA:** weak. **Launch-angle tightness:** nothing.",
        "  - **Graded on HR rate instead of OPS:** EV90 up +0.42 / +0.53 HR per 100 PA (71% vs 52%), "
        "fly-ball EV up +0.26 / +0.26, hard-swing% up +0.58 / +0.52, hard-hit% up +0.19 / +0.18 — all "
        "tested. Barrel% up +0.21 / +0.20 but weak (range touches 0): **EV90 beats barrel rate for "
        "home runs** on the same data. For pitcher strikeouts (K% points): velo up +2.0 / +2.0, "
        "whiff% up +2.0 / +0.9, CSW% up +1.1 / +1.2 — all tested, though their ERA verdicts were weaker. "
        "About 70 cells were graded here, so expect a few chance passes (e.g. stance foot separation "
        "for HR).",
        "",
    ]
    return "\n".join(L)


if __name__ == "__main__":
    OUT.write_text(build(json.loads(CAL.read_text(encoding="utf-8"))), encoding="utf-8")
    print("wrote", OUT)
