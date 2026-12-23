/**
 * statcastdaily.gs — Rolling Statcast trends: daily game-feed records + weekly Savant boards.
 *
 * Paste into the SAME Apps Script project as updaters.gs / hotstats.gs. Reuses that project's
 * GITHUB_OWNER / GITHUB_REPO and the GITHUB_TOKEN script property — do NOT redefine them. Pushes go
 * through its own sdPush_ (size-safe sha lookup). Everything here is sd* / SD_*.
 *
 * Writes (same layout as prospects-model/trends_live_files.py):
 *   data/statcast/days/<date>.json      one day of player records (+ names)
 *   data/statcast/season_<year>.json    season-to-date sums, with "dates" and "through"
 *   data/statcast/savant_<year>.json    Savant bat / swing-path / stance, 14 & 30-day windows + before
 * The prior-season baseline (data/statcast/baseline_<year>.json) is built in Python each preseason.
 *
 * Setup: run statcastDailyTest() once (logs, pushes nothing). From Opening Day: a daily trigger
 * (~7am ET) on statcastDaily and a weekly one (Monday ~8am ET) on statcastWeekly.
 * The pure functions (sdDayRecords … sdSavantRanges) mirror psmodel/trends.py and savant_bat.py;
 * audit/test/statcastdaily.test.js holds them to the Python output on a real game and real boards.
 */

var SD_TZ = 'America/New_York';
var SD_MAX_DAYS_PER_RUN = 3;          // catch-up after missed runs, bounded to stay under 6 minutes
var SD_SAVANT_SLEEP_MS = 10000;       // 10 s between Savant requests (user's rule)
var SD_H_FIELDS = ['pa', 'ab', 'h', 'd2', 'd3', 'hr', 'bb', 'hbp', 'sf',
  'pitches', 'swings', 'whiffs', 'zone', 'zswings', 'zcontact', 'ooz', 'chases',
  'bbe', 'ev_sum', 'ev_sq', 'la_sum', 'la_sq', 'hard', 'barrels', 'sweet', 'pulled_air',
  'air_bbe', 'air_ev_sum', 'air_ev_sq'];   // fly balls + line drives
var SD_P_FIELDS = ['bf', 'outs', 'er', 'h', 'bb', 'hbp', 'k',
  'pitches', 'swings', 'whiffs', 'called', 'zone', 'ooz', 'chases',
  'bip_a', 'hard_a', 'barrels_a'];   // contact allowed (luck gap)
var SD_FB_FIELDS = ['n', 'speed_sum', 'speed_sq', 'spin_sum', 'spin_sq', 'ivb_sum', 'ivb_sq', 'ext_sum', 'ext_sq'];
var SD_B_FIELDS = ['swings', 'bs_sum', 'sl_sum', 'hard_sw', 'sq_up', 'blast'];
var SD_A_FIELDS = ['sw', 'aa_sum', 'adir_sum', 'tilt_sum', 'ideal_sum'];
var SD_S_FIELDS = ['st_n', 'foot_sum', 'angle_sum', 'depth_sum', 'off_sum'];
var SD_WHIFF = { S: 1, W: 1, M: 1, Q: 1 };
var SD_CONTACT = { F: 1, T: 1, L: 1, O: 1, R: 1, X: 1, D: 1, E: 1 };
var SD_IN_PLAY = { X: 1, D: 1, E: 1 };
var SD_FASTBALLS = { FF: 1, SI: 1, FC: 1 };
var SD_AIR = { line_drive: 1, fly_ball: 1 };
var SD_H_BOX = [['pa', 'plateAppearances'], ['ab', 'atBats'], ['h', 'hits'], ['d2', 'doubles'], ['d3', 'triples'],
  ['hr', 'homeRuns'], ['bb', 'baseOnBalls'], ['hbp', 'hitByPitch'], ['sf', 'sacFlies']];
var SD_P_BOX = [['bf', 'battersFaced'], ['outs', 'outs'], ['er', 'earnedRuns'], ['h', 'hits'],
  ['bb', 'baseOnBalls'], ['hbp', 'hitByPitch'], ['k', 'strikeOuts']];

// ── Pure functions (node-testable) ──────────────────────────────────────────
function sdNum_(x) {
  if (x === null || x === undefined || x === '') return null;
  var n = Number(x);
  return isNaN(n) ? null : n;
}
function sdZeros_(n) { var a = []; for (var i = 0; i < n; i++) a.push(0); return a; }

function sdIsBarrel(ev, la) {
  if (ev === null || la === null || ev < 98.0) return false;
  var x = Math.min(ev, 116.0) - 98.0;
  return (26.0 - x) <= la && la <= (30.0 + x * (20.0 / 18.0));
}
function sdSweet(la) {
  if (la === null) return 0.0;
  if (la > 8.0 && la < 32.0) return 1.0;
  return (la === 8.0 || la === 32.0) ? 0.5 : 0.0;
}
function sdAngle(x, y, side) {
  if (x === null || y === null || (side !== 'R' && side !== 'L') || y >= 198.27) return null;
  var a = Math.atan((x - 125.42) / (198.27 - y)) * 180 / Math.PI;
  return side === 'L' ? -a : a;
}

function sdHitter_(rec, id) {
  return rec.hitters[id] || (rec.hitters[id] = { v: sdZeros_(SD_H_FIELDS.length), evs: [] });
}
function sdPitcher_(rec, id) {
  return rec.pitchers[id] || (rec.pitchers[id] = { v: sdZeros_(SD_P_FIELDS.length), fb: {}, mix: {}, pt: {} });
}
function sdInc_(v, fields, name, x) { v[fields.indexOf(name)] += x ? (x === true ? 1 : x) : 0; }

function sdAddPitch_(rec, batter, pitcher, side, e) {
  var det = e.details || {}, pd = e.pitchData || {};
  var code = det.code, zone = pd.zone;
  var inZone = zone !== null && zone !== undefined && zone >= 1 && zone <= 9;
  var outZone = zone !== null && zone !== undefined && zone >= 11;
  var swing = !!(SD_WHIFF[code] || SD_CONTACT[code]);
  var whiff = !!(SD_WHIFF[code] || code === 'T');
  var ptype = (det.type || {}).code;
  var H = SD_H_FIELDS, P = SD_P_FIELDS, v;
  if (batter !== null && batter !== undefined) {
    var hv = sdHitter_(rec, String(batter));
    v = hv.v;
    sdInc_(v, H, 'pitches', 1);
    sdInc_(v, H, 'swings', swing);
    sdInc_(v, H, 'whiffs', whiff);
    sdInc_(v, H, 'zone', inZone);
    sdInc_(v, H, 'zswings', swing && inZone);
    sdInc_(v, H, 'zcontact', (swing && !whiff) && inZone);
    sdInc_(v, H, 'ooz', outZone);
    sdInc_(v, H, 'chases', swing && outZone);
    var hd = e.hitData || {};
    var ev = sdNum_(hd.launchSpeed), la = sdNum_(hd.launchAngle);
    if (SD_IN_PLAY[code] && ev !== null) {
      sdInc_(v, H, 'bbe', 1);
      v[H.indexOf('ev_sum')] += ev;
      v[H.indexOf('ev_sq')] += ev * ev;
      hv.evs.push(ev);
      sdInc_(v, H, 'hard', ev >= 95.0);
      sdInc_(v, H, 'barrels', sdIsBarrel(ev, la));
      v[H.indexOf('sweet')] += sdSweet(la);
      if (la !== null) { v[H.indexOf('la_sum')] += la; v[H.indexOf('la_sq')] += la * la; }
      var co = hd.coordinates || {};
      var ang = sdAngle(sdNum_(co.coordX), sdNum_(co.coordY), side);
      sdInc_(v, H, 'pulled_air', ang !== null && ang < -15.0 && !!SD_AIR[hd.trajectory]);
      if (SD_AIR[hd.trajectory]) {
        sdInc_(v, H, 'air_bbe', 1);
        v[H.indexOf('air_ev_sum')] += ev;
        v[H.indexOf('air_ev_sq')] += ev * ev;
      }
    }
  }
  if (pitcher !== null && pitcher !== undefined) {
    var pr = sdPitcher_(rec, String(pitcher));
    v = pr.v;
    sdInc_(v, P, 'pitches', 1);
    sdInc_(v, P, 'swings', swing);
    sdInc_(v, P, 'whiffs', whiff);
    sdInc_(v, P, 'called', code === 'C');
    sdInc_(v, P, 'zone', inZone);
    sdInc_(v, P, 'ooz', outZone);
    sdInc_(v, P, 'chases', swing && outZone);
    var hda = e.hitData || {}, eva = sdNum_(hda.launchSpeed), laa = sdNum_(hda.launchAngle);
    if (SD_IN_PLAY[code] && eva !== null) {
      sdInc_(v, P, 'bip_a', 1);
      sdInc_(v, P, 'hard_a', eva >= 95.0);
      sdInc_(v, P, 'barrels_a', sdIsBarrel(eva, laa));
    }
    if (ptype) pr.mix[ptype] = (pr.mix[ptype] || 0) + 1;
    var br = pd.breaks || {}, spin = sdNum_(br.spinRate);
    // pitch-type block: [n, spin_sum, spin_sq, swings, whiffs] for pitches with speed, spin and both breaks
    if (ptype && spin !== null && sdNum_(pd.startSpeed) !== null && sdNum_(br.breakVerticalInduced) !== null &&
        sdNum_(br.breakHorizontal) !== null) {
      var pt = pr.pt[ptype] || (pr.pt[ptype] = [0, 0, 0, 0, 0]);
      pt[0] += 1; pt[1] += spin; pt[2] += spin * spin; pt[3] += swing ? 1 : 0; pt[4] += whiff ? 1 : 0;
    }
    if (SD_FASTBALLS[ptype]) {
      var vals = [sdNum_(pd.startSpeed), sdNum_(br.spinRate), sdNum_(br.breakVerticalInduced), sdNum_(pd.extension)];
      if (vals[0] !== null) {
        var fb = pr.fb[ptype] || (pr.fb[ptype] = sdZeros_(SD_FB_FIELDS.length));
        fb[0] += 1;
        for (var i = 0; i < vals.length; i++) {
          if (vals[i] !== null) { fb[1 + 2 * i] += vals[i]; fb[2 + 2 * i] += vals[i] * vals[i]; }
        }
      }
    }
  }
}

// One game feed -> {date, hitters: {id: {v, evs}}, pitchers: {id: {v, fb, mix}}} (= trends.day_records).
function sdDayRecords(game) {
  var rec = { date: (((game || {}).gameData || {}).datetime || {}).officialDate || null, hitters: {}, pitchers: {} };
  var live = game.liveData || {};
  ((live.plays || {}).allPlays || []).forEach(function (pl) {
    var m = pl.matchup || {};
    var batter = (m.batter || {}).id, pitcher = (m.pitcher || {}).id, side = (m.batSide || {}).code;
    (pl.playEvents || []).forEach(function (e) { if (e.isPitch) sdAddPitch_(rec, batter, pitcher, side, e); });
  });
  var teams = (live.boxscore || {}).teams || {};
  Object.keys(teams).forEach(function (t) {
    var players = teams[t].players || {};
    Object.keys(players).forEach(function (k) {
      var pl = players[k], pid = String((pl.person || {}).id);
      var st = pl.stats || {}, bat = st.batting || {}, pit = st.pitching || {};
      if (bat.plateAppearances) {
        var hv = sdHitter_(rec, pid).v;
        SD_H_BOX.forEach(function (f) { hv[SD_H_FIELDS.indexOf(f[0])] += bat[f[1]] || 0; });
      }
      if (pit.battersFaced) {
        var pv = sdPitcher_(rec, pid).v;
        SD_P_BOX.forEach(function (f) { pv[SD_P_FIELDS.indexOf(f[0])] += pit[f[1]] || 0; });
      }
    });
  });
  return rec;
}

function sdAddVec_(a, b) { return a.map(function (x, i) { return x + b[i]; }); }
function sdMergePlayers_(dst, src) {
  Object.keys(src.hitters).forEach(function (id) {
    var a = dst.hitters[id], b = src.hitters[id];
    dst.hitters[id] = a ? { v: sdAddVec_(a.v, b.v), evs: a.evs.concat(b.evs) } : JSON.parse(JSON.stringify(b));
  });
  Object.keys(src.pitchers).forEach(function (id) {
    var a = dst.pitchers[id], b = src.pitchers[id];
    if (!a) { dst.pitchers[id] = JSON.parse(JSON.stringify(b)); return; }
    a.v = sdAddVec_(a.v, b.v);
    Object.keys(b.fb).forEach(function (t) { a.fb[t] = a.fb[t] ? sdAddVec_(a.fb[t], b.fb[t]) : b.fb[t].slice(); });
    Object.keys(b.mix).forEach(function (t) { a.mix[t] = (a.mix[t] || 0) + b.mix[t]; });
    a.pt = a.pt || {};
    Object.keys(b.pt || {}).forEach(function (t) { a.pt[t] = a.pt[t] ? sdAddVec_(a.pt[t], b.pt[t]) : b.pt[t].slice(); });
  });
  return dst;
}
// Sum of two records for the same date (doubleheaders / a full slate). Inputs are not mutated.
function sdMergeDay(a, b) { return sdMergePlayers_(JSON.parse(JSON.stringify(a)), b); }

// Adds one day to the season-to-date file. A date already counted is a no-op (reruns are safe).
function sdAddToSeason(season, day, year) {
  var s = season || { season: year, through: null, dates: [], hitters: {}, pitchers: {} };
  if (s.dates.indexOf(day.date) >= 0 || (s.through && day.date <= s.through)) return s;
  sdMergePlayers_(s, day);
  s.dates.push(day.date);
  s.dates.sort();
  s.through = day.date;
  return s;
}

// Regular-season games happen March through October; the daily job is a no-op otherwise.
function sdSeasonMonth(date) {
  var m = Number(date.slice(5, 7));
  return m >= 3 && m <= 10;
}

function sdShift(date, days) {
  var d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
// Windows end the day before as-of; "before" runs from the season's first day to the window's eve.
function sdSavantRanges(asof, seasonStart) {
  var eve = sdShift(asof, -1), out = {};
  [14, 30].forEach(function (w) {
    var ws = sdShift(asof, -w);
    out[w] = { window: [ws, eve], before: [seasonStart, sdShift(ws, -1)] };
  });
  return out;
}

// Minimal RFC-4180 CSV -> array of objects (quoted fields may hold commas).
function sdParseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  var rows = [], row = [], field = '', q = false;
  for (var i = 0; i < text.length; i++) {
    var c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = ''; rows.push(row); row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  rows = rows.filter(function (r) { return !(r.length === 1 && r[0] === ''); });
  if (!rows.length) return [];
  var head = rows[0];
  return rows.slice(1).map(function (r) {
    var o = {};
    head.forEach(function (h, j) { o[h] = r[j]; });
    return o;
  });
}
function sdF_(x) { var n = parseFloat(x); return isNaN(n) ? 0.0 : n; }

function sdParseBat(text) {
  var out = {};
  sdParseCsv(text).forEach(function (r) {
    var n = sdF_(r.swings_competitive);
    if (n <= 0) return;
    var vals = { swings: n, bs_sum: sdF_(r.avg_bat_speed) * n, sl_sum: sdF_(r.swing_length) * n,
      hard_sw: sdF_(r.hard_swing_rate) * n, sq_up: sdF_(r.squared_up_per_swing) * n, blast: sdF_(r.blast_per_swing) * n };
    out[String(r.id)] = { v: SD_B_FIELDS.map(function (f) { return vals[f]; }) };
  });
  return out;
}
// Switch hitters keep only the side they swung from most in the range (= savant_bat.parse_swing).
function sdParseSwing(text) {
  var best = {};
  sdParseCsv(text).forEach(function (r) {
    var n = sdF_(r.competitive_swings);
    if (n > 0 && n > (best[r.id] ? best[r.id][0] : 0)) best[r.id] = [n, r];
  });
  var recs = {}, sides = {};
  Object.keys(best).forEach(function (id) {
    var n = best[id][0], r = best[id][1];
    var vals = { sw: n, aa_sum: sdF_(r.attack_angle) * n, adir_sum: sdF_(r.attack_direction) * n,
      tilt_sum: sdF_(r.swing_tilt) * n, ideal_sum: sdF_(r.ideal_attack_angle_rate) * n };
    recs[String(id)] = { v: SD_A_FIELDS.map(function (f) { return vals[f]; }) };
    sides[String(id)] = r.side;
  });
  return { recs: recs, sides: sides };
}
function sdParseStance(text, swingRecs, sides) {
  var out = {};
  sdParseCsv(text).forEach(function (r) {
    var id = String(r.id);
    if (!swingRecs[id] || sides[id] !== r.side) return;
    var n = swingRecs[id].v[SD_A_FIELDS.indexOf('sw')];
    var vals = { st_n: n, foot_sum: sdF_(r.avg_foot_sep) * n, angle_sum: sdF_(r.avg_stance_angle) * n,
      depth_sum: sdF_(r.avg_batter_y_position) * n, off_sum: sdF_(r.avg_batter_x_position) * n };
    out[id] = { v: SD_S_FIELDS.map(function (f) { return vals[f]; }) };
  });
  return out;
}

// ── Apps Script I/O ─────────────────────────────────────────────────────────
function sdToken_() { return PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN'); }

// Raw file text from the repo (the contents API's JSON form stops at 1 MB; the season file outgrows it).
function sdGetRaw_(token, path) {
  var r = UrlFetchApp.fetch('https://api.github.com/repos/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/contents/' + path,
    { headers: { Authorization: 'token ' + token, Accept: 'application/vnd.github.raw' }, muteHttpExceptions: true });
  if (r.getResponseCode() === 404) return null;
  if (r.getResponseCode() !== 200) throw new Error('GitHub read failed (' + r.getResponseCode() + ') ' + path);
  return r.getContentText();
}

// Sha for any size. getFileSha in updaters.gs uses the default media type, which GitHub refuses for
// files over 1 MB (the season file passes that by August), and a PUT without a sha then fails.
function sdSha_(token, path) {
  var r = UrlFetchApp.fetch('https://api.github.com/repos/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/contents/' + path,
    { headers: { Authorization: 'token ' + token, Accept: 'application/vnd.github.object' }, muteHttpExceptions: true });
  return r.getResponseCode() === 200 ? JSON.parse(r.getContentText()).sha : null;
}
function sdPush_(token, path, text, message) {
  var payload = { message: message, content: Utilities.base64Encode(text, Utilities.Charset.UTF_8),
    committer: { name: 'Apps Script Bot', email: 'bot@example.com' } };
  var sha = sdSha_(token, path);
  if (sha) payload.sha = sha;
  var r = UrlFetchApp.fetch('https://api.github.com/repos/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/contents/' + path,
    { method: 'put', headers: { Authorization: 'token ' + token, 'Content-Type': 'application/json' },
      payload: JSON.stringify(payload), muteHttpExceptions: true });
  var code = r.getResponseCode();
  if (code !== 200 && code !== 201) throw new Error('GitHub push failed (' + code + ') ' + path + ': ' + r.getContentText().slice(0, 200));
}

function sdFetchJson_(url) {
  var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('fetch failed (' + r.getResponseCode() + ') ' + url);
  return JSON.parse(r.getContentText());
}

function sdFinalGames_(date) {
  var s = sdFetchJson_('https://statsapi.mlb.com/api/v1/schedule?sportId=1&gameType=R&date=' + date);
  var pks = [];
  (s.dates || []).forEach(function (d) {
    (d.games || []).forEach(function (g) { if ((g.status || {}).abstractGameState === 'Final') pks.push(g.gamePk); });
  });
  return pks;
}

// Builds one date's day file from MLB game feeds: {date, hitters, pitchers, names}, or null if no games.
function sdBuildDay_(date) {
  var pks = sdFinalGames_(date), day = null, names = {};
  pks.forEach(function (pk) {
    var g = sdFetchJson_('https://statsapi.mlb.com/api/v1.1/game/' + pk + '/feed/live');
    var r = sdDayRecords(g);
    r.date = date;
    day = day ? sdMergeDay(day, r) : r;
    var players = (g.gameData || {}).players || {};
    Object.keys(players).forEach(function (k) { names[String(players[k].id)] = players[k].fullName; });
  });
  if (!day) return null;
  day.names = {};
  Object.keys(day.hitters).concat(Object.keys(day.pitchers)).forEach(function (id) {
    if (names[id]) day.names[id] = names[id];
  });
  return day;
}

function sdRunDaily_(push, onlyDate) {
  var token = sdToken_();
  var yesterday = sdShift(Utilities.formatDate(new Date(), SD_TZ, 'yyyy-MM-dd'), -1);
  if (!onlyDate && !sdSeasonMonth(yesterday)) { Logger.log('Off-season: nothing to do.'); return null; }
  var year = Number((onlyDate || yesterday).slice(0, 4));
  var seasonPath = 'data/statcast/season_' + year + '.json';
  var text = onlyDate ? null : sdGetRaw_(token, seasonPath);
  var season = text ? JSON.parse(text) : null;
  var dates = [];
  if (onlyDate) dates = [onlyDate];
  else {
    var d = season && season.through ? sdShift(season.through, 1) : yesterday;
    while (d <= yesterday && dates.length < SD_MAX_DAYS_PER_RUN) { dates.push(d); d = sdShift(d, 1); }
  }
  dates.forEach(function (date) {
    var day = sdBuildDay_(date);
    if (!day) {
      Logger.log(date + ': no final regular-season games');
      if (season) season.through = date;    // an off day still counts as processed
      return;
    }
    var names = day.names;
    delete day.names;
    season = sdAddToSeason(season, day, year);
    day.names = names;
    Logger.log(date + ': ' + Object.keys(day.hitters).length + ' hitters, ' + Object.keys(day.pitchers).length + ' pitchers');
    if (push) sdPush_(token, 'data/statcast/days/' + date + '.json', JSON.stringify(day), 'Statcast day ' + date);
  });
  if (push && season && dates.length) {
    sdPush_(token, seasonPath, JSON.stringify(season), 'Statcast season through ' + season.through);
  }
  return season;
}

function sdSavantBoards_(year, start, end) {
  var q = '&dateStart=' + start + '&dateEnd=' + end + '&gameType=Regular&minSwings=1&seasonStart=' + year +
    '&seasonEnd=' + year + '&type=batter&csv=true';
  var get = function (url) {
    Utilities.sleep(SD_SAVANT_SLEEP_MS);
    var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('Savant ' + r.getResponseCode() + ' ' + url);
    return r.getContentText();
  };
  var bat = sdParseBat(get('https://baseballsavant.mlb.com/leaderboard/bat-tracking?minGroupSwings=1' + q));
  var sw = sdParseSwing(get('https://baseballsavant.mlb.com/leaderboard/bat-tracking/swing-path-attack-angle?x=1' + q));
  var st = sdParseStance(get('https://baseballsavant.mlb.com/visuals/batting-stance?x=1' + q), sw.recs, sw.sides);
  return { bat: bat, swing: sw.recs, stance: st };
}

function sdRunWeekly_(push) {
  var token = sdToken_();
  var today = Utilities.formatDate(new Date(), SD_TZ, 'yyyy-MM-dd');
  var year = Number(today.slice(0, 4));
  var text = sdGetRaw_(token, 'data/statcast/season_' + year + '.json');
  if (!text) { Logger.log('No season file yet — run statcastDaily first.'); return null; }
  var start = JSON.parse(text).dates[0];
  var out = { season: year, asof: today, windows: {}, before: {} };
  var ranges = sdSavantRanges(today, start);
  Object.keys(ranges).forEach(function (w) {
    var r = ranges[w];
    out.windows[w] = { range: r.window };
    var b = sdSavantBoards_(year, r.window[0], r.window[1]);
    Object.keys(b).forEach(function (k) { out.windows[w][k] = b[k]; });
    out.before[w] = { range: r.before, bat: {}, swing: {}, stance: {} };
    if (r.before[1] >= r.before[0]) {
      var bb = sdSavantBoards_(year, r.before[0], r.before[1]);
      Object.keys(bb).forEach(function (k) { out.before[w][k] = bb[k]; });
    }
  });
  Logger.log('Savant windows as of ' + today + ': 14-day bat rows ' + Object.keys(out.windows[14].bat).length);
  if (push) sdPush_(token, 'data/statcast/savant_' + year + '.json', JSON.stringify(out), 'Statcast Savant ' + today);
  return out;
}

function statcastDaily() { sdRunDaily_(true); }
function statcastWeekly() { sdRunWeekly_(true); }
// Builds one past date and logs it; pushes nothing. Run once after pasting.
function statcastDailyTest() { sdRunDaily_(false, '2026-07-12'); }
