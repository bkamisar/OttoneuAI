"""Hypotheses from expert Statcast articles (Dec 2026), tested like trends_run.py:
fit 2021-24, holdout 2025-26, matched controls, same verdict rule. Exploratory: nothing
here changes the live calibration.

  1. HR grading: every existing signal re-graded on rest-of-season HR rate (hitters;
     K% for pitchers) instead of OPS / ERA.
  2. New change signals: barrels per PA, launch-angle tightness (sd of LA, lower = better),
     fly-ball / line-drive exit velocity.
  3. Luck gap: contact quality vs results. At each checkpoint, season-to-date OPS (ERA) vs
     an expected OPS (ERA) fitted on 2021-24 from skill inputs (contact quality, xBA, walk,
     whiff, ball-in-play rates). Unlucky = results well below expected (buy); lucky = well
     above (sell). Pitchers also: share of balls-in-play outs that were "lucky" (xBA > .250).
     Graded against hitters with the same season-to-date OPS (ERA) quintile and sample.

Phases (checkpointed in cache/trends/, --force redoes all):
  bip_<s>.json.gz       every ball in play from the cached game feeds (one pass, no network)
  extra days (memory)   per player-day: air EV, xBA, contact allowed (xBA table from 2021-24)
  evalhyp_<s>.json      checkpoint rows for the new change signals
  luck_<s>.json         season-to-date / rest-of-season rows for the luck tests
Writes cache/statcast_hyp_report.txt and cache/trends/hyp_results.json.
Usage: python trends_hyp.py [--force]
"""
import argparse
import gzip
import json
import os
import random
import time

import numpy as np

import trends_days
import trends_run as tr
from psmodel import http, pbp, tracking, trends, metrics as pm

OUT = trends_days.OUT_DIR
REPORT = os.path.join(http.CACHE_DIR, "statcast_hyp_report.txt")
RESULT = os.path.join(OUT, "hyp_results.json")
SEASONS = [2020, 2021, 2022, 2023, 2024, 2025, 2026]
HITS = {"single", "double", "triple", "home_run"}
AIR = {"fly_ball", "line_drive"}
H_X = ["air_n", "air_ev", "air_ev2", "x_bip", "xba_sum", "bip_hits"]
P_X = ["c_bip", "c_hard", "c_barrels", "c_xba_sum", "c_bip_outs", "c_lucky", "c_bip_hits"]
NEW = {
    "h_barrel_pa": trends._rate("H", ["barrels"], "pa", 1, 100),
    "h_la_sd": {"role": "H", "kind": "sd", "n": "bbe", "sum": "la_sum", "sq": "la_sq", "better": -1, "base_min": 50},
    "h_air_ev": {"role": "H", "kind": "mean", "n": "air_n", "sum": "air_ev", "sq": "air_ev2", "better": 1, "base_min": 30},
}


def _cached(path, force, build, gz=False):
    op = (lambda p, m: gzip.open(p, m + "t", encoding="utf-8")) if gz else (lambda p, m: open(p, m, encoding="utf-8"))
    if os.path.exists(path) and not force:
        with op(path, "r") as fh:
            return json.load(fh)
    t0 = time.time()
    data = build()
    with op(path + ".tmp", "w") as fh:
        json.dump(data, fh, separators=(",", ":"))
    os.replace(path + ".tmp", path)
    print(f"  wrote {os.path.basename(path)} ({time.time() - t0:.0f}s)", flush=True)
    return data


# ── Phase 1: balls in play ───────────────────────────────────────────────────
def bip(season, force):
    """[[date, batter, pitcher, ev, la, air, hit, out], ...] for every tracked ball in play."""
    def build():
        rows = []
        for pk in tracking.season_games(season, 1):
            g = pbp.load_game(season, 1, pk)
            if not g:
                continue
            date = ((g.get("gameData") or {}).get("datetime") or {}).get("officialDate")
            if not date:
                continue
            for pl in (g.get("liveData") or {}).get("plays", {}).get("allPlays", []):
                m = pl.get("matchup") or {}
                bat, pit = (m.get("batter") or {}).get("id"), (m.get("pitcher") or {}).get("id")
                evt = (pl.get("result") or {}).get("eventType") or ""
                for e in pl.get("playEvents") or []:
                    if not e.get("isPitch") or (e.get("details") or {}).get("code") not in pm.IN_PLAY:
                        continue
                    hd = e.get("hitData") or {}
                    ev, la = hd.get("launchSpeed"), hd.get("launchAngle")
                    if ev is None or la is None or bat is None or pit is None:
                        continue
                    hit = evt in HITS
                    out = not hit and "error" not in evt
                    rows.append([date, str(bat), str(pit), round(float(ev), 1), round(float(la), 1),
                                 int(hd.get("trajectory") in AIR), int(hit), int(out)])
        return rows
    return _cached(os.path.join(OUT, f"bip_{season}.json.gz"), force, build, gz=True)


def xba_table(bips):
    """xBA by (EV, LA) from 2021-24 balls in play: 3x3 bins, falling back to 6x6, then the league rate."""
    fine, coarse, tot = {}, {}, [0, 0]
    for rows in bips:
        for r in rows:
            for d, k in ((fine, (int(r[3] // 3), int(r[4] // 3))), (coarse, (int(r[3] // 6), int(r[4] // 6)))):
                c = d.setdefault(k, [0, 0])
                c[0] += 1
                c[1] += r[6]
            tot[0] += 1
            tot[1] += r[6]
    base = tot[1] / tot[0]

    def xba(ev, la):
        c = fine.get((int(ev // 3), int(la // 3)))
        if c and c[0] >= 25:
            return c[1] / c[0]
        c = coarse.get((int(ev // 6), int(la // 6)))
        return c[1] / c[0] if c and c[0] >= 25 else base
    return xba


def extra_days(rows, xba):
    """{date: {"h": {pid: H_X vec}, "p": {pid: P_X vec}}}"""
    out = {}
    for date, bat, pit, ev, la, air, hit, o in rows:
        d = out.setdefault(date, {"h": {}, "p": {}})
        x = xba(ev, la)
        h = d["h"].setdefault(bat, [0.0] * len(H_X))
        if air:
            h[0] += 1; h[1] += ev; h[2] += ev * ev
        h[3] += 1; h[4] += x; h[5] += hit
        p = d["p"].setdefault(pit, [0.0] * len(P_X))
        p[0] += 1; p[1] += ev >= trends.HARD_EV; p[2] += pm.is_barrel(ev, la); p[3] += x
        p[4] += o; p[5] += o and x > 0.25; p[6] += hit
    return out


def _register():
    for i, f in enumerate(H_X):
        trends._HI[f] = len(trends.H_FIELDS) + i
    for i, f in enumerate(P_X):
        trends._PI[f] = len(trends.P_FIELDS) + i


def augmented_days(season, extra):
    days = trends_days.load_days(season)
    for date, d in days.items():
        ex = extra.get(date, {"h": {}, "p": {}})
        for pid, r in d["hitters"].items():
            r["v"] = r["v"][:len(trends.H_FIELDS)] + ex["h"].get(pid, [0.0] * len(H_X))
        for pid, r in d["pitchers"].items():
            r["v"] = r["v"][:len(trends.P_FIELDS)] + ex["p"].get(pid, [0.0] * len(P_X))
    return days


# ── Phase 2: new change signals ──────────────────────────────────────────────
def eval_hyp(season, days, prior_days, force):
    def build():
        prior = trends.sum_days(prior_days, "0000", "9999")
        rows = []
        for cp in tr.CHECKPOINTS:
            rows.extend(trends.checkpoint_rows(season, f"{season}-{cp}", days, prior, metrics=NEW))
        return rows
    return _cached(os.path.join(OUT, f"evalhyp_{season}.json"), force, build)


# ── Phase 3: luck rows ───────────────────────────────────────────────────────
def _hfeat(rec):
    v = dict(zip(trends.H_FIELDS + H_X, rec["v"]))
    pa, bbe = v["pa"], v["bbe"]
    if not pa or not bbe or not v["x_bip"] or not v["swings"]:
        return None
    evs = rec.get("evs") or []
    return [(v["bb"] + v["hbp"]) / pa, bbe / pa, v["hard"] / bbe, v["barrels"] / bbe, v["sweet"] / bbe,
            v["ev_sum"] / bbe, v["xba_sum"] / v["x_bip"], v["whiffs"] / v["swings"],
            v["chases"] / v["ooz"] if v["ooz"] else 0.0,
            trends._quantile(evs, 0.9) if evs else v["ev_sum"] / bbe]


def _pfeat(rec):
    v = dict(zip(trends.P_FIELDS + P_X, rec["v"]))
    if not v["bf"] or not v["c_bip"] or not v["pitches"] or not v["swings"]:
        return None
    return [v["k"] / v["bf"], (v["bb"] + v["hbp"]) / v["bf"], v["c_hard"] / v["c_bip"], v["c_barrels"] / v["c_bip"],
            v["c_xba_sum"] / v["c_bip"], v["whiffs"] / v["swings"], (v["called"] + v["whiffs"]) / v["pitches"]]


def _lucky_share(rec):
    v = dict(zip(trends.P_FIELDS + P_X, rec["v"]))
    return v["c_lucky"] / v["c_bip_outs"] if v["c_bip_outs"] else None


def luck_rows(season, days, force):
    def build():
        start = min(days)
        rows = []
        for cp in tr.CHECKPOINTS:
            date = f"{season}-{cp}"
            ytd = trends.sum_days(days, start, trends._shift(date, -1))
            ros = trends.sum_days(days, date, "9999-12-31")
            for role, g, feat in (("H", "hitters", _hfeat), ("P", "pitchers", _pfeat)):
                f, lo = trends.GRADE_MIN[role]
                for pid, rec in ytd[g].items():
                    oy, orr = trends.outcome(role, rec), trends.outcome(role, ros[g].get(pid))
                    if oy["n"] < lo or orr["n"] < lo:
                        continue
                    key = "ops" if role == "H" else "era"
                    x = feat(rec)
                    if x is None or oy[key] is None or orr[key] is None:
                        continue
                    xp = trends.luck_features(role, rec)
                    if xp is None:
                        continue
                    rows.append({"season": season, "cp": cp, "role": role, "pid": pid, "n": oy["n"], "y": oy[key],
                                 "ros": orr[key], "x": x, "xp": xp, "hr_ytd": oy.get("hr_rate"),
                                 "lucky": _lucky_share(rec) if role == "P" else None})
        return rows
    return _cached(os.path.join(OUT, f"luck2_{season}.json"), force, build)


def _strata(rows):
    """Season-to-date result quintile and sample tercile within season, checkpoint, role."""
    groups = {}
    for r in rows:
        groups.setdefault((r["season"], r["cp"], r["role"]), []).append(r)
    for g in groups.values():
        for key, k, name in (("y", 5, "q"), ("n", 3, "nb")):
            order = sorted(g, key=lambda r: r[key])
            for i, r in enumerate(order):
                r[name] = min(k - 1, i * k // len(order))


def _skey(r):
    """Control stratum; with --prior also last season's level tercile (or 'none')."""
    return (r["season"], r["cp"], r["role"], r["q"], r["nb"], r.get("pb"))


PRIOR_MIN = {"H": 200, "P": 150}     # PA / outs last season to count as a prior level


def add_prior(rows):
    """r["pb"] = last season's OPS / ERA tercile within season, checkpoint, role; 3 = no prior level."""
    prior = {}
    for s in {r["season"] for r in rows}:
        tot = trends.sum_days(trends_days.load_days(s - 1), "0000", "9999")
        for role, g in (("H", "hitters"), ("P", "pitchers")):
            for pid, rec in tot[g].items():
                o = trends.outcome(role, rec)
                val = o["ops"] if role == "H" else o["era"]
                if val is not None and o["n"] >= PRIOR_MIN[role]:
                    prior[(s, role, pid)] = val
    groups = {}
    for r in rows:
        r["prior"] = prior.get((r["season"], r["role"], r["pid"]))
        groups.setdefault((r["season"], r["cp"], r["role"]), []).append(r)
    for g in groups.values():
        have = sorted((r for r in g if r["prior"] is not None), key=lambda r: r["prior"])
        for i, r in enumerate(have):
            r["pb"] = min(2, i * 3 // len(have))
        for r in g:
            r.setdefault("pb", 3)


def _grade_flags(rows, flagged, boot):
    pool = {}
    for r in rows:
        if id(r) not in flagged:
            pool.setdefault(_skey(r), []).append(r["imp"])
    pairs = []
    for r in rows:
        if id(r) in flagged:
            xs = pool.get(_skey(r))
            if xs:
                pairs.append((r, sum(xs) / len(xs), sum(x > 0 for x in xs) / len(xs)))
    if not pairs:
        return {"n": 0, "lift": None, "lift_ci": None, "hit_rate": None, "ctrl_hit_rate": None}
    n = len(pairs)
    res = {"n": n, "lift": sum(r["imp"] - c for r, c, _ in pairs) / n, "lift_ci": None,
           "hit_rate": sum(r["imp"] > 0 for r, _, _ in pairs) / n, "ctrl_hit_rate": sum(h for *_, h in pairs) / n}
    if boot:
        by = {}
        for r, c, _ in pairs:
            by.setdefault((r["season"], r["pid"]), []).append(r["imp"] - c)
        groups, rng, stats = list(by.values()), random.Random(0), []
        for _ in range(boot):
            flat = [x for g in (groups[rng.randrange(len(groups))] for _ in groups) for x in g]
            stats.append(sum(flat) / len(flat))
        stats.sort()
        res["lift_ci"] = [stats[int(0.025 * boot)], stats[int(0.975 * boot) - 1]]
    return res


LUCK_GRID = {"H": [0.04, 0.06, 0.08, 0.10, 0.12], "P": [0.5, 0.75, 1.0, 1.5, 2.0]}


H_FEAT = ["bb_rate", "bip_rate", "hard_pct", "barrel_pct", "sweet_pct", "avg_ev", "xba", "whiff_pct", "chase_pct", "ev90"]
P_FEAT = ["k_rate", "bb_rate", "hard_allowed", "barrels_allowed", "xba_allowed", "whiff_pct", "csw_pct"]
# Board feature set: trends.luck_features (what the daily records hold; no xBA table there).


def luck_test(fit, hold, drop=None):
    out = {}
    for role in ("H", "P"):
        f = [r for r in fit if r["role"] == role]
        h = [r for r in hold if r["role"] == role]
        if drop == "prod":
            names, keep, col = trends.LUCK_FEATURES[role], list(range(len(trends.LUCK_FEATURES[role]))), "xp"
        else:
            names = H_FEAT if role == "H" else P_FEAT
            keep = [i for i, n in enumerate(names) if n not in (drop or {}).get(role, set())]
            col = "x"
        xs = lambda r: [r[col][i] for i in keep]
        X = np.array([[1.0] + xs(r) for r in f])
        y = np.array([r["y"] for r in f])
        w = np.sqrt(np.array([r["n"] for r in f], dtype=float))
        beta, *_ = np.linalg.lstsq(X * w[:, None], y * w, rcond=None)
        pred = X @ beta
        r2 = 1 - np.average((y - pred) ** 2, weights=w ** 2) / np.average((y - np.average(y, weights=w ** 2)) ** 2, weights=w ** 2)
        for rows in (f, h):
            for r in rows:
                r["xy"] = float(np.dot([1.0] + xs(r), beta))
                r["gap"] = r["y"] - r["xy"]
                r["imp"] = (r["ros"] - r["y"]) if role == "H" else (r["y"] - r["ros"])
        res = {"r2_fit": float(r2), "beta": beta.tolist(), "features": [names[i] for i in keep]}
        # good results vs skills: hitters' OPS above expected, pitchers' ERA below expected (gap < 0)
        lucky_sign = 1 if role == "H" else -1
        tests = {"unlucky_buy": (lambda r, g: lucky_sign * r["gap"] <= -g, 1),
                 "lucky_sell": (lambda r, g: lucky_sign * r["gap"] >= g, -1)}
        for name, (fn, expect) in tests.items():
            best = None
            for g in LUCK_GRID[role]:
                fl = {id(r) for r in f if fn(r, g)}
                gr = _grade_flags(f, fl, 0)
                if gr["n"] < tr.MIN_FLAGS_PER_SEASON * len(tr.FIT) or gr["lift"] is None:
                    continue
                if best is None or expect * gr["lift"] > best[0]:
                    best = (expect * gr["lift"], g)
            if best is None:
                res[name] = {"verdict": "drop", "reason": "too few flags"}
                continue
            g = best[1]
            fg = _grade_flags(f, {id(r) for r in f if fn(r, g)}, 1000)
            hg = _grade_flags(h, {id(r) for r in h if fn(r, g)}, 0)
            res[name] = {"cut": g, "expect": expect, "fit": fg, "hold": hg, "verdict": trends.verdict(fg, hg, expect)}
        if role == "P":
            name = "lucky_outs_sell"
            best = None
            for frac in (0.1, 0.2, 0.3):
                def top(rows, frac=frac):
                    grp = {}
                    for r in rows:
                        if r["lucky"] is not None:
                            grp.setdefault((r["season"], r["cp"]), []).append(r)
                    ids = set()
                    for g2 in grp.values():
                        g2.sort(key=lambda r: r["lucky"])
                        ids |= {id(r) for r in g2[-max(1, int(len(g2) * frac)):]}
                    return ids
                gr = _grade_flags(f, top(f), 0)
                if gr["n"] >= tr.MIN_FLAGS_PER_SEASON * len(tr.FIT) and gr["lift"] is not None:
                    if best is None or -gr["lift"] > best[0]:
                        best = (-gr["lift"], frac, top)
            if best:
                _, frac, top = best
                fg, hg = _grade_flags(f, top(f), 1000), _grade_flags(h, top(h), 0)
                res[name] = {"cut": frac, "expect": -1, "fit": fg, "hold": hg, "verdict": trends.verdict(fg, hg, -1)}
        out[role] = res
    return out


# ── HR grading ───────────────────────────────────────────────────────────────
def hr_grade(rows_fit, rows_hold):
    swap = lambda rows: [dict(r, imp=r["imp2"]) for r in rows if r.get("imp2") is not None]
    return tr.calibrate(swap(rows_fit), swap(rows_hold))


def _fmt(role, x, hr=False):
    if x is None:
        return "    -"
    if hr:
        return f"{100 * x:+.2f}" if role != "P" else f"{100 * x:+.2f}"
    return f"{x:+.2f}" if role == "P" else f"{x:+.3f}"


def _line(name, key, c, role, hr=False, extra=""):
    if "fit" not in c:
        return f"  {name:22} {key:13} -- {c.get('reason')}"
    f, h = c["fit"], c["hold"]
    ci = f["lift_ci"]
    ci_s = f"[{_fmt(role, ci[0], hr)}, {_fmt(role, ci[1], hr)}]" if ci else ""
    real = f["hit_rate"] if h["n"] < trends.HOLD_MIN_N else h["hit_rate"]
    base = f["ctrl_hit_rate"] if h["n"] < trends.HOLD_MIN_N else h["ctrl_hit_rate"]
    if c.get("expect", 1) < 0 and real is not None:
        real, base = 1 - real, 1 - base
    rb = f"{100 * real:>3.0f}% vs {100 * base:>3.0f}%" if real is not None else ""
    return (f"  {name:22} {key:13} {str(c.get('win', c.get('cut'))):>6} fit n {f['n']:>5} lift {_fmt(role, f['lift'], hr):>7} {ci_s:>18}"
            f" | hold n {h['n']:>5} lift {_fmt(role, h['lift'], hr):>7}  {rb}  {c['verdict']}{extra}")


LUCK_OUT = os.path.join(os.path.dirname(tr.CALIB), "statcast_luck.json")


def publish_luck(res):
    """data/statcast_luck.json: the expected-OPS / ERA model and the buy / sell cuts that tested."""
    out = {"generated": time.strftime("%Y-%m-%d"), "fit_seasons": tr.FIT, "hold_seasons": tr.HOLD,
           "min": {"H": trends.GRADE_MIN["H"][1], "P": trends.GRADE_MIN["P"][1]}, "roles": {}}
    for role, r in res.items():
        sig = {}
        for k in ("unlucky_buy", "lucky_sell"):
            c = r.get(k, {})
            if c.get("verdict") != "tested":
                continue
            src = c["hold"] if c["hold"]["n"] >= trends.HOLD_MIN_N else c["fit"]
            real, base = src["hit_rate"], src["ctrl_hit_rate"]
            if c["expect"] < 0:
                real, base = 1 - real, 1 - base
            sig[k] = {"cut": c["cut"], "expect": c["expect"], "lift_fit": c["fit"]["lift"], "lift_hold": c["hold"]["lift"],
                      "real_pct": round(real, 3), "base_pct": round(base, 3)}
        out["roles"][role] = {"features": r["features"], "beta": r["beta"], "r2": r["r2_fit"], "signals": sig}
    with open(LUCK_OUT, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    _register()
    print("phase 1: balls in play", flush=True)
    bips = {s: bip(s, a.force) for s in SEASONS}
    xba = xba_table([bips[s] for s in tr.FIT])
    print("phase 2/3: new signals and luck rows", flush=True)
    evalh, luck = {}, {}
    prev = None
    for s in SEASONS:
        days = augmented_days(s, extra_days(bips[s], xba))
        if prev is not None:
            evalh[s] = eval_hyp(s, days, prev, a.force)
            luck[s] = luck_rows(s, days, a.force)
        prev = days
    print("phase 4: analysis", flush=True)
    base = {s: tr.season_rows(s) for s in tr.FIT + tr.HOLD}
    fitb = [r for s in tr.FIT for r in base[s]] + tr._bat_rows(tr.BAT_FIT)
    holdb = [r for s in tr.HOLD for r in base[s]] + tr._bat_rows(tr.BAT_HOLD)
    fitn = [r for s in tr.FIT for r in evalh[s]]
    holdn = [r for s in tr.HOLD for r in evalh[s]]

    saved = trends.METRICS
    try:
        trends.METRICS = NEW
        cal_new = tr.calibrate(fitn, holdn)
        trends.METRICS = dict(saved, **NEW)
        cal_hr = hr_grade(fitb + fitn, holdb + holdn)
    finally:
        trends.METRICS = saved
    lfit = [r for s in tr.FIT for r in luck[s]]
    lhold = [r for s in tr.HOLD for r in luck[s]]
    _strata(lfit)
    _strata(lhold)
    lres = luck_test(lfit, lhold)
    add_prior(lfit)
    add_prior(lhold)
    lres_prior = luck_test(lfit, lhold)
    lres_prod = luck_test(lfit, lhold, "prod")
    publish_luck(lres_prod)

    with open(tr.CALIB, encoding="utf-8") as fh:
        committed = json.load(fh)["metrics"]
    L = ["Expert-article hypotheses (fit 2021-24, holdout 2025-26; Savant bat metrics fit 2024)", "",
         "1. HR GRADING: rest-of-season HR per 100 PA (hitters) / K% points (pitchers) vs matched controls",
         "   (window and cut re-picked for this outcome; OPS/ERA verdict in brackets)"]
    for name, dirs in cal_hr.items():
        for key, c in dirs.items():
            role = (dict(saved, **NEW))[name]["role"]
            ops = committed.get(name, {}).get(key, {}).get("verdict", "new")
            L.append(_line(name, key, c, role, hr=True, extra=f"   [OPS/ERA: {ops}]"))
    L += ["", "2. NEW CHANGE SIGNALS (rest-of-season OPS)"]
    for name, dirs in cal_new.items():
        for key, c in dirs.items():
            L.append(_line(name, key, c, "H"))
    L += ["", "3. LUCK GAP (season-to-date results vs expected from skill inputs; vs hitters/pitchers with the same"
          " season-to-date result quintile)"]
    for role, res in lres.items():
        L.append(f"  {role}: expected-{'OPS' if role == 'H' else 'ERA'} model R^2 (fit) {res['r2_fit']:.2f}")
        for k, c in res.items():
            if isinstance(c, dict) and "verdict" in c:
                L.append(_line(k, "", c, role))
    L += ["", "3b. LUCK GAP, controls also matched on last season's OPS / ERA tercile (or no prior season)"]
    for role, res in lres_prior.items():
        for k, c in res.items():
            if isinstance(c, dict) and "verdict" in c:
                L.append(_line(k, "", c, role))
    L += ["", "3c. LUCK GAP, board feature set (no xBA), prior-season matching (published to data/statcast_luck.json)"]
    for role, res in lres_prod.items():
        L.append(f"  {role}: R^2 {res['r2_fit']:.2f}  features {res['features']}")
        for k, c in res.items():
            if isinstance(c, dict) and "verdict" in c:
                L.append(_line(k, "", c, role))
    text = "\n".join(L)
    with open(REPORT, "w", encoding="utf-8") as fh:
        fh.write(text)
    with open(RESULT, "w", encoding="utf-8") as fh:
        json.dump({"hr": cal_hr, "new": cal_new, "luck": lres, "luck_prior": lres_prior}, fh, indent=1)
    print(text)


if __name__ == "__main__":
    main()
