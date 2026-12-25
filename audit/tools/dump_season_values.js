// Prints next season's listed $ for every rostered player as JSON: [{ type, role, value }].
// Loads data/ the way the pages do. Used by prospects-model/outcome_chances.py to match past seasons to today's $.
//   node audit/tools/dump_season_values.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const store = new Map();
const ctx = { Date, Math, JSON, Set, Map, Object, Array, Number, String, parseFloat, parseInt, isNaN, isFinite, Promise, setTimeout,
  console: { log() {}, warn() {}, error() {} },
  localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  window: { location: { hostname: 'local', pathname: '/', protocol: 'http:' } }, document: { getElementById: () => null },
  fetch: async url => {
    const file = path.join(ROOT, url.replace(/^\.\//, '').split('?')[0]);
    if (!fs.existsSync(file)) return { ok: false, status: 404 };
    const text = fs.readFileSync(file, 'utf8');
    return { ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text), headers: { get: () => null } };
  } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'shared.js'), 'utf8'), ctx);
(async () => {
  await vm.runInContext('autoLoadFromRepo()', ctx);
  const rows = vm.runInContext(`(function () {
    if (!isOffseason()) throw new Error('run in the offseason: in-season values are rest-of-season');
    var m = matchPlayers(loadData('ottoneu_roster'), loadData('ottoneu_proj_hitting'), loadData('ottoneu_proj_pitching')), tm = {};
    m.forEach(function (p) { if (p.team !== 'Free Agent') (tm[p.team] = tm[p.team] || []).push(p); });
    var v = calculateAllValues(Object.keys(tm).map(function (n) { return tm[n]; }), null, true);
    return m.filter(function (p) { return p.team !== 'Free Agent' && p.proj; }).map(function (p) {
      return { type: p.type, role: lineupRole(p), value: (v[p.fgId || p.name] || {}).projectedValue || 0 }; });
  })()`, ctx);
  process.stdout.write(JSON.stringify(rows));
})().catch(e => { process.stderr.write(e.stack + '\n'); process.exit(1); });
