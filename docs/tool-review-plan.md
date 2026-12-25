# Tool review plan: our tool vs. a league-mate's (draft, 2026-12-15)

Goal: an unbiased scored comparison of two Claude-built Ottoneu valuation tools. Accuracy matters most;
features and quality also count. Each side's methods stay secret except what its owner chooses to share.
Outputs: one **public scorecard** plus one **private report** per owner.

## Judge setup (decided 2026-12-15: code is shared)

The user and the friend trust each other not to open each other's files, so the judge gets both code zips.
That makes the review better, not just possible:

- **Same inputs for both models.** The judge can run both engines on one identical set of projections and
  rosters. Accuracy gaps then come from the models, not from one side having fresher data.
- **Code quality and testing can be checked directly** instead of self-reported.

What trust does not cover, so the plan still handles it:

1. **The judge chat's own memory.** If it runs inside either project folder it loads that side's
   CLAUDE.md and memory and starts out favouring that tool. Run it in a **new empty folder outside both
   projects**, with the tools renamed Tool A / Tool B.
2. **One judge is one opinion.** Run the same judge prompt twice, once on each of your computers, with the
   A/B order swapped. Where the two runs agree, trust the result; where they don't, look closer.
3. **The runner sees the transcript.** It shows both tools' internals as the judge reads them. Don't scroll
   it; delete the session after saving the reports.
4. **Leaks through the reports.** The judge instructions limit what each report may contain (below). Each
   owner reads their private report before anything public goes out.
5. **What goes in the zip.** Code, docs and tests only. Leave out secrets and personal data (API keys,
   `.env`, saved credentials, browser exports) and bulky caches (`audit/cache/`, raw stat dumps). Each
   side's Claude builds the zip from an explicit list of included files.

## Fair accuracy test

- **Same players, same date, same format.** Both tools export a CSV:
  `name, mlbam_id, type (H/SP/RP), next_season_value, long_term_value (optional)`, for every player rostered
  in the league plus the top free agents, as of an agreed date. List them in dollars at the tool's own
  scale. The judge rescales both to the same total, so scale choices don't matter.
- **A neutral yardstick, not either tool's own formula.** Realized value = standings points from actual
  stats, using this league's final 2026 standings as the conversion. A simple, published method neither
  tool uses internally, agreed in advance.
- **Multi-season test (added 2026-12-15; proposed as the main accuracy score).** Neither side has saved
  projections from past seasons, only MLB stats, so both tools get the **same simple projections**:
  - **Inputs:** Marcel projections for each season, built from first-party MLB Stats API season totals
    (weights 5/4/3 on the last three seasons, regression toward league average, an age adjustment).
    Scored seasons are 2016–2025, skipping 2020, so about nine seasons.
  - **The input pack** (built by our side's Claude, shared in full with both): one CSV per season with the
    same columns for both tools (`mlbam_id, name, type, PA, AB, H, BB, HBP, SF, HR, R, TB` for hitters;
    `IP, SO, ER, H, BB, HR, GS` for pitchers), each season's actual lines for scoring, and the script that
    built it, so the friend's Claude can check it.
  - **Run:** each tool values every season from that season's file alone, as if it had not happened yet,
    in a generic 12-team 4x4 pool with no league rosters.
  - **Score:** the same metrics and yardstick as below, averaged across seasons, with season-to-season
    spread reported.
  - **Why:** about nine seasons instead of one partial one, mostly untouched by either side's tuning, and it
    isolates the shared core skill: turning projections into values.
  - **Not tested here:** roster fit, keeper plans and trade tools (no league rosters before 2024), and the
    choice of projection system (Marcel is cruder than Steamer/ZiPS). The 2026 snapshot covers the latter.
  - **Proposed split of the 50% accuracy weight:** 35% multi-season, 15% 2026 snapshot.
- **2026 snapshot test, decided 2026-12-15: a backtest of today's models.** Only the current versions of both tools
  are judged, never older versions. The judge runs both engines on the **same inputs**: our saved snapshot
  of projections and rosters from **2026-06-01** (our earliest is 2026-05-24; early June gives a clean
  month start). It then scores their values against what players actually did over the rest of 2026.
  Each side ships a small adapter in `HOW-TO-RUN.md` so its engine can read those input files.
  - Caveat to state in the report: both tools were probably tuned partly on 2026, so this flatters both.
    It is still a fair comparison because both are scored on the same footing.
- **Bonus, if 2027 is played:** freeze both tools' value files at the 2027 preseason, exchange their
  sha256 hashes, and score after the season. A labor lockout could delay or shorten 2027. A short season
  still works for rank-based metrics; a cancelled one just means no bonus.
- **Metrics:**
  - rank correlation with realized value;
  - mean absolute error after rescaling;
  - calibration by price tier;
  - hit rate on "buy/sell" calls: each tool names its 15 most underrated and 15 most overrated players.
- **Trade test (optional):** the 2026 trades are public within the league. Each tool says, for each trade,
  which side won by its values; the judge scores against realized value.

## Rubric (agree on weights before anything is exchanged)

| Area | Weight | Judged from |
|---|---|---|
| Accuracy (tests above) | 50% | value files vs. realized results |
| Trade tools (finder/analyzer usefulness, realism) | 15% | write-up + screenshots + a shared set of 5 trade scenarios each tool evaluates |
| Breadth of features | 10% | write-up + screenshots |
| Evidence and testing (how assumptions were checked) | 10% | write-up + code + running the tests |
| Usability and upkeep (daily updates, speed, mobile) | 10% | write-up + screenshots |
| Clarity of reasoning | 5% | write-up |

## What each side's Claude writes

1. `public-summary.md`, shareable: the feature list, the data sources at category level, the scoring
   format handled, and a one-paragraph approach overview with no formulas.
2. `judge-dossier.md`, seen only by the judge: assumptions, key decisions and why, what was tested and
   how, known weaknesses. Fixed headings so the two are comparable, plus a word limit so length doesn't
   win.
3. `values_<date>.csv` (+ sha256), and screenshots of the main pages.
4. Code zip (allow-listed files only, see above) and a `HOW-TO-RUN.md` so the judge can run the engine on shared inputs.

## What the judge produces

- **Public scorecard:** total and per-area scores, test results (numbers only), and two or three
  high-level contrasts per area ("Tool A models roster fit; Tool B does not"). No formulas, constants or
  data-source specifics.
- **Private report per owner:**
  - where your tool lost points;
  - two or three ideas worth stealing, described at the level of *what* the other tool does, never *how*;
  - a short "shareable highlights" list of your own good decisions you can choose to send the other owner.
- **Judge instructions:** one fresh chat, no project context or memory, both dossiers in the same
  template, presented as Tool A / Tool B in random order, rubric fixed before reading.

## Decisions needed from the user and the friend

1. ~~Judge setup~~ decided: code shared; judge run twice, outside both projects.
2. ~~Accuracy~~ decided: backtest of current models on the 2026-06-01 snapshot (rest of 2026); a 2027
   forward test is a bonus if the season happens.
   Added: the multi-season Marcel test (2016–2025); the proposed 35/15 split needs the friend's OK.
3. Rubric weights.
4. The neutral yardstick for realized value (proposal: standings points from actual rest-of-2026 stats,
   converted with this league's final 2026 standings).

## Our side's preparation (once the decisions are made)

- Export our values with `calculateDynastyValues` at the agreed date.
- **Checked:** our earliest saved projections and rosters are from 2026-05-24 (`audit/cache/snapshots.json`),
  and (corrected 2026-12-25) that commit's `proj_hitting/pitching.csv` hold FULL-SEASON, PRESEASON 2026 lines
  with ADP, not rest-of-season: Ponce still has 136 IP and he was hurt on March 30. The projection system is not
  named in the file. So a preseason 2026 backtest IS possible (`git show 48880ff:data/proj_hitting.csv`);
  true rest-of-season files start 2026-06-07. Tests that treated 2026-05-24 as rest-of-season
  (MODEL.md: ZiPS weight, predicted vs realized; audit process grades before June 7) should be re-checked.
- **Our 2026 results are not a clean test of us:** in December 2026 we tuned the starter curve, the aging
  of hitters 33+ and the middle-team trade weights on 2026 data. Disclose this; it is why the forward 2027
  test should be the one that decides the result.
- Write `public-summary.md` and `judge-dossier.md` from MODEL.md. Be candid about weaknesses (offseason
  acceptance untested, one season of real-production checks).
