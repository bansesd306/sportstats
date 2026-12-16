"""Eigene Statistiken, die nur aus Ergebnissen und Torschützen berechnet werden.

Schreibt pro Liga:
  <liga>/derived.json  Team-Details, Torschützen-Details, Liga-Fakten
  <liga>/forecast.json Prognosen für die nächsten Spiele und Saison-Simulation
"""

from __future__ import annotations

import json
import random
from collections import Counter, defaultdict
from pathlib import Path

import roles

BUCKETS = ["1-15", "16-30", "31-45+", "46-60", "61-75", "76-90+"]
HOME_ADV = 40


def bucket(minute: int | None) -> int | None:
    if minute is None:
        return None
    if minute <= 45:
        return min(2, max(0, (minute - 1) // 15))
    return 3 + min(2, max(0, (minute - 46) // 15))


def goal_sides(m: dict) -> list[tuple[dict, str]]:
    """Ordnet jedes Tor dem Team zu, das getroffen hat ('home'/'away'), über den Spielstand."""
    out, ph, pa = [], 0, 0
    for g in sorted(m.get("goals") or [], key=lambda g: (g.get("min") or 0)):
        try:
            h, a = (int(x) for x in str(g["score"]).split(":"))
        except (ValueError, KeyError):
            continue
        side = "home" if h > ph else "away" if a > pa else None
        ph, pa = h, a
        if side:
            out.append((g, side))
    return out


def team_stats(matches: list[dict]) -> dict:
    done = sorted((m for m in matches if m.get("finished") and m.get("hg") is not None), key=lambda m: m["kickoff"])
    has_goals = any(m.get("goals") for m in done)
    teams: dict[str, dict] = {}

    def T(name):
        return teams.setdefault(name, {
            "results": [], "home": [0, 0, 0, 0, 0], "away": [0, 0, 0, 0, 0],  # S U N Tore Gegentore
            "cleanSheets": 0, "failedToScore": 0, "btts": 0, "over25": 0,
            "forBy": [0] * 6, "againstBy": [0] * 6,
            "firstGoal": 0, "firstGoalPts": 0, "conceded1st": 0, "conceded1stPts": 0,
            "ptsFromBehind": 0, "ptsLostFromLead": 0, "lateGoals": 0, "lateConceded": 0,
            "htLead": 0, "htLeadWon": 0, "pens": 0, "ogFor": 0,
            "biggestWin": None, "biggestLoss": None,
        })

    for m in done:
        sides = goal_sides(m) if has_goals else []
        for me, opp, gf, ga, where in ((m["home"], m["away"], m["hg"], m["ag"], "home"),
                                        (m["away"], m["home"], m["ag"], m["hg"], "away")):
            t = T(me)
            res = "W" if gf > ga else "D" if gf == ga else "L"
            pts = {"W": 3, "D": 1, "L": 0}[res]
            t["results"].append({"res": res, "gf": gf, "ga": ga, "opp": opp, "ha": where[0], "md": m.get("md"), "date": m["kickoff"]})
            rec = t[where]
            rec["WDL".index(res)] += 1
            rec[3] += gf
            rec[4] += ga
            t["cleanSheets"] += ga == 0
            t["failedToScore"] += gf == 0
            t["btts"] += gf > 0 and ga > 0
            t["over25"] += gf + ga > 2
            margin = gf - ga
            if res == "W" and (t["biggestWin"] is None or margin > t["biggestWin"]["m"]):
                t["biggestWin"] = {"m": margin, "score": f"{gf}:{ga}", "opp": opp}
            if res == "L" and (t["biggestLoss"] is None or -margin > t["biggestLoss"]["m"]):
                t["biggestLoss"] = {"m": -margin, "score": f"{gf}:{ga}", "opp": opp}
            if not sides:
                continue
            # Tore nach Minute, Spielverlauf
            lead_max, trail_max, ht_diff = 0, 0, 0
            cur = 0
            for g, side in sides:
                mine = side == where
                b = bucket(g.get("min"))
                if b is not None:
                    (t["forBy"] if mine else t["againstBy"])[b] += 1
                if (g.get("min") or 0) >= 80:
                    t["lateGoals" if mine else "lateConceded"] += 1
                if mine:
                    t["pens"] += bool(g.get("pen"))
                    t["ogFor"] += bool(g.get("og"))
                cur += 1 if mine else -1
                if (g.get("min") or 0) <= 45:
                    ht_diff = cur
                lead_max, trail_max = max(lead_max, cur), min(trail_max, cur)
            first_mine = sides[0][1] == where
            if first_mine:
                t["firstGoal"] += 1
                t["firstGoalPts"] += pts
            else:
                t["conceded1st"] += 1
                t["conceded1stPts"] += pts
            if trail_max < 0:
                t["ptsFromBehind"] += pts
            if lead_max > 0:
                t["ptsLostFromLead"] += 3 - pts
            if ht_diff > 0:
                t["htLead"] += 1
                t["htLeadWon"] += res == "W"

    out = {}
    for name, t in teams.items():
        res = [r["res"] for r in t["results"]]

        def streak(pred):
            n = 0
            for r in reversed(res):
                if not pred(r):
                    break
                n += 1
            return n

        def longest(pred):
            best = cur = 0
            for r in res:
                cur = cur + 1 if pred(r) else 0
                best = max(best, cur)
            return best

        cur_streak = {"type": res[-1], "len": streak(lambda r: r == res[-1])} if res else None
        p = len(res)
        last5 = t["results"][-5:]
        out[name] = {
            "p": p,
            "home": t["home"], "away": t["away"],
            "streak": cur_streak,
            "unbeaten": streak(lambda r: r != "L"), "winless": streak(lambda r: r != "W"),
            "longestWin": longest(lambda r: r == "W"), "longestUnbeaten": longest(lambda r: r != "L"),
            "cleanSheets": t["cleanSheets"], "failedToScore": t["failedToScore"],
            "btts": t["btts"], "over25": t["over25"],
            "form5": {"pts": sum({"W": 3, "D": 1, "L": 0}[r["res"]] for r in last5),
                      "gf": sum(r["gf"] for r in last5), "ga": sum(r["ga"] for r in last5)},
            "biggestWin": t["biggestWin"], "biggestLoss": t["biggestLoss"],
            "results": t["results"],
            **({
                "forBy": t["forBy"], "againstBy": t["againstBy"],
                "firstGoal": t["firstGoal"], "firstGoalPts": t["firstGoalPts"],
                "conceded1st": t["conceded1st"], "conceded1stPts": t["conceded1stPts"],
                "ptsFromBehind": t["ptsFromBehind"], "ptsLostFromLead": t["ptsLostFromLead"],
                "lateGoals": t["lateGoals"], "lateConceded": t["lateConceded"],
                "htLead": t["htLead"], "htLeadWon": t["htLeadWon"], "pens": t["pens"],
            } if has_goals else {}),
        }
    return out


def scorer_stats(matches: list[dict]) -> list[dict]:
    done = sorted((m for m in matches if m.get("finished") and m.get("goals")), key=lambda m: m["kickoff"])
    P: dict[str, dict] = {}
    for m in done:
        sides = goal_sides(m)
        final_h, final_a = m["hg"], m["ag"]
        for i, (g, side) in enumerate(sides):
            if g.get("og"):
                continue
            team = m["home"] if side == "home" else m["away"]
            key = f'{g["name"]}|{team}'
            p = P.setdefault(key, {"name": g["name"], "team": team, "goals": 0, "pens": 0, "first": 0, "winners": 0,
                                   "equalizers": 0, "h1": 0, "h2": 0, "late": 0, "home": 0, "away": 0,
                                   "games": set(), "braces": 0, "byMatch": Counter()})
            p["goals"] += 1
            p["pens"] += bool(g.get("pen"))
            p["first"] += i == 0
            p["h1" if (g.get("min") or 0) <= 45 else "h2"] += 1
            p["late"] += (g.get("min") or 0) >= 80
            p[side] += 1
            p["games"].add(m["id"])
            p["byMatch"][m["id"]] += 1
            h, a = (int(x) for x in g["score"].split(":"))
            mine, theirs = (h, a) if side == "home" else (a, h)
            if mine == theirs:
                p["equalizers"] += 1
            # Siegtor: der Treffer, ab dem der Vorsprung nie mehr eingeholt wurde und der Sieg feststand
            fm, ft = (final_h, final_a) if side == "home" else (final_a, final_h)
            if fm > ft and mine == ft + 1 and theirs <= ft:
                p["winners"] += 1
    out = []
    for p in P.values():
        out.append({k: v for k, v in p.items() if k not in ("games", "byMatch")} |
                   {"scoredIn": len(p["games"]), "braces": sum(1 for v in p["byMatch"].values() if v >= 2),
                    "npg": p["goals"] - p["pens"]})
    out.sort(key=lambda x: (-x["goals"], -x["npg"], x["name"]))
    return out


def league_facts(matches: list[dict]) -> dict:
    done = [m for m in matches if m.get("finished") and m.get("hg") is not None]
    n = len(done)
    if not n:
        return {}
    goals = sum(m["hg"] + m["ag"] for m in done)
    hw = sum(m["hg"] > m["ag"] for m in done)
    dr = sum(m["hg"] == m["ag"] for m in done)
    scores = Counter(f'{m["hg"]}:{m["ag"]}' for m in done)
    by = [0] * 6
    pens = ogs = late = 0
    for m in done:
        for g in m.get("goals") or []:
            b = bucket(g.get("min"))
            if b is not None:
                by[b] += 1
            pens += bool(g.get("pen"))
            ogs += bool(g.get("og"))
            late += (g.get("min") or 0) >= 80
    top = max(done, key=lambda m: m["hg"] + m["ag"])
    return {
        "games": n, "goals": goals, "perGame": round(goals / n, 2),
        "homeWin": round(hw / n * 100), "draw": round(dr / n * 100), "awayWin": round((n - hw - dr) / n * 100),
        "zeroZero": scores.get("0:0", 0), "commonScores": scores.most_common(5),
        "goalsBy": by, "pens": pens, "ownGoals": ogs, "lateGoals": late,
        "highest": {"home": top["home"], "away": top["away"], "score": f'{top["hg"]}:{top["ag"]}', "md": top.get("md")},
    }


# ------------------------------------------------------------ Prognosen

def probs(r_home: float, r_away: float) -> tuple[float, float, float]:
    """Sieg-, Remis-, Niederlage-Wahrscheinlichkeit aus Elo (mit Heimvorteil)."""
    diff = r_home + HOME_ADV - r_away
    e = 1 / (1 + 10 ** (-diff / 400))
    draw = max(0.12, 0.30 - abs(diff) / 2000)
    pw = max(0.02, e - draw / 2)
    pl = max(0.02, 1 - e - draw / 2)
    s = pw + draw + pl
    return pw / s, draw / s, pl / s


def forecast(matches: list[dict], table: list[dict], ratings: dict[str, float], zones: dict, sims: int = 10000) -> dict:
    upcoming = sorted((m for m in matches if not m.get("finished")), key=lambda m: m["kickoff"])
    next_md = upcoming[0]["md"] if upcoming else None
    preds = []
    for m in upcoming:
        if m["md"] != next_md:
            continue
        pw, pd, pl = probs(ratings.get(m["home"], 1500), ratings.get(m["away"], 1500))
        preds.append({"home": m["home"], "away": m["away"], "kickoff": m["kickoff"],
                      "p": [round(pw * 100), round(pd * 100), round(pl * 100)]})

    teams = [r["team"] for r in table]
    n = len(teams)
    if not n:
        return {"next": preds}
    base_pts = {r["team"]: r["pts"] for r in table}
    base_gd = {r["team"]: r["gd"] for r in table}
    fixtures = [(m["home"], m["away"], *probs(ratings.get(m["home"], 1500), ratings.get(m["away"], 1500))) for m in upcoming]
    pos_count = {t: [0] * n for t in teams}
    pts_sum = defaultdict(float)
    rng = random.Random(42)
    for _ in range(sims):
        pts = dict(base_pts)
        for h, a, pw, pd, _pl in fixtures:
            x = rng.random()
            if x < pw:
                pts[h] = pts.get(h, 0) + 3
            elif x < pw + pd:
                pts[h] = pts.get(h, 0) + 1
                pts[a] = pts.get(a, 0) + 1
            else:
                pts[a] = pts.get(a, 0) + 3
        order = sorted(teams, key=lambda t: (-pts[t], -base_gd[t], rng.random()))
        for i, t in enumerate(order):
            pos_count[t][i] += 1
            pts_sum[t] += pts[t]
    rows = []
    for t in teams:
        c = pos_count[t]
        pct = lambda a, b: round(sum(c[a - 1:b]) / sims * 100, 1)
        rows.append({
            "team": t, "expPts": round(pts_sum[t] / sims, 1),
            "title": pct(1, 1), "cl": pct(1, zones["cl"]), "europe": pct(1, zones["ecl"]),
            "playoff": pct(zones["playoff"], zones["playoff"]) if zones.get("playoff") else 0,
            "rel": pct(zones["rel"], n),
            "posDist": [round(x / sims * 100, 1) for x in c],
        })
    rows.sort(key=lambda r: -r["expPts"])
    return {"next": preds, "nextMd": next_md, "season": rows, "sims": sims, "remaining": len(fixtures)}


ZONES = {
    "bl1": {"cl": 4, "ecl": 6, "playoff": 16, "rel": 17},
    "pl": {"cl": 4, "ecl": 6, "rel": 18},
    "laliga": {"cl": 4, "ecl": 6, "rel": 18},
    "seriea": {"cl": 4, "ecl": 6, "rel": 18},
    "ligue1": {"cl": 3, "ecl": 5, "playoff": 16, "rel": 17},
}


def derive_all(data_dir: Path, write) -> dict:
    elo = json.loads((data_dir / "elo.json").read_text()) if (data_dir / "elo.json").exists() else {}
    done = {}
    for slug, zones in ZONES.items():
        mp = data_dir / slug / "matches.json"
        tp = data_dir / slug / "table.json"
        if not mp.exists():
            continue
        matches = json.loads(mp.read_text())["matches"]
        table = json.loads(tp.read_text()) if tp.exists() else []
        write(f"{slug}/derived.json", {
            "teams": team_stats(matches),
            "scorers": scorer_stats(matches),
            "league": league_facts(matches),
            "buckets": BUCKETS,
        })
        ratings = {r["team"]: r["elo"] for r in elo.get(slug, [])}
        if ratings and table:
            write(f"{slug}/forecast.json", forecast(matches, table, ratings, zones))
        done[slug] = len(matches)
    roles.run(data_dir, write)
    return done
