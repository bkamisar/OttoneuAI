"""Exploratory: do pitcher secondary-pitch, release-point or filtered pitch-mix changes
carry into rest-of-season ERA? Same grid, controls and holdout rule as trends_run.py.

Reads only the cached MLB game feeds (no network). Checkpointed:
  cache/trends/pitch_<season>.json.gz   per-day pitch-type / release records
  cache/trends/eval_pitch_<season>.json  checkpoint rows for the new metrics
Writes cache/statcast_pitch_report.txt.   Usage: python trends_pitch.py [--force]
"""
import gzip
import json
import math
import os
import sys

from psmodel import pbp, tracking, trends, metrics as pm
import trends_run as tr

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache", "trends")
REPORT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache", "statcast_pitch_report.txt")
SEASONS = [2020, 2021, 2022, 2023, 2024, 2025, 2026]
PT = ["n", "sp", "sp2", "spin", "spin2", "ivb", "ivb2", "hb", "hb2", "sw", "wh"]   # per pitch type
REL = ["n", "x", "x2", "z", "z2"]                                                    # fastball release point
FB = set(trends.FASTBALLS)


def _vec_add(a, b):
    return [x + y for x, y in zip(a, b)]


def _day_pitch(game):
    out = {}
    for pl in (game.get("liveData") or {}).get("plays", {}).get("allPlays", []):
        pid = ((pl.get("matchup") or {}).get("pitcher") or {}).get("id")
        if pid is None:
            continue
        rec = out.setdefault(str(pid), {"pt": {}, "rel": [0.0] * len(REL)})
        for e in pl.get("playEvents") or []:
            if not e.get("isPitch"):
                continue
            det, pd = e.get("details") or {}, e.get("pitchData") or {}
            t = (det.get("type") or {}).get("code")
            br, co = pd.get("breaks") or {}, pd.get("coordinates") or {}
            vals = [pd.get("startSpeed"), br.get("spinRate"), br.get("breakVerticalInduced"), br.get("breakHorizontal")]
            if t and all(v is not None for v in vals):
                code = det.get("code")
                sw = code in pm.WHIFF_CODES or code in pm.CONTACT_CODES
                wh = code in pm.WHIFF_CODES or code == "T"
                hb = abs(vals[3])
                v = rec["pt"].setdefault(t, [0.0] * len(PT))
                for i, x in enumerate([vals[0], vals[1], vals[2], hb]):
                    v[1 + 2 * i] += x
                    v[2 + 2 * i] += x * x
                v[0] += 1
                v[9] += sw
                v[10] += wh
            if t in FB and co.get("x0") is not None and co.get("z0") is not None:
                x, z = abs(co["x0"]), co["z0"]
                r = rec["rel"]
                r[0] += 1; r[1] += x; r[2] += x * x; r[3] += z; r[4] += z * z
    return out


def _merge(a, b):
    out = {"pt": {t: list(v) for t, v in a["pt"].items()}, "rel": _vec_add(a["rel"], b["rel"])}
    for t, v in b["pt"].items():
        out["pt"][t] = _vec_add(out["pt"][t], v) if t in out["pt"] else list(v)
    return out


def build(season, force=False):
    path = os.path.join(OUT, f"pitch_{season}.json.gz")
    if os.path.exists(path) and not force:
        with gzip.open(path, "rt", encoding="utf-8") as fh:
            return json.load(fh)
    days = {}
    for pk in tracking.season_games(season, 1):
        g = pbp.load_game(season, 1, pk)
        if not g:
            continue
        date = ((g.get("gameData") or {}).get("datetime") or {}).get("officialDate")
        if not date:
            continue
        d = days.setdefault(date, {})
        for pid, r in _day_pitch(g).items():
            d[pid] = _merge(d[pid], r) if pid in d else r
    days = dict(sorted(days.items()))
    with gzip.open(path, "wt", encoding="utf-8") as fh:
        json.dump(days, fh)
    print(f"built {season}: {len(days)} dates", flush=True)
    return days


def total(days, start, end):
    out = {}
    for date, d in days.items():
        if start <= date <= end:
            for pid, r in d.items():
                out[pid] = _merge(out[pid], r) if pid in out else r
    return out


def _base(prior, before):
    if prior is None or before is None:
        return prior if prior is not None else before
    return _merge(prior, before)


def _mean_change(wv, bv, i, lo):
    """mean of field i (sum at i, square at i+1, count at 0) - z-scored like trends.change."""
    nw, nb = wv[0], bv[0]
    if nb < lo or nw < lo / 2:
        return None
    mb, mw = bv[i] / nb, wv[i] / nw
    sd = max(bv[i + 1] / nb - mb * mb, 0.0) ** 0.5
    se = sd * (1 / nw + 1 / nb) ** 0.5
    return {"delta": mw - mb, "z": (mw - mb) / se} if se else None


def _rate_change(wn, wd, bn, bd, lo):
    if bd < lo or wd < lo / 2:
        return None
    pb, pw = bn / bd, wn / wd
    se = (pb * (1 - pb) * (1 / wd + 1 / bd)) ** 0.5
    return {"delta": pw - pb, "z": (pw - pb) / se} if se else None


def _secondary(base):
    sec = {t: v for t, v in base["pt"].items() if t not in FB}
    return max(sec, key=lambda t: (sec[t][0], t)) if sec else None


NEW = {   # specs for trends.grade / trends_run.calibrate (they read kind, better, role)
    "p2_speed": {"role": "P", "kind": "mean", "better": 0, "base_min": 100},
    "p2_spin": {"role": "P", "kind": "mean", "better": 1, "base_min": 100},
    "p2_ivb": {"role": "P", "kind": "mean", "better": 0, "base_min": 100},
    "p2_hbreak": {"role": "P", "kind": "mean", "better": 0, "base_min": 100},
    "p2_whiff_pct": {"role": "P", "kind": "rate", "better": 1, "base_min": 60},
    "p_rel_height": {"role": "P", "kind": "mean", "better": 0, "base_min": 100},
    "p_rel_side": {"role": "P", "kind": "mean", "better": 0, "base_min": 100},
    "p_mix_re": {"role": "P", "kind": "mix", "better": 0, "base_min": 200},        # original rule, rebuilt (sanity)
    "p_mix_gain": {"role": "P", "kind": "mix", "better": 0, "base_min": 200},      # biggest shift is a usage GAIN
    "p_mix_gain_good": {"role": "P", "kind": "mix", "better": 0, "base_min": 200}, # ...of a pitch with above-type-average whiffs
    "p_mix_loss": {"role": "P", "kind": "mix", "better": 0, "base_min": 200},      # biggest shift is a usage LOSS
}


def league_whiff(days_by_season):
    """Whiffs per swing by pitch type, all fit-season pitches pooled."""
    sw, wh = {}, {}
    for s in tr.FIT:
        for d in days_by_season[s].values():
            for r in d.values():
                for t, v in r["pt"].items():
                    sw[t] = sw.get(t, 0) + v[9]
                    wh[t] = wh.get(t, 0) + v[10]
    return {t: wh[t] / sw[t] for t in sw if sw[t] >= 1000}


def _mix(w, b, lw):
    nb = sum(v[0] for v in b["pt"].values())
    nw = sum(v[0] for v in w["pt"].values())
    if nb < 200 or nw < 100:
        return None
    types = set(b["pt"]) | set(w["pt"])
    sh = lambda r, t, n: (r["pt"].get(t, [0])[0]) / n
    t = max(types, key=lambda t: (abs(sh(w, t, nw) - sh(b, t, nb)), t))
    d = sh(w, t, nw) - sh(b, t, nb)
    v = _vec_add(w["pt"].get(t, [0.0] * len(PT)), b["pt"].get(t, [0.0] * len(PT)))   # this pitch, window + baseline
    good = v[9] >= 30 and t in lw and v[10] / v[9] > lw[t]
    return t, d, good


def season_rows(season, pdays, prior_days, outcome_rows, lw, force=False):
    path = os.path.join(OUT, f"eval_pitch_{season}.json")
    if os.path.exists(path) and not force:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    keyed = {}
    for r in outcome_rows:
        if r["role"] == "P":
            keyed.setdefault((r["cp"], r["pid"]), {k: r[k] for k in ("pre", "pre_n", "imp", "imp2", "q", "nb")})
    prior = total(prior_days, "0000", "9999") if prior_days else {}
    start = min(pdays)
    rows = []
    for cp in tr.CHECKPOINTS:
        cp_date = f"{season}-{cp}"
        eve = trends._shift(cp_date, -1)
        for win in trends.WINDOWS:
            ws = trends._shift(cp_date, -win)
            W, B = total(pdays, ws, eve), total(pdays, start, trends._shift(ws, -1))
            for pid, w in W.items():
                o = keyed.get((cp, pid))
                if o is None:
                    continue
                b = _base(prior.get(pid), B.get(pid))
                if b is None:
                    continue
                ch = {}
                t2 = _secondary(b)
                if t2 and t2 in w["pt"]:
                    wv, bv = w["pt"][t2], b["pt"][t2]
                    for name, i in (("p2_speed", 1), ("p2_spin", 3), ("p2_ivb", 5), ("p2_hbreak", 7)):
                        ch[name] = _mean_change(wv, bv, i, 100)
                    ch["p2_whiff_pct"] = _rate_change(wv[10], wv[9], bv[10], bv[9], 60)
                ch["p_rel_side"] = _mean_change(w["rel"], b["rel"], 1, 100)
                ch["p_rel_height"] = _mean_change(w["rel"], b["rel"], 3, 100)
                m = _mix(w, b, lw)
                if m:
                    t, d, good = m
                    ch["p_mix_re"] = {"delta": abs(d), "z": None}
                    ch["p_mix_gain"] = {"delta": d if d > 0 else 0.0, "z": None}
                    ch["p_mix_gain_good"] = {"delta": d if d > 0 and good else 0.0, "z": None}
                    ch["p_mix_loss"] = {"delta": -d if d < 0 else 0.0, "z": None}
                for name, c in ch.items():
                    if c:
                        rows.append({"season": season, "cp": cp, "pid": pid, "role": "P", "metric": name, "win": win,
                                     "delta": c["delta"], "z": c["z"], "type": t2, **o})
        print(f"  {season} {cp}: {len(rows)} rows", flush=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(rows, fh)
    return rows


def main():
    force = "--force" in sys.argv
    pdays = {s: build(s, force) for s in SEASONS}
    lw = league_whiff(pdays)
    rows = {}
    for s in tr.FIT + tr.HOLD:
        rows[s] = season_rows(s, pdays[s], pdays.get(s - 1), tr.season_rows(s), lw, force)
    fit = [r for s in tr.FIT for r in rows[s]]
    hold = [r for s in tr.HOLD for r in rows[s]]
    trends.METRICS = NEW            # calibrate / grade read the metric table from here
    cal = tr.calibrate(fit, hold)
    lines = ["Pitcher extras: fit 2021-24, holdout 2025-26; lift = ERA drop vs matched controls", ""]
    for name, d in cal.items():
        for key, c in d.items():
            if c.get("win") is None:
                lines.append(f"{name:16s} {key:4s} drop ({c.get('reason')})")
                continue
            f, h = c["fit"], c["hold"]
            ci = f["lift_ci"]
            lines.append(f"{name:16s} {key:4s} {c['verdict']:6s} win {c['win']} cut z{c['cut']['z']} min {c['cut']['min']:.3f} "
                         f"expect {c['expect']:+d} | fit {f['lift']:+.2f} n {f['n']} CI [{ci[0]:+.2f},{ci[1]:+.2f}] "
                         f"| hold {h['lift'] if h['lift'] is None else round(h['lift'], 2)} n {h['n']} "
                         f"| real {c['real_pct']:.0%} vs {c['base_pct']:.0%}")
    with open(REPORT, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    with open(os.path.join(OUT, "pitch_calibration.json"), "w", encoding="utf-8") as fh:
        json.dump(cal, fh)


if __name__ == "__main__":
    main()
