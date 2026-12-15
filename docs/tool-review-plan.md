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
- **Two tests:**
  - (a) **Backtest 2026:** values using only data available on an agreed date, scored against the rest of
    the 2026 season. Fast, but each tool must be able to reproduce past values, and any tool tuned on 2026
    has seen the answers. Our earliest saved data is 2026-05-24, so for us this is rest-of-season only.
  - (b) **Forward test 2027 (definitive):** freeze both value files now, hash them (`sha256`) and exchange
    the hashes, then score after the 2027 season. Nobody can tune to the answer.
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
2. Accuracy: backtest 2026, forward 2027, or both. If the backtest: the cutoff date.
3. Rubric weights.
4. The neutral yardstick for realized value, and the export date for the value files.

## Our side's preparation (once the decisions are made)

- Export our values with `calculateDynastyValues` at the agreed date.
- **Checked:** our earliest saved projections and rosters are from 2026-05-24 (`audit/cache/snapshots.json`),
  so we cannot run a preseason 2026 backtest; the earliest is rest-of-season from late May.
- **Our 2026 results are not a clean test of us:** in December 2026 we tuned the starter curve, the aging
  of hitters 33+ and the middle-team trade weights on 2026 data. Disclose this; it is why the forward 2027
  test should be the one that decides the result.
- Write `public-summary.md` and `judge-dossier.md` from MODEL.md. Be candid about weaknesses (offseason
  acceptance untested, one season of real-production checks).
