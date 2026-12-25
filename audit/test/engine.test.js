const test = require('node:test');
const assert = require('node:assert');
const { loadEngine } = require('../lib/engine');

test('engine exposes shared.js constants and functions', () => {
  const e = loadEngine();
  assert.strictEqual(e.get('IP_MAX'), 1500);
  assert.strictEqual(e.call('normalizeName', 'José Ramírez'), 'jose ramirez');
});

test('setDate drives rosProrationFactor', () => {
  const e = loadEngine();
  e.setDate('2026-03-01'); assert.strictEqual(e.call('rosProrationFactor'), 1);
  // Offseason: the whole NEXT season lies ahead (was 0, which shrank every budget to 10%).
  e.setDate('2026-10-01'); assert.strictEqual(e.call('rosProrationFactor'), 1);
  e.setDate('2026-11-15'); assert.strictEqual(e.call('rosProrationFactor'), 1);
  e.setDate('2026-06-27');
  const f = e.call('rosProrationFactor');
  assert.ok(f > 0.45 && f < 0.55, `mid-season factor ${f}`);
});

test('hotboard.js is loaded too', () => {
  const e = loadEngine();
  assert.strictEqual(e.call('hotClassifyRole', 10, 10), 'SP');
});

test('buildStandings ranks a toy league', () => {
  const e = loadEngine();
  const mk = (name, x) => ({ name, stats: { OBP: x, SLG: x, HR: x, R: x, ERA: 5 - x, WHIP: 5 - x, HR9: 5 - x, SO: x } });
  const s = e.call('buildStandings', [mk('a', 1), mk('b', 3), mk('c', 2)]);
  assert.deepStrictEqual(s.map(t => t.name), ['b', 'c', 'a']);
});

test('offseason: isOffseason(), and loadCurrStandings() ignores the finished season', () => {
  const e = loadEngine();
  for (const [d, off] of [['2026-11-15', true], ['2027-02-01', true], ['2026-06-01', false], ['2026-09-28', false], ['2026-09-29', true]]) {
    e.setDate(d); assert.strictEqual(e.call('isOffseason'), off, d);
  }
  e.localStorage.setItem('ottoneu_curr_standings', JSON.stringify([{ name: 'A', games: 162 }]));
  e.setDate('2026-11-15'); assert.strictEqual(e.call('loadCurrStandings'), null);
  e.setDate('2026-06-01'); assert.deepStrictEqual(e.call('loadCurrStandings'), [{ name: 'A', games: 162 }]);
});

test('projection fills replace Steamer placeholders only while the placeholder remains', () => {
  const e = loadEngine();
  const ph = e.call('parseHittingProjections', 'Name,Team,PA,AB,H,HR,R,BB,HBP,OBP,SLG\nJose Ramirez,CLE,1,1,0,0,0,0,0,0,0\nSteady Bat,NYY,600,540,150,25,90,55,5,.340,.480');
  const fill = e.call('parseHittingProjections', 'Name,Team,PA,AB,H,HR,R,BB,HBP,OBP,SLG\nJose Ramirez,CLE,600,531,141,23,81,59,4,.340,.461');
  const out = e.call('applyProjectionFills', ph, fill, 'H');
  assert.strictEqual(out.find(p => p.rawName === 'Jose Ramirez').proj.pa, 600);
  assert.strictEqual(out.find(p => p.rawName === 'Jose Ramirez').filled, true);
  assert.strictEqual(out.find(p => p.rawName === 'Steady Bat').proj.pa, 600);
  // Steamer later projects him properly -> its line wins
  const real = e.call('parseHittingProjections', 'Name,Team,PA,AB,H,HR,R,BB,HBP,OBP,SLG\nJose Ramirez,CLE,620,560,150,28,90,55,5,.345,.480');
  assert.strictEqual(e.call('applyProjectionFills', real, fill, 'H')[0].proj.pa, 620);
});

test('projFlagFor finds a flag by name; label says what to check', () => {
  const e = loadEngine();
  e.localStorage.setItem('ottoneu_proj_flags', JSON.stringify([
    { Name: 'Jacob Misiorowski', Type: 'P', Kind: 'workload', Unit: 'IP', Steamer: '183', Zips: '116' },
    { Name: 'José Ramírez', Type: 'H', Kind: 'zips-fill', Unit: 'PA', Steamer: '1', Zips: '600' }]));
  const m = e.call('projFlagFor', { name: 'jacob misiorowski', rawName: 'Jacob Misiorowski' });
  assert.strictEqual(m.Kind, 'workload');
  assert.strictEqual(e.call('projFlagFor', { name: 'jose ramirez' }).Kind, 'zips-fill');
  assert.strictEqual(e.call('projFlagFor', { name: 'tarik skubal' }), null);
  const lab = e.call('projFlagLabel', m);
  assert.ok(lab.text.length <= 8 && /183 IP/.test(lab.title) && /116 IP/.test(lab.title));
  assert.ok(/ZiPS/.test(e.call('projFlagLabel', e.call('projFlagFor', { name: 'jose ramirez' })).title));
});

test('UTIL floor: a 1B-only bat never grades below a UTIL-only bat with the same line', () => {
  const e = loadEngine();
  const b = { pa: 590, hr: 18, r: 75, obp: 0.355, slg: 0.443 };
  const repl = { pa: 550, hr: 15, r: 65, obp: 0.320, slg: 0.410 };
  const offs = { '1b': { obp: 0.015, slg: 0.027, hrRate: 0.005, rRate: 0.005 } };
  const denom = { HR: 10, R: 25, OBP: 0.005, SLG: 0.009 };
  const util = e.call('hitterSGP', { type: 'H', positions: [] }, b, repl, offs, denom, 550, 150);
  const first = e.call('hitterSGP', { type: 'H', positions: ['1b'] }, b, repl, offs, denom, 550, 150);
  assert.ok(first >= util, `1B ${first} < UTIL ${util}`);
});

test('offseason economics: bad contracts are $0, cap room is worth the auction rate, more when forced to cut', () => {
  const e = loadEngine();
  assert.strictEqual(e.call('offseasonValue', -19), 0);
  assert.strictEqual(e.call('offseasonValue', 12), 12);
  const base = e.get('CAP_DOLLAR_BASE');
  assert.ok(Math.abs(base - 0.25) < 1e-9);
  // Over $400 only because of a bad contract: nothing good must go, room is worth the base rate.
  const a = e.call('teamCapPlan', [{ salary: 300, surplus: 40 }, { salary: 150, surplus: -20 }]);
  assert.deepStrictEqual([a.payroll, a.over, a.keptPay, a.need], [450, 50, 300, 0]);
  assert.strictEqual(a.rate, base);
  // Good players alone exceed $400: the lowest surplus-per-dollar one goes, and its ratio is added.
  const b = e.call('teamCapPlan', [{ salary: 300, surplus: 60 }, { salary: 120, surplus: 12 }, { salary: 30, surplus: 30 }]);
  assert.strictEqual(b.need, 50);
  assert.strictEqual(b.cuts.length, 1);
  assert.ok(Math.abs(b.rate - (base + 0.1)) < 1e-9);
  // Your own side pays what a cap dollar really buys; a forced good cut makes it dearer.
  assert.strictEqual(a.ownRate, e.get('CAP_DOLLAR_VALUE'));
  assert.ok(Math.abs(b.ownRate - (e.get('CAP_DOLLAR_VALUE') + 0.1)) < 1e-9);
  assert.ok(e.get('CAP_DOLLAR_VALUE') > base);
});

test('your side: lineup value, not listed value; stars beat the same money in pieces', () => {
  const e = loadEngine();
  const own = (v, sal, role) => e.call('ownTradeValue', { type: role ? 'P' : 'H', salary: sal, proj: role ? { role } : {} }, { projectedValue: v }, false);
  const lv = (v, r) => e.call('lineupValue', v, r);
  assert.ok(Math.abs(lv(69) - 0.87 * 63.5) < 1e-9);
  assert.ok(Math.abs(lv(30, 'SP') - 26) < 1e-9);
  assert.strictEqual(lv(4), 0);
  assert.strictEqual(lv(12, true), 12);                                  // relievers use few innings
  assert.ok(own(67, 68) > 10);                                           // a star at full price still helps
  assert.ok(own(67, 68) > 5 * own(12, 13.6));                            // five $12 bats for the same money do not
  assert.strictEqual(own(10, 30), 0);                                    // bad contract: cut free
  assert.ok(Math.abs(own(30, 20) - (lv(30) - e.get('CAP_DOLLAR_VALUE') * 20)) < 1e-9);
  assert.ok(Math.abs(own(30, 20) - 2) - own(30, 20) + 2 < 1e-9);
  // Forced to cut good players: cap money dearer, so salary costs more.
  assert.ok(e.call('ownTradeValue', { type: 'H', salary: 20 }, { projectedValue: 30 }, false, 0.2) < own(30, 20));
  // Long-term lens reads ownDynasty when present.
  assert.strictEqual(e.call('ownTradeValue', { salary: 5 }, { ownDynasty: 42, ownCost: 14 }, true), 42);
});

test('offseason trade value charges salary once at the cap rate, floors at $0, and blends 25% of 2026 for partners', () => {
  const e = loadEngine();
  const v = (val, cost, c, m) => e.call('offseasonTradeValue', val, cost, c, m);
  assert.strictEqual(v(59, 62, 0.25), 59 - 15.5);                 // Judge: a fair-priced star is worth real value
  assert.strictEqual(v(14, 35, 1), 0);                            // a bad contract is $0, never negative
  assert.strictEqual(v(36, 57, 0.25, { actual: 44, proj: 36 }), 36 + 2 - 14.25);
  // A half-season sample gets half the say: Judge raked in 285 PA.
  assert.strictEqual(v(59, 62, 0.25, { actual: 41, sample: 0.5, proj: 59 }), 59 + 0.25 * 0.5 * (41 - 59) - 15.5);
  e.localStorage.setItem('ottoneu_market_2026', JSON.stringify([{ Name: 'Shohei Ohtani', Type: 'H', Value2026: '52', Sample: '1.00' }, { Name: 'Shohei Ohtani', Type: 'P', Value2026: '20', Sample: '0.50' }]));
  const op = e.call('marketValueFor', { name: 'shohei ohtani', type: 'P' });
  assert.deepStrictEqual([op.actual, op.sample], [20, 0.5]);
  assert.strictEqual(e.call('marketValueFor', { name: 'shohei ohtani', type: 'H' }).actual, 52);
  assert.strictEqual(e.call('marketValueFor', { name: 'nobody', type: 'H' }), null);
});

test('SGP_DENOMS match the real final standings (rerun tools/build_sgp_denoms.js when a season is added)', () => {
  const e = loadEngine();
  const { denoms } = require('../../tools/build_sgp_denoms').computeDenoms();
  assert.deepStrictEqual({ ...e.get('SGP_DENOMS') }, denoms);
});

test('leagueSGPDenoms scales only the counting stats by the share of season left', () => {
  const e = loadEngine();
  const full = e.call('leagueSGPDenoms', 1), half = e.call('leagueSGPDenoms', 0.5);
  for (const k of ['R', 'HR', 'SO']) assert.ok(Math.abs(half[k] - full[k] / 2) < 1e-9, k);
  for (const k of ['OBP', 'SLG', 'ERA', 'WHIP', 'HR9']) assert.strictEqual(half[k], full[k], k);
  assert.strictEqual(e.call('leagueSGPDenoms', 0).SO, full.SO * 0.1);   // floor, never divide by 0
});

test('blendProjections with a current ZiPS: rates 20% (pitchers) / 40% (hitters), innings 80% of Steamer; skips placeholders and fills; idempotent', () => {
  const e = loadEngine();
  const P = (name, ip, so, era, extra) => ({ name, type: 'P', proj: { ip, so, era, whip: 1.2, hr9: 1, hr: ip / 9, h: ip, bb: ip / 3, er: era * ip / 9 }, ...extra });
  const steamer = [P('ace', 180, 220, 3.0), P('placeholder', 1, 1, 4), P('filled', 120, 100, 4, { filled: true }), P('twin', 100, 90, 4), P('twin', 60, 50, 5), P('no zips', 150, 150, 4)];
  const zips = [P('ace', 120, 120, 3.6), P('placeholder', 150, 150, 3.5), P('filled', 60, 60, 3), P('twin', 80, 80, 3)];
  const out = e.call('blendProjections', steamer, zips, 'P');
  const ace = out[0].proj;
  assert.strictEqual(ace.ip, 144);
  assert.ok(Math.abs(ace.era - 3.12) < 1e-9);
  assert.ok(Math.abs(ace.so - (0.8 * 220 / 180 + 0.2 * 120 / 120) * 144) < 1e-9);   // blended K rate x expected innings
  assert.ok(Math.abs(ace.er - 3.12 * 144 / 9) < 1e-9);
  assert.strictEqual(out[0].blended, true);
  for (const i of [1, 2]) assert.strictEqual(out[i], steamer[i], steamer[i].name + ' untouched');
  for (const i of [3, 4, 5]) {                                              // no clear ZiPS match: same innings cut, Steamer rates
    assert.ok(Math.abs(out[i].proj.ip - steamer[i].proj.ip * 0.8) < 1e-9);
    assert.strictEqual(out[i].proj.era, steamer[i].proj.era);
    assert.ok(Math.abs(out[i].proj.so - steamer[i].proj.so * 0.8) < 1e-9);
  }
  const again = e.call('blendProjections', out, zips, 'P');
  assert.strictEqual(again[0].proj.ip, 144);
  assert.strictEqual(again[5], out[5]);
  const H = (name, pa, hr, obp) => ({ name, type: 'H', proj: { pa, ab: pa * 0.9, h: pa * 0.25, bb: pa * 0.08, hbp: 0, hr, r: pa / 8, obp, slg: 0.45 } });
  const h = e.call('blendProjections', [H('bat', 600, 30, 0.36)], [H('bat', 400, 16, 0.34)], 'H')[0].proj;
  assert.strictEqual(h.pa, 500);
  assert.ok(Math.abs(h.hr - (0.6 * 30 / 600 + 0.4 * 16 / 400) * 500) < 1e-9);
  assert.ok(Math.abs(h.obp - 0.352) < 1e-9);
});

// Rows whose content matches a FROZEN_ZIPS fingerprint: named players first, one filler for the rest.
function frozenRows(e, slot, players) {
  const [n, tot] = e.get('FROZEN_ZIPS')[slot].split('|').map(Number);
  const vol = slot[0] === 'P' ? 'ip' : 'pa';
  const used = players.reduce((s, p) => s + p.proj[vol], 0), rest = n - players.length;
  const fill = Array.from({ length: rest }, (_, i) => ({ name: 'filler ' + i, proj: { [vol]: (tot - used) / rest } }));
  return players.concat(fill);
}
const pit = (name, ip, era, so) => ({ name, type: 'P', proj: { ip, so, hr: ip / 9, hr9: 1, era, whip: 1.2, er: era * ip / 9, role: 'SP' } });
const bat = (name, pa, obp, hr) => ({ name, type: 'H', proj: { pa, hr, r: pa / 8, obp, slg: 0.45 } });

test('frozen ZiPS counts for nothing this season: Steamer rates, 80% innings, hitters unchanged; a new file restores the blend', () => {
  const e = loadEngine();
  const z = frozenRows(e, 'P0', [pit('ace', 120, 4.0, 100)]);
  assert.ok(e.call('isFrozenZips', z, 'P0'));
  const a = e.call('blendProjections', [pit('ace', 180, 3.0, 200)], z, 'P')[0].proj;
  assert.strictEqual(a.ip, 144);
  assert.strictEqual(a.era, 3);
  assert.ok(Math.abs(a.so - 160) < 1e-9);
  const fresh = e.call('blendProjections', [pit('ace', 180, 3.0, 200)], [pit('ace', 120, 4.0, 100)], 'P')[0].proj;
  assert.ok(Math.abs(fresh.era - 3.2) < 1e-9);
  const h = e.call('blendProjections', [bat('b', 600, 0.36, 30)], frozenRows(e, 'H0', [bat('b', 400, 0.34, 16)]), 'H')[0];
  assert.strictEqual(h.blended, true);                                      // carryForwardYear needs the mark
  for (const [k, v] of [['pa', 600], ['obp', 0.36], ['slg', 0.45], ['hr', 30], ['r', 75]]) assert.ok(Math.abs(h.proj[k] - v) < 1e-9, k);
});

test('carryForwardYear: next year starts from the current read plus ZiPS change; once; only while both files are frozen', () => {
  const e = loadEngine();
  const zNow = frozenRows(e, 'P0', [pit('ace', 120, 4.0, 100), pit('unblended', 100, 4, 90)]);
  const next = frozenRows(e, 'P1', [pit('ace', 100, 4.2, 80), pit('unblended', 100, 4.1, 90)]);
  const now = [{ ...pit('ace', 150, 3.0, 160), blended: true }, pit('unblended', 1, 9, 1)];
  const out = e.call('carryForwardYear', next, now, zNow, 'P');
  assert.ok(Math.abs(out[0].proj.era - 3.2) < 1e-9);                                    // 3.0 now + 0.2 ZiPS aging
  assert.ok(Math.abs(out[0].proj.so - (0.8 + 160 / 150 - 100 / 120) * 100) < 1e-9);
  assert.strictEqual(out[0].proj.ip, 100);                                              // playing time stays ZiPS's
  assert.strictEqual(out[1], next[1]);
  assert.strictEqual(e.call('carryForwardYear', out, now, zNow, 'P')[0], out[0]);
  const released = [pit('ace', 170, 3.1, 190)];
  assert.strictEqual(e.call('carryForwardYear', released, now, zNow, 'P'), released);
});

test('relievers are measured per inning against relievers #61-75, starters against free-agent starters', () => {
  const e = loadEngine(); e.setDate('2026-11-15');
  const rp = Array.from({ length: 90 }, (_, i) => ({ ...pit('r' + i, 60, 2 + i * 0.03, 70), type: 'P' })); rp.forEach(p => { p.proj.role = 'RP'; });
  const sp = Array.from({ length: 20 }, (_, i) => pit('s' + i, 150, 3.5 + i * 0.05, 130));
  const line = e.call('relieverBaseline', sp.concat(rp), 'proj');
  assert.ok(Math.abs(line.era - rp.slice(60, 75).reduce((s, p) => s + p.proj.era, 0) / 15) < 1e-9);
  assert.strictEqual(e.call('relieverBaseline', rp.slice(0, 40), 'proj'), null);        // thin pool: old rule
  e.call('matchPlayers', [], [], sp.concat(rp));
  const base = e.get('FA_BASELINES').proj.P;
  assert.ok(base.rp && Math.abs(base.ip - 150) < 1e-9);
  const D = { SO: 100, ERA: 0.3, WHIP: 0.05, HR9: 0.1 };
  const sgp = (b, r) => e.call('calcPlayerSGP', { type: 'P' }, b, r, D, 6000, 1400);
  assert.ok(Math.abs(sgp({ ...base.rp, role: 'RP' }, base)) < 1e-9);                    // a replacement reliever is worth 0
  const half = { ...base, rp: undefined, role: 'SP', ip: base.ip / 2, so: base.so / 2 };
  assert.ok(Math.abs(sgp(half, base)) < 1e-9);                                          // half a replacement starter too
  assert.ok(sgp(half, { ...base, rp: undefined }) < -0.1);                              // without the reliever line, the clamp stays
});

test('prospect level: measured curve, pitchers below hitters, risk grade ignored', () => {
  const e = loadEngine(); e.setDate('2026-11-17');
  const v = pr => e.call('prospectDynastyValue', { eta: '2027', ...pr }, undefined);
  assert.strictEqual(v({ fv: 65, rank: 1, pos: 'SS' }), 37);
  assert.ok(Math.abs(v({ fv: 65, rank: 1, pos: 'SP' }) - 37 * 0.6) < 1e-9);
  assert.ok(Math.abs(v({ fv: 45, pos: 'RHP' }) - 6.7 * 0.9) < 1e-9);
  assert.strictEqual(v({ fv: 40, pos: 'SS' }), 0);
  assert.strictEqual(v({ fv: 50, rank: 50, pos: 'CF', risk: 'High' }), v({ fv: 50, rank: 50, pos: 'CF', risk: 'Low' }));
});

test('offseason: hitter replacement is the post-auction boundary, not a cut star waiting for the auction', () => {
  const e = loadEngine();
  const H = (name, obp) => ({ name, fgId: '', type: 'H', proj: { pa: 600, hr: 20, r: 80, obp, slg: obp + 0.1 } });
  const P = (name, era) => ({ name, fgId: '', type: 'P', proj: { ip: 150, so: 140, era, whip: 1.2, hr9: 1 } });
  // 40 hitters best to worst; the best one ("star") is unrostered, #2-#11 are rostered.
  const hit = Array.from({ length: 40 }, (_, i) => H(i === 0 ? 'star' : 'h' + i, 0.40 - i * 0.004));
  const pit = Array.from({ length: 14 }, (_, i) => P('p' + i, 3 + i * 0.1));
  const roster = hit.slice(1, 11).map(p => ({ ...p, positions: ['of'], salary: 5, team: 't' }));
  e.setDate('2026-11-15');
  e.call('matchPlayers', roster, hit, pit);
  const off = e.get('FA_BASELINES').proj.H.obp;
  e.setDate('2026-06-27');
  e.call('matchPlayers', roster, hit, pit);
  const inSeason = e.get('FA_BASELINES').proj.H.obp;
  const avg = a => a.reduce((s, p) => s + p.proj.obp, 0) / a.length;
  assert.ok(Math.abs(off - avg(hit.slice(10, 34))) < 1e-9, 'offseason: the 24 bats after the 10 the league rosters (star gets bought)');
  const fa = hit.filter(p => !roster.some(r => r.name === p.name));
  assert.ok(Math.abs(inSeason - avg(fa.slice(0, 8))) < 1e-9, 'in season: the best actual free agents, star included');
  assert.ok(off < inSeason);
});

test('prospect timing: FV+ soon tier overrides ETA, each year away costs PROSPECT_YEAR_DISCOUNT', () => {
  const e = loadEngine();
  e.setDate('2026-11-17');                       // offseason: prospects are measured against 2027
  assert.strictEqual(e.call('prospectSeason'), 2027);
  e.setDate('2026-06-01');
  assert.strictEqual(e.call('prospectSeason'), 2026);
  e.setDate('2026-11-17');
  const pr = { fv: 55, rank: 15, eta: '2029', pos: 'SS', risk: 'Med' };
  const yrs = t => e.call('prospectYearsAway', pr, t);
  assert.strictEqual(yrs(undefined), 2);         // ETA fallback
  assert.strictEqual(yrs(0), 2);                 // modeled but not near: ETA stands
  assert.strictEqual(yrs(25), 1);                // top-25% soon: at most a year away
  assert.strictEqual(yrs(10), 0);
  assert.strictEqual(yrs(5), 0);
  assert.strictEqual(e.call('prospectYearsAway', { ...pr, eta: '2026' }, undefined), 0);   // already due
  const d = e.get('PROSPECT_YEAR_DISCOUNT');
  const now = e.call('prospectDynastyValue', pr, 5), far = e.call('prospectDynastyValue', pr, undefined);
  assert.ok(Math.abs(far - now * d * d) < 1e-9);
});

test('parseProspectSoon keeps only the tier map, keyed by normalized name and org', () => {
  const e = loadEngine();
  const text = JSON.stringify({ fvplus: { H: { 'José Pérez|CLE': { rank: 3, tier: 5 } }, P: { 'Sam Arm|NYY': { rank: 300, tier: 0 } } }, graded: [{}] });
  const m = e.call('parseProspectSoon', text);
  assert.deepStrictEqual({ ...m }, { 'jose perez|CLE': 5, 'sam arm|NYY': 0 });
});

test('computeContractHorizon is the 3-season case of computeContractHorizonSeq', () => {
  const e = loadEngine();
  for (const [y0, y1, y2, s, fl] of [[20, 22, 21, 5, 0], [12, 18, 15, 30, 0], [2, 3, 2, 25, 0], [0, 2, 3, 1, 45], [10, 10, 10, 0, 0]]) {
    const a = e.call('computeContractHorizon', y0, y1, y2, s, 0.9, 0.81, fl);
    const b = e.call('computeContractHorizonSeq', [y0, y1, y2], s, [1, 0.9, 0.81], fl);
    assert.deepStrictEqual({ ...a }, { ...b });
  }
});

test('aging: young players gain seasons, old ones lose them; no age data = old 3-season window', () => {
  const e = loadEngine();
  assert.strictEqual(e.call('ageInSeason', '2003-05-01', 2027), 24);
  assert.strictEqual(e.call('ageInSeason', '2003-08-01', 2027), 23);   // born after June 30
  assert.strictEqual(e.call('ageStep', 24, 'H'), 1.06);
  assert.strictEqual(e.call('ageStep', 28, 'H'), 1);
  assert.strictEqual(e.call('ageStep', 34, 'P'), 0.88);
  assert.strictEqual(e.call('ageStep', null, 'H'), 1);
  const ws = e.call('dynastyWeights', 0.9, 0.81, 6);
  assert.strictEqual(ws.length, 6);
  assert.ok(Math.abs(ws[3] - 0.81 * 0.9 * e.get('DYNASTY_ATTRITION')) < 1e-12);
  // A cheap 24-year-old keeps paying off past season 3; a 34-year-old does not.
  const run = (age, sal) => {
    const vals = [30, 30]; for (let t = 2; t < 6; t++) vals[t] = vals[t - 1] * e.call('ageStep', age + t, 'H');
    return e.call('computeContractHorizonSeq', vals, sal, ws, 0);
  };
  assert.strictEqual(run(22, 5).holdHorizon, 5);
  assert.ok(run(22, 5).dynastySurplus > e.call('computeContractHorizon', 30, 30, 30, 5, 0.9, 0.81, 0).dynastySurplus);
  assert.ok(run(34, 25).holdHorizon <= 2);
});

// A full lineup (one per slot) with flat projections; extras via mk.
function lineupRoster() {
  const mk = (name, pos, obp, type) => ({ name, fgId: name, type: type || 'H', positions: pos, salary: 5,
    proj: type === 'P' ? { ip: 150, so: 150, era: 3.5, whip: 1.15, hr9: 1.0, role: 'SP' }
                       : { pa: 600, ab: 530, hr: 25, r: 85, obp, slg: 0.46 } });
  const ros = [mk('c', ['c'], 0.33), mk('1b', ['1b'], 0.35), mk('2b', ['2b'], 0.34), mk('ss', ['ss'], 0.34), mk('3b', ['3b'], 0.34),
    mk('mi', ['2b', 'ss'], 0.34), mk('u', ['1b'], 0.34)].concat([1, 2, 3, 4, 5].map(i => mk('of' + i, ['of'], 0.34)))
    .concat(Array.from({ length: 10 }, (_, i) => mk('sp' + i, [], 0, 'P')));
  return { ros, mk };
}
function setLineupEnv(e) {
  e.setDate('2026-12-14');
  e.get("FA_BASELINES = { proj: { H: { pa: 600, hr: 15, r: 68, obp: 0.31, slg: 0.38 }, P: { ip: 150, so: 130, era: 4.4, whip: 1.3, hr9: 1.3 } } }; SGP_RATE = { H: 20, P: 20 };");
}

test('roster lineup values: a bench duplicate adds ~0, the only catcher a lot, a player for an empty spot more', () => {
  const e = loadEngine(); setLineupEnv(e);
  const { ros, mk } = lineupRoster();
  const dupe = mk('of6', ['of'], 0.34);
  const rv = e.call('rosterLineupValues', ros.concat([dupe]), [mk('c2', ['c'], 0.36)]);
  assert.ok(rv.c > 5, 'only catcher ' + rv.c);
  assert.ok(rv.of6 < 0.5, 'bench outfielder ' + rv.of6);
  assert.ok(rv.c2 < rv.c, 'a second catcher only beats the first by a little');
  const noC = e.call('rosterLineupValues', ros.filter(p => p.name !== 'c'), [mk('c2', ['c'], 0.36)]);
  assert.ok(noC.c2 > rv.c2 + 5, 'a catcher is worth more to a team without one');
  assert.ok(Object.values(rv).every(v => v >= 0));
});

test('ownTradeValue: the roster value replaces the curve for this season only', () => {
  const e = loadEngine();
  const p = { type: 'H', salary: 5 }, vm = { projectedValue: 15, ownDynasty: 24, ownDynastyRaw: 24 };
  const curve = e.call('lineupValue', 15, false);
  assert.ok(Math.abs(e.call('ownTradeValue', p, vm, false, 0, 14) - (14 - e.get('CAP_DOLLAR_VALUE') * 5)) < 1e-9);
  assert.ok(Math.abs(e.call('ownTradeValue', p, vm, true, 0, 14) - (24 + 14 - curve)) < 1e-9);
  assert.strictEqual(e.call('ownTradeValue', p, vm, true, 0, undefined), 24);
  assert.strictEqual(e.call('ownTradeValue', p, { projectedValue: 15, ownDynasty: 0, ownDynastyRaw: -30 }, true, 0, 14), 0);
});

test('fieldedRoster: cuts players worth nothing to the roster one at a time, keeps one of a redundant pair', () => {
  const e = loadEngine(); setLineupEnv(e);
  const { ros, mk } = lineupRoster();
  const a = mk('benchA', ['of'], 0.34), b = mk('benchB', ['of'], 0.34);
  const all = ros.concat([a, b]);
  const dm = {}; all.forEach(p => { dm[p.fgId] = { projectedValue: 15, ownDynastyRaw: 2 }; });
  dm.benchA.ownDynastyRaw = -5;
  const kept = e.call('fieldedRoster', all, dm).map(p => p.name);
  assert.ok(!kept.includes('benchA'));
  assert.ok(kept.includes('c') && kept.includes('of1'));
  // two catchers: each looks replaceable while the other is there; only ONE goes
  const pair = ros.concat([mk('cB', ['c'], 0.33)]);
  const dm2 = {}; pair.forEach(p => { dm2[p.fgId] = { projectedValue: 6, ownDynastyRaw: -2 }; });
  const kept2 = e.call('fieldedRoster', pair, dm2).map(p => p.name);
  assert.strictEqual(kept2.filter(n => n === 'c' || n === 'cB').length, 1);
});

test('other leagues\' prices: parsed from the average-salary file, gap = price minus what our values usually cost', () => {
  const e = loadEngine();
  const rows = e.call('parseAvgSalaries', '# note\n# id|name\n44525|Yoshinobu Yamamoto|SP|44.04|44|37.4|95.833\n18216|Corey Seager|SS|35.81|35|25.3|87.5\n');
  assert.strictEqual(rows.length, 2);
  e.localStorage.setItem('ottoneu_avg_salaries', JSON.stringify(rows));
  const lp = e.call('leaguePriceFor', { name: e.call('normalizeName', 'Yoshinobu Yamamoto') }, 28, 28, 'SP');
  assert.ok(Math.abs(lp.expected - (5.24 + 0.88 * 28 - 0.21 * 28)) < 1e-9);
  assert.ok(Math.abs(lp.gap - (44.04 - lp.expected)) < 1e-9);
  assert.strictEqual(e.call('leaguePriceFor', { name: 'nobody' }, 10, 10, 'H'), null);
});

test('your keep/cut plan: stored per team; fieldedRoster never re-adds your cuts or drops your keeps', () => {
  const e = loadEngine(); setLineupEnv(e);
  e.call('saveRosterPlanChoice', 'Mine', 'c', 'cut');
  e.call('saveRosterPlanChoice', 'Mine', 'benchA', 'keep');
  assert.strictEqual(JSON.stringify(e.call('loadRosterPlan', 'Mine')), JSON.stringify({ c: 'cut', benchA: 'keep' }));
  assert.strictEqual(JSON.stringify(e.call('loadRosterPlan', 'Other')), '{}');
  e.call('saveRosterPlanChoice', 'Mine', 'benchA', '');
  assert.strictEqual(JSON.stringify(e.call('loadRosterPlan', 'Mine')), JSON.stringify({ c: 'cut' }));
  const { ros, mk } = lineupRoster();
  const a = mk('benchA', ['of'], 0.34);
  const all = ros.concat([a]);
  const dm = {}; all.forEach(p => { dm[p.fgId] = { projectedValue: 15, ownDynastyRaw: 2 }; });
  dm.benchA.ownDynastyRaw = -5;
  const kept = plan => e.call('fieldedRoster', all, dm, plan).map(p => p.name);
  assert.ok(!kept({}).includes('benchA'));                      // guessed cut
  assert.ok(kept({ benchA: 'keep' }).includes('benchA'));       // your keep wins
  assert.ok(!kept({ c: 'cut' }).includes('c'));                 // your cut stays cut, though he helps
});

test('capNextYearPlayingTime: a regular\'s next-year PA is capped at what real regulars his age keep; only cuts; once', () => {
  const e = loadEngine();
  const now = [bat('reg', 500, 0.34, 20), bat('part', 200, 0.33, 6), bat('vet', 600, 0.35, 30), bat('noage', 500, 0.3, 10)];
  const next = [bat('reg', 650, 0.35, 28), bat('part', 550, 0.34, 20), bat('vet', 500, 0.34, 22), bat('noage', 650, 0.3, 13)];
  const ages = { reg: '2002-03-01', part: '2004-03-01', vet: '1995-03-01' };   // 2028 ages 26, 24, 33
  const out = e.call('capNextYearPlayingTime', next, now, ages, 2028);
  const cap = 500 * e.get('NEXT_YEAR_PA_RATIO')[26];
  assert.ok(Math.abs(out[0].proj.pa - cap) < 1e-9);
  assert.ok(Math.abs(out[0].proj.hr - 28 * cap / 650) < 1e-9);                 // counting stats scale with PA
  assert.strictEqual(out[0].proj.obp, 0.35);                                  // rates unchanged
  assert.strictEqual(out[1], next[1]);                                        // part-timer (<300 PA now): left alone
  assert.strictEqual(out[2], next[2]);                                        // already below the cap: never raised
  assert.strictEqual(out[3], next[3]);                                        // no birth date: left alone
  assert.strictEqual(e.call('capNextYearPlayingTime', out, now, ages, 2028)[0], out[0]);   // idempotent
});

const withTeam = (p, mlb, fgId) => ({ ...p, mlb, ...(fgId ? { fgId } : {}) });
test('shared names: a roster player gets the projection from his own MLB team, this year and next', () => {
  const e = loadEngine();
  const lad = withTeam(bat('max muncy', 404, 0.34, 19), 'LAD'), ath = withTeam(bat('max muncy', 96, 0.30, 4), 'ATH');
  const roster = [{ name: 'max muncy', fgId: '13301', mlb: 'LAD', type: 'H', positions: ['3b'], salary: 11 },
                  { name: 'max muncy', fgId: '99', mlb: 'FA', type: 'H', positions: ['ss'], salary: 1 }];
  for (const rows of [[lad, ath], [ath, lad]]) {
    const m = e.call('matchPlayers', roster, rows, []);
    assert.strictEqual(m[0].proj.pa, 404);
    assert.strictEqual(m[1].proj.pa, 404);                          // team unknown: the row with the most playing time
    assert.strictEqual(e.call('attachYearProjections', m, rows, [], 'proj_y1')[0].proj_y1.pa, 404);
  }
  const csv = 'Name,Team,PA,AB,H,HR,R,BB,HBP,OBP,SLG\nMax Muncy,LAD,404,342,79,19,51,52,5,.34,.44\n';
  assert.strictEqual(e.call('parseHittingProjections', csv)[0].mlb, 'LAD');
  assert.strictEqual(e.call('parseRosterCSV', '"Team Name","MLB Team",Name,Position(s),Salary\nX,LAD,"Max Muncy",3B,$11\n')[0].mlb, 'LAD');
});

test('shared names: blended with the ZiPS row of the same team, never guessed without one', () => {
  const e = loadEngine();
  const st = [withTeam(pit('miller', 68, 2, 100), 'SDP'), withTeam(pit('miller', 60, 5, 20), 'BAL')];
  const out = e.call('blendProjections', st, [withTeam(pit('miller', 60, 3, 90), 'SDP')], 'P');
  assert.ok(Math.abs(out[0].proj.era - 2.2) < 1e-9);
  assert.strictEqual(out[1].proj.era, 5);
});

test('a placeholder namesake does not trigger a fill when the real player has a real line', () => {
  const e = loadEngine();
  const star = withTeam(bat('jose ramirez', 590, 0.35, 28), 'CLE'), other = withTeam(bat('jose ramirez', 1, 0.18, 0), 'DET');
  const fill = [withTeam(bat('jose ramirez', 600, 0.34, 23), 'CLE')];
  const out = e.call('applyProjectionFills', [star, other], fill, 'H');
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0], star); assert.strictEqual(out[1], other);
  assert.strictEqual(e.call('applyProjectionFills', [other], fill, 'H')[0].proj.pa, 600);
});

test('frozen ZiPS: a prospect keeps his Steamer line; a new file restores averaged PA', () => {
  const e = loadEngine();
  const z = [bat('kid', 549, 0.30, 11)];
  const f = e.call('blendProjections', [bat('kid', 56, 0.32, 2)], frozenRows(e, 'H0', z), 'H')[0].proj;
  assert.strictEqual(f.pa, 56);
  assert.ok(Math.abs(f.obp - 0.32) < 1e-9);
  assert.ok(Math.abs(f.hr - 2) < 1e-9);
  assert.strictEqual(e.call('blendProjections', [bat('kid', 56, 0.32, 2)], z, 'H')[0].proj.pa, 302.5);
});

test('laterSeasonFactors: each role is pulled only to the edge of what MLB players really kept', () => {
  const e = loadEngine();
  const run = (kept, n = 30) => {
    const v0 = {}, v1 = {}, meta = {};
    for (const role of ['H', 'SP', 'RP']) for (let i = 0; i < n; i++) {
      const k = role + i;
      v0[k] = { projectedValue: 21 }; v1[k] = { projectedValue: 1 + 20 * kept[role] };
      meta[k] = { type: role === 'H' ? 'H' : 'P', proj: { role } };
    }
    return e.call('laterSeasonFactors', v0, v1, meta, 1);
  };
  const K = e.get('SEASON_KEEP')[1];
  const f = run({ H: 1.0, SP: 0.7, RP: 0.8 });
  assert.ok(Math.abs(f.H - K.H[1]) < 1e-9);                    // too high: down to the top of the range
  assert.ok(Math.abs(f.SP - K.SP[0] / 0.7) < 1e-9);            // too low: up to the bottom
  assert.strictEqual(f.RP, 1);                                 // inside: untouched
  assert.strictEqual(run({ H: 1.0, SP: 1, RP: 1 }, 5).H, 1);   // too few players to judge
  assert.strictEqual(e.call('laterSeasonValue', 21, 0.9), 19); // the $1 roster floor is not scaled
  assert.strictEqual(e.call('laterSeasonValue', 0.5, 0.9), 0.5);
});

test('offseason: this season\'s replacement hitter averages 24 boundary bats, as later seasons do', () => {
  const e = loadEngine(); e.setDate('2026-12-25');
  const pool = Array.from({ length: 80 }, (_, i) => bat('h' + i, 600, 0.400 - i * 0.001, 20));
  const roster = pool.slice(0, 40).map(p => ({ name: p.name, type: 'H', positions: ['of'], salary: 1 }));
  e.call('matchPlayers', roster, pool, []);
  const want = pool.slice(40, 64).reduce((s, p) => s + p.proj.obp, 0) / 24;
  assert.ok(Math.abs(e.get('FA_BASELINES').proj.H.obp - want) < 1e-9);
});

test('mixSecondOpinion: averages OOPSY into Steamer rates at Steamer\'s level; playing time stays; once', () => {
  const e = loadEngine();
  // OOPSY reads everyone .010 OBP lower: a level gap, not an opinion about any one player.
  const st = [bat('up', 600, 0.340, 30), bat('down', 600, 0.340, 30), bat('alone', 600, 0.340, 30), { ...bat('fill', 600, 0.34, 30), filled: true }, bat('tiny', 5, 0.3, 0)];
  const oo = [bat('up', 700, 0.350, 35), bat('down', 700, 0.310, 35), bat('fill', 700, 0.2, 1), bat('tiny', 500, 0.2, 1)];
  const out = e.call('mixSecondOpinion', st, oo, 'H');
  assert.ok(Math.abs(out[0].proj.obp - 0.350) < 1e-9);            // (.340 + .350 + .010) / 2
  assert.ok(Math.abs(out[1].proj.obp - 0.330) < 1e-9);
  assert.strictEqual(out[0].proj.pa, 600);
  assert.ok(Math.abs(out[0].proj.hr - 30) < 1e-9);                // same HR rate once levelled
  for (const i of [2, 3, 4]) assert.strictEqual(out[i], st[i]);   // no OOPSY row, a ZiPS fill, a placeholder
  assert.strictEqual(e.call('mixSecondOpinion', out, oo, 'H')[0], out[0]);
  assert.strictEqual(e.call('mixSecondOpinion', st, null, 'H'), st);
  const p = e.call('mixSecondOpinion', [pit('a', 100, 4, 100), pit('b', 100, 4, 100)], [pit('a', 150, 3, 150), pit('b', 150, 5, 150)], 'P')[0].proj;
  assert.strictEqual(p.ip, 100);
  assert.ok(Math.abs(p.era - 3.5) < 1e-9 && Math.abs(p.er - 3.5 * 100 / 9) < 1e-9 && Math.abs(p.hr9 - p.hr * 9 / 100) < 1e-9);
});

// ── Chances of a star / solid / bust season (outcomeChances) ──
function chancesEngine(date) {
  const e = loadEngine();
  e.setDate(date || '2026-12-25');
  const text = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'data', 'outcome_chances.json'), 'utf8');
  e.localStorage.setItem('ottoneu_outcome_chances', JSON.stringify(e.call('parseOutcomeChances', text)));
  return e;
}
const chHit = name => ({ name, type: 'H', proj: { pa: 600 } });
const chArm = name => ({ name, type: 'P', proj: { ip: 150, role: 'SP' } });

test('outcomeChances: star, solid, bust and worth-his-salary, in the right order', () => {
  const e = chancesEngine();
  const c = e.call('outcomeChances', chHit('someone'), 58, 27);
  assert.ok(c.star > 0.7 && c.star < 0.9, 'star ' + c.star);
  assert.ok(c.solid > c.star && c.bust < 0.1);
  assert.ok(c.worth > c.star && c.worth < c.solid);                     // $27 sits between the $15 and $30 bars
  const cheap = e.call('outcomeChances', chHit('someone'), 12, 6);
  assert.ok(cheap.star < c.star && cheap.bust > c.bust);
  assert.strictEqual(e.call('outcomeChances', chHit('someone'), 58, 30).worth, c.star);
});

test('outcomeChances: a higher salary never raises the chance; $0 salary reads as $1', () => {
  const e = chancesEngine();
  for (const p of [chHit('a'), chArm('a'), { name: 'a', type: 'P', proj: { ip: 60, role: 'RP' } }]) for (const v of [2, 5, 12, 30, 70, 90]) {
    let last = 1;
    for (let s = 0; s <= 100; s++) {
      const w = e.call('outcomeChances', p, v, s).worth;
      assert.ok(w >= 0 && w <= last + 1e-12, p.type + ' $' + v + ' salary ' + s); last = w;
    }
    assert.strictEqual(e.call('outcomeChances', p, v, 0).worth, e.call('outcomeChances', p, v, 1).worth);
  }
});

test('outcomeChances: hitters 33+ and players back from a missed year are marked down', () => {
  const e = chancesEngine();
  e.localStorage.setItem('ottoneu_ages', JSON.stringify({ 'old bat': '1990-01-15', 'young bat': '2001-01-15', 'old arm': '1990-01-15' }));
  assert.ok(e.call('outcomeChances', chHit('old bat'), 20, 10).solid < e.call('outcomeChances', chHit('young bat'), 20, 10).solid);
  assert.strictEqual(e.call('outcomeChances', chArm('old arm'), 20, 10).solid, e.call('outcomeChances', chArm('nobody'), 20, 10).solid);
  const m = JSON.parse(e.localStorage.getItem('ottoneu_outcome_chances')), back = Object.keys(m.back.P);
  assert.ok(back.includes('garrett crochet'));
  const r = e.call('outcomeChances', chArm('garrett crochet'), 25, 10), n = e.call('outcomeChances', chArm('nobody'), 25, 10);
  assert.ok(r.star < n.star && r.bust > n.bust && r.back === true && !n.back);
});

test('outcomeChances: nothing without a projection, for ~$1 players, in season, or for another season', () => {
  const e = chancesEngine();
  assert.strictEqual(e.call('outcomeChances', { name: 'x', type: 'H' }, 20, 5), null);
  assert.strictEqual(e.call('outcomeChances', chHit('x'), 1.4, 5), null);
  assert.strictEqual(e.call('outcomeChances', chHit('x'), undefined, 5), null);
  assert.strictEqual(chancesEngine('2026-07-01').call('outcomeChances', chHit('x'), 20, 5), null);
  assert.strictEqual(chancesEngine('2027-12-01').call('outcomeChances', chHit('x'), 20, 5), null);
  assert.strictEqual(loadEngine().call('outcomeChances', chHit('x'), 20, 5), null);
});
