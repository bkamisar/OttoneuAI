// Trade scorecard (tradejudge.js): win odds, long-term, market price and cap room judged separately.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const { loadEngine } = require('../lib/engine');

function engine() {
  const e = loadEngine(); e.setDate('2026-12-25');
  for (const f of ['standingsim.js', 'tradejudge.js']) e.get(fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8'));
  return e;
}
const side = o => Object.assign({ win: { before: [0.20, 0.30], after: [0.20, 0.30] }, long: { give: 0, get: 0 }, market: { give: 0, get: 0 }, overpaid: [] }, o);
const win = (d0, d1) => ({ before: [0.20, 0.30], after: [0.20 + d0, 0.30 + d1] });
const label = (e, s) => e.call('tjVerdict', s).label;

test('verdict: giving up more market value than you get back asks for more, even when saved cap could make it even', () => {
  const e = engine();
  const v = e.call('tjVerdict', side({ win: win(-0.05, 0.0), market: { give: 9, get: 3 }, long: { give: 0, get: 8 } }));
  assert.strictEqual(v.label, 'Ask for more');
  assert.match(v.text, /\$6/);
});

test('verdict: now against later is a trade-off, not a win or a loss', () => {
  const e = engine();
  assert.strictEqual(label(e, side({ win: win(-0.08, -0.05), long: { give: 10, get: 49 }, market: { give: 11, get: 9 } })), 'Trade-off: worse now, better later');
  assert.strictEqual(label(e, side({ win: win(0.08, 0.05), long: { give: 49, get: 10 }, market: { give: 9, get: 9 } })), 'Trade-off: better now, worse later');
});

test('verdict: an overpaid contract is a pass unless he lifts your odds after paying for him', () => {
  const e = engine();
  const s = d => side({ win: win(0.03, d), overpaid: [{ name: 'Paul Skenes', salary: 66, over: 19 }], market: { give: 5, get: 0 } });
  const v = e.call('tjVerdict', s(-0.04));
  assert.strictEqual(v.label, 'Pass: bad contract'); assert.match(v.text, /Paul Skenes/); assert.match(v.text, /\$19/);
  assert.notStrictEqual(label(e, s(0.05)), 'Pass: bad contract');
});

test('verdict: better, worse, even, and cap-dependent', () => {
  const e = engine();
  assert.strictEqual(label(e, side({ win: win(0.05, 0.04) })), 'Good for this team');
  assert.strictEqual(label(e, side({ win: win(-0.05, -0.04) })), 'Pass');
  assert.strictEqual(label(e, side({ win: win(0.005, -0.005) })), 'About even');
  assert.strictEqual(label(e, side({ win: win(-0.05, 0.03) })), 'Depends on spending the cap room');
  assert.strictEqual(label(e, side({ market: { give: 2, get: 12 } })), 'Good for this team');
});

test('spending cap room improves every category by the same standings gain; $0 changes nothing', () => {
  const e = engine();
  e.get('SGP_RATE = { H: 20, P: 20 }');
  const st = { OBP: .33, SLG: .43, HR: 250, R: 900, ERA: 4, WHIP: 1.25, HR9: 1.1, SO: 1400, _ip: 1500, _totPA: 7800, _totAB: 7000 };
  const D = e.call('leagueSGPDenoms', 1), out = e.call('tjSpend', st, 100), lineup = 100 * e.get('CAP_DOLLAR_VALUE');
  for (const c of ['OBP', 'SLG', 'HR', 'R', 'SO']) assert.ok(Math.abs((out[c] - st[c]) / D[c] - lineup / 20 / 8) < 1e-9, c);
  for (const c of ['ERA', 'WHIP', 'HR9']) assert.ok(Math.abs((st[c] - out[c]) / D[c] - lineup / 20 / 8) < 1e-9, c);
  assert.strictEqual(out._ip, 1500);
  assert.strictEqual(e.call('tjSpend', st, 0).HR, 250);
  assert.strictEqual(e.call('tjSpend', st, -50).HR, 250);
});

test('win odds: equal teams are equal, the same roster gives exactly the same odds, a better line gives more', () => {
  const e = engine();
  const st = { OBP: .33, SLG: .43, HR: 250, R: 900, ERA: 4, WHIP: 1.25, HR9: 1.1, SO: 1400, _ip: 1500, _totPA: 7800, _totAB: 7000 };
  const up = Object.assign({}, st, { HR: 280, SLG: .445 });
  const teams = Array.from({ length: 12 }, (_, i) => ({ name: 't' + i, variants: i === 0 ? [st, st, up] : [st] }));
  const pick = v => { const o = teams.map(() => 0); o[0] = v; return o; };
  const [a, b, c] = e.call('tjWinOdds', teams, [pick(0), pick(1), pick(2)], 4000);
  assert.ok(Math.abs(a[0] - 1 / 12) < 0.02, 'equal ' + a[0]);
  assert.ok(Math.abs(a.reduce((x, y) => x + y, 0) - 1) < 1e-9);
  assert.strictEqual(a[0], b[0]);
  assert.ok(c[0] > a[0] + 0.02);
});

test('the $400 cap: least useful go first, protected stay, and nobody is cut for room that is not needed', () => {
  const e = engine();
  const P = (name, salary, own) => ({ name, salary, own });
  const roster = [P('star', 200, 100), P('mid', 150, 30), P('bad', 60, 1), P('traded for', 66, 0)];
  const out = e.call('tjCapFit', roster, p => p.own, { 'traded for': 1 });
  assert.deepStrictEqual(Array.from(out.roster, p => p.name), ['star', 'bad', 'traded for']);   // 476 -> 416 -> 266, then bad ($60) fits again
  assert.deepStrictEqual(Array.from(out.cut, p => p.name), ['mid']);
  assert.strictEqual(out.payroll, 326);
  assert.strictEqual(e.call('tjCapFit', roster.slice(0, 2), p => p.own, {}).cut.length, 0);
});

test('verdict: a trade that helps but gives a player away under his price says so', () => {
  const e = engine();
  const v = e.call('tjVerdict', side({ win: win(0.03, 0.03), market: { give: 15, get: 4 } }));
  assert.strictEqual(v.label, 'Helps, but ask for more'); assert.match(v.text, /\$11/);
});

test('empty lineup spots and innings are filled by free agents, not left at zero', () => {
  const e = engine();
  e.get("FA_BASELINES.proj = { H: { pa: 300, hr: 9, r: 36, obp: .315, slg: .395 }, P: { ip: 120, so: 110, era: 4.3, whip: 1.33, hr9: 1.2 } }");
  const st = e.call('tjTeamStats', [{ name: 'a', type: 'P', positions: ['sp'], proj: { ip: 1000, so: 1100, era: 3, whip: 1.1, hr9: 1 } }]);
  assert.ok(Math.abs(st._ip - 1500) < 1 && st._pitchingValid);
  assert.ok(Math.abs(st.ERA - (1000 * 3 + 500 * 4.3) / 1500) < 1e-6);
  assert.ok(st._totPA > 5000 && Math.abs(st.OBP - .315) < 1e-9 && st.HR > 100);
});
