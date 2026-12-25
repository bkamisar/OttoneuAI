// shared.js — Ottoneu 4x4 Tool Suite core logic
// Load via <script src="shared.js"> in every tool page.

// ── CONSTANTS ────────────────────────────────────────────────────────────────
const CATS         = ["OBP","SLG","HR","R","ERA","WHIP","HR9","SO"];
const LOWER_BETTER = new Set(["ERA","WHIP","HR9"]);
const NUM_TEAMS    = 12;
const SALARY_POOL  = 4800;    // $400 × 12 teams

// BatX RoS projections are already regression-adjusted from real stats-to-date.
// Setting these to 0 passes rate stats through unchanged (no double regression).
// LG_MEAN is retained for future Y1/Y2 regression use; currently inactive (REGRESS = 0).
// Values = mean team stats across 24 team-seasons (2024 + 2025, 12 teams each).
const REGRESS_PA = 0;
const REGRESS_IP = 0;
const LG_MEAN = { OBP: 0.325, SLG: 0.430, ERA: 3.735, WHIP: 1.197, HR9: 1.087 };

const OF_GAME_CAP  = 810;     // 5 OF × 162 games
const SLOT_CAP     = 162;

// ── PA-BUDGET LINEUP ────────────────────────────────────────────────────────
// A lineup slot's hard capacity is SLOT_CAP games — one player can never exceed
// it, so primaries are never capped. PA_PER_SLOT is the EXPECTED full-season PA
// of a full-timer: below it, the slot has leftover days a bench bat would cover.
const PA_PER_SLOT = 650;
// Full-season thresholds; scaled to the active budget inside optimizeHitterLineup.
// Scaling matters: fixed thresholds invert in September, when every RoS
// projection is tiny and a fixed ramp would re-introduce volume bias.
const PA_FULL_RATE_FULL = 150;  // below (scaled) this, rate is ramped down as a partial sample
const PA_MIN_SHARE_FULL = 100;  // don't supplement (or accept a backup) below this (scaled)
// Hitter ranking weights: per-rate-unit z-value of filling one slot, derived
// from the Aug 2026 SGP denominators (D_OBP .0083, D_SLG .0094, D_HR 8.39,
// D_R 17.84; avg lineup PA 2355 / AB 2082), normalized to OBP = 1:
//   w_obp = 1/(T_PA·D_OBP)   w_slg = 0.9/(T_AB·D_SLG)   w_hr = 1/D_HR   w_r = 1/D_R
// OPS alone misranks: it overweights empty OBP/AVG and ignores HR/R (~24% of a
// starter's rank score); 380 rostered pairs flip order vs this key.
const HIT_RANK_W = { obp: 1.0, slg: 0.905, hrPerPA: 2.34, rPerPA: 1.10 };
const IP_MAX       = 1500;
const IP_MIN       = 400;   // RoS projections have lower IP totals; 400 works year-round
const TWO_WAY_IP_MIN = 30; // Min projected IP for a hitter to count as a true two-way pitcher

// ── PRORATION ────────────────────────────────────────────────────────────────
// Returns the fraction of the MLB season remaining as of today.
// Used by FA and trade tools to show rest-of-season dollar value alongside
// full-season value. Approximates opening day as March 28, end as September 28.
// Offseason (after Sep 28, before Mar 28): the whole NEXT season lies ahead, so
// the factor is 1.0 and "this season" means next season's full-year projections.
// (Returning 0 after Sep 28 used to shrink every PA/IP budget to the 10% floor.)
function rosProrationFactor() {
  const year  = new Date().getFullYear();
  const start = new Date(year, 2, 28);  // March 28
  const end   = new Date(year, 8, 28);  // September 28
  const today = new Date();
  if (today <= start || today > end) return 1.0;
  return (end - today) / (end - start);
}

// True between seasons (after Sep 28, before Mar 28) — same window as above.
function isOffseason() {
  const year  = new Date().getFullYear();
  const today = new Date();
  return today < new Date(year, 2, 28) || today > new Date(year, 8, 28, 23, 59, 59);
}

// Current standings for the RoS blend. In the offseason they belong to the season
// that just ended, so they are ignored and pages value next season on projections alone.
function loadCurrStandings() {
  return isOffseason() ? null : loadData('ottoneu_curr_standings');
}

// ── OFFSEASON TRADE ECONOMICS ────────────────────────────────────────────────
// Between seasons every team must be under the $400 cap by the January cut
// deadline, and cuts before then are free. Two consequences for trades:
//   1. A bad contract is worth $0 to its owner, never less: he can cut it free.
//   2. Cap room is money, but less than we thought: $11+ auction buys of March 2025-26 returned
//      $0.82-0.94 of listed value per dollar (66 buys).
// YOUR side of a trade is scored on what a player adds to a real lineup, because listed values
// do not add up: five $12 bats list like one $60 bat but mostly replace players you have.
// Measured 2026-12-14 by adding/removing every player on all 12 trimmed rosters (3,400 cases):
// a hitter adds about LINEUP_SHARE x (value - LINEUP_SPOT_COST), since each uses up a lineup spot;
// a reliever uses few innings and adds his full value. Re-measured on REAL 2026 production (rosters
// of June 1 and Aug 1, full-season lines; 2026-12-15): hitters 0.88-0.90 above $5.50-6.50, starters
// 1.00-1.11 above $4-4.50 (the first fit, 0.83 above $5.50, undercharged starters ~20%).
//   CAP_DOLLAR_VALUE  lineup value a salary dollar buys at the auction: that curve applied to
//                     the 66 $11+ buys of March 2025-26 (49 hitters, 17 starters): 0.59. In LINEUP dollars; never charge it against listed value.
//   CAP_DOLLAR_BASE   how much salary PARTNERS act as if it matters. They keep paying for
//                     expensive stars (Soto at $65, Lindor at $43, Riley at $32), so their
//                     view charges little. Used only to guess what they will accept.
// A team that must cut players with positive surplus to get legal values a dollar more:
// its marginal cut's surplus per dollar is added on top.
const SALARY_CAP_LIMIT    = 400;
const CAP_DOLLAR_VALUE    = 0.6;
const LINEUP_SPOT_COST    = 5.5;    // hitters
const LINEUP_SHARE        = 0.87;
const SP_SPOT_COST        = 4;      // starters
const SP_SHARE            = 1.0;
// Prospect values are averages over busts and regulars; a ~$25 regular keeps 65% on the curve.
const PROSPECT_LINEUP_SHARE = 0.65;
const CAP_DOLLAR_BASE     = 0.25;

function isRelieverLine(p) { const x = p && (p.proj || p.proj_y1); return !!(x && p.type === 'P' && x.role === 'RP'); }
// 'H' | 'SP' | 'RP' for the curve below.
function lineupRole(p) { return isRelieverLine(p) ? 'RP' : (p && p.type === 'P' ? 'SP' : 'H'); }
// One season's listed $ -> what it adds to a real lineup. role: 'H' | 'SP' | 'RP' (true = 'RP').
function lineupValue(v, role) {
  v = Math.max(0, v || 0);
  if (role === true || role === 'RP') return v;
  if (role === 'SP') return SP_SHARE * Math.max(0, v - SP_SPOT_COST);
  return LINEUP_SHARE * Math.max(0, v - LINEUP_SPOT_COST);
}
// What a player is worth to YOU in an offseason trade: lineup value minus what his salary would
// have bought instead, never below $0 (cut him free). vm = his value-map entry; dynasty = the
// long-term lens (ownDynasty, from calculateDynastyValues). extraRate = salary charge on top of
// CAP_DOLLAR_VALUE for a team forced into good cuts.
// rosterValue (optional, rosterLineupValues): what he adds to the actual roster this season;
// replaces the curve for season 0, later seasons stay on the curve (rosters change).
function ownTradeValue(p, vm, dynasty, extraRate, rosterValue) {
  vm = vm || {};
  const salary = Math.max(1, p.salary || 0);
  const longTerm = dynasty && vm.ownDynasty != null;
  const curve0 = lineupValue(vm.projectedValue, lineupRole(p));
  const delta = rosterValue == null ? 0 : rosterValue - curve0;
  const own = longTerm ? (vm.ownDynastyRaw != null ? vm.ownDynastyRaw + delta : vm.ownDynasty)
    : curve0 + delta - CAP_DOLLAR_VALUE * salary;
  return Math.max(0, own - (extraRate || 0) * (longTerm ? (vm.ownCost || salary) : salary));
}

// ROSTER-SPECIFIC lineup value (2026-12-14): the curve above is a league average; on a real roster
// a player can matter far more (your only middle infielder) or less (a fifth outfielder). Returns
// { key: $ } for every player on `roster` (what losing him costs) and every player in `candidates`
// (what adding him gains), re-optimizing the lineup and the 1,500-IP staff each time. PA/IP the
// roster cannot fill go to the free-agent replacement line, so a lost player is replaced, not
// left empty. Pass the roster AFTER its offseason cuts. Same $ per SGP as the valuation.
function rosterLineupValues(roster, candidates) {
  const repl = FA_BASELINES.proj || {};
  if (!repl.H || !repl.P || !SGP_RATE) return {};
  const D = leagueSGPDenoms(1), k = p => p.fgId || p.name;
  const paCap = HITTER_SLOTS.filter(s => !/_\d$/.test(s.id)).length * paSlotBudget();
  const ipCap = IP_MAX * Math.max(rosProrationFactor(), 0.1);
  const hitScore = ros => {
    const lu = optimizeHitterLineup(ros.filter(p => p.type === 'H' && p.proj));
    let pa = 0, hr = 0, r = 0, ob = 0, sl = 0;
    Object.values(lu).filter(Boolean).forEach(p => { const b = p._proj || p.proj; pa += b.pa || 0; hr += b.hr || 0; r += b.r || 0; ob += (b.obp || 0) * (b.pa || 0); sl += (b.slg || 0) * (b.pa || 0); });
    const f = Math.max(0, paCap - pa), rp = repl.H.pa || 1, T = Math.max(paCap, pa);
    return (hr + f * repl.H.hr / rp) / D.HR + (r + f * repl.H.r / rp) / D.R
      + (ob + f * repl.H.obp) / T / D.OBP + (sl + f * repl.H.slg) / T / D.SLG;
  };
  const pitScore = ros => {
    const sel = selectPitchers(ros.filter(p => p.type === 'P' && p.proj), ipCap);
    let ip = 0, so = 0, er = 0, wh = 0, h9 = 0;
    (sel || []).forEach(p => { const b = p._proj || p.proj, i = b.ip || 0; ip += i; so += b.so || 0; er += i * (b.era || 0); wh += i * (b.whip || 0); h9 += i * (b.hr9 || 0); });
    const f = Math.max(0, ipCap - ip), P = repl.P, T = Math.max(ipCap, ip);
    return (so + f * P.so / (P.ip || 1)) / D.SO - (er + f * P.era) / T / D.ERA
      - (wh + f * P.whip) / T / D.WHIP - (h9 + f * P.hr9) / T / D.HR9;
  };
  const score = { H: hitScore, P: pitScore }, out = {};
  const base = { H: hitScore(roster), P: pitScore(roster) };
  roster.forEach(p => {
    if (!p.proj) return;
    const t = p.type === 'P' ? 'P' : 'H';
    out[k(p)] = Math.max(0, (base[t] - score[t](roster.filter(q => q !== p))) * SGP_RATE[t]);
  });
  (candidates || []).forEach(p => {
    if (!p.proj || out[k(p)] != null) return;
    const t = p.type === 'P' ? 'P' : 'H';
    // Floored: the staff picker is a heuristic, and nobody starts a player who makes the team worse.
    out[k(p)] = Math.max(0, (score[t](roster.concat([p])) - base[t]) * SGP_RATE[t]);
  });
  return out;
}
// The roster a team will field after its free offseason cuts. Cut one player at a time, the one
// worth least to THIS roster first, and re-measure after each cut: two players at one spot each look
// replaceable while both are there (Seager and Keaschall), so cutting all of them at once would leave
// the spot empty. Stops when everyone left is worth something to the roster. dm = dynasty map.
// Then a player cut early (while the spot was still crowded) is added back if he now helps.
// plan (optional, loadRosterPlan): YOUR decisions win. 'cut' players are out for good, 'keep'
// players are never cut; only undecided players are guessed.
function fieldedRoster(roster, dm, plan) {
  const k = p => p.fgId || p.name;
  plan = plan || {};
  const all = roster.filter(p => p.proj && dm[k(p)] && plan[k(p)] !== 'cut');
  const raw = (p, rv) => {
    const vm = dm[k(p)];
    const curve0 = lineupValue(vm.projectedValue, lineupRole(p));
    const now0 = rv[k(p)] == null ? curve0 : rv[k(p)];
    return vm.ownDynastyRaw != null ? vm.ownDynastyRaw + now0 - curve0
      : now0 - CAP_DOLLAR_VALUE * Math.max(1, p.salary || 0);
  };
  let cur = all.slice();
  for (let guard = 0; guard < 2 * all.length; guard++) {
    const rv = rosterLineupValues(cur, all.filter(p => cur.indexOf(p) < 0));
    let worst = null, worstV = 0, best = null, bestV = 0;
    all.forEach(p => {
      const v = raw(p, rv);
      if (cur.indexOf(p) >= 0) { if (v < worstV && plan[k(p)] !== 'keep') { worstV = v; worst = p; } }
      else if (v > bestV) { bestV = v; best = p; }
    });
    if (worst) cur = cur.filter(p => p !== worst);
    else if (best) cur = cur.concat([best]);
    else break;
  }
  return cur;
}

// YOUR offseason plan, marked on the roster page: { playerKey: 'keep' | 'cut' } for your team.
// Stored with the team name, so switching teams on the Data Hub starts a clean plan.
const ROSTER_PLAN_KEY = 'ottoneu_roster_plan';
function loadRosterPlan(team) {
  const s = loadData(ROSTER_PLAN_KEY);
  return s && s.team === team && s.plan ? s.plan : {};
}
function saveRosterPlanChoice(team, key, choice) {
  const plan = Object.assign({}, loadRosterPlan(team));
  if (choice === 'keep' || choice === 'cut') plan[key] = choice; else delete plan[key];
  saveData(ROSTER_PLAN_KEY, { team: team, plan: plan });
  return plan;
}

function offseasonValue(surplus) { return Math.max(0, surplus || 0); }

// Offseason trade value: gross value minus the salary charged ONCE at the rate c (see the
// two rates above; default = the partners' rate, i.e. what he would fetch). Floored at $0:
// a bad contract is cut free.
//   value  = gross value in the lens (Y0 $ or dynasty $)
//   cost   = salary cost over the same horizon (value - surplus)
//   market = optional { actual: 2026 $ (rates at 2027 playing time), sample: 0-1,
//            proj: Y0 projected $ } -- blends MARKET_BLEND x sample of what he
//            actually did into the value (partners' view)
const MARKET_BLEND = 0.25;
function offseasonTradeValue(value, cost, c, market) {
  let v = value || 0;
  if (market && market.actual != null) v += MARKET_BLEND * (market.sample == null ? 1 : market.sample) * (market.actual - (market.proj || 0));
  return Math.max(0, v - (c == null ? CAP_DOLLAR_BASE : c) * Math.max(0, cost || 0));
}

// players: [{ salary, surplus, own }] for one team (surplus in the lens being used; own =
// ownTradeValue, optional).
// Returns { payroll, over, keptPay, need, cuts, rate }:
//   keptPay = salary of the players worth keeping (surplus > 0)
//   need    = $ of positive-surplus players that still must go to reach $400
//   rate    = the salary charge in this team's own eyes as a trade PARTNER
//   ownRate = what a dollar of cap room is really worth to it (your side, net results)
function teamCapPlan(players, cap) {
  cap = cap || SALARY_CAP_LIMIT;
  const sal = p => Math.max(0, p.salary || 0);
  const payroll = players.reduce((s, p) => s + sal(p), 0);
  const keep = players.filter(p => (p.surplus || 0) > 0);
  const keptPay = keep.reduce((s, p) => s + sal(p), 0);
  const need = Math.max(0, keptPay - cap);
  const cuts = [];
  let lambda = 0, ownLambda = 0;
  if (need > 0) {
    const order = keep.slice().sort((a, b) => a.surplus / Math.max(1, sal(a)) - b.surplus / Math.max(1, sal(b)));
    let freed = 0;
    for (const p of order) {
      if (freed >= need) break;
      cuts.push(p); freed += sal(p); lambda = p.surplus / Math.max(1, sal(p));
      ownLambda = Math.max(0, p.own == null ? p.surplus : p.own) / Math.max(1, sal(p));
    }
  }
  return { payroll, over: Math.max(0, payroll - cap), keptPay, need, cuts, rate: CAP_DOLLAR_BASE + lambda,
    ownRate: CAP_DOLLAR_VALUE + ownLambda };
}

// ── REPO AUTO-LOAD ───────────────────────────────────────────────────────────
// Maps data/ filenames to localStorage keys and parser functions.
// Matches the keys the rest of the app reads from localStorage.
const REPO_FILES = [
  { file: 'roster.csv',           key: 'ottoneu_roster',            parse: parseRosterCSV },
  { file: 'proj_hitting.csv',     key: 'ottoneu_proj_hitting',      parse: parseHittingProjections },
  { file: 'proj_pitching.csv',    key: 'ottoneu_proj_pitching',     parse: parsePitchingProjections },
  { file: 'proj_hitting_y1.csv',  key: 'ottoneu_proj_hitting_y1',   parse: parseHittingProjections },
  { file: 'proj_pitching_y1.csv', key: 'ottoneu_proj_pitching_y1',  parse: parsePitchingProjections },
  { file: 'proj_hitting_y2.csv',  key: 'ottoneu_proj_hitting_y2',   parse: parseHittingProjections },
  { file: 'proj_pitching_y2.csv', key: 'ottoneu_proj_pitching_y2',  parse: parsePitchingProjections },
  { file: 'prospects.csv',        key: 'ottoneu_prospects',          parse: parseProspectsCSV },
  { file: 'standings.csv',        key: 'ottoneu_curr_standings',     parse: parseCurrStandings },
  // Shaky-value flags + ZiPS fills for Steamer placeholders (tools/build_proj_flags.js).
  { file: 'proj_flags.csv',          key: 'ottoneu_proj_flags',          parse: parseCSV },
  { file: 'proj_fills_hitting.csv',  key: 'ottoneu_proj_fills_hitting',  parse: parseHittingProjections },
  { file: 'proj_fills_pitching.csv', key: 'ottoneu_proj_fills_pitching', parse: parsePitchingProjections },
  { file: 'market_2026.csv',         key: 'ottoneu_market_2026',         parse: parseCSV },
  // What ~24 similar 4x4 leagues pay each player (Ottoneu average salaries; leaguePriceFor).
  { file: 'avg_salaries.csv',        key: 'ottoneu_avg_salaries',        parse: parseAvgSalaries },
  // ZiPS for the same season as proj_*.csv, blended into it in the offseason (blendProjections).
  // memoryOnly: used once during the load, never written to localStorage. Phone browsers cap
  // a site near 5 MB and these two add ~0.7M characters; storing them made the mobile load hang.
  { file: 'proj_zips_hitting.csv',   key: 'ottoneu_proj_zips_hitting',   parse: parseHittingProjections, memoryOnly: true },
  { file: 'proj_zips_pitching.csv',  key: 'ottoneu_proj_zips_pitching',  parse: parsePitchingProjections, memoryOnly: true },
  // OOPSY for the same season: a second opinion on Steamer's rates (mixSecondOpinion). Offseason only.
  { file: 'proj_oopsy_hitting.csv',  key: 'ottoneu_proj_oopsy_hitting',  parse: parseHittingProjections, memoryOnly: true },
  { file: 'proj_oopsy_pitching.csv', key: 'ottoneu_proj_oopsy_pitching', parse: parsePitchingProjections, memoryOnly: true },
  // FV+ "soon" tiers from prospects-model/ (only the tier map is kept, not the 600 KB file).
  { file: 'prospect_model.json',     key: 'ottoneu_prospect_soon',       parse: parseProspectSoon },
  // Chances of a star / solid / bust season (outcomeChances; prospects-model/outcome_chances.py).
  { file: 'outcome_chances.json',    key: 'ottoneu_outcome_chances',     parse: parseOutcomeChances },
  // Birth dates for the dynasty aging curve (tools/build_ages.js).
  { file: 'ages.csv',                key: 'ottoneu_ages',                parse: parseAges },
];

// Fetches all data/ CSVs from the repo, parses them, and writes to localStorage.
// Returns a status map: { 'roster.csv': true, 'proj_hitting.csv': false, ... }
// Returns {} immediately on file:// so local dev is unaffected.
// Fetch with retry on transient failures (network errors, 5xx). A 404 is a
// genuine "file absent" and returns immediately without retrying. Guards against
// dropped fetches when many files load in parallel.
async function fetchWithRetry(url, attempts) {
  attempts = attempts || 3;
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      // no-store: these CSVs are auto-updated in the repo throughout the day,
      // and the browser's default HTTP cache has silently served stale copies
      // of individual files before (e.g. proj_hitting.csv) while everything
      // else on the page refreshed fine — surfacing as unmatched/"No Proj"
      // players with no visible error.
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok || res.status === 404) return res;
      lastErr = new Error('HTTP ' + res.status);
    } catch (e) {
      lastErr = e;
    }
    if (i < attempts - 1) await new Promise(r => setTimeout(r, 150 * (i + 1)));
  }
  throw lastErr;
}

// Files we show freshness stamps for — these get their real last-commit time
// from the GitHub API (see refineCommitStamps). Others just use fetch time.
const STAMPED_FILES = ['proj_hitting.csv', 'roster.csv', 'standings.csv'];

// Derive owner/repo from the GitHub Pages URL (e.g. bkamisar.github.io/OttoneuAI),
// falling back to the known repo for local dev / other hosts.
function repoSlug() {
  const host  = window.location.hostname || '';
  const parts = (window.location.pathname || '').split('/').filter(Boolean);
  if (host.endsWith('github.io') && parts.length) {
    return { owner: host.split('.')[0], repo: parts[0] };
  }
  return { owner: 'bkamisar', repo: 'OttoneuAI' };
}

// Real "last changed" time for a repo file = the date of the last commit that
// touched it (GitHub commits API). Cached ~30 min in localStorage to stay well
// under the 60/hr unauthenticated rate limit. Returns ms epoch or null.
const COMMIT_TS_TTL = 30 * 60 * 1000;
async function fetchLastCommitTs(path, key) {
  const cacheKey = key + '_commit';
  const cached = loadData(cacheKey);
  if (cached && (Date.now() - cached.checkedAt) < COMMIT_TS_TTL) return cached.ts;
  try {
    const { owner, repo } = repoSlug();
    const url = 'https://api.github.com/repos/' + owner + '/' + repo +
                '/commits?path=' + encodeURIComponent(path) + '&per_page=1';
    const res = await fetch(url, { headers: { 'Accept': 'application/vnd.github+json' } });
    if (!res.ok) return cached ? cached.ts : null;
    const arr = await res.json();
    if (!Array.isArray(arr) || !arr.length) return cached ? cached.ts : null;
    const ts = Date.parse(arr[0].commit.committer.date);
    saveData(cacheKey, { ts: ts, checkedAt: Date.now() });
    return ts;
  } catch (e) {
    return cached ? cached.ts : null;   // offline / rate-limited → keep last known
  }
}

async function autoLoadFromRepo() {
  if (window.location.protocol === 'file:') return {};
  const status = {};
  const mem = {};            // memoryOnly datasets, by key
  // Free the space older versions used for memoryOnly files.
  REPO_FILES.forEach(function(f) {
    if (f.memoryOnly) ['', '_ts', '_src'].forEach(function(s) { try { localStorage.removeItem(f.key + s); } catch (e) {} });
  });
  async function loadOne({ file, key, parse, memoryOnly }) {
    try {
      const res = await fetchWithRetry('./data/' + file);
      if (!res.ok) { console.warn('[autoLoad] 404:', file); status[file] = false; return; }
      const text = await res.text();
      const parsed = parse(text);
      console.log('[autoLoad]', file, '→', Array.isArray(parsed) ? parsed.length + ' rows' : typeof parsed);
      // A non-empty file that parses to zero rows means the upstream export
      // changed shape or came back blank — on 2026-08-30 proj_hitting.csv
      // arrived with every counting stat empty, so the PA>0 filter dropped all
      // 4874 rows. Overwriting good cached data with [] made every hitter show
      // "No proj" and handed the entire $4800 pool to pitchers, with no error.
      // Keep the last good copy and fail loudly instead.
      if (Array.isArray(parsed) && parsed.length === 0 && text.trim()) {
        console.error('[autoLoad] REJECTED:', file, '— file has content but parsed to 0 rows (bad/changed export). Keeping previous data.');
        status[file] = false;
        return;
      }
      if (memoryOnly) { mem[key] = parsed; status[file] = true; return; }
      if (!saveData(key, parsed)) { status[file] = false; return; }
      // Provisional freshness from the fetch (Last-Modified ≈ deploy time, else now).
      // For stamped files this is refined below to the real commit time.
      const lastMod = res.headers.get('Last-Modified');
      saveData(key + '_ts',  lastMod ? Date.parse(lastMod) : Date.now());
      saveData(key + '_src', 'repo');
      status[file] = true;
    } catch (e) {
      console.error('[autoLoad] ERROR:', file, e);
      status[file] = false;
    }
  }

  // Bounded concurrency. Firing all ~9 uncached requests at once reliably makes
  // a simple static server (python -m http.server locally) reset connections,
  // and a dropped file now means the page runs on stale or partial data. Three
  // at a time is still fast and stops the stampede.
  const queue = REPO_FILES.slice();
  await Promise.all([0, 1, 2].map(async function worker() {
    while (queue.length) await loadOne(queue.shift());
  }));

  // ZiPS fills for established, rostered players whom Steamer has at ~0 playing time.
  // Idempotent, and only while Steamer still shows the placeholder.
  [['ottoneu_proj_hitting', 'ottoneu_proj_fills_hitting', 'H'], ['ottoneu_proj_pitching', 'ottoneu_proj_fills_pitching', 'P']]
    .forEach(function(x) {
      const proj = loadData(x[0]), fills = loadData(x[1]);
      if (Array.isArray(proj) && Array.isArray(fills) && fills.length) {
        try { saveData(x[0], applyProjectionFills(proj, fills, x[2])); } catch (e) { console.error('[autoLoad] fills failed:', x[0], e); }
      }
    });

  // Offseason: "this season" = Steamer (rates averaged with OOPSY), then the blend's innings cut and any current ZiPS.
  if (isOffseason()) {
    [['ottoneu_proj_hitting', 'ottoneu_proj_oopsy_hitting', 'H'], ['ottoneu_proj_pitching', 'ottoneu_proj_oopsy_pitching', 'P']]
      .forEach(function(x) {
        const proj = loadData(x[0]), other = mem[x[1]];
        if (!Array.isArray(proj) || !Array.isArray(other) || !other.length) return;
        try { saveData(x[0], mixSecondOpinion(proj, other, x[2])); } catch (e) { console.error('[autoLoad] OOPSY mix failed:', x[0], e); }
      });
    [['ottoneu_proj_hitting', 'ottoneu_proj_zips_hitting', 'H'], ['ottoneu_proj_pitching', 'ottoneu_proj_zips_pitching', 'P']]
      .forEach(function(x) {
        const proj = loadData(x[0]), alt = mem[x[1]];
        if (Array.isArray(proj) && Array.isArray(alt) && alt.length) {
          try {
            const now = blendProjections(proj, alt, x[2]);
            saveData(x[0], now);
            const next = loadData(x[0] + '_y1');
            if (Array.isArray(next)) saveData(x[0] + '_y1', carryForwardYear(next, now, alt, x[2]));
          } catch (e) { console.error('[autoLoad] blend failed:', x[0], e); }
        }
      });
    // Next year's hitter playing time held to what real regulars keep (capNextYearPlayingTime).
    try {
      const now = loadData('ottoneu_proj_hitting'), next = loadData('ottoneu_proj_hitting_y1');
      if (Array.isArray(next)) saveData('ottoneu_proj_hitting_y1', capNextYearPlayingTime(next, now, loadData('ottoneu_ages'), prospectSeason() + 1));
    } catch (e) { console.error('[autoLoad] PA cap failed:', e); }
  }

  // Refine the stamped files' timestamps to the REAL last-commit time so the UI
  // shows when the data actually changed, not when the tab loaded. Best-effort.
  await Promise.all(STAMPED_FILES.map(async function(file) {
    if (!status[file]) return;
    const entry = REPO_FILES.find(function(f) { return f.file === file; });
    if (!entry) return;
    const ts = await fetchLastCommitTs('data/' + file, entry.key);
    if (ts) saveData(entry.key + '_ts', ts);
  }));

  return status;
}

// ── SAME-NAMED PLAYERS ───────────────────────────────────────────────────────
// The projection files carry no player ids, so rows are matched by name. Two players can
// share one (Max Muncy LAD / ATH); the MLB team tells them apart.
function rowsByName(rows) {
  const m = {};
  (rows || []).forEach(function(p) { if (p.name) (m[p.name] = m[p.name] || []).push(p); });
  return m;
}
// The projection row for a roster player: his MLB team's, else the one with the most playing time.
function rowForPlayer(index, player) {
  const rows = index[player.name];
  if (!rows) return null;
  if (rows.length === 1) return rows[0];
  const same = player.mlb ? rows.filter(function(p) { return p.mlb === player.mlb; }) : [];
  const vol = function(p) { return (p.proj && (p.proj.pa || p.proj.ip)) || 0; };
  return (same.length ? same : rows).reduce(function(a, b) { return vol(b) > vol(a) ? b : a; });
}
// The same player's row in another file. A shared name needs a team that is unique in both
// files; otherwise null (never guess).
function pairedRow(p, own, other) {
  const a = own[p.name] || [], b = other[p.name] || [];
  if (a.length === 1 && b.length === 1) return b[0];
  if (!p.mlb) return null;
  const same = function(q) { return q.mlb === p.mlb; };
  const bs = b.filter(same);
  return a.filter(same).length === 1 && bs.length === 1 ? bs[0] : null;
}

// ── PROJECTION FILLS + SHAKY-VALUE FLAGS ─────────────────────────────────────
// Steamer gives some established players a placeholder line (1 PA / 1 IP). For
// rostered ones, tools/build_proj_flags.js writes the ZiPS season as a fill; it
// replaces the Steamer row only while that row is still a placeholder, so a real
// Steamer projection takes over automatically. Filled rows carry filled:true.
function applyProjectionFills(proj, fills, type) {
  if (!Array.isArray(proj) || !Array.isArray(fills) || !fills.length) return proj;
  const byName = {};
  fills.forEach(function(f) { byName[f.name] = f; });
  const isPlaceholder = function(p) {
    return type === 'P' ? (p.proj && (p.proj.ip || 0) <= 5) : (p.proj && (p.proj.pa || 0) <= 10);
  };
  const seen = {};
  // A namesake's placeholder is not this player's: leave it when the name has a real line too.
  proj.forEach(function(p) { if (byName[p.name] && !isPlaceholder(p)) { seen[p.name] = true; delete byName[p.name]; } });
  const out = proj.map(function(p) {
    const f = byName[p.name];
    if (f && isPlaceholder(p)) { seen[p.name] = true; return Object.assign({}, f, { filled: true }); }
    return p;
  });
  fills.forEach(function(f) { if (!seen[f.name]) out.push(Object.assign({}, f, { filled: true })); });
  return out;
}

// ── OOPSY AS A SECOND OPINION (offseason) ────────────────────────────────────
// Averages OOPSY's rates into Steamer's before the ZiPS blend. While ZiPS is frozen this season's
// rates are half Steamer, half OOPSY. Playing time stays Steamer's: OOPSY's comes from
// Depth Charts. OOPSY is first moved to Steamer's average level (regulars, volume-weighted), or
// players it does not cover would gain or lose on the level gap alone. Fills, placeholders and
// unclear name matches are left alone. Idempotent (mixed:true).
function mixSecondOpinion(proj, alt, type) {
  if (!Array.isArray(proj) || !Array.isArray(alt) || !alt.length) return proj;
  const vol = type === 'P' ? 'ip' : 'pa';
  const placeholder = type === 'P' ? 5 : 10, regular = type === 'P' ? 60 : 250;
  const rates = type === 'P' ? ['era', 'whip'] : ['obp', 'slg'];
  const counting = type === 'P' ? ['so', 'hr'] : ['hr', 'r'];
  const own = rowsByName(proj), other = rowsByName(alt);
  const rate = function(b, k) { return counting.indexOf(k) >= 0 ? (b[k] || 0) / b[vol] : (b[k] || 0); };
  const pairs = proj.map(function(p) {
    if (p.mixed || p.blended || p.filled || !p.proj || !(p.proj[vol] > placeholder)) return null;
    const q = pairedRow(p, own, other);
    return q && q.proj && q.proj[vol] > 0 ? q.proj : null;
  });
  const gap = {};
  rates.concat(counting).forEach(function(k) {
    let w = 0, d = 0;
    proj.forEach(function(p, i) {
      if (!pairs[i] || p.proj[vol] < regular) return;
      w += p.proj[vol]; d += p.proj[vol] * (rate(p.proj, k) - rate(pairs[i], k));
    });
    gap[k] = w ? d / w : 0;
  });
  return proj.map(function(p, i) {
    if (!pairs[i]) return p;
    const b = Object.assign({}, p.proj), v = b[vol];
    const avg = function(k) { return Math.max(0, (rate(p.proj, k) + rate(pairs[i], k) + gap[k]) / 2); };
    rates.forEach(function(k) { b[k] = avg(k); });
    counting.forEach(function(k) { b[k] = avg(k) * v; });
    if (type === 'P') { b.hr9 = b.hr * 9 / v; b.er = b.era * v / 9; }
    return Object.assign({}, p, { proj: b, mixed: true });
  });
}

// ── STEAMER + ZIPS BLEND (offseason "this season") ───────────────────────────
// Weights graded on real results, 2016-26 preseason Steamer and ZiPS (MODEL.md "Projection
// archive tests"). alt = ZiPS rows for the SAME season (data/proj_zips_*.csv).
//   RATES: while the ZiPS file is the frozen one (made before the season just played) it counts
//     for nothing: at 15% it cut hitter error 0.2% and raised starter error, and at the old 50% it was
//     worse than Steamer alone. A new ZiPS release gets ZIPS_RATE_WEIGHT by itself.
//   PITCHER INNINGS: Steamer x STEAMER_IP_SHARE, for every pitcher with a real line, matched or
//     not. Starters and relievers both threw 0.80 of what Steamer said; ZiPS's innings add nothing.
//   HITTER PLAYING TIME: Steamer's; averaged with ZiPS once the file is current.
// Matched by name, and by MLB team for a shared name (pairedRow); with no clear match a player
// keeps Steamer's rates. Placeholders and ZiPS-filled rows are left alone. Idempotent (blended:true).
const ZIPS_RATE_WEIGHT = { H: 0.4, P: 0.2 };
const STEAMER_IP_SHARE = 0.8;
function blendProjections(proj, alt, type) {
  if (!Array.isArray(proj) || !Array.isArray(alt) || !alt.length) return proj;
  const own = rowsByName(proj), other = rowsByName(alt);
  const vol = type === 'P' ? 'ip' : 'pa';
  const minVol = type === 'P' ? 5 : 10;
  const counting = type === 'P' ? ['hr', 'h', 'bb', 'so'] : ['ab', 'h', 'bb', 'hbp', 'hr', 'r'];
  const rates = type === 'P' ? ['era', 'whip', 'hr9'] : ['obp', 'slg'];
  const frozen = isFrozenZips(alt, type + '0');
  return proj.map(function(p) {
    const s = p.proj;
    if (!s || p.blended || p.filled || (s[vol] || 0) <= minVol) return p;
    const pair = pairedRow(p, own, other), z = pair && pair.proj && pair.proj[vol] > 0 ? pair.proj : null;
    if (!z && type === 'H') return p;
    const w = z && !frozen ? ZIPS_RATE_WEIGHT[type] : 0;
    const v = type === 'P' ? s.ip * STEAMER_IP_SHARE : frozen ? s.pa : (s.pa + z.pa) / 2;
    const b = Object.assign({}, s);
    b[vol] = v;
    counting.forEach(function(k) { b[k] = ((s[k] || 0) / s[vol] * (1 - w) + (w ? (z[k] || 0) / z[vol] * w : 0)) * v; });
    rates.forEach(function(k) { b[k] = (s[k] || 0) * (1 - w) + (w ? (z[k] || 0) * w : 0); });
    if (type === 'P') b.er = b.era * v / 9;
    return Object.assign({}, p, { proj: b, blended: true });
  });
}

// The frozen ZiPS files (last pulled 2026-10-28, unchanged since at least 2026-05-24),
// recognized by content: 'row count|total playing time'. The moment a new ZiPS release
// replaces a file its fingerprint stops matching, and the normal blend (and no
// carry-forward) returns by itself. H0/P0 = this season, H1/P1 = the year after.
const FROZEN_ZIPS = { H0: '1900|767623', P0: '1838|130231', H1: '1899|765395', P1: '1824|129727' };
function zipsFingerprint(rows, type) {
  const vol = type === 'P' ? 'ip' : 'pa';
  return rows.length + '|' + Math.round(rows.reduce(function(s, p) { return s + ((p.proj && p.proj[vol]) || 0); }, 0));
}
function isFrozenZips(rows, slot) {
  return Array.isArray(rows) && zipsFingerprint(rows, slot[0]) === FROZEN_ZIPS[slot];
}

// ── NEXT-YEAR CARRY-FORWARD ──────────────────────────────────────────────────
// The frozen year-after file ignores the season just played. Keep what it is good for --
// how ZiPS expects a player to change from one year to the next -- and start from our
// CURRENT read of him: next = ZiPS next + (our this-season line - ZiPS this season), on
// rates; playing time stays ZiPS's. now = the blended this-season rows. Idempotent (carried:true).
function carryForwardYear(next, now, zipsNow, type) {
  if (!isFrozenZips(next, type + '1') || !isFrozenZips(zipsNow, type + '0') || !Array.isArray(now)) return next;
  const vol = type === 'P' ? 'ip' : 'pa';
  const rates = type === 'P' ? ['era', 'whip', 'hr9'] : ['obp', 'slg'];
  const counting = type === 'P' ? ['so', 'hr'] : ['hr', 'r'];
  const N = rowsByName(now), Z = rowsByName(zipsNow), X = rowsByName(next);
  return next.map(function(p) {
    const n = pairedRow(p, X, N), z = pairedRow(p, X, Z), y = p.proj;
    if (p.carried || !n || !n.blended || !z || !y || !(y[vol] > 0) || !(z.proj[vol] > 0)) return p;
    const b = Object.assign({}, y);
    rates.forEach(function(k) { b[k] = Math.max(0, (y[k] || 0) + (n.proj[k] || 0) - (z.proj[k] || 0)); });
    counting.forEach(function(k) {
      b[k] = Math.max(0, (y[k] || 0) / y[vol] + (n.proj[k] || 0) / n.proj[vol] - (z.proj[k] || 0) / z.proj[vol]) * y[vol];
    });
    if (type === 'P') b.er = b.era * b.ip / 9;
    return Object.assign({}, p, { proj: b, carried: true });
  });
}

// ── NEXT-YEAR PLAYING TIME CAP (hitters, offseason) ─────────────────────────────
// ZiPS's year-after file gives 23-27-year-old hitters 20-30% more PA than this season; real
// regulars (300+ PA, MLB 2015-26, 2020 skipped) kept 0.94-1.08x the next year
// (prospects-model/growth_by_age.py, audit/tools/model_growth_check.js, 2026-12-24).
// For a hitter with 300+ PA this season, next year's PA is capped at this season x the real
// ratio for his age next season; counting stats scale with PA, rates stay. Never raises.
// Part-timers are left alone (the measured group is regulars; a part-timer can win a job).
const NEXT_YEAR_PA_RATIO = { 22: 1.16, 23: 1.08, 24: 0.99, 25: 1.00, 26: 0.96, 27: 0.94, 28: 0.93,
  29: 0.91, 30: 0.94, 31: 0.89, 32: 0.83, 33: 0.84, 34: 0.90, 35: 0.82 };
function capNextYearPlayingTime(next, now, ages, season) {
  if (!Array.isArray(next) || !Array.isArray(now) || !ages) return next;
  const own = rowsByName(next), other = rowsByName(now);
  return next.map(function(q) {
    const p = pairedRow(q, own, other);
    if (q.paCapped || !p || !p.proj || !q.proj || !(p.proj.pa >= 300)) return q;
    const age = ageInSeason(ages[normalizeName(q.name)] || ages[q.name], season);
    if (age == null) return q;
    const cap = p.proj.pa * NEXT_YEAR_PA_RATIO[Math.min(Math.max(age, 22), 35)];
    if (!(q.proj.pa > cap)) return q;
    const f = cap / q.proj.pa, b = Object.assign({}, q.proj);
    ['pa', 'ab', 'h', 'bb', 'hbp', 'hr', 'r', 'sf', 'tb', 'd2', 'd3'].forEach(function(k) { if (typeof b[k] === 'number') b[k] *= f; });
    return Object.assign({}, q, { proj: b, paCapped: true });
  });
}

let _projFlagRaw = null, _projFlagMap = null;
function projFlagFor(p) {
  const raw = (typeof localStorage !== 'undefined') ? localStorage.getItem('ottoneu_proj_flags') : null;
  if (!raw) return null;
  if (raw !== _projFlagRaw) {
    _projFlagRaw = raw; _projFlagMap = {};
    (JSON.parse(raw) || []).forEach(function(f) { if (f && f.Name) _projFlagMap[normalizeName(f.Name)] = f; });
  }
  const key = p && (p.name || normalizeName(p.rawName || ''));
  return (key && _projFlagMap[key]) || null;
}

// What a player's ACTUAL 2026 season was worth -- his 2026 rates at his 2027
// projected playing time (tools/build_market_2026.js) -- as { actual, sample },
// or null if he had no real 2026 season. sample (0-1) = how full that season was. Used only to guess what trade partners
// will accept -- managers price on what they watched.
let _marketRaw = null, _marketMap = null;
function marketValueFor(p) {
  const raw = (typeof localStorage !== 'undefined') ? localStorage.getItem('ottoneu_market_2026') : null;
  if (!raw || !p) return null;
  if (raw !== _marketRaw) {
    _marketRaw = raw; _marketMap = {};
    (JSON.parse(raw) || []).forEach(function(r) {
      if (r && r.Name) _marketMap[normalizeName(r.Name) + '|' + r.Type] = { actual: +r.Value2026, sample: r.Sample == null || r.Sample === '' ? 1 : +r.Sample };
    });
  }
  const key = (p.name || normalizeName(p.rawName || '')) + '|' + (p.type || 'H');
  return key in _marketMap ? _marketMap[key] : null;
}

// ── OTHER LEAGUES' PRICES ────────────────────────────────────────────────────
// data/avg_salaries.csv: Ottoneu's average salary for each player across ~24 similar 12-team 4x4
// leagues (id|name|pos|avg|median|last10|roster%). Average salary mixes old contracts with recent
// auctions, so it is compared with what a player with OUR values usually costs, not with our values:
// fit on players rostered in half the leagues or more (2026-12-15), avg ~= a + b*next-season value
// + c*long-term value, typical miss $4. The gap = what other managers pay beyond that. Checked on
// 31 real 2026 trades: the side that overpaid by our values usually got players with a positive gap
// (correlation 0.36). Blending it into the trade finder did not help, so it is shown, not used.
const LEAGUE_PRICE_FIT = { H: [4.98, 1.08, -0.15], SP: [5.24, 0.88, -0.21], RP: [4.5, 0.46, -0.04] };
const LEAGUE_PRICE_GAP_MIN = 5;   // $ before a gap is worth acting on
function parseAvgSalaries(text) {
  return String(text || '').split(/\r?\n/).filter(l => l && l[0] !== '#').map(l => {
    const f = l.split('|');
    return { id: f[0], name: f[1], pos: f[2], avg: +f[3], med: +f[4], ros: +f[6] };
  }).filter(r => r.name && isFinite(r.avg));
}
let _avgRaw = null, _avgMap = null;
// { avg, expected, gap, ros } or null. nextValue / longValue: listed next-season and long-term $;
// role 'H' | 'SP' | 'RP'.
function leaguePriceFor(p, nextValue, longValue, role) {
  const raw = (typeof localStorage !== 'undefined') ? localStorage.getItem('ottoneu_avg_salaries') : null;
  if (!raw || !p) return null;
  if (raw !== _avgRaw) {
    _avgRaw = raw; _avgMap = {};
    (JSON.parse(raw) || []).forEach(function(r) { if (r && r.name) _avgMap[normalizeName(r.name)] = r; });
  }
  const r = _avgMap[p.name || normalizeName(p.rawName || '')];
  if (!r) return null;
  const b = LEAGUE_PRICE_FIT[role] || LEAGUE_PRICE_FIT.H;
  const expected = b[0] + b[1] * Math.max(0, nextValue || 0) + b[2] * Math.max(0, longValue == null ? (nextValue || 0) : longValue);
  return { avg: r.avg, expected: expected, gap: r.avg - expected, ros: r.ros };
}
// Table cell for the "Other leagues" column. buying: true on other teams' players (a low price is good).
function leaguePriceCell(lp, buying) {
  const td = document.createElement('td');
  if (!lp) { td.textContent = '—'; td.className = 'dim'; return td; }
  const g = Math.round(lp.gap);
  td.textContent = '$' + Math.round(lp.avg) + (Math.abs(g) >= 1 ? ' (' + (g > 0 ? '+' : '−') + Math.abs(g) + ')' : '');
  const good = buying ? lp.gap <= -LEAGUE_PRICE_GAP_MIN : lp.gap >= LEAGUE_PRICE_GAP_MIN;
  const bad  = buying ? lp.gap >= LEAGUE_PRICE_GAP_MIN : lp.gap <= -LEAGUE_PRICE_GAP_MIN;
  td.className = good ? 'surplus-pos' : bad ? 'surplus-neg' : 'dim';
  td.title = 'Average salary in ~24 similar 4x4 leagues: $' + lp.avg.toFixed(0) + ' (rostered in ' + Math.round(lp.ros) + '%). '
    + 'A player with our values usually goes for $' + lp.expected.toFixed(0) + ', so other managers value him '
    + (g >= 0 ? '$' + g + ' more' : '$' + (-g) + ' less') + ' than we do. '
    + (buying ? (lp.gap <= -LEAGUE_PRICE_GAP_MIN ? 'Likely cheap to get.' : lp.gap >= LEAGUE_PRICE_GAP_MIN ? 'His owner will likely want more than our value.' : '')
              : (lp.gap >= LEAGUE_PRICE_GAP_MIN ? 'Worth shopping before you keep or cut him.' : lp.gap <= -LEAGUE_PRICE_GAP_MIN ? 'Partners will likely offer less than our value.' : ''));
  return td;
}

// ── CHANCES OF A STAR / SOLID / BUST SEASON (offseason) ─────────────────────
// How often a player valued at $X next season really delivered at least $Y, from preseason Steamer
// 2016-26 against real results (prospects-model/outcome_chances.py -> data/outcome_chances.json).
// Injuries count: a season never played is $0. Next season only; display only, no value uses it.
const CHANCE_STAR = 30, CHANCE_SOLID = 15, CHANCE_BUST = 5;   // listed $
const CHANCE_MIN_VALUE = 2;                                   // below this there was nothing to learn from
function parseOutcomeChances(text) {
  const d = JSON.parse(text);
  ['H', 'P'].forEach(function(t) {
    const names = {};
    ((d.back && d.back[t]) || []).forEach(function(n) { names[normalizeName(n)] = 1; });
    d.back[t] = names;
  });
  return d;
}
// { star, solid, bust, worth, back, season } as 0-1 chances, or null. value: his listed $ next season;
// worth = chance his season is worth at least his salary ($1 minimum); back = missed most of last season.
function outcomeChances(p, value, salary) {
  if (!p || !p.proj || !(value >= CHANCE_MIN_VALUE) || !isOffseason()) return null;
  const m = loadData('ottoneu_outcome_chances');
  if (!m || !m.fit || m.season !== prospectSeason()) return null;
  const role = lineupRole(p), rows = m.fit[role];
  if (!rows || !rows.length) return null;
  const name = p.name || normalizeName(p.rawName || ''), back = !!(m.back[p.type] || {})[name];
  const age = role === 'H' ? ageInSeason((loadData('ottoneu_ages') || {})[name], m.season) : null;
  const d = Math.max(1, value * (back ? m.returning[role] : 1)), old = age != null && age >= 33 ? 1 : 0;
  // Log-odds at each fitted dollar bar, never rising with the bar; straight lines between bars.
  let last = Infinity;
  const pts = rows.map(function(r) {
    last = Math.min(last, r[1] + r[2] * Math.log(d) + r[3] * d / 30 + r[4] * old);
    return [Math.log(r[0]), last];
  });
  const atLeast = function(bar) {
    const x = Math.log(Math.max(1, bar));
    let i = 1;
    while (i < pts.length - 1 && pts[i][0] < x) i++;
    const a = pts[i - 1], b = pts[i];
    return 1 / (1 + Math.exp(-(a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]))));
  };
  return { star: atLeast(CHANCE_STAR), solid: atLeast(CHANCE_SOLID), bust: 1 - atLeast(CHANCE_BUST),
    worth: atLeast(salary || 0), back: back, season: m.season };
}
function chancePct(x) { return x < 0.01 ? '<1%' : x > 0.99 ? '>99%' : Math.round(x * 100) + '%'; }
function chanceClass(x) { return x >= 0.6 ? 'surplus-pos' : x < 0.4 ? 'surplus-neg' : ''; }
function chancesNote(season) {
  return 'Chances for ' + season + ', from how players with the same projected value really did in 2016-26, injuries included. '
    + 'Star = a $' + CHANCE_STAR + '+ season, solid = $' + CHANCE_SOLID + '+, bust = under $' + CHANCE_BUST + '. '
    + '"Worth his salary" = his season is worth at least what he is paid; it says how safe the contract is, not who helps you win more. '
    + 'Two players at the same position type and value get the same chances, except hitters 33+ and players back from a missed year (*), who are marked down. — = projected around $1, too low to judge.';
}

function projFlagLabel(f) {
  const s = f.Steamer + ' ' + f.Unit, z = f.Zips + ' ' + f.Unit;
  if (f.Kind === 'zips-fill') return { text: 'ZiPS', title: 'Using ZiPS ' + z + ': Steamer 2027 has ' + s + ' (likely injury or not projected yet). Check news before trading.' };
  if (f.Kind === 'steamer-zero') return { text: '⚠ ~0', title: 'Steamer 2027 has ' + s + ' vs ZiPS ' + z + ' — value is near $0. Check news.' };
  return { text: '⚠ ' + f.Unit, title: 'Playing-time split: Steamer ' + s + ' vs ZiPS ' + z + ' — the value uses Steamer, so treat it as shaky.' };
}

// Adds a small chip after a player's name element. No-op when the player isn't flagged.
function addProjFlag(el, p) {
  const f = projFlagFor(p);
  if (!f || !el || typeof document === 'undefined') return el;
  const lab = projFlagLabel(f);
  const chip = document.createElement('span');
  chip.className = 'proj-flag';
  chip.textContent = lab.text;
  chip.title = lab.title;
  chip.style.cssText = 'display:inline-block;margin-left:5px;padding:0 5px;border-radius:7px;font-size:0.72em;font-weight:600;line-height:1.5;vertical-align:middle;cursor:help;background:#fff3cd;color:#7a5c00;border:1px solid #e8d48a';
  el.appendChild(chip);
  return el;
}

// ── DATA FRESHNESS STAMPS ────────────────────────────────────────────────────
// Returns { ts, src } for a data key, or null if no timestamp recorded.
// src is 'repo' (auto-loaded from GitHub) or 'manual' (uploaded in browser).
function getDataStamp(key) {
  const ts = loadData(key + '_ts');
  if (!ts) return null;
  return { ts: ts, src: loadData(key + '_src') || 'manual' };
}

// Human-readable relative age, e.g. "3 days ago", "just now".
function relativeAge(ts) {
  const ms = Date.now() - ts;
  if (ms < 0) return 'just now';
  const min = Math.floor(ms / 60000);
  if (min < 1)  return 'just now';
  if (min < 60) return min + (min === 1 ? ' min ago' : ' mins ago');
  const hr = Math.floor(min / 60);
  if (hr < 24)  return hr + (hr === 1 ? ' hour ago' : ' hours ago');
  const d = Math.floor(hr / 24);
  if (d < 30)   return d + (d === 1 ? ' day ago' : ' days ago');
  const mo = Math.floor(d / 30);
  return mo + (mo === 1 ? ' month ago' : ' months ago');
}

// Formats a stamp for display: "Jun 27, 2026, 4:02 AM (auto) · 3 days ago".
// Returns 'Not loaded' when no stamp exists.
function formatDataStamp(key) {
  const s = getDataStamp(key);
  if (!s) return 'Not loaded';
  const when = new Date(s.ts).toLocaleString([], {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
  const tag = s.src === 'repo' ? 'auto' : 'uploaded';
  return when + ' (' + tag + ') · ' + relativeAge(s.ts);
}

// ── PROSPECT PARSER ──────────────────────────────────────────────────────────
function parseProspectsCSV(text) {
  // Strip UTF-8 BOM and split into non-empty lines.
  var lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(function(l) { return l.trim(); });

  // Find the header line by scanning for one that contains both Name and FV columns.
  // This handles FanGraphs' multi-line quoted first column header gracefully.
  var headerIdx = -1;
  for (var i = 0; i < Math.min(6, lines.length); i++) {
    if (lines[i].indexOf('Name') !== -1 && lines[i].indexOf('FV') !== -1) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx < 0) return [];

  // Detect delimiter from the first data row (not the header) so a manually
  // edited comma-separated header still works with tab-separated data rows.
  var firstData = lines[headerIdx + 1] || '';
  var delim = firstData.includes('\t') ? '\t' : ',';

  // Reuses the same quote-aware tokenizer parseCSV() uses elsewhere. The naive
  // line.split(delim) this used to do breaks on any comma inside a quoted
  // field — which the Report/TLDR scouting blurb reliably contains (ordinary
  // English sentences have commas), silently shifting every column after it
  // (Age, ETA, FV, and now the grade columns) for most prospects.
  function splitLine(line) {
    return parseCSVLine(line, delim).map(function(c) { return c.trim().replace(/^"|"$/g, ''); });
  }

  var headers = splitLine(lines[headerIdx]);
  var idx = {};
  headers.forEach(function(h, i) { idx[h] = i; });

  if (idx['Name'] === undefined || idx['FV'] === undefined) return [];

  return lines.slice(headerIdx + 1).map(function(line) {
    var cols = splitLine(line);
    var name = cols[idx['Name']] || '';
    var fv   = parseInt(cols[idx['FV']]) || 0;
    if (!name || !fv) return null;
    var rankRaw = idx['Top 100'] !== undefined ? parseInt(cols[idx['Top 100']]) : NaN;
    return {
      name:    normalizeName(name),
      rawName: name,
      rank:    isNaN(rankRaw) ? null : rankRaw,
      orgRank: idx['Org Rk']       !== undefined ? (parseInt(cols[idx['Org Rk']])       || null) : null,
      org:     idx['Org']          !== undefined ? (cols[idx['Org']]          || '')              : '',
      pos:     idx['Pos']          !== undefined ? (cols[idx['Pos']]          || '')              : '',
      level:   idx['Current Level']!== undefined ? (cols[idx['Current Level']]|| '')              : '',
      eta:     idx['ETA']          !== undefined ? (cols[idx['ETA']]          || '')              : '',
      fv,
      risk:    idx['Risk']         !== undefined ? (cols[idx['Risk']]         || '')              : '',
      age:     idx['Age']          !== undefined ? (parseFloat(cols[idx['Age']]) || null)         : null,
      // Present/future scouting grades (20-80 scale). Optional — older-format
      // prospects.csv files without these columns simply parse to null, same
      // graceful-degradation pattern as risk/age above.
      hitNow:  gradeCol(idx, cols, 'Hit_Now'),  hitFut:  gradeCol(idx, cols, 'Hit_Fut'),
      gameNow: gradeCol(idx, cols, 'Game_Now'), gameFut: gradeCol(idx, cols, 'Game_Fut'),
      rawNow:  gradeCol(idx, cols, 'Raw_Now'),  rawFut:  gradeCol(idx, cols, 'Raw_Fut'),
      spdNow:  gradeCol(idx, cols, 'Spd_Now'),  spdFut:  gradeCol(idx, cols, 'Spd_Fut'),
      fldNow:  gradeCol(idx, cols, 'Fld_Now'),  fldFut:  gradeCol(idx, cols, 'Fld_Fut'),
      armNow:  gradeCol(idx, cols, 'Arm_Now'),  armFut:  gradeCol(idx, cols, 'Arm_Fut'),
      fbNow:   gradeCol(idx, cols, 'FB_Now'),   fbFut:   gradeCol(idx, cols, 'FB_Fut'),
      slNow:   gradeCol(idx, cols, 'SL_Now'),   slFut:   gradeCol(idx, cols, 'SL_Fut'),
      cbNow:   gradeCol(idx, cols, 'CB_Now'),   cbFut:   gradeCol(idx, cols, 'CB_Fut'),
      chNow:   gradeCol(idx, cols, 'CH_Now'),   chFut:   gradeCol(idx, cols, 'CH_Fut'),
      splNow:  gradeCol(idx, cols, 'SPL_Now'),  splFut:  gradeCol(idx, cols, 'SPL_Fut'),
      ctNow:   gradeCol(idx, cols, 'CT_Now'),   ctFut:   gradeCol(idx, cols, 'CT_Fut'),
      cmdNow:  gradeCol(idx, cols, 'CMD_Now'),  cmdFut:  gradeCol(idx, cols, 'CMD_Fut'),
    };
  }).filter(Boolean);
}

function gradeCol(idx, cols, header) {
  if (idx[header] === undefined) return null;
  var n = parseInt(cols[idx[header]]);
  return isNaN(n) ? null : n;
}

// ── SECURITY HELPER ──────────────────────────────────────────────────────────
// Escape user-supplied strings before inserting into innerHTML.
function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── LOCAL STORAGE ────────────────────────────────────────────────────────────
// Returns false (and logs) instead of throwing when the browser refuses the write,
// usually because the site's storage quota is full (phones cap near 5 MB). A thrown
// error here used to abort autoLoadFromRepo and leave pages stuck on "Loading…".
function saveData(key, value) {
  const text = JSON.stringify(value);
  try {
    localStorage.setItem(key, text);
    return true;
  } catch (e) {
    console.error('[saveData] could not store', key, '(' + Math.round(text.length / 1000) + 'K chars):', e && e.name);
    return false;
  }
}

function loadData(key) {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { console.warn('loadData: bad JSON for key', key); return null; }
}

// True when a parsed dataset actually has rows. Pages must use this rather than
// a bare truthiness check: a projection file that parses to zero rows yields [],
// which is truthy, so `if (!projHit)` lets an empty player pool through and the
// page renders a valuation with half the league missing (see 2026-08-30).
function hasRows(data) {
  return Array.isArray(data) && data.length > 0;
}

function clearAllData() {
  const dataKeys = [
    'ottoneu_roster',
    'ottoneu_proj_hitting',  'ottoneu_proj_pitching',
    'ottoneu_proj_hitting_y1', 'ottoneu_proj_pitching_y1',
    'ottoneu_proj_hitting_y2', 'ottoneu_proj_pitching_y2',
    'ottoneu_prospects',
    'ottoneu_curr_standings',
  ];
  dataKeys.forEach(k => {
    localStorage.removeItem(k);
    localStorage.removeItem(k + '_ts');
    localStorage.removeItem(k + '_src');
  });
  ['ottoneu_dynasty_weights', 'ottoneu_my_team'].forEach(k => localStorage.removeItem(k));
}

// ── CSV PARSING ──────────────────────────────────────────────────────────────
function parseCSV(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  // Auto-detect delimiter: tab-separated if first line contains a tab
  const delim = lines[0].includes('\t') ? '\t' : ',';
  const headers = parseCSVLine(lines[0], delim).map(h => h.trim().replace(/^"|"$/g, ''));
  return lines.slice(1)
    .filter(l => l.trim())
    .map(line => {
      const values = parseCSVLine(line, delim);
      const obj = {};
      headers.forEach((h, i) => { obj[h] = (values[i] || '').trim().replace(/^"|"$/g, ''); });
      return obj;
    });
}

function parseCSVLine(line, delim) {
  delim = delim || ',';
  // For tab-delimited files, split directly (tabs won't appear inside quoted fields in FanGraphs exports)
  if (delim === '\t') return line.split('\t');
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { current += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(current); current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

// ── ROSTER PARSER ────────────────────────────────────────────────────────────
// ⚠️ Verify these against your actual Ottoneu roster CSV export headers
const ROSTER_COLS = {
  fgId:      'FG MajorLeagueID',  // FanGraphs player ID — primary match key
  name:      'Name',
  positions: 'Position(s)',        // e.g. "SS/2B" or "OF" or "SP"
  salary:    'Salary',             // e.g. "$60"
  team:      'Team Name',          // fantasy team name
  mlb:       'MLB Team',
};

function parseRosterCSV(text) {
  return parseCSV(text).map(row => ({
    fgId:      (row[ROSTER_COLS.fgId]      || '').trim(),
    name:      normalizeName(row[ROSTER_COLS.name] || ''),
    rawName:   (row[ROSTER_COLS.name]      || '').trim(),
    mlb:       (row[ROSTER_COLS.mlb]       || '').trim(),   // tells same-named players apart
    positions: parsePositions(row[ROSTER_COLS.positions] || ''),
    salary:    parseSalary(row[ROSTER_COLS.salary]  || '0'),
    team:      (row[ROSTER_COLS.team]      || '').trim() || 'Free Agent',
    type:      inferPlayerType(row[ROSTER_COLS.positions] || ''),
  }));
}

function normalizeName(name) {
  return String(name).toLowerCase()
    .replace(/[àáâãäå]/g, 'a').replace(/[èéêë]/g, 'e')
    .replace(/[ìíîï]/g, 'i').replace(/[òóôõö]/g, 'o')
    .replace(/[ùúûü]/g, 'u').replace(/ñ/g, 'n')
    .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

function parsePositions(posStr) {
  return String(posStr).toLowerCase().split(/[/,]/).map(p => p.trim()).filter(Boolean);
}

function parseSalary(str) {
  return parseFloat(String(str).replace(/[$,\s]/g, '')) || 0;
}

function inferPlayerType(posStr) {
  const tokens = String(posStr).toLowerCase().split(/[/,]/).map(p => p.trim());
  const hasPitching = tokens.some(p => p === 'sp' || p === 'rp' || p === 'p');
  const hasHitting  = tokens.some(p => ['c','1b','2b','ss','3b','of','dh','mi','ci','util'].includes(p));
  // Only classify as pitcher if there are NO hitting positions.
  // Players like "1b/of/rp" are hitters who occasionally pitch — treat as 'H'.
  return hasPitching && !hasHitting ? 'P' : 'H';
}

// ── PROJECTION PARSERS ───────────────────────────────────────────────────────
// ⚠️ Verify these against your actual FanGraphs projection CSV headers
// Actual FanGraphs projection export headers (tab-separated):
// Hitting:  #  Name  Team  G  PA  AB  H  HR  R  BB  HBP  OBP  SLG  wOBA  wRC+  ADP
// Pitching: #  Name  Team  GS  G  IP  ER  HR  SO  BB  HR/9  WHIP  ERA  ADP
const HITTING_PROJ_COLS = {
  fgId: 'fgId',
  name: 'Name', team: 'Team',
  pa: 'PA', ab: 'AB', h: 'H', bb: 'BB', hbp: 'HBP',
  hr: 'HR', r: 'R', obp: 'OBP', slg: 'SLG',
};

const PITCHING_PROJ_COLS = {
  fgId: 'fgId',
  name: 'Name', team: 'Team',
  ip: 'IP', bb: 'BB', hr: 'HR', so: 'SO',
  era: 'ERA', whip: 'WHIP', hr9: 'HR/9',
};

function parseHittingProjections(text) {
  return parseCSV(text)
    .filter(row => parseFloat(row[HITTING_PROJ_COLS.pa]) > 0)
    .map(row => {
      const n  = k => parseFloat(row[HITTING_PROJ_COLS[k]]) || 0;
      const pa = n('pa');
      const regW = pa + REGRESS_PA;
      return {
        fgId:    (row[HITTING_PROJ_COLS.fgId] || '').trim(),
        name:    normalizeName(row[HITTING_PROJ_COLS.name] || ''),
        rawName: (row[HITTING_PROJ_COLS.name] || '').trim(),
        mlb:     (row[HITTING_PROJ_COLS.team] || '').trim(),
        type:    'H',
        proj: {
          pa, ab: n('ab'), h: n('h'),
          bb: n('bb'), hbp: n('hbp'),
          hr: n('hr'), r: n('r'),
          obp: (pa * n('obp') + REGRESS_PA * LG_MEAN.OBP) / regW,
          slg: (pa * n('slg') + REGRESS_PA * LG_MEAN.SLG) / regW,
        },
      };
    });
}

function parsePitchingProjections(text) {
  return parseCSV(text)
    .filter(row => parseFloat(row[PITCHING_PROJ_COLS.ip]) > 0)
    .map(row => {
      const n   = k => parseFloat(row[PITCHING_PROJ_COLS[k]]) || 0;
      const ip  = n('ip');
      const hr  = n('hr');
      const gs  = parseFloat(row['GS']) || 0;
      const g   = parseFloat(row['G'])  || 0;
      const role = (g > 0 && gs / g >= 0.4) ? 'SP' : 'RP';

      const hr9col  = parseFloat(row[PITCHING_PROJ_COLS.hr9]) || 0;
      const rawHR9  = hr9col > 0 ? hr9col : (ip > 0 ? hr * 9 / ip : 0);
      const rawERA  = n('era');
      const rawWHIP = n('whip');

      const regW = ip + REGRESS_IP;
      const era  = ip > 0 ? (ip * rawERA  + REGRESS_IP * LG_MEAN.ERA)  / regW : 0;
      const whip = ip > 0 ? (ip * rawWHIP + REGRESS_IP * LG_MEAN.WHIP) / regW : 0;
      const hr9  = ip > 0 ? (ip * rawHR9  + REGRESS_IP * LG_MEAN.HR9)  / regW : 0;

      return {
        fgId:    (row[PITCHING_PROJ_COLS.fgId] || '').trim(),
        name:    normalizeName(row[PITCHING_PROJ_COLS.name] || ''),
        rawName: (row[PITCHING_PROJ_COLS.name] || '').trim(),
        mlb:     (row[PITCHING_PROJ_COLS.team] || '').trim(),
        type:    'P',
        proj: {
          ip, hr, hr9, h: n('h'), bb: n('bb'), so: n('so'),
          era, whip, role,
          er: ip > 0 ? era * ip / 9 : 0,
        },
      };
    });
}

// ── PLAYER MATCHING ──────────────────────────────────────────────────────────
// Merges roster players with their projections.
// Match priority: FanGraphs ID → normalized name.
function matchPlayers(rosterPlayers, hittingProj, pitchingProj) {
  // Type-separated ID and name lookups.
  // Keeping hitting and pitching separate prevents two-way players (Ohtani) or
  // name collisions (minor-league pitcher "Juan Soto") from clobbering the wrong
  // projection when both files share the same playerid or name.
  const projByIdH = {};
  const projByIdP = {};
  const projByNameH = rowsByName(hittingProj);
  const projByNameP = rowsByName(pitchingProj);
  (hittingProj  || []).forEach(p => {
    if (p.fgId) projByIdH[p.fgId] = p;
  });
  (pitchingProj || []).forEach(p => {
    if (p.fgId) projByIdP[p.fgId] = p;
  });

  const matched = rosterPlayers.map(rp => {
    // 1. Type-aware ID match (most reliable)
    const idLookup = rp.type === 'P' ? projByIdP : projByIdH;
    let projMatch = (rp.fgId && idLookup[rp.fgId]) || null;
    // 2. Type-aware name match fallback
    if (!projMatch) {
      projMatch = rowForPlayer(rp.type === 'P' ? projByNameP : projByNameH, rp);
    }

    // 3. Two-way check: a type='H' player with pitching eligibility (SP/RP) who
    //    also has a meaningful pitching projection is a genuine two-way player.
    //    Attach projP so the SGP loop can add their pitching value on top.
    //    TWO_WAY_IP_MIN filters out position players who pitched once in a blowout.
    let projP = null;
    if (rp.type === 'H') {
      const hasPitchPos = (rp.positions || []).some(p => p === 'sp' || p === 'rp' || p === 'p');
      if (hasPitchPos) {
        const ppMatch = (rp.fgId && projByIdP[rp.fgId]) || rowForPlayer(projByNameP, rp);
        if (ppMatch && ppMatch.proj && (ppMatch.proj.ip || 0) >= TWO_WAY_IP_MIN) {
          projP = ppMatch.proj;
        }
      }
    }

    return { ...rp, proj: projMatch ? projMatch.proj : null, projP };
  });
  const hMatched = matched.filter(p => p.type === 'H' && p.proj).length;
  const pMatched = matched.filter(p => p.type === 'P' && p.proj).length;
  const hTotal   = matched.filter(p => p.type === 'H').length;
  const pTotal   = matched.filter(p => p.type === 'P').length;
  console.log('[matchPlayers] hitters:', hMatched + '/' + hTotal, '| pitchers:', pMatched + '/' + pTotal);
  // Snapshot rostered identity for all future baseline computations (see
  // ROSTERED_IDS comment). Captured here because matchPlayers is the one
  // place every page passes the true league roster.
  ROSTERED_IDS   = new Set(rosterPlayers.map(p => p.fgId).filter(Boolean));
  ROSTERED_NAMES = new Set(rosterPlayers.map(p => p.name));
  ROSTERED_COUNTS = {
    H: rosterPlayers.filter(p => p.type === 'H').length,
    P: rosterPlayers.filter(p => p.type === 'P').length,
  };
  computeFABaselines(hittingProj, pitchingProj, rosterPlayers, 'proj');
  return matched;
}

// Players in projection CSVs not assigned to any rostered team = free agents.
function getFreeAgents(hittingProj, pitchingProj, rosterPlayers) {
  const rosteredIds   = new Set(rosterPlayers.map(p => p.fgId).filter(Boolean));
  const rosteredNames = new Set(rosterPlayers.map(p => p.name));
  return [...(hittingProj || []), ...(pitchingProj || [])].filter(p =>
    !rosteredIds.has(p.fgId) && !rosteredNames.has(p.name)
  ).map(p => ({
    ...p,
    positions: [],
    salary:    0,
    team:      'Free Agent',
    stats:     null,
  }));
}

// ── FA REPLACEMENT BASELINES ─────────────────────────────────────────────────
// Replacement level = the best freely available alternative. For each player
// type we average the stats of the top free-agent cohort (best unrostered
// players with a real projected MLB role). Stored per projection year
// ('proj', 'proj_y1', 'proj_y2') so dynasty valuations use that year's FA pool.
const FA_COHORT_H = 8;    // hitters averaged into the baseline
const FA_COHORT_H_FUTURE = 24;   // future years: 8 names at the boundary is noise (one carry-forward
                          // moved it .014 of OBP); 24 sits nearest real $1-2 pickups (.311/.381)
const FA_COHORT_P = 10;   // pitchers averaged into the baseline
const FA_MIN_PA   = 100;  // role floors: excludes stashed prospects / injured
const FA_MIN_IP   = 30;   // players with elite rates but no MLB playing time

let FA_BASELINES = {};    // { proj: {H,P}, proj_y1: {H,P}, proj_y2: {H,P} }; P.rp = the reliever line

// RELIEVER replacement: a reliever fills one of 60 league reliever spots (12 teams x 5), so he
// is measured against the next relievers, ranked per inning: #61-75. Matches what real $1-2
// reliever pickups produced here in 2024-26 (9.9 K/9, 3.75 ERA, 1.22 WHIP, 1.03 HR/9).
const RP_REPL_RANK = [60, 75];
const RP_MIN_IP    = 35;    // full-season role floor; prorated in season
const RP_RATE_IP   = 1450;  // a typical team's innings, for the per-inning ranking only
function relieverRate(b) {
  const d = SGP_DENOMS;
  return (b.so || 0) / b.ip / d.SO - ((b.era || 0) / d.ERA + (b.whip || 0) / d.WHIP + (b.hr9 || 0) / d.HR9) / RP_RATE_IP;
}
function relieverBaseline(pitchingProj, yearKey) {
  const future = yearKey && yearKey !== 'proj';
  const minIP = RP_MIN_IP * (future ? 1 : Math.max(rosProrationFactor(), 0.1));
  const pool = (pitchingProj || []).filter(p => p.proj && p.proj.role === 'RP' && (p.proj.ip || 0) >= minIP)
    .sort((a, b) => relieverRate(b.proj) - relieverRate(a.proj));
  if (pool.length < RP_REPL_RANK[1]) return null;
  return avgCohortStats(pool.slice(RP_REPL_RANK[0], RP_REPL_RANK[1]).map(p => p.proj), ['ip', 'so', 'era', 'whip', 'hr9']);
}

// Rostered-identity snapshot, captured ONCE by matchPlayers. Baselines must
// always be computed against the league's actual rosters — NOT against
// whatever array happens to be passed to attachYearProjections. Without this,
// attaching year projections to a FREE-AGENT pool (bid.html) redefined "the
// roster" as the FA pool, making the "FA baseline" the league's rostered
// stars: replacement ERA 4.12 → 3.18, which collapsed most pitchers' SGP and
// concentrated the entire Y1/Y2 pitching pool on a few elite relievers
// (Muñoz dynasty $236 instead of ~$70).
let ROSTERED_IDS   = null;   // Set of fgIds
let ROSTERED_NAMES = null;   // Set of normalized names
// How many players of each type the league actually rosters. Used by future-year
// replacement: the offseason reshuffle re-rosters roughly this many, so the
// replacement cohort sits at the boundary of what is left over.
let ROSTERED_COUNTS = null;  // { H, P }

function computeFABaselines(hittingProj, pitchingProj, rosterPlayers, yearKey) {
  const rosteredIds   = ROSTERED_IDS   || new Set(rosterPlayers.map(p => p.fgId).filter(Boolean));
  const rosteredNames = ROSTERED_NAMES || new Set(rosterPlayers.map(p => p.name));
  const isFA = p => !(p.fgId && rosteredIds.has(p.fgId)) && !rosteredNames.has(p.name);

  // Ranked pools (role floors applied first — same floors as before).
  const hPool = (hittingProj || [])
    .filter(p => p.proj && (p.proj.pa || 0) >= FA_MIN_PA)
    .sort((a, b) => valProxy({ type: 'H' }, b.proj) - valProxy({ type: 'H' }, a.proj));
  const pPool = (pitchingProj || [])
    .filter(p => p.proj && (p.proj.ip || 0) >= FA_MIN_IP)
    .sort((a, b) => valProxy({ type: 'P' }, b.proj) - valProxy({ type: 'P' }, a.proj));

  const future = yearKey && yearKey !== 'proj';
  // OFFSEASON Y0, HITTERS: today's free agents are not free. They go to the March
  // auction at market prices (Vladimir Guerrero Jr., cut 9/27/2026, sat in this
  // cohort and put replacement at the ~140th-best bat: 52% of rostered players
  // read $1, including Turner/Altuve/Holliday whom the league had just paid
  // $18-22). Replacement is what is left AFTER the auction re-rosters the best
  // bats: the same post-reshuffle boundary future years use. Pitchers keep the
  // free-agent cohort: the boundary cohort for arms is reliever-heavy (77 IP) and,
  // through the K workload scaling, prices every starter against 2.3 relievers.
  const offseasonY0 = !future && typeof isOffseason === 'function' && isOffseason();
  let faH, faP;
  if (offseasonY0) {
    const nH = hPool.filter(p => !isFA(p)).length;   // rostered bats with a real role
    // 24 bats, not 8: with 8, one playing-time change moved $168 of the pool between bats and arms.
    faH = hPool.slice(nH, nH + FA_COHORT_H_FUTURE);
    faP = pPool.filter(isFA).slice(0, FA_COHORT_P);
  } else if (future) {
    // FUTURE YEARS: "unrostered today" is NOT "freely available next season."
    // The roster boundary dissolves each October — cutting is free and ~60% of
    // contracts resolve to the rental horizon (§4) — so the league re-rosters
    // the best available. Assume it re-rosters the top N of each type by THIS
    // year's value (N = what it rosters today) and take replacement from the
    // boundary of what remains. Without this, mid-season churn leaves regulars
    // (Duran/Naylor/McLain class) unrostered, putting Y1 hitter replacement at
    // league average — which drops half the league's bats below replacement.
    const counts = ROSTERED_COUNTS || {
      H: rosterPlayers.filter(p => p.type === 'H').length,
      P: rosterPlayers.filter(p => p.type === 'P').length,
    };
    faH = hPool.slice(counts.H, counts.H + FA_COHORT_H_FUTURE);
    faP = pPool.slice(counts.P, counts.P + FA_COHORT_P);
  } else {
    // Y0: today's rosters ARE current reality — the best actual free agents are
    // genuinely the freely available alternative right now.
    faH = hPool.filter(isFA).slice(0, FA_COHORT_H);
    faP = pPool.filter(isFA).slice(0, FA_COHORT_P);
  }

  const rp = relieverBaseline(pitchingProj, yearKey);
  // With relievers measured on their own line, this season's free-agent cohort is the
  // STARTER bar. (Future years keep the mixed boundary cohort: its 4.30 ERA matches real
  // starter pickups, 4.40; the starters-only boundary reads 4.06, far too good.)
  if (rp && !future) {
    const sp = pPool.filter(p => isFA(p) && p.proj.role !== 'RP').slice(0, FA_COHORT_P);
    if (sp.length >= 3) faP = sp;
  }
  const basP = avgCohortStats(faP.map(p => p.proj), ['ip', 'so', 'era', 'whip', 'hr9']);
  if (basP && rp) basP.rp = rp;
  FA_BASELINES[yearKey] = {
    H: avgCohortStats(faH.map(p => p.proj), ['pa', 'hr', 'r', 'obp', 'slg']),
    P: basP,
  };
}

// Averages each stat across a cohort. Returns null if the cohort is too thin
// to be a trustworthy baseline (callers fall back to roster-based replacement).
function avgCohortStats(projs, fields) {
  if (projs.length < 3) return null;
  const out = {};
  fields.forEach(f => {
    out[f] = projs.reduce((s, b) => s + (b[f] || 0), 0) / projs.length;
  });
  return out;
}

// Attaches a future-year projection to already-matched roster players.
// projKey: 'proj_y1' or 'proj_y2'. Matched by normalized name,
// then MLB team for a shared name (projection CSVs have no player ID column).
function attachYearProjections(matchedPlayers, hittingProj, pitchingProj, projKey) {
  if (!hittingProj && !pitchingProj) return matchedPlayers;
  computeFABaselines(hittingProj, pitchingProj, matchedPlayers, projKey);
  // Type-separated lookups — same reason as matchPlayers: prevents Ohtani's
  // pitching projection from overwriting his hitting projection for the same name.
  const byNameH = rowsByName(hittingProj);
  const byNameP = rowsByName(pitchingProj);
  const projFor = (index, p) => (rowForPlayer(index, p) || {}).proj;

  return matchedPlayers.map(p => {
    const yearProj = projFor(p.type === 'P' ? byNameP : byNameH, p);
    const result = { ...p, [projKey]: yearProj || null };
    // Two-way players: also store the year-specific pitching projection so
    // cloneForYear can set projP correctly for that year's valuation pass.
    if (p.type === 'H' && p.projP !== undefined) {
      const yearPitchProj = projFor(byNameP, p);
      result[projKey + '_P'] = (yearPitchProj && (yearPitchProj.ip || 0) >= TWO_WAY_IP_MIN)
        ? yearPitchProj : null;
    }
    return result;
  });
}

// ── CONTRACT HORIZONS ────────────────────────────────────────────────────────
// A dynasty contract is an OPTION, not an obligation: cutting is free at
// season's end, so nobody is forced to carry an escalating salary for three
// years. Evaluate each holding horizon and return the best one:
//   H0 "rental" — keep through this season only, then cut
//   H1          — keep one additional year  (+$2 escalation)
//   H2 "keeper" — keep two additional years (+$2 / +$4)
// Do NOT prorate the year-0 salary. Y0 *stat lines* are rest-of-season, but Y0
// *dollar values* are normalized to the full $4,800 pool regardless of how much
// season remains — a player's Y0 value is his share of that full pool. Salary
// and value are therefore already on the same scale. (Invariant #1 governs
// projection stat lines, not pool-normalized dollars; prorating cost against
// unprorated value inflates every surplus and makes H0 win spuriously.)
// Value and cost ALWAYS describe the same horizon; reporting a 3-year value
// against a 1-year cost would credit production that was never paid for.
function computeContractHorizon(y0, y1, y2, s0, w1, w2, floor) {
  return computeContractHorizonSeq([y0, y1, y2], s0, [1, w1, w2], floor);
}

// Any number of seasons: vals[t] = value in season t, ws[t] = its weight (ws[0] = 1).
// Holding through season h costs salary s0 + 2t each season t <= h. The prospect floor
// is long-horizon by nature (what a prospect is worth if you hold him) and applies to
// the H2 option only, as max() never additive (invariant #6) — longer holds are priced
// on projections, so the floor's calibration does not depend on the window length.
// costRate: value a salary dollar displaces (1 = listed surplus; CAP_DOLLAR_VALUE = your lineup view).
function computeContractHorizonSeq(vals, s0, ws, floor, costRate) {
  const salary = Math.max(1, s0 || 0);
  let v = 0, cost = 0, best = null;
  for (let t = 0; t < vals.length; t++) {
    v += ws[t] * (vals[t] || 0);
    cost += ws[t] * Math.max(1, salary + 2 * t) * (costRate == null ? 1 : costRate);
    const val = (t === 2 && floor > v) ? floor : v;
    const o = { holdHorizon: t, dynastyValue: val, dynastyCost: cost, dynastySurplus: val - cost };
    if (!best || o.dynastySurplus > best.dynastySurplus) best = o;
  }
  return best;
}

// ── AGING (dynasty seasons beyond the projections) ───────────────────────────
// Dynasty values cover DYNASTY_YEARS seasons. Seasons past the last projection are the
// previous season's value times the player's aging step for his age that season, and
// carry DYNASTY_ATTRITION per extrapolated season (injury, decline, bust: aging curves
// are measured on survivors). Without this the window stopped after three seasons, so a
// 24-year-old's prime years counted for nothing (Kurtz, Wood, Caminero, Basallo read
// 25-50% light against veterans, Nov 2026). Standard rough curve, not league-fitted:
// value rises ~6%/yr through 25, flat 26-29, falls after 30, faster after 33.
// No age data loaded (unit tests, the audit) -> the old three-season window.
const DYNASTY_YEARS = 6;
const DYNASTY_ATTRITION = 0.92;
const AGE_STEP = {
  // Hitters 33+: 0.65 (2026-12-15). With attrition that is ~0.60/yr, as measured on MLB seasons
  // 2016-26; playing time agrees (33-35 played 74% of a simple projection, 36+ 62%, vs 100% at 25-).
  H: [[25, 1.06], [29, 1.00], [32, 0.92], [99, 0.65]],
  P: [[25, 1.06], [29, 1.00], [32, 0.93], [99, 0.88]],
};
function ageStep(age, type) {
  if (age == null) return 1;
  const curve = AGE_STEP[type === 'P' ? 'P' : 'H'];
  for (const [maxAge, step] of curve) if (age <= maxAge) return step;
  return curve[curve.length - 1][1];
}
// Baseball age: age on June 30 of the season.
function ageInSeason(birthDate, season) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate || '');
  if (!m) return null;
  return season - +m[1] - ((+m[2] > 6) ? 1 : 0);
}
// data/ages.csv -> { normalized name: 'YYYY-MM-DD' }
function parseAges(text) {
  const out = {};
  parseCSV(text).forEach(function(r) { if (r.Name && r.BirthDate) out[normalizeName(r.Name)] = r.BirthDate; });
  return out;
}
// Season weights: ws[1], ws[2] are the user's dynasty weights; each later season adds
// one more year of the same time discount plus attrition.
function dynastyWeights(w1, w2, n) {
  const ws = [1, w1, w2];
  const r = w1 > 0 ? w2 / w1 : 0;
  for (let t = 3; t < n; t++) ws[t] = ws[t - 1] * r * DYNASTY_ATTRITION;
  return ws.slice(0, n);
}

// Clone rosters swapping proj → a different year's projection. Top-level so
// the standings odds simulator's Next Season mode reuses the exact cloning the
// dynasty values use (including the two-way pitching line) instead of a copy.
// fbKey (optional) is a fallback year used when the primary year is missing:
// Y2 projection files cover only ~half the league (almost no pitchers), so a
// player with a Y1 line but no Y2 line reuses Y1 — the w2 weight already
// discounts it. Without this, every ace contributed $0 for Y2 AND the fixed
// pool spread over half as many players, inflating everyone who remained.
// Also forward projP from the year-specific pitching field so two-way players
// (Ohtani) get the correct pitching projection for each dynasty year, not Y0's.
function yearProjP(p, yearKey, fbKey) {
  if (p[yearKey + '_P'] != null) return p[yearKey + '_P'];
  if (fbKey && p[fbKey + '_P'] != null) return p[fbKey + '_P'];
  return p[yearKey + '_P'] !== undefined ? p[yearKey + '_P'] : p.projP;
}
function cloneForYear(rosters, yearKey, fbKey) {
  return rosters.map(r => r.map(p => ({
    ...p,
    proj:  p[yearKey] || (fbKey ? p[fbKey] : null) || null,
    projP: yearProjP(p, yearKey, fbKey),
  })));
}

// ── LATER-SEASON CALIBRATION (offseason) ─────────────────────────────────────
// Every season's values split the same $4,800 among TODAY's rostered players, which leaves no
// room for newcomers: Dec 2026, hitters kept 99% of their value the next year, starters 74%.
// Real MLB players (2015-26, picked a year earlier, busts counted as 0) kept what is below, as
// 90% ranges: [1] = one season later, [2] = two (prospects-model/value_kept_by_role.py).
// A role outside its range is pulled to the nearest edge, not the middle: the league's rostered
// pool and the measured one are picked differently. Prospect floors are measured separately.
const SEASON_KEEP = {
  1: { H: [0.83, 0.90], SP: [0.80, 0.91], RP: [0.73, 0.90] },
  2: { H: [0.70, 0.78], SP: [0.65, 0.79], RP: [0.50, 0.71] },
};
const SEASON_KEEP_MIN_VALUE = 5;    // $ this season to count toward the ratio
const SEASON_KEEP_MIN_N = 20;       // players per role, else no correction
function laterSeasonFactors(vm0, vmLater, metaByKey, lag) {
  const sum = { H: [0, 0, 0], SP: [0, 0, 0], RP: [0, 0, 0] };
  Object.keys(metaByKey).forEach(function(k) {
    const a = vm0[k] && vm0[k].projectedValue, v = vmLater[k];
    if (!(a >= SEASON_KEEP_MIN_VALUE) || !v || v.projectedValue == null) return;
    const s = sum[lineupRole(metaByKey[k])];
    s[0]++; s[1] += a - 1; s[2] += Math.max(0, v.projectedValue - 1);
  });
  const out = {};
  Object.keys(sum).forEach(function(role) {
    const s = sum[role], range = SEASON_KEEP[lag][role], kept = s[2] / s[1];
    out[role] = s[0] < SEASON_KEEP_MIN_N || !(kept > 0) ? 1
      : Math.min(Math.max(kept, range[0]), range[1]) / kept;
  });
  return out;
}
function laterSeasonValue(v, f) { return v > 1 ? 1 + (v - 1) * f : (v || 0); }

// Computes dynasty value by running the SGP model across up to three projection
// years and combining with weighted discounting.
// weights: { y1: 0.90, y2: 0.81 }  (defaults; pass null to use Y0 only)
// Players with no Y1/Y2 projection simply contribute 0 for that year.
function calculateDynastyValues(allRosters, weights, extraPlayers) {
  const w1 = weights ? (weights.y1 || 0) : 0;
  const w2 = weights ? (weights.y2 || 0) : 0;
  function cloneExtras(extras, yearKey, fbKey) {
    return extras ? extras.map(p => ({
      ...p,
      proj:  p[yearKey] || (fbKey ? p[fbKey] : null) || null,
      projP: yearProjP(p, yearKey, fbKey),
    })) : null;
  }

  // Y0 — always run
  const vmY0 = calculateAllValues(allRosters, extraPlayers);

  // Y1 — run only if any player actually has proj_y1 data.
  // Pass the year key so replacement level comes from that year's FA baseline.
  const hasY1 = w1 > 0 && allRosters.flat().some(p => p.proj_y1);
  const vmY1 = hasY1
    ? calculateAllValues(cloneForYear(allRosters, 'proj_y1'), cloneExtras(extraPlayers, 'proj_y1'), true, 'proj_y1')
    : null;

  // Y2 — runs whenever Y1 or Y2 data exists (Y1 lines back-fill missing Y2)
  const hasY2 = w2 > 0 && allRosters.flat().some(p => p.proj_y2 || p.proj_y1);
  const vmY2 = hasY2
    ? calculateAllValues(cloneForYear(allRosters, 'proj_y2', 'proj_y1'), cloneExtras(extraPlayers, 'proj_y2', 'proj_y1'), true, 'proj_y2')
    : null;

  // Dynasty salary cost: apply the same discount weights to salary as to value.
  // Salary is paid each year, so total cost in present-value terms mirrors the
  // same discount logic: cost = salary × (1 + w1 + w2).
  // This keeps surplus meaningful — a player at $10 with default weights costs
  // $27.10 in dynasty terms, not $10.
  const salaryMultiplier = 1 + w1 + w2;

  // Prospect dynasty floors. Projection systems can't see players far from the
  // majors (no Y0/Y1/Y2 lines), so without this an FV-65 teenager values at ~$3
  // and the trade finder's rebuilder lens treats him as a throw-in. The floor is
  // computed from scouting data (Top-100 rank, FV, position, risk) — see
  // prospectDynastyValue.
  const ages = (typeof loadData === 'function' && loadData('ottoneu_ages')) || {};
  const aged = Object.keys(ages).length > 0;
  const season0 = prospectSeason();
  const playerAge = (p, pr) => {
    const a = ageInSeason(ages[p.name], season0);
    if (a != null) return a;
    return pr && pr.age ? Math.floor(+pr.age) + (season0 > new Date().getFullYear() ? 1 : 0) : null;
  };
  const keyMeta = {};
  allRosters.flat().concat(extraPlayers || []).forEach(p => { keyMeta[p.fgId || p.name] = p; });
  const keyToProspect = {};
  const soonTiers = (typeof loadData === 'function' && loadData('ottoneu_prospect_soon')) || {};
  const soonOf = pr => soonTiers[pr.name + '|' + pr.org];
  const prospectList = (typeof loadData === 'function' && loadData('ottoneu_prospects')) || [];
  if (prospectList.length) {
    const prByName = {};
    prospectList.forEach(pr => { if (pr.name && pr.fv) prByName[pr.name] = pr; });
    const collect = p => {
      const pr = prByName[p.name];
      if (pr) keyToProspect[p.fgId || p.name] = pr;
    };
    allRosters.flat().forEach(collect);
    (extraPlayers || []).forEach(collect);
  }

  if (isOffseason()) {
    const rostered = {};
    allRosters.flat().forEach(p => { rostered[p.fgId || p.name] = p; });
    [[vmY1, 1], [allRosters.flat().some(p => p.proj_y2) ? vmY2 : null, 2]].forEach(([vm, lag]) => {
      if (!vm) return;
      const f = laterSeasonFactors(vmY0, vm, rostered, lag);
      console.log('[dynasty] season +' + lag + ' value scaled: ' + Object.keys(f).map(r => r + ' x' + f[r].toFixed(2)).join(', '));
      Object.keys(vm).forEach(k => {
        if (keyMeta[k]) vm[k].projectedValue = laterSeasonValue(vm[k].projectedValue, f[lineupRole(keyMeta[k])]);
      });
    });
  }

  // Merge into a single map: all Y0 keys, enriched with dynasty values.
  const dynastyMap = {};
  Object.keys(vmY0).forEach(key => {
    const v0 = vmY0[key] || {};
    const v1 = vmY1 ? (vmY1[key] || {}) : {};
    const v2 = vmY2 ? (vmY2[key] || {}) : {};
    const floor = prospectDynastyValue(keyToProspect[key], keyToProspect[key] && soonOf(keyToProspect[key]));
    let h, seq, seqW;
    const meta = keyMeta[key];
    if (aged && meta && w1 > 0 && w2 > 0) {
      // Seasons 0-1 from projections; season 2 from a real Y2 line when the player has
      // one, else aged from season 1; later seasons aged.
      const age = playerAge(meta, keyToProspect[key]);
      const vals = [v0.projectedValue || 0, v1.projectedValue || 0];
      vals[2] = meta.proj_y2 ? (v2.projectedValue || 0) : vals[1] * ageStep(age == null ? null : age + 2, meta.type);
      for (let t = 3; t < DYNASTY_YEARS; t++) vals[t] = vals[t - 1] * ageStep(age == null ? null : age + t, meta.type);
      seq = vals; seqW = dynastyWeights(w1, w2, DYNASTY_YEARS);
      h = computeContractHorizonSeq(seq, v0.actualSalary || 0, seqW, floor);
    } else {
      seq = [v0.projectedValue || 0, v1.projectedValue || 0, v2.projectedValue || 0]; seqW = [1, w1, w2];
      h = computeContractHorizon(v0.projectedValue || 0, v1.projectedValue || 0, v2.projectedValue || 0,
        v0.actualSalary || 0, w1, w2, floor);
    }
    // The same contract in lineup dollars (ownTradeValue): its own best holding horizon.
    const rel = lineupRole(meta);
    const own = computeContractHorizonSeq(seq.map(v => lineupValue(v, rel)), v0.actualSalary || 0, seqW,
      (floor || 0) * PROSPECT_LINEUP_SHARE, CAP_DOLLAR_VALUE);
    dynastyMap[key] = {
      ...v0,
      dynastyValue:   h.dynastyValue,
      dynastyCost:    h.dynastyCost,
      dynastySurplus: h.dynastySurplus,
      holdHorizon:    h.holdHorizon,
      ownDynasty:     Math.max(0, own.dynastySurplus),
      ownDynastyRaw:  own.dynastySurplus,
      ownCost:        own.dynastyCost / CAP_DOLLAR_VALUE,
    };
  });

  // Diagnostic: the option effect is the whole change — how much surplus the
  // best horizon recovers versus the old forced-3-year hold. Zero for every
  // player where H2 already won, so the pool mean is modest by construction.
  try {
    let nH0 = 0, nH1 = 0, nH2 = 0, optionGain = 0, maxGain = 0, maxName = '', n = 0;
    Object.keys(dynastyMap).forEach(k => {
      const d = dynastyMap[k];
      if (d.holdHorizon === 0) nH0++; else if (d.holdHorizon === 1) nH1++; else nH2++;
      const v0 = vmY0[k] || {}, v1 = vmY1 ? (vmY1[k] || {}) : {}, v2 = vmY2 ? (vmY2[k] || {}) : {};
      const s0 = Math.max(1, v0.actualSalary || 0);
      let val2 = (v0.projectedValue || 0) + w1 * (v1.projectedValue || 0) + w2 * (v2.projectedValue || 0);
      const fl = prospectDynastyValue(keyToProspect[k], keyToProspect[k] && soonOf(keyToProspect[k]));
      if (fl > val2) val2 = fl;
      const forcedH2 = val2 - (s0 + w1 * Math.max(1, s0 + 2) + w2 * Math.max(1, s0 + 4));
      const gain = d.dynastySurplus - forcedH2;
      optionGain += gain;
      if (gain > maxGain) { maxGain = gain; maxName = k; }
      n++;
    });
    console.log('[dynasty] horizons H0/H1/H2 = ' + nH0 + '/' + nH1 + '/' + nH2 +
      ' | mean option gain $' + (optionGain / (n || 1)).toFixed(2) +
      ' | max $' + maxGain.toFixed(1) + ' (' + maxName + ')');
  } catch (e) { /* diagnostic only — never break valuation */ }

  return dynastyMap;
}

// ── PROSPECT DYNASTY VALUATION ───────────────────────────────────────────────
// Expected dynasty $ for a prospect from scouting data, used as a floor under
// the projection-based model. Shape follows public surplus-value research
// (FanGraphs): Top-100 rank is the best granular signal (it already encodes
// proximity, upside, and risk beyond the coarse FV bucket).
// All anchors tunable. Treat output as EV for trade math, not precision.

// LEVEL (2026-12-14): every hitter and pitcher on FanGraphs' 2017-21 lists, followed six
// seasons, busts included, production converted at the rate veterans' dollars convert. The old
// curve (#1 $62, #10 $44, #50 $24) ran ~1.7x high, the same gap this league's trades showed.
// Amounts are for a prospect ARRIVING NOW: the measured averages x1.12, because the timing
// discount below takes the average listed prospect down by that much.
const PROSPECT_RANK_CURVE = [[1, 37], [10, 32.5], [25, 27], [50, 21], [100, 14.5]];
// Unranked prospects fall back to their FV grade.
const FV_DYNASTY_FLOORS = [[45, 6.7], [50, 13.4], [55, 20], [60, 30], [65, 35]];
// Pitchers returned far less than same-ranked hitters near the top; below the Top 100 the
// gap nearly closes.
const PROSPECT_PITCHER_MULT = { ranked: 0.6, unranked: 0.9 };

// TIMING. The curve above prices a prospect's long-run worth, but dynasty value counts
// only three seasons, so a prospect who is years away is worth less TODAY than the same
// grade arriving now (Eli Willits, 17, ETA 2029, priced like a 2026 arrival before).
// FanGraphs FV grades ceiling, not timing; the prospects-model's FV+ "soon" score
// (P of a starter-quality season within 2 years; validated, beats FV on timing for
// hitters and pitchers) is the timing signal, with the board's ETA as the fallback:
//   FV+ soon top 10%  -> arriving now (0 years away)
//   FV+ soon top 25%  -> at most 1 year away
//   otherwise         -> years until ETA
// Each year away multiplies value by PROSPECT_YEAR_DISCOUNT: the 0.90/yr dynasty time
// discount plus attrition. PROVISIONAL until the league-market check calibrates it.
const PROSPECT_YEAR_DISCOUNT = 0.85;

// The season prospects are measured against: next season once this one has ended.
function prospectSeason() {
  const now = new Date(), y = now.getFullYear();
  return now > new Date(y, 8, 28, 23, 59, 59) ? y + 1 : y;
}

function prospectYearsAway(pr, soonTier) {
  const eta = parseInt(pr && pr.eta, 10);
  let years = isNaN(eta) ? 1 : Math.max(0, eta - prospectSeason());
  if (soonTier === 5 || soonTier === 10) years = 0;
  else if (soonTier === 25) years = Math.min(years, 1);
  return years;
}

// data/prospect_model.json -> { 'normalized name|ORG': soonTier } for hitters and pitchers.
function parseProspectSoon(text) {
  const d = JSON.parse(text), out = {};
  const fv = (d && d.fvplus) || {};
  ['H', 'P'].forEach(function(t) {
    Object.keys(fv[t] || {}).forEach(function(k) {
      const i = k.lastIndexOf('|');
      out[normalizeName(k.slice(0, i)) + '|' + k.slice(i + 1)] = fv[t][k].tier;
    });
  });
  return out;
}

function interpAnchors(x, anchors) {
  if (x <= anchors[0][0]) return anchors[0][1];
  for (let i = 0; i < anchors.length - 1; i++) {
    const [x0, y0] = anchors[i], [x1, y1] = anchors[i + 1];
    if (x <= x1) return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return anchors[anchors.length - 1][1];
}

function fvDynastyFloor(fv) {
  if (!fv || fv < FV_DYNASTY_FLOORS[0][0]) return 0;
  return interpAnchors(fv, FV_DYNASTY_FLOORS);
}

// soonTier: FV+ soon tier (5/10/25/0) or undefined when the model has no read.
function prospectDynastyValue(pr, soonTier) {
  if (!pr || !pr.fv) return 0;
  let base = pr.rank ? interpAnchors(pr.rank, PROSPECT_RANK_CURVE) : fvDynastyFloor(pr.fv);
  // Every pitcher tag (SP, RP, SIRP, MIRP, LHP, RHP) contains 'P'; no hitter tag does.
  if (String(pr.pos || '').toUpperCase().indexOf('P') !== -1) base *= pr.rank ? PROSPECT_PITCHER_MULT.ranked : PROSPECT_PITCHER_MULT.unranked;
  return base * Math.pow(PROSPECT_YEAR_DISCOUNT, prospectYearsAway(pr, soonTier));
}

// ── LINEUP OPTIMIZER ────────────────────────────────────────────────────────
const HITTER_SLOTS = [
  { id: 'C',    eligible: p => p.positions.includes('c') },
  { id: '1B',   eligible: p => p.positions.includes('1b') },
  { id: '2B',   eligible: p => p.positions.includes('2b') },
  { id: 'SS',   eligible: p => p.positions.includes('ss') },
  { id: '3B',   eligible: p => p.positions.includes('3b') },
  { id: 'MI',   eligible: p => p.positions.some(pos => pos === '2b' || pos === 'ss') },
  { id: 'OF1',  eligible: p => p.positions.includes('of') },
  { id: 'OF2',  eligible: p => p.positions.includes('of') },
  { id: 'OF3',  eligible: p => p.positions.includes('of') },
  { id: 'OF4',  eligible: p => p.positions.includes('of') },
  { id: 'OF5',  eligible: p => p.positions.includes('of') },
  { id: 'UTIL', eligible: p => p.type === 'H' },
];

// RoS plate appearances a single lineup slot is expected to absorb.
// NOTE: this is the ONLY date-dependent entry point. The ramp and min-share
// thresholds are derived from the budget inside optimizeHitterLineup, so the
// optimizer itself is a pure function of (hitters, budget) — deterministic in
// tests and correct in September, when fixed thresholds would exceed every
// projection and silently re-introduce volume bias.
function paSlotBudget() { return PA_PER_SLOT * Math.max(rosProrationFactor(), 0.1); }

// Ranking key for lineup selection: rate quality weighted by what this league
// scores (HIT_RANK_W), NOT raw volume and NOT raw OPS. Volume is handled by the
// slot budget — a short-PA player simply leaves room for a backup. The ramp only
// suppresses genuinely tiny samples. rampPA is overridable for deterministic tests.
function hitterRateValue(p, rampPA) {
  const b = p._proj || p.proj || {};
  const pa = b.pa || 0;
  const rate = (b.obp || 0) * HIT_RANK_W.obp
             + (b.slg || 0) * HIT_RANK_W.slg
             + (pa > 0 ? (b.hr || 0) / pa : 0) * HIT_RANK_W.hrPerPA
             + (pa > 0 ? (b.r  || 0) / pa : 0) * HIT_RANK_W.rPerPA;
  const ramp = Math.min(1, pa / (rampPA || PA_FULL_RATE_FULL * Math.max(rosProrationFactor(), 0.1)));
  return rate * ramp;
}

// A player contributing only part of a slot: rate stats unchanged, counting
// stats scaled to the fraction of his projection actually used.
function scaleHitterUsage(p, usedPA) {
  const b = p._proj || p.proj || {};
  const full = b.pa || 0;
  if (!full || usedPA >= full) return p;
  const f = usedPA / full;
  return Object.assign({}, p, { _proj: Object.assign({}, b, {
    pa: usedPA,
    ab: (b.ab || 0) * f,
    hr: (b.hr || 0) * f,
    r:  (b.r  || 0) * f,
  }) });
}

// Assigns hitters to slots under a PA budget. Returns { slotId: player } map;
// derived keys (OF1_2, C_3, …) are scaled backup contributions for slots whose
// primary cannot fill the budget. paBudget overridable: future-year valuation
// passes full-season PA_PER_SLOT; tests pass explicit budgets.
function optimizeHitterLineup(hitters, paBudget) {
  const budget = paBudget || paSlotBudget();
  // Thresholds scale with the budget, keeping this a pure function of its
  // arguments: a September budget shrinks the ramp and min-share with it.
  const rampPA   = budget * PA_FULL_RATE_FULL / PA_PER_SLOT;   // ≈ 0.23 × budget
  const minShare = budget * PA_MIN_SHARE_FULL / PA_PER_SLOT;   // ≈ 0.15 × budget
  const scored = hitters
    .filter(p => p.type === 'H')
    .map(p => {
      const b = p.proj || {};
      return { ...p, _proj: b, _value: hitterRateValue(p, rampPA) };
    })
    .sort((a, b) => b._value - a._value);

  const slots = [...HITTER_SLOTS].sort((a, b) =>
    scored.filter(p => a.eligible(p)).length - scored.filter(p => b.eligible(p)).length
  );

  const assignment = {};
  const used = new Set();

  // Phase 1 — primaries only. No player may be consumed as a backup before
  // every slot has its best available starter (a lone backup catcher must not
  // be eaten by an OF slot's supplementation).
  for (const slot of slots) {
    const best = scored.find(p => slot.eligible(p) && !used.has(p.fgId || p.name));
    if (best) { assignment[slot.id] = best; used.add(best.fgId || best.name); }
  }

  // Phase 2 — supplementation. The primary always contributes his FULL
  // projection (one player cannot exceed the slot's SLOT_CAP-game capacity, so
  // he is never capped). When injury or part-time usage leaves the slot short
  // of the budget, bench bats absorb the remainder as scaled clones — the slot
  // is shared, as it would be in a real daily lineup.
  for (const slot of slots) {
    const primary = assignment[slot.id];
    if (!primary) continue;
    let shortfall = budget - ((primary._proj && primary._proj.pa) || 0);
    let n = 2;
    while (shortfall >= minShare && n <= 3) {
      const backup = scored.find(p => slot.eligible(p) && !used.has(p.fgId || p.name)
        && ((p._proj && p._proj.pa) || 0) >= minShare);
      if (!backup) break;
      const give = Math.min(shortfall, backup._proj.pa);
      assignment[slot.id + '_' + n] = scaleHitterUsage(backup, give);
      used.add(backup.fgId || backup.name);
      shortfall -= give;
      n++;
    }
  }
  return assignment;
}

// Selects pitchers ranked by value up to an innings budget (default: the full
// 1500 IP_MAX). Pass a smaller budget for rest-of-season valuation so team SO
// totals reflect the innings the league cap actually allows — otherwise teams
// hoarding arms show wildly different IP, inflating the SO stdev and making
// strikeout production look nearly worthless in SGP terms.
function selectPitchers(pitchers, ipBudget) {
  const budget = ipBudget || IP_MAX;
  const minIP  = Math.min(IP_MIN, budget * 0.5);
  const scored = pitchers
    .filter(p => p.type === 'P')
    .map(p => {
      const b        = p.proj || {};
      const safeERA  = (b.era  || 0) > 0 ? b.era  : 99;
      const safeWHIP = (b.whip || 0) > 0 ? b.whip : 9;
      return { ...p, _proj: b, _value: (b.ip || 0) * (1 / safeERA + 1 / safeWHIP + (b.so || 0) / 100) };
    })
    .sort((a, b) => b._value - a._value);

  const selected = [];
  let totalIP = 0;
  for (const p of scored) {
    const ip = (p._proj && p._proj.ip) || 0;
    if (totalIP + ip <= budget) { selected.push(p); totalIP += ip; }
  }
  return totalIP >= minIP ? selected : [];
}

// ── SCORING ENGINE ───────────────────────────────────────────────────────────
// Computes 8 category totals for one team from their lineup and pitcher pool.
// minValidIP (optional) overrides the IP_MIN validity floor — used when the
// pitcher pool was selected under a prorated rest-of-season innings budget.
function computeTeamStats(hitterAssignment, selectedPitchers, minValidIP) {
  const hitters  = Object.values(hitterAssignment || {}).filter(Boolean);
  const pitchers = selectedPitchers || [];
  const ipFloor  = minValidIP || IP_MIN;

  let totPA = 0, totAB = 0, totOBPNum = 0, totSLGNum = 0, totHR = 0, totR = 0;
  for (const p of hitters) {
    const b = p._proj || p.proj || {};
    totPA     += b.pa  || 0;
    totAB     += b.ab  || 0;
    totOBPNum += (b.pa || 0) * (b.obp || 0);
    totSLGNum += (b.ab || 0) * (b.slg || 0);
    totHR     += b.hr  || 0;
    totR      += b.r   || 0;
  }

  let totIP = 0, totERNum = 0, totWHIPNum = 0, totHR9Num = 0, totSO = 0;
  for (const p of pitchers) {
    const b = p._proj || p.proj || {};
    const ip = b.ip || 0;
    totIP      += ip;
    totERNum   += ip * (b.era  || 0) / 9;
    totWHIPNum += ip * (b.whip || 0);
    totHR9Num  += ip * (b.hr9  || 0) / 9;
    totSO      += b.so || 0;
  }

  const pitOk = totIP >= ipFloor;
  return {
    OBP:  totPA > 0 ? totOBPNum / totPA  : 0,
    SLG:  totAB > 0 ? totSLGNum / totAB  : 0,
    HR:   totHR,
    R:    totR,
    ERA:  pitOk && totIP > 0 ? totERNum  * 9 / totIP : 0,
    WHIP: pitOk && totIP > 0 ? totWHIPNum  / totIP   : 0,
    HR9:  pitOk && totIP > 0 ? totHR9Num * 9 / totIP : 0,
    SO:   pitOk ? totSO : 0,
    _ip:           totIP,
    _totPA:        totPA,
    _totAB:        totAB,
    _pitchingValid: pitOk,
  };
}

// ── CURRENT STANDINGS PARSER ─────────────────────────────────────────────────
// Parses the user's current-standings CSV (Team,Games,R,HR,OBP,SLG,IP,K,HR/9,ERA,WHIP).
// IP is in baseball ⅓-inning notation: 357.2 = 357⅔ innings.
function parseIPInnings(s) {
  const f     = parseFloat(s) || 0;
  const whole = Math.floor(f);
  const outs  = Math.round((f - whole) * 10);  // 0, 1, or 2
  return whole + outs / 3;
}

function parseCurrStandings(text) {
  return parseCSV(text).map(row => ({
    name:  (row['Team'] || '').trim(),
    games: parseFloat(row['Games']) || 0,
    r:     parseFloat(row['R'])     || 0,
    hr:    parseFloat(row['HR'])    || 0,
    obp:   parseFloat(row['OBP'])   || 0,
    slg:   parseFloat(row['SLG'])   || 0,
    ip:    parseIPInnings(row['IP']),
    k:     parseFloat(row['K'])     || 0,
    hr9:   parseFloat(row['HR/9'])  || 0,
    era:   parseFloat(row['ERA'])   || 0,
    whip:  parseFloat(row['WHIP'])  || 0,
  })).filter(r => r.name);
}

// ── REST-OF-SEASON BLENDER ────────────────────────────────────────────────────
// Combines current actual stats with projected remaining stats.
//
// curr  — one row from parseCurrStandings (season-to-date actuals)
// proj  — result of computeTeamStats over CURRENT roster
//
// IMPORTANT: projections are Steamer REST-OF-SEASON (steamerr), so proj.* already
// represents the *remaining* production, not the full season. Therefore:
//   - Counting stats (HR, R, SO): full season = current actuals + RoS projection.
//   - Rate stats (OBP, SLG, ERA, WHIP, HR9): weighted average of current and
//     remaining. (Earlier code treated proj as full-season and subtracted current
//     from it, which gutted counting stats — esp. strikeouts.)
// Pitching also respects the league innings cap: a team rosters more arms than it
// can use, so only innings up to (IP_MAX − innings already thrown) count toward
// the rest of season. Hitting has no analogous over-roster problem (one hitter
// per active slot), so its RoS projection is added directly.
function blendStats(curr, proj) {
  const f = Math.min(1, Math.max(0, (curr.games || 0) / 162));  // season elapsed
  const g = 1 - f;                                              // season remaining

  // ── Hitting: counting = actual + RoS; rates blended by season fraction ──────
  const hr  = curr.hr + proj.HR;
  const r   = curr.r  + proj.R;
  const obp = curr.obp * f + proj.OBP * g;
  const slg = curr.slg * f + proj.SLG * g;

  // ── Pitching: cap remaining innings at the league budget (IP_MAX − thrown) ──
  const currIP  = curr.ip || 0;
  const projIP  = proj._ip || 0;
  const remIP   = Math.min(projIP, Math.max(0, IP_MAX - currIP));
  const ipScale = projIP > 0 ? remIP / projIP : 0;          // throttle RoS counting
  const totalIP = currIP + remIP;
  const wCur    = totalIP > 0 ? currIP / totalIP : 0;
  const wRem    = totalIP > 0 ? remIP  / totalIP : 1;

  const so   = curr.k + proj.SO * ipScale;
  const era  = curr.era  * wCur + proj.ERA  * wRem;
  const whip = curr.whip * wCur + proj.WHIP * wRem;
  const hr9  = curr.hr9  * wCur + proj.HR9  * wRem;

  return {
    OBP: obp, SLG: slg, HR: hr, R: r,
    ERA: era, WHIP: whip, HR9: hr9, SO: so,
    _ip: totalIP,
    _totPA: (proj._totPA || 0),
    _pitchingValid: proj._pitchingValid,
  };
}

// Ranks 12 teams 12→1 per category. Returns teams sorted by total points desc.
function buildStandings(teams) {
  const n      = teams.length;
  const ranked = teams.map(t => ({ ...t, points: 0, ranks: {} }));
  for (const cat of CATS) {
    const sorted = [...ranked].sort((a, b) => {
      const av = a.stats[cat] || 0, bv = b.stats[cat] || 0;
      return LOWER_BETTER.has(cat) ? av - bv : bv - av;
    });
    sorted.forEach((team, idx) => {
      const pts       = n - idx;
      team.ranks[cat] = pts;
      team.points    += pts;
    });
  }
  return ranked.sort((a, b) => b.points - a.points);
}

// ── VALUATION MODEL ──────────────────────────────────────────────────────────
// Calculates dollar value per player using position-specific replacement level
// and SGP (standings gain points) denominators derived from projected standings.
//
// allTeamRosters: array of 12 arrays of matched player objects
// ilDesignations: array of { fgId, name, type }
// Returns: object keyed by player fgId-or-name →
//   { projectedValue, actualSalary, surplus, sgp }

// extraPlayers: optional array of FA players to value using the same rates.
// They do NOT affect replacement levels or total SGP — keeping existing values calibrated.
let SGP_RATE = null;   // $ per SGP of the last this-season valuation (rosterLineupValues)
function calculateAllValues(allTeamRosters, extraPlayers, quiet, yearKey) {
  // Guard against the (rosters, extras, 'proj_y1') call shape — yearKey passed
  // in the quiet slot silently ran a Y0-baseline, prorated-budget pass over
  // full-season stats and reported plausible-looking garbage with no error.
  if (typeof quiet === 'string') { yearKey = quiet; quiet = true; }
  // Innings budget for team-stat aggregation. Y0 uses rest-of-season
  // projections, so each team can only add innings up to the league cap's
  // remaining share (calendar-prorated). Y1/Y2 files are full-season → full cap.
  const isFutureYear = yearKey && yearKey !== 'proj';
  const ipBudget = isFutureYear ? IP_MAX : IP_MAX * Math.max(rosProrationFactor(), 0.1);
  // Y1/Y2 projections are FULL-SEASON (invariant #1), so those passes get the
  // unprorated slot budget — mirroring ipBudget above. Passing the prorated Y0
  // budget here would treat a full-season line as if it overflowed the slot.
  const paBudget = isFutureYear ? PA_PER_SLOT : paSlotBudget();

  // 1. Optimize lineup for each team
  const teamLineups = allTeamRosters.map(roster => {
    const hitters  = roster.filter(p => p.type === 'H');
    const pitchers = roster.filter(p => p.type === 'P');
    const lineup   = optimizeHitterLineup(hitters, paBudget);
    const pitPool  = selectPitchers(pitchers, ipBudget);
    const stats    = computeTeamStats(lineup, pitPool, Math.min(IP_MIN, ipBudget * 0.5));
    return { lineup, pitPool, stats, roster };
  });

  // 2. SGP denominators: the league's real final-standings spreads (see
  //    SGP_DENOMS). Y0 lines are rest-of-season in season, so counting-stat
  //    spreads scale with the share of the season left.
  const sgpDenom = leagueSGPDenoms(isFutureYear ? 1 : rosProrationFactor());

  // 3. Average team PA and IP (for rate-stat normalization)
  const avgPA = teamLineups.reduce((s, t) =>
    s + Object.values(t.lineup).filter(Boolean)
      .reduce((sp, p) => sp + ((p._proj && p._proj.pa) || (p.proj && p.proj.pa) || 0), 0), 0) / NUM_TEAMS;
  const avgIP = teamLineups.reduce((s, t) =>
    s + t.pitPool.reduce((sp, p) => sp + ((p._proj && p._proj.ip) || (p.proj && p.proj.ip) || 0), 0), 0) / NUM_TEAMS;

  // 4. Replacement level = best freely available alternative (FA baseline),
  //    plus per-position scarcity offsets for hitters.
  const replLevels = calcReplacementLevels(allTeamRosters, yearKey);
  const posOffsets = computePositionalOffsets(allTeamRosters);

  // Starters: players whose production actually reaches the field (active
  // lineup slots / capped innings). The hit-vs-pitch dollar split is computed
  // from THEIR SGP only — bench bats and surplus arms are still valued at the
  // resulting rates, but they don't tilt the split, since rosters hold far more
  // pitching volume than the innings cap lets teams use.
  const starterKeys = new Set();
  teamLineups.forEach(t => {
    Object.values(t.lineup).filter(Boolean).forEach(p => starterKeys.add(p.fgId || p.name));
    t.pitPool.forEach(p => starterKeys.add(p.fgId || p.name));
  });

  // 5. SGP per player — split into hitting and pitching pools
  const valueMap = {};
  const entries  = [];   // every rostered player with a projection
  let totalHitSGP = 0;   // all positive SGP (rate denominators — conserves the pool)
  let totalPitSGP = 0;
  let starterHitSGP = 0; // starters only (drives the hit/pitch dollar split)
  let starterPitSGP = 0;

  allTeamRosters.flat().forEach(player => {
    const key = player.fgId || player.name;
    if (valueMap[key]) return;
    const b = player.proj;

    if (!b) {
      if (!quiet) console.warn('[Ottoneu] No projection matched for:', player.rawName || player.name,
        '(salary $' + (player.salary || 0) + ', pos ' + (player.positions || []).join('/') + ')');
      valueMap[key] = { sgp: 0, noProj: true, actualSalary: player.salary || 0, surplus: -(player.salary || 0) };
      return;
    }

    const repl = replLevels[player.type === 'P' ? 'P' : 'H'];
    if (!repl) {
      valueMap[key] = { sgp: 0, actualSalary: player.salary || 0, surplus: -(player.salary || 0) };
      return;
    }
    let sgp = player.type === 'P'
      ? calcPlayerSGP(player, b, repl, sgpDenom, avgPA, avgIP)
      : hitterSGP(player, b, repl, posOffsets, sgpDenom, avgPA, avgIP);

    // Two-way players: add pitching SGP on top of hitting SGP.
    // Since hitRate === pitRate by construction (both = distributable / totalSGP),
    // adding pitching SGP directly to the hitting pool produces the correct value.
    if (player.type === 'H' && player.projP && replLevels.P) {
      const pitSGP = calcPlayerSGP({ ...player, type: 'P' }, player.projP, replLevels.P, sgpDenom, avgPA, avgIP);
      if (pitSGP > 0) sgp += pitSGP;
    }

    valueMap[key] = { sgp, actualSalary: player.salary || 0 };
    entries.push({ key, sgp, type: player.type });
    if (sgp > 0) {
      if (player.type === 'H') totalHitSGP += sgp;
      else                     totalPitSGP += sgp;
      if (starterKeys.has(key)) {
        if (player.type === 'H') starterHitSGP += sgp;
        else                     starterPitSGP += sgp;
      }
    }
  });

  // 6. Dollar normalization. Reserve $1 per rostered player (a roster spot is
  // never worth less than the league-minimum salary), then distribute the rest
  // proportional to SGP, split between hitting/pitching pools by SGP share.
  const reserved      = entries.length;            // $1 × rostered players
  const distributable = Math.max(0, SALARY_POOL - reserved);
  const starterSGP = starterHitSGP + starterPitSGP;
  const dynamicHitShare = starterSGP > 0 ? starterHitSGP / starterSGP
    : (totalHitSGP + totalPitSGP > 0 ? totalHitSGP / (totalHitSGP + totalPitSGP) : 0.60);
  const hitDollars = distributable * dynamicHitShare;
  const pitDollars = distributable * (1 - dynamicHitShare);

  const hitRate = totalHitSGP > 0 ? hitDollars / totalHitSGP : 0;
  const pitRate = totalPitSGP > 0 ? pitDollars / totalPitSGP : 0;
  if (!yearKey || yearKey === 'proj') SGP_RATE = { H: hitRate, P: pitRate };
  if (!quiet) console.log('[values] hitShare:', (dynamicHitShare*100).toFixed(1)+'%',
    '| hitRate: $'+hitRate.toFixed(2)+'/SGP | pitRate: $'+pitRate.toFixed(2)+'/SGP',
    '| replH PA:', Math.round(replLevels.H && replLevels.H.pa || 0),
    'HR:', Math.round(replLevels.H && replLevels.H.hr || 0),
    'OBP:', (replLevels.H && replLevels.H.obp || 0).toFixed(3),
    '| replP IP:', Math.round(replLevels.P && replLevels.P.ip || 0),
    'ERA:', (replLevels.P && replLevels.P.era || 0).toFixed(2),
    'WHIP:', (replLevels.P && replLevels.P.whip || 0).toFixed(3),
    'SO:', Math.round(replLevels.P && replLevels.P.so || 0));

  entries.forEach(({ key, sgp, type }) => {
    const rate = type === 'P' ? pitRate : hitRate;
    const val  = 1 + Math.max(0, sgp) * rate;   // $1 floor for every rostered player
    valueMap[key].projectedValue = val;
    valueMap[key].surplus = val - (valueMap[key].actualSalary || 0);
  });

  // Value extra (FA) players using the same $/SGP rates without affecting denominators.
  if (extraPlayers && extraPlayers.length) {
    extraPlayers.forEach(player => {
      const key = player.fgId || player.name;
      if (valueMap[key]) return;
      const b = player.proj;
      if (!b) {
        valueMap[key] = { noProj: true, projectedValue: 0, actualSalary: 0, surplus: 0 };
        return;
      }
      const repl = replLevels[player.type === 'P' ? 'P' : 'H'];
      if (!repl) { valueMap[key] = { projectedValue: 0, sgp: 0, actualSalary: 0, surplus: 0 }; return; }
      const sgp  = player.type === 'P'
        ? calcPlayerSGP(player, b, repl, sgpDenom, avgPA, avgIP)
        : hitterSGP(player, b, repl, posOffsets, sgpDenom, avgPA, avgIP);
      const rate = player.type === 'P' ? pitRate : hitRate;
      // No $1 roster floor for free agents — they don't hold a roster spot.
      const projectedValue = Math.max(0, sgp * rate);
      valueMap[key] = { sgp, projectedValue, actualSalary: 0, surplus: projectedValue };
    });
  }

  return valueMap;
}

// ── LEAGUE SGP DENOMINATORS (real standings) ─────────────────────────────────
// One standings point is worth this much of each stat: the spread (stdev) between
// teams in the league's ACTUAL final standings, averaged over 2024-26, teams that
// reached the 1,250 IP minimum only (the 3 that miss it each year are abandoned on
// the hitting side too). Regenerate with `node tools/build_sgp_denoms.js` when a
// new data/standings-final-YYYY.csv lands (a test pins these to the files).
// Why not the spread between PROJECTED teams (calcSGPDenoms): projections regress
// pitching far harder than hitting, so projected spreads ran 0.53-0.77x of real for
// K/HR9/ERA/WHIP against 0.93-1.23x for the hitting four. Every pitcher's SGP was
// inflated ~1.7x against hitters (Nov 2026: Misiorowski $89, Gavin Williams $63
// next to Witt $32; $20+ salary hit share 58% model vs 75% league).
const SGP_DENOMS = { R: 54.8, HR: 34.1, OBP: 0.00725, SLG: 0.0164, SO: 112, HR9: 0.119, ERA: 0.331, WHIP: 0.0523 };
// countScale: share of a season the stat lines cover. Rest-of-season lines add
// only that share of a season's counting stats, so R/HR/SO spreads shrink with it;
// rate-stat effects are already volume-weighted by the caller (pa/avgPA, ip/avgIP).
function leagueSGPDenoms(countScale) {
  const k = countScale == null ? 1 : Math.max(0.1, countScale);
  return Object.assign({}, SGP_DENOMS, { R: SGP_DENOMS.R * k, HR: SGP_DENOMS.HR * k, SO: SGP_DENOMS.SO * k });
}

// Spread between the teams passed in. Still used by the audit (real final teams);
// player valuation and trade math use leagueSGPDenoms.
function calcSGPDenoms(teamStatsArr) {
  const result = {};
  CATS.forEach(cat => {
    const vals = teamStatsArr.map(s => s[cat] || 0).filter(v => v > 0);
    result[cat] = vals.length > 1 ? stdev(vals) : 1;
  });
  return result;
}

function stdev(values) {
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / values.length) || 1;
}

// Returns { H, P } replacement baselines.
// Primary source: FA_BASELINES — the averaged top free-agent cohort for this
// projection year (replacement = the best freely available alternative).
// Fallback (no FA data, e.g. unit tests or missing projection files): average
// the weakest quartile of rostered players of that type.
function calcReplacementLevels(allTeamRosters, yearKey) {
  const base = FA_BASELINES[yearKey || 'proj'] || {};
  const result = { H: base.H || null, P: base.P || null };

  if (!result.H || !result.P) {
    const hitters  = [];
    const pitchers = [];
    allTeamRosters.flat().forEach(p => {
      if (!p.proj) return;
      (p.type === 'P' ? pitchers : hitters).push(p);
    });
    if (!result.H) {
      result.H = avgCohortStats(weakestQuartile(hitters), ['pa', 'hr', 'r', 'obp', 'slg'])
        || (hitters.length ? hitters[hitters.length - 1].proj : null);
    }
    if (!result.P) {
      result.P = avgCohortStats(weakestQuartile(pitchers), ['ip', 'so', 'era', 'whip', 'hr9'])
        || (pitchers.length ? pitchers[pitchers.length - 1].proj : null);
    }
  }
  return result;
}

function weakestQuartile(players) {
  const sorted = [...players].sort((a, b) => valProxy(b, b.proj) - valProxy(a, a.proj));
  return sorted.slice(Math.floor(sorted.length * 0.75)).map(p => p.proj);
}

// ── POSITIONAL SCARCITY ──────────────────────────────────────────────────────
// The single hitter FA baseline ignores that power is scarce at C/2B/SS and
// deep at 1B/corner OF, so scarce-position bats are undervalued and corner
// sluggers overvalued (on HR/SLG especially). For each position we take the
// replacement-level cohort of ROSTERED players eligible there — cohort-averaged
// to avoid the single-player coupling that sank the old depth buckets — and
// express it as an OFFSET from the slot-weighted average position. Offsets net
// ~0 across the league, so this redistributes value among hitters by position
// WITHOUT shifting the hit/pitch pool. (Free agents carry no position data, so
// they fall back to the general baseline — see hitterSGP.)
// 1B depth 24 = the 1B slot + the UTIL slot, which is filled mostly by 1B/DH
// bats; at 12 the "replacement" cohort (Busch, Naylor, Pasquantino) were
// actually UTIL starters, which set the 1B bar far too high.
const HIT_POS_DEPTH = { c: 12, '1b': 24, '2b': 16, ss: 16, '3b': 12, of: 60 };
function computePositionalOffsets(allTeamRosters) {
  const hitters = allTeamRosters.flat().filter(p => p.type === 'H' && p.proj && (p.proj.pa || 0) > 50);
  const raw = {};
  Object.keys(HIT_POS_DEPTH).forEach(pos => {
    const elig = hitters.filter(p => (p.positions || []).includes(pos))
      .sort((a, b) => valProxy(b, b.proj) - valProxy(a, a.proj));
    const d = HIT_POS_DEPTH[pos];
    let cohort = elig.slice(d, d + 8);
    if (cohort.length < 3) cohort = elig.slice(-6);   // thin position fallback
    raw[pos] = avgCohortStats(cohort.map(p => p.proj), ['obp', 'slg', 'hr', 'r', 'pa']);
  });
  const present = Object.keys(raw).filter(p => raw[p] && raw[p].pa > 0);
  if (!present.length) return {};
  const totW = present.reduce((s, p) => s + HIT_POS_DEPTH[p], 0);
  const wavg = k => present.reduce((s, p) => s + raw[p][k] * HIT_POS_DEPTH[p], 0) / totW;
  const avgOBP = wavg('obp'), avgSLG = wavg('slg'), avgPA = wavg('pa');
  // Counting stats are compared as PER-PA RATES, not raw totals. Replacement
  // cohorts differ in playing time (catchers rest: their cohort averages ~78 PA
  // vs ~110 for 1B), and calcPlayerSGP consumes repl.hr/repl.r as a rate anyway
  // — it scales them by pa/repl.pa. Differencing raw totals therefore imported
  // the cohort's PA gap as if it were a hitting-quality gap. It handed every
  // catcher a flat ~$8 bonus: the R offset came out 6.7x too large (-2.47 vs
  // -0.37) and the HR offset had the wrong sign (-0.53, a boost, vs +0.06).
  const avgHRRate = wavg('hr') / avgPA;
  const avgRRate  = wavg('r')  / avgPA;
  const offsets = {};
  present.forEach(p => {
    offsets[p] = {
      obp:    raw[p].obp - avgOBP,
      slg:    raw[p].slg - avgSLG,
      hrRate: raw[p].hr / raw[p].pa - avgHRRate,
      rRate:  raw[p].r  / raw[p].pa - avgRRate,
    };
  });
  return offsets;
}

// Best hitter SGP across eligible positions, grading against the general FA
// baseline shifted by each position's scarcity offset. A player is valued at
// his most favorable (scarcest) eligible position — this is what rewards
// positional flexibility and restores the catcher/middle-infield premium.
// No mapped position (DH/UTIL-only, or FAs) → general baseline.
// UTIL FLOOR: every hitter can fill the UTIL slot, so no hitter grades below
// the general (UTIL) baseline. Without it a 1B-only bat was worth less than a
// DH-only bat with the same line (Freeman $1 vs Yandy Diaz $22, Nov 2026).
function hitterSGP(player, b, replH, posOffsets, sgpDenom, avgPA, avgIP) {
  const positions = (player.positions || []).filter(pos => posOffsets && posOffsets[pos]);
  const util = calcPlayerSGP(player, b, replH, sgpDenom, avgPA, avgIP);
  if (!positions.length) return util;
  let best = util;
  for (const pos of positions) {
    const o = posOffsets[pos];
    // hrRate/rRate are per-PA deltas, so they scale onto the baseline's own PA
    // before calcPlayerSGP re-scales the result to this player's playing time.
    const adj = {
      ...replH,
      obp: replH.obp + o.obp,
      slg: replH.slg + o.slg,
      hr: Math.max(0, replH.hr + o.hrRate * (replH.pa || 0)),
      r:  Math.max(0, replH.r  + o.rRate  * (replH.pa || 0)),
    };
    const s = calcPlayerSGP(player, b, adj, sgpDenom, avgPA, avgIP);
    if (s > best) best = s;
  }
  return best;
}

function valProxy(player, b) {
  if (!b) return 0;
  if (player.type === 'H') return (b.pa || 0) * ((b.obp || 0) + (b.slg || 0));
  const safeERA = (b.era || 0) > 0 ? b.era : 99;
  return (b.ip || 0) * (1 / safeERA + (b.so || 0) / 1000);
}

// Marginal SGP vs a replacement (FA-baseline) player.
//
// HITTER counting stats (HR/R) pro-rate the replacement to the player's PA:
// a part-time bat's low PA is a fixed role constraint, so he shouldn't eat a
// full-time replacement's HR total as a penalty (the Will Smith fix).
//
// PITCHER strikeouts do NOT pro-rate: SO is a pure counting category, so raw
// volume is what helps your team, and a 30-inning reliever genuinely
// contributes fewer strikeouts than a full-inning replacement — he should be
// docked for it. Pro-rating the replacement down to his innings (the old
// behavior) rewarded K-*rate* and hid the volume deficit, inflating relievers
// to ~47% of all pitching value. Raw comparison drops them to a realistic
// share and correctly credits starters for their strikeout volume.
//
// Rate stats (OBP/SLG, ERA/WHIP/HR9) are already scaled by PA/IP, so a low
// innings arm's great ratio moves team stats — and earns SGP — proportionally.
function calcPlayerSGP(player, b, repl, sgpDenom, avgPA, avgIP) {
  let sgp = 0;
  if (player.type === 'H') {
    const pa = b.pa || 0;
    const paRatio = (repl.pa || 0) > 0 ? pa / repl.pa : 1;
    sgp += ((b.hr  || 0) - (repl.hr  || 0) * paRatio) / (sgpDenom['HR']  || 1);
    sgp += ((b.r   || 0) - (repl.r   || 0) * paRatio) / (sgpDenom['R']   || 1);
    sgp += ((b.obp || 0) - (repl.obp || 0)) * pa / (avgPA || 1) / (sgpDenom['OBP'] || 1);
    sgp += ((b.slg || 0) - (repl.slg || 0)) * pa / (avgPA || 1) / (sgpDenom['SLG'] || 1);
  } else {
    const ip = b.ip || 0;
    // ROLE-AWARE (the tool pages): repl.rp is the reliever line, so every pitcher is compared
    // inning for inning with a replacement in his own role. Under the innings cap that is the
    // real alternative, and it replaces the clamp below, whose bar had drifted to 148 IP / 128 K
    // and billed a 65-inning reliever for twice his workload (2026-12-14).
    if (repl.rp) {
      const r = b.role === 'RP' ? repl.rp : repl;
      const f = ip / (avgIP || 1);
      sgp += ((b.so || 0) - (r.so || 0) * ip / (r.ip || 1)) / (sgpDenom['SO'] || 1);
      sgp += ((r.era  || 0) - (b.era  || 0)) * f / (sgpDenom['ERA']  || 1);
      sgp += ((r.whip || 0) - (b.whip || 0)) * f / (sgpDenom['WHIP'] || 1);
      sgp += ((r.hr9  || 0) - (b.hr9  || 0)) * f / (sgpDenom['HR9']  || 1);
      return sgp;
    }
    // NO RELIEVER LINE (decision audit, prospects-model labels, thin pools): one bar for both
    // roles, so the one-directional clamp stays. Per-inning WITHOUT the role split puts
    // relievers at 31% of pitching dollars.
    // Innings-cap awareness. A pitcher who throws MORE innings than replacement
    // does not get those extra strikeouts for free: under the league IP cap they
    // displace another arm who would have produced K of his own. Charge him by
    // scaling the replacement's K to his workload.
    // max(1, …) is LOAD-BEARING — it never scales DOWN, so a low-inning reliever
    // still faces the full replacement K total and stays correctly docked
    // (invariant #3; naive two-way pro-rating once inflated relievers to ~47% of
    // pitching value — this clamp is what prevents that).
    const ipScale = (repl.ip || 0) > 0 ? Math.max(1, ip / (repl.ip || 1)) : 1;
    sgp += ((b.so   || 0) - (repl.so   || 0) * ipScale) / (sgpDenom['SO']   || 1);
    sgp += ((repl.era  || 0) - (b.era  || 0)) * ip / (avgIP || 1) / (sgpDenom['ERA']  || 1);
    sgp += ((repl.whip || 0) - (b.whip || 0)) * ip / (avgIP || 1) / (sgpDenom['WHIP'] || 1);
    sgp += ((repl.hr9  || 0) - (b.hr9  || 0)) * ip / (avgIP || 1) / (sgpDenom['HR9']  || 1);
  }
  return sgp;
}
