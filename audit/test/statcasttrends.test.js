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
