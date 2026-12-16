# Rolling Statcast Trends Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (the user's standing choice: inline, no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Flag players whose Statcast skills changed over the last 14 or 30 days. Each flag says how often a change like it has held up, measured on 2021–2026. The flags show on the Hot board, which is updated daily.

**Architecture:**
- **Player-day records.** One compact set of counts and sums per player per day, from MLB Stats API game feeds. The same record format is used everywhere:
  - Python, from the 2020–26 cache, for the test;
  - Apps Script, for live daily files;
  - the page, which sums the records into windows.
- **Calibration.** A Python test against past seasons writes `data/statcast_calibration.json` (per metric: window, cutoffs, hit rate, verdict).
- **Live side.** Apps Script writes one small file per day plus a season-to-date total. `hot.html` reads those files and applies the same flag rule in JS.

**Tech Stack:**
- Python 3 + pytest (`prospects-model/`, reusing `psmodel/pbp.py`, `metrics.py`, `spray.py`, `http.py`).
- Plain browser JS, with tests under `node --test` through `audit/lib/engine` `loadEngine()`.
- Google Apps Script, reusing `pushFile` and `GITHUB_TOKEN` from the existing project.

**Spec:** `docs/superpowers/specs/2026-12-15-statcast-trends-design.md`

## Global Constraints

- **Sources:** first-party only (MLB Stats API, Baseball Savant). No community dumps.
- **Big fetches:** before any fetch beyond the small Savant probe, stop and tell the user what it is, why it's needed now, and the smallest source that would do.
- **Long scripts:** phase checkpointing. Save one JSON per season, skip finished seasons on relaunch, and add a `--force` flag to redo.
- **Leakage:** a "real" flag beats the player's **own pre-flag level** over the rest of the season, **measured against matched unflagged controls** (lift, not raw rate).
- **Fit and holdout:** cutoffs are fit on **2021–2024** and confirmed on **2025–2026**. 2020 is a baseline only. Bat tracking fits on 2024 and confirms on 2025–26, and is reported as thin.
- **Checkpoints:** May 1, May 15, Jun 1, Jun 15, Jul 1, Jul 15, Aug 1 and Aug 15 of each season.
- **Windows:** 14 and 30 days.
- **Scope:** no change to player values or trade logic. Flags are display only.
- **Tests:** existing tests stay green: `node --test audit/test/*.test.js` (123) and `cd prospects-model && python -m pytest -q`.
- **Model:** this is a statistical build, so it stays on Opus (memory: "Opus for statistical builds").
- **Git:** commit locally after each task with a descriptive message ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Calls made in this plan (beyond the spec, for the user to check)

1. **EV90 is kept, at the user's request (2026-12-15).** Hitter records carry the raw exit velocities as a list, which is small: about 3–4 batted balls per hitter per day. Windows concatenate the lists. The noise uses the normal-quantile standard error, `1.71 × sd / sqrt(n)` per sample. The test decides whether EV90 beats average EV.
2. **What counts as real:**
   - Hitters: rest-of-season **OPS** above the pre-flag OPS. HR rate is reported alongside.
   - Pitchers: rest-of-season **ERA** below the pre-flag ERA. WHIP and K% are reported alongside.
3. **Grading minimums:** a flag is only graded with at least **100 PA / 30 IP** left in the season.
4. **Pulled air** uses the Savant spray-angle formula on charted coordinates (same as `psmodel/spray.py`): pulled is more than 15° to the batter's pull side, and air is line drives plus fly balls.
5. **Primary fastball** is the most-thrown of FF, SI and FC in the baseline, then held fixed for the window.
6. **Live files are one per day plus a running season total** (`data/statcast/`). One growing file would outgrow Apps Script and the GitHub contents API.

## Amendments after Task 5 (2026-12-15, user-approved)

- **Savant boards added:** bat tracking, swing path (attack angle) and batting stance, all by date range (`psmodel/savant_bat.py`, `trends_bat.py`, `trends_swing.py`).
- **Early-evidence tier:** `data/statcast_early.json`, with two signals.
  - **Stance return:** stance angle moving back toward last season's after drifting 10°+ away.
  - **EV90 up with a stance change.**
  - Badges read "early evidence"; 2027 is their holdout.
- **The weekly Savant job (Task 8)** pulls the bat-tracking, swing-path and stance boards for the last 14/30 days and season-to-date (6 requests a week). The prior season is fetched once each preseason.

## Review Focus

1. **Python, Apps Script and JS disagree on the record format or the flag rule.** Expect identical output. Pinned by the parity tests in Tasks 7 and 8, which run against one fixture game and one fixture window set.
2. **Players with a tiny baseline** (rookies, call-ups, returns from injury). Expect no flag rather than a huge z-score. The baseline needs a minimum sample: pinned in the Task 3 test `test_no_flag_without_baseline`.
3. **A missed daily run** (Apps Script failure or a rainout day). Expect windows built from the dates present, with the season total never double-counted. Pinned in the Task 8 test "rerun same date is idempotent".
4. **Doubleheaders.** Two games on one date for the same player. Expect the records to be added, not overwritten. Pinned in the Task 1 test `test_doubleheader_adds`.
5. **Two-way players and position players pitching.** Expect separate hitter and pitcher records, and blowout mop-up innings kept out of pitcher flags. The pitcher baseline minimum (Task 3) handles this: pinned in `test_position_player_pitching_not_flagged`.

---

### Task 1: Player-day records from a game feed (Python)

**Files:**
- Create: `prospects-model/psmodel/trends.py`
- Test: `prospects-model/tests/test_trends.py`

**Interfaces:**
- **Produces:**
  - `H_FIELDS: list[str]`, in this order:
    `pa, ab, h, d2, d3, hr, bb, hbp, sf, pitches, swings, whiffs, zone, zswings, zcontact, ooz, chases, bbe, ev_sum, ev_sq, la_sum, la_sq, hard, barrels, sweet, pulled_air`
  - `P_FIELDS: list[str]`, in this order:
    `bf, outs, er, h, bb, hbp, k, pitches, swings, whiffs, called, zone, ooz, chases`
  - `FB_FIELDS = ["n","speed_sum","speed_sq","spin_sum","spin_sq","ivb_sum","ivb_sq","ext_sum","ext_sq"]`, kept per fastball type.
  - `day_records(game: dict) -> {"date": str, "hitters": {id: {"v": list[float], "evs": list[float]}}, "pitchers": {id: {"v": list[float], "fb": {type: list[float]}, "mix": {type: int}}}}`
  - `merge_day(a, b) -> same shape`, which adds two records for the same date.
- **Field definitions:**
  - **Outcome fields** (`pa`…`sf`, `bf`, `outs`, `er`, `h`, `bb`, `hbp`, `k`) come from `liveData.boxscore.teams.{home,away}.players.ID<id>.stats.{batting,pitching}`.
    - Batting PA is `plateAppearances`. Pitching `outs` is `outs`.
  - **Pitch fields** come from `playEvents` with `isPitch`:
    - Whiffs and contact use `metrics.WHIFF_CODES` and `CONTACT_CODES`.
    - In zone means `pitchData.zone` is 1–9. Out of zone is 11–14.
    - Called means code `C`.
    - Hard means EV ≥ 95. Barrels use `metrics.is_barrel`. Sweet uses `metrics.sweet_spot_weight`. Pulled air uses `spray.angle` with 15°.
  - **Date** is `gameData.datetime.officialDate`.

- [ ] **Step 1: Write the failing tests** in `tests/test_trends.py` using a hand-built mini feed (two plate appearances, four pitches, a boxscore):
  - `test_hitter_counts`: swings, whiffs, chases, bbe, `ev_sum`, hard and barrels for a 101 mph / 27° in-play ball equal the hand counts, and `ev_sq == 101**2`.
  - `test_pitcher_fb_by_type`: two FF pitches at 95 and 97 give `fb["FF"][0:3] == [2, 192, 95**2+97**2]`, and `mix == {"FF": 2, "SL": 1}`.
  - `test_box_outcomes`: hitter `hr`, `bb`, `pa` and pitcher `er`, `outs` are copied from the boxscore.
  - `test_doubleheader_adds`: `merge_day(r, r)` doubles every count, and the `fb` and `mix` maps add per key.
- [ ] **Step 2:** Run `cd prospects-model && python -m pytest tests/test_trends.py -q`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `day_records` and `merge_day` in `psmodel/trends.py`. Iterate plays the way `tracking.iter_events` does, keeping per-pitch `zone`, `pitchData.extension`, `details.type.code` and batter/pitcher ids together.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: "trends: player-day Statcast records from MLB game feeds".

### Task 2: Season day files from the cache (checkpointed)

**Files:**
- Create: `prospects-model/trends_days.py`
- Modify: `prospects-model/psmodel/trends.py` (add `season_days`)
- Test: `prospects-model/tests/test_trends.py`

**Interfaces:**
- **Consumes:** `day_records` and `merge_day`.
- **Produces:**
  - `season_days(season: int) -> {date: day_record}`, built over `tracking.season_games(season, 1)` with `pbp.load_game`, merging games on the same date.
  - The file `cache/trends/days_<season>.json.gz`.
  - CLI: `python trends_days.py [--seasons 2020 ... 2026] [--force]`. A season whose file exists is skipped unless `--force`.

- [ ] **Step 1: Write the failing test** `test_season_days_merges_by_date`: monkeypatch `tracking.season_games` and `pbp.load_game` to two fake games on the same date. The result has one date key, and a player in both games has summed counts.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement `season_days` and the CLI. Log one line per season: games, dates, players.
- [ ] **Step 4:** Run the tests: PASS. Then run `python trends_days.py --seasons 2025`. Expected: about 2,430 games and about 185 dates.
- [ ] **Step 5: Sanity check against Savant's published 2025 season numbers.** Sum the 2025 days for 3 named pitchers and 3 hitters, then compare:
  - FF speed: within 0.3 mph.
  - Hard-hit%: within 2 points.
  - Whiff%: within 2 points.
  - Use the existing `psmodel/savant.py` season boards, which are cached.
  Record the numbers in the commit message.
- [ ] **Step 6:** Run all seasons, 2020–2026, in the background, then commit: "trends: checkpointed season day files from the game-feed cache".

### Task 3: Windows, baselines and the flag rule (Python)

**Files:**
- Modify: `prospects-model/psmodel/trends.py`
- Test: `prospects-model/tests/test_trends.py`

**Interfaces:**
- **Produces:**
  - `METRICS: dict[name, spec]`. Each spec has `role` ("H"/"P"), `kind` ("rate" or "mean"), numerator and denominator fields (rate) or `n`/`sum`/`sq` fields (mean), `better` (+1/−1), and `base_min` (minimum baseline denominator).
  - **Hitter metrics:**
    - `ev` (mean; bbe/ev_sum/ev_sq; base_min 50)
    - `ev90` (kind "q90" on `evs`; se `1.71·sd_b·sqrt(1/n_w + 1/n_b)`; base_min 50)
    - `la` (mean; bbe/la_sum/la_sq; better 0, so either direction is shown)
    - `hard_pct` (hard/bbe), `barrel_pct` (barrels/bbe), `sweet_pct` (sweet/bbe), `pulled_air_pct` (pulled_air/bbe)
    - `chase_pct` (chases/ooz, better −1), `whiff_pct` (whiffs/swings, better −1), `zcontact_pct` (zcontact/zswings)
  - **Pitcher metrics:**
    - `fb_speed`, `fb_spin`, `fb_ivb`, `fb_ext` (mean, on the primary FB type, base_min 50)
    - `whiff_pct` (whiffs/swings), `csw_pct` ((called+whiffs)/pitches), `zone_pct` (zone/pitches), `chase_pct` (chases/ooz)
    - `mix_shift` (the largest absolute change in usage share of any type; flags when ≥ the cutoff, no z-score)
  - `sum_days(days: dict, start: str, end: str) -> {"hitters":…, "pitchers":…}`, with inclusive dates.
  - `metric_value(spec, rec) -> (value, n, sd)`
  - `change(spec, window_rec, base_rec) -> {"delta", "z", "n_w", "n_b"} | None`. Returns None when `n_b < base_min` or the window n is less than base_min/2.
    - Rate se is `sqrt(p(1-p)/n_w + p(1-p)/n_b)`, with p the baseline rate.
    - Mean se is `sqrt(sd_b²/n_w + sd_b²/n_b)`.
  - `baseline(prior_season_rec, season_rec_before_window) -> rec`. Adds the two; sums add.
  - `flag(spec, ch, cut: {"z": float, "min": float}) -> +1 | -1 | 0`. Returns ±1 when `|z| ≥ cut.z` and `|delta| ≥ cut.min`, signed by `better` (for `la`, the sign of delta).

- [ ] **Step 1: Write the failing tests:**
  - `test_rate_change_z`: a baseline of 40/100 and a window of 30/50 gives `delta == 0.2` and z equal to the formula's value to 1e-9.
  - `test_mean_change_uses_baseline_sd`: a hand-computed z.
  - `test_no_flag_without_baseline`: `n_b = 10` with `base_min = 50` gives `change(...) is None`.
  - `test_position_player_pitching_not_flagged`: a pitcher with 30 baseline pitches gets no `fb_speed` change.
  - `test_flag_respects_min_and_direction`: `whiff_pct` with z = −3 and delta −0.05 gives +1 (better). With the same z and delta −0.005 against min 0.02, it gives 0.
  - `test_sum_days_inclusive`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as specified.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: "trends: rolling windows, own-baseline change and flag rule".

### Task 4: The test against past seasons (calibration)

**Files:**
- Create: `prospects-model/trends_run.py`
- Modify: `prospects-model/psmodel/trends.py` (add the evaluation helpers)
- Test: `prospects-model/tests/test_trends.py`

**Interfaces:**
- **Consumes:** Tasks 2–3.
- **Produces:**
  - `CHECKPOINTS = ["05-01","05-15","06-01","06-15","07-01","07-15","08-01","08-15"]`.
  - `outcome(role, rec) -> {"ops","hr_rate"} | {"era","whip","k_pct"}`, from the box fields.
  - `match_controls(flagged: list[row], pool: list[row]) -> list[row]`, where a row is `{id, role, pre_outcome, pre_n}`.
    - Controls are unflagged players with the same role, the same quintile of the primary pre-outcome (OPS or ERA) within that checkpoint, and pre_n within ±50%.
    - Sampled with replacement, up to 5 per flagged player, using a fixed seed.
  - `grade(rows) -> {"n", "hit_rate", "ctrl_hit_rate", "lift", "lift_ci"}`.
    - Hit means the rest-of-season primary outcome is better than the pre-level.
    - Lift is the flagged mean improvement minus the control mean improvement.
    - The CI is a player-level bootstrap (1,000 draws, seed 0).
  - `verdict(fit, hold) -> "tested" | "weak" | "drop"`.
    - **tested:** fit lift > 0 with its CI above 0, *and* holdout lift > 0 with `hold.n ≥ 40`.
    - **weak:** fit lift > 0 but either holdout condition fails.
    - **drop:** otherwise.
  - CLI: `python trends_run.py [--seasons ...] [--force]`.
    - With `--seasons 2027` mid-season, it **grades** the live flags against the committed calibration (no refit). This is how watch signals get graded as the season goes.
    - Writes `cache/trends/eval_<season>.json` per season (checkpointed).
    - Writes `cache/statcast_trends_report.txt` and `../data/statcast_calibration.json`:
      `{"generated", "metrics": {name: {"role", "window", "cut": {"z","min"}, "fit": grade, "hold": grade, "verdict", "real_pct", "base_pct"}}}`
- **Grid per metric:**
  - window ∈ {14, 30}
  - z ∈ {1.5, 2.0, 2.5, 3.0}
  - min: three values per metric, from about 0.5×, 1× and 2× that metric's spread across players in 2021–24.
  - **Selection:** take the cell with the highest fit lift that has at least 30 flags per fit season. Score that one cell on the holdout. Never pick a cell on holdout results.
  - Run risers and fallers separately (sign ±1). Fallers are graded as a *drop* below the pre-level.

- [ ] **Step 1: Write the failing tests:**
  - `test_controls_same_quintile_and_role`
  - `test_grade_lift_against_controls`: flagged players improve +0.040 OPS and controls +0.010, giving lift 0.030.
  - `test_verdict_rules`: the three cases above.
  - `test_no_lookahead`: at a checkpoint the flag uses only days < checkpoint. Assert by passing days that include a future date with a huge change and checking that the flag is unchanged.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement the helpers and the CLI. The report has one table per role and direction: metric, window, cut, fit n / lift [CI], hold n / lift, verdict.
- [ ] **Step 4:** Run the tests. Expected: PASS. Commit: "trends: past-seasons calibration with matched controls and holdout".
- [ ] **Step 5:** Run `python trends_run.py` in the background. Commit the report summary and `data/statcast_calibration.json`.
- [ ] **Step 6: GATE.** Show the user the verdict table, in plain words: which signals held up and how strongly. If the user's concern "too few players pop" shows (for example, fewer than 3 tested metrics), stop and discuss widening the definition of real before continuing.

### Task 5: Savant bat tracking and stance (probe, then fetch)

**Files:**
- Create: `prospects-model/psmodel/savant_bat.py`, `prospects-model/savant_bat_probe.py`
- Test: `prospects-model/tests/test_savant_bat.py`

**Interfaces:**
- **Produces:**
  - `probe() -> dict`. Prints the finding per board: does the bat-tracking leaderboard honor a date range (two different ranges return different numbers, with the `http.py` guards), and is the competitive-swing count present? The same questions for the batting-stance board, plus which years it has.
  - `bat_window(start: str, end: str) -> {id: {"swings", "bat_speed_sum", "swing_length_sum", "attack_angle_sum"}}`, or the snapshot-difference fallback `bat_season_to_date(asof)`.
  - `stance(season) -> {id: {...}}`.

- [ ] **Step 1:** Run the probe. It makes about 6 requests through `http.fetch_text`, which caches them. Report the finding to the user in one paragraph.
- [ ] **Step 2: GATE.** For the 2024–26 bat-tracking test, estimate the request count:
  - With date ranges: 3 seasons × 8 checkpoints × (window + baseline).
  - Without them: Savant pitch-level search by day, about 550 requests.

  Ask the user before fetching. If the user declines, bat tracking and stance go to **watch** only.
- [ ] **Step 3:** Write failing tests on a recorded CSV sample in `tests/`:
  - the parser maps columns to the dict;
  - a stale or ignored date parameter raises `http.DataError`.
- [ ] **Step 4:** Implement. Run the tests. Expected: PASS.
- [ ] **Step 5:** If fetched, extend `trends_run.py` with the bat metrics (`bat_speed`, `swing_length`, `attack_angle`). They are mean metrics, using fit 2024 and hold 2025–26. Rerun and commit: "trends: Savant bat tracking and stance, probed and calibrated".

### Task 6: Baseline and replay files (Python)

**Files:**
- Create: `prospects-model/trends_live_files.py`
- Test: `prospects-model/tests/test_trends.py`

**Interfaces:**
- **Produces the live file formats** that Tasks 7, 8 and 9 rely on:
  - `data/statcast/baseline_<season>.json`: the prior full season summed per player, `{"season", "hitters":{id:list}, "pitchers":{id:{v,fb,mix}}, "names":{id:name}}`.
  - `data/statcast/days/<date>.json`: one `day_record`, plus `names`.
  - `data/statcast/season_<season>.json`: season-to-date sums plus `"through": date` and `"dates": [..]`.
- **CLI:**
  - `python trends_live_files.py --baseline 2027` writes `baseline_2027.json` from the 2026 cache days.
  - `python trends_live_files.py --replay 2026-07-15 --out ../data/statcast_replay` writes the same three kinds of file as of that date, for the 30 days before it.

- [ ] **Step 1: Write the failing test** `test_replay_season_equals_sum_of_days`: the replay season file equals `sum_days` over all dates up to the as-of date.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests: PASS. Then run both CLI forms, and check the file sizes: a day under 100 KB, a season under 2 MB.
- [ ] **Step 5:** Commit the code, `data/statcast/baseline_2027.json` and `data/statcast_replay/`: "trends: live baseline and a 2026-07-15 replay set".

### Task 7: The flag rule in JS (`statcasttrends.js`)

**Files:**
- Create: `statcasttrends.js` (repo root, next to `hotboard.js`)
- Create: `audit/test/statcasttrends.test.js`
- Create: `audit/test/fixtures/statcast_parity.json`, written by a Python helper `prospects-model/trends_fixture.py`

**Interfaces:**
- **Consumes:** the file formats from Task 6 and `data/statcast_calibration.json`.
- **Produces** (mirroring Task 3):
  - `ST_H_FIELDS`, `ST_P_FIELDS`, `ST_FB_FIELDS`, identical to the Python lists.
  - `stSumDays(dayRecs: object[]) -> rec`
  - `stChange(name, windowRec, baseRec) -> {delta, z, nW, nB} | null`
  - `stFlag(name, ch, cut) -> 1 | -1 | 0`
  - `stPlayerFlags(id, role, windows: {14: rec, 30: rec}, base: rec, calib) -> [{metric, dir, delta, verdict, realPct, basePct, win}]`, for tested and weak metrics only.
  - `stWatchFlags(...)`: metrics whose verdict is drop or untested (stance, bat tracking when not fetched). These need z ≥ 2 **and** results up in the same window: window OPS ≥ pre OPS + 0.050, or window ERA ≤ pre ERA − 1.00. They carry `verdict: "untested"`.

- [ ] **Step 1:** Write `trends_fixture.py`. It writes, for 20 real players from the 2026-07-15 replay, the window, baseline and Python `change`/`flag` outputs per metric under the committed calibration. Run it.
- [ ] **Step 2: Write the failing test** `statcasttrends parity`: every fixture case gives the same `delta` and `z` (to 1e-9) and the same flag. Also check that the field lists equal the fixture's lists.
- [ ] **Step 3:** Run `node --test audit/test/statcasttrends.test.js`. Expected: FAIL.
- [ ] **Step 4:** Implement `statcasttrends.js`.
- [ ] **Step 5:** Run the test, then the full node suite. Expected: PASS, with 123 plus the new tests.
- [ ] **Step 6:** Commit: "trends: JS flag rule matching the Python calibration".

### Task 8: Daily Apps Script job

**Files:**
- Create: `scripts/statcastdaily.gs`
- Create: `audit/test/statcastdaily.test.js`
- Create: `audit/test/fixtures/game_feed_min.json` (one real cached 2025 game trimmed to 25 plays with its full boxscore) and `audit/test/fixtures/game_feed_min.expected.json` (Python `day_records` on it)

**Interfaces:**
- **Consumes:** `pushFile(token, path, content, message)` and the `GITHUB_TOKEN` script property from the existing project. Don't redefine them. Prefix every name with `sd`/`SD_`, the way `hotstats.gs` uses `hot*`.
- **Produces:**
  - Pure functions `sdDayRecords(feed) -> day_record` and `sdMergeDay(a, b)`, written so node can load the `.gs` file with `vm`. No Apps Script globals at the top level.
  - `sdAddToSeason(season, day) -> season`. It refuses to add a date already in `season.dates`; a rerun replaces that date's contribution.
  - `statcastDaily()` (trigger entry):
    1. Read yesterday's schedule (`statsapi.mlb.com/api/v1/schedule?sportId=1&date=…&gameType=R`).
    2. Fetch each final game's `api/v1.1/game/<pk>/feed/live`.
    3. Push `data/statcast/days/<date>.json`.
    4. Read, update and push `data/statcast/season_<yr>.json`.
  - `statcastDailyTest()`: the same steps, logging instead of pushing.
  - Only if Task 5 found a usable Savant path: `statcastWeeklyBat()`. It pushes `data/statcast/bat_<date>.json` (a window if date ranges work, otherwise a season-to-date snapshot that the page differences). It gets a weekly trigger.

- [ ] **Step 1: Write the failing tests:**
  - **parity:** `sdDayRecords(fixture)` deep-equals the expected JSON. Compare with JSON.stringify, since vm-context objects fail deepStrictEqual (a known issue).
  - **rerun same date is idempotent:** adding day D twice gives the same totals as adding it once.
  - **doubleheader:** two feeds on one date add.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Keep a single run under 6 minutes: about 15 sequential fetches, with no per-player lookups. Names come from the feed's `gameData.players`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: "trends: daily Apps Script job for Statcast day files".
- [ ] **Step 6: The user does this, at the computer.** Paste the file into the Apps Script project and run `statcastDailyTest()` on a 2026 date. Add the daily trigger in March. Put these steps in the commit message and in HANDOVER.

### Task 9: Hot board: skill badges and a Risers/Fallers view

**Files:**
- Modify: `hot.html` (add the script tag for `statcasttrends.js` after `hotboard.js`; badge column; new view)
- Modify: `hotboard.js` only if the existing row model needs an id-to-row join helper
- Test: `audit/test/statcasttrends.test.js` (view-model tests)

**Interfaces:**
- **Consumes:**
  - Task 7 functions.
  - `hotRosteredSet` and `hotIsFreeAgent` from `hotboard.js`.
  - The Task 6 file layout.
  - `?replay=1` makes the page read `data/statcast_replay/` instead of `data/statcast/`.
- **Produces:** `stRisersView(players, calib, filter: "all"|"fa"|"mine"|"rostered") -> rows`, sorted with players whose skills and results are both up first, then by best `realPct − basePct`.
- **Badge text:**
  - Tested: `▲ velo +1.6 (real 62% vs 40%)`.
  - Watch: `△ bat speed +1.9 (untested)`.
  - Fallers: ▼ or ▽.

- [ ] **Step 1: Write the failing tests:**
  - `risers view filters free agents`
  - `skills-and-results-up sorts first`
  - `watch badge says untested`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. The page fetches the baseline, the season file and the last 30 day files in parallel. With missing day files, it uses the dates present and says how many days the window has.
- [ ] **Step 4:** Run the full node suite and `node --check` on the inline script and `statcasttrends.js`. Expected: PASS.
- [ ] **Step 5:** Commit. The user eyeballs `hot.html?replay=1` on the live site after pushing; the preview tool hangs.

### Task 10: Docs

**Files:** `MODEL.md` (a "Statcast trends" section with the verdict table and the definition of real), `docs/HANDOVER.md` (Apps Script deployment steps, the March trigger, rerunning `trends_run.py --seasons 2027` mid-season to grade live flags), and memory `project_build_status.md`.

- [ ] **Step 1:** Write them.
- [ ] **Step 2:** Commit: "docs: Statcast trends model notes and deployment steps".
