// Compare our dynasty values with an external dynasty list (CSV: rank,name,pos,age,value).
// Usage:  node audit/tools/external_dynasty_check.js [data/external/<list>.csv]
//         node audit/tools/external_dynasty_check.js --season <hitters.csv> <pitchers.csv>
//           (single-season Ottoneu dollar lists: compared with our 2027 projectedValue, same $ scale)
// Loads data/ the way the pages do (shared.js autoLoadFromRepo with a local fetch shim),
// values every rostered player with calculateDynastyValues, and reports:
//   - rank agreement (Spearman) overall and by group,
//   - the biggest disagreements, tagged with likely causes,
//   - listed players nobody in the league rosters.
// "ours" = dynastyValue (stops counting once we'd cut the player for his salary);
// "ours_raw" = the same seasons ignoring salary, which is what most external lists measure.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const ARGS = process.argv.slice(2);
const Y1MODE = (ARGS.find(a => a.startsWith('--y1=')) || '--y1=file').slice(5);   // file | aged | blend
const SEASON = ARGS[0] === '--season';
const POS = ARGS.filter(a => !a.startsWith('--'));
const FILES = SEASON ? POS : [POS[0] || path.join(ROOT, 'data', 'external', 'rotographs_dynasty_2026-12.csv')];
const LIST = FILES[0];

const store = new Map();
const ctx = { Date, Math, JSON, Set, Map, Object, Array, Number, String, parseFloat, parseInt, isNaN, Promise, setTimeout,
  console: { log() {}, warn() {}, error(...a) { if (process.env.DBG) process.stderr.write(a.join(' ') + '\n'); } },
  localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  window: { location: { hostname: 'local', pathname: '/', protocol: 'http:' } }, document: { getElementById: () => null },
  fetch: async u => {
    const p = path.join(ROOT, u.replace(/^\.\//, '').split('?')[0]);
    if (process.argv.includes('--steamer-only') && /proj_zips_/.test(p)) return { ok: false, status: 404 };   // skip the offseason ZiPS blend
    if (!fs.existsSync(p)) return { ok: false, status: 404 };
    const t = fs.readFileSync(p, 'utf8');
    return { ok: true, status: 200, text: async () => t, json: async () => JSON.parse(t), headers: { get: () => null } };
  } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'shared.js'), 'utf8'), ctx, { filename: 'shared.js' });

const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

function readList(file) {
  const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
  const head = lines[0].split(',');
  return lines.slice(1).map(l => { const v = l.split(','), r = {}; head.forEach((h, i) => { r[h] = v[i]; });
    return { rank: +r.rank, name: r.name, pos: r.pos || '', age: r.age ? +r.age : null, value: +r.value,
      aav: r.aav ? +r.aav : null, pt: r.pa ? +r.pa : (r.ip ? +r.ip : null) }; });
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
  if (ARGS.includes('--pa28=real')) {
    // What-if: 2028 hitter playing time = 2027 PA x the real next-season PA ratio for that age (MLB 2015-26,
    // regulars with 300+ PA), when ZiPS's 2028 PA is higher. Counting stats scale with PA; rates stay.
    const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'prospects-model', 'cache', 'real_growth_by_age.json'), 'utf8'));
    ctx.REAL_PA = Object.fromEntries(Object.entries(real).map(([a, v]) => [a, v.pa_ratio]));
    vm.runInContext(`(function () {
      var y0 = loadData('ottoneu_proj_hitting'), y1 = loadData('ottoneu_proj_hitting_y1'), ages = loadData('ottoneu_ages') || {};
      var m0 = {}; y0.forEach(function (p) { m0[p.name] = p; });
      saveData('ottoneu_proj_hitting_y1', y1.map(function (q) {
        var p = m0[q.name], age = ageInSeason(ages[normalizeName(q.name)] || ages[q.name], 2028);
        if (!p || !p.proj || !q.proj || !(p.proj.pa > 0) || age == null) return q;
        var cap = p.proj.pa * (REAL_PA[Math.min(Math.max(age, 22), 35)] || 1);
        if (!(q.proj.pa > cap)) return q;
        var f = cap / q.proj.pa, b = Object.assign({}, q.proj);
        ['pa', 'ab', 'h', 'bb', 'hbp', 'hr', 'r', 'sf', 'tb', 'd2', 'd3'].forEach(function (k) { if (typeof b[k] === 'number') b[k] *= f; });
        return Object.assign({}, q, { proj: b });
      }));
    })()`, ctx);
  }
  const ours = vm.runInContext(`(function () {
    var __unused = 0;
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
    var Y1MODE = '` + Y1MODE + `';
    return merged.map(function (p) {
      var k = p.fgId || p.name, v = vmap[k] || {}, pr = pros[p.name];
      var age = ageInSeason(ages[p.name], s0);
      if (age == null && pr && pr.age) age = Math.floor(+pr.age) + 1;
      var y1file = (v1[k] || {}).projectedValue || 0, y1aged = (v.projectedValue || 0) * ageStep(age == null ? null : age + 1, p.type);
      var y1 = Y1MODE === 'aged' ? y1aged : Y1MODE === 'blend' ? (y1file + y1aged) / 2 : y1file;
      var seq = [v.projectedValue || 0, y1];
      seq[2] = p.proj_y2 ? ((v2[k] || {}).projectedValue || 0) : seq[1] * ageStep(age == null ? null : age + 2, p.type);
      for (var t = 3; t < DYNASTY_YEARS; t++) seq[t] = seq[t - 1] * ageStep(age == null ? null : age + t, p.type);
      var raw = seq.reduce(function (s, x, i) { return s + Math.max(0, x) * seqW[i]; }, 0);
      var floor = pr ? prospectDynastyValue(pr, soon[pr.name + '|' + pr.org]) : 0;
      return { name: p.rawName || p.name, team: p.team, type: p.type, salary: p.salary || 0, age: age,
        y27: v.projectedValue || 0, y28: seq[1], dyn: v.dynastyValue || 0, raw: Math.max(raw, floor || 0), floor: floor || 0,
        hz: v.holdHorizon, prospect: !!pr, fv: pr ? pr.fv : null, rp: lineupRole(p) === 'RP', flag: !!flags[p.rawName || p.name] };
    });
  })()`, ctx);

  if (SEASON) return seasonReport(ours);
  const SHOW = (ARGS.find(a => a.startsWith('--show=')) || '').slice(7);
  if (SHOW && SHOW !== 'jumps') {   // --show=Name;Name : one line per named player
    const want = SHOW.split(';').map(norm);
    ours.filter(o => want.includes(norm(o.name))).forEach(o => console.log(`  ${Y1MODE.padEnd(5)} ${o.name.padEnd(22)} 2027 $${o.y27.toFixed(0).padStart(3)}  2028 $${o.y28.toFixed(0).padStart(3)}  raw $${o.raw.toFixed(0).padStart(3)}  dyn $${o.dyn.toFixed(0).padStart(3)}`));
    return;
  }
  if (SHOW === 'jumps') {   // players whose 2028 line is far above 2027: where the 2028 source matters most
    const j = ours.filter(o => o.y28 > o.y27 * 1.3 && o.y28 >= 12).sort((a, b) => (b.y28 - b.y27) - (a.y28 - a.y27));
    console.log(`2028 source: ${Y1MODE}; ${j.length} players with 2028 >= 1.3x 2027 and >= $12`);
    j.slice(0, 40).forEach(o => console.log(`  ${o.name.padEnd(24)} ${o.type} age ${o.age}  2027 $${o.y27.toFixed(0).padStart(3)}  2028 $${o.y28.toFixed(0).padStart(3)}  raw $${o.raw.toFixed(0).padStart(3)}  dyn $${o.dyn.toFixed(0).padStart(3)}  ${o.team.slice(0, 18)}`));
    return;
  }
  const list = readList(LIST);
  const byName = new Map(ours.map(o => [norm(o.name), o]));
  const matched = [], unmatched = [];
  for (const e of list) { const o = byName.get(norm(e.name)); if (o) matched.push({ ...e, o }); else unmatched.push(e); }

  const out = [];
  const log = s => out.push(s);
  log(`External list: ${path.basename(LIST)} (${list.length} players); matched to league rosters: ${matched.length}; 2028 season from: ${Y1MODE}`);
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

// Single-season Ottoneu lists (same scoring, same $ scale): compare with our 2027 value.
function seasonReport(ours) {
  const byName = new Map(ours.map(o => [norm(o.name), o]));
  const out = [], log = s => out.push(s);
  const rows = [];
  for (const f of FILES) for (const e of readList(f)) {
    const o = byName.get(norm(e.name));
    // Their calculator credits every SP-eligible arm with the SP position bonus, so 40-90 IP swingmen
    // show ~$15-30. Flag them and leave them out of the summary numbers.
    const swing = /SP\/RP/.test(e.pos) && e.pt != null && e.pt < 100;
    rows.push({ ...e, o, swing, file: path.basename(f) });
  }
  const m = rows.filter(r => r.o && !r.swing);
  log(`Single-season lists: ${FILES.map(f => path.basename(f)).join(', ')}`);
  log(`${rows.length} players; on a league roster: ${rows.filter(r => r.o).length}; swingmen left out (SP/RP under 100 IP): ${rows.filter(r => r.swing).length}`);
  const sum = (a, f) => a.reduce((s, r) => s + f(r), 0);
  const corr = a => spearman(a.map(r => r.value), a.map(r => r.o.y27));
  const mad = a => sum(a, r => Math.abs(r.o.y27 - r.value)) / a.length;
  const bias = a => sum(a, r => r.o.y27 - r.value) / a.length;
  log('\n2027 value: ours vs theirs                 n    rank agreement   avg |gap|   avg (ours - theirs)');
  const grp = { all: m, hitters: m.filter(r => r.o.type === 'H'), pitchers: m.filter(r => r.o.type === 'P'),
    'starters (SP)': m.filter(r => r.o.type === 'P' && !r.o.rp), relievers: m.filter(r => r.o.rp),
    'their top 50 by $': m.filter(r => r.value >= m.map(x => x.value).sort((a, b) => b - a)[49]) };
  for (const [g, a] of Object.entries(grp)) if (a.length > 2)
    log(`  ${g.padEnd(30)} ${String(a.length).padStart(4)}      ${corr(a).toFixed(2)}          $${mad(a).toFixed(1).padStart(4)}      ${bias(a) >= 0 ? '+' : '-'}$${Math.abs(bias(a)).toFixed(1)}`);
  const withAav = m.filter(r => r.aav);
  log(`\nMarket check (their AAV = average Ottoneu salary across leagues), n ${withAav.length}:`);
  log(`  rank agreement AAV vs their $: ${spearman(withAav.map(r => r.aav), withAav.map(r => r.value)).toFixed(2)}   AAV vs our $: ${spearman(withAav.map(r => r.aav), withAav.map(r => r.o.y27)).toFixed(2)}`);
  const tag = r => [r.o.prospect ? `prospect FV${r.o.fv}` : '', r.o.flag ? 'playing-time flag' : '', r.o.rp ? 'RP' : '', r.o.age >= 32 ? 'age ' + r.o.age : ''].filter(Boolean).join(', ');
  const fmt = r => `  ${r.name.padEnd(24)} ${r.o.type} theirs $${r.value.toFixed(1).padStart(5)} (${r.pt} ${r.o.type === 'H' ? 'PA' : 'IP'})  ours $${r.o.y27.toFixed(1).padStart(5)}  gap ${(r.o.y27 - r.value >= 0 ? '+' : '-')}$${Math.abs(r.o.y27 - r.value).toFixed(1).padStart(4)}  salary $${r.o.salary}  ${tag(r)}`;
  log('\nWe value much HIGHER for 2027:');
  m.slice().sort((a, b) => (b.o.y27 - b.value) - (a.o.y27 - a.value)).slice(0, 25).forEach(r => log(fmt(r)));
  log('\nWe value much LOWER for 2027:');
  m.slice().sort((a, b) => (a.o.y27 - a.value) - (b.o.y27 - b.value)).slice(0, 25).forEach(r => log(fmt(r)));
  log('\nNot on any league roster (top 15 by their $):');
  rows.filter(r => !r.o).sort((a, b) => b.value - a.value).slice(0, 15).forEach(r => log(`  ${r.name.padEnd(24)} $${r.value.toFixed(1)}  ${r.pos}  AAV ${r.aav == null ? '-' : '$' + r.aav}`));
  const text = out.join('\n');
  const outFile = path.join(ROOT, 'audit', 'cache', 'external_season_check.txt');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, text + '\n');
  console.log(text);
}
