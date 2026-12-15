# Rolling Statcast trends: design (2026-12-15)

## Why

The goal is to catch a breakout before it shows up in prices: a pitcher throwing harder, or a hitter
whose bat speed or launch angle has changed over the last month. The tool should also say **whether
the change is likely real**. The Hot board (`hot.html`) already ranks recent *results* (7, 15 and 30
days, from the MLB Stats API, refreshed daily by Apps Script). This adds the *skills* layer under
those results: what changed, and how often a change like it has held up.

The model for this is the Dynasty Dugout daily page (velocity jumps against the prior 30 days, and
hard-hit rate over the last 14 days against the 14 before). Its gap is that it never says whether a
change is real. That is the part this design adds.

## Goals

- Rolling skill metrics for every MLB player, compared with **his own baseline**. These show on the
  Hot board as flags plus a "Risers" view.
- Each **tested** metric is calibrated on past seasons. Its flag carries a measured hit rate, for
  example "velocity +1.5 mph: real 62% of the time, against a 40% base rate".
- **Watch** signals for metrics too new to test (stance; bat-tracking data before enough seasons
  exist). These are flagged only when they coincide with better results, labeled "untested", and
  graded as the season goes.
- Runs hands-free in season, like the current Hot board.

## Non-goals

- No change to player values or trade logic yet. A flag is information. Feeding flags into values is
  a later decision, made after the live season shows whether they work.
- No full breakout projection model.
- No minor leagues in v1. The cache has some minor-league tracking, but MLB comes first.

## Anti-goals: these count as failure even if the tool works

- A board full of noise, meaning flags with no measured edge over doing nothing.
- A flag that can't say how often it has been right.
- Data that isn't first-party. The MLB Stats API and Baseball Savant are both MLB's own.
- Thresholds tuned and graded on the same seasons. That is look-ahead.

## Definition of "real" (decided)

A flag is **real** if, over the **rest of that season**, the player beats his **own pre-flag level**
in the results that score in our league:

- **Hitters:** OBP, SLG and home-run rate.
- **Pitchers:** ERA and WHIP, plus strikeout rate as the first thing to move.

This must be measured against a **control group**: unflagged players with a similar pre-flag level
and similar playing time. Players regress toward their norm on their own, so a flag only earns credit
for the **lift** above that drift.

The user may want to widen this later if too few flags pass, for example by counting "beat
projection" or a lift in only one category. Leave room for that, but don't build it now.

## Data

| Source | What | Years | How |
|---|---|---|---|
| Stats API game feeds (cached: `prospects-model/cache/pbp_live/<yr>/1`) | Per pitch: speed, spin, IVB/HB, extension, release point; on contact: EV, LA, distance, trajectory; pitch result | 2020–2026 | already on disk; `psmodel/tracking.py` reads them |
| Stats API game feeds (live) | Same data for yesterday's roughly 15 games | in season | daily Apps Script |
| Savant bat tracking | bat speed, swing length, attack angle, competitive-swing counts | 2024+ | probe first (below) |
| Savant batting stance | stance metrics | 2025+? | probe first |

**Savant probe (phase 0, small).**
- Do the bat-tracking and stance leaderboards accept date ranges?
- If not, use weekly season-to-date snapshots with counts, and difference them (cumulative totals
  minus last week's) to get windows.
- Use the existing `psmodel/http.py` guards: Savant has silently ignored parameters before.
- Fetch only what the test and the board need.

## Metrics (first list; the test prunes it)

**Pitchers**
- Primary fastball velocity, spin, IVB and extension.
- Whiff%, CSW%, zone% and chase%.
- Pitch mix: a new pitch, or a usage share moving by 10 points or more.

**Hitters**
- Average EV and EV90 (top-end exit velocity).
- Hard-hit%, barrel% and sweet-spot%.
- Average LA and pulled-air%.
- Chase% and whiff%/zone contact.
- From Savant: bat speed, swing length and attack angle.

**Watch:** stance, plus anything the test can't support yet.

## Signal

- **Windows:** 14 and 30 days, by date. The test picks which one each metric uses.
- **Baseline:** prior-season level blended with season-to-date before the window, weighted by sample
  size.
- **Change:** window minus baseline. The noise is the expected spread for that sample size: pitch
  count, swings or batted balls.
- **Flag:** the change is large against the noise *and* above a practical minimum (for example
  velocity +1.0 mph). The test sets both cutoffs for each metric.
- **Direction:** fallers too, not just risers. A faller tells you when to sell your own players.

## Test against past seasons (Python, in `prospects-model/`, offline)

- **Checkpoints:** every 2 weeks from May 1 to Aug 15, in seasons 2021–2026. 2020 is used only as a
  baseline.
- **At each checkpoint:**
  1. Compute every flag, using only data up to that date.
  2. Score the rest-of-season outcome against the pre-flag level, for flagged players and the
     matched controls.
- **Fit and holdout:** cutoffs are chosen on **2021–2024** and confirmed on **2025–2026**. Bat
  tracking only has 2024–26, so for bat tracking use 2024 to fit and 2025–26 to confirm. Report that
  it is thin.
- **Output, per metric:**
  - hit rate against the control rate, and the size of the lift
  - number of flags per checkpoint
  - **a verdict:** tested (keep), weak (watch) or no edge (drop)
- **Files:**
  - Report: `prospects-model/cache/statcast_trends_report.txt`.
  - Calibration file the page reads: `data/statcast_calibration.json`.
- **Checkpointing:** save each season's frames and flags as JSON, skip finished seasons on relaunch,
  and add `--force` to redo.

## Live pipeline (Apps Script, `scripts/hotstats.gs` or a sibling file)

- **Daily job:**
  - Read the schedule for yesterday, then each game's feed.
  - Sum each player's tracking for the day. Store counts and sums, not averages, so windows add up
    correctly.
  - Append the result to `data/statcast_daily.json`. Keep the current season only and store it
    compactly.
- **Size and runtime:** check both against Apps Script limits during the build (about 15 games a day,
  6-minute runtime).
- **Weekly job:** the Savant pull, if the probe says it works.
- **Baseline file:** `data/statcast_baseline.json`, the prior-season levels for each player, built in
  Python each offseason.

## Page (`hot.html` + `hotboard.js`)

- **Skill badges next to existing rows.**
  - Example: "▲ velo +1.6 (real 62%)".
  - Tested badges show the hit rate; watch badges say "untested".
- **A Risers / Fallers view.**
  - It lists flagged players, filterable by rostered status, free agents, and the user's own team.
  - Lead with players whose skills *and* results are both up.
- **Testable before April:** replay the page on the 2026 data from the cache.

## Tests

- Node tests for the signal math in `hotboard.js` (windows, noise, flag rule).
- Python tests for the aggregation (per-pitch rows to player-day sums) and the control matching.

## Left to the builder

- Exact cutoffs (the test sets them).
- File formats and compaction.
- Badge wording and placement.
- Whether to replace Hot board columns or add new ones.
