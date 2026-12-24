// Compare our dynasty values with an external dynasty list (CSV: rank,name,pos,age,value).
// Usage:  node audit/tools/external_dynasty_check.js [data/external/<list>.csv]
// Loads data/ the way the pages do (shared.js autoLoadFromRepo with a local fetch shim),
// values every rostered player with calculateDynastyValues, and reports:
//   - rank agreement (Spearman) overall and by group,
//   - the biggest disagreements, tagged with likely causes,
//   - listed players nobody in the league rosters.
// "ours" = dynastyValue (stops counting once we'd cut the player for his salary);
// "ours_raw" = the same seasons ignoring salary, which is what most external lists measure.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const LIST = process.argv[2] || path.join(ROOT, 'data', 'external', 'rotographs_dynasty_2026-12.csv');

const store = new Map();
const ctx = { Date, Math, JSON, Set, Map, Object, Array, Number, String, parseFloat, parseInt, isNaN, Promise, setTimeout,
  console: { log() {}, warn() {}, error() {} },
  localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  window: { location: { hostname: 'local', pathname: '/', protocol: 'http:' } }, document: { getElementById: () => null },
  fetch: async u => {
    const p = path.join(ROOT, u.replace(/^\.\//, '').split('?')[0]);
    if (!fs.existsSync(p)) return { ok: false, status: 404 };
    const t = fs.readFileSync(p, 'utf8');
    return { ok: true, status: 200, text: async () => t, json: async () => JSON.parse(t), headers: { get: () => null } };
  } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'shared.js'), 'utf8'), ctx, { filename: 'shared.js' });

const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

function readList(file) {
  const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1);
  return lines.map(l => { const [rank, name, pos, age, value] = l.split(','); return { rank: +rank, name, pos, age: +age, value: +value }; });
}

function spearman(xs, ys) {
  const rank = a => { const idx = a.map((v, i) => [v, i]).sort((p, q) => q[0] - p[0]); const r = new Array(a.length);
    for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2; i = j + 1; } return r; };
  const rx = rank(xs), ry = rank(ys), n = xs.length, mx = (n - 1) / 2;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { num += (rx[i] - mx) * (ry[i] - mx); dx += (rx[i] - mx) ** 2; dy += (ry[i] - mx) ** 2; }
  return n > 2 ? num / Math.sqrt(dx * dy) : NaN;
}

(async () => {
  await vm.runInContext('autoLoadFromRepo()', ctx);
  const ours = vm.runInContext(`(function () {
    var merged = matchPlayers(loadData('ottoneu_roster'), loadData('ottoneu_proj_hitting'), loadData('ottoneu_proj_pitching'));
    var h1 = loadData('ottoneu_proj_hitting_y1'), p1 = loadData('ottoneu_proj_pitching_y1');
    if (h1 || p1) merged = attachYearProjections(merged, h1, p1, 'proj_y1');
    var tm = {}; merged.forEach(function (p) { (tm[p.team] = tm[p.team] || []).push(p); });
    var all = Object.keys(tm).map(function (n) { return tm[n]; });
    var w = loadData('ottoneu_dynasty_weights') || { y1: 0.90, y2: 0.81 };
    var vmap = calculateDynastyValues(all, w);
    // Salary-free version of the same season sequence (calculateDynastyValues, aged branch).
    var v1 = calculateAllValues(cloneForYear(all, 'proj_y1'), null, true, 'proj_y1');
    var v2 = calculateAllValues(cloneForYear(all, 'proj_y2', 'proj_y1'), null, true, 'proj_y2');
    var ages = loadData('ottoneu_ages') || {}, s0 = prospectSeason();
    var pros = {}; (loadData('ottoneu_prospects') || []).forEach(function (pr) { if (pr.name && pr.fv) pros[pr.name] = pr; });
    var soon = loadData('ottoneu_prospect_soon') || {};
    var flags = {}; (loadData('ottoneu_proj_flags') || []).forEach(function (f) { flags[(f.Name || f.name || '')] = true; });
    var seqW = dynastyWeights(w.y1, w.y2, DYNASTY_YEARS);
    return merged.map(function (p) {
      var k = p.fgId || p.name, v = vmap[k] || {}, pr = pros[p.name];
      var age = ageInSeason(ages[p.name], s0);
      if (age == null && pr && pr.age) age = Math.floor(+pr.age) + 1;
      var seq = [v.projectedValue || 0, (v1[k] || {}).projectedValue || 0];
      seq[2] = p.proj_y2 ? ((v2[k] || {}).projectedValue || 0) : seq[1] * ageStep(age == null ? null : age + 2, p.type);
      for (var t = 3; t < DYNASTY_YEARS; t++) seq[t] = seq[t - 1] * ageStep(age == null ? null : age + t, p.type);
      var raw = seq.reduce(function (s, x, i) { return s + Math.max(0, x) * seqW[i]; }, 0);
      var floor = pr ? prospectDynastyValue(pr, soon[pr.name + '|' + pr.org]) : 0;
      return { name: p.rawName || p.name, team: p.team, type: p.type, salary: p.salary || 0, age: age,
        y27: v.projectedValue || 0, y28: seq[1], dyn: v.dynastyValue || 0, raw: Math.max(raw, floor || 0), floor: floor || 0,
        hz: v.holdHorizon, prospect: !!pr, fv: pr ? pr.fv : null, rp: lineupRole(p) === 'RP', flag: !!flags[p.rawName || p.name] };
    });
  })()`, ctx);

  const list = readList(LIST);
  const byName = new Map(ours.map(o => [norm(o.name), o]));
  const matched = [], unmatched = [];
  for (const e of list) { const o = byName.get(norm(e.name)); if (o) matched.push({ ...e, o }); else unmatched.push(e); }

  const out = [];
  const log = s => out.push(s);
  log(`External list: ${path.basename(LIST)} (${list.length} players); matched to league rosters: ${matched.length}`);
  const corr = (rows, key) => spearman(rows.map(r => r.value), rows.map(r => r.o[key]));
  const groups = {
    all: matched, hitters: matched.filter(r => r.o.type === 'H'), pitchers: matched.filter(r => r.o.type === 'P'),
    prospects: matched.filter(r => r.o.prospect), 'MLB (not prospects)': matched.filter(r => !r.o.prospect),
    'top 100 on their list': matched.filter(r => r.rank <= 100) };
  log('\nRank agreement (Spearman; 1 = same order, 0 = unrelated)          ours    ours_raw (no salary)');
  for (const [g, rows] of Object.entries(groups)) log(`  ${g.padEnd(30)} n ${String(rows.length).padStart(3)}      ${corr(rows, 'dyn').toFixed(2)}    ${corr(rows, 'raw').toFixed(2)}`);

  // Rank both lists within the matched set and look at the biggest gaps (salary-free version).
  const ranked = (key) => { const s = matched.slice().sort((a, b) => b.o[key] - a.o[key]); const m = new Map(); s.forEach((r, i) => m.set(r, i + 1)); return m; };
  const rRaw = ranked('raw'); const rThem = new Map(matched.slice().sort((a, b) => b.value - a.value).map((r, i) => [r, i + 1]));
  const tag = r => [r.o.prospect ? `prospect FV${r.o.fv}` : '', r.o.flag ? 'playing-time flag' : '', r.o.rp ? 'RP' : '',
    r.o.age >= 32 ? 'age ' + r.o.age : '', r.o.y28 > r.o.y27 * 1.5 && r.o.y28 > 15 ? 'big next-year jump' : ''].filter(Boolean).join(', ');
  const fmt = r => `  ${r.name.padEnd(24)} theirs #${String(rThem.get(r)).padStart(3)} (${r.pos}, ${r.age})  ours #${String(rRaw.get(r)).padStart(3)}` +
    `  raw $${r.o.raw.toFixed(0).padStart(3)} dyn $${r.o.dyn.toFixed(0).padStart(3)} 2027 $${r.o.y27.toFixed(0).padStart(3)} 2028 $${r.o.y28.toFixed(0).padStart(3)}  ${tag(r)}`;
  const gaps = matched.map(r => ({ r, d: rThem.get(r) - rRaw.get(r) }));
  log(`\nWe rate much HIGHER than they do (salary-free rank among the ${matched.length} matched):`);
  gaps.filter(g => g.d > 0).sort((a, b) => b.d - a.d).slice(0, 30).forEach(g => log(fmt(g.r)));
  log('\nWe rate much LOWER than they do:');
  gaps.filter(g => g.d < 0).sort((a, b) => a.d - b.d).slice(0, 30).forEach(g => log(fmt(g.r)));

  // Which traits go with disagreement? Mean signed gap (positive = we're higher).
  log('\nAverage rank gap by trait (positive = we rate higher than they do; n in brackets):');
  const traits = { prospect: r => r.o.prospect, 'playing-time flag': r => r.o.flag, reliever: r => r.o.rp, pitcher: r => r.o.type === 'P',
    hitter: r => r.o.type === 'H', 'age 32+': r => r.o.age >= 32, 'age 25 or under': r => r.o.age != null && r.o.age <= 25,
    'big next-year jump': r => r.o.y28 > r.o.y27 * 1.5 && r.o.y28 > 15 };
  for (const [t, f] of Object.entries(traits)) {
    const g = gaps.filter(x => f(x.r)); if (!g.length) continue;
    const m = g.reduce((s, x) => s + x.d, 0) / g.length;
    log(`  ${t.padEnd(22)} ${m >= 0 ? '+' : ''}${m.toFixed(0).padStart(4)}  [${g.length}]`);
  }

  log(`\nOn their list but on no roster in the league (${unmatched.length}); top 25 by their rank:`);
  unmatched.slice(0, 25).forEach(e => log(`  #${String(e.rank).padStart(3)} ${e.name} (${e.pos}, ${e.age})`));

  const text = out.join('\n');
  const outFile = path.join(ROOT, 'audit', 'cache', 'external_dynasty_check.txt');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, text + '\n');
  console.log(text);
})().catch(e => { console.error(e.stack); process.exit(1); });
