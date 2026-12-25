# MODEL.md — How the Ottoneu Tool Suite Computes Everything

Reference for maintaining `shared.js` and the trade tools. Read this before
changing any valuation math. Last full audit: 2026-07-04 (league-wide output
audit; every section below was verified against live league data that day).

League context: 12-team Ottoneu **4×4** (R / HR / OBP / SLG · K / HR9 / ERA /
WHIP), $400 cap per team, 1,500 IP season cap, dynasty (keep-forever) format.
Because it's 4 hitting + 4 pitching categories, scoring opportunity is split
~50/50 — do not "fix" hitShare toward the 5×5 folk value of 60-65%.

---

## 1. Data feeds

| File | Source | Cadence |
|---|---|---|
| `data/proj_hitting.csv` / `proj_pitching.csv` | Google Apps Script → FanGraphs Steamer: **rest-of-season** (`steamerr`) in season, **next season's preseason** (`steamer`) in the offseason (Sep 29 → Mar 27) | daily ~8:57 ET |
| `data/standings.csv` | Apps Script → Ottoneu `standingsMeter` AJAX | daily ~7:32 ET |
| `data/roster.csv` | Apps Script → Ottoneu `rosterexport?csv=1` | daily (trigger) |
| `proj_*_y1/y2.csv` | Apps Script → FanGraphs ZiPS `zipsp1`/`zipsp2` (full-season; empty from FanGraphs' early-November rollover until that winter's ZiPS release — the row guard keeps the last good files) | weekly (trigger) |
| `data/prospects.csv` | Apps Script → FanGraphs Board `prospects-list-combined`. **Board is Cloudflare-blocked (403) since ~2026-08-24; file frozen at that snapshot** | manual export until it reopens |
| `data/prospects_stats_hitting.csv` / `_pitching.csv` | same Board call (`dataStats`); frozen with it | see above |

Key fact that shapes everything: **Y0 projections are REST-OF-SEASON** (what's
left, not the full year), while **Y1/Y2 files are full-season**. Several past
bugs came from conflating these.

Pages load CSVs via `autoLoadFromRepo()` (retries transient failures; stamps
real last-commit time via the GitHub commits API, cached 30 min). Manual
browser uploads of repo-managed files get overwritten on next page load — keep
the repo fresh instead.

`standingsMeter` returns ONLY the 8 category totals. Per-team Games/IP are
calendar-estimated and uniform (a known approximation; don't chase real
per-team values — the endpoint doesn't have them).

## 2. Y0 player valuation (`calculateAllValues`)

SGP model: a player's value = standings-gain-points above replacement × $/SGP.

1. **Team aggregation** — per team: `optimizeHitterLineup` (12 active slots under
   a **PA budget**; ranked by `HIT_RANK_W` rate quality, not volume — see §3),
   `selectPitchers` under an innings budget. **The Y0 budget is
   `IP_MAX × rosProrationFactor()`** (the league cap's remaining share,
   ~694 IP in early July). Without this cap the team-SO stdev was 191.6 (vs
   HR's 17.4) because rosters hold 655–1,172 RoS IP, and strikeouts became
   nearly worthless in SGP terms. Y1/Y2 passes use the full 1,500.
2. **SGP denominators** — `leagueSGPDenoms()`: the spread between teams in the
   league's REAL final standings (`SGP_DENOMS`, see "Valuation review" below).
   Until 2026-11-16 this was the stdev across the 12 PROJECTED teams
   (`calcSGPDenoms`), which overvalued every pitcher ~1.7x.
3. **Replacement level** — `FA_BASELINES`: the averaged stat line of the top
   free-agent cohort (8 hitters ≥100 PA / 10 pitchers ≥30 IP, ranked by
   `valProxy`). "Replacement = best freely available alternative." Computed
   per projection year. Fallback: weakest roster quartile (unit tests).
4. **Player SGP** (`calcPlayerSGP`) — marginal vs an FA filling the SAME
   playing time: counting stats compare against the baseline **pro-rated to
   the player's PA/IP** (`paRatio`/`ipRatio`); rate stats scale by
   `pa/avgPA` (or `ip/avgIP`). Both halves now use consistent volume. (Before
   this, a 184-PA catcher ate a full-time FA's HR/R totals as a penalty →
   Will Smith valued $1 while 156-PA Judge got $24.)
5. **Dollars** — reserve $1 × rostered players (~$480), distribute the rest of
   the $4,800 pool by SGP share. The hit/pitch **split** comes from *starter*
   SGP only (lineup + capped pitcher pool) — rosters hold more pitching volume
   than the cap allows on the field, and using all rostered SGP tilted the
   split. **Rates** still divide by all positive SGP so the pool is conserved.
   Every rostered player WITH a matched projection gets a $1 floor; FAs don't
   (no roster spot), and unmatched (`noProj`) rostered players get no entry at
   all — they are also excluded from the $1 reserve, which is what keeps the
   pool conserved (2026-07-19 audit, finding 3).
6. **Two-way players** (type `H` with `projP` ≥ 30 IP): pitching SGP added on
   top of hitting SGP. Valid because hit/pit $-rates are close by construction.

### Offseason mode (added 2026-11-15)

Between seasons (after Sep 28, before Mar 28) `rosProrationFactor()` returns **1.0** (the whole next
season lies ahead; it used to return 0, which shrank every PA/IP budget to the 10% floor) and
`loadCurrStandings()` returns **null**, so standings/targets/bid value next season on projections
alone instead of adding last season's final standings. "This season" (Y0) = next season's preseason
Steamer; Y1/Y2 = the following years. The Apps Script source is `scripts/updaters.gs` (paste over the
project's main file); it refuses to push a projection file with < 1,000 rows (< 500 for ZiPS
multi-year), which is what blanked every projection file on 2026-11-01 / 11-04.

**Offseason anchor @ 2026-11-15, SUPERSEDED by "Valuation review" below (Steamer 2027 Y0, proration 1.0):** pool $4,800, hitShare 48.5%,
Ohtani $70 / Judge $64, top arms Misiorowski $94 / Skubal $90 / Sale $87 — aces ~20% above the ZiPS Y1
anchor below (Steamer is more bullish on elite arms), 531/534 rostered matched.

**Offseason trade economics (2026-11-15):** cap must be met by the January cut deadline; cuts before it
are free. In the offseason (`isOffseason()`) targets.html and trade.html value a player at
`offseasonValue(surplus)` = surplus floored at $0 (bad contracts are $0, never negative), and price cap room
as money: `teamCapPlan()` gives each team a $-per-cap-dollar rate = `CAP_DOLLAR_BASE` (1/0.8 − 1 = 0.25)
plus, if its positive-surplus players alone exceed $400, the surplus/salary of its marginal forced cut.
`AUCTION_PRICE_RATIO` 0.8 comes from the March 2026 auction: $15+ players cleared at 0.64–0.92× their
May-2026 model value (109 buys matched). Realized production was rejected as the yardstick (injury
noise: Yordan's 48-game 2025). At launch every team's keepers fit under $400, so every rate is 0.25.
**Revised same day (user review):** salary is charged ONCE, at the cap rate c = 0.25, inside each player's
offseason trade value: `offseasonTradeValue(value, cost, c)` = max(0, value − c·cost). The first version
charged salary at $1 (surplus floor) AND added the cap term — double counting, and it made Judge ($59 at
$62) worth $0. The cap-room line is now display-only. Partners' view (fairness filter, "their" lens) blends
`MARKET_BLEND` 25% of the player's ACTUAL 2026 value (data/market_2026.csv from
`node tools/build_market_2026.js`, MLB Stats API daily cache, valued by the same engine); your own view
stays projection-only. The 2026 line is RATES, not totals: actual 2026 rates spread over 2027 projected
playing time (injured stars who raked when healthy keep credit: Judge $21 → $41, Soto $33 → $44), and the blend
is scaled by Sample = min(1, PA/500 or IP/150) so a short stretch gets a smaller say.
Assumption to watch: if many teams cut fair-priced stars, the March 2027 auction has far more money than
2026's ($995 spent) and the 0.8 ratio will rise.

**1B / UTIL fix (2026-11-15):** `HIT_POS_DEPTH['1b']` 12 → 24 (the 1B slot + the UTIL slot, which 1B/DH
bats fill), and `hitterSGP` floors every hitter at the general (UTIL) baseline — a 1B-only bat can always
play UTIL. Before: Freeman $1 vs Yandy Díaz (UTIL-only, same line) $22; Olson $11, Alonso $19. After:
Freeman $14, Olson $25, Alonso $32, Kurtz $60; hitShare 48.5% → 49.8%.

**Projection flags + ZiPS fills (2026-11-15):** `node tools/build_proj_flags.js` compares Steamer Y0 with
ZiPS for the same season (last pre-rollover zipsp1 from git history) for established players (200+ PA /
50+ IP in their best season of 2024–26) and writes `data/proj_flags.csv` plus `data/proj_fills_*.csv`.
`zips-fill` = rostered player Steamer has at a placeholder (≤10 PA / ≤5 IP) — `autoLoadFromRepo` swaps in
the ZiPS line while the placeholder remains (Ramírez, Greene, Ragans, Mason Miller, Dollander, Falter);
`steamer-zero` = same case unrostered (flag only, so free agents don't inflate replacement level);
`workload` = |Steamer − ZiPS| ≥ 250 PA / 60 IP. Pages show a yellow chip via `addProjFlag()` (trade,
targets, roster, bid, fa); hover for the numbers. Re-run when Steamer moves or ZiPS 2027 preseason lands
(point `ZIPS_SOURCE` at it then).

### Valuation review (2026-11-16) — three changes, measured together

1. **Real-standings SGP denominators.** `SGP_DENOMS` = stdev of each category across teams that reached
   1,250 IP, averaged over `data/standings-final-2024..26.csv` (`node tools/build_sgp_denoms.js`; a test
   pins the constants to the files). The spread between PROJECTED teams was 0.53–0.77x of real for
   K / HR9 / ERA / WHIP and 0.93–1.23x for R / HR / OBP / SLG, because projections regress pitching harder.
   The sub-1,250 IP teams are left out of all eight categories: they are abandoned teams (1,367 games vs
   ~1,940), not part of the race. In season the counting denominators scale by `rosProrationFactor()`
   (a rest-of-season line adds that share of a season's R/HR/K; rate effects are already volume-weighted).
   The same denominators drive trade math: targets.html (`tfBuildContext`, `simCtx.denoms`) and bid.html.
   `calcSGPDenoms` survives only for the audit, where the teams ARE real final teams.
2. **Offseason hitter replacement = post-auction boundary.** In the offseason today's free agents are not
   free: they are sold in March (Vladimir Guerrero Jr., cut 9/27, sat in the "free agent" cohort and set
   replacement at the ~140th-best bat; 52% of rostered players read $1). `computeFABaselines` now takes the
   Y0 hitter cohort from the 8 bats ranked just after the N the league rosters (N = rostered bats with
   100+ PA). Pitchers keep the free-agent cohort: the boundary cohort for arms is reliever-heavy (77 IP)
   and, through the K workload scaling, crushed starters (top arm $31 when tried).
3. **(Changed 2026-12-25, see "Projection archive tests")** **Offseason "this season" = 50/50 Steamer + ZiPS** (`blendProjections`, applied in `autoLoadFromRepo`
   while `isOffseason()`). Preseason Steamer had 44 rostered SP at 170+ IP (Misiorowski 183 vs ZiPS 116).
   ZiPS rows come from `data/proj_zips_*.csv`, written by `tools/build_proj_flags.js` (today: the last
   pre-rollover ZiPS 2027, 2026-10-28; point `ZIPS_SOURCE` at the preseason release when it lands and
   re-run). Name-matched; duplicate names, Steamer placeholders and ZiPS-filled rows are left alone.
   The data files on disk stay raw Steamer; node harnesses must call `blendProjections` themselves.

**Anchor @ 2026-11-15 (after all three):** pool $4,800, hitShare 71.6% (Y1 74.1%), 206/531 (39%) at the
$1 floor (was 275). Hitters: Ohtani $81, Soto $71, Judge $70, Kurtz $59, Yordan $52, Tatis $43, Witt $42,
Tucker $34, Turner ~$15. Arms: Skubal $54, Skenes $44, Crochet $40, Sánchez $36, Misiorowski $33, Sale $32,
Cease $29, Schlittler $23; top RP ~$11. **The invariant-#5 check now passes again:** among $20+ salaries
hitters hold 74.7% of salary and 76.0% of model value (58.3% before). Before: Misiorowski $89, Skubal $85,
Sale $82, Gavin Williams $63, Witt $32, hitShare 49.8%.

**Auction ratio re-measured on the new engine** (March 2026 prices vs 2026-05-24 values, 97 buys matched):
players worth $15+ cleared at 0.71x (hitters 0.76, n=14; pitchers 0.56, n=4); players who COST $15+ at
0.80x. Selecting on value biases the ratio down and on price biases it up, so the truth sits between:
`AUCTION_PRICE_RATIO` 0.8 stays. Under the old engine the two types were far apart (arms ~0.3x).

**Fixed 2026-11-17:** the year-after file is empty, so dynasty counted the ZiPS 2028 line twice with no
aging; season 2 is now aged from season 1 (see "Six seasons with aging" in §4). Ohtani's pitching innings do not count
against his team's innings budget (a few dollars).

### Projection archive tests (2026-12-25): old ZiPS dropped, innings cut

**Supersedes older text on the ZiPS mix and pitcher innings.** Preseason Steamer and ZiPS files 2016-26 (paid exports in
the git-ignored `private/`, never commit) graded on real MLB results, one season held out at a time.
ZiPS 2024 hitters missing; 2020 left out of the playing-time tests.

- **This season's rates = half Steamer, half OOPSY, for hitters and pitchers.** The frozen ZiPS counts for nothing
  (`blendProjections`). Tested with the previous year's ZiPS file as stand-in, on overall value: 50% was worse than
  Steamer alone (hitters +1.3% error, starters +2.7%); 15% helped hitters 0.2% and not starters. The earlier 0.5-0.65
  weight came from 2026 alone. OOPSY could not be graded (no past files).
- **Last year's actual stats on top of Steamer: not added.** 5% changed hitter error by -0.1%, 20% made it worse; Steamer
  already uses them. Runs alone would take ~20% (about 1% less error on that stat).
- **Pitcher innings = 80% of Steamer** (`STEAMER_IP_SHARE`), every pitcher with a real line, starters and relievers alike.
  Both threw 0.80 of projected; ZiPS innings added nothing for starters. Hitters got 0.91 of Steamer PA, much the same
  across tiers, so hitter PA is not scaled.
- **A new ZiPS release** switches itself on at `ZIPS_RATE_WEIGHT`: hitters 40%, pitchers 20% (best by stat: hitters
  0.30-0.50, starters 0.10-0.30, relievers 0-0.30), and hitter PA averages the two.
- **2028 still rests on the frozen ZiPS** for the year-to-year change and playing time: no other 2028 source yet.
- Effect: 87 players moved $3+ in 2027. 107 long-term values moved $5+, 71 of them because the assumed holding
  period changed, which makes the total jump; judge those by surplus. Agreement with the RotoGraphs dynasty list
  (salary-free) 0.68 -> 0.70, hitters 0.61 -> 0.68.

**Star / solid / bust chances** (`outcomeChances`, roster and trade pages, offseason only, display only: no value or
trade verdict uses them). Chance that a player's next season is worth at least $X given his listed $: star $30+, solid
$15+, bust under $5, and "worth his salary". `prospects-model/outcome_chances.py --write` learns it from preseason Steamer
2016-26 against real results, dollars matched by rank to today's values, and writes `data/outcome_chances.json` (fitted
numbers and names only, no projections). Seasons held out, said / real: hitters $20-30 star 29/27%, bust 22/24%; starters
star 41/38%, bust 17/17%. Hitters 33+ and players back from a missed year are marked down. Tried and left out: the 20-80
dollar range (right, but too wide to use) and the 2027 Steamer percentiles (82-86% explained by playing time and level;
not gradable before the 2027 season ends). **Rerun each fall (`SEASON` in the script) and after changes that move values a lot.**

**Trade scorecard** (`tradejudge.js`, trade page, offseason; replaces the "Offseason view" Net box). The old Net charged
every saved salary dollar as certain value and ignored market price, so Yamamoto $35 for Ponce $3 read as even. Now four
questions per team, never summed: (1) odds of finishing 1st next season, with the cap room idle and with it spent at
`CAP_DOLLAR_VALUE` spread over the 8 categories; (2) long-term $ over salary; (3) similar leagues' average salary minus his
salary; (4) cap room. (2) and (3) are floored at $0 per player (free cuts). Every team is trimmed to its best $400 (your keep
and cut marks win; incoming players stay), and unfilled PA and IP go to free agents. Same dice before and after, so
the change is the trade. `tjVerdict` turns it into words. Checks on 2026-12-25: Yamamoto for Ponce = Ask for more; Hunter
Brown for Skenes $66 = Pass: bad contract; Yamamoto + Langford for Benge + Made + Rogers = Trade-off. Verdict thresholds are
judgment calls: there are no past market prices to test them on. The Trade Targets page still uses the old value math.

Known, not changed: starters 1-15 keep ~0.70-0.75 of their value a year later (`SEASON_KEEP` allows 0.80-0.91);
starters who missed most of last year throw 0.68 of projected innings (others 0.84); bust risk differs by tier.

### Projection intake and later seasons (2026-12-25) — four changes

**Supersedes older text where they differ** (duplicate names, hitter PA in the blend, the 8-bat offseason cohort).

1. **Shared names.** Projection files have no player ids and the last row used to win: rostered Max Muncy (LAD)
   carried the Athletics' Muncy (96 PA, $2; now 404 PA, $16). Rows now carry `mlb`; `rowForPlayer` picks the
   player's MLB team (else the most playing time) and `pairedRow` pairs files for the blend, carry-forward and PA
   cap, never guessing. A namesake's 1-PA line no longer triggers a ZiPS fill (Jose Ramirez).
2. **Hitters keep Steamer's PA while ZiPS is frozen** (rates: see "Projection archive tests"). The frozen file gives prospects full
   seasons (De Vries 549 vs 56) and misses 2026 role changes (McGonigle 425 vs 662). Not backtested: no past
   preseason files on hand. A new ZiPS release restores averaged PA by itself.
3. **Offseason 2027 hitter replacement averages 24 bats, not 8** (as later seasons already did). With 8, change 2
   alone moved $168 of the pool between bats and arms; with 24, $72. The line is .314 / .388 / 16.7 HR per 600,
   against real $1-2 pickups at .311 / .381 / 15.3.
4. **Later seasons held to what players really keep** (`laterSeasonFactors`, `SEASON_KEEP`; offseason only). Each
   season splits the same $4,800 among today's players, leaving no room for newcomers. Real MLB value kept one
   season later: hitters 0.86 (90% range 0.83-0.90), starters 0.86 (0.80-0.91), relievers 0.81 (0.73-0.90). Ours
   was hitters ~0.98, starters ~0.74. A role outside its range is pulled to the nearest edge. Needs 20 players
   worth $5+: relievers fall short today, so they are uncorrected (1.02).
   After: hitters 24-25 1.14 (real 1.18), 28-29 0.93 (0.86), 34+ 0.63 (0.59).
   **Before Opening Day:** the correction stops when the offseason ends (rest-of-season values break the ratio),
   so 2028 hitter values would step up ~9%. Decide how to carry it into the season.

5. **OOPSY is averaged into Steamer's rates** (`mixSecondOpinion`, offseason, before the ZiPS blend): half and half
   for hitters and pitchers while ZiPS is frozen. Playing time stays
   Steamer's. OOPSY is shifted to Steamer's average level first. Files `data/proj_oopsy_*.csv`: one download on
   2026-12-25 from `fangraphs.com/api/projections?type=oopsy` (the Steamer script's address), so they are a
   SNAPSHOT until a script updates them. 17 players moved $3+. Reason: averaging good systems, above all for
   pitchers, who had one source. Not proven on our own data (two past OOPSY seasons, none on hand). Old
   ZiPS kept half of hitters' rates until the archive tests above removed it.

Outside agreement barely moved, so it is not the evidence for these: RotoGraphs dynasty (salary-free) 0.69 ->
0.69, FanGraphs 2027 0.84 -> 0.85. Evidence: `prospects-model/value_kept_by_role.py`. The PA cap below was
re-tested without selection bias: right for ages 24-27, lenient from 30 on.

### Next-year playing-time cap for hitters (2026-12-24)

The year-after ZiPS file gave hitters aged 23–27 20–30% more PA than this season. Real regulars (300+ PA, MLB
2015–26, 2020 skipped) kept 0.94–1.08× the next year. Rate growth was only slightly generous and the measure is
biased low by regression, so rates are left alone. `capNextYearPlayingTime` (offseason load, after the
carry-forward) caps next year's PA at this season's PA × `NEXT_YEAR_PA_RATIO` for the player's age next season.
It applies only to hitters with 300+ PA this season, and counting stats scale with PA. Part-timers are untouched
(the measured group is regulars). It never raises PA.

Effect:
- Agreement with the RotoGraphs dynasty list (salary-free): 0.68→0.70 overall, hitters 0.61→0.63, prospects
  0.47→0.50.
- 2027 values are unchanged.
- Dynasty values: Shaw $71→$42 (dynasty, with salary) and Mayo $79→$61. Langford is about the same: his jump
  was small, and the cap trims nearly every regular.

Evidence: `prospects-model/growth_by_age.py`, `audit/tools/model_growth_check.js`.

### Wholesale review (2026-12-14) — five changes, each tested on real results first

**This section supersedes older text where they differ** (pitcher rates in the blend, the K clamp on tool
pages, prospect levels, the 0.8 auction ratio). Evidence: Steamer snapshots 2026-05-24..08-01 scored on what
followed; MLB season totals 2013-26; this league's counted stats and transactions 2024-26; FanGraphs lists
2017-21 followed six seasons.

1. **Pitcher rates = Steamer only while ZiPS is frozen.** ZiPS year-ahead files never change during a season
   (identical 2026-05-24 to 2026-10-28), so they ignore the season just played. Best ZiPS weight on real 2026
   results: hitters 0.5-0.65 from mid-June on (50/50 KEPT, ages 25 and under included), pitchers ~0. Innings
   stay 50/50 for both (180+ IP starters average 144 the next year; Steamer said 186, ZiPS 136).
2. **2028 carried forward** (`carryForwardYear`): ZiPS 2028 + (our 2027 line - ZiPS 2027), on rates.
   1 and 2 switch on only while the files match `FROZEN_ZIPS` (row count | total playing time). A new ZiPS
   release stops matching and the normal blend returns by itself. **Each fall, if the frozen in-season files
   are reused, update the four fingerprints.**
3. **Pitchers compared per inning within their role** (`relieverBaseline`, `P.rp`): relievers vs relievers
   #61-75 by rate, starters vs free-agent starters. The K clamp's bar had drifted from ~105 to 148 IP / 128 K.
   RP share of pitching dollars 3% -> 10%; Mason Miller $12 -> $18 (salary $17). Per-inning WITHOUT the role split
   gives relievers 31%: do not. With no reliever line (audit, prospects-model labels, thin pools) the clamp
   remains, so parity and the audit's grading formula are unchanged.
   Future-year hitter replacement now averages 24 bats, not 8 (8 moved .014 of OBP on one change).
4. **Prospect curve cut ~1.7x for ranked prospects.** Six-year real value: hitters #1-5 $27, #11-25 $31,
   #26-50 $15, #76+ $13. This league's trades paid 55-60% of the old curve, the same answer. Ranked pitchers
   x0.6, unranked x0.9. Risk-grade multipliers and the FV guard under ranks are gone (untested). Levels are
   x1.12 so the per-year timing discount is not charged twice. Top-25 pitchers are a small sample (n=25).
5. **Your side is scored in lineup dollars** (corrected the same day; the first build charged salary at
   0.9 against listed value and put Soto, the #2 projected bat, at $5 to his owner). Listed values do not add
   up: removing or adding every player on all 12 cap-trimmed rosters (3,400 cases) shows a hitter or starter
   adds ~0.83 x (value - $5.50), a reliever his full value (`lineupValue`; hitter error $6.7 -> $4.3).
   March $11+ buys, run through the same curve, bought $0.53 of lineup value per dollar: `CAP_DOLLAR_VALUE`
   0.5, in LINEUP dollars. `ownTradeValue` = lineup value - 0.5 x salary, floored at $0; long-term lens =
   `ownDynasty` (same horizon search in lineup dollars; prospect floors x0.65). Soto at $68: $17 for 2027,
   $33 long-term (was $5). Partners' view unchanged (`CAP_DOLLAR_BASE` 0.25 on listed value), so the
   finder now sees what partners overpay for: cheap mid regulars. `tfCapPlan` keeps $1 free per open spot.
   **Roster-specific (same day):** for season 0 your side uses what a player adds to YOUR roster as you
   would field it (`rosterLineupValues`, re-optimizing lineup and 1,500-IP staff; unused PA/IP go to the
   free-agent line), later seasons stay on the curve. `fieldedRoster` cuts the player worth least to the
   roster one at a time, re-measuring each time (two players at one spot each look replaceable while both
   are there), then adds back anyone who now helps. On the user's roster: Soto adds $61 (curve $53), Kurtz
   $50 ($44); bench OF Stowers/Butler/Jones ~$5. Results move with who is kept: with Seager (worth +$3, so
   kept) Keaschall adds $5; without him ~$14. Trade page does the same for both teams.
   **Your plan wins:** the roster page (offseason) has a Plan column, Keep / Cut / Undecided, stored as
   `ottoneu_roster_plan` {team, plan}. `fieldedRoster`, `tfCapPlan` and the trade page use it; only
   undecided players are guessed. With Seager marked Cut, Keaschall adds $17.5 (worth $15 / $33 to you).
   **Checked against real results (2026-12-15).** (a) Partner view vs 31 clean in-season 2026 trades: owners
   price long-term value, charge 0-0.375 per salary dollar (0.25 inside), weight season-to-date ~0.25
   (= MARKET_BLEND); noisy (median gap ~45%; loans unrecorded); offseason untestable: no change.
   (b) Lineup curve on REAL 2026 production (rosters 6/1 and 8/1, full-season lines): hitters 0.88-0.90
   above $5.50-6.50 (confirmed, share 0.83 -> 0.87); starters 1.00-1.11 above $4-4.50, so starters now
   `SP_SHARE` 1.0 above `SP_SPOT_COST` $4 (were charged like hitters, ~20% light); relievers full value.
   `CAP_DOLLAR_VALUE` re-derived on the corrected curve: 66 $11+ buys -> 0.59, set 0.6.
   (c) Relievers on real 2026 production: 21-24% of kept pitchers' real team impact vs 16-26% of listed
   value; real/listed 0.69-0.71 vs starters 0.50-0.76. Not overvalued: no change.
   (d) Injury / playing time, 2015-26 regulars vs a simple projection: hitters 25- 100%, 33-35 74%, 36+ 62%;
   30+ just back from missed time 53% (n27); three straight full seasons 92%. Starters ~78% at all ages
   until 36+. Steamer/ZiPS already price this for season 0 (2026 RoS test: age and injury history moved
   playing time only 3-9%), so no season-0 penalty. Later seasons use AGE_STEP, which had hitters 33+ at
   0.85 (0.78 with attrition) vs ~0.60 measured: now 0.65. Moves only players held for years (cheap
   veterans: Rooker long-term value $63 -> $48); pricey veterans were already rentals.
   (e) Trade acceptance vs 31 clean in-season 2026 trades, team type from to-date standings at the trade:
   contenders bought this-season value (18 of 26 sides), rebuilders sold it (11 of 14), middle teams
   mostly sold (10 of 14; p~0.09) -> middle teams now price long-term (fairness: 12 -> 17 of 31 real
   trades pass; contender-middle 5/13 -> 11/13) with weights 0.3 / 1.0. Consolidation premium held:
   +10% per extra player (90% range 0.74-1.57 ratio), keep 0.15. Both gates together pass only 7 of 31
   real trades: deals partners take at prices our values call one-sided are invisible to the finder.
   Offseason behaviour untested (no snapshots before May 2026); log your own offers to test it.
   (f) Other leagues' prices: `data/avg_salaries.csv` = Ottoneu average salaries, ~24 OPL-eligible 12-team
   4x4 leagues (read by hand in the browser 2026-12-15; the export blocks scripts). Avg salary tracks
   next-season value (~$5 + 1.08 x next-season $ for hitters; long-term adds ~nothing), typical miss $4.
   The gap (price minus what our values usually cost, `LEAGUE_PRICE_FIT`) explained who "overpaid" in
   the 31 real trades (r = 0.36, permutation p ~0.02; some look-ahead since salaries are from after the
   trades). Blending it into the partner view did not raise real trades passing (17 -> 16), so it is a
   display only: "Other leagues" column on roster and targets. Pattern: other leagues pay up for older
   stars (Ramirez +20, Turner +15) and less for young cheap breakouts.

**Passed, left alone:** hitter and starter replacement level (real $1-2 pickups: .311 OBP / .381 SLG / 15.3 HR and
68.3 R per 600; SP 4.40 ERA, 8.1 K/9; RP 3.75 ERA, 9.9 K/9); value linear in production; the aging curve (only
33+ hitters fall faster, moves almost nothing). Real hitting share ~66% of value; model 71% -> 67%.
**Known, not changed:** $8-18 hitters add ~55-60% of listed value in a real lineup vs ~80% for stars.
**Context:** players kept at $21+ returned $0.64 per dollar; winter cuts of $12+ resold at ~55% of salary
(104 of 111 resold, 2025-26).
**Interactions checked together:** pool $4,800; reliever rule x prospect curve at most $6 surplus for anyone.
`data/market_2026.csv` is valued by this engine: rebuild it (`node tools/build_market_2026.js`) after any change.

### Foundation backtest (2026-11-16) — formula checked against real outcomes, no change made

- **Formula vs real standings points** (every counted line 2024-26 on competitive teams, player swapped for a
  replacement-rate line of the same volume, smooth roto points): one formula SGP converts to real points at a
  similar rate in every category (hitting 2.1-2.9, pitching rates 1.7-2.3; the common factor is stdev vs
  per-place gap). Hitting converts ~15-20% better than pitching, inside the noise of 27 team-seasons and in
  the direction the market already leans. Slope-per-place denominators are the stdev ones divided by ~2.7 in
  every category, so they change nothing.
- *(2026-12-25: the 2026-05-24 file is preseason, full-season; the first figure of each pair below is not a
  clean rest-of-season test. Re-check before relying on it; the 07-15 figures stand.)*
- **Predicted vs realized rest-of-season SGP** (2026-05-24 and 2026-07-15): hitters returned 0.53 / 0.60 of
  predicted, full-time starters 0.53 / 1.04. No evidence arms are the riskier bet, so no pitcher discount.
- **The strikeout clamp (invariant #3) is a stand-in, not a truth.** Starters projected under replacement
  innings returned 0.99 / 2.05 of predicted vs 0.53 / 1.04 for full-timers: the clamp charges a 120-IP starter
  ~20 K he never owed (about $3-5). The clean form (per-inning replacement by role) was simulated and
  REJECTED for now: the "reliever" free-agent cohort is swingmen (99 IP, 4.26 ERA), relievers jumped to 33%
  of pitching dollars (Duran $16, a dozen setup men at $12) and Skubal fell to $40. It needs a true reliever
  replacement cohort (ranked per inning, not by volume) before it can ship. Until then top RP ~$11 matches
  the league ($10-14) and partial-workload starters read a few dollars light.

### Sanity anchors — read the date first

**Y0 anchors are DATE-DEPENDENT and must be quoted with their proration factor.**
As the season shortens, injured and not-yet-promoted players fall to the $1 floor
and the fixed $4,800 pool concentrates into the shrinking set of players with real
remaining playing time. The progression is monotonic and is NOT a regression:

| | at $1 floor | top non-Ohtani hitter |
|---|---|---|
| Y1 (full season, proration 1.0) | 15% | $39 |
| Y0 @ July (proration ≈ 0.45) | ~35% | $55-65 |
| Y0 @ 2026-08-02 (proration 0.30) | 48% | $72 |

The old "July 2026" anchors were a snapshot of this moving quantity; do not chase
them. Re-measure and record the proration alongside.

**Y0 @ 2026-08-03, proration 0.300** — hitShare 57.0%, pool $4800, top hitters
Ohtani $78 / Alvarez $76 / Caminero $53, top arms Skubal $78 / Skenes $70 /
Misiorowski $66, 250/518 (48%) at the $1 floor, top arm 1.6% of pool.
**Elite relievers ≈ $10** (Duran $10.0) — matches the league's real market, where
top RPs go **$10-14 and have never exceeded it**. An older anchor claiming
"$15-30" was wrong and has been removed; it was above anything this market pays.
Reliever share of pitching dollars ≈ 3.5% (invariant #3 tripwire).

**Y1 (full-season, DATE-INVARIANT — the stable regression tripwire)** — measured on
the REAL dynasty path (`calculateAllValues(clone, extras, quiet, 'proj_y1')`): pool
$4800, hitShare **45.2%**, top hitters Ohtani $61 / Judge $54 / Soto $52, top arms
Skubal $75 / Skenes $68 / Crochet $58, **141/518 (27%) at the $1 floor**, top arm
1.6% of pool. Because Y1 projections are always full-season, these numbers do not
drift with the calendar, so a change in them is a real signal. Top-arm share matching
Y0's 1.6% is the key cross-check: the two years should price the same shape.

**Harness gotcha (cost us a session of wrong numbers):** the signature is
`calculateAllValues(rosters, extraPlayers, quiet, yearKey)`. Passing `'proj_y1'` as the
THIRD argument silently runs a Y0-baseline, prorated-budget pass on full-season stats
and reports garbage (hitShare 35.2%, Skubal $53) with no error. Always pass all four.

Diagnostic: `[values]` console line.

## 3. Rest-of-season standings blend (`blendStats`)

Used by standings.html RoS mode and targets.html (weak-cat detection, trade
simulation, status auto-detect).

- Counting stats: `current actuals + RoS projection` (projection is already
  "remaining" — never subtract).
- Pitching respects the innings cap: remaining IP = `min(proj._ip, IP_MAX −
  innings thrown)`; SO scales by that ratio; rates weight by actual IP shares.
  (Without this, staff-hoarding teams got up to +352 phantom K.)
- Hitting rates blend by season-elapsed fraction `games/162`.
- **Hitting uses a PA budget per active slot** — the analog of the pitching
  innings budget. `PA_PER_SLOT × rosProrationFactor()` (full-season `PA_PER_SLOT`
  for Y1/Y2 passes, mirroring `ipBudget`). The **primary occupant is never
  capped**: a slot's hard capacity is `SLOT_CAP` games and one player cannot
  exceed it, so `PA_PER_SLOT` is the *expected* PA of a full-timer, not a
  ceiling. When injury or part-time usage leaves a slot short by more than
  `PA_MIN_SHARE`, bench bats absorb the remainder as scaled clones under derived
  keys (`C_2`, `OF4_3`; up to 3 contributors per slot). Assignment is two-phase —
  every primary first, then supplementation — so a scarce bench bat is not
  consumed by an earlier slot's shortfall. Hitters are ranked by `hitterRateValue`
  (`HIT_RANK_W`: obp 1.0, slg 0.905, hr/pa 2.34, r/pa 1.10), **not** `pa × OPS`
  and **not** raw OPS: volume is handled by the budget, and OPS ignores HR/R
  (~24% of a starter's rank score). Measured Aug 2026: 37 of 181 filled slots
  shared (20%).

## 3b. Standings finish odds (`standingsim.js`)

Seeded Monte Carlo (10,000 runs, ~0.5–0.9 s in the browser) behind the Finish
Odds panel on standings.html. Spec:
`docs/superpowers/specs/2026-09-19-standings-odds-design.md`.

- **Team-level.** Each run adds noise to every team's projected category line
  for the simulated period, then `blendStats` (This Season) or the line as a
  whole season (Next Season), then `buildStandings`. The zero-noise pass is the
  baseline and equals the Rest of Season table (verified: same 12-team order,
  identical points) — both are built by `projectTeam` in standings.html, and
  must stay that way.
- **Noise = luck + projection error.** Luck is sampling variance on the
  period's playing time (HR/R/K ≈ √count with dispersion, OBP/SLG/ERA/WHIP/HR9
  ≈ 1/√PA or IP). Pitching luck is sized on the innings that survive the IP cap,
  and the K noise is pre-divided by `ipScale` because `blendStats` multiplies
  the projected K by it. Projection error is a one-SD full-season team miss
  (`SIM_PROJ_ERR`), 60% of it shared across a team's hitting categories and
  60% across its pitching (`SIM_ERR_RHO`), scaled ×0.75 This Season (RoS
  projections have absorbed five months) and ×1.5 Next Season (injuries,
  churn).
- **These sizes are assumptions,** not fitted to league history. They are the
  main lever on how confident the odds look — Next Season especially. Effect
  measured on a team ~3 SD ahead in every category: luck alone never dethrones
  it, RoS-sized projection error doesn't either, full-season-sized projection
  error does ~1.6% of the time. That residual is the model, not a defect.
- **Ties** on total points split place credit, so rows and columns sum to 1.
- **Paths** are conditional means over the runs where a team reaches 1st / the
  top 3: its category-point gains vs baseline, and the leader's (or the
  most-displaced top-3 team's) drops. Reported only at ≥1% odds and ≥0.3-point
  moves; below that the UI says "no realistic path".
- **No recent-form tuning, deliberately.** 7/15/30-day results add little
  signal over a daily-updated RoS projection; blending them in adds noise.
- **Limitations:** PA/IP volume isn't randomized; Next Season uses current
  rosters (no cuts/auctions/trades) and ignores prospects without Y1 lines;
  standings.csv Games/IP are uniform across teams, so the season-elapsed
  weighting is identical for all.

## 4. Dynasty values (`calculateDynastyValues`)

`dynasty = Y0 + 0.90×Y1 + 0.81×Y2` (weights user-tunable, ~10%/yr discount).

- **Y2 fallback:** a player with Y1 but no Y2 line reuses Y1. Y2 files cover
  only ~54% of rostered players and almost no pitchers — without the fallback
  every ace lost a 0.81-weighted year AND the fixed pool spread over half as
  many claimants, inflating everyone else.
- **Dynasty cost — contracts are OPTIONS, not obligations.** Cutting is free at
  season's end, so a contract is priced at the best available holding plan, not
  a forced 3-year hold. `computeContractHorizon` evaluates three horizons and
  returns the winner's value, cost and surplus together, plus `holdHorizon`:

  | Horizon | Value | Cost |
  |---|---|---|
  | H0 "rental" | `y0` | `s0` |
  | H1 | `y0 + w1×y1` | `s0 + w1×(s0+2)` |
  | H2 "keeper" | `y0 + w1×y1 + w2×y2` | `s0 + w1×(s0+2) + w2×(s0+4)` |

  Ottoneu's +$2/yr base escalation still drives the cost side. Because holding
  costs +$2/+$4 while a flat player earns the same, **H2 only wins when next
  year's value exceeds salary by ≈$3** — that spread is the keep/cut bar.
  **Do NOT prorate the year-0 salary.** Y0 *stat lines* are rest-of-season, but
  Y0 *dollar values* are normalized to the full $4,800 pool regardless of date
  (verified: rostered Y0 values sum to exactly $4800 on Aug 2 with
  `rosProrationFactor` 0.30) — a player's Y0 value is his SHARE of that pool, so
  value and salary are already on the same scale. Prorating cost against
  unprorated value inflates every surplus and makes H0 win spuriously (it once
  priced Bobby Witt Jr. at $68 as a +$16 rental). Invariant #1 governs
  projection stat lines, not pool-normalized dollars.
- **Reading the `holdHorizon` split.** ~60% of rostered players resolve to H0,
  which sounds alarming and is not. About half of those are $1-3 fringe/deep-bench
  contracts whose churn nobody thinks of as "cutting someone"; meaningful cuts
  ($4+) are ~13 per team and real contributors ($16+) ~4.6 per team, matching the
  league's actual offseason behavior. The calls are decisive, not coin-flips —
  >90% of H0 wins beat H2 by more than $3. **`holdHorizon === 0` therefore does
  NOT mean "rental trade target"** — for most of that population it just means
  "cut candidate." Any consumer wanting rentals must also require meaningful Y0
  value.
- **Known simplification:** arbitration allocations add ~$4-8/yr more to star
  salaries; the +$2/+$4 understates star keeper costs slightly, and option-valuing
  raises surplus further, so dynasty surplus on stars reads a touch rich. If
  tuning: raise the +2/+4, don't touch the value side.
- **Prospect floor** (`prospectDynastyValue`): scouting-based expected value
  under `max(model, floor)`. Top-100 rank curve `PROSPECT_RANK_CURVE`
  (#1 $62 → #100 $15, interpolated) for ranked prospects; `FV_DYNASTY_FLOORS`
  (FV45 $4 → FV80 $55) for unranked; ×0.72 pitching prospects; ×0.85
  High/Extreme risk, ×1.12 Low. Calibrated to public surplus-value research +
  this league's market (Made $59, Basallo $45, De Vries $41). The floor never
  overrides a higher projection-based value (e.g. McLean $78). The floor applies
  to the **H2 value only** — a prospect's scouting-based worth is inherently
  long-horizon — so prospects resolve to `holdHorizon = 2` and the floor stays
  `max(model, floor)`, never additive.
- **Six seasons with aging (2026-11-17).** When `data/ages.csv` is loaded, dynasty values cover
  `DYNASTY_YEARS` = 6 seasons (`computeContractHorizonSeq`, holding horizons H0..H5). Seasons 0-1 come
  from projections; season 2 from a real Y2 line when the player has one, otherwise season 1 x the
  player's aging step; later seasons keep aging. `AGE_STEP` (standard rough curve, not league-fitted):
  hitters +6%/yr through 25, flat 26-29, -8% 30-32, -15% 33+; pitchers -7% / -12% at the same ages.
  Weights: the user's 0.90 / 0.81, then each later season one more 0.9 time discount x
  `DYNASTY_ATTRITION` 0.92 (curves are measured on survivors). Ages: `node tools/build_ages.js` reads
  birth dates from the prospects-model's MLB/AAA game records (no network; name collisions left out),
  with the prospect board's age as fallback; unknown age = flat. No ages loaded (unit tests, the
  audit) = the old three-season window. The prospect floor stays on the H2 option only.
  Why: a 24-year-old's prime years counted for nothing. Effect (2026-11-17): ages 23-25 hold 36.4% ->
  40.7% of positive dynasty surplus, 29+ 16.7% -> 13.6%. Kurtz surplus $120 -> $170, Wood $73 -> $95,
  Basallo $41 -> $63, Griffin $50 -> $80, McGonigle $39 -> $52; Soto $13 -> $3 (H2 -> H0: at $68 and
  30+, holding past this season no longer pays once season 2 ages instead of repeating ZiPS 2028).
  Holding-horizon counts barely move at H0 (332 -> 334), so the trade finder's rental logic is
  unaffected. Known approximation: aged seasons are not re-normalized to the $4,800 pool.
- **Prospect timing (2026-11-17).** The floor is multiplied by `PROSPECT_YEAR_DISCOUNT` (0.85,
  PROVISIONAL) per year until arrival. Years away = board ETA minus `prospectSeason()` (next season once
  this one ends), overridden by the prospects-model's FV+ "soon" tier (`data/prospect_model.json`,
  loaded as a tier map `ottoneu_prospect_soon`): top 10% = 0 years, top 25% = at most 1. FV+ is used
  ONLY for timing: the prospects-model found FanGraphs FV beats it on long-run quality ("rating: FV
  stands") and adopted it for "soon" only. Effect on rostered prospects: 35 of 137 move, total -5%
  (Willits $40 -> $29, Duno/Bonemer $29 -> $25); arrivals unchanged.
- **League market check (2026-11-17), NOT acted on.** All 21 trades with a prospect since 2026-05-24,
  replayed at the trade date: the side receiving prospects got 2.4x the dynasty surplus it gave, and
  1.74x even counting the rest-of-season production it gave up (rentals explain part, not most). So
  this league pays roughly 55-60% of the model's prospect value. Two readings the data cannot separate:
  the league underprices prospects, or the curve's level is ~1.7x rich. 21 in-season trades, one season,
  contender motives — too thin to rescale the curve. Practical rule: partners will not pay model value
  for your prospects; prospects can be bought below model value, but treat the curve's level as unproven.
  Re-check after the offseason trade window (no rental motive) and when outcomes for 2026's traded
  prospects arrive.
- Values are present values of the **winning horizon**, not always 3 seasons.
  Compare only against other dynasty numbers or the matching `dynastyCost`.

## 5. Trade finder (targets.html)

- **Marginal value (`tradefinder.js`).** A player's worth is measured AGAINST A
  SPECIFIC ROSTER: re-optimize the lineup with him removed and score the delta in
  SGP-denominator units, converted at `TF_PTS_DOLLARS` ($15/point, matching
  `PTS_DOLLARS`). `tfBlockedness` = absolute Y0 value − marginal value to his own
  team, so a blocked 6th outfielder reads as a trade asset. `tfNeedGaps` compares
  each lineup slot's occupant against the league-median occupant of that slot
  (self-relative, like the SGP denominators). Compare blockedness against
  **`projValue`, never `dynastyValue`** — marginals derive from Y0 production; the
  dynasty lens enters later at the fairness/utility stage. Cost is trivial: 518
  marginals across 12 teams run in ~95ms.
  - Negative marginals are legitimate, not bugs. A **hitter** with empty PA can
    drag team OBP/SLG, so removing him raises the rate cats. A **pitcher** whose
    innings crowd better arms out of the capped budget likewise scores negative.
  - Marginals inherit the lineup model, so they are only as good as
    `optimizeHitterLineup`. The volume-bias flaw that once made Judge and Soto
    read as $0-marginal "blocked assets" is fixed (§3, §8) — they now start and
    carry $29.3 / $30.7. A player at zero marginal genuinely does not crack his
    lineup.
- **Team status:** auto from blended standings (top/bottom third = contender/
  rebuilder), user-overridable per team (persisted). Status sets each team's
  **valuation lens**: contenders price players at current value, rebuilders at
  dynasty value. That asymmetry is what makes buy-now/sell-future trades work.
- **Candidate generation — BY ARCHETYPE** (`tfGenerateCandidates`, the "Find trades
  for me" mode). Every proposal carries an `archetype` badge and a plain-language
  `reason` naming the motivation on both sides. Four matchers:
  1. **logjam** — a bat with low marginal value to me (`0 ≤ own < TF_GAIN_MIN`) who
     would meaningfully help them, traded for a player who fills my lineup.
     Deliberately **not** reciprocal: requiring a mirror-image logjam on both sides
     never fires against a deep roster (measured Aug 2026: I had 5 surplus assets,
     all 11 opponents had 0, because their bench cannot crack my lineup).
  2. **rental** — their `holdHorizon === 0` player with real Y0 value
     (`TF_RENTAL_MIN_VALUE` $8). They were losing him in October for nothing, and an
     in-season cut costs them half his salary in dead money; I cut free at year end.
     The $8 gate is essential: ~60% of contracts sit at H0 and about half of those
     are $1-3 fringe, which are cut candidates, not rental targets (§4).
  3. **buy-now / sell-future** — needs a genuine contender/rebuilder mismatch.
  4. **consolidation** — two of my low-marginal spares for one clearly better player
     (target must add ≥ 2×`TF_GAIN_MIN`).

  5. **salary dump** (offseason only, added 2026-11-17) — `tfDumpCandidates`. `tfCapPlan` keeps each
     team's players greedily by dynasty value per salary dollar under $400; the rest are its January cuts.
     My dump candidates: next-season value $15+, salary $15+, and either in my cut set (`forcedCut`) or
     overpaid long-term (dynasty surplus <= 0). The partner must gain $5+ of lineup value from him and
     fit the net salary in its room AFTER its own cuts. Returns are its cheap (<= $15) positive-surplus
     players worth no more than the dumped player x1.3 in offseason trade value, singly or in pairs.
     **Scoring:** a `forcedCut` player is worth $0 to me after January, so targets.html's `evaluateDump`
     scores my side against CUTTING him (trade minus a straight cut, in points and dynasty), not against
     keeping him; their side and the fairness filter are unchanged. No status gate: in Nov 2026 every team
     with cap room ranked in the bottom third. First run (my team, $184 over): 34 candidates, 30 pass
     the partner's fairness, e.g. Tatis -> De Paula / Sloan / Barger / Bubic, Tucker -> Bonemer / Tibbs.
     Soto fits my cap plan (and has positive dynasty surplus), so he is not offered as a dump; use Offer mode.
     **Stretch asks** (`ask: true`, badge "salary dump: ask"): the partner's better young pieces worth up to
     `TF_DUMP_ASK_MULT` (2x) the dumped player's offseason trade value, at most one shown per team after the
     gated proposals. Their gates are skipped and the option says so: these are opening offers, not
     predicted accepts (Tatis -> Made / Arias / Bazzana / Schwellenbach; the gated floor is Barger / De Paula).
     **Open issue (2026-11-17, not fixed): offseason trade value truncates veterans to one season.**
     `computeContractHorizon` picks the holding horizon with salary at $1, then `offseasonTradeValue` charges
     that horizon's salary at the 0.25 cap rate. For expensive veterans H0 wins at $1, so their multi-year
     value is dropped: Tatis 29 / Soto 54 / Judge 54 now vs 118 / 198 / 150 if the horizon were re-chosen at
     0.25. Neither is right: 0.25 holds for a team with spare room, near $1 for a team that is at the cap
     every January, and the pure-0.25 version prices Soto above Roman Anthony, which this league's trades
     contradict (Tatis was cut at $57 in Jan 2025 and traded for Burger + Drohan + Eury Pérez in June 2026).
     A fix should choose the horizon at each team's own cap rate (teamCapPlan) for future seasons too, and be
     checked against the league's veteran trades before shipping.

  **"Spare" means LOW MARGINAL, never high blockedness.** A player's marginal is
  essentially always below his absolute value (removing him promotes a bench bat),
  so `blockedness ≥ TF_BLOCK_MIN` passes nearly the whole roster — it once nominated
  Tatis and Caminero, the two best hitters on the roster, as players to "spare."
  Blockedness survives only as a secondary check that a candidate carries real trade
  value.

  What this replaced: slicing `myOffers` to the top 4 and `theirChips` to the top 5
  **by absolute value**, which explored 20 of ~1,764 possible 1-for-1s — 1.1% of the
  space, all of it the priciest slice — so star-for-star was the only reachable
  outcome. The old browse-all-teams card view still uses that slicing; it is kept as
  a comparison until the generator has been used in anger.

  Live Aug 2026: 301 candidates across 11 opponents in ~1.5s → **9 surviving options
  across 5 teams** after the gates below. Few results is correct.
- **Fairness pre-filter (unchanged):** receiving side must be covered in the
  *counterparty's* lens within `tradeTol` (30%), plus a consolidation premium
  (`CONSOL_PREM` 15% extra per additional player on the bulkier side — no
  3-scrubs-for-a-star). The Offer and Acquire modes still build package combos
  (≤3 players) from a value-sorted pool.
- **Simulation:** survivors get a full standings re-run (`simulateTrade`,
  both rosters re-optimized, blended with actuals). This also auto-enforces
  "trade from strength" — dealing a needed player shows up as a points loss.
- **Acceptance:** each side computes dollar utility:
  `PTS_DOLLARS(15) × (ptsΔ + zΔ) × PTS_WEIGHT[status] + dynastySurplusΔ ×
  FUTURE_WEIGHT[status]`, accept at ≥ $1 (`MIN_UTILITY`). Weights: contender
  1.0/0.25, fringe 0.3/1.0 (was 0.6/0.6), rebuilder 0.15/1.0. Fairness lens: only contenders price
  this season; fringe and rebuilders price long-term (fringe was this-season until 2026-12-15). `zΔ` (continuous category
  movement in stdevs) counts at FULL point weight — with 12 teams, 1 stdev ≈ 1
  expected rank; discounting it starves the finder because integer roto points
  rarely move on a single trade. Future gains use dynasty **surplus** (net of
  escalating cost), not gross value.
- **Cap check:** post-trade salary totals vs $400; over-cap → warning on the
  option (soft — Ottoneu allows loans). Full salaries, matching Ottoneu cap
  accounting.
- Expected behavior: FEW results is correct. Nobody sells their ace to a
  rival; superstars are unaffordable; marginal trades die at the utility gate.

## 6. Tunable knobs (safe to adjust; keep this table current)

| Knob | Where | Current | Meaning |
|---|---|---|---|
| dynasty weights | Data Hub UI | 0.90 / 0.81 | future-year discounts |
| `PROSPECT_RANK_CURVE`, `FV_DYNASTY_FLOORS` | shared.js | §2 Wholesale review | measured prospect values, arriving now |
| `PROSPECT_PITCHER_MULT` | shared.js | 0.6 ranked / 0.9 unranked | pitching prospects vs hitters |
| `TJ_ODDS_TIE`, `TJ_LONG_TIE`, `TJ_MARKET_GAP` | tradejudge.js | 2 pts / $10 / $5 | smallest change the trade verdict counts |
| `CHANCE_STAR`, `CHANCE_SOLID`, `CHANCE_BUST` | shared.js | $30 / $15 / $5 | labels for the chances on roster and trade |
| `CAP_DOLLAR_VALUE`, `CAP_DOLLAR_BASE` | shared.js | 0.6 (lineup $) / 0.25 (listed $) | salary charge: your side / partners' view |
| `LINEUP_SHARE`, `LINEUP_SPOT_COST`, `SP_SHARE`, `SP_SPOT_COST`, `PROSPECT_LINEUP_SHARE` | shared.js | 0.87 / $5.50 / 1.0 / $4 / 0.65 | listed $ -> what a player adds to a real lineup |
| `RP_REPL_RANK`, `FA_COHORT_H_FUTURE` | shared.js | 61-75 / 24 | reliever line / future-year and offseason hitter cohort |
| `SEASON_KEEP` | shared.js | see code | share of value kept 1 / 2 seasons later, by role (offseason) |
| `STEAMER_IP_SHARE`, `ZIPS_RATE_WEIGHT` | shared.js | 0.8; H 0.4, P 0.2 | graded on 2016-26 preseason files |
| `FROZEN_ZIPS` | shared.js | 4 fingerprints | stale in-season ZiPS files; update each fall |
| `PTS_DOLLARS`, `PTS_WEIGHT`, `FUTURE_WEIGHT`, `MIN_UTILITY` | targets.html | 15 / table / table / 1 | trade acceptance |
| `tradeTol`, `CONSOL_PREM` | targets.html | 30% / 15% | fairness window |
| `FA_COHORT_H/P`, `FA_MIN_PA/IP` | shared.js | 8/10, 100/30 | replacement baseline |
| dynasty cost bumps | `calculateDynastyValues` | +$2 / +$4 | keeper escalation (see §4 caveat) |
| `PA_PER_SLOT` | shared.js | 650 | full-season PA one lineup slot absorbs (prorated for Y0) |
| `PA_FULL_RATE_FULL` | shared.js | 150 | PA below which a hitter's rate is ramped down as a partial sample (scaled to budget) |
| `PA_MIN_SHARE_FULL` | shared.js | 100 | shortfall below which a slot is not supplemented (scaled to budget) |
| `HIT_RANK_W` | shared.js | obp 1.0 / slg 0.905 / hr-pa 2.34 / r-pa 1.10 | lineup ranking weights; `w=1/(T_PA·D_OBP)`, `0.9/(T_AB·D_SLG)`, `1/D_HR`, `1/D_R` — recompute if denominators shift a lot |
| `TF_PTS_DOLLARS` | tradefinder.js | 15 | $ per standings point; keep in sync with `PTS_DOLLARS` |
| `TF_BLOCK_MIN` | tradefinder.js | 5 | $ stranded before a player is a surplus asset |
| `TF_NEED_MIN` | tradefinder.js | 5 | $ below median before a slot is a hole |
| `TF_GAIN_MIN` | tradefinder.js | 5 | $ a player must gain by moving to be worth proposing; also the ceiling on a "spare" player's own marginal |
| `TF_RENTAL_MIN_VALUE` | tradefinder.js | 8 | $ of Y0 value before an H0 contract is a rental target rather than a cut candidate |
| `SIM_PROJ_ERR` | standingsim.js | HR 10% / R 6% / SO 7% / OBP .008 / SLG .015 / ERA .30 / WHIP .035 / HR9 .12 | one-SD full-season team projection miss |
| `SIM_ERROR_MULT` | standingsim.js | ros 0.75 / full 1.5 | projection-error scale per odds mode |
| `SIM_ERR_RHO` | standingsim.js | 0.6 | share of a side's projection error that is team-wide |
| `SIM_LUCK` | standingsim.js | see file | sampling-variance constants |
| `SIM_PATH_MIN_ODDS`, `SIM_PATH_MIN_DELTA` | standingsim.js | 1% / 0.3 pts | thresholds for reporting a path |

## 7. Invariants — do not re-break

1. Y0 projections are RoS; Y1/Y2 are full-season. Any blend/cap logic must
   respect which one it's handling (`yearKey`).
2. The 1,500 IP cap must be honored anywhere team pitching totals are
   aggregated (valuation budget AND standings blend — two separate sites).
3. **Tool pages: superseded 2026-12-14** by per-inning comparison within role (§2 "Wholesale review").
   What follows governs the fallback with no reliever line (`repl.rp` absent: audit, prospects-model).
   Counting-stat handling in `calcPlayerSGP` is asymmetric ON PURPOSE:
   HITTER HR/R pro-rate the replacement to the player's PA (part-time bats are
   a fixed role; don't penalize them vs a full-time total — the Will Smith fix).
   PITCHER strikeouts scale the replacement **one-directionally**:
   `repl.so × max(1, ip / repl.ip)`. Above replacement innings the bar rises, so
   a starter is charged for the innings he consumes under the league IP cap —
   those innings displace another arm who would have struck batters out himself.
   Below replacement innings the bar does NOT fall: a low-inning reliever still
   faces the full replacement K total and is correctly docked. **The `max(1, …)`
   clamp is the whole invariant.** Removing it (symmetric pro-rating) re-inflates
   relievers to ~47% of pitching value; removing the scaling entirely lets
   full-season aces bank ~75 innings of free K, which drove Y1 hitShare down to
   37.6%. Rate stats (OBP/SLG, ERA/WHIP/HR9) are IP/PA-weighted, so low-volume
   arms' good ratios already earn proportionally less.
   Tripwire: reliever share of pitching dollars ≈ 3.5%; top RP ≈ $10.
4. Name matching is type-separated everywhere (hitter names look up hitting
   projections only) — prevents Ohtani/name-collision clobbering.
5. **Do not calibrate `hitShare` against aggregate salary share — it is not the same
   quantity.** 56% of rostered players (288 of 518) sit at $1-4 and hold only $613 of
   $4,178; those salaries are roster-spot minimums, not prices, so the aggregate is a
   floor artifact. Dynasty salaries are also sticky (escalation, old auctions), and Y0
   values are rest-of-season while salaries price a full season — three separate
   confounds pointing the same way.
   **The valid check is per-player value against the $20+ population, where the market
   actually clears.** Measured 2026-08-03 (n=57): market hit-share 75.8% vs model
   72.9% — a 2.9-point gap, i.e. calibrated. Spot values agree closely (Yamamoto
   $33/$33, Fried $39/$37, Ohtani $78/$81, Schwarber $55/$54). Expensive bats reading
   low (Witt $68→$39, Judge $60→$34) are RoS-vs-full-season artifacts, not errors —
   Judge has 97 RoS PA.
   The engine-reported `hitShare` (~57% Y0) is an SGP-split diagnostic over ALL
   starters and will not equal any salary share. Watch it for *movement*, not level.
   The old "~50% is CORRECT for 4×4" claim was inferred from category counts and never
   verified; it is gone. Do not tune toward 50%, 65%, or any other salary-derived
   figure.
6. Prospect floors are `max(model, floor)` — never additive, never overriding
   a better projection-based value.
7. Browser caching: shared.js changes may not appear until a hard refresh;
   verify with an isolated fetch-eval before debugging "unchanged" behavior.
8. FA baselines derive from the ROSTERED_IDS/ROSTERED_NAMES snapshot captured
   by `matchPlayers` — never from the array passed to `attachYearProjections`.
   It is safe to attach year projections to any player array (FA pools,
   prospects); before this rule, attaching to the FA pool redefined "the
   roster" as the FA pool, turning the Y1/Y2 replacement baseline into the
   league's rostered stars (ERA 3.18) and inflating elite FA relievers to
   $200+ dynasty while zeroing FA hitters' future value.
9. Dynasty value and dynasty cost must ALWAYS report the same holding horizon.
   Reporting a 3-season value against a 1-season cost credits production that
   was never paid for. `computeContractHorizon` returns the triple together for
   exactly this reason — never recombine a `dynastyValue` from one horizon with
   a cost from another. This is also load-bearing for the trade finder: the
   fairness filter matches value-for-value, so a rental must carry his RENTAL
   value or no rental trade can ever clear.
10. Do not prorate salary against Y0 dollar values. Y0 dollars are normalized to
   the full $4,800 pool at any date, so salary and value are already on the same
   scale (see §4). Invariant #1's RoS-vs-full-season distinction applies to
   projection STAT LINES only.

11. Player values and trade z-scores use `leagueSGPDenoms` (real final-standings spreads), never the
   spread between projected teams. Projected spreads understate pitching variance and inflate every arm.

## 8. Known limitations (accepted, documented)

- ~~`optimizeHitterLineup` volume bias~~ — **RESOLVED 2026-08-03** (§3). It ranked by
  `pa × (obp+slg)`, so injured stars were benched behind healthy mediocrities and
  dropped from team aggregation entirely: Judge (.971 OPS, 97 RoS PA) behind Rafaela
  (.711, 213 PA), Soto (.952, 136 PA) behind Varsho (.718, 187 PA) — 16 bad pairings
  across 3 of 12 teams. Two defects, measured on the Misiorowski Index roster:
  **misranking** (Judge beat Rafaela for the slot by 0.915 z ≈ $13.7, yet lost it) and
  the larger **either/or assumption** (letting both contribute was worth a further
  1.694 z ≈ $25.4). Fixed by rate-first ranking (`HIT_RANK_W`) plus PA-budget slot
  supplementation. After: both start, marginals $29.3 / $30.7, 20% of slots shared,
  Y0 pool still $4800, hitShare 52.2% → 53.9%.
- ~~Y1 replacement level / Y1 pitching tilt~~ — **RESOLVED 2026-08-03**, two
  independent causes found and fixed together
  (`docs/superpowers/plans/2026-08-03-y1-replacement.md`):
  1. *Replacement set by players who will not be free agents.* The Y1 FA-hitter
     baseline averaged the top-8 **currently unrostered** hitters' full-season lines —
     Duran/Naylor/McLain-class regulars caught in mid-season churn — landing at
     OBP .325 / SLG .427, i.e. **league average**. Half the league's bats fell below
     replacement. Conceptually this contradicted §4: the roster boundary dissolves
     every October, so today's boundary cannot define next year's "freely available."
     Fixed by taking the future-year cohort from the **post-reshuffle boundary**
     (assume the top N per type are re-rostered, N = today's count).
  2. *Aces banking free strikeouts.* SO compared raw totals against a 105-IP
     replacement while real Y1 starters throw 180 — worth ~75 innings of free K, so
     SO carried **58%** of Y1 pitcher SGP (vs 34% in Y0). Fixed by the
     one-directional `max(1, ip/repl.ip)` scaling in invariant #3.

  Combined: Y1 hitShare **39.9% → 45.2%**, $1 floor **63% → 27%**, Skubal
  **$168 → $75**, top-arm share **3.5% → 1.6%** (matching Y0). Y0 hitShare moved
  54.2% → 57.0% as a side effect of (2), which applies in both years.
- ~~Model under-weights hitting vs the market~~ — **NOT A DEFECT; investigated and
  closed 2026-08-03.** The apparent 8-20pp gap was an artifact of comparing the
  engine's SGP `hitShare` against aggregate salary share. Three confounds, all
  pushing the same direction: the $1-4 floor population (56% of players, 15% of
  salary, prices that encode nothing), dynasty salary stickiness, and RoS values
  measured against full-season salaries. Restricted to the market-clearing $20+
  population the model is calibrated — 72.9% vs 75.8%, with individual values
  landing within a dollar or two of what the league pays.
  A prior intermediate finding ("pitching over-allocated 38%, elite arms 2.4×
  market") came from the same confound — it compared model-top-30 values against
  *their own* salaries, which measures accumulated contract surplus, not error.
  **Lesson worth keeping: aggregate model-value-vs-salary comparisons are
  meaningless in a dynasty league.** Cheap keepers are supposed to be worth more
  than they cost — that is what surplus *is*. Calibrate on recently-priced
  (expensive) contracts only.
- ~~§2 anchors stale~~ — **RESOLVED 2026-08-03.** They were a July snapshot of a
  date-dependent quantity. §2 now records Y0 anchors with their proration factor and
  adds date-invariant Y1 anchors as the stable tripwire.
- **`tfGain` answers a narrower question than its name suggests.** It compares two
  already-computed marginals maps, so it only works when the player appears in BOTH.
  For "what would he be worth to a team he is not on" use **`tfCrossGain`** /
  `tfMarginalOn`, which insert him into the target roster and re-optimize. `tfGain`
  silently returns `−marginalsA[key]` when the player is absent from `marginalsB`,
  and its unit test passes only because it is handed a hand-built map containing him.
  Every archetype uses `tfCrossGain`.
- Arbitration not modeled beyond +$2/+$4 (star keeper costs slightly light).
- Positional scarcity IS modeled for hitters now (`computePositionalOffsets` /
  `hitterSGP`): per-position HR/SLG/OBP offsets vs the slot-weighted average,
  each hitter graded at his best eligible position; nets ~0 on the pool
  (redistribution only). FAs carry no position data → general baseline, so the
  bid advisor / FA finder aren't position-adjusted.
  **Counting-stat offsets are per-PA rates, never raw totals** (fixed
  2026-08-30). Replacement cohorts differ in playing time — the catcher cohort
  averaged 78 PA against ~110 for 1B — so differencing raw HR/R totals imported
  that PA gap as if it were a hitting-quality gap. `calcPlayerSGP` already
  consumes `repl.hr`/`repl.r` as rates (it scales them by `pa/repl.pa`), so raw
  totals were a unit mismatch: the catcher R offset came out 6.7× too large
  (−2.47 vs −0.37) and the HR offset had the wrong sign (−0.53, a boost, vs
  +0.06). Every catcher collected a flat ~$8 subsidy — 4 of the top 20 hitters
  and mean $14.1 vs $11.2 for everyone else. Corrected, catchers sit at mean
  $9.8 (1 in the top 20) and the premium moves to SS/2B, whose replacement
  cohorts are genuinely weak-hitting (SS cohort SLG .392) rather than merely
  rested. Regression-tested in `test.html` ("Positional offsets (rate vs
  volume)"): equal rates at half the PA must earn zero offset, while a genuinely
  lower rate at equal PA must still earn one.
- Games/IP in standings.csv uniform across teams (source has no better data).
- SGP denominators from a 12-team stdev are noisy year to year.
- Prospect floors are expected values; the true outcome distribution is huge.
- Roki Sasaki-type cases: the model reflects pessimistic projections, not
  market hype — divergence there is an input opinion, not a bug.
- **Seasonal edges (2026-07-19 audit, finding 2)**: after Sept 28
  `rosProrationFactor()` = 0, so Y0 runs at a 150-IP budget on stale RoS
  files — Y0 values are unreliable ALL OFFSEASON (use dynasty/Y1/Y2). In
  September the `FA_MIN_PA=100` role floor exceeds max RoS PA, so the FA
  hitter baseline silently flips to the weakest-quartile fallback (arms
  follow via `FA_MIN_IP=30`). Queued fix: prorate the floors.
- **Two-way FREE AGENTS lose pitching value** (2026-07-19 audit, finding 1):
  the `extraPlayers` path has no projP block and `getFreeAgents` dedupe
  keeps only the hitting entry. No live case today; fix before an Ohtani-
  type reaches waivers. Full audit: docs/2026-07-19-shared-js-math-audit.md.

## 9. Decision audit (`audit/`, `audit.html`, `review.html`)

Grades every roster move since the 2024 auction. Spec:
`docs/superpowers/specs/2026-10-11-decision-audit-design.md`. Run `node audit/run.js`
(`--force` / `--force=<phase>`); phases checkpoint to `audit/cache/` (gitignored).
Output: `data/audit.json`, `data/review.json`; commentary in `data/review-commentary.json`.

**No second model.** `audit/lib/engine.js` loads `shared.js` + `hotboard.js` into a Node
`vm` with a settable "today", so process grades replay exactly what the pages computed.

**Dollar conventions** (`f(d)` = `rosProrationFactor()` at date d):
- *Process* (2026-05-24 → 2026-09-28 only, prior day's roster + projections): add
  `(projValue − salary) × f`; cut `(0.5·salary − projValue) × f`; trade side
  `(Σ in surplus − Σ out surplus) × f`; swap = add + cut.
- *Result* (v2, all seasons): from **what Ottoneu counted for the team** (`data/teamproduction.csv`,
  lineup-only, one line per player/team/season). Add/auction/swap-in: `value(counted line) − salary × fracHeld`;
  cut: freed salary (half in-season, full offseason) − what the player counted for later owners;
  trade side: `Σ in (counted for me − salary) − Σ out (counted for them − salary)`. Values use SGP vs the
  season FA cohort with final-standings denominators; $/SGP spreads `SALARY_POOL − 480` over all counted
  lines. Hitter PA ≈ AB × the player's MLB PA/AB that season (fallback 1.12).
- *Short stints:* a counted pitcher's strikeouts are compared against a replacement prorated to the innings he
  threw (`result.js sgpOf`), the way hitters are prorated by PA. `calcPlayerSGP` alone docks a 3-IP arm ~$12.
- *Grade* (what moves are judged on): **production** for trades, pickups, swaps and cuts — freed salary is only worth
  what it later buys, and offseason cuts are free, so dumping a contract is worth no more than cutting it; **value −
  price** for auction buys, where the price is the budget; **0** for salary resets (cap moves, see winter summary).
  Before this, salary flipped 60% of offseason-cut and 56% of offseason-trade verdicts (e.g. Pressmerlyn +51 → −20).
- *Future value* (trades, 2026-05-24 → season end): Σ in − Σ out of each player's value BEYOND this season, as of
  the trade date = suite dynasty surplus (weights 0.90/0.81, prospect floors from that day's prospects.csv) minus the
  this-season rental surplus, floored at $0 (a bad contract can be cut free). Shown beside the grade, never mixed in.
- *Production vs result:* every move carries `production` (what the counted stats were worth, no salary) and
  `result` (after salary: cost of holding, credit for freeing). Trades are zero-sum: the two sides are exact mirrors.
- *Offseason* (Oct 1 → that season's auction): cut + same-team auction rebuy = **salary reset**, graded
  `old − new salary`. Winter summary per team: cap freed, reset savings, net trade salary, auction spend/return.
- *Luck* is **off in v2** (null): lineup-only results vs every-day projections measured bench time, not luck.

**Points contributed** (`audit/lib/contributed.js`): team final points minus its points with that player's
counted line removed (rates re-weighted over the team's counted PA/IP). No invented replacement. Removing a
pitcher never trips the 1,250-IP cliff (a team that reached the minimum had bench arms). **Ottoneu rule:** a team
under 1,250 IP scores 0 in all four pitching categories (reproduces 2024–26 final points within tie half-points).
Title-deciding = net points ≥ the real margin for 1st or the top-3 line.

**Manager changes** (`audit/lib/eras.js`): teams that changed hands are split by date for anything summed per
team. Prospects R Us: new manager from 2025-10-01 (the 2026 offseason). Misiorowski Index: new manager from
2026-08-15. Season-long counts (most active/patient) only compare managers who ran the team all season.

**Data quirks handled:** Ottoneu links only the receiving team on trade rows (from-team id
filled from names); one trade's rows can be stamped 1–2 s apart (grouped within 60 s);
offseason cut rows show $0 (last carried salary used); commissioner rows read `add (C)`.

**Accepted approximations:** per-season production lines (two stints on one team in a season are
combined and flagged); moves are evaluated one at a time (impacts don't sum); buildStandings doesn't
split ties into half points.

## 10. Rolling Statcast trends (Hot board: Skill risers / fallers)

**Question:** has a player's underlying skill changed in the last 14 or 30 days, and has a change like that
historically carried into rest-of-season results?

**Data.** Player-day count records (never averages, so any window is the sum of its days) from MLB game feeds,
built daily by `scripts/statcastdaily.gs`. Savant bat tracking, swing path and stance boards are pulled
weekly for the window and the before-window. Live files go in `data/statcast/`. The Python side is in
`prospects-model/psmodel/trends.py` and `savant_bat.py`, and the JS mirror is `statcasttrends.js`. Parity is
tested on 230 real cases, the game-feed records on a real game, and the Savant parsers on real boards.

**Signal.** Window vs the player's own baseline (prior season plus this season before the window):
- z = delta / se, flagged when |z| ≥ cut.z and |delta| ≥ cut.min;
- EV90's se uses 3× the baseline Q95–Q85 spread;
- the pitch-mix shift is the largest change in usage share.

**Calibration** (`trends_run.py` writes `data/statcast_calibration.json`):
- 8 checkpoints a season (May 1 to Aug 15).
- Grid over z and min. Fit 2021–24, holdout 2025–26; Savant boards fit on 2024, holdout 2025–26.
- Outcome: rest-of-season OPS change (ERA drop for pitchers) vs the pre-level. Graded against matched
  unflagged controls (same season, checkpoint, metric, window, pre-level quintile, sample tercile).
- "Tested" needs:
  - a fit CI that excludes 0;
  - a holdout that keeps at least 1/3 of the fit lift;
  - holdout n ≥ 40.

**Tested** (fit / holdout lift):
- Hitters:
  - EV90 up, 30-day: +.032 / +.029 OPS.
  - EV90 down: −.015 / −.013.
  - Bat speed up, 14-day: +.029 / +.015.
  - Hard-swing% up: +.040 / +.021.
  - Smaller: avg EV, LA down, hard-hit% up, barrel% down, whiff% down.
- Pitchers:
  - FB velocity up, 30-day: +.54 / +.25 ERA.
  - CSW% down: −.28 / −.27.
  - Throwing more of a whiff pitch: the pitch-type usage gain is 15+ points over 14 days, on a pitch whose
    whiffs per swing beat the 2021–24 league rate for its type. +.35 / +.18 ERA.
    - This replaced the plain pitch-mix shift (≥ .10: +.19 / +.23), which is now "superseded". It had
      the same evidence but flagged 10× as many pitchers (164 vs 8 in the July 2026 replay).
- Pitcher extras tested 2026-12-15 (`trends_pitch.py`), on the same grid and holdout:
  - Secondary-pitch spin up: +.21 / +.20, 48% vs 42% improved, but the fit CI is −.01 to +.42, so it is
    "weak" (shown only with the toggle). It is the first candidate to regrade with 2027.
  - Secondary velocity, movement and whiff%: nothing.
  - Release height and side (arm slot): nothing.

**Earlier flags** (`trends_early.py`, 2026-12-16):
- 7-day window, same grid and rule: only fastball velocity up passes. Shipped as `p_fb_speed7` (a metric
  with its own `windows: (7,)`): +0.46 / +0.28 ERA, 59% vs 48%. The board drops it when the 30-day velo flag fires
  the same way.
  Hitter batted-ball metrics never reach the 25-ball window floor in 7 days, so 14 days is the earliest
  hitter read.
- Leads (`--near`): hot plus a skill-up move past 1/2 or 3/4 of the tested cut, no full flag, vs equally hot
  players with no move: hitters +.018 / +.005 and +.006 / +.006 OPS, pitchers wrong-way. No signal; not built.
- Hot and backed (top 20% of 14-day results, matched on hotness too): skill-up flag +.022 / +.017 OPS vs
  other hot hitters; skill-down flag −.020 / −.024. Consistent but weak (fit CI touches 0, n 135 / 60).

**Expert-article hypotheses** (`trends_hyp.py`, 2026-12-23). Shipped from it: the `h_air_ev` signal (new hitter
fields air_bbe / air_ev_sum / air_ev_sq) and the **Buy low / Sell high** views. Those use `data/statcast_luck.json`:
an expected-OPS / ERA linear model on `trends.luck_features` (new pitcher fields bip_a / hard_a / barrels_a),
fitted on 2021–24 and graded with controls also matched on last season's level. Cuts: hitters −.120 / +.100 OPS vs
expected, pitchers +2.0 / −1.0 ERA; min 100 PA / 90 outs. JS mirror `stLuckFeatures` / `stLuckFlags`, parity fixture
`trends_luck_fixture.py`. Regrade: `python trends_hyp.py` (republishes the model). Details:
- Luck gap (season-to-date result vs expected from skill inputs, fitted on 2021–24, matched on same
  season-to-date result quintile): hitters ±.120 OPS → +.054 / +.039 (buy) and −.075 / −.071 (sell);
  pitchers ±1.5 ERA → +1.05 / +1.12 and −0.67 / −0.58. All tested. Lucky-out share alone: weak.
- Fly-ball/line-drive EV change: tested both ways (+.022 / +.021, −.016 / −.013). Barrels/PA weak;
  launch-angle sd nothing.
- On HR rate: EV90 up +0.42 / +0.53 HR/100 PA beats barrel% (+0.21 / +0.20, weak). On pitcher K%: velo,
  whiff% and CSW% up all tested.

**Early evidence** (`data/statcast_early.json`; 2027 is the first true holdout):
- Stance angle back toward last season's (drifted 10°+, came back 7°+): +.054 OPS, n 100, 66% improved vs 50%.
  - +.092 when last season's OPS beat this season's by .050+.
  - Drifting further away: −.024.
- EV90 up together with a stance change: +.059, n 42.

**Full table:** `docs/statcast-signals-guide.md` (regenerate with `prospects-model/trends_guide.py`).

**On the page.** Tested signals and early evidence show by default. The **Show weaker signals** toggle adds:
- "weak" metrics (▴/▾): right direction in 2021–24 but short of the holdout bar, like secondary spin;
- the untested swing-path and stance changes (△/▽).

Each of those is capped at 2 per player. "Drop" and "superseded" verdicts never show.

**Untested.** Attack angle, swing tilt, attack direction, ideal-AA%, foot separation, stance angle, depth and
plate distance alone are all weak. They show as △/▽ only when 30-day results moved the same way
(OPS ±.050 / ERA ±1.00, ≥ 40 PA / 30 outs), at most 2 per player.

**Known gaps.**
- Average EV runs 0–1.5 mph under Savant (Savant imputes untracked balls). Harmless, since changes are measured
  against the same source.
- No Savant bat data before April 2024.
- A game-feed correction after the daily run is not reflected in season totals (a rerun of a date is a no-op).
