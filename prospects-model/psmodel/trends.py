"""Rolling Statcast trends: player-day records from MLB game feeds.

One record per player per day of counts and sums (never averages), so any window
is just the sum of its days. The same layout is written by the daily Apps Script
job (scripts/statcastdaily.gs) and read by statcasttrends.js; parity tests hold
the three together. Player ids are strings (JSON object keys).
"""
import copy

from . import metrics, pbp, spray, tracking

H_FIELDS = ["pa", "ab", "h", "d2", "d3", "hr", "bb", "hbp", "sf",
            "pitches", "swings", "whiffs", "zone", "zswings", "zcontact", "ooz", "chases",
            "bbe", "ev_sum", "ev_sq", "la_sum", "la_sq", "hard", "barrels", "sweet", "pulled_air",
            "air_bbe", "air_ev_sum", "air_ev_sq"]      # fly balls + line drives
P_FIELDS = ["bf", "outs", "er", "h", "bb", "hbp", "k",
            "pitches", "swings", "whiffs", "called", "zone", "ooz", "chases",
            "bip_a", "hard_a", "barrels_a"]       # contact allowed (luck gap)
FB_FIELDS = ["n", "speed_sum", "speed_sq", "spin_sum", "spin_sq", "ivb_sum", "ivb_sq", "ext_sum", "ext_sq"]
B_FIELDS = ["swings", "bs_sum", "sl_sum", "hard_sw", "sq_up", "blast"]   # Savant bat tracking, summed over competitive swings
A_FIELDS = ["sw", "aa_sum", "adir_sum", "tilt_sum", "ideal_sum"]          # Savant swing path / attack angle, x competitive swings
S_FIELDS = ["st_n", "foot_sum", "angle_sum", "depth_sum", "off_sum"]      # Savant batting stance, x the same swings
PT_FIELDS = ["n", "spin_sum", "spin_sq", "sw", "wh"]   # per pitch type; pitches with speed, spin and both breaks
FASTBALLS = ("FF", "SI", "FC")
# Whiffs per swing by pitch type, 2021-24 (trends_pitch.league_whiff, 4 dp). A pitch "is good" above this.
LEAGUE_WHIFF = {"CH": 0.3049, "CU": 0.3103, "FA": 0.0813, "FC": 0.2393, "FF": 0.2198, "FS": 0.3526,
                "KC": 0.3321, "SI": 0.147, "SL": 0.3449, "ST": 0.329, "SV": 0.289}
HARD_EV = 95.0
PULL_DEG = 15.0

_H_BOX = [("pa", "plateAppearances"), ("ab", "atBats"), ("h", "hits"), ("d2", "doubles"),
          ("d3", "triples"), ("hr", "homeRuns"), ("bb", "baseOnBalls"), ("hbp", "hitByPitch"),
          ("sf", "sacFlies")]
_P_BOX = [("bf", "battersFaced"), ("outs", "outs"), ("er", "earnedRuns"), ("h", "hits"),
          ("bb", "baseOnBalls"), ("hbp", "hitByPitch"), ("k", "strikeOuts")]
_HI = {f: i for i, f in enumerate(H_FIELDS)}
_PI = {f: i for i, f in enumerate(P_FIELDS)}
_BI = {f: i for i, f in enumerate(B_FIELDS)}
_AI = {f: i for i, f in enumerate(A_FIELDS)}
_SI = {f: i for i, f in enumerate(S_FIELDS)}


def _hitter(rec, pid):
    return rec["hitters"].setdefault(pid, {"v": [0] * len(H_FIELDS), "evs": []})


def _pitcher(rec, pid):
    return rec["pitchers"].setdefault(pid, {"v": [0] * len(P_FIELDS), "fb": {}, "mix": {}, "pt": {}})


def _num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def _add_pitch(rec, batter, pitcher, side, e):
    det = e.get("details") or {}
    pd = e.get("pitchData") or {}
    code = det.get("code")
    zone = pd.get("zone")
    in_zone = zone is not None and 1 <= zone <= 9
    out_zone = zone is not None and zone >= 11
    swing = code in metrics.WHIFF_CODES or code in metrics.CONTACT_CODES
    whiff = code in metrics.WHIFF_CODES or code == "T"   # Savant counts foul tips as whiffs
    ptype = (det.get("type") or {}).get("code")

    if batter is not None:
        hv = _hitter(rec, str(batter))
        v = hv["v"]
        v[_HI["pitches"]] += 1
        v[_HI["swings"]] += swing
        v[_HI["whiffs"]] += whiff
        v[_HI["zone"]] += in_zone
        v[_HI["zswings"]] += swing and in_zone
        v[_HI["zcontact"]] += (swing and not whiff) and in_zone
        v[_HI["ooz"]] += out_zone
        v[_HI["chases"]] += swing and out_zone
        hd = e.get("hitData") or {}
        ev, la = _num(hd.get("launchSpeed")), _num(hd.get("launchAngle"))
        if code in metrics.IN_PLAY and ev is not None:
            v[_HI["bbe"]] += 1
            v[_HI["ev_sum"]] += ev
            v[_HI["ev_sq"]] += ev * ev
            hv["evs"].append(ev)
            v[_HI["hard"]] += ev >= HARD_EV
            v[_HI["barrels"]] += metrics.is_barrel(ev, la)
            v[_HI["sweet"]] += metrics.sweet_spot_weight(la)
            if la is not None:
                v[_HI["la_sum"]] += la
                v[_HI["la_sq"]] += la * la
            co = hd.get("coordinates") or {}
            ang = spray.angle({"hc_x": _num(co.get("coordX")), "hc_y": _num(co.get("coordY")), "bat_side": side})
            v[_HI["pulled_air"]] += (ang is not None and ang < -PULL_DEG and hd.get("trajectory") in spray.AIR)
            if hd.get("trajectory") in spray.AIR:
                v[_HI["air_bbe"]] += 1
                v[_HI["air_ev_sum"]] += ev
                v[_HI["air_ev_sq"]] += ev * ev

    if pitcher is not None:
        pr = _pitcher(rec, str(pitcher))
        v = pr["v"]
        v[_PI["pitches"]] += 1
        v[_PI["swings"]] += swing
        v[_PI["whiffs"]] += whiff
        v[_PI["called"]] += code == "C"
        v[_PI["zone"]] += in_zone
        v[_PI["ooz"]] += out_zone
        v[_PI["chases"]] += swing and out_zone
        hda = e.get("hitData") or {}
        eva, laa = _num(hda.get("launchSpeed")), _num(hda.get("launchAngle"))
        if code in metrics.IN_PLAY and eva is not None:
            v[_PI["bip_a"]] += 1
            v[_PI["hard_a"]] += eva >= HARD_EV
            v[_PI["barrels_a"]] += metrics.is_barrel(eva, laa)
        if ptype:
            pr["mix"][ptype] = pr["mix"].get(ptype, 0) + 1
        br = pd.get("breaks") or {}
        spin = _num(br.get("spinRate"))
        if (ptype and spin is not None and _num(pd.get("startSpeed")) is not None
                and _num(br.get("breakVerticalInduced")) is not None and _num(br.get("breakHorizontal")) is not None):
            pt = pr["pt"].setdefault(ptype, [0] * len(PT_FIELDS))
            pt[0] += 1
            pt[1] += spin
            pt[2] += spin * spin
            pt[3] += swing
            pt[4] += whiff
        if ptype in FASTBALLS:
            vals = [_num(pd.get("startSpeed")), _num(br.get("spinRate")),
                    _num(br.get("breakVerticalInduced")), _num(pd.get("extension"))]
            if vals[0] is not None:
                fb = pr["fb"].setdefault(ptype, [0] * len(FB_FIELDS))
                fb[0] += 1
                for i, x in enumerate(vals):
                    if x is not None:
                        fb[1 + 2 * i] += x
                        fb[2 + 2 * i] += x * x


def day_records(game):
    """{"date", "hitters": {id: {"v", "evs"}}, "pitchers": {id: {"v", "fb", "mix"}}} for one game."""
    rec = {"date": ((game.get("gameData") or {}).get("datetime") or {}).get("officialDate"),
           "hitters": {}, "pitchers": {}}
    live = game.get("liveData") or {}
    for pl in ((live.get("plays") or {}).get("allPlays") or []):
        m = pl.get("matchup") or {}
        batter = (m.get("batter") or {}).get("id")
        pitcher = (m.get("pitcher") or {}).get("id")
        side = (m.get("batSide") or {}).get("code")
        for e in pl.get("playEvents") or []:
            if e.get("isPitch"):
                _add_pitch(rec, batter, pitcher, side, e)
    for team in ((live.get("boxscore") or {}).get("teams") or {}).values():
        for pl in (team.get("players") or {}).values():
            pid = str((pl.get("person") or {}).get("id"))
            st = pl.get("stats") or {}
            bat, pit = st.get("batting") or {}, st.get("pitching") or {}
            if bat.get("plateAppearances"):
                v = _hitter(rec, pid)["v"]
                for f, k in _H_BOX:
                    v[_HI[f]] += bat.get(k) or 0
            if pit.get("battersFaced"):
                v = _pitcher(rec, pid)["v"]
                for f, k in _P_BOX:
                    v[_PI[f]] += pit.get(k) or 0
    return rec


def _add_vec(a, b):
    return [x + y for x, y in zip(a, b)]


def merge_day(a, b):
    """Sum of two records (doubleheaders, or days into a window). Inputs are not mutated."""
    out = copy.deepcopy(a)
    for pid, hb in b["hitters"].items():
        ha = out["hitters"].get(pid)
        if ha is None:
            out["hitters"][pid] = copy.deepcopy(hb)
        else:
            ha["v"] = _add_vec(ha["v"], hb["v"])
            ha["evs"] = ha["evs"] + hb["evs"]
    for pid, pb in b["pitchers"].items():
        pa = out["pitchers"].get(pid)
        if pa is None:
            out["pitchers"][pid] = copy.deepcopy(pb)
            continue
        pa["v"] = _add_vec(pa["v"], pb["v"])
        for t, vec in pb["fb"].items():
            pa["fb"][t] = _add_vec(pa["fb"][t], vec) if t in pa["fb"] else list(vec)
        for t, n in pb["mix"].items():
            pa["mix"][t] = pa["mix"].get(t, 0) + n
        pa["pt"] = _merge_pt(pa.get("pt") or {}, pb.get("pt") or {})
    return out


def _merge_pt(a, b):
    out = {t: list(v) for t, v in a.items()}
    for t, vec in b.items():
        out[t] = _add_vec(out[t], vec) if t in out else list(vec)
    return out


def season_days(season):
    """{date: day record} for one MLB regular season from the game-feed cache;
    games on the same date (doubleheaders, a full slate) are merged."""
    days = {}
    for pk in tracking.season_games(season, 1):
        g = pbp.load_game(season, 1, pk)
        if not g:
            continue
        r = day_records(g)
        if not r["date"]:
            continue
        days[r["date"]] = merge_day(days[r["date"]], r) if r["date"] in days else r
    return dict(sorted(days.items()))


# ── Windows, baselines and the flag rule ─────────────────────────────────────
# spec keys: role H|P; kind rate|mean|fb|q90|mix; better +1 (higher is better),
# -1 (lower is better), 0 (direction shown, not judged); base_min = minimum
# baseline sample (the window needs half of it).
def _rate(role, num, den, better, base_min):
    return {"role": role, "kind": "rate", "num": num, "den": den, "better": better, "base_min": base_min}


def _mean(role, n, s, sq, better, base_min=50):
    return {"role": role, "kind": "mean", "n": n, "sum": s, "sq": sq, "better": better, "base_min": base_min}


def _fb(field, better):
    i = FB_FIELDS.index(field + "_sum")
    return {"role": "P", "kind": "fb", "i": i, "better": better, "base_min": 50}


METRICS = {
    "h_ev": _mean("H", "bbe", "ev_sum", "ev_sq", 1),
    "h_ev90": {"role": "H", "kind": "q90", "better": 1, "base_min": 50},
    "h_la": _mean("H", "bbe", "la_sum", "la_sq", 0),
    "h_hard_pct": _rate("H", ["hard"], "bbe", 1, 50),
    "h_barrel_pct": _rate("H", ["barrels"], "bbe", 1, 50),
    "h_sweet_pct": _rate("H", ["sweet"], "bbe", 1, 50),
    "h_pulled_air_pct": _rate("H", ["pulled_air"], "bbe", 1, 50),
    "h_chase_pct": _rate("H", ["chases"], "ooz", -1, 100),
    "h_whiff_pct": _rate("H", ["whiffs"], "swings", -1, 100),
    "h_zcontact_pct": _rate("H", ["zcontact"], "zswings", 1, 100),
    # Exit velo on fly balls and line drives only (trends_hyp.py, 2026-12-23: tested both ways).
    "h_air_ev": _mean("H", "air_bbe", "air_ev_sum", "air_ev_sq", 1, base_min=30),
    "p_fb_speed": _fb("speed", 1),
    # Velocity reads fast: graded on 7-day windows only (trends_early.py, 2026-12-16).
    "p_fb_speed7": {**_fb("speed", 1), "windows": (7,)},
    "p_fb_spin": _fb("spin", 1),
    "p_fb_ivb": _fb("ivb", 1),
    "p_fb_ext": _fb("ext", 1),
    "p_whiff_pct": _rate("P", ["whiffs"], "swings", 1, 100),
    "p_csw_pct": _rate("P", ["called", "whiffs"], "pitches", 1, 200),
    "p_zone_pct": _rate("P", ["zone"], "pitches", 1, 200),
    "p_chase_pct": _rate("P", ["chases"], "ooz", 1, 100),
    "p_mix_shift": {"role": "P", "kind": "mix", "better": 0, "base_min": 200},
    # main secondary pitch's spin; usage gain of an above-league-whiff pitch (pitch-type block, 2021+)
    "p2_spin": {"role": "P", "kind": "sec", "better": 1, "base_min": 100},
    "p_mix_gain_good": {"role": "P", "kind": "mixgood", "better": 0, "base_min": 200},
    # Savant bat tracking (2024+): averages come without a spread, so no z-score
    "b_bat_speed": {"role": "B", "kind": "avg", "n": "swings", "sum": "bs_sum", "better": 1, "base_min": 100},
    "b_swing_length": {"role": "B", "kind": "avg", "n": "swings", "sum": "sl_sum", "better": 0, "base_min": 100},
    "b_hard_swing_pct": _rate("B", ["hard_sw"], "swings", 1, 100),
    "b_squared_up_pct": _rate("B", ["sq_up"], "swings", 1, 100),
    "b_blast_pct": _rate("B", ["blast"], "swings", 1, 100),
    # Savant swing path (attack angle) and batting stance: averages, direction-neutral
    "a_attack_angle": {"role": "A", "kind": "avg", "n": "sw", "sum": "aa_sum", "better": 0, "base_min": 100},
    "a_attack_direction": {"role": "A", "kind": "avg", "n": "sw", "sum": "adir_sum", "better": 0, "base_min": 100},
    "a_swing_tilt": {"role": "A", "kind": "avg", "n": "sw", "sum": "tilt_sum", "better": 0, "base_min": 100},
    "a_ideal_aa_pct": _rate("A", ["ideal_sum"], "sw", 1, 100),
    "s_foot_sep": {"role": "S", "kind": "avg", "n": "st_n", "sum": "foot_sum", "better": 0, "base_min": 100},
    "s_stance_angle": {"role": "S", "kind": "avg", "n": "st_n", "sum": "angle_sum", "better": 0, "base_min": 100},
    "s_depth": {"role": "S", "kind": "avg", "n": "st_n", "sum": "depth_sum", "better": 0, "base_min": 100},
    "s_off_plate": {"role": "S", "kind": "avg", "n": "st_n", "sum": "off_sum", "better": 0, "base_min": 100},
}
# EV90 noise: the standard error of a 90th percentile is about sqrt(.09/n) / density,
# and the density near it is ~0.10 / (Q95 - Q85); so se ~= 3 * (Q95 - Q85) / sqrt(n).
# The baseline's own upper-tail spread is used (the whole-sample sd was far too wide:
# EV is bimodal, and EV90 never flagged in the first calibration run).
Q90_SPREAD_MULT = 3.0


def _fields(role):
    return {"H": _HI, "P": _PI, "B": _BI, "A": _AI, "S": _SI}[role]


def primary_fb(rec):
    """Most-thrown of FF/SI/FC in a pitcher record's mix (None if none thrown)."""
    mix = (rec or {}).get("mix") or {}
    best = max(FASTBALLS, key=lambda t: mix.get(t, 0))
    return best if mix.get(best, 0) > 0 else None


def _quantile(xs, q):
    """Linear interpolation at q*(n-1) on the sorted sample (JS mirrors this exactly)."""
    s = sorted(xs)
    pos = q * (len(s) - 1)
    lo = int(pos)
    hi = min(lo + 1, len(s) - 1)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)


def _sd(n, total, sq):
    m = total / n
    return max(sq / n - m * m, 0.0) ** 0.5


def metric_value(spec, rec, fb_type=None):
    """(value, n, sd) for one player record; sd is None for rates. n == 0 means no data."""
    if rec is None:
        return None, 0, None
    k = spec["kind"]
    if k == "rate":
        f = _fields(spec["role"])
        den = rec["v"][f[spec["den"]]]
        if not den:
            return None, 0, None
        return sum(rec["v"][f[x]] for x in spec["num"]) / den, den, None
    if k == "mean":
        f = _fields(spec["role"])
        n = rec["v"][f[spec["n"]]]
        if not n:
            return None, 0, None
        s, sq = rec["v"][f[spec["sum"]]], rec["v"][f[spec["sq"]]]
        return s / n, n, _sd(n, s, sq)
    if k == "sd":      # spread of a measure (launch-angle tightness); value = the sd itself
        f = _fields(spec["role"])
        n = rec["v"][f[spec["n"]]]
        if not n:
            return None, 0, None
        return _sd(n, rec["v"][f[spec["sum"]]], rec["v"][f[spec["sq"]]]), n, None
    if k == "avg":
        f = _fields(spec["role"])
        n = rec["v"][f[spec["n"]]]
        return (rec["v"][f[spec["sum"]]] / n, n, None) if n else (None, 0, None)
    if k == "q90":
        evs = rec.get("evs") or []
        if not evs:
            return None, 0, None
        n = len(evs)
        return _quantile(evs, 0.9), n, None
    if k == "fb":
        t = fb_type or primary_fb(rec)
        vec = (rec.get("fb") or {}).get(t) if t else None
        if not vec or not vec[0]:
            return None, 0, None
        n, s, sq = vec[0], vec[spec["i"]], vec[spec["i"] + 1]
        return s / n, n, _sd(n, s, sq)
    raise ValueError(k)


def _shares(rec):
    mix = rec.get("mix") or {}
    tot = sum(mix.values())
    return ({t: c / tot for t, c in mix.items()} if tot else {}), tot


def secondary_type(rec):
    """Most-thrown non-fastball in the pitch-type block (ties: later type code), or None."""
    pt = {t: v for t, v in ((rec or {}).get("pt") or {}).items() if t not in FASTBALLS}
    return max(pt, key=lambda t: (pt[t][0], t)) if pt else None


def _mix_good(spec, window_rec, base_rec):
    pb, pw = base_rec.get("pt") or {}, window_rec.get("pt") or {}
    nb, nw = sum(v[0] for v in pb.values()), sum(v[0] for v in pw.values())
    if nb < spec["base_min"] or nw < spec["base_min"] / 2:
        return None
    share = lambda pt, t, n: (pt[t][0] if t in pt else 0) / n
    t = max(set(pb) | set(pw), key=lambda t: (abs(share(pw, t, nw) - share(pb, t, nb)), t))
    d = share(pw, t, nw) - share(pb, t, nb)
    sw = (pw[t][3] if t in pw else 0) + (pb[t][3] if t in pb else 0)
    wh = (pw[t][4] if t in pw else 0) + (pb[t][4] if t in pb else 0)
    good = sw >= 30 and t in LEAGUE_WHIFF and wh / sw > LEAGUE_WHIFF[t]
    return {"delta": d if d > 0 and good else 0.0, "z": None, "n_w": nw, "n_b": nb, "type": t}


def change(spec, window_rec, base_rec):
    """{"delta", "z", "n_w", "n_b"} (plus "type" for mix), or None when either
    sample is too small: baseline under base_min, window under half of it."""
    if window_rec is None or base_rec is None:
        return None
    lo = spec["base_min"]
    if spec["kind"] == "mixgood":
        return _mix_good(spec, window_rec, base_rec)
    if spec["kind"] == "sec":
        t = secondary_type(base_rec)
        vb = (base_rec.get("pt") or {}).get(t)
        vw = (window_rec.get("pt") or {}).get(t)
        if not vb or not vw or vb[0] < lo or vw[0] < lo / 2:
            return None
        mb, mw = vb[1] / vb[0], vw[1] / vw[0]
        se = _sd(vb[0], vb[1], vb[2]) * (1.0 / vw[0] + 1.0 / vb[0]) ** 0.5
        return {"delta": mw - mb, "z": (mw - mb) / se, "n_w": vw[0], "n_b": vb[0], "type": t} if se else None
    if spec["kind"] == "mix":
        sb, nb = _shares(base_rec)
        sw, nw = _shares(window_rec)
        if nb < lo or nw < lo / 2:
            return None
        best = max(set(sb) | set(sw), key=lambda t: (abs(sw.get(t, 0) - sb.get(t, 0)), t))
        return {"delta": abs(sw.get(best, 0) - sb.get(best, 0)), "z": None, "n_w": nw, "n_b": nb, "type": best}
    fbt = primary_fb(base_rec) if spec["kind"] == "fb" else None
    vb, nb, sdb = metric_value(spec, base_rec, fbt)
    vw, nw, _ = metric_value(spec, window_rec, fbt)
    if vb is None or vw is None or nb < lo or nw < lo / 2:
        return None
    if spec["kind"] == "avg":
        return {"delta": vw - vb, "z": None, "n_w": nw, "n_b": nb}
    inv = 1.0 / nw + 1.0 / nb
    if spec["kind"] == "rate":
        se = (vb * (1 - vb) * inv) ** 0.5
    elif spec["kind"] == "sd":
        se = vb * (inv / 2) ** 0.5        # se of a sample sd ~ sd / sqrt(2n)
    elif spec["kind"] == "q90":
        evs = base_rec.get("evs") or []
        se = Q90_SPREAD_MULT * (_quantile(evs, 0.95) - _quantile(evs, 0.85)) * inv ** 0.5
    else:
        se = sdb * inv ** 0.5
    if not se:
        return None
    d = vw - vb
    return {"delta": d, "z": d / se, "n_w": nw, "n_b": nb}


def flag(spec, ch, cut):
    """+1 (better), -1 (worse), 0 (no flag). Direction-neutral metrics (better 0)
    return the sign of the change; a pitch-mix shift returns +1 when big enough."""
    if not ch:
        return 0
    if spec["kind"] in ("mix", "mixgood"):
        return 1 if ch["delta"] >= cut["min"] else 0
    if (ch["z"] is not None and abs(ch["z"]) < cut["z"]) or abs(ch["delta"]) < cut["min"]:
        return 0
    s = 1 if ch["delta"] > 0 else -1
    return -s if spec["better"] == -1 else s


def _merge_h(a, b):
    return {"v": _add_vec(a["v"], b["v"]), "evs": a["evs"] + b["evs"]}


def _merge_p(a, b):
    fb = {t: list(v) for t, v in a["fb"].items()}
    for t, vec in b["fb"].items():
        fb[t] = _add_vec(fb[t], vec) if t in fb else list(vec)
    mix = dict(a["mix"])
    for t, n in b["mix"].items():
        mix[t] = mix.get(t, 0) + n
    return {"v": _add_vec(a["v"], b["v"]), "fb": fb, "mix": mix, "pt": _merge_pt(a.get("pt") or {}, b.get("pt") or {})}


def baseline(prior, before):
    """Prior-season record plus this season's record before the window (either may be None)."""
    if prior is None or before is None:
        return copy.deepcopy(prior if prior is not None else before)
    if "fb" in prior:
        return _merge_p(prior, before)
    if "evs" in prior:
        return _merge_h(prior, before)
    return {"v": _add_vec(prior["v"], before["v"])}     # Savant bat-tracking record


def sum_days(days, start, end):
    """Players' summed records over dates start..end inclusive (ISO strings)."""
    out = {"hitters": {}, "pitchers": {}}
    for date, rec in days.items():
        if not (start <= date <= end):
            continue
        for pid, r in rec["hitters"].items():
            out["hitters"][pid] = _merge_h(out["hitters"][pid], r) if pid in out["hitters"] else copy.deepcopy(r)
        for pid, r in rec["pitchers"].items():
            out["pitchers"][pid] = _merge_p(out["pitchers"][pid], r) if pid in out["pitchers"] else copy.deepcopy(r)
    return out


# ── Luck gap: season-to-date results vs what the skill inputs imply ──────────
LUCK_FEATURES = {"H": ["bb_rate", "bip_rate", "hard_pct", "barrel_pct", "sweet_pct", "avg_ev", "whiff_pct",
                       "chase_pct", "ev90"],
                 "P": ["k_rate", "bb_rate", "hard_allowed", "barrels_allowed", "whiff_pct", "csw_pct"]}


def luck_features(role, rec):
    """Skill inputs for the expected-OPS / ERA model (order = LUCK_FEATURES[role]); None if unmeasurable.
    statcasttrends.js stLuckFeatures mirrors this exactly."""
    if not rec:
        return None
    if role == "H":
        v = dict(zip(H_FIELDS, rec["v"]))
        pa, bbe = v["pa"], v["bbe"]
        if not pa or not bbe or not v["swings"]:
            return None
        evs = rec.get("evs") or []
        return [(v["bb"] + v["hbp"]) / pa, bbe / pa, v["hard"] / bbe, v["barrels"] / bbe, v["sweet"] / bbe,
                v["ev_sum"] / bbe, v["whiffs"] / v["swings"], v["chases"] / v["ooz"] if v["ooz"] else 0.0,
                _quantile(evs, 0.9) if evs else v["ev_sum"] / bbe]
    v = dict(zip(P_FIELDS, rec["v"]))
    if not v["bf"] or not v["bip_a"] or not v["pitches"] or not v["swings"]:
        return None
    return [v["k"] / v["bf"], (v["bb"] + v["hbp"]) / v["bf"], v["hard_a"] / v["bip_a"], v["barrels_a"] / v["bip_a"],
            v["whiffs"] / v["swings"], (v["called"] + v["whiffs"]) / v["pitches"]]


# ── Evaluation against past seasons ──────────────────────────────────────────
import datetime as _dt
import random as _random

GRADE_MIN = {"H": ("pa", 100), "P": ("outs", 90)}    # 100 PA / 30 IP, both before and after
WINDOWS = (14, 30)


def _shift(date, days):
    return (_dt.date.fromisoformat(date) + _dt.timedelta(days=days)).isoformat()


def outcome(role, rec):
    """Hitters: ops, hr_rate (and pa). Pitchers: era, whip, k_pct (and outs). None values when empty."""
    if role == "H":
        v = dict(zip(H_FIELDS, rec["v"])) if rec else {f: 0 for f in H_FIELDS}
        obp_d = v["ab"] + v["bb"] + v["hbp"] + v["sf"]
        obp = (v["h"] + v["bb"] + v["hbp"]) / obp_d if obp_d else None
        slg = (v["h"] + v["d2"] + 2 * v["d3"] + 3 * v["hr"]) / v["ab"] if v["ab"] else None
        return {"ops": obp + slg if obp is not None and slg is not None else None,
                "hr_rate": v["hr"] / v["pa"] if v["pa"] else None, "n": v["pa"]}
    v = dict(zip(P_FIELDS, rec["v"])) if rec else {f: 0 for f in P_FIELDS}
    o = v["outs"]
    return {"era": 27.0 * v["er"] / o if o else None, "whip": 3.0 * (v["h"] + v["bb"]) / o if o else None,
            "k_pct": v["k"] / v["bf"] if v["bf"] else None, "n": o}


def _improvement(role, pre, ros):
    """(primary, secondary) improvement, positive = better: OPS / HR rate, or ERA drop / K% gain."""
    if role == "H":
        a, b = ("ops", 1), ("hr_rate", 1)
    else:
        a, b = ("era", -1), ("k_pct", 1)
    imp = (ros[a[0]] - pre[a[0]]) * a[1] if ros[a[0]] is not None and pre[a[0]] is not None else None
    imp2 = (ros[b[0]] - pre[b[0]]) * b[1] if ros[b[0]] is not None and pre[b[0]] is not None else None
    return imp, imp2


def _buckets(values, k):
    """{key: bucket 0..k-1} by rank."""
    order = sorted(values, key=lambda kv: kv[1])
    return {key: min(k - 1, i * k // max(len(order), 1)) for i, (key, _) in enumerate(order)}


def metric_windows(spec, windows=None):
    """Windows a metric is graded on: its own "windows" if set (within `windows` when given), else
    `windows` or the default WINDOWS."""
    own = spec.get("windows")
    if windows is None:
        return tuple(own or WINDOWS)
    return tuple(w for w in windows if w in own) if own else tuple(windows)


def checkpoint_rows(season, cp_date, days, prior_tot, grade_min=True, metrics=None, windows=None):
    """One row per (player, metric, window) whose change is measurable at cp_date,
    using only days before cp_date for the change and the pre-level; the rest of
    the season (cp_date on) only for the graded improvement."""
    metrics = metrics or METRICS
    start = min(days)
    eve = _shift(cp_date, -1)
    ros = sum_days(days, cp_date, "9999-12-31")
    to_date = sum_days(days, start, eve)
    groups = {"H": "hitters", "P": "pitchers"}
    pre = {}
    for role, g in groups.items():
        for pid in set(to_date[g]) | set(prior_tot.get(g, {})):
            pr = baseline(prior_tot.get(g, {}).get(pid), to_date[g].get(pid))
            o_pre, o_ros = outcome(role, pr), outcome(role, ros[g].get(pid))
            if grade_min:
                f, lo = GRADE_MIN[role]
                if o_pre["n"] < lo or o_ros["n"] < lo:
                    continue
            imp, imp2 = _improvement(role, o_pre, o_ros)
            if imp is None:
                continue
            pre[(role, pid)] = {"pre": o_pre["ops" if role == "H" else "era"], "pre_n": o_pre["n"],
                                "imp": imp, "imp2": imp2}
    rows = []
    per = {name: metric_windows(spec, windows) for name, spec in metrics.items()}
    for win in sorted({w for ws in per.values() for w in ws}):
        wstart = _shift(cp_date, -win)
        window = sum_days(days, wstart, eve)
        before = sum_days(days, start, _shift(wstart, -1))
        for role, g in groups.items():
            for pid, wrec in window[g].items():
                p = pre.get((role, pid))
                if p is None:
                    continue
                base = baseline(prior_tot.get(g, {}).get(pid), before[g].get(pid))
                for name, spec in metrics.items():
                    if spec["role"] != role or win not in per[name]:
                        continue
                    ch = change(spec, wrec, base)
                    if ch is None:
                        continue
                    rows.append({"season": season, "cp": cp_date[5:], "pid": pid, "role": role, "metric": name,
                                 "win": win, "delta": ch["delta"], "z": ch["z"], "type": ch.get("type"), **p})
    for role in groups:
        keys = {(r["pid"]): r for r in rows if r["role"] == role}
        q = _buckets([(k, r["pre"]) for k, r in keys.items()], 5)
        nb = _buckets([(k, r["pre_n"]) for k, r in keys.items()], 3)
        for r in rows:
            if r["role"] == role:
                r["q"], r["nb"] = q[r["pid"]], nb[r["pid"]]
    return rows


def _stratum(r):
    return (r["season"], r["cp"], r["role"], r["metric"], r["win"], r["q"], r["nb"])


def match_controls(flagged, pool):
    """For each flagged row, the unflagged rows in its stratum (same season,
    checkpoint, role, metric, window, pre-level quintile, sample tercile):
    {"imp": mean improvement, "hit": share improving, "n"}; None if the stratum is empty."""
    by = {}
    for r in pool:
        by.setdefault(_stratum(r), []).append(r["imp"])
    out = []
    for r in flagged:
        xs = by.get(_stratum(r))
        out.append({"imp": sum(xs) / len(xs), "hit": sum(x > 0 for x in xs) / len(xs), "n": len(xs)} if xs else None)
    return out


def grade(rows, metric, win, cut, sign, boot=1000, seed=0):
    """Flagged (flag == sign) against stratum controls. hit_rate = share improving;
    lift = mean improvement minus the matched controls' mean improvement."""
    spec = METRICS[metric]
    cell = [r for r in rows if r["metric"] == metric and r["win"] == win]
    flags = [flag(spec, r, cut) for r in cell]
    flagged = [r for r, f in zip(cell, flags) if f == sign]
    pool = [r for r, f in zip(cell, flags) if f == 0]
    pairs = [(r, c) for r, c in zip(flagged, match_controls(flagged, pool)) if c is not None]
    if not pairs:
        return {"n": 0, "hit_rate": None, "ctrl_hit_rate": None, "lift": None, "lift2": None, "lift_ci": None}
    n = len(pairs)
    lift = sum(r["imp"] - c["imp"] for r, c in pairs) / n
    i2 = [r["imp2"] for r, _ in pairs if r["imp2"] is not None]
    res = {"n": n, "hit_rate": sum(r["imp"] > 0 for r, _ in pairs) / n,
           "ctrl_hit_rate": sum(c["hit"] for _, c in pairs) / n, "lift": lift,
           "mean_imp2": sum(i2) / len(i2) if i2 else None, "lift_ci": None}
    if boot:
        by_pid = {}
        for r, c in pairs:
            by_pid.setdefault((r["season"], r["pid"]), []).append(r["imp"] - c["imp"])
        groups = list(by_pid.values())
        rng = _random.Random(seed)
        stats = []
        for _ in range(boot):
            pick = [groups[rng.randrange(len(groups))] for _ in groups]
            flat = [x for g in pick for x in g]
            stats.append(sum(flat) / len(flat))
        stats.sort()
        res["lift_ci"] = [stats[int(0.025 * boot)], stats[int(0.975 * boot) - 1]]
    return res


HOLD_MIN_N = 40
HOLD_KEEP = 1 / 3     # the holdout must keep at least a third of the fit lift (same sign alone is a coin flip)


def verdict(fit, hold, expect):
    """expect: +1 if the flag should mean improvement, -1 if decline."""
    if not fit.get("lift") or expect * fit["lift"] <= 0:
        return "drop"
    ci = fit.get("lift_ci")
    ci_ok = ci is not None and (ci[0] > 0 if expect > 0 else ci[1] < 0)
    hold_ok = (hold.get("lift") is not None and hold.get("n", 0) >= HOLD_MIN_N
               and expect * hold["lift"] >= HOLD_KEEP * expect * fit["lift"])
    return "tested" if ci_ok and hold_ok else "weak"
