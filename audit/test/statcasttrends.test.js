const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { loadEngine } = require('../lib/engine');

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'statcast_parity.json'), 'utf8'));

function withTrends() {
  const e = loadEngine();
  e.get(fs.readFileSync(path.join(__dirname, '..', '..', 'statcasttrends.js'), 'utf8'));
  return e;
}
const close = (a, b, tol) => (a === null && b === null) || Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

test('statcasttrends: field lists and metric specs match Python', () => {
  const e = withTrends();
  const js = JSON.parse(JSON.stringify(e.get('({H: ST_H_FIELDS, P: ST_P_FIELDS, FB: ST_FB_FIELDS, B: ST_B_FIELDS, A: ST_A_FIELDS, S: ST_S_FIELDS})')));
  assert.strictEqual(JSON.stringify(js), JSON.stringify(FX.fields));
  const metrics = JSON.parse(JSON.stringify(e.get('ST_METRICS')));
  assert.strictEqual(JSON.stringify(Object.keys(metrics).sort()), JSON.stringify(Object.keys(FX.metrics).sort()));
  for (const k of Object.keys(FX.metrics)) {
    assert.strictEqual(JSON.stringify(metrics[k], Object.keys(FX.metrics[k]).sort()),
      JSON.stringify(FX.metrics[k], Object.keys(FX.metrics[k]).sort()), k);
  }
});

test('statcasttrends parity: change and flag match Python on real replay players', () => {
  const e = withTrends();
  let checked = 0;
  for (const c of FX.cases) {
    const ch = JSON.parse(JSON.stringify(e.call('stChange', c.metric, c.w, c.b)));
    const label = `${c.metric} ${c.pid}`;
    if (c.change === null) { assert.strictEqual(ch, null, label); continue; }
    assert.ok(ch, label + ' missing');
    assert.ok(close(ch.delta, c.change.delta, 1e-9), `${label} delta ${ch.delta} vs ${c.change.delta}`);
    assert.ok(close(ch.z, c.change.z, 1e-9), `${label} z ${ch.z} vs ${c.change.z}`);
    assert.strictEqual(ch.n_w, c.change.n_w, label);
    if (c.change.type) assert.strictEqual(ch.type, c.change.type, label);
    for (const d of Object.keys(c.flags)) {
      assert.strictEqual(e.call('stFlag', c.metric, ch, c.flags[d].cut), c.flags[d].flag, `${label} flag ${d}`);
    }
    checked++;
  }
  assert.ok(checked > 100, 'too few measurable cases: ' + checked);
});

test('statcasttrends: season minus window equals the before-window sums', () => {
  const e = withTrends();
  for (const [key, role] of [['subtract', 'H'], ['subtract_p', 'P']]) {
    const s = FX[key];
    const got = JSON.parse(JSON.stringify(e.call('stSubtract', s.season, s.window, role)));
    got.v.forEach((x, i) => assert.ok(close(x, s.before.v[i], 1e-9), `${role} v[${i}] ${x} vs ${s.before.v[i]}`));
    if (role === 'H') {
      assert.deepStrictEqual(got.evs.slice().sort((a, b) => a - b), s.before.evs.slice().sort((a, b) => a - b));
    } else {
      assert.strictEqual(JSON.stringify(got.mix, Object.keys(s.before.mix).sort()), JSON.stringify(s.before.mix, Object.keys(s.before.mix).sort()));
    }
  }
});

// ── Task 9: flags for the board and the Risers / Fallers view ─────────────────
const DATA = path.join(__dirname, '..', '..', 'data');
const readData = f => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
function replayInput() {
  const man = readData('statcast_replay/manifest.json');
  return {
    asof: man.asof,
    baseline: readData('statcast_replay/baseline_2026.json'),
    season: readData('statcast_replay/season_2026.json'),
    days: man.days.map(d => readData(`statcast_replay/days/${d}.json`)),
    savant: readData('statcast_replay/savant_2026.json'),
  };
}

test('statcasttrends: replay of 2026-07-15 produces tested, early and watch flags with names', () => {
  const e = withTrends();
  const out = plainJs(e.call('stComputeFlags', replayInput(), readData('statcast_calibration.json'), readData('statcast_early.json')));
  const players = Object.values(out);
  const tiers = new Set(players.flatMap(p => p.flags.map(f => f.tier)));
  assert.ok(players.length > 20, 'flagged players: ' + players.length);
  assert.ok(tiers.has('tested'), 'no tested flags');
  assert.ok(players.every(p => p.name), 'a flagged player has no name');
  for (const p of players) for (const f of p.flags) {
    assert.ok(['tested', 'early', 'weak', 'watch'].includes(f.tier));
    assert.ok(typeof f.text === 'string' && f.text.length > 3);
  }
});

function plainJs(x) { return JSON.parse(JSON.stringify(x)); }
const fakeFlags = {
  1: { id: '1', role: 'H', name: 'Free Agent Riser', resultsUp: false, flags: [{ tier: 'tested', dir: 1, edge: 0.12, text: '▲ EV90 +3.0 (real 60% vs 48%)' }] },
  2: { id: '2', role: 'H', name: 'Rostered Riser', resultsUp: true, flags: [{ tier: 'tested', dir: 1, edge: 0.05, text: '▲ EV90 +3.0 (real 60% vs 48%)' }] },
  3: { id: '3', role: 'H', name: 'Both Up', resultsUp: true, flags: [{ tier: 'tested', dir: 1, edge: 0.02, text: '▲ bat speed +1.5 (real 52% vs 48%)' }] },
  4: { id: '4', role: 'H', name: 'Watch Only', resultsUp: true, flags: [{ tier: 'watch', dir: 1, edge: 0, text: '△ attack angle +4.0 (untested)' }] },
};
const owner = name => (name === 'Rostered Riser' ? 'Some Team' : '');

test('risers view filters free agents', () => {
  const e = withTrends();
  const rows = plainJs(e.call('stRisersView', fakeFlags, owner, 'FA', 1));
  assert.ok(rows.every(r => r.name !== 'Rostered Riser'));
  assert.ok(rows.some(r => r.name === 'Free Agent Riser'));
});

test('skills-and-results-up sorts first', () => {
  const e = withTrends();
  const rows = plainJs(e.call('stRisersView', fakeFlags, owner, 'ALL', 1, true));
  assert.strictEqual(rows[0].name, 'Rostered Riser');       // results up + best tested edge
  assert.strictEqual(rows[1].name, 'Both Up');
  assert.strictEqual(rows[rows.length - 1].name, 'Watch Only');
});

test('watch badge says untested', () => {
  const e = withTrends();
  const txt = e.call('stBadgeText', { tier: 'watch', metric: 'a_attack_angle', dir: 1, delta: 4.04, win: 14 }, null);
  assert.ok(/untested/.test(txt), txt);
  const tested = e.call('stBadgeText', { tier: 'tested', metric: 'h_ev90', dir: 1, delta: 3.04, win: 30 }, { real_pct: 0.6, base_pct: 0.48 });
  assert.strictEqual(tested, '▲ EV90 +3.0 mph (real 60% vs 48%)');
});

test('risers view shows at most 2 watch badges and no stance watch beside stance return', () => {
  const e = withTrends();
  const w = m => ({ tier: 'watch', metric: m, dir: 1, edge: 0, text: '△ ' + m });
  const flags = { 9: { id: '9', role: 'H', name: 'Tinkerer', results: 1, flags: [
    { tier: 'early', metric: 'stance_return', dir: 1, edge: 0.16, text: '↺ back' },
    w('s_stance_angle'), w('a_attack_angle'), w('a_swing_tilt'), w('s_foot_sep')] } };
  const row = plainJs(e.call('stRisersView', flags, () => '', 'ALL', 1, true))[0];
  assert.deepStrictEqual(row.badges, ['↺ back', '△ a_attack_angle', '△ a_swing_tilt']);
});

test('pitcher badges: secondary spin and good-pitch mix gain read naturally', () => {
  const e = withTrends();
  assert.strictEqual(e.call('stBadgeText', { tier: 'tested', metric: 'p2_spin', dir: 1, delta: 121.6, type: 'SL', win: 30 },
    { real_pct: 0.48, base_pct: 0.42 }), '▲ SL spin +122 rpm (real 48% vs 42%)');
  assert.strictEqual(e.call('stBadgeText', { tier: 'tested', metric: 'p_mix_gain_good', dir: 1, delta: 0.183, type: 'ST', win: 14 },
    { real_pct: 0.46, base_pct: 0.44 }), '▲ throwing more ST (a whiff pitch) +18.3 pts (real 46% vs 44%)');
});


test('weaker signals (weak + untested) are hidden unless the toggle is on', () => {
  const e = withTrends();
  const flags = {
    1: { id: '1', role: 'P', name: 'Tested Arm', results: 0, flags: [{ tier: 'tested', dir: 1, edge: 0.1, text: '▲ velo' }] },
    2: { id: '2', role: 'P', name: 'Weak Arm', results: 0, flags: [{ tier: 'weak', dir: 1, edge: 0.06, text: '▴ SL spin' }] },
    3: { id: '3', role: 'H', name: 'Watch Bat', results: 1, flags: [{ tier: 'watch', dir: 1, edge: 0, text: '△ tilt' }] },
  };
  const off = plainJs(e.call('stRisersView', flags, () => '', 'ALL', 1)).map(r => r.name);
  assert.deepStrictEqual(off, ['Tested Arm']);
  const on = plainJs(e.call('stRisersView', flags, () => '', 'ALL', 1, true)).map(r => r.name);
  assert.deepStrictEqual(on, ['Tested Arm', 'Weak Arm', 'Watch Bat']);   // tested, then weak, then untested
});

test('weak badge names its evidence', () => {
  const e = withTrends();
  const txt = e.call('stBadgeText', { tier: 'weak', metric: 'p2_spin', dir: 1, delta: 121.6, type: 'SL', win: 30 },
    { real_pct: 0.484, base_pct: 0.418 });
  assert.strictEqual(txt, '▴ SL spin +122 rpm (weak: real 48% vs 42%)');
});

// ── Luck gap (buy low / sell high) ──
const LUCK_FX = path.join(__dirname, 'fixtures', 'statcast_luck_parity.json');

test('luck features match Python on real replay players', () => {
  const e = withTrends();
  const fx = JSON.parse(fs.readFileSync(LUCK_FX, 'utf8'));
  assert.strictEqual(JSON.stringify(plainJs(e.get('ST_LUCK_FEATURES'))), JSON.stringify(fx.names));
  assert.ok(fx.cases.length >= 20);
  for (const c of fx.cases) {
    const js = plainJs(e.call('stLuckFeatures', c.role, c.rec));
    assert.strictEqual(js === null, c.x === null, c.id);
    if (js) js.forEach((x, i) => assert.ok(close(x, c.x[i], 1e-9), `${c.id} ${i}`));
  }
});

function luckModel(e) {
  const nH = plainJs(e.get('ST_LUCK_FEATURES')).H.length, nP = plainJs(e.get('ST_LUCK_FEATURES')).P.length;
  const sig = (buy, sell) => ({ unlucky_buy: { cut: buy, expect: 1, real_pct: 0.79, base_pct: 0.76 },
                                lucky_sell: { cut: sell, expect: -1, real_pct: 0.93, base_pct: 0.80 } });
  return { min: { H: 100, P: 90 }, roles: {
    H: { beta: [0.7].concat(Array(nH).fill(0)), signals: sig(0.12, 0.10) },
    P: { beta: [4.0].concat(Array(nP).fill(0)), signals: sig(2.0, 1.0) } } };
}
function hitter(e, ab, h, hr, pa) {
  const F = plainJs(e.get('ST_H_FIELDS')), val = { pa: pa || ab + 20, ab: ab, h: h, hr: hr, bb: 20, bbe: ab - 40, swings: 300,
    whiffs: 60, ooz: 200, chases: 50, hard: 50, barrels: 10, sweet: 40, ev_sum: (ab - 40) * 89 };
  return { v: F.map(f => val[f] || 0), evs: [100, 95, 90] };
}

test('luck view: results far below skills = buy low, far above = sell high, small samples skipped', () => {
  const e = withTrends();
  const input = { season: { hitters: { 1: hitter(e, 180, 30, 2), 2: hitter(e, 180, 60, 15), 3: hitter(e, 180, 45, 6),
                                       4: hitter(e, 60, 5, 0, 80) }, pitchers: {} },
                  baseline: { names: { 1: 'Cold Guy', 2: 'Hot Guy', 3: 'Fine Guy', 4: 'Tiny Sample' } }, days: [] };
  const fl = plainJs(e.call('stLuckFlags', input, luckModel(e)));
  const by = Object.fromEntries(fl.map(f => [f.name, f]));
  assert.strictEqual(by['Cold Guy'].kind, 'buy');
  assert.strictEqual(by['Hot Guy'].kind, 'sell');
  assert.ok(!by['Fine Guy'] && !by['Tiny Sample']);
  assert.match(by['Cold Guy'].text, /^⇧ buy low: OPS \.\d{3}, skills say \.700 \(real 79% vs 76%\)$/);
  assert.match(by['Hot Guy'].text, /^⇩ sell high: OPS \.\d{3}, skills say \.700 \(real 93% vs 80%\)$/);
});

test('luck view filters by owner and side, biggest gaps first', () => {
  const e = withTrends();
  // score = gap / cut, so hitters (OPS) and pitchers (ERA) rank on one scale
  const flags = [{ id: '1', role: 'H', name: 'A', kind: 'buy', gap: 0.15, score: 1.25, text: 'a' },
                 { id: '2', role: 'P', name: 'B', kind: 'buy', gap: 3.0, score: 1.5, text: 'b' },
                 { id: '3', role: 'H', name: 'C', kind: 'buy', gap: 0.30, score: 2.5, text: 'c' },
                 { id: '4', role: 'H', name: 'D', kind: 'sell', gap: 0.20, score: 2.0, text: 'd' }];
  const owner = n => (n === 'C' ? 'Team X' : '');
  const fa = plainJs(e.call('stLuckView', flags, owner, 'FA', 'buy')).map(r => r.name);
  assert.deepStrictEqual(fa, ['B', 'A']);
  const all = plainJs(e.call('stLuckView', flags, owner, 'ALL', 'buy')).map(r => r.name);
  assert.ok(all.includes('C') && !all.includes('D'));
});

test('fly-ball EV badge reads naturally', () => {
  const e = withTrends();
  const txt = e.call('stBadgeText', { tier: 'tested', metric: 'h_air_ev', dir: 1, delta: 2.14, win: 30 },
    { real_pct: 0.58, base_pct: 0.52 });
  assert.strictEqual(txt, '▲ fly-ball EV +2.1 mph (real 58% vs 52%)');
});

test('7-day velo badge says it is a 7-day read', () => {
  const e = withTrends();
  const txt = e.call('stBadgeText', { tier: 'tested', metric: 'p_fb_speed7', dir: 1, delta: 1.44, win: 7 },
    { real_pct: 0.59, base_pct: 0.47 });
  assert.strictEqual(txt, '▲ velo (7d) +1.4 mph (real 59% vs 47%)');
});

test('7-day velo flags are computed on 7-day windows and yield to the 30-day velo flag', () => {
  const e = withTrends();
  const c = { verdict: 'tested', expect: 1, cut: { z: 0, min: 0.3 }, real_pct: 0.6, base_pct: 0.5 };
  const cal = { metrics: { p_fb_speed: { up: Object.assign({ win: 30 }, c) },
                           p_fb_speed7: { up: Object.assign({ win: 7 }, c) } } };
  const out = plainJs(e.call('stComputeFlags', replayInput(), cal, null));
  const ps = Object.values(out);
  const has = (p, m) => p.flags.some(f => f.metric === m);
  assert.ok(ps.some(p => has(p, 'p_fb_speed7')), 'no 7-day velo flags');
  assert.ok(ps.some(p => has(p, 'p_fb_speed')), 'no 30-day velo flags');
  assert.ok(!ps.some(p => has(p, 'p_fb_speed') && has(p, 'p_fb_speed7')), 'both velo badges on one player');
  assert.ok(ps.flatMap(p => p.flags).filter(f => f.metric === 'p_fb_speed7').every(f => f.win === 7));
});

test('replay: weak flags come only from weak verdicts, never drop or superseded', () => {
  const e = withTrends();
  const cal = readData('statcast_calibration.json');
  const out = plainJs(e.call('stComputeFlags', replayInput(), cal, readData('statcast_early.json')));
  const weak = Object.values(out).flatMap(p => p.flags.filter(f => f.tier === 'weak'));
  assert.ok(weak.length > 0, 'no weak flags in the replay');
  for (const f of weak) {
    const c = cal.metrics[f.metric][f.dir === 1 ? 'up' : 'down'] || cal.metrics[f.metric].up;
    assert.ok(Object.values(cal.metrics[f.metric]).some(x => x.verdict === 'weak'), f.metric);
  }
});
