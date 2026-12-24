// The model's 2027 -> 2028 step for hitters by age (production loading: blend + carry-forward) next to the
// real next-season change from prospects-model/growth_by_age.py.  Usage: node audit/tools/model_growth_check.js
const fs = require('fs'), path = require('path'), vm = require('vm'); const ROOT = path.join(__dirname, '..', '..');
const store = new Map();
const ctx = { Date, Math, JSON, Set, Map, Object, Array, Number, String, parseFloat, parseInt, isNaN, Promise, setTimeout,
  console: { log() {}, warn() {}, error() {} },
  localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  window: { location: { hostname: 'x', pathname: '/', protocol: 'http:' } }, document: { getElementById: () => null },
  fetch: async u => { const p = path.join(ROOT, u.replace(/^\.\//, '').split('?')[0]); if (!fs.existsSync(p)) return { ok: false, status: 404 };
    const t = fs.readFileSync(p, 'utf8'); return { ok: true, status: 200, text: async () => t, json: async () => JSON.parse(t), headers: { get: () => null } }; } };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(ROOT, 'shared.js'), 'utf8'), ctx);
(async () => {
  await vm.runInContext('autoLoadFromRepo()', ctx);
  const r = vm.runInContext(`(function () {
    var y0 = loadData('ottoneu_proj_hitting'), y1 = loadData('ottoneu_proj_hitting_y1'), ages = loadData('ottoneu_ages') || {};
    var m1 = {}, dup = {}; y1.forEach(function (p) { if (m1[p.name]) dup[p.name] = 1; m1[p.name] = p; });
    var acc = {};
    y0.forEach(function (p) {
      var q = m1[p.name]; if (!q || dup[p.name] || !p.proj || !q.proj || p.proj.pa < 300 || q.proj.pa < 100) return;
      var age = ageInSeason(ages[normalizeName(p.name)] || ages[p.name], 2028); if (age == null) return;
      var b = Math.min(Math.max(age, 22), 35), g = acc[b] = acc[b] || { n: 0, w: 0, obp: 0, slg: 0, hr: 0, r: 0, pa: 0, carried: 0 };
      var a = p.proj, c = q.proj, w = 2 / (1 / a.pa + 1 / c.pa);
      g.n++; g.w += w; g.carried += q.carried ? 1 : 0;
      g.obp += w * (c.obp - a.obp); g.slg += w * (c.slg - a.slg);
      g.hr += w * (c.hr / c.pa - a.hr / a.pa) * 600; g.r += w * (c.r / c.pa - a.r / a.pa) * 600; g.pa += c.pa / a.pa;
    });
    return { acc: acc, step: AGE_STEP.H, attr: DYNASTY_ATTRITION };
  })()`, ctx);
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'prospects-model', 'cache', 'real_growth_by_age.json'), 'utf8'));
  console.log('age 2028   n   carried |  MODEL dOBP   dSLG  dHR/600 PAx  |  REAL dOBP   dSLG  dHR/600 PAx');
  for (const a of Object.keys(r.acc).sort((x, y) => x - y)) {
    const g = r.acc[a], R = real[a] || {};
    const f = (x, d) => (x >= 0 ? '+' : '') + x.toFixed(d);
    console.log(`${String(a).padStart(4)}  ${String(g.n).padStart(6)}  ${String(g.carried).padStart(5)}   |  ${f(g.obp / g.w, 4)} ${f(g.slg / g.w, 4)}  ${f(g.hr / g.w, 2).padStart(5)} ${(g.pa / g.n).toFixed(2)} |  ${R.dOBP != null ? f(R.dOBP, 4) : '   -   '} ${R.dSLG != null ? f(R.dSLG, 4) : ''}  ${R.dHR_per600 != null ? f(R.dHR_per600, 2).padStart(5) : ''} ${R.pa_ratio != null ? R.pa_ratio.toFixed(2) : ''}`);
  }
  console.log('Aging after 2028 (value per year):', JSON.stringify(r.step), 'x attrition', r.attr);
})().catch(e => console.log('ERR', e.stack));
