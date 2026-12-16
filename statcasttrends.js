/* statcasttrends.js — rolling Statcast skill changes for the Hot board.
 * A line-for-line mirror of prospects-model/psmodel/trends.py (records, change, flag);
 * audit/test/statcasttrends.test.js holds the two together on real replay players.
 * Records are counts and sums per player (never averages), so windows just add.
 * Design: docs/superpowers/specs/2026-12-15-statcast-trends-design.md
 */

var ST_H_FIELDS = ['pa', 'ab', 'h', 'd2', 'd3', 'hr', 'bb', 'hbp', 'sf',
  'pitches', 'swings', 'whiffs', 'zone', 'zswings', 'zcontact', 'ooz', 'chases',
  'bbe', 'ev_sum', 'ev_sq', 'la_sum', 'la_sq', 'hard', 'barrels', 'sweet', 'pulled_air'];
var ST_P_FIELDS = ['bf', 'outs', 'er', 'h', 'bb', 'hbp', 'k',
  'pitches', 'swings', 'whiffs', 'called', 'zone', 'ooz', 'chases'];
var ST_FB_FIELDS = ['n', 'speed_sum', 'speed_sq', 'spin_sum', 'spin_sq', 'ivb_sum', 'ivb_sq', 'ext_sum', 'ext_sq'];
var ST_B_FIELDS = ['swings', 'bs_sum', 'sl_sum', 'hard_sw', 'sq_up', 'blast'];
var ST_A_FIELDS = ['sw', 'aa_sum', 'adir_sum', 'tilt_sum', 'ideal_sum'];
var ST_S_FIELDS = ['st_n', 'foot_sum', 'angle_sum', 'depth_sum', 'off_sum'];
var ST_FASTBALLS = ['FF', 'SI', 'FC'];
var ST_Q90_SPREAD_MULT = 3.0;

function stRate_(role, num, den, better, baseMin) {
  return { role: role, kind: 'rate', num: num, den: den, better: better, base_min: baseMin };
}
function stMean_(role, n, s, sq, better) {
  return { role: role, kind: 'mean', n: n, sum: s, sq: sq, better: better, base_min: 50 };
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
  p_fb_speed: stFb_('speed', 1),
  p_fb_spin: stFb_('spin', 1),
  p_fb_ivb: stFb_('ivb', 1),
  p_fb_ext: stFb_('ext', 1),
  p_whiff_pct: stRate_('P', ['whiffs'], 'swings', 1, 100),
  p_csw_pct: stRate_('P', ['called', 'whiffs'], 'pitches', 1, 200),
  p_zone_pct: stRate_('P', ['zone'], 'pitches', 1, 200),
  p_chase_pct: stRate_('P', ['chases'], 'ooz', 1, 100),
  p_mix_shift: { role: 'P', kind: 'mix', better: 0, base_min: 200 },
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

// {delta, z, n_w, n_b[, type]} or null when either sample is too small.
function stChange(name, windowRec, baseRec) {
  var spec = ST_METRICS[name];
  if (!windowRec || !baseRec) return null;
  var lo = spec.base_min;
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
  if (spec.kind === 'mix') return ch.delta >= cut.min ? 1 : 0;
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
