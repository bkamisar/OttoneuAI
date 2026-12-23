# Statcast signals: what we tested and what held up

Generated 2026-12-23 from `data/statcast_calibration.json` by `prospects-model/trends_guide.py`. Rerun after any regrade. Method: MODEL.md §10.

## How to read this

- **The question.** A player's 14- or 30-day number moved well away from his own baseline (last season plus this season before the window). Did his *rest-of-season* results follow?
- **Lift** = rest-of-season change vs matched players who weren't flagged (same season, date, starting level, sample size). Hitters: OPS points (+.030 = 30 points of OPS). Pitchers: ERA runs saved (+0.54 = ERA half a run lower). Down signals should show negative hitter lift / negative pitcher lift.
- **Fit** = 2021-2024, where the window and cut were chosen; brackets are the 95% range. **Holdout** = 2025-2026, never used to choose. (n) = flags.
- **Followed through** = share of flagged players whose results moved the predicted way, vs the matched controls (holdout years when 40+ flags, else fit years). It can disagree with the lift, which also counts how far results moved.
- **Verdicts.** *tested*: the fit range excludes zero AND the holdout keeps at least 1/3 of the fit lift with 40+ flags. *weak*: right direction in the fit years but misses that bar. *drop*: wrong direction even in the fit years. *superseded*: replaced by a sharper version.

Counts: drop 1, superseded 1, tested 16, weak 52.

## Bottom line

- **Real and worth acting on:** EV90 up (biggest, most stable hitter signal), hard-swing% up, bat speed up; fastball velocity up and a jump in a whiff pitch for pitchers; CSW% down as a pitcher warning.
- **Real but small:** hard-hit% up (+17 OPS points in the fit years, +7 in holdout), avg EV, LA down, barrel% down, whiff% down.
- **Did not hold up:** barrel% up (strong in 2021-24, gone in 2025-26), squared-up%, chase, zone contact, fastball spin/IVB/extension, pitcher whiff% up, every swing-path and stance metric on its own.

## Hitters - batted ball and plate discipline (game feeds, 2021-26)

| Signal | Dir | Window | Verdict | Fit lift [range] (n) | Holdout lift (n) | Followed through | On the Hot board |
|---|---|---|---|---|---|---|---|
| Average exit velocity | up | 14d | **tested** | +.023 [+.004 to +.041] (145) | +.016 (69) | 55% vs 46% | Always (▲/▼) |
| Average exit velocity | down | 30d | **tested** | -.010 [-.020 to -.001] (804) | -.006 (374) | 55% vs 55% | Always (▲/▼) |
| EV90 (90th-pct exit velo) | up | 30d | **tested** | +.032 [+.010 to +.054] (162) | +.029 (58) | 60% vs 48% | Always (▲/▼) |
| EV90 (90th-pct exit velo) | down | 30d | **tested** | -.015 [-.024 to -.006] (1105) | -.013 (639) | 59% vs 56% | Always (▲/▼) |
| Average launch angle | up | 14d | **weak** | +.010 [-.002 to +.022] (373) | +.002 (194) | 47% vs 46% | Toggle (▴/▾) |
| Average launch angle | down | 30d | **tested** | -.021 [-.036 to -.005] (232) | -.008 (121) | 54% vs 52% | Always (▲/▼) |
| Hard-hit% (95+ mph) | up | 30d | **tested** | +.017 [+.004 to +.029] (493) | +.007 (221) | 53% vs 52% | Always (▲/▼) |
| Hard-hit% (95+ mph) | down | 14d | **weak** | -.013 [-.034 to +.007] (143) | +.005 (88) | 52% vs 58% | Toggle (▴/▾) |
| Barrel% | up | 30d | **weak** | +.023 [+.009 to +.035] (336) | -.004 (182) | 48% vs 49% | Toggle (▴/▾) |
| Barrel% | down | 14d | **tested** | -.018 [-.034 to -.002] (206) | -.007 (121) | 61% vs 62% | Always (▲/▼) |
| Sweet-spot% (LA 8-32) | up | 14d | **weak** | +.005 [-.011 to +.020] (164) | -.015 (78) | 41% vs 47% | Toggle (▴/▾) |
| Sweet-spot% (LA 8-32) | down | 30d | **weak** | -.005 [-.015 to +.005] (543) | +.002 (246) | 55% vs 55% | Toggle (▴/▾) |
| Pulled air-ball% | up | 30d | **weak** | +.021 [+.003 to +.039] (191) | +.001 (74) | 47% vs 46% | Toggle (▴/▾) |
| Pulled air-ball% | down | 30d | **weak** | -.007 [-.025 to +.012] (134) | +.012 (65) | 54% vs 56% | Toggle (▴/▾) |
| Chase% | up | 30d | **weak** | +.009 [-.001 to +.019] (881) | +.013 (484) | 51% vs 47% | Toggle (▴/▾) |
| Chase% | down | 14d | **weak** | -.009 [-.021 to +.002] (391) | -.004 (208) | 58% vs 56% | Toggle (▴/▾) |
| Whiff% | up | 14d | **weak** | +.012 [-.002 to +.024] (255) | -.009 (124) | 44% vs 46% | Toggle (▴/▾) |
| Whiff% | down | 14d | **tested** | -.016 [-.028 to -.004] (403) | -.006 (190) | 55% vs 56% | Always (▲/▼) |
| Zone contact% | up | 14d | **weak** | +.010 [-.012 to +.032] (143) | -.007 (67) | 42% vs 47% | Toggle (▴/▾) |
| Zone contact% | down | 14d | **weak** | -.014 [-.027 to -.003] (413) | +.007 (217) | 55% vs 58% | Toggle (▴/▾) |
| Fly-ball / line-drive exit velo | up | 30d | **tested** | +.019 [+.004 to +.032] (393) | +.024 (174) | 58% vs 51% | Always (▲/▼) |
| Fly-ball / line-drive exit velo | down | 30d | **tested** | -.019 [-.032 to -.007] (326) | -.012 (155) | 59% vs 56% | Always (▲/▼) |

## Hitters - bat tracking (Savant, fit 2024, holdout 2025-26)

| Signal | Dir | Window | Verdict | Fit lift [range] (n) | Holdout lift (n) | Followed through | On the Hot board |
|---|---|---|---|---|---|---|---|
| Bat speed | up | 14d | **tested** | +.029 [+.005 to +.051] (123) | +.015 (534) | 52% vs 48% | Always (▲/▼) |
| Bat speed | down | 30d | **weak** | -.013 [-.038 to +.012] (163) | -.008 (753) | 60% vs 56% | Toggle (▴/▾) |
| Swing length | up | 30d | **weak** | +.021 [-.002 to +.041] (205) | +.002 (917) | 48% vs 48% | Toggle (▴/▾) |
| Swing length | down | 30d | **weak** | -.025 [-.049 to -.002] (91) | +.006 (378) | 53% vs 53% | Toggle (▴/▾) |
| Hard-swing% (75+ mph swings) | up | 14d | **tested** | +.040 [+.018 to +.064] (108) | +.021 (426) | 54% vs 47% | Always (▲/▼) |
| Hard-swing% (75+ mph swings) | down | 30d | **drop** | +.009 [-.024 to +.048] (65) | -.007 (471) | 60% vs 57% | Never |
| Squared-up% | up | 14d | **weak** | +.068 [+.025 to +.110] (40) | -.003 (112) | 47% vs 48% | Toggle (▴/▾) |
| Squared-up% | down | 30d | **weak** | -.034 [-.070 to +.004] (38) | +.002 (91) | 52% vs 56% | Toggle (▴/▾) |
| Blast% | up | 30d | **weak** | +.017 [-.016 to +.053] (89) | +.006 (270) | 53% vs 47% | Toggle (▴/▾) |
| Blast% | down | 14d | **weak** | -.023 [-.054 to +.014] (58) | +.003 (161) | 55% vs 59% | Toggle (▴/▾) |

## Hitters - swing path (Savant)

| Signal | Dir | Window | Verdict | Fit lift [range] (n) | Holdout lift (n) | Followed through | On the Hot board |
|---|---|---|---|---|---|---|---|
| Attack angle | up | 30d | **weak** | +.009 [-.022 to +.039] (112) | +.022 (325) | 54% vs 50% | Toggle, only with results (△/▽) |
| Attack angle | down | 14d | **weak** | -.014 [-.028 to +.001] (534) | -.010 (904) | 58% vs 55% | Toggle, only with results (△/▽) |
| Attack direction | up | 14d | **weak** | -.012 [-.043 to +.023] (100) | -.011 (153) | 61% vs 55% | Toggle, only with results (△/▽) |
| Attack direction | down | 30d | **weak** | +.022 [-.006 to +.050] (140) | -.011 (299) | 47% vs 49% | Toggle, only with results (△/▽) |
| Swing tilt | up | 30d | **weak** | -.034 [-.068 to -.003] (76) | +.031 (259) | 43% vs 52% | Toggle, only with results (△/▽) |
| Swing tilt | down | 30d | **weak** | -.013 [-.039 to +.010] (179) | -.026 (322) | 63% vs 52% | Toggle, only with results (△/▽) |
| Ideal attack-angle% | up | 14d | **weak** | +.012 [-.014 to +.037] (170) | +.002 (390) | 48% vs 46% | Toggle, only with results (△/▽) |
| Ideal attack-angle% | down | 30d | **weak** | -.026 [-.078 to +.023] (35) | -.018 (82) | 58% vs 55% | Toggle, only with results (△/▽) |

## Hitters - stance (Savant)

| Signal | Dir | Window | Verdict | Fit lift [range] (n) | Holdout lift (n) | Followed through | On the Hot board |
|---|---|---|---|---|---|---|---|
| Stance: foot separation | up | 30d | **weak** | +.041 [+.013 to +.070] (102) | -.002 (260) | 51% vs 52% | Toggle, only with results (△/▽) |
| Stance: foot separation | down | 14d | **weak** | +.011 [-.007 to +.029] (485) | +.006 (934) | 48% vs 45% | Toggle, only with results (△/▽) |
| Stance angle | up | 30d | **weak** | +.027 [-.004 to +.058] (106) | -.010 (197) | 51% vs 51% | Toggle, only with results (△/▽) |
| Stance angle | down | 30d | **weak** | -.032 [-.062 to -.003] (126) | -.010 (324) | 52% vs 52% | Toggle, only with results (△/▽) |
| Stance: depth in box | up | 14d | **weak** | +.012 [-.023 to +.049] (89) | +.018 (248) | 56% vs 51% | Toggle, only with results (△/▽) |
| Stance: depth in box | down | 14d | **weak** | +.036 [+.006 to +.068] (85) | -.025 (180) | 38% vs 48% | Toggle, only with results (△/▽) |
| Stance: distance off plate | up | 30d | **weak** | +.016 [-.007 to +.040] (229) | -.004 (535) | 46% vs 48% | Toggle, only with results (△/▽) |
| Stance: distance off plate | down | 30d | **weak** | -.033 [-.059 to -.004] (155) | +.017 (290) | 46% vs 53% | Toggle, only with results (△/▽) |

## Pitchers (game feeds, 2021-26)

| Signal | Dir | Window | Verdict | Fit lift [range] (n) | Holdout lift (n) | Followed through | On the Hot board |
|---|---|---|---|---|---|---|---|
| Fastball velocity | up | 30d | **tested** | +0.54 [+0.34 to +0.73] (386) | +0.25 (188) | 58% vs 55% | Always (▲/▼) |
| Fastball velocity | down | 30d | **weak** | -0.29 [-0.51 to -0.09] (426) | -0.06 (160) | 49% vs 52% | Toggle (▴/▾) |
| Fastball velocity (7-day read) | up | 7d | **tested** | +0.46 [+0.23 to +0.67] (249) | +0.28 (103) | 59% vs 48% | Always (▲/▼) |
| Fastball velocity (7-day read) | down | 7d | **weak** | -0.47 [-0.72 to -0.23] (224) | -0.05 (100) | 57% vs 52% | Toggle (▴/▾) |
| Fastball spin | up | 30d | **weak** | +0.76 [+0.42 to +1.08] (127) | -0.18 (86) | 40% vs 51% | Toggle (▴/▾) |
| Fastball spin | down | 14d | **weak** | -0.09 [-0.23 to +0.08] (413) | +0.37 (105) | 44% vs 51% | Toggle (▴/▾) |
| Fastball induced vertical break | up | 30d | **weak** | +0.24 [+0.02 to +0.45] (345) | +0.06 (142) | 49% vs 51% | Toggle (▴/▾) |
| Fastball induced vertical break | down | 14d | **weak** | -0.08 [-0.21 to +0.06] (973) | -0.03 (377) | 50% vs 50% | Toggle (▴/▾) |
| Extension | up | 14d | **weak** | +0.22 [-0.15 to +0.55] (133) | +0.16 (22) | 48% vs 46% | Toggle (▴/▾) |
| Extension | down | 30d | **weak** | -0.17 [-0.51 to +0.17] (186) | +0.21 (66) | 46% vs 57% | Toggle (▴/▾) |
| Whiff% | up | 14d | **weak** | +0.43 [+0.23 to +0.64] (240) | +0.08 (135) | 47% vs 51% | Toggle (▴/▾) |
| Whiff% | down | 30d | **weak** | -0.11 [-0.25 to +0.02] (803) | -0.29 (395) | 60% vs 49% | Toggle (▴/▾) |
| CSW% (called + swinging strikes) | up | 14d | **weak** | +0.23 [+0.03 to +0.43] (216) | -0.30 (100) | 39% vs 48% | Toggle (▴/▾) |
| CSW% (called + swinging strikes) | down | 14d | **tested** | -0.28 [-0.46 to -0.10] (359) | -0.28 (190) | 62% vs 52% | Always (▲/▼) |
| Zone% | up | 14d | **weak** | +0.04 [-0.15 to +0.24] (261) | -0.08 (160) | 45% vs 45% | Toggle (▴/▾) |
| Zone% | down | 14d | **weak** | -0.12 [-0.38 to +0.15] (139) | +0.10 (91) | 59% vs 57% | Toggle (▴/▾) |
| Chase% induced | up | 30d | **weak** | +0.22 [+0.05 to +0.38] (423) | -0.04 (236) | 50% vs 48% | Toggle (▴/▾) |
| Chase% induced | down | 30d | **weak** | -0.16 [-0.39 to +0.06] (210) | +0.24 (122) | 52% vs 52% | Toggle (▴/▾) |
| Pitch-mix shift (any pitch) | up | 30d | **superseded** | +0.19 [+0.10 to +0.29] (2850) | +0.23 (1356) | 54% vs 50% | Never (replaced) |
| Main secondary pitch spin | up | 30d | **weak** | +0.21 [-0.01 to +0.41] (593) | +0.20 (256) | 48% vs 42% | Toggle (▴/▾) |
| Main secondary pitch spin | down | 14d | **weak** | -0.14 [-0.36 to +0.07] (381) | +0.17 (209) | 54% vs 60% | Toggle (▴/▾) |
| Throwing more of a whiff pitch | up | 14d | **tested** | +0.35 [+0.15 to +0.54] (282) | +0.18 (101) | 46% vs 44% | Always (▲/▼) |

## Tested outside this file

- **Early evidence** (`data/statcast_early.json`, shown by default as ↺/★; 2027 is its first true holdout):
  - Stance angle back toward last season's (drifted 10°+, came back 7°+): +.054 OPS, n 100, 66% improved vs 50%. +.092 when last season's OPS beat this season's by .050+. Drifting further away: −.024.
  - EV90 up together with a stance change: +.059 OPS, n 42.
- **Pitcher extras** (`trends_pitch.py`, 2026-12-15): secondary-pitch velocity, vertical and horizontal movement, secondary whiff%, and release height/side (arm slot) all came back weak or wrong-way. Not built.
- **Earlier flags** (`trends_early.py`, 2026-12-16; report in `prospects-model/cache/statcast_early_report.txt`):
  - *7-day window.* Fastball velocity up passes at 7 days and is now on the board as its own signal ('velo (7d)', in the pitcher table above); it steps aside when the 30-day velo flag fires. Nothing else passes. Hitter batted-ball metrics can't be read at 7 days at all: a week is ~15-20 batted balls, under the 25 the window needs, which is the noise floor working as intended. For hitters, 14 days is the earliest read.
  - *Hot and backed* (top 20% of 14-day results vs own level, matched on hotness): a hot hitter with a tested skill-up flag beat other hot hitters by +.022 OPS (2021-24) / +.017 (2025-26); hot with a skill-down flag trailed by −.020 / −.024. Same direction and size in both periods, but only ~135 / 60 such hitters, so the range touches zero: **weak**, not proven. Pitchers and 7-day hot streaks were too thin to read.
  - *Leads: hot plus a near-miss* (`trends_early.py --near`, report `cache/statcast_leads_report.txt`): hot hitters whose EV, EV90 or hard-hit% moved the right way past half the tested bar did no better than equally hot hitters with no move: +.018 / +.005 OPS (158 / 87 hitters); at three-quarters of the bar, +.006 / +.006. Pitchers came out the wrong way. **No signal: not built.** A near-miss adds nothing over the hot streak itself.
- **Expert-article hypotheses** (`trends_hyp.py`, 2026-12-23; report `prospects-model/cache/statcast_hyp_report.txt`). Sources: Dynasty Dugout Statcast 101 (exit velocity; barrels and launch angle) and Pitcher List's Out% review.
  - **Luck gap: the strongest result we have.** Season-to-date OPS vs an expected OPS built from skill inputs (contact quality, xBA, walk, whiff and ball-in-play rates; R² .62). Hitters .120+ below expected beat hitters with the same OPS by +.054 / +.039 the rest of the way (buy low); .120+ above expected trailed by −.075 / −.071 (sell high). Pitchers 1.5+ runs of ERA worse than expected: +1.05 / +1.12 ERA better afterwards; 1.5+ better than expected: −0.67 / −0.58. All four **tested**. Pitcher List's 'lucky outs' share alone: weak.
    - Still tested when controls are also matched on last season's level (hitters +.050 / +.027 buy, −.065 / −.058 sell), so it is mostly new information, not 'good players having a bad year'.
    - **On the board as Buy low / Sell high** (`data/statcast_luck.json`, refit on stats the daily job collects, no xBA): hitters 120 OPS points under skills → +.055 / +.029; 100 over → −.060 / −.045; pitchers 2 runs of ERA over skills → +1.69 / +1.53; 1 run under → −0.71 / −0.51. Minimum 100 PA / 30 IP season to date.
  - **Fly-ball / line-drive exit velo** (the Dynasty Dugout idea): tested both ways and now a live signal ('fly-ball EV' in the hitter table above).
  - **Barrels per PA:** weak. **Launch-angle tightness:** nothing.
  - **Graded on HR rate instead of OPS:** EV90 up +0.42 / +0.53 HR per 100 PA (71% vs 52%), fly-ball EV up +0.26 / +0.26, hard-swing% up +0.58 / +0.52, hard-hit% up +0.19 / +0.18 — all tested. Barrel% up +0.21 / +0.20 but weak (range touches 0): **EV90 beats barrel rate for home runs** on the same data. For pitcher strikeouts (K% points): velo up +2.0 / +2.0, whiff% up +2.0 / +0.9, CSW% up +1.1 / +1.2 — all tested, though their ERA verdicts were weaker. About 70 cells were graded here, so expect a few chance passes (e.g. stance foot separation for HR).
