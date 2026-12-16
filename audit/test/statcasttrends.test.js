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
