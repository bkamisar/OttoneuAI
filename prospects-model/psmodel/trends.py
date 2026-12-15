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
            "bbe", "ev_sum", "ev_sq", "la_sum", "la_sq", "hard", "barrels", "sweet", "pulled_air"]
P_FIELDS = ["bf", "outs", "er", "h", "bb", "hbp", "k",
            "pitches", "swings", "whiffs", "called", "zone", "ooz", "chases"]
FB_FIELDS = ["n", "speed_sum", "speed_sq", "spin_sum", "spin_sq", "ivb_sum", "ivb_sq", "ext_sum", "ext_sq"]
FASTBALLS = ("FF", "SI", "FC")
HARD_EV = 95.0
PULL_DEG = 15.0

_H_BOX = [("pa", "plateAppearances"), ("ab", "atBats"), ("h", "hits"), ("d2", "doubles"),
          ("d3", "triples"), ("hr", "homeRuns"), ("bb", "baseOnBalls"), ("hbp", "hitByPitch"),
          ("sf", "sacFlies")]
_P_BOX = [("bf", "battersFaced"), ("outs", "outs"), ("er", "earnedRuns"), ("h", "hits"),
          ("bb", "baseOnBalls"), ("hbp", "hitByPitch"), ("k", "strikeOuts")]
_HI = {f: i for i, f in enumerate(H_FIELDS)}
_PI = {f: i for i, f in enumerate(P_FIELDS)}


def _hitter(rec, pid):
    return rec["hitters"].setdefault(pid, {"v": [0] * len(H_FIELDS), "evs": []})


def _pitcher(rec, pid):
    return rec["pitchers"].setdefault(pid, {"v": [0] * len(P_FIELDS), "fb": {}, "mix": {}})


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
        if ptype:
            pr["mix"][ptype] = pr["mix"].get(ptype, 0) + 1
        if ptype in FASTBALLS:
            br = pd.get("breaks") or {}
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
