const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FIX = path.join(__dirname, 'fixtures');
const read = f => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8'));

// statcastdaily.gs loads in plain node: only its I/O functions touch Apps Script globals.
function loadGs() {
  const ctx = { Math, JSON, Object, Array, Number, String, Date, parseFloat, isNaN };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'statcastdaily.gs'), 'utf8'), ctx);
  return name => vm.runInContext(name, ctx);
}
const plain = x => JSON.parse(JSON.stringify(x));
const sortKeys = o => (o && typeof o === 'object' && !Array.isArray(o))
  ? Object.keys(o).sort().reduce((a, k) => (a[k] = sortKeys(o[k]), a), {}) : Array.isArray(o) ? o.map(sortKeys) : o;
const same = (a, b) => assert.strictEqual(JSON.stringify(sortKeys(plain(a))), JSON.stringify(sortKeys(b)));

test('statcastdaily parity: day records from a real game equal Python day_records', () => {
  const get = loadGs();
  same(get('sdDayRecords')(read('game_feed_min.json')), read('game_feed_min.expected.json'));
});

test('statcastdaily parity: Savant board parsers equal Python', () => {
  const get = loadGs();
  const fx = read('savant_min.json');
  same(get('sdParseBat')(fx.text.bat), fx.expected.bat);
  const sw = get('sdParseSwing')(fx.text.swing);
  same(sw.recs, fx.expected.swing);
  same(sw.sides, fx.expected.sides);
  same(get('sdParseStance')(fx.text.stance, sw.recs, sw.sides), fx.expected.stance);
});

test('statcastdaily: doubleheader feeds on one date add', () => {
  const get = loadGs();
  const g = read('game_feed_min.json');
  const one = plain(get('sdDayRecords')(g));
  const two = plain(get('sdMergeDay')(one, plain(get('sdDayRecords')(g))));
  const id = Object.keys(one.hitters)[0];
  assert.deepStrictEqual(two.hitters[id].v, one.hitters[id].v.map(x => 2 * x));
  assert.strictEqual(two.hitters[id].evs.length, 2 * one.hitters[id].evs.length);
});

test('statcastdaily: rerun same date is idempotent', () => {
  const get = loadGs();
  const day = plain(get('sdDayRecords')(read('game_feed_min.json')));
  const add = get('sdAddToSeason');
  const once = plain(add(null, day, 2025));
  const twice = plain(add(plain(once), day, 2025));
  assert.deepStrictEqual(twice, once);
  assert.deepStrictEqual(once.dates, [day.date]);
  assert.strictEqual(once.through, day.date);
});

test('statcastdaily: Savant ranges match the Python checkpoint ranges', () => {
  const get = loadGs();
  same(get('sdSavantRanges')('2026-07-15', '2026-03-26'), {
    14: { window: ['2026-07-01', '2026-07-14'], before: ['2026-03-26', '2026-06-30'] },
    30: { window: ['2026-06-15', '2026-07-14'], before: ['2026-03-26', '2026-06-14'] },
  });
});

test('statcastdaily: no runs Nov-Feb (no regular-season games), runs March-October', () => {
  const get = loadGs();
  const on = get('sdSeasonMonth');
  assert.deepStrictEqual(['2027-03-25', '2027-07-12', '2027-10-01', '2027-11-02', '2028-01-15', '2028-02-28'].map(d => on(d)),
    [true, true, true, false, false, false]);
});
