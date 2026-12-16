"""Can skill flags fire earlier? Two exploratory tests (no change to the live calibration).

A. 7-day window: the same grid, fit 2021-24 / holdout 2025-26 and verdict rule as
   trends_run.py, but on 7-day windows, for every game-feed metric.
B. Hot and backed: among players whose recent results are hot (top 20% by window
   OPS gain / ERA drop vs their own pre-level), does a supporting skill flag
   (a "tested" up signal at its committed cut) predict a better rest of season than
   hot alone? Also: hot but skills down, and cold with skills up (buy-low).
   Backed vs unbacked are matched on season, checkpoint, pre-level quintile,
   sample tercile and hotness tercile.

Phases (checkpointed in cache/trends/, --force to redo):
  1. eval7_<s>.json   7-day checkpoint rows (trends.checkpoint_rows, windows=(7,))
  2. winres_<s>.json  window results per checkpoint: {cp: {role: {pid: {7: [res, n], 14: [res, n]}}}}
  3. analysis -> cache/statcast_early_report.txt + cache/trends/early_calibration.json
C. Leads (--near): hot players with a skill-up move past half / three-quarters of the
   tested cut but no full flag, vs equally hot players with no move.
Usage: python trends_early.py [--force] [--near]
"""
import argparse
import json
import os
import random
import time

import trends_days
import trends_run as tr
from psmodel import http, trends

OUT = trends_days.OUT_DIR
REPORT = os.path.join(http.CACHE_DIR, "statcast_early_report.txt")
RESULT = os.path.join(OUT, "early_calibration.json")
FEED = {k: v for k, v in trends.METRICS.items() if v["role"] in ("H", "P") and k not in tr.SUPERSEDED}
HOT_WINS = (7, 14)
HOT_MIN = {"H": 25, "P": 24}        # window PA / outs (8 IP) to count as hot or cold at all
HOT_SHARE = 0.20


def _cached(path, force, build):
    if os.path.exists(path) and not force:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    t0 = time.time()
    data = build()
    with open(path + ".tmp", "w", encoding="utf-8") as fh:
        json.dump(data, fh, separators=(",", ":"))
    os.replace(path + ".tmp", path)
    print(f"  wrote {os.path.basename(path)} ({time.time() - t0:.0f}s)", flush=True)
    return data


def eval7(season, force):
    def build():
        days = trends_days.load_days(season)
        prior = trends.sum_days(trends_days.load_days(season - 1), "0000", "9999")
        rows = []
        for cp in tr.CHECKPOINTS:
            rows.extend(trends.checkpoint_rows(season, f"{season}-{cp}", days, prior, metrics=FEED, windows=(7,)))
        return rows
    return _cached(os.path.join(OUT, f"eval7_{season}.json"), force, build)


def winres(season, force):
    def build():
        days = trends_days.load_days(season)
        out = {}
        for cp in tr.CHECKPOINTS:
            date = f"{season}-{cp}"
            eve = trends._shift(date, -1)
            out[cp] = {"H": {}, "P": {}}
            for w in HOT_WINS:
                tot = trends.sum_days(days, trends._shift(date, -w), eve)
                for role, g in (("H", "hitters"), ("P", "pitchers")):
                    for pid, rec in tot[g].items():
                        o = trends.outcome(role, rec)
                        res = o["ops"] if role == "H" else o["era"]
                        if res is not None:
                            out[cp][role].setdefault(pid, {})[str(w)] = [res, o["n"]]
        return out
    return _cached(os.path.join(OUT, f"winres_{season}.json"), force, build)


# ── A. 7-day calibration ─────────────────────────────────────────────────────
def test_a(fit_rows, hold_rows):
    saved_w, saved_m = trends.WINDOWS, trends.METRICS
    trends.WINDOWS, trends.METRICS = (7,), FEED
    try:
        return tr.calibrate(fit_rows, hold_rows)
    finally:
        trends.WINDOWS, trends.METRICS = saved_w, saved_m


# ── B. Hot and backed ────────────────────────────────────────────────────────
def _committed():
    with open(tr.CALIB, encoding="utf-8") as fh:
        return json.load(fh)["metrics"]


def _signal_sets(cal, extra=None):
    """{role: {"up": [(metric, win, cut, sign)], "down": [...]}} from tested game-feed verdicts.
    'up' = flagged players historically improved (e.g. LA down goes in 'down')."""
    out = {"H": {"up": [], "down": []}, "P": {"up": [], "down": []}}
    for src in (cal, extra or {}):
        for name, dirs in src.items():
            if name not in FEED:
                continue
            for key, c in dirs.items():
                if c.get("verdict") != "tested":
                    continue
                sign = 1 if key == "up" else -1
                good = c.get("expect", sign) > 0    # expect: the way flagged players' results went
                out[FEED[name]["role"]]["up" if good else "down"].append((name, c["win"], c["cut"], sign))
    return out


def _player_flags(rows, sets):
    """{(season, cp, role, pid): {"up": [metrics], "down": [metrics]}}"""
    want = {}
    for role, d in sets.items():
        for side, lst in d.items():
            for name, win, cut, sign in lst:
                want.setdefault((name, win), []).append((side, cut, sign))
    out = {}
    for r in rows:
        for side, cut, sign in want.get((r["metric"], r["win"]), []):
            if trends.flag(FEED[r["metric"]], r, cut) == sign:
                out.setdefault((r["season"], r["cp"], r["role"], r["pid"]), {"up": set(), "down": set()})[side].add(r["metric"])
    return out


def _players(rows):
    """One record per (season, cp, role, pid) with pre, imp, q, nb."""
    out = {}
    for r in rows:
        k = (r["season"], r["cp"], r["role"], r["pid"])
        if k not in out:
            out[k] = {"pre": r["pre"], "imp": r["imp"], "q": r["q"], "nb": r["nb"]}
    return out


def _hotness(players, wr, hot_win):
    """{key: (gain, tercile within side)} and the hot / cold key sets, per season+cp+role."""
    gain = {}
    for (s, cp, role, pid), p in players.items():
        w = wr[s].get(cp, {}).get(role, {}).get(pid, {}).get(str(hot_win))
        if not w or w[1] < HOT_MIN[role]:
            continue
        gain[(s, cp, role, pid)] = (w[0] - p["pre"]) if role == "H" else (p["pre"] - w[0])
    hot, cold, terc = set(), set(), {}
    groups = {}
    for k, g in gain.items():
        groups.setdefault(k[:3], []).append((k, g))
    for lst in groups.values():
        lst.sort(key=lambda kv: kv[1])
        n = len(lst)
        cut = max(1, int(n * HOT_SHARE))
        top, bot = lst[-cut:], lst[:cut]
        for side, part in ((hot, top), (cold, bot)):
            for i, (k, _) in enumerate(sorted(part, key=lambda kv: abs(kv[1]))):
                side.add(k)
                terc[k] = min(2, i * 3 // len(part))
    return hot, cold, terc


def _compare(players, keys, treat, terc, boot):
    """Treated (in `treat`) vs untreated among `keys`, matched on season, cp, role, q, nb, hotness tercile."""
    pool = {}
    for k in keys:
        if k not in treat:
            p = players[k]
            pool.setdefault((k[0], k[1], k[2], p["q"], p["nb"], terc[k]), []).append(p["imp"])
    pairs = []
    for k in keys:
        if k in treat:
            p = players[k]
            xs = pool.get((k[0], k[1], k[2], p["q"], p["nb"], terc[k]))
            if xs:
                pairs.append((k, p["imp"], sum(xs) / len(xs), sum(x > 0 for x in xs) / len(xs)))
    if not pairs:
        return {"n": 0, "n_pool": len(keys)}
    n = len(pairs)
    res = {"n": n, "n_pool": len(keys), "lift": sum(a - b for _, a, b, _ in pairs) / n,
           "hit": sum(a > 0 for _, a, _, _ in pairs) / n, "ctrl_hit": sum(h for *_, h in pairs) / n,
           "treat_imp": sum(a for _, a, _, _ in pairs) / n, "ctrl_imp": sum(b for _, _, b, _ in pairs) / n,
           "ci": None}
    if boot:
        by = {}
        for k, a, b, _ in pairs:
            by.setdefault((k[0], k[3]), []).append(a - b)
        groups, rng, stats = list(by.values()), random.Random(0), []
        for _ in range(boot):
            flat = [x for g in (groups[rng.randrange(len(groups))] for _ in groups) for x in g]
            stats.append(sum(flat) / len(flat))
        stats.sort()
        res["ci"] = [stats[int(0.025 * boot)], stats[int(0.975 * boot) - 1]]
    return res


def test_b(rows_by_season, wr, sets, hot_win):
    out = {}
    for label, seasons, boot in (("fit", tr.FIT, 1000), ("hold", tr.HOLD, 1000)):
        rows = [r for s in seasons for r in rows_by_season[s]]
        players, flags = _players(rows), _player_flags(rows, sets)
        hot, cold, terc = _hotness(players, wr, hot_win)
        up = {k for k, f in flags.items() if f["up"] and not f["down"]}
        down = {k for k, f in flags.items() if f["down"] and not f["up"]}
        for role in ("H", "P"):
            h = {k for k in hot if k[2] == role}
            c = {k for k in cold if k[2] == role}
            out.setdefault(role, {})[label] = {
                "hot_backed": _compare(players, h, up, terc, boot),
                "hot_contra": _compare(players, h, down, terc, boot),
                "cold_skill_up": _compare(players, c, up, terc, boot),
                "hot_mean_imp": sum(players[k]["imp"] for k in h) / len(h) if h else None,
            }
    return out


# ── C. Leads: hot, with a skill-up move short of the tested bar ──────────────
NEAR_FRAC = (0.5, 0.75)


def _near_sets(rows, sets, frac):
    """(near, full, down) key sets. near = a tested skill-up metric moved the good way past frac x its cut
    (z and min) in a 14- or 30-day window, without a full flag; full = a full tested up flag."""
    spec_cut = {}
    for role, d in sets.items():
        for name, win, cut, sign in d["up"]:
            spec_cut[name] = (cut, sign)
    full, near, down = set(), set(), set()
    flags = _player_flags(rows, sets)
    for k, f in flags.items():
        if f["up"]:
            full.add(k)
        if f["down"]:
            down.add(k)
    for r in rows:
        sc = spec_cut.get(r["metric"])
        if not sc or r["win"] not in (14, 30):
            continue
        cut, sign = sc
        half = {"z": cut["z"] * frac, "min": cut["min"] * frac}
        if trends.flag(FEED[r["metric"]], r, half) == sign:
            near.add((r["season"], r["cp"], r["role"], r["pid"]))
    return near - full, full, down


def test_c(rows_by_season, wr, sets, hot_win, frac):
    out = {}
    for label, seasons in (("fit", tr.FIT), ("hold", tr.HOLD)):
        rows = [r for s in seasons for r in rows_by_season[s]]
        players = _players(rows)
        hot, _, terc = _hotness(players, wr, hot_win)
        near, full, down = _near_sets(rows, sets, frac)
        for role in ("H", "P"):
            h = {k for k in hot if k[2] == role and k not in down}
            # leads vs hot players with no skill-up move at all (full flags left out of both sides)
            out.setdefault(role, {})[label] = {
                "lead": _compare(players, h - full, near, terc, 1000),
                "full": _compare(players, h - near, full, terc, 1000),
            }
    return out


def main_near():
    seasons = tr.FIT + tr.HOLD
    wr = {s: winres(s, False) for s in seasons}
    base = {s: tr.season_rows(s) for s in seasons}
    sets = _signal_sets(_committed())
    res, L = {}, ["C. LEADS: hot hitters/pitchers with a skill-up move short of the tested bar",
                  "   lead = a tested up metric past frac x its cut (z and min, 14/30-day) without a full flag;",
                  "   compared with equally hot players with no skill-up move (matched on season, cp, level, sample, hotness)",
                  f"   up signals used: H {[m for m, *_ in sets['H']['up']]}, P {[m for m, *_ in sets['P']['up']]}", ""]
    for hw in HOT_WINS:
        for frac in NEAR_FRAC:
            key = f"hot{hw}_near{frac}"
            res[key] = d = test_c(base, wr, sets, hw, frac)
            L.append(f"  {key}")
            for role, v in d.items():
                for t in ("lead", "full"):
                    f, h = v["fit"][t], v["hold"][t]
                    ci = f.get("ci")
                    ci_s = f"[{tr._fmt_lift(role, ci[0])}, {tr._fmt_lift(role, ci[1])}]" if ci else ""
                    vd = _b_verdict(f, h, 1)
                    v.setdefault("verdicts", {})[t] = vd
                    L.append(f"   {role} {t:5} fit n {f.get('n', 0):>4}/{f.get('n_pool', 0):<5} lift {tr._fmt_lift(role, f.get('lift')):>7} {ci_s:>18}"
                             f"  hit {100 * f.get('hit', 0):>3.0f}% vs {100 * f.get('ctrl_hit', 0):>3.0f}%"
                             f" | hold n {h.get('n', 0):>4} lift {tr._fmt_lift(role, h.get('lift')):>7}"
                             f"  hit {100 * h.get('hit', 0):>3.0f}% vs {100 * h.get('ctrl_hit', 0):>3.0f}%  {vd}")
    text = "\n".join(L)
    with open(os.path.join(http.CACHE_DIR, "statcast_leads_report.txt"), "w", encoding="utf-8") as fh:
        fh.write(text)
    with open(os.path.join(OUT, "leads_calibration.json"), "w", encoding="utf-8") as fh:
        json.dump(res, fh, indent=1)
    print(text)


def _b_verdict(fit, hold, expect):
    if not fit.get("n") or not fit.get("lift") or expect * fit["lift"] <= 0:
        return "drop"
    ci_ok = fit["ci"] and (fit["ci"][0] > 0 if expect > 0 else fit["ci"][1] < 0)
    hold_ok = (hold.get("n", 0) >= trends.HOLD_MIN_N and hold.get("lift") is not None
               and expect * hold["lift"] >= trends.HOLD_KEEP * expect * fit["lift"])
    return "tested" if ci_ok and hold_ok else "weak"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--near", action="store_true", help="only test C (leads)")
    a = ap.parse_args()
    if a.near:
        return main_near()
    seasons = tr.FIT + tr.HOLD
    print("phase 1: 7-day rows", flush=True)
    r7 = {s: eval7(s, a.force) for s in seasons}
    print("phase 2: window results", flush=True)
    wr = {s: winres(s, a.force) for s in seasons}
    print("phase 3: analysis", flush=True)
    base = {s: tr.season_rows(s) for s in seasons}

    cal7 = test_a([r for s in tr.FIT for r in r7[s]], [r for s in tr.HOLD for r in r7[s]])
    committed = _committed()
    sets = _signal_sets(committed)
    sets7 = _signal_sets(committed, cal7)
    both = {s: base[s] + r7[s] for s in seasons}
    b = {f"hot{w}": test_b(base, wr, sets, w) for w in HOT_WINS}
    b.update({f"hot{w}_with7": test_b(both, wr, sets7, w) for w in HOT_WINS})
    for v in b.values():
        for role, d in v.items():
            d["verdicts"] = {k: _b_verdict(d["fit"][k], d["hold"][k], -1 if k == "hot_contra" else 1)
                             for k in ("hot_backed", "hot_contra", "cold_skill_up")}

    with open(RESULT, "w", encoding="utf-8") as fh:
        json.dump({"test_a_7day": cal7, "test_b": b,
                   "signals": {k: {r: {s: [m for m, *_ in l] for s, l in d.items()} for r, d in v.items()}
                               for k, v in (("committed", sets), ("with7", sets7))}}, fh, indent=1, default=list)

    L = ["Early flags: 7-day window and hot-and-backed (fit 2021-24, holdout 2025-26)", "",
         "A. 7-DAY WINDOW (same grid and verdict rule as the live calibration)",
         f"{'metric':18} {'dir':4} {'fit n':>6} {'fit lift [CI]':>26} {'hold n':>6} {'hold lift':>9}  "
         f"{'real':>4} {'base':>4}  verdict   (14/30-day verdict)"]
    for name, dirs in cal7.items():
        for key, c in dirs.items():
            live = committed.get(name, {}).get(key, {})
            if "fit" not in c:
                L.append(f"{name:18} {key:4} -- {c.get('reason')}  ({live.get('verdict')} {live.get('win')}d)")
                continue
            ci = c["fit"]["lift_ci"]
            f = tr._fmt_lift(FEED[name]["role"], c["fit"]["lift"])
            ci_s = f"[{tr._fmt_lift('P' if name[0] == 'p' else 'H', ci[0])}, {tr._fmt_lift('P' if name[0] == 'p' else 'H', ci[1])}]" if ci else ""
            L.append(f"{name:18} {key:4} {c['fit']['n']:>6} {f:>9} {ci_s:>16} {c['hold']['n']:>6} "
                     f"{tr._fmt_lift(FEED[name]['role'], c['hold']['lift']):>9}  {100 * c['real_pct']:>4.0f} "
                     f"{100 * c['base_pct']:>4.0f}  {c['verdict']:8}  ({live.get('verdict')} {live.get('win')}d)")
    L += ["", "B. HOT AND BACKED  (lift = rest-of-season OPS / ERA-drop vs matched hot players without the flag)",
          "   backed = a tested skill-up flag, contra = a tested skill-down flag; hot/cold = top/bottom 20% by window "
          "result vs own pre-level"]
    for k, v in b.items():
        L.append(f"\n  {k}  (signals: {'committed tested' if 'with7' not in k else 'committed + 7-day tested'})")
        for role, d in v.items():
            L.append(f"   {role}: hot players' mean rest-of-season change fit {tr._fmt_lift(role, d['fit']['hot_mean_imp'])}"
                     f" / hold {tr._fmt_lift(role, d['hold']['hot_mean_imp'])}")
            for t in ("hot_backed", "hot_contra", "cold_skill_up"):
                f, h = d["fit"][t], d["hold"][t]
                ci = f.get("ci")
                ci_s = f"[{tr._fmt_lift(role, ci[0])}, {tr._fmt_lift(role, ci[1])}]" if ci else ""
                L.append(f"     {t:14} fit n {f.get('n', 0):>4}/{f.get('n_pool', 0):<5} lift {tr._fmt_lift(role, f.get('lift')):>7} {ci_s:>18}"
                         f"  hit {100 * f.get('hit', 0):>3.0f}% vs {100 * f.get('ctrl_hit', 0):>3.0f}%"
                         f" | hold n {h.get('n', 0):>4} lift {tr._fmt_lift(role, h.get('lift')):>7}"
                         f"  hit {100 * h.get('hit', 0):>3.0f}% vs {100 * h.get('ctrl_hit', 0):>3.0f}%  {d['verdicts'][t]}")
    text = "\n".join(L)
    with open(REPORT, "w", encoding="utf-8") as fh:
        fh.write(text)
    print(text)


if __name__ == "__main__":
    main()
