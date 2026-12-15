/* tradefinder.js — marginal value of a player TO A SPECIFIC ROSTER.
 *
 * The trade finder's core defect was ranking candidates by ABSOLUTE value.
 * A 6th outfielder who never cracks the 12 active slots has high absolute
 * value and near-zero value to his owner; to a team with a hole he is worth
 * full freight. That gap is where realistic trades live.
 *
 * Depends on shared.js (CATS, LOWER_BETTER, IP_MAX, IP_MIN,
 * optimizeHitterLineup, selectPitchers, computeTeamStats). Load shared.js first.
 */

// $ per standings point. Matches PTS_DOLLARS in targets.html — 1 category
// stdev ≈ 1 expected rank with 12 teams, so z-units convert at this rate.
var TF_PTS_DOLLARS = 15;

// Rest-of-season innings budget, honoring the 1,500 IP league cap (invariant #2).
function tfIpBudget() {
  return IP_MAX * Math.max(rosProrationFactor(), 0.1);
}

// Optimize a roster and return its category totals.
function tfTeamStats(roster, ipBudget, minValidIP) {
  var budget = ipBudget || tfIpBudget();
  var lineup = optimizeHitterLineup(roster.filter(function (p) { return p.type === 'H'; }));
  var pit    = selectPitchers(roster.filter(function (p) { return p.type === 'P'; }), budget);
  var floor  = (minValidIP != null) ? minValidIP : Math.min(IP_MIN, budget * 0.5);
  return computeTeamStats(lineup, pit, floor);
}

// Signed delta between a full roster and the same roster minus one player,
// expressed in SGP-denominator units (category stdevs). Category means cancel
// in the subtraction, so summing across categories is meaningful here even
// though an absolute team "z" would not be.
function tfMarginalZ(baseStats, cutStats, denoms) {
  var z = 0;
  CATS.forEach(function (c) {
    // computeTeamStats zeroes the pitching categories below the IP floor. If
    // removing a player flips that validity, the pitching deltas are phantom
    // (a 4.40 ERA "improving" to 0.00), so skip them rather than emit garbage.
    var isPit = (c === 'ERA' || c === 'WHIP' || c === 'HR9' || c === 'SO');
    if (isPit && baseStats._pitchingValid !== cutStats._pitchingValid) return;
    var d = denoms[c] || 1;
    var delta = ((baseStats[c] || 0) - (cutStats[c] || 0)) / d;
    z += LOWER_BETTER.has(c) ? -delta : delta;
  });
  return z;
}

function tfKey(p) { return p.fgId || p.name; }

// Marginal DOLLARS for every player on one roster. Computes the team's baseline
// once, then re-optimizes with each player removed in turn.
// Returns { playerKey: dollars }.
function tfRosterMarginals(roster, denoms, ipBudget) {
  var budget = ipBudget || tfIpBudget();
  var base   = tfTeamStats(roster, budget);
  var out    = {};
  roster.forEach(function (p) {
    var key = tfKey(p);
    var without = roster.filter(function (q) { return tfKey(q) !== key; });
    out[key] = tfMarginalZ(base, tfTeamStats(without, budget), denoms) * TF_PTS_DOLLARS;
  });
  return out;
}

// Marginals for every team. rostersByTeam: { teamName: [players] }.
// Returns { teamName: { playerKey: dollars } }.
function tfAllMarginals(rostersByTeam, denoms, ipBudget) {
  var budget = ipBudget || tfIpBudget();
  var out = {};
  Object.keys(rostersByTeam).forEach(function (t) {
    out[t] = tfRosterMarginals(rostersByTeam[t], denoms, budget);
  });
  return out;
}

// Value stranded on the bench: what he is worth in the abstract minus what he
// is worth to the roster he is actually on. High = trade asset.
// NOTE: compares against projValue (Y0 dollars) because marginals are derived
// from Y0 production. Do NOT mix dynastyValue into this subtraction — the
// dynasty lens enters later, at the fairness/utility stage.
function tfBlockedness(player, ownerMarginals, valueMap) {
  var key = tfKey(player);
  var abs = (valueMap[key] && valueMap[key].projectedValue) || 0;
  // Clamp the realized side at 0. A hitter with empty PA drags team OBP/SLG, so
  // his marginal goes NEGATIVE — and `abs − negative` inflates rather than
  // measuring anything ("stranded $93" for a $25 player contributing −$68).
  // Blocked means "would help if he played"; a harmful player is a different
  // problem and callers must not treat him as a trade asset. Clamped here rather
  // than at each call site so every archetype inherits the correct semantics.
  return abs - Math.max(0, ownerMarginals[key] || 0);
}

// How much MORE a player is worth to team B than to his current team A.
// This is the quantity that makes a trade mutually attractive.
function tfGain(player, marginalsA, marginalsB) {
  var key = tfKey(player);
  return (marginalsB[key] || 0) - (marginalsA[key] || 0);
}

// What a player would ADD to a roster he is not currently on: re-optimize that
// roster with him inserted and score the delta. This is the primitive every
// archetype needs — tfGain() only compares within already-computed maps and
// CANNOT answer it (a player absent from marginalsB reads as 0 there).
function tfMarginalOn(player, roster, denoms, ipBudget) {
  var budget = ipBudget || tfIpBudget();
  var base    = tfTeamStats(roster, budget);
  var withHim = roster.concat([player]);
  return tfMarginalZ(tfTeamStats(withHim, budget), base, denoms) * TF_PTS_DOLLARS;
}

// How much MORE a player is worth on targetRoster than to his current owner.
// Positive = the trade motivation exists.
function tfCrossGain(player, ownerMarginals, targetRoster, denoms, ipBudget) {
  return tfMarginalOn(player, targetRoster, denoms, ipBudget)
       - ((ownerMarginals || {})[tfKey(player)] || 0);
}

var TF_BLOCK_MIN = 5;   // $ stranded before a player counts as a surplus asset
var TF_NEED_MIN  = 5;   // $ below the league median before a slot counts as a hole
var TF_GAIN_MIN  = 5;   // $ a player must gain by moving before it is worth proposing

// Which player currently occupies each hitter slot, per team.
// Returns { teamName: { slotId: player } }.
function tfSlotOccupants(rostersByTeam) {
  var out = {};
  Object.keys(rostersByTeam).forEach(function (t) {
    out[t] = optimizeHitterLineup(rostersByTeam[t].filter(function (p) { return p.type === 'H'; }));
  });
  return out;
}

function tfMedian(arr) {
  if (!arr.length) return 0;
  var s = arr.slice().sort(function (a, b) { return a - b; });
  var m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// A slot is a NEED when its occupant contributes materially less than the
// league-median occupant of that same slot. Self-relative — no external
// baseline required, same principle as the SGP denominators.
// Returns { teamName: { slotId: gapDollars } }, positive = hole.
function tfNeedGaps(rostersByTeam, allMarginals) {
  var occ = tfSlotOccupants(rostersByTeam);
  var teams = Object.keys(rostersByTeam);
  // Only PRIMARY slots are league-wide. Derived supplementation keys (C_2,
  // OF1_3) exist solely on injury-thinned rosters, so medianing them across
  // teams would show every healthy team a phantom `median − 0` need at a slot
  // it does not even have.
  var primaryIds = {};
  HITTER_SLOTS.forEach(function (s) { primaryIds[s.id] = 1; });
  var slotIds = {};
  teams.forEach(function (t) {
    Object.keys(occ[t]).forEach(function (s) { if (primaryIds[s]) slotIds[s] = 1; });
  });

  var medians = {};
  Object.keys(slotIds).forEach(function (slot) {
    var vals = [];
    teams.forEach(function (t) {
      var p = occ[t][slot];
      if (p) vals.push((allMarginals[t] || {})[tfKey(p)] || 0);
    });
    medians[slot] = tfMedian(vals);
  });

  var out = {};
  teams.forEach(function (t) {
    out[t] = {};
    Object.keys(slotIds).forEach(function (slot) {
      var p = occ[t][slot];
      var mine = p ? ((allMarginals[t] || {})[tfKey(p)] || 0) : 0;
      out[t][slot] = medians[slot] - mine;   // empty slot → full median gap
    });
  });
  return out;
}

// ── ARCHETYPE GENERATION ────────────────────────────────────────────────────
// Candidates are generated BY REASON, not by slicing a value-sorted list. The
// old approach took the top 4 of my roster and top 5 of theirs by absolute
// value — 20 of ~1,764 possible 1-for-1s, all from the priciest slice — so
// star-for-star was the only reachable outcome.

// Everything the matchers need, computed ONCE per page load.
// rostersByTeam: { team: [players] }; valueMap: Y0 values (projectedValue);
// dynastyMap: from calculateDynastyValues (carries holdHorizon/dynastySurplus).
function tfBuildContext(rostersByTeam, valueMap, dynastyMap, denoms, ipBudget) {
  var budget = ipBudget || tfIpBudget();
  var marginals = tfAllMarginals(rostersByTeam, denoms, budget);
  return {
    rostersByTeam: rostersByTeam,
    valueMap:  valueMap  || {},
    dynastyMap: dynastyMap || {},
    denoms: denoms,
    ipBudget: budget,
    marginals: marginals,
    needGaps: tfNeedGaps(rostersByTeam, marginals),
    // Offseason salary dumps (archetype 5) need the cap and the calendar.
    offseason: typeof isOffseason === 'function' && isOffseason(),
    cap: typeof SALARY_CAP_LIMIT !== 'undefined' ? SALARY_CAP_LIMIT : 400,
  };
}

function tfDollars(n) { return '$' + Math.round(n); }
function tfName(p) { return p.rawName || p.name; }

// A player whose future value is this high is NOT a spare, however little he
// contributes right now. Low rest-of-season marginal value has two very
// different causes — genuinely fringe, or a young stud whose PA are cut short by
// injury — and only the first is expendable. Measured Aug 2026: of 302
// low-marginal players league-wide the MEDIAN dynasty surplus is $0.4, so this
// guard costs almost nothing, while the tail above it is entirely young studs
// and top prospects (Caglianone $55, Jesus Made $46, Kurtz $39, Basallo $42).
var TF_SPARE_MAX_DYN_SURPLUS = 15;

// The single definition of "expendable", shared by every archetype that gives a
// player away. Do NOT re-derive this inline: an earlier version tested only
// blockedness and nominated the roster's two best hitters.
function tfIsSpare(player, ownerMarginals, ctx) {
  var key = tfKey(player);
  var own = (ownerMarginals || {})[key] || 0;
  if (own < 0 || own >= TF_GAIN_MIN) return false;                    // must be idle, not harmful, not a contributor
  if (tfBlockedness(player, ownerMarginals, ctx.valueMap) < TF_BLOCK_MIN) return false;
  var d = ctx.dynastyMap[key];
  if (d && (d.dynastySurplus || 0) > TF_SPARE_MAX_DYN_SURPLUS) return false;  // young stud, not a throw-in
  return true;
}

// ARCHETYPE 1 — Logjam <-> Hole.
// I have a bat stranded behind better ones; they would start him. Reciprocally
// for one of theirs. This is exactly what the old slicing could never reach: a
// blocked player is by definition NOT near the top of a value-sorted list.
function tfLogjamCandidates(ctx, myTeam, theirTeam) {
  var out = [];
  var myMarg = ctx.marginals[myTeam] || {}, thMarg = ctx.marginals[theirTeam] || {};
  var myRoster = ctx.rostersByTeam[myTeam] || [], thRoster = ctx.rostersByTeam[theirTeam] || [];

  function surplusAssets(roster, ownMarg, otherRoster) {
    return roster.filter(function (p) { return p.type === 'H' && p.proj; })
      .map(function (p) {
        var own = ownMarg[tfKey(p)] || 0;
        var addTo = tfMarginalOn(p, otherRoster, ctx.denoms, ctx.ipBudget);
        return { p: p, own: own, addTo: addTo,
                 blocked: tfBlockedness(p, ownMarg, ctx.valueMap),
                 gain: addTo - own };
      })
      .filter(function (x) {
        // tfIsSpare carries the full definition (idle now, real trade value, and
        // NOT a future asset). All that is added here is that he must actually
        // help the other side — "worth more to them" is meaningless otherwise.
        return tfIsSpare(x.p, ownMarg, ctx) && x.addTo >= TF_GAIN_MIN;
      })
      .sort(function (a, b) { return b.gain - a.gain; })
      .slice(0, 4);
  }

  var mine = surplusAssets(myRoster, myMarg, thRoster);
  if (!mine.length) return out;

  // Their side does NOT have to be blocked too. Requiring a mirror-image logjam
  // (the spec's original framing) never fires against a deep roster: measured
  // Aug 2026, I had 5 surplus assets and all 11 opponents had 0, because their
  // bench bats cannot crack my lineup. The real trade is my surplus for a player
  // who fills MY need — their motivation is that my blocked man starts for them.
  // Whether the exchange is fair is not this function's job: the fairness filter
  // and both utility gates decide that downstream.
  var yours = thRoster.filter(function (q) { return q.proj; })
    .map(function (q) { return { p: q, add: tfMarginalOn(q, myRoster, ctx.denoms, ctx.ipBudget) }; })
    .filter(function (x) { return x.add >= TF_GAIN_MIN; })
    .sort(function (a, b) { return b.add - a.add; })
    .slice(0, 4);

  mine.forEach(function (a) {
    yours.forEach(function (b) {
      out.push({
        archetype: 'logjam',
        myPlayers: [a.p], theirPlayers: [b.p],
        reason: tfName(a.p) + ' is stranded behind your lineup — worth ' +
                tfDollars(a.blocked) + ' on paper but only ' + tfDollars(a.own) +
                ' to you as things stand, while he would add ' + tfDollars(a.addTo) +
                ' to theirs. ' + tfName(b.p) + ' is the piece you actually need: ' +
                tfDollars(b.add) + ' to your lineup.',
      });
    });
  });
  return out;
}

// ARCHETYPE 2 — Rental / salary dump.
// Their productive player on a bad contract (holdHorizon 0) is one they were
// going to lose in October for nothing. Trading him beats cutting him: an
// in-season cut costs half his salary in dead money, while a trade costs
// nothing and returns an asset. I take the full salary for the stretch run and
// cut free at season's end, so my future liability is genuinely zero.
// GATE: holdHorizon === 0 alone is NOT enough. Roughly 60% of contracts resolve
// there and about half of those are $1-3 fringe (MODEL.md §4) — "cut candidate"
// is not the same as "rental target". Require real Y0 production.
var TF_RENTAL_MIN_VALUE = 8;   // $ of Y0 value before a rental is worth pursuing
// The contract must actually be BAD. At holdHorizon 0 the dynasty surplus is
// literally Y0 value minus salary, so <= 0 means the owner is overpaying him
// right now — which is the whole premise: they were going to lose him for
// nothing, and the dead-money cost of cutting him mid-season is real leverage.
// Without this, holdHorizon 0 alone swept in bargains: measured Aug 2026, half
// the 74-player pool had POSITIVE surplus, including Zack Wheeler ($18 salary,
// +$41.9) and Alec Burleson ($5, +$22.9). Nobody dumps those, and "cutting him
// costs you $2.50 in dead money" is not a pitch.
var TF_RENTAL_MAX_SURPLUS = 0;

function tfRentalCandidates(ctx, myTeam, theirTeam, myStatus, theirStatus) {
  if (myStatus === 'rebuilder') return [];       // rentals are for teams trying to win now
  if (theirStatus === 'contender') return [];    // contenders do not sell their production
  var out = [];
  var myMarg   = ctx.marginals[myTeam] || {};
  var myRoster = ctx.rostersByTeam[myTeam] || [];
  var thRoster = ctx.rostersByTeam[theirTeam] || [];

  var rentals = thRoster.filter(function (q) {
    if (!q.proj) return false;
    var d = ctx.dynastyMap[tfKey(q)];
    if (!d || d.holdHorizon !== 0) return false;                     // they will not keep him
    if ((d.dynastySurplus || 0) > TF_RENTAL_MAX_SURPLUS) return false; // ...but a bargain is not a dump
    var v = (ctx.valueMap[tfKey(q)] || {}).projectedValue || 0;
    if (v < TF_RENTAL_MIN_VALUE) return false;                       // skip fringe H0
    return tfMarginalOn(q, myRoster, ctx.denoms, ctx.ipBudget) > 0;  // must actually help me
  }).sort(function (a, b) {
    return ((ctx.valueMap[tfKey(b)] || {}).projectedValue || 0)
         - ((ctx.valueMap[tfKey(a)] || {}).projectedValue || 0);
  }).slice(0, 3);

  // What I send: a future asset I am not fielding now — low current marginal
  // value, positive dynasty surplus.
  var chips = myRoster.filter(function (p) {
    if (!p.proj) return false;
    var d = ctx.dynastyMap[tfKey(p)];
    if (!d || (d.dynastySurplus || 0) <= 0) return false;
    return (myMarg[tfKey(p)] || 0) < TF_GAIN_MIN;
  }).sort(function (a, b) {
    return ((ctx.dynastyMap[tfKey(b)] || {}).dynastySurplus || 0)
         - ((ctx.dynastyMap[tfKey(a)] || {}).dynastySurplus || 0);
  }).slice(0, 3);

  rentals.forEach(function (q) {
    chips.forEach(function (p) {
      var sal   = q.salary || 0;
      var worth = (ctx.valueMap[tfKey(q)] || {}).projectedValue || 0;
      out.push({
        archetype: 'rental',
        myPlayers: [p], theirPlayers: [q],
        reason: tfName(q) + ' costs ' + tfDollars(sal) + ' and is worth about ' +
                tfDollars(worth) + ' — an underwater contract they will not keep past ' +
                'October, so today they lose him for nothing. Cutting him in-season costs ' +
                'them ' + tfDollars(sal / 2) + ' in dead money; trading him costs nothing ' +
                'and returns ' + tfName(p) + ', who you are not using now. For you he is a ' +
                'pure rental: stretch-run production, then cut free at season’s end.',
      });
    });
  });
  return out;
}

// ARCHETYPE 3 — Buy-now <-> sell-future.
// The old rel='buy'/'sell' idea, but fed MARGINAL value: I send future surplus I
// cannot field this year, they send current production they cannot cash in while
// rebuilding. Requires a genuine status mismatch — two contenders have no window
// asymmetry to trade on.
function tfWindowCandidates(ctx, myTeam, theirTeam, myStatus, theirStatus) {
  if (myStatus === theirStatus) return [];
  var buying  = myStatus !== 'rebuilder' && theirStatus === 'rebuilder';
  var selling = myStatus === 'rebuilder' && theirStatus !== 'rebuilder';
  if (!buying && !selling) return [];

  var out = [];
  var myMarg = ctx.marginals[myTeam] || {}, thMarg = ctx.marginals[theirTeam] || {};
  var myRoster = ctx.rostersByTeam[myTeam] || [], thRoster = ctx.rostersByTeam[theirTeam] || [];

  // Future surplus not being fielded now.
  function futureAssets(roster, marg) {
    return roster.filter(function (p) {
      var d = ctx.dynastyMap[tfKey(p)];
      return p.proj && d && (d.dynastySurplus || 0) > 0 && (marg[tfKey(p)] || 0) < TF_GAIN_MIN;
    }).sort(function (a, b) {
      return ((ctx.dynastyMap[tfKey(b)] || {}).dynastySurplus || 0)
           - ((ctx.dynastyMap[tfKey(a)] || {}).dynastySurplus || 0);
    }).slice(0, 3);
  }
  // Production that would materially help the receiving roster.
  function nowAssets(roster, otherRoster) {
    return roster.filter(function (p) { return p.proj; })
      .map(function (p) { return { p: p, add: tfMarginalOn(p, otherRoster, ctx.denoms, ctx.ipBudget) }; })
      .filter(function (x) { return x.add >= TF_GAIN_MIN; })
      .sort(function (a, b) { return b.add - a.add; })
      .slice(0, 3);
  }

  var sendFuture = buying ? futureAssets(myRoster, myMarg) : futureAssets(thRoster, thMarg);
  var sendNow    = buying ? nowAssets(thRoster, myRoster) : nowAssets(myRoster, thRoster);

  sendFuture.forEach(function (f) {
    sendNow.forEach(function (n) {
      out.push({
        archetype: buying ? 'buy-now' : 'sell-future',
        myPlayers:    buying ? [f] : [n.p],
        theirPlayers: buying ? [n.p] : [f],
        reason: buying
          ? 'They are rebuilding and cannot cash in ' + tfName(n.p) + ', who is worth ' +
            tfDollars(n.add) + ' to your lineup right now; you send future surplus in ' +
            tfName(f) + ', who is not in your lineup this year.'
          : 'You are rebuilding, so ' + tfName(n.p) + ' is production you cannot use — ' +
            tfDollars(n.add) + ' to their lineup — and they pay in ' + tfName(f) +
            ', future value you can hold.',
      });
    });
  });
  return out;
}

// ARCHETYPE 4 — Consolidation.
// Two of my usable-but-not-elite pieces for one clearly better player, when I am
// deep enough to spare the roster spot. targets.html's existing CONSOL_PREM
// (15% per extra player on the bulkier side) prices it; this only proposes it.
function tfConsolidationCandidates(ctx, myTeam, theirTeam) {
  var out = [];
  var myMarg = ctx.marginals[myTeam] || {};
  var myRoster = ctx.rostersByTeam[myTeam] || [], thRoster = ctx.rostersByTeam[theirTeam] || [];

  var spares = myRoster.filter(function (p) {
      return p.proj && tfIsSpare(p, myMarg, ctx);
    }).sort(function (a, b) {
      return tfBlockedness(b, myMarg, ctx.valueMap) - tfBlockedness(a, myMarg, ctx.valueMap);
    }).slice(0, 4);

  var targets = thRoster.filter(function (p) { return p.proj; })
    .map(function (p) { return { p: p, add: tfMarginalOn(p, myRoster, ctx.denoms, ctx.ipBudget) }; })
    .filter(function (x) { return x.add >= TF_GAIN_MIN * 2; })   // must be clearly better
    .sort(function (a, b) { return b.add - a.add; })
    .slice(0, 2);

  targets.forEach(function (t) {
    for (var i = 0; i < spares.length; i++) {
      for (var j = i + 1; j < spares.length; j++) {
        out.push({
          archetype: 'consolidation',
          myPlayers: [spares[i], spares[j]], theirPlayers: [t.p],
          reason: 'You are deep enough to spare ' + tfName(spares[i]) + ' and ' +
                  tfName(spares[j]) + '; ' + tfName(t.p) + ' would add ' +
                  tfDollars(t.add) + ' to your lineup and frees a roster spot.',
        });
      }
    }
  });
  return out;
}

// ARCHETYPE 5 — Offseason salary dump.
// Every team must be under the cap by the January cut deadline, and cuts before it
// are free. A team over the cap will cut someone anyway, so a good-but-expensive
// player who does not make its cap plan is worth NOTHING to it after January —
// any return beats cutting him. The partner needs real cap room (after its own
// sensible cuts) and must want the production; it pays in cheap young players.
// The other archetypes judge a trade against keeping today's roster; for a player
// in the forced-cut set the honest baseline is "cut him", so targets.html scores
// these against that baseline (forcedCut flag). A player who fits the cap plan but
// is overpaid long-term (dynasty surplus <= 0) is also offered, scored the normal way.
var TF_DUMP_MIN_VALUE  = 15;          // next-season $: a real player, not dead money
var TF_DUMP_MIN_SALARY = 15;          // below this the cap relief is not the point
var TF_DUMP_RETURN_MAX_SALARY = 15;   // "cheap young": what comes back must be cheap
var TF_DUMP_RETURNS = 4;              // best young pieces per partner considered
// Stretch asks: the search above stops at what the partner can afford AT MODEL
// VALUE, which is the floor of a negotiation, not the opening. A team also shows
// its better young pieces worth up to TF_DUMP_ASK_MULT x the dumped player's value,
// flagged ask:true. They are not expected to clear the partner's gates; they are
// opening offers for a player the partner (or his recent form) may price higher.
var TF_DUMP_ASK_MULT = 2;
var TF_DUMP_ASKS = 2;                 // stretch pieces per dumped player per partner

// Which players a team keeps under the cap: greedy by value per salary dollar
// (dynasty value, so a contender does not dump its future to keep a rental),
// keeping a player whenever he still fits. Players with no value are cut.
// League rule: a roster must leave $1 of room for every open spot up to 40, so each spot
// costs at least $1 whether or not it is filled. room = money left after that reserve.
// Returns { payroll, keptPay, room, cut: { key: true } }.
var TF_ROSTER_SIZE = 40;
// plan (optional, loadRosterPlan in shared.js): your own 'keep' / 'cut' marks win over the ranking.
function tfCapPlan(roster, dynastyMap, cap, plan) {
  cap = cap || 400;
  plan = plan || {};
  var sal = function (p) { return Math.max(0, p.salary || 0); };
  var val = function (p) { var d = dynastyMap[tfKey(p)]; return d ? Math.max(0, d.dynastyValue || 0) : 0; };
  var payroll = roster.reduce(function (s, p) { return s + sal(p); }, 0);
  var mark = function (p) { return plan[tfKey(p)] === 'keep' ? 0 : 1; };
  var order = roster.slice().sort(function (a, b) {
    return mark(a) - mark(b) || val(b) / Math.max(1, sal(b)) - val(a) / Math.max(1, sal(a));
  });
  var kept = 0, n = 0, cut = {};
  var reserve = function (count) { return Math.max(0, TF_ROSTER_SIZE - count); };
  order.forEach(function (p) {
    var forced = plan[tfKey(p)];
    if (forced !== 'cut' && (val(p) > 0 || forced === 'keep') && n < TF_ROSTER_SIZE && kept + sal(p) + reserve(n + 1) <= cap) { kept += sal(p); n++; }
    else cut[tfKey(p)] = true;
  });
  return { payroll: payroll, keptPay: kept, room: cap - kept - reserve(n), cut: cut };
}

function tfDumpCandidates(ctx, myTeam, theirTeam, myStatus, theirStatus) {
  if (!ctx.offseason) return [];
  // No status gate: this winter the cap room sits with the bottom third. Whether a
  // rebuilder pays for a veteran is the fairness filter's and utility gate's call
  // (rebuilders price at dynasty value, so they only pay for real future value).
  var cap = ctx.cap || 400, out = [];
  var myRoster = ctx.rostersByTeam[myTeam] || [], thRoster = ctx.rostersByTeam[theirTeam] || [];
  var myPlan = tfCapPlan(myRoster, ctx.dynastyMap, cap, typeof loadRosterPlan === 'function' ? loadRosterPlan(myTeam) : null);
  var thPlan = tfCapPlan(thRoster, ctx.dynastyMap, cap);
  var y0 = function (p) { return (ctx.valueMap[tfKey(p)] || {}).projectedValue || 0; };
  var dyn = function (p) { return ctx.dynastyMap[tfKey(p)] || {}; };

  var dumps = myRoster.filter(function (p) {
    if (!p.proj || (p.salary || 0) < TF_DUMP_MIN_SALARY || y0(p) < TF_DUMP_MIN_VALUE) return false;
    if (!myPlan.cut[tfKey(p)] && (dyn(p).dynastySurplus || 0) > 0) return false;   // a keeper, not a dump
    return tfMarginalOn(p, thRoster, ctx.denoms, ctx.ipBudget) >= TF_GAIN_MIN;      // they must want him
  }).sort(function (a, b) { return (b.salary || 0) - (a.salary || 0); }).slice(0, 3);
  if (!dumps.length) return out;

  // Offseason trade value in the better of the two lenses (salary charged once at
  // the cap rate): how much a piece is worth to whoever holds it.
  var tv = function (p) {
    var d = dyn(p), now = y0(p), dv = d.dynastyValue || now;
    if (typeof offseasonTradeValue !== 'function') return Math.max(now, dv);
    return Math.max(offseasonTradeValue(now, p.salary || 0), offseasonTradeValue(dv, dv - (d.dynastySurplus || 0)));
  };
  var young = thRoster.filter(function (q) {
    return q.proj && (q.salary || 0) <= TF_DUMP_RETURN_MAX_SALARY && !thPlan.cut[tfKey(q)] && (dyn(q).dynastySurplus || 0) > 0;
  });

  dumps.forEach(function (p) {
    var forcedCut = !!myPlan.cut[tfKey(p)];
    var adds = tfMarginalOn(p, thRoster, ctx.denoms, ctx.ipBudget);
    // Pieces they could plausibly give for him: worth no more than he is, plus the
    // 30% fairness window. The best of those by dynasty surplus, singly or in pairs.
    var budget = tv(p) * 1.3;
    var pool = young.filter(function (q) { return tv(q) <= budget; })
      .sort(function (a, b) { return (dyn(b).dynastySurplus || 0) - (dyn(a).dynastySurplus || 0); })
      .slice(0, TF_DUMP_RETURNS);
    var packages = pool.map(function (q) { return [q]; });
    for (var i = 0; i < pool.length; i++) for (var j = i + 1; j < pool.length; j++)
      if (tv(pool[i]) + tv(pool[j]) <= budget) packages.push([pool[i], pool[j]]);
    var asks = young.filter(function (q) { var v = tv(q); return v > budget && v <= tv(p) * TF_DUMP_ASK_MULT; })
      .sort(function (a, b) { return (dyn(b).dynastySurplus || 0) - (dyn(a).dynastySurplus || 0); })
      .slice(0, TF_DUMP_ASKS);
    asks.forEach(function (q) { var pk = [q]; pk.ask = true; packages.push(pk); });
    packages.forEach(function (pkg) {
      var salBack = pkg.reduce(function (s, q) { return s + (q.salary || 0); }, 0);
      var net = (p.salary || 0) - salBack;                // salary they take on
      if (net > thPlan.room) return;                       // they cannot fit him by January
      var surplusBack = pkg.reduce(function (s, q) { return s + (dyn(q).dynastySurplus || 0); }, 0);
      out.push({
        archetype: pkg.ask ? 'salary dump: ask' : 'salary dump',
        forcedCut: forcedCut,
        ask: !!pkg.ask,
        myPlayers: [p], theirPlayers: pkg,
        reason: (pkg.ask ? 'OPENING ASK, above model value (' + tfDollars(pkg.reduce(function (s, q) { return s + tv(q); }, 0)) +
            ' for a player worth ' + tfDollars(tv(p)) + '): expect a counter. ' : '') + (forcedCut
          ? 'You are ' + tfDollars(myPlan.payroll - cap) + ' over the cap and ' + tfName(p) + ' (' + tfDollars(p.salary) +
            ') does not fit your cap plan, so you would cut him for nothing in January. '
          : tfName(p) + ' is worth about ' + tfDollars(y0(p)) + ' next season, but ' + tfDollars(p.salary) +
            ' and rising is more than he returns long-term. ') +
          'They can absorb ' + tfDollars(net) + ' of salary (' + tfDollars(thPlan.room) + ' of room after their own cuts) and he adds ' +
          tfDollars(adds) + ' to their lineup. You get ' + pkg.map(tfName).join(' + ') +
          ' (' + tfDollars(salBack) + ' total salary, ' + tfDollars(surplusBack) + ' of dynasty surplus).',
      });
    });
  });
  return out;
}

// Dispatcher — every archetype for one opponent, de-duplicated by player pairing.
function tfGenerateCandidates(ctx, myTeam, theirTeam, myStatus, theirStatus) {
  var all = []
    .concat(tfDumpCandidates(ctx, myTeam, theirTeam, myStatus, theirStatus))
    .concat(tfLogjamCandidates(ctx, myTeam, theirTeam))
    .concat(tfRentalCandidates(ctx, myTeam, theirTeam, myStatus, theirStatus))
    .concat(tfWindowCandidates(ctx, myTeam, theirTeam, myStatus, theirStatus))
    .concat(tfConsolidationCandidates(ctx, myTeam, theirTeam));
  var seen = {}, out = [];
  all.forEach(function (c) {
    var k = c.myPlayers.map(tfKey).sort().join('|') + '/' +
            c.theirPlayers.map(tfKey).sort().join('|');
    if (seen[k]) return;
    seen[k] = 1; out.push(c);
  });
  return out;
}
