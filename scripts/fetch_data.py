"""Holt Fußballdaten aus kostenlosen Quellen und schreibt sie als JSON nach public/data.

Jede Quelle läuft für sich: Fällt eine aus, bleiben ihre alten Dateien stehen und
die anderen werden trotzdem aktualisiert. Der Status landet in public/data/status.json.
"""

from __future__ import annotations

import csv
import io
import json
import os
import re
import sys
import time
import traceback
from datetime import date, datetime, timezone
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from derive import derive_all  # noqa: E402
import espn  # noqa: E402
import clubinfo  # noqa: E402
import apifootball  # noqa: E402
import blcom  # noqa: E402
import news  # noqa: E402
import blmatch  # noqa: E402
import fcharts  # noqa: E402
import cups  # noqa: E402
import history  # noqa: E402

DATA = Path(__file__).resolve().parent.parent / "public" / "data"
UA = {"User-Agent": "Mozilla/5.0 (private sportstats app)"}
TIMEOUT = 30

# Ligen, die die App zeigt. fd = football-data.org-Code, us = Understat-Name.
LEAGUES = {
    "bl1": {"name": "Bundesliga", "fd": "BL1", "us": "Bundesliga", "elo": "GER"},
    "pl": {"name": "Premier League", "fd": "PL", "us": "EPL", "elo": "ENG"},
    "laliga": {"name": "La Liga", "fd": "PD", "us": "La_liga", "elo": "ESP"},
    "seriea": {"name": "Serie A", "fd": "SA", "us": "Serie_A", "elo": "ITA"},
    "ligue1": {"name": "Ligue 1", "fd": "FL1", "us": "Ligue_1", "elo": "FRA"},
}


def season_start_year(today: date | None = None) -> int:
    today = today or date.today()
    return today.year if today.month >= 7 else today.year - 1


def get(url: str, **kw) -> requests.Response:
    headers = {**UA, **kw.pop("headers", {})}
    r = requests.get(url, headers=headers, timeout=TIMEOUT, **kw)
    r.raise_for_status()
    return r


def write(name: str, payload) -> None:
    path = DATA / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


# ---------------------------------------------------------------- OpenLigaDB

def fetch_openligadb(season: int) -> dict:
    """Bundesliga: Tabelle, alle Spiele mit Torschützen, Torjäger. Kein Key nötig."""
    base = "https://api.openligadb.de"
    table = get(f"{base}/getbltable/bl1/{season}").json()
    matches = get(f"{base}/getmatchdata/bl1/{season}").json()
    scorers = get(f"{base}/getgoalgetters/bl1/{season}").json()
    current = get(f"{base}/getcurrentgroup/bl1").json()

    def final_score(m):
        res = [r for r in m.get("matchResults") or [] if r.get("resultTypeID") == 2]
        if not res and m.get("matchResults"):
            res = sorted(m["matchResults"], key=lambda r: r.get("resultOrderID", 0))[-1:]
        return (res[0]["pointsTeam1"], res[0]["pointsTeam2"]) if res else (None, None)

    out_matches = []
    for m in matches:
        h, a = final_score(m)
        out_matches.append({
            "id": m["matchID"],
            "md": (m.get("group") or {}).get("groupOrderID"),
            "kickoff": m.get("matchDateTimeUTC") or m.get("matchDateTime"),
            "home": m["team1"]["teamName"], "away": m["team2"]["teamName"],
            "homeShort": m["team1"].get("shortName"), "awayShort": m["team2"].get("shortName"),
            "homeLogo": m["team1"].get("teamIconUrl"), "awayLogo": m["team2"].get("teamIconUrl"),
            "hg": h, "ag": a, "finished": m.get("matchIsFinished", False),
            "goals": [{
                "min": g.get("matchMinute"), "name": g.get("goalGetterName"),
                "score": f'{g.get("scoreTeam1")}:{g.get("scoreTeam2")}',
                "pen": g.get("isPenalty", False), "og": g.get("isOwnGoal", False),
            } for g in m.get("goals") or []],
        })

    logos = {t["teamName"]: t.get("teamIconUrl") for t in table}
    out_table = [{
        "pos": i + 1, "team": t["teamName"], "short": t.get("shortName"), "logo": t.get("teamIconUrl"),
        "p": t["matches"], "w": t["won"], "d": t["draw"], "l": t["lost"],
        "gf": t["goals"], "ga": t["opponentGoals"], "gd": t["goalDiff"], "pts": t["points"],
    } for i, t in enumerate(table)]

    write("bl1/table.json", out_table)
    write("bl1/matches.json", {"currentMatchday": current.get("groupOrderID"), "matches": out_matches})
    write("bl1/scorers.json", [{"name": s["goalGetterName"], "goals": s["goalCount"]}
                               for s in sorted(scorers, key=lambda s: -s["goalCount"]) if s["goalCount"] > 0])
    write("bl1/logos.json", logos)
    return {"matches": len(out_matches), "teams": len(out_table)}


# ---------------------------------------------------------- football-data.org

def fetch_football_data(season: int) -> dict:
    """Top-5-Ligen: Tabellen, Torjäger, Spiele. Braucht FOOTBALL_DATA_KEY (gratis, 10 Aufrufe/Minute)."""
    key = os.environ.get("FOOTBALL_DATA_KEY")
    if not key:
        raise RuntimeError("FOOTBALL_DATA_KEY fehlt (GitHub-Secret anlegen)")
    hdr = {"X-Auth-Token": key}
    base = "https://api.football-data.org/v4/competitions"
    counts = {}
    for slug, lg in LEAGUES.items():
        st = get(f"{base}/{lg['fd']}/standings", headers=hdr).json()
        time.sleep(7)
        sc = get(f"{base}/{lg['fd']}/scorers?limit=50", headers=hdr).json()
        time.sleep(7)
        ma = get(f"{base}/{lg['fd']}/matches", headers=hdr).json()
        time.sleep(7)

        total = next((s for s in st.get("standings", []) if s.get("type") == "TOTAL"), {"table": []})
        split = {s["type"]: s["table"] for s in st.get("standings", []) if s.get("type") in ("HOME", "AWAY")}

        def rows(tbl):
            return [{
                "pos": r["position"], "team": r["team"]["name"], "short": r["team"].get("shortName"),
                "tla": r["team"].get("tla"), "logo": r["team"].get("crest"),
                "p": r["playedGames"], "w": r["won"], "d": r["draw"], "l": r["lost"],
                "gf": r["goalsFor"], "ga": r["goalsAgainst"], "gd": r["goalDifference"], "pts": r["points"],
                "form": r.get("form"),
            } for r in tbl]

        if slug != "bl1":  # Bundesliga-Tabelle kommt live von OpenLigaDB
            write(f"{slug}/table.json", rows(total["table"]))
            write(f"{slug}/scorers.json", [{
                "name": s["player"]["name"], "team": s["team"].get("shortName") or s["team"]["name"],
                "goals": s.get("goals") or 0, "assists": s.get("assists") or 0,
                "penalties": s.get("penalties") or 0, "games": s.get("playedMatches"),
            } for s in sc.get("scorers", [])])
            write(f"{slug}/matches.json", {
                "currentMatchday": (ma.get("matches") or [{}])[0].get("season", {}).get("currentMatchday"),
                "matches": [{
                    "id": m["id"], "md": m.get("matchday"), "kickoff": m["utcDate"],
                    "home": m["homeTeam"]["name"], "away": m["awayTeam"]["name"],
                    "homeShort": m["homeTeam"].get("shortName"), "awayShort": m["awayTeam"].get("shortName"),
                    "homeLogo": m["homeTeam"].get("crest"), "awayLogo": m["awayTeam"].get("crest"),
                    "hg": m["score"]["fullTime"]["home"], "ag": m["score"]["fullTime"]["away"],
                    "finished": m["status"] == "FINISHED", "goals": [],
                } for m in ma.get("matches", [])],
            })
        else:
            # Für die Bundesliga ergänzen wir Torjäger mit Vorlagen.
            write("bl1/scorers_fd.json", [{
                "name": s["player"]["name"], "team": s["team"].get("shortName") or s["team"]["name"],
                "goals": s.get("goals") or 0, "assists": s.get("assists") or 0,
                "penalties": s.get("penalties") or 0, "games": s.get("playedMatches"),
            } for s in sc.get("scorers", [])])
        write(f"{slug}/home_away.json", {"home": rows(split.get("HOME", [])), "away": rows(split.get("AWAY", []))})
        counts[slug] = len(total["table"])
    return counts


# ------------------------------------------------------------------ Understat

def _understat_vars(html: str) -> dict:
    out = {}
    for name in ("teamsData", "playersData", "datesData"):
        m = re.search(rf"var\s+{name}\s*=\s*JSON\.parse\('(.*?)'\)", html, re.S)
        if m:
            out[name] = json.loads(m.group(1).encode("utf-8").decode("unicode_escape"))
    return out


_US_SESSION: requests.Session | None = None


def _understat_league(us_name: str, season: int) -> tuple[dict, list]:
    """Gibt (teams, players) zurück. Probiert erst den JSON-Endpunkt, dann die HTML-Seite."""
    global _US_SESSION
    if _US_SESSION is None:
        _US_SESSION = requests.Session()
        _US_SESSION.headers.update(UA)
        _US_SESSION.get("https://understat.com", timeout=TIMEOUT)  # setzt nötige Cookies
    r = None
    try:
        r = _US_SESSION.get(f"https://understat.com/getLeagueData/{us_name}/{season}", timeout=TIMEOUT,
                            headers={"X-Requested-With": "XMLHttpRequest",
                                     "Referer": f"https://understat.com/league/{us_name}/{season}"})
        r.raise_for_status()
        d = r.json()
        return d["teams"], d["players"]
    except Exception:
        page = _US_SESSION.get(f"https://understat.com/league/{us_name}/{season}", timeout=TIMEOUT)
        v = _understat_vars(page.text)
        if "teamsData" not in v:
            api_info = f"API {r.status_code} {r.headers.get('content-type')} {r.text[:150]!r}" if r is not None else "API ohne Antwort"
            raise RuntimeError(f"Understat-Format unbekannt. {api_info} | Seite {page.status_code} {page.text[:200]!r}")
        return v["teamsData"], v["playersData"]


def fetch_understat(season: int) -> dict:
    """xG, xGA, xPts pro Team und xG/xA pro Spieler für die Top-5-Ligen."""
    counts = {}
    for slug, lg in LEAGUES.items():
        teams, players = _understat_league(lg["us"], season)
        team_rows = []
        for t in teams.values():
            h = t["history"]
            f = lambda k: round(sum(float(x[k]) for x in h), 2)
            team_rows.append({
                "team": t["title"], "p": len(h),
                "xg": f("xG"), "xga": f("xGA"), "npxg": f("npxG"), "npxga": f("npxGA"),
                "xpts": f("xpts"), "pts": sum(int(x["pts"]) for x in h),
                "gf": sum(int(x["scored"]) for x in h), "ga": sum(int(x["missed"]) for x in h),
                "ppda": round(sum(x["ppda"]["att"] for x in h) / max(1, sum(x["ppda"]["def"] for x in h)), 2),
                "last": [{"date": x["date"], "ha": x["h_a"], "xg": round(float(x["xG"]), 2),
                          "xga": round(float(x["xGA"]), 2), "gf": int(x["scored"]), "ga": int(x["missed"]),
                          "res": x["result"]} for x in h],
            })
        team_rows.sort(key=lambda r: -r["xpts"])
        player_rows = [{
            "id": p["id"], "name": p["player_name"], "team": p["team_title"], "pos": p["position"],
            "games": int(p["games"]), "min": int(p["time"]),
            "goals": int(p["goals"]), "assists": int(p["assists"]), "npg": int(p["npg"]),
            "xg": round(float(p["xG"]), 2), "xa": round(float(p["xA"]), 2), "npxg": round(float(p["npxG"]), 2),
            "shots": int(p["shots"]), "kp": int(p["key_passes"]),
            "xgchain": round(float(p["xGChain"]), 2), "xgbuildup": round(float(p["xGBuildup"]), 2),
            "yc": int(p["yellow_cards"]), "rc": int(p["red_cards"]),
        } for p in players]
        write(f"{slug}/xg_teams.json", team_rows)
        write(f"{slug}/xg_players.json", player_rows)
        counts[slug] = len(player_rows)
        time.sleep(2)
    return counts


# -------------------------------------------------------------------- ClubElo

def fetch_clubelo() -> dict:
    day = date.today().isoformat()
    try:
        text = get(f"https://api.clubelo.com/{day}").text
    except requests.RequestException:
        text = get(f"http://api.clubelo.com/{day}").text
    rows = list(csv.DictReader(io.StringIO(text)))
    wanted = {lg["elo"] for lg in LEAGUES.values()}
    out = [{"rank": r["Rank"], "club": r["Club"], "country": r["Country"], "level": int(r["Level"]),
            "elo": round(float(r["Elo"]))} for r in rows if r["Country"] in wanted or (r["Rank"] not in ("", "None") and int(r["Rank"]) <= 100)]
    out.sort(key=lambda r: -r["elo"])
    write("elo.json", out)
    return {"clubs": len(out)}


# ------------------------------------------------------------------ ESPN

def build_table(slug: str) -> None:
    ms = json.loads((DATA / slug / "matches.json").read_text())["matches"]
    teams = json.loads((DATA / slug / "teams.json").read_text())
    rows = {tid: {"id": tid, "team": t["name"], "short": t["short"], "logo": t["logoDark"], "p": 0, "w": 0, "d": 0, "l": 0,
                  "gf": 0, "ga": 0, "pts": 0} for tid, t in teams.items()}
    for m in ms:
        if not m.get("finished") or m.get("hg") is None:
            continue
        for tid, gf, ga in ((m["hid"], m["hg"], m["ag"]), (m["aid"], m["ag"], m["hg"])):
            r = rows.get(tid)
            if not r:
                continue
            r["p"] += 1; r["gf"] += gf; r["ga"] += ga
            k = "w" if gf > ga else "d" if gf == ga else "l"
            r[k] += 1
            r["pts"] += {"w": 3, "d": 1, "l": 0}[k]
    out = sorted(rows.values(), key=lambda r: (-r["pts"], -(r["gf"] - r["ga"]), -r["gf"], r["team"]))
    for i, r in enumerate(out):
        r["pos"] = i + 1
        r["gd"] = r["gf"] - r["ga"]
    write(f"{slug}/table.json", out)


def fetch_espn(season: int, full: bool) -> dict:
    tm_idx = None
    if full:
        try:
            tm_idx = espn.load_transfermarkt(Path("/tmp/tm_players.csv.gz"))
        except Exception as e:  # noqa: BLE001
            print(f"[hinweis] Transfermarkt-Datensatz: {e}")
    info, errors = {}, []
    for slug in LEAGUES:
        try:
            info[slug] = espn.run_league(slug, DATA, write, season, full, tm_idx)
            build_table(slug)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{slug}: {e}")
            traceback.print_exc()
    if errors and not info:
        raise RuntimeError("; ".join(errors))
    if errors:
        info["fehler"] = errors
    return info


# ------------------------------------------------------------- eigenes Elo

def _xg_score(xg):
    """Erwartetes Ergebnis (Sieg=1, Remis=0,5) aus den xG beider Teams per Poisson."""
    if not xg or xg[0] is None or xg[1] is None:
        return None
    import math
    pa = [math.exp(-xg[0]) * xg[0] ** i / math.factorial(i) for i in range(10)]
    pb = [math.exp(-xg[1]) * xg[1] ** i / math.factorial(i) for i in range(10)]
    win = sum(pa[i] * pb[j] for i in range(10) for j in range(10) if i > j)
    draw = sum(pa[i] * pb[i] for i in range(10))
    return win + 0.5 * draw


# Parameter per Backtest auf 1.500 Spielen der Top-5-Ligen gewählt (Dez 2026):
# K=20, Heimvorteil 40 Elo-Punkte, 30 % Gewicht auf das xG-Ergebnis.
ELO_K, ELO_HOME, ELO_XG_WEIGHT = 20, 40, 0.3


def _elo_run(matches, ratings=None, k=ELO_K, home_adv=ELO_HOME, xg_weight=ELO_XG_WEIGHT):
    r = dict(ratings or {})
    hist = {}
    for m in sorted((m for m in matches if m.get("finished") and m.get("hg") is not None), key=lambda m: m["kickoff"]):
        h, a = m["home"], m["away"]
        rh, ra = r.get(h, 1500.0), r.get(a, 1500.0)
        exp_h = 1 / (1 + 10 ** ((ra - rh - home_adv) / 400))
        res_h = 1.0 if m["hg"] > m["ag"] else 0.5 if m["hg"] == m["ag"] else 0.0
        xs = _xg_score(m.get("xg")) if xg_weight else None
        if xs is not None:
            res_h = (1 - xg_weight) * res_h + xg_weight * xs
        gd = abs(m["hg"] - m["ag"])
        mult = 1 if gd <= 1 else 1.5 if gd == 2 else (11 + gd) / 8
        delta = k * mult * (res_h - exp_h)
        r[h], r[a] = rh + delta, ra - delta
        hist.setdefault(h, []).append(round(r[h]))
        hist.setdefault(a, []).append(round(r[a]))
    return r, hist


def compute_elo(season: int) -> dict:
    """Berechnet eine eigene Elo-Teamstärke aus den Ergebnissen (keine externe Quelle nötig)."""
    out = {}
    for slug in LEAGUES:
        path = DATA / slug / "matches.json"
        if not path.exists():
            continue
        current = json.loads(path.read_text())["matches"]
        seed = {}
        prev_path = DATA / slug / "prev.json"
        if prev_path.exists():
            seed, _ = _elo_run(json.loads(prev_path.read_text()), {})
        teams = {m["home"] for m in current} | {m["away"] for m in current}
        start = {t: seed.get(t, 1450.0 if seed else 1500.0) for t in teams}
        ratings, hist = _elo_run(current, start)
        rows = []
        for t in teams:
            h = hist.get(t, [])
            base = h[-6] if len(h) >= 6 else round(start[t])
            rows.append({"team": t, "elo": round(ratings[t]), "trend": (h[-1] if h else base) - base, "hist": h[-10:]})
        rows.sort(key=lambda r: -r["elo"])
        out[slug] = rows
    write("elo.json", out)
    return {k: len(v) for k, v in out.items()}


# ----------------------------------------------------------------------- main

SOURCES = {
    "openligadb": lambda s: fetch_openligadb(s),
    "football_data": lambda s: fetch_football_data(s),
    "espn": lambda s: fetch_espn(s, full=True),
    "espn_live": lambda s: fetch_espn(s, full=False),
    "elo": lambda s: compute_elo(s),
    "derive": lambda s: derive_all(DATA, write),
    "clubinfo": lambda s: clubinfo.run_all(DATA, write, LEAGUES),
    "blcom": lambda s: blcom.run(DATA, write),
    "news": lambda s: news.run(DATA, write, LEAGUES),
    "blmatch": lambda s: blmatch.run(DATA, write),
    "fcharts": lambda s: fcharts.run(DATA, write, LEAGUES),
    "cups": lambda s: cups.run_all(DATA, write, s),
    "dfbprobe": lambda s: cups.probe_dfb(DATA, write, s),
    "history": lambda s: history.run(DATA, write, s),
    "apifootball_probe": lambda s: apifootball.probe(s, write),
    # Understat und ClubElo sperren Server von GitHub Actions aus, deshalb nicht im Standardlauf.
    "understat": lambda s: fetch_understat(s),
    "clubelo": lambda s: fetch_clubelo(),
}
DEFAULT = ["espn", "cups", "elo", "derive", "clubinfo", "blcom", "blmatch", "news", "fcharts", "history"]


def main(selected: list[str]) -> int:
    season = season_start_year()
    status_path = DATA / "status.json"
    status = json.loads(status_path.read_text()) if status_path.exists() else {}
    status["season"] = season
    status["leagues"] = {k: v["name"] for k, v in LEAGUES.items()}
    status.setdefault("sources", {})
    for gone in ("understat", "clubelo", "openligadb", "football_data", "espn_live", "espn"):
        if gone not in (selected or DEFAULT) and gone not in ("espn", "espn_live"):
            status["sources"].pop(gone, None)
    failures = 0
    for name in selected or DEFAULT:
        started = datetime.now(timezone.utc).isoformat(timespec="seconds")
        try:
            info = SOURCES[name](season)
            status["sources"][name] = {"ok": True, "updated": started, "info": info}
            print(f"[ok] {name}: {info}")
        except Exception as e:  # noqa: BLE001 - jede Quelle soll einzeln scheitern dürfen
            failures += 1
            prev = status["sources"].get(name, {})
            status["sources"][name] = {"ok": False, "checked": started, "error": f"{type(e).__name__}: {e}"[:300],
                                       "lastSuccess": prev.get("updated") or prev.get("lastSuccess")}
            print(f"[FEHLER] {name}: {e}", file=sys.stderr)
            traceback.print_exc()
    status["generated"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    write("status.json", status)
    return 1 if failures == len(selected or DEFAULT) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
