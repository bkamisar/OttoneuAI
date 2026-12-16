# Handover — 2026-12-15

For a new Claude Code chat picking up this project. Read this file first, then `MODEL.md`
("Wholesale review" and "Checked against real results" (a)–(f)) for the details behind each number.

## Where things stand

- Branch `main`, everything committed and pushed through `4b6541a`. GitHub is 2 commits ahead
  (daily automatic data updates): pull in GitHub Desktop first. Never git push/pull/fetch from the CLI.
- Tests: `node --test audit/test/*.test.js` → 123 pass.
- **Not yet checked in a browser:** the roster page (Plan column, Other leagues column), the trade
  targets page (Other leagues column), the trade finder and trade page after today's changes. The preview
  tool tends to hang; ask the user to open the live site, or try the in-app browser on the GitHub Pages URL.

## What was done in the last session (all in MODEL.md)

1. Five valuation fixes; "your side" of a trade scored in **lineup dollars** (what a player adds to a
   real lineup), salary charged at `CAP_DOLLAR_VALUE` = 0.6 per $.
2. **Roster-specific "worth to you"** (`rosterLineupValues`, `fieldedRoster` in shared.js).
3. **Keep/Cut plan column** on the roster page (offseason); the finder, trade page and cap plan use it.
4. Checks against real results, each recorded in MODEL.md:
   - (a) partner view vs 31 real 2026 trades: held, no change.
   - (b) lineup curve on real 2026 production: hitters confirmed (0.87 above $5.50); **starters fixed**
     (1.0 above $4).
   - (c) relievers not overvalued.
   - (d) injury/aging: projections already price next season; **hitters 33+ later seasons fixed**
     (AGE_STEP 0.65).
   - (e) trade acceptance: contenders buy / rebuilders sell as assumed; **middle teams now priced like
     sellers** (long-term lens, weights 0.3 / 1.0); consolidation premium 0.15 confirmed.
   - (f) **Other leagues' prices**: `data/avg_salaries.csv` (Ottoneu average salaries, ~24 similar 4x4
     leagues) and an "Other leagues" column on roster + targets. Display only.

## Rolling Statcast trends (in progress, 2026-12-15)

- **Spec:** `docs/superpowers/specs/2026-12-15-statcast-trends-design.md`
- **Plan:** `docs/superpowers/plans/2026-12-15-statcast-trends.md` (see its "Amendments" section)
- **Ledger:** `.superpowers/sdd/2026-12-15-statcast-trends/progress.md` (git-ignored; rulings are there)

**Done (Tasks 1-5 plus extras):**
- Player-day records from the game-feed cache, 2020-26.
- Flag rule, 27 metrics.
- Calibration on 2021-24, holdout 2025-26, in `data/statcast_calibration.json`.
- Savant bat tracking, swing path and stance, fetched at 10s intervals (cached).
- An early-evidence tier in `data/statcast_early.json`.

**Tested signals:**
- **Hitters:** EV90 up/down, bat speed up, hard-swing rate up.
- **Pitchers:** FB velocity up, pitch-mix shift, CSW% down.

**Early evidence (2027 is the holdout):**
- Stance angle returning toward last season's: +.054 OPS; +.092 when last season was better.
- EV90 up with a stance change.

**Swing path, stance and the other metrics** on their own are weak: show as untested.

**Next: Tasks 6-10.** Live baseline/replay files, the JS flag rule with a parity test, the Apps Script daily
job plus a weekly Savant job (bat, swing path and stance: 6 requests a week, 10 s apart), the Hot board
badges and Risers/Fallers view, then docs. These are mostly mechanical.

## Open items, in priority order

1. Browser check of the pages above.
2. **Tool review with the user's friend.** Plan in `docs/tool-review-plan.md`. Waiting on the user and
   friend on the rubric weights and the realized-value yardstick. Decided: code is shared, and the judge runs
   twice in a folder outside both projects. The main test is a backtest of the current models on the
   2026-06-01 snapshot; a 2027 forward test is a bonus if the season happens (possible lockout).
   Also a multi-season test on shared Marcel inputs (2016–2025). **Building that input pack is the
   natural first task** (Marcel was built once before for the star test, in the old session's temporary scratchpad, which may be cleared, so plan to rebuild it in the repo;
   the MLB season totals it used are first-party Stats API data).
3. **ZiPS 2027** (probably January): rerun `node tools/build_proj_flags.js` and
   `node tools/build_market_2026.js`; update `FROZEN_ZIPS` each fall. Ideally before the cut deadline.
4. **Refresh `data/avg_salaries.csv`** before trade season / the auction. Ottoneu blocks scripted
   downloads of `averageValues?export=csv&gameType=1` (Cloudflare). Read it through the in-app browser
   instead, which needs the user at the computer to approve ottoneu.fangraphs.com. Fetch the CSV
   same-origin in the page with `javascript_tool`, then write the file. Never bypass the bot check.
5. ~~Offer log~~ — dropped 2026-12-15 (user: too much upkeep). Cheaper substitute: once trade season
   ends, rerun the acceptance check on the offseason trades that went through (in the transaction log).
   That shows only accepted trades, never rejections.
6. Lower: prospect outcome ranges; pitcher aging 36+.

## User's own roster notes (as of 2026-12-15)

- Plans to cut Seager ($21) and probably Tucker / Freeman / Springer / Riley / Ruiz / Arnold. Seager,
  Freeman and Tucker are priced $9–11 **above** our values by other leagues: shop them before cutting.
- Grant Taylor and Adrian Morejon may move into rotations. Taylor is already flagged (Steamer 145 IP as a
  starter vs ZiPS 59 IP); Morejon is valued as a reliever by both systems.

## How to work with this user (also in memory)

- Honest pushback, not a yes man. Evidence before changes; say when evidence is weak.
- Work inline (no subagents unless asked); keep output tight; the user is often on Remote Control.
- Commit locally after each logical batch with a descriptive message; the user pushes via GitHub Desktop.
- First-party data only; prove the need before big downloads; phase checkpointing for long scripts.
- Strongest model for planning/statistics.
