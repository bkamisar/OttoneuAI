// ── TRADE SCORECARD (offseason) ──────────────────────────────────────────────
// Judges a trade on four separate questions instead of one Net number: does it help you win next
// season, what does it do long term, is the price right against what similar leagues pay, and what
// is the cap room worth. MODEL.md "Trade scorecard". Depends on shared.js and standingsim.js.

const TJ_RUNS = 4000;
const TJ_ODDS_TIE = 0.02;       // smaller changes in odds of 1st read as no change
const TJ_LONG_TIE = 10;         // long-term $ over salary that counts as a real difference
const TJ_MARKET_GAP = LEAGUE_PRICE_GAP_MIN;

// The team's stats after spending `dollars` of cap room on average auction buys: the lineup value it
// buys (CAP_DOLLAR_VALUE), spread evenly over the 8 categories.
function tjSpend(stats, dollars) {
  const out = Object.assign({}, stats);
  if (!(dollars > 0) || !SGP_RATE) return out;
  const D = leagueSGPDenoms(1), perCat = dollars * CAP_DOLLAR_VALUE / CATS.length;
  CATS.forEach(cat => {
    const hit = SIM_HIT_CATS[cat];
    if (!hit && stats._pitchingValid === false) return;
    const rate = SGP_RATE[hit ? 'H' : 'P'];
    if (rate > 0) out[cat] = (stats[cat] || 0) + (LOWER_BETTER.has(cat) ? -1 : 1) * perCat / rate * D[cat];
  });
  return out;
}

// A roster's season stats, with the plate appearances and innings it cannot fill going to free agents
// (the replacement line), as rosterLineupValues does: a lost player is replaced, not left empty.
function tjTeamStats(roster) {
  const lineup = Object.assign({}, optimizeHitterLineup(roster.filter(p => p.type === 'H')));
  const staff = selectPitchers(roster.filter(p => p.type === 'P')).slice();
  const R = FA_BASELINES.proj || {}, val = (p, f) => ((p && (p._proj || p.proj)) || {})[f] || 0;
  if (R.H && R.H.pa > 0) {
    const cap = HITTER_SLOTS.filter(s => !/_\d$/.test(s.id)).length * paSlotBudget();
    const gap = cap - Object.values(lineup).reduce((s, p) => s + val(p, 'pa'), 0);
    if (gap > 0) lineup._freeAgents = { proj: { pa: gap, ab: gap * SIM_LUCK.AB_PER_PA, hr: gap * R.H.hr / R.H.pa, r: gap * R.H.r / R.H.pa, obp: R.H.obp, slg: R.H.slg } };
  }
  if (R.P && R.P.ip > 0) {
    const gap = IP_MAX - staff.reduce((s, p) => s + val(p, 'ip'), 0);
    if (gap > 0) staff.push({ proj: { ip: gap, so: gap * R.P.so / R.P.ip, era: R.P.era, whip: R.P.whip, hr9: R.P.hr9 } });
  }
  return computeTeamStats(lineup, staff);
}

// Trim a roster to the cap: drop the player worth least to the team (ownOf) until it fits.
// protect = { fgId-or-name: true } players that stay (just traded for, or marked keep).
function tjCapFit(roster, ownOf, protect, cap) {
  cap = cap || SALARY_CAP_LIMIT;
  protect = protect || {};
  let pay = roster.reduce((s, p) => s + (p.salary || 0), 0);
  const cut = [];
  const order = roster.filter(p => !protect[p.fgId || p.name] && p.salary > 0).sort((a, b) => ownOf(a) - ownOf(b));
  for (const p of order) {
    if (pay <= cap) break;
    cut.push(p); pay -= p.salary;
  }
  // The last cut can free more than was needed: keep the best cut players who still fit.
  cut.slice().sort((a, b) => ownOf(b) - ownOf(a)).forEach(p => {
    if (ownOf(p) > 0 && pay + p.salary <= cap) { cut.splice(cut.indexOf(p), 1); pay += p.salary; }
  });
  return { roster: roster.filter(p => cut.indexOf(p) < 0), cut: cut, payroll: pay };
}

// Odds of finishing 1st. teams: [{ name, variants: [stats, ...] }]; picks: scenarios, each naming the
// variant every team uses. Returns one array of odds (by team) per scenario. All scenarios share the
// same luck, so the difference between two of them is the trade and not the dice.
function tjWinOdds(teams, picks, n, seed) {
  n = n || TJ_RUNS; seed = seed || 1;
  const T = teams.length;
  const prep = teams.map(t => t.variants.map(s => {
    const period = simPeriod(null, s, 'full');
    return { s: s, period: period, luck: simLuckSD(s, period) };
  }));
  const wins = picks.map(() => new Array(T).fill(0));
  for (let run = 0; run < n; run++) {
    const drawn = prep.map((vs, t) => vs.map(v => {
      const d = simDrawStats(v.s, v.period, v.luck, SIM_ERROR_MULT.full, 1, simRng(seed + run * 7919 + t * 104729));
      return CATS.map(c => (LOWER_BETTER.has(c) ? -1 : 1) * (d[c] || 0));
    }));
    picks.forEach((pick, k) => {
      const line = drawn.map((vs, t) => vs[pick[t]]), pts = new Array(T).fill(0);
      for (let c = 0; c < CATS.length; c++) for (let i = 0; i < T; i++) for (let j = i + 1; j < T; j++) {
        const a = line[i][c], b = line[j][c];
        if (a > b) pts[i]++; else if (a < b) pts[j]++; else { pts[i] += 0.5; pts[j] += 0.5; }
      }
      const top = Math.max.apply(null, pts), tied = pts.filter(x => x === top).length;
      pts.forEach((x, i) => { if (x === top) wins[k][i] += 1 / tied; });
    });
  }
  return wins.map(w => w.map(x => x / n));
}

// The verdict for one team. side:
//   win      { before: [unspent, spent], after: [unspent, spent] } odds of 1st, with the cap room
//            left idle and with it spent at average auction prices
//   long     { give, get } long-term $ over salary; market { give, get } league price minus salary
//            (both never below $0 per player: a bad contract is cut free)
//   overpaid [{ name, salary, over }] players coming in who cost more than other leagues pay
// Returns { label, tone: 'good' | 'bad' | 'mixed', text }.
function tjVerdict(side) {
  const d = [0, 1].map(i => side.win.after[i] - side.win.before[i]);
  const hi = Math.max(d[0], d[1]), lo = Math.min(d[0], d[1]), eps = 1e-9;
  const up = hi >= TJ_ODDS_TIE - eps, down = lo <= -TJ_ODDS_TIE + eps;
  const split = up && down, now = split ? 0 : up ? 1 : down ? -1 : 0;
  const longGap = side.long.get - side.long.give;
  const later = longGap >= TJ_LONG_TIE ? 1 : longGap <= -TJ_LONG_TIE ? -1 : 0;
  const mkt = side.market.get - side.market.give, m = '$' + Math.abs(Math.round(mkt));
  const out = (label, tone, text) => ({ label: label, tone: tone, text: text });

  if (side.overpaid.length && d[1] < TJ_ODDS_TIE) {
    const o = side.overpaid[0];
    return out('Pass: bad contract', 'bad', 'Other leagues pay about $' + Math.round(o.over) + ' less than $' + o.salary + ' for ' + o.name
      + ', and that salary would help more spent elsewhere.');
  }
  if (mkt <= -TJ_MARKET_GAP && !(now > 0 && later >= 0)) {
    return out('Ask for more', 'bad', 'You give up about ' + m + ' more in market value than you get back.'
      + (d[1] > d[0] + TJ_ODDS_TIE ? ' Spending the cap room well ' + (d[1] >= TJ_ODDS_TIE ? 'could put you ahead' : d[1] > -TJ_ODDS_TIE ? 'only gets you back to about even' : 'still leaves you worse off next season') + ', but you should not have to pay for the chance.' : ''));
  }
  if (mkt <= -TJ_MARKET_GAP && !side.overpaid.length) {
    return out('Helps, but ask for more', 'mixed', 'It helps next season, but you give up about ' + m + ' more in market value than you get back, so there is room to ask.');
  }
  const over = mkt <= -TJ_MARKET_GAP ? ' You do pay about ' + m + ' more than market value.' : mkt >= TJ_MARKET_GAP ? ' You gain about ' + m + ' in market value.' : '';
  if (now > 0 && later < 0) return out('Trade-off: better now, worse later', 'mixed', 'It helps next season and costs long-term value.' + over);
  if (now < 0 && later > 0) return out('Trade-off: worse now, better later', 'mixed', 'It hurts next season and adds long-term value.' + over);
  if (split) {
    return out('Depends on spending the cap room', 'mixed', (d[1] > d[0]
      ? 'Better only if the cap room buys real help at the auction; worse if it sits unused.'
      : 'Better only if you would not have used that cap room well anyway.') + over);
  }
  if (now + later > 0) return out('Good for this team', 'good', (now > 0 ? 'It helps next season' + (later > 0 ? ' and later.' : ' without a long-term cost.') : 'It adds long-term value without hurting next season.') + over);
  if (now + later < 0) return out('Pass', 'bad', (now < 0 ? 'It hurts next season' + (later < 0 ? ' and later.' : ' without enough long-term value back.') : 'It costs long-term value without helping next season.') + over);
  if (mkt >= TJ_MARKET_GAP) return out('Good for this team', 'good', 'About even on the field, and you gain about ' + m + ' in market value.');
  return out('About even', 'mixed', 'No clear gain or loss on any of the four questions.');
}

// The scorecard for both teams. o: { teamMap, valueMap, teamA, teamB, give (A's players), get (B's),
// plans: { team: loadRosterPlan() }, n }. Returns { a, b, runs }: per team the tjVerdict inputs plus
// verdict, room { before, after } (cap room after trimming), cuts, unpriced.
function tradeScorecard(o) {
  const key = p => p.fgId || p.name, vm = p => o.valueMap[key(p)] || {};
  const own = p => { const v = vm(p); return v.ownDynastyRaw != null ? v.ownDynastyRaw : v.surplus != null ? v.surplus : -(p.salary || 0); };
  const plans = o.plans || {};
  const fit = (name, roster, got) => {
    const plan = plans[name] || {}, protect = {};
    (got || []).forEach(p => { protect[key(p)] = true; });
    roster.forEach(p => { if (plan[key(p)] === 'keep') protect[key(p)] = true; });
    const f = tjCapFit(roster.filter(p => plan[key(p)] !== 'cut' || protect[key(p)]), own, protect);
    return { stats: tjTeamStats(f.roster), cut: f.cut, room: SALARY_CAP_LIMIT - f.payroll };
  };
  const swap = (name, out, inn) => (o.teamMap[name] || []).filter(p => out.indexOf(p) < 0).concat(inn);
  const names = Object.keys(o.teamMap).filter(t => t !== 'Free Agent');
  const sides = [{ name: o.teamA, out: o.give, inn: o.get }, { name: o.teamB, out: o.get, inn: o.give }];
  const fits = {};
  const teams = names.map(n => {
    const s = sides.find(x => x.name === n), before = fit(n, o.teamMap[n]);
    if (!s) return { name: n, variants: [before.stats] };
    const after = fit(n, swap(n, s.out, s.inn), s.inn);
    fits[n] = { before: before, after: after };
    return { name: n, variants: [before.stats, tjSpend(before.stats, before.room), after.stats, tjSpend(after.stats, after.room)] };
  });
  const ia = names.indexOf(o.teamA), ib = names.indexOf(o.teamB);
  const pick = (a, b) => names.map((_, i) => i === ia ? a : i === ib ? b : 0);
  const odds = tjWinOdds(teams, [pick(0, 0), pick(1, 0), pick(2, 2), pick(3, 2), pick(0, 1), pick(2, 3)], o.n, 7);

  const price = p => leaguePriceFor(p, vm(p).projectedValue, vm(p).dynastyValue, lineupRole(p));
  const over = p => { const l = price(p); return l ? l.avg - (p.salary || 0) : null; };
  const sum = (arr, f) => arr.reduce((t, p) => t + Math.max(0, f(p) || 0), 0);
  const longOf = p => vm(p).dynastySurplus != null ? vm(p).dynastySurplus : vm(p).surplus;
  const build = (s, i, spentBefore, spentAfter) => {
    const f = fits[s.name];
    const r = {
      name: s.name,
      win: { before: [odds[0][i], odds[spentBefore][i]], after: [odds[2][i], odds[spentAfter][i]] },
      long: { give: sum(s.out, longOf), get: sum(s.inn, longOf) },
      market: { give: sum(s.out, over), get: sum(s.inn, over) },
      overpaid: s.inn.map(p => ({ name: p.rawName || p.name, salary: p.salary || 0, over: -(over(p) || 0) }))
        .filter(x => x.over >= TJ_MARKET_GAP).sort((x, y) => y.over - x.over),
      unpriced: s.out.concat(s.inn).filter(p => over(p) == null).map(p => p.rawName || p.name),
      salary: { give: s.out.reduce((t, p) => t + (p.salary || 0), 0), get: s.inn.reduce((t, p) => t + (p.salary || 0), 0) },
      room: { before: f.before.room, after: f.after.room },
      cuts: f.after.cut.filter(p => f.before.cut.indexOf(p) < 0).map(p => (p.rawName || p.name) + ' $' + p.salary),
      saved: f.before.cut.filter(p => f.after.cut.indexOf(p) < 0 && s.out.indexOf(p) < 0).map(p => (p.rawName || p.name) + ' $' + p.salary),
    };
    r.verdict = tjVerdict(r);
    return r;
  };
  return { a: build(sides[0], ia, 1, 3), b: build(sides[1], ib, 4, 5), runs: o.n || TJ_RUNS };
}
