const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { loadEngine } = require('../lib/engine');

function withFinder() {
  const e = loadEngine();
  e.get(fs.readFileSync(path.join(__dirname, '..', '..', 'tradefinder.js'), 'utf8'));
  return e;
}

test('tfCapPlan keeps the best value per salary dollar under the cap and cuts the rest', () => {
  const e = withFinder();
  const P = (name, salary, dynastyValue) => ({ name, fgId: name, salary, _d: dynastyValue });
  const roster = [P('star', 68, 71), P('bargain', 16, 250), P('pricey', 57, 43), P('mid', 44, 34), P('cheap', 5, 20), P('dead', 10, 0)];
  const dm = {}; roster.forEach(p => { dm[p.fgId] = { dynastyValue: p._d }; });
  const plan = e.call('tfCapPlan', roster, dm, 150);
  assert.strictEqual(plan.payroll, 200);
  // order by value/$: bargain 15.6, cheap 4, star 1.04, mid 0.77, pricey 0.75 -> keep bargain, cheap, star (89).
  // $1 must stay free per open spot up to 40: 89 + 37 = 126 is legal, adding mid (133 + 36) is not.
  assert.deepStrictEqual(Object.keys(plan.cut).sort(), ['dead', 'mid', 'pricey']);
  assert.strictEqual(plan.keptPay, 89);
  assert.strictEqual(plan.room, 150 - 89 - 37);
  // A full roster needs no reserve.
  const full = Array.from({ length: 40 }, (_, i) => P('f' + i, 10, 20)); full.forEach(p => { dm[p.fgId] = { dynastyValue: p._d }; });
  const fp = e.call('tfCapPlan', full, dm, 400);
  assert.deepStrictEqual([fp.keptPay, fp.room, Object.keys(fp.cut).length], [400, 0, 0]);
  // Your marks win: keep the pricey one, cut the bargain.
  const mp = e.call('tfCapPlan', roster, dm, 150, { pricey: 'keep', bargain: 'cut' });
  assert.ok(!mp.cut.pricey && mp.cut.bargain);
});

test('salary dumps are offseason-only', () => {
  const e = withFinder();
  e.setDate('2026-06-15');
  const ctx = { offseason: false, rostersByTeam: { a: [], b: [] }, valueMap: {}, dynastyMap: {} };
  assert.strictEqual(e.call('tfDumpCandidates', ctx, 'a', 'b', 'contender', 'fringe').length, 0);
});
