/* statcasttrends.js — rolling Statcast skill changes for the Hot board.
 * A line-for-line mirror of prospects-model/psmodel/trends.py (records, change, flag);
 * audit/test/statcasttrends.test.js holds the two together on real replay players.
 * Records are counts and sums per player (never averages), so windows just add.
 * Design: docs/superpowers/specs/2026-12-15-statcast-trends-design.md
 */

var ST_H_FIELDS = ['pa', 'ab', 'h', 'd2', 'd3', 'hr', 'bb', 'hbp', 'sf',
  'pitches', 'swings', 'whiffs', 'zone', 'zswings', 'zcontact', 'ooz', 'chases',
  'bbe', 'ev_sum', 'ev_sq', 'la_sum', 'la_sq', 'hard', 'barrels', 'sweet', 'pulled_air',
  'air_bbe', 'air_ev_sum', 'air_ev_sq'];   // fly balls + line drives
var ST_P_FIELDS = ['bf', 'outs', 'er', 'h', 'bb', 'hbp', 'k',
  'pitches', 'swings', 'whiffs', 'called', 'zone', 'ooz', 'chases',
  'bip_a', 'hard_a', 'barrels_a'];   // contact allowed (luck gap)
var ST_FB_FIELDS = ['n', 'speed_sum', 'speed_sq', 'spin_sum', 'spin_sq', 'ivb_sum', 'ivb_sq', 'ext_sum', 'ext_sq'];
var ST_B_FIELDS = ['swings', 'bs_sum', 'sl_sum', 'hard_sw', 'sq_up', 'blast'];
var ST_A_FIELDS = ['sw', 'aa_sum', 'adir_sum', 'tilt_sum', 'ideal_sum'];
var ST_S_FIELDS = ['st_n', 'foot_sum', 'angle_sum', 'depth_sum', 'off_sum'];
var ST_FASTBALLS = ['FF', 'SI', 'FC'];
var ST_PT_FIELDS = ['n', 'spin_sum', 'spin_sq', 'sw', 'wh'];   // per pitch type (= trends.PT_FIELDS)
// Whiffs per swing by pitch type, 2021-24 (= trends.LEAGUE_WHIFF). A pitch "is good" above this.
var ST_LEAGUE_WHIFF = { CH: 0.3049, CU: 0.3103, FA: 0.0813, FC: 0.2393, FF: 0.2198, FS: 0.3526,
  KC: 0.3321, SI: 0.147, SL: 0.3449, ST: 0.329, SV: 0.289 };
var ST_Q90_SPREAD_MULT = 3.0;

function stRate_(role, num, den, better, baseMin) {
  return { role: role, kind: 'rate', num: num, den: den, better: better, base_min: baseMin };
}
function stMean_(role, n, s, sq, better, baseMin) {
  return { role: role, kind: 'mean', n: n, sum: s, sq: sq, better: better, base_min: baseMin || 50 };
}
function stFb_(field, better) {
  return { role: 'P', kind: 'fb', i: ST_FB_FIELDS.indexOf(field + '_sum'), better: better, base_min: 50 };
}
function stAvg_(role, n, s, better) {
  return { role: role, kind: 'avg', n: n, sum: s, better: better, base_min: 100 };
}

var ST_METRICS = {
  h_ev: stMean_('H', 'bbe', 'ev_sum', 'ev_sq', 1),
  h_ev90: { role: 'H', kind: 'q90', better: 1, base_min: 50 },
  h_la: stMean_('H', 'bbe', 'la_sum', 'la_sq', 0),
  h_hard_pct: stRate_('H', ['hard'], 'bbe', 1, 50),
  h_barrel_pct: stRate_('H', ['barrels'], 'bbe', 1, 50),
  h_sweet_pct: stRate_('H', ['sweet'], 'bbe', 1, 50),
  h_pulled_air_pct: stRate_('H', ['pulled_air'], 'bbe', 1, 50),
  h_chase_pct: stRate_('H', ['chases'], 'ooz', -1, 100),
  h_whiff_pct: stRate_('H', ['whiffs'], 'swings', -1, 100),
  h_zcontact_pct: stRate_('H', ['zcontact'], 'zswings', 1, 100),
  h_air_ev: stMean_('H', 'air_bbe', 'air_ev_sum', 'air_ev_sq', 1, 30),   // fly-ball / line-drive exit velo
  p_fb_speed: stFb_('speed', 1),
  p_fb_speed7: Object.assign(stFb_('speed', 1), { windows: [7] }),   // velocity reads fast: 7-day windows only
  p_fb_spin: stFb_('spin', 1),
  p_fb_ivb: stFb_('ivb', 1),
  p_fb_ext: stFb_('ext', 1),
  p_whiff_pct: stRate_('P', ['whiffs'], 'swings', 1, 100),
  p_csw_pct: stRate_('P', ['called', 'whiffs'], 'pitches', 1, 200),
  p_zone_pct: stRate_('P', ['zone'], 'pitches', 1, 200),
  p_chase_pct: stRate_('P', ['chases'], 'ooz', 1, 100),
  p_mix_shift: { role: 'P', kind: 'mix', better: 0, base_min: 200 },
  p2_spin: { role: 'P', kind: 'sec', better: 1, base_min: 100 },
  p_mix_gain_good: { role: 'P', kind: 'mixgood', better: 0, base_min: 200 },
  b_bat_speed: stAvg_('B', 'swings', 'bs_sum', 1),
  b_swing_length: stAvg_('B', 'swings', 'sl_sum', 0),
  b_hard_swing_pct: stRate_('B', ['hard_sw'], 'swings', 1, 100),
  b_squared_up_pct: stRate_('B', ['sq_up'], 'swings', 1, 100),
  b_blast_pct: stRate_('B', ['blast'], 'swings', 1, 100),
  a_attack_angle: stAvg_('A', 'sw', 'aa_sum', 0),
  a_attack_direction: stAvg_('A', 'sw', 'adir_sum', 0),
  a_swing_tilt: stAvg_('A', 'sw', 'tilt_sum', 0),
  a_ideal_aa_pct: stRate_('A', ['ideal_sum'], 'sw', 1, 100),
  s_foot_sep: stAvg_('S', 'st_n', 'foot_sum', 0),
  s_stance_angle: stAvg_('S', 'st_n', 'angle_sum', 0),
  s_depth: stAvg_('S', 'st_n', 'depth_sum', 0),
  s_off_plate: stAvg_('S', 'st_n', 'off_sum', 0)
};

function stFields_(role) {
  return { H: ST_H_FIELDS, P: ST_P_FIELDS, B: ST_B_FIELDS, A: ST_A_FIELDS, S: ST_S_FIELDS }[role];
}

function stPrimaryFb(rec) {
  var mix = (rec && rec.mix) || {};
  var best = ST_FASTBALLS[0];
  for (var i = 1; i < ST_FASTBALLS.length; i++) {
    if ((mix[ST_FASTBALLS[i]] || 0) > (mix[best] || 0)) best = ST_FASTBALLS[i];
  }
  return (mix[best] || 0) > 0 ? best : null;
}

// Linear interpolation at q*(n-1) on the sorted sample (same as trends._quantile).
function stQuantile(xs, q) {
  var s = xs.slice().sort(function (a, b) { return a - b; });
  var pos = q * (s.length - 1);
  var lo = Math.floor(pos);
  var hi = Math.min(lo + 1, s.length - 1);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

function stSd_(n, total, sq) {
  var m = total / n;
  return Math.sqrt(Math.max(sq / n - m * m, 0));
}

// [value, n, sd] for one player record; n === 0 means no data.
function stMetricValue(spec, rec, fbType) {
  if (!rec) return [null, 0, null];
  var k = spec.kind, f, n;
  if (k === 'rate') {
    f = stFields_(spec.role);
    var den = rec.v[f.indexOf(spec.den)];
    if (!den) return [null, 0, null];
    var num = 0;
    for (var i = 0; i < spec.num.length; i++) num += rec.v[f.indexOf(spec.num[i])];
    return [num / den, den, null];
  }
  if (k === 'mean') {
    f = stFields_(spec.role);
    n = rec.v[f.indexOf(spec.n)];
    if (!n) return [null, 0, null];
    var s = rec.v[f.indexOf(spec.sum)], sq = rec.v[f.indexOf(spec.sq)];
    return [s / n, n, stSd_(n, s, sq)];
  }
  if (k === 'avg') {
    f = stFields_(spec.role);
    n = rec.v[f.indexOf(spec.n)];
    return n ? [rec.v[f.indexOf(spec.sum)] / n, n, null] : [null, 0, null];
  }
  if (k === 'q90') {
    var evs = rec.evs || [];
    return evs.length ? [stQuantile(evs, 0.9), evs.length, null] : [null, 0, null];
  }
  if (k === 'fb') {
    var t = fbType || stPrimaryFb(rec);
    var vec = t ? (rec.fb || {})[t] : null;
    if (!vec || !vec[0]) return [null, 0, null];
    return [vec[spec.i] / vec[0], vec[0], stSd_(vec[0], vec[spec.i], vec[spec.i + 1])];
  }
  throw new Error('unknown metric kind ' + k);
}

function stShares_(rec) {
  var mix = rec.mix || {}, tot = 0, out = {};
  Object.keys(mix).forEach(function (t) { tot += mix[t]; });
  if (tot) Object.keys(mix).forEach(function (t) { out[t] = mix[t] / tot; });
  return [out, tot];
}

// Most-thrown non-fastball in the pitch-type block (ties: later type code), or null.
function stSecondaryType(rec) {
  var pt = (rec && rec.pt) || {}, best = null;
  Object.keys(pt).forEach(function (t) {
    if (ST_FASTBALLS.indexOf(t) >= 0) return;
    if (best === null || pt[t][0] > pt[best][0] || (pt[t][0] === pt[best][0] && t > best)) best = t;
  });
  return best;
}

function stMixGood_(spec, w, b) {
  var pb = b.pt || {}, pw = w.pt || {}, nb = 0, nw = 0, types = {};
  Object.keys(pb).forEach(function (t) { nb += pb[t][0]; types[t] = true; });
  Object.keys(pw).forEach(function (t) { nw += pw[t][0]; types[t] = true; });
  if (nb < spec.base_min || nw < spec.base_min / 2) return null;
  var share = function (pt, t, n) { return (pt[t] ? pt[t][0] : 0) / n; };
  var best = null, bestA = -1;
  Object.keys(types).forEach(function (t) {
    var a = Math.abs(share(pw, t, nw) - share(pb, t, nb));
    if (a > bestA || (a === bestA && t > best)) { best = t; bestA = a; }
  });
  var d = share(pw, best, nw) - share(pb, best, nb);
  var sw = (pw[best] ? pw[best][3] : 0) + (pb[best] ? pb[best][3] : 0);
  var wh = (pw[best] ? pw[best][4] : 0) + (pb[best] ? pb[best][4] : 0);
  var good = sw >= 30 && ST_LEAGUE_WHIFF[best] !== undefined && wh / sw > ST_LEAGUE_WHIFF[best];
  return { delta: d > 0 && good ? d : 0, z: null, n_w: nw, n_b: nb, type: best };
}

// {delta, z, n_w, n_b[, type]} or null when either sample is too small.
function stChange(name, windowRec, baseRec) {
  var spec = ST_METRICS[name];
  if (!windowRec || !baseRec) return null;
  var lo = spec.base_min;
  if (spec.kind === 'mixgood') return stMixGood_(spec, windowRec, baseRec);
  if (spec.kind === 'sec') {
    var st = stSecondaryType(baseRec);
    var sb = st ? (baseRec.pt || {})[st] : null, sw2 = st ? (windowRec.pt || {})[st] : null;
    if (!sb || !sw2 || sb[0] < lo || sw2[0] < lo / 2) return null;
    var mb = sb[1] / sb[0], mw = sw2[1] / sw2[0];
    var sse = stSd_(sb[0], sb[1], sb[2]) * Math.sqrt(1 / sw2[0] + 1 / sb[0]);
    return sse ? { delta: mw - mb, z: (mw - mb) / sse, n_w: sw2[0], n_b: sb[0], type: st } : null;
  }
  if (spec.kind === 'mix') {
    var b = stShares_(baseRec), w = stShares_(windowRec);
    if (b[1] < lo || w[1] < lo / 2) return null;
    var types = {};
    Object.keys(b[0]).concat(Object.keys(w[0])).forEach(function (t) { types[t] = true; });
    var best = null, bestD = -1;
    Object.keys(types).forEach(function (t) {
      var d = Math.abs((w[0][t] || 0) - (b[0][t] || 0));
      if (d > bestD || (d === bestD && t > best)) { best = t; bestD = d; }
    });
    return { delta: bestD, z: null, n_w: w[1], n_b: b[1], type: best };
  }
  var fbt = spec.kind === 'fb' ? stPrimaryFb(baseRec) : null;
  var vb = stMetricValue(spec, baseRec, fbt), vw = stMetricValue(spec, windowRec, fbt);
  if (vb[0] === null || vw[0] === null || vb[1] < lo || vw[1] < lo / 2) return null;
  if (spec.kind === 'avg') return { delta: vw[0] - vb[0], z: null, n_w: vw[1], n_b: vb[1] };
  var inv = 1 / vw[1] + 1 / vb[1], se;
  if (spec.kind === 'rate') {
    se = Math.sqrt(vb[0] * (1 - vb[0]) * inv);
  } else if (spec.kind === 'q90') {
    var evs = baseRec.evs || [];
    se = ST_Q90_SPREAD_MULT * (stQuantile(evs, 0.95) - stQuantile(evs, 0.85)) * Math.sqrt(inv);
  } else {
    se = vb[2] * Math.sqrt(inv);
  }
  if (!se) return null;
  var d = vw[0] - vb[0];
  return { delta: d, z: d / se, n_w: vw[1], n_b: vb[1] };
}

// 1 (better), -1 (worse), 0 (no flag); direction-neutral metrics return the sign of the change.
function stFlag(name, ch, cut) {
  var spec = ST_METRICS[name];
  if (!ch) return 0;
  if (spec.kind === 'mix' || spec.kind === 'mixgood') return ch.delta >= cut.min ? 1 : 0;
  if ((ch.z !== null && ch.z !== undefined && Math.abs(ch.z) < cut.z) || Math.abs(ch.delta) < cut.min) return 0;
  var s = ch.delta > 0 ? 1 : -1;
  return spec.better === -1 ? -s : s;
}

// ── Record arithmetic ───────────────────────────────────────────────────────
function stAddVec_(a, b) { return a.map(function (x, i) { return x + b[i]; }); }

// Sum two records of the same role (any argument may be null).
function stAdd(a, b) {
  if (!a) return b ? JSON.parse(JSON.stringify(b)) : null;
  if (!b) return JSON.parse(JSON.stringify(a));
  var out = { v: stAddVec_(a.v, b.v) };
  if (a.evs || b.evs) out.evs = (a.evs || []).concat(b.evs || []);
  if (a.fb || b.fb) {
    out.fb = JSON.parse(JSON.stringify(a.fb || {}));
    Object.keys(b.fb || {}).forEach(function (t) { out.fb[t] = out.fb[t] ? stAddVec_(out.fb[t], b.fb[t]) : b.fb[t].slice(); });
    out.mix = JSON.parse(JSON.stringify(a.mix || {}));
    Object.keys(b.mix || {}).forEach(function (t) { out.mix[t] = (out.mix[t] || 0) + b.mix[t]; });
    out.pt = JSON.parse(JSON.stringify(a.pt || {}));
    Object.keys(b.pt || {}).forEach(function (t) { out.pt[t] = out.pt[t] ? stAddVec_(out.pt[t], b.pt[t]) : b.pt[t].slice(); });
  }
  return out;
}
var stBaseline = stAdd;   // prior-season record + this season before the window

// season-to-date minus the window = this season before the window (role 'H' or 'P').
function stSubtract(season, win, role) {
  if (!win) return JSON.parse(JSON.stringify(season));
  var out = { v: season.v.map(function (x, i) { return x - win.v[i]; }) };
  if (role === 'H') {
    var drop = {};
    (win.evs || []).forEach(function (x) { drop[x] = (drop[x] || 0) + 1; });
    out.evs = (season.evs || []).filter(function (x) {
      if (drop[x]) { drop[x]--; return false; }
      return true;
    });
  } else if (role === 'P') {
    out.fb = {};
    Object.keys(season.fb || {}).forEach(function (t) {
      var w = (win.fb || {})[t];
      var vec = w ? season.fb[t].map(function (x, i) { return x - w[i]; }) : season.fb[t].slice();
      if (vec[0] > 0) out.fb[t] = vec;
    });
    out.mix = {};
    Object.keys(season.mix || {}).forEach(function (t) {
      var c = season.mix[t] - ((win.mix || {})[t] || 0);
      if (c > 0) out.mix[t] = c;
    });
    out.pt = {};
    Object.keys(season.pt || {}).forEach(function (t) {
      var w = (win.pt || {})[t];
      var vec = w ? season.pt[t].map(function (x, i) { return x - w[i]; }) : season.pt[t].slice();
      if (vec[0] > 0) out.pt[t] = vec;
    });
  }
  return out;
}

// Sum the day files' records into {hitters, pitchers}.
function stSumDays(dayRecs) {
  var out = { hitters: {}, pitchers: {} };
  dayRecs.forEach(function (d) {
    ['hitters', 'pitchers'].forEach(function (g) {
      Object.keys(d[g] || {}).forEach(function (id) { out[g][id] = stAdd(out[g][id], d[g][id]); });
    });
  });
  return out;
}

// ── The board: flags per player, badge text, Risers / Fallers ───────────────
var ST_LABELS = {
  h_ev: ['avg EV', 'mph'], h_ev90: ['EV90', 'mph'], h_la: ['launch angle', '°'], h_hard_pct: ['hard-hit%', 'pts'],
  h_barrel_pct: ['barrel%', 'pts'], h_sweet_pct: ['sweet-spot%', 'pts'], h_pulled_air_pct: ['pulled-air%', 'pts'], h_air_ev: ['fly-ball EV', 'mph'],
  h_chase_pct: ['chase%', 'pts'], h_whiff_pct: ['whiff%', 'pts'], h_zcontact_pct: ['zone contact%', 'pts'],
  p_fb_speed: ['velo', 'mph'], p_fb_speed7: ['velo (7d)', 'mph'], p_fb_spin: ['FB spin', 'rpm'], p_fb_ivb: ['FB rise', 'in'], p_fb_ext: ['extension', 'ft'],
  p_whiff_pct: ['whiff%', 'pts'], p_csw_pct: ['CSW%', 'pts'], p_zone_pct: ['zone%', 'pts'], p_chase_pct: ['chase%', 'pts'],
  p_mix_shift: ['pitch mix', 'pts'], p2_spin: ['spin', 'rpm'], p_mix_gain_good: ['more', 'pts'], b_bat_speed: ['bat speed', 'mph'], b_swing_length: ['swing length', 'ft'],
  b_hard_swing_pct: ['hard-swing%', 'pts'], b_squared_up_pct: ['squared-up%', 'pts'], b_blast_pct: ['blast%', 'pts'],
  a_attack_angle: ['attack angle', '°'], a_attack_direction: ['attack direction', '°'], a_swing_tilt: ['swing tilt', '°'],
  a_ideal_aa_pct: ['ideal attack angle%', 'pts'], s_foot_sep: ['foot separation', 'in'], s_stance_angle: ['stance angle', '°'],
  s_depth: ['depth in box', 'in'], s_off_plate: ['distance off plate', 'in']
};
var ST_SAVANT_KEY = { B: 'bat', A: 'swing', S: 'stance' };
var ST_RESULTS_OPS = 0.050, ST_RESULTS_ERA = 1.00;   // "results up" in the same window (watch signals need it)

function stSigned_(x, d) { return (x >= 0 ? '+' : '-') + Math.abs(x).toFixed(d); }

function stBadgeText(flag, cal) {
  if (flag.text && flag.tier === 'early') return flag.text;
  var lab = ST_LABELS[flag.metric] || [flag.metric, ''];
  var unit = lab[1], kind = ST_METRICS[flag.metric].kind;
  var x = (kind === 'rate' || kind === 'mix' || kind === 'mixgood') ? flag.delta * 100 : flag.delta;
  var num = stSigned_(x, unit === 'rpm' ? 0 : 1) + (unit === '°' ? '°' : ' ' + unit);
  var tp = flag.type || '?', what;
  if (flag.metric === 'p_mix_shift') what = lab[0] + ': ' + tp + ' ' + num;
  else if (flag.metric === 'p2_spin') what = tp + ' spin ' + num;                       // "SL spin +120 rpm"
  else if (flag.metric === 'p_mix_gain_good') what = 'throwing more ' + tp + ' (a whiff pitch) ' + num;
  else what = lab[0] + ' ' + num;
  if (flag.tier === 'watch') return (flag.dir > 0 ? '△ ' : '▽ ') + what + ' (untested)';
  var real = cal ? 'real ' + Math.round(100 * cal.real_pct) + '% vs ' + Math.round(100 * cal.base_pct) + '%' : '';
  if (flag.tier === 'weak') return (flag.dir > 0 ? '▴ ' : '▾ ') + what + ' (weak' + (real ? ': ' + real : '') + ')';
  var tail = real ? ' (' + real + ')' : '';
  return (flag.dir > 0 ? '▲ ' : '▼ ') + what + tail;
}

function stOutcome_(role, rec) {
  if (!rec) return null;
  if (role === 'H') {
    var v = {}; ST_H_FIELDS.forEach(function (f, i) { v[f] = rec.v[i]; });
    var d = v.ab + v.bb + v.hbp + v.sf;
    if (!d || !v.ab) return null;
    return { n: v.pa, val: (v.h + v.bb + v.hbp) / d + (v.h + v.d2 + 2 * v.d3 + 3 * v.hr) / v.ab };
  }
  var p = {}; ST_P_FIELDS.forEach(function (f, i) { p[f] = rec.v[i]; });
  return p.outs ? { n: p.outs, val: 27 * p.er / p.outs } : null;
}

// +1 results up, -1 down, 0 neither, comparing a window with the player's baseline (OPS, or ERA for pitchers).
function stResults_(role, w, base) {
  var a = stOutcome_(role, w), b = stOutcome_(role, base);
  if (!a || !b || a.n < (role === 'H' ? 40 : 30)) return 0;
  if (role === 'H') return a.val >= b.val + ST_RESULTS_OPS ? 1 : (a.val <= b.val - ST_RESULTS_OPS ? -1 : 0);
  return a.val <= b.val - ST_RESULTS_ERA ? 1 : (a.val >= b.val + ST_RESULTS_ERA ? -1 : 0);
}

// input: {asof, baseline, season, days: [day files], savant (optional)}; calib / early: the data/ JSON files.
// Returns {id: {id, role: 'H'|'P', name, results, resultsUp, flags: [{tier, metric, dir, delta, win, edge, text}]}}.
function stComputeFlags(input, calib, early) {
  var cal = (calib && calib.metrics) || {}, eve = stShift_(input.asof, -1);
  var base0 = input.baseline || {}, season = input.season || {}, sav = input.savant || null;
  var names = stNames_(input);
  var recs = {};   // recs[win][role][id] = {w, base}
  [7, 14, 30].forEach(function (win) {
    var start = stShift_(input.asof, -win);
    var W = stSumDays((input.days || []).filter(function (d) { return d.date >= start && d.date <= eve; }));
    recs[win] = { H: {}, P: {}, B: {}, A: {}, S: {} };
    [['hitters', 'H'], ['pitchers', 'P']].forEach(function (gr) {
      Object.keys(W[gr[0]]).forEach(function (id) {
        var sz = (season[gr[0]] || {})[id];
        var before = sz ? stSubtract(sz, W[gr[0]][id], gr[1]) : null;
        recs[win][gr[1]][id] = { w: W[gr[0]][id], base: stBaseline(((base0[gr[0]] || {})[id]) || null, before) };
      });
    });
    if (sav && sav.windows && sav.windows[win]) {
      ['B', 'A', 'S'].forEach(function (role) {
        var key = ST_SAVANT_KEY[role], ws = sav.windows[win][key] || {}, bs = (sav.before[win] || {})[key] || {};
        var prior = ((base0.savant || {})[key]) || {};
        Object.keys(ws).forEach(function (id) {
          recs[win][role][id] = { w: ws[id], base: stBaseline(prior[id] || null, bs[id] || null), prior: prior[id], before: bs[id] };
        });
      });
    }
  });
  var out = {};
  function player(id, role) {
    var r = role === 'P' ? 'P' : 'H';
    if (!out[id]) {
      var g = recs[30][r][id];
      var res = g ? stResults_(r, g.w, g.base) : 0;
      out[id] = { id: id, role: r, name: names[id] || '', results: res, resultsUp: res === 1, flags: [] };
    }
    return out[id];
  }
  function add(id, role, f, c) {
    f.text = stBadgeText(f, c);
    player(id, role).flags.push(f);
  }
  var ev90Up = {};
  Object.keys(cal).forEach(function (name) {
    ['up', 'down'].forEach(function (dk) {
      var c = cal[name][dk];
      if (!c || !recs[c.win] || !ST_METRICS[name]) return;
      var spec = ST_METRICS[name], want = dk === 'up' ? 1 : -1;
      // weak = right direction in the fit seasons, short of the holdout bar; swing path / stance
      // (roles A, S) go through the untested rule below instead. drop / superseded never show.
      var tier = c.verdict === 'tested' ? 'tested'
        : (c.verdict === 'weak' && spec.role !== 'A' && spec.role !== 'S' ? 'weak' : null);
      if (!tier) return;
      var group = recs[c.win][spec.role] || {};
      Object.keys(group).forEach(function (id) {
        var ch = stChange(name, group[id].w, group[id].base);
        if (stFlag(name, ch, c.cut) !== want) return;
        if (tier === 'tested' && name === 'h_ev90' && want === 1) ev90Up[id] = true;
        add(id, spec.role, { tier: tier, metric: name, dir: c.expect, delta: ch.delta, type: ch.type || null,
          win: c.win, edge: c.real_pct - c.base_pct }, c);
      });
    });
  });
  var sig = (early && early.signals) || {};
  var sr = sig.stance_return, eps = sig.ev90_plus_stance;
  [14, 30].forEach(function (win) {
    var group = recs[win].S || {};
    Object.keys(group).forEach(function (id) {
      var g = group[id], spec = ST_METRICS.s_stance_angle;
      if (sr && g.prior && g.before) {
        var P = stMetricValue(spec, g.prior), B = stMetricValue(spec, g.before), Wv = stMetricValue(spec, g.w);
        var rule = sr.rule;
        if (P[1] >= rule.min_swings_prior_and_before && B[1] >= rule.min_swings_prior_and_before && Wv[1] >= rule.min_swings_window) {
          var away = Math.abs(B[0] - P[0]), back = Math.abs(Wv[0] - P[0]);
          var has = out[id] && out[id].flags.some(function (f) { return f.metric === 'stance_return'; });
          if (!has && away >= rule.away_min && back <= away - rule.back_min) {
            add(id, 'S', { tier: 'early', metric: 'stance_return', dir: 1, delta: Wv[0] - B[0], win: win,
              edge: (sr.improved_pct - sr.ctrl_improved_pct) / 100,
              text: '↺ stance back toward last year\'s (early: +' + sr.lift_ops.toFixed(3).slice(1) + ' OPS, ' + sr.improved_pct + '% improve)' }, null);
          }
        }
      }
    });
  });
  if (eps) {
    Object.keys(ev90Up).forEach(function (id) {
      var changed = ['s_stance_angle', 's_foot_sep'].some(function (m) {
        var g = (recs[30].S || {})[id];
        var ch = g ? stChange(m, g.w, g.base) : null;
        if (!ch || !cal[m]) return false;
        var c = cal[m][ch.delta > 0 ? 'up' : 'down'];
        return !!(c && c.cut && Math.abs(ch.delta) >= c.cut.min);
      });
      if (changed) {
        add(id, 'S', { tier: 'early', metric: 'ev90_plus_stance', dir: 1, delta: 0, win: 30,
          edge: (eps.improved_pct - eps.ctrl_improved_pct) / 100,
          text: '★ EV90 up with a stance change (early: +' + eps.lift_ops.toFixed(3).slice(1) + ' OPS, ' + eps.improved_pct + '% improve)' }, null);
      }
    });
  }
  // Watch: swing-path / stance changes past their calibrated size, only alongside results moving the same way.
  ['A', 'S'].forEach(function (role) {
    var group = recs[30][role] || {};
    Object.keys(group).forEach(function (id) {
      var hr = recs[30].H[id];
      var res = hr ? stResults_('H', hr.w, hr.base) : 0;
      if (!res) return;
      Object.keys(ST_METRICS).forEach(function (name) {
        if (ST_METRICS[name].role !== role || !cal[name]) return;
        var ch = stChange(name, group[id].w, group[id].base);
        if (!ch) return;
        var c = cal[name][ch.delta > 0 ? 'up' : 'down'];
        if (!c || !c.cut || c.verdict === 'tested' || Math.abs(ch.delta) < c.cut.min) return;
        add(id, role, { tier: 'watch', metric: name, dir: res, delta: ch.delta, win: 30, edge: 0 }, null);
      });
    });
  });
  // A 7-day velo flag is the early read of the same thing: drop it when the 30-day one fires the same way.
  Object.keys(out).forEach(function (id) {
    var fl = out[id].flags;
    out[id].flags = fl.filter(function (f) {
      return f.metric !== 'p_fb_speed7' ||
        !fl.some(function (g) { return g.metric === 'p_fb_speed' && g.dir === f.dir; });
    });
  });
  return out;
}

function stShift_(date, days) {
  var d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

var ST_TIER_RANK = { tested: 0, early: 1, weak: 2, watch: 3 };
var ST_MAX_WATCH = 2;   // weak and untested badges shown per player (each)

// Risers (dir 1) or fallers (dir -1). filter: 'FA' | 'ROSTERED' | 'ALL'; ownerOf(name) -> team or ''.
// Players whose skills AND results moved the same way come first, then by tier and edge.
// showWeak: include the weaker signals (weak + untested); off by default.
// ── Luck gap: season-to-date results vs what the skill inputs imply (data/statcast_luck.json) ──
// trends_hyp.py fits the expected-OPS / ERA model on 2021-24 and publishes only signals that tested.
var ST_LUCK_FEATURES = {
  H: ['bb_rate', 'bip_rate', 'hard_pct', 'barrel_pct', 'sweet_pct', 'avg_ev', 'whiff_pct', 'chase_pct', 'ev90'],
  P: ['k_rate', 'bb_rate', 'hard_allowed', 'barrels_allowed', 'whiff_pct', 'csw_pct'] };

// Mirrors psmodel/trends.py luck_features exactly (order = ST_LUCK_FEATURES[role]); null if unmeasurable.
function stLuckFeatures(role, rec) {
  if (!rec) return null;
  var v = {};
  if (role === 'H') {
    ST_H_FIELDS.forEach(function (f, i) { v[f] = rec.v[i]; });
    if (!v.pa || !v.bbe || !v.swings) return null;
    var evs = rec.evs || [];
    return [(v.bb + v.hbp) / v.pa, v.bbe / v.pa, v.hard / v.bbe, v.barrels / v.bbe, v.sweet / v.bbe,
      v.ev_sum / v.bbe, v.whiffs / v.swings, v.ooz ? v.chases / v.ooz : 0,
      evs.length ? stQuantile(evs, 0.9) : v.ev_sum / v.bbe];
  }
  ST_P_FIELDS.forEach(function (f, i) { v[f] = rec.v[i]; });
  if (!v.bf || !v.bip_a || !v.pitches || !v.swings) return null;
  return [v.k / v.bf, (v.bb + v.hbp) / v.bf, v.hard_a / v.bip_a, v.barrels_a / v.bip_a,
    v.whiffs / v.swings, (v.called + v.whiffs) / v.pitches];
}

function stNames_(input) {
  var names = {};
  [((input.baseline || {}).names) || {}].concat((input.days || []).map(function (d) { return d.names || {}; }))
    .forEach(function (m) { Object.keys(m).forEach(function (id) { names[id] = m[id]; }); });
  return names;
}

function stLuckText(role, kind, actual, expected, sig) {
  var f = role === 'H' ? function (x) { return x.toFixed(3).replace(/^0/, ''); } : function (x) { return x.toFixed(2); };
  return (kind === 'buy' ? '⇧ buy low: ' : '⇩ sell high: ') + (role === 'H' ? 'OPS ' : 'ERA ') + f(actual) +
    ', skills say ' + f(expected) + ' (real ' + Math.round(100 * sig.real_pct) + '% vs ' + Math.round(100 * sig.base_pct) + '%)';
}

// [{id, role, name, kind: 'buy'|'sell', actual, expected, gap, score, text}] from the season-to-date file.
function stLuckFlags(input, luck) {
  var out = [];
  if (!luck || !luck.roles) return out;
  var names = stNames_(input), season = input.season || {};
  [['hitters', 'H'], ['pitchers', 'P']].forEach(function (gr) {
    var role = gr[1], m = luck.roles[role];
    if (!m || !m.signals) return;
    var recs = season[gr[0]] || {}, buy = m.signals.unlucky_buy, sell = m.signals.lucky_sell;
    Object.keys(recs).forEach(function (id) {
      var o = stOutcome_(role, recs[id]);
      if (!o || o.n < ((luck.min || {})[role] || 0)) return;
      var x = stLuckFeatures(role, recs[id]);
      if (!x) return;
      var exp = m.beta[0];
      x.forEach(function (xi, i) { exp += m.beta[i + 1] * xi; });
      var good = role === 'H' ? o.val - exp : exp - o.val;      // > 0: results beat the skills
      var kind = null, sig = null;
      if (buy && good <= -buy.cut) { kind = 'buy'; sig = buy; }
      else if (sell && good >= sell.cut) { kind = 'sell'; sig = sell; }
      if (!kind) return;
      out.push({ id: id, role: role, name: names[id] || '', kind: kind, actual: o.val, expected: exp,
        gap: Math.abs(good), score: Math.abs(good) / sig.cut, text: stLuckText(role, kind, o.val, exp, sig) });
    });
  });
  return out;
}

// Buy-low or sell-high rows for the board: owner filter (FA | ROSTERED | ALL), furthest past the cut first.
function stLuckView(flags, ownerOf, filter, kind) {
  return (flags || []).filter(function (f) { return f.kind === kind; }).map(function (f) {
    return { id: f.id, name: f.name, role: f.role, owner: ownerOf(f.name) || '', score: f.score, badges: [f.text] };
  }).filter(function (r) {
    return !(filter === 'FA' && r.owner) && !(filter === 'ROSTERED' && !r.owner);
  }).sort(function (a, b) { return b.score - a.score; });
}

function stRisersView(flagsById, ownerOf, filter, dir, showWeak) {
  var rows = [];
  Object.keys(flagsById).forEach(function (id) {
    var p = flagsById[id];
    var fl = p.flags.filter(function (f) { return f.dir === dir && (showWeak || ST_TIER_RANK[f.tier] <= 1); });
    if (!fl.length) return;
    var owner = ownerOf(p.name) || '';
    if (filter === 'FA' && owner) return;
    if (filter === 'ROSTERED' && !owner) return;
    var back = fl.some(function (f) { return f.metric === 'stance_return'; });
    fl = fl.filter(function (f) { return !(back && f.tier === 'watch' && f.metric === 's_stance_angle'); });
    fl.sort(function (a, b) { return ST_TIER_RANK[a.tier] - ST_TIER_RANK[b.tier] || b.edge - a.edge; });
    var nLow = { weak: 0, watch: 0 };
    fl = fl.filter(function (f) { return nLow[f.tier] === undefined || ++nLow[f.tier] <= ST_MAX_WATCH; });
    var results = p.results !== undefined ? p.results : (p.resultsUp ? 1 : 0);
    rows.push({ id: p.id, name: p.name, role: p.role, owner: owner, bothMoved: results === dir && ST_TIER_RANK[fl[0].tier] <= 1,
      tier: fl[0].tier, edge: fl[0].edge, flags: fl, badges: fl.map(function (f) { return f.text; }) });
  });
  rows.sort(function (a, b) {
    return (b.bothMoved - a.bothMoved) || (ST_TIER_RANK[a.tier] - ST_TIER_RANK[b.tier]) || (b.edge - a.edge);
  });
  return rows;
}
