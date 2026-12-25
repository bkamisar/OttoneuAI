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

## Rolling Statcast trends (built 2026-12-15; goes live Opening Day 2027)

- **Spec:** `docs/superpowers/specs/2026-12-15-statcast-trends-design.md`
- **Plan:** `docs/superpowers/plans/2026-12-15-statcast-trends.md` (see its "Amendments" section)
- **Method and results:** the "Rolling Statcast trends" section of MODEL.md

**What it does:** `hot.html` gets a View switch (Production / Skill risers / Skill fallers) and a "skills"
chip on production rows. Each player's last 14/30 days are compared with their own baseline (last season
plus this season before the window). Three tiers:
- tested: ▲/▼ with "real X% vs Y%";
- early evidence: ↺ stance back toward last year's, ★ EV90 up with a stance change;
- untested: △/▽, shown only when results moved the same way.

To see it now, open `hot.html?replay=1` (the 2026-07-15 replay; Tatis shows the stance-return badge).

**Pre-season script update (one session with Claude, March 2027).** The user does all the Apps Script work in one
pass, with Claude checking each script against the repo copy. The steps below, plus:
- `statcastdaily.gs` changed after the first paste: on 2026-12-23 it gained fly-ball EV fields (hitters) and
  contact-allowed fields (pitchers). Paste the current repo version. An old copy leaves the fly-ball badge and
  pitcher Buy low / Sell high empty.
- Swap the Apps Script GitHub token for a fine-grained one: OttoneuAI repo only, contents read/write, 1-year expiry.
- Confirm every other `.gs` file in `scripts/` matches what is pasted in Apps Script.

**User's steps before Opening Day 2027:**
1. Paste `scripts/statcastdaily.gs` into the Apps Script project (same project as updaters.gs).
2. Run `statcastDailyTest()` once. It logs 2026-07-12 and pushes nothing.
3. Add triggers: daily about 7am ET on `statcastDaily`, weekly on Monday about 8am ET on `statcastWeekly`
   (12 Savant requests, 10 s apart).
4. `data/statcast/baseline_2027.json` is already built. Next winter, run
   `python trends_live_files.py --baseline 2028`.

**Grading in 2027:** `python trends_run.py --seasons 2027` regrades the signals on 2027 data. The early-evidence
tier is the one to watch: 2027 is its first true holdout.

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
   `node tools/build_market_2026.js`, then `python outcome_chances.py --write` in prospects-model/; update `FROZEN_ZIPS` each fall. Ideally before the cut deadline.
   - Before Opening Day, decide how the later-season correction carries into the season (it is offseason-only;
     MODEL.md "Projection intake and later seasons", item 4), and add FanGraphs player ids to the projection CSVs
     (`hitRow` / `pitRow` in updaters.gs, column `fgId`): the engine already matches on them first.
   - `data/proj_oopsy_*.csv` is a one-time snapshot (2026-12-25). Ask the user before adding it to the daily script
     or downloading it again; until then it ages while Steamer updates.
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
