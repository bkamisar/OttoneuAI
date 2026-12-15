# Proposal: head-to-head review of our two Ottoneu tools

**Draft for discussion, December 2026.**

## Goal

A fair, scored comparison of our two Claude-built Ottoneu valuation tools. Accuracy counts most; features,
testing and usability also count. Each of us keeps our methods private except what we choose to share.

The review produces:
- one **public scorecard** we can both see;
- one **private report** for each of us.

## How the judging works

We trust each other not to open each other's files, so the judge gets both tools' code. That allows two
things:
- **Same inputs for both tools.** The judge runs both tools on one identical set of projections and rosters,
  so any accuracy gap comes from the models, not from one of us having fresher data.
- **Code and tests are checked directly**, instead of being self-reported.

Safeguards for what trust doesn't cover:

1. **Judge bias.** Claude reads a project's notes and memory when it runs inside that project's folder, so a
   judge run inside either folder would start out favoring that tool. The judge runs in a **new, empty folder
   outside both projects**, with the tools renamed Tool A and Tool B.
2. **One judge is one opinion.** We each run the same judge prompt on our own computer, with the A/B order
   swapped. Where the two runs agree, we trust the result; where they don't, we look closer.
3. **The transcript shows both tools' internals.** Whoever runs the judge doesn't scroll through it, and
   deletes the session after saving the reports.
4. **Leaks through the reports.** The judge's instructions limit what each report may contain (see below).
   Each of us reads our own private report before anything goes public.
5. **What goes in the zip.** Code, docs and tests only, from an explicit list of files. No passwords, API
   keys, saved logins or personal data, and no bulky data caches.

## Accuracy tests

All tests use one neutral yardstick, agreed in advance and used internally by neither tool. Proposal: turn
each player's actual stats into **standings points**, using our league's final 2026 standings as the
conversion.

Each tool lists values in dollars at its own scale. The judge rescales both to the same total, so scale
choices don't matter.

### 1. Multi-season test (proposed as the main score)

Neither of us has saved projections from past seasons, only past stats, so both tools get the **same simple
projections**.

- **Inputs:** Marcel projections for each season, a standard public formula that weights the last three
  seasons, pulls toward league average and adjusts for age. They are built from MLB's own season stats.
  Scored seasons are 2016–2025, skipping 2020, so about nine seasons.
- **The input pack:** shared in full with both of us. One file per season with the same columns for both
  tools, each season's actual results for scoring, and the script that built it, so either of us can check
  it.
- **How it runs:** each tool values every season from that season's file alone, as if it hadn't happened
  yet, in a general 12-team 4x4 player pool with no league rosters.
- **Scoring:** results averaged across seasons, with season-to-season spread reported.
- **Why it's the main test:**
  - About nine seasons instead of one partial one, so luck matters much less.
  - It is mostly untouched by tuning: neither of us has tuned on 2016–2024.
  - It isolates the shared core skill, turning projections into values.
- **What it can't test:** roster fit, keeper plans and trade tools (there are no league rosters before
  2024), or the choice of projection system (Marcel is cruder than Steamer or ZiPS). Test 2 covers the
  projection choice.

### 2. 2026 snapshot test

- **Inputs:** today's versions of both tools run on the same saved snapshot of projections and league
  rosters from June 1, 2026.
- **Scoring:** values compared with what players actually did over the rest of 2026.
- **Adapter:** each of us includes short run instructions (`HOW-TO-RUN.md`) so the judge can feed our tool
  those files.
- **Caveat:** we have probably both tuned partly on 2026 results, which flatters both tools. It is still a
  fair head-to-head because both are scored the same way.

### 3. Bonus: 2027 forward test (if there's a season)

- **Lock in:** each tool exports its values at the 2027 preseason. We swap fingerprints (sha256 hashes) of
  the files so neither can be changed later, and score them after the season.
- **Lockout:** a shortened season still works for ranking accuracy; a cancelled one just means no bonus.

### Metrics, for every test

- Rank correlation with realized value.
- Average dollar error after rescaling.
- Calibration by price tier: do $5, $15 and $30 players deliver what they're priced at?
- Hit rate on buy/sell calls: each tool names its 15 most underrated and 15 most overrated players.

### Optional: trade test

For each 2026 trade in our league, each tool says which side won by its values, and the judge scores those
calls against what actually happened.

## Scoring rubric (agree on weights before anything is exchanged)

| Area | Weight | Judged from |
|---|---|---|
| Accuracy: multi-season test | 35% | value files vs. actual results |
| Accuracy: 2026 snapshot test | 15% | value files vs. actual results |
| Trade tools (usefulness, realism) | 15% | write-up, screenshots, and 5 shared trade scenarios both tools evaluate |
| Breadth of features | 10% | write-up + screenshots |
| Evidence and testing (how assumptions were checked) | 10% | write-up, code, and running the tests |
| Usability and upkeep (updates, speed, mobile) | 10% | write-up + screenshots |
| Clarity of reasoning | 5% | write-up |

## What each of us provides

1. **`public-summary.md`** (shareable): features, data sources at category level, and a one-paragraph
   overview of the approach with no formulas.
2. **`judge-dossier.md`** (judge only): assumptions, key decisions and why, what was tested and how, and
   known weaknesses. It follows fixed headings so the two are comparable, with a word limit so length
   doesn't win.
3. **Value files** for each test, plus screenshots of the main pages.
4. **A code zip** (listed files only) and `HOW-TO-RUN.md`.

## What the judge produces

- **Public scorecard:**
  - total and per-area scores;
  - test results, numbers only;
  - two or three high-level contrasts per area, for example "Tool A models roster fit; Tool B does not."
  - No formulas, settings or data-source specifics.
- **Private report for each of us:**
  - where your tool lost points;
  - two or three ideas worth borrowing, described as *what* the other tool does, never *how*;
  - a short list of your own good decisions that you can choose to share with the other person.
- **Judge rules:** a fresh chat with no project context or memory, both dossiers in the same template,
  the tools presented as Tool A and Tool B in random order, and the rubric fixed before reading anything.

## To decide together

1. Rubric weights (the table above is a starting point).
2. The yardstick for actual value (proposal above).
3. Whether to include the optional trade test.
4. Who builds the shared input pack for the multi-season test, and how the other checks it.
