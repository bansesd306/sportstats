"""Daten von ESPNs öffentlicher Web-API (inoffiziell, nur für private Nutzung).

Pro Liga in public/data/<liga>/:
  teams.json      Wappen, Farben, Namen
  matches.json    alle Spiele der Saison (vergangen + künftig)
  m/<id>.json     Spieldetails: Statistiken, Aufstellungen, Ereignisse, Schüsse mit eigenem xG
  squads.json     Kader mit Bio-Daten (Alter, Größe, Nation, Verletzungen)
  players.json    Saison-Statistiken jedes Spielers (aus den Spieldetails summiert)
  teamstats.json  Saison-Statistiken jedes Teams
  prev.json       Ergebnisse der Vorsaison (für Elo)
"""

from __future__ import annotations

import json
import math
import re
import time
import unicodedata
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

import requests

SITE = "https://site.api.espn.com/apis/site/v2/sports/soccer"
ESPN = {"bl1": "ger.1", "pl": "eng.1", "laliga": "esp.1", "seriea": "ita.1", "ligue1": "fra.1"}
HEADERS = {"User-Agent": "Mozilla/5.0 (private sportstats app)", "Accept": "application/json"}

# Eigenes xG-Modell: logistische Regression, Startwerte aus 6.428 Schüssen (StatsBomb Open Data),
# im Dez. 2026 nachkalibriert auf 19.745 Schüssen der Top-5-Ligen aus ESPN-Koordinaten (Saison 2026/27).
# Merkmale: Distanz (m), Torwinkel (rad), Kopfball, direkter Freistoß, Distanz*Kopfball
XG_W = [-1.5898, -0.0794, 1.4506, -0.374, 0.9871, -0.1098]
XG_PENALTY = 0.76
XG_VERSION = 3  # hochzählen, wenn sich das Modell ändert: gespeicherte Spiele werden dann neu bewertet

_session = requests.Session()
_session.headers.update(HEADERS)


def jget(url: str, retries: int = 2):
    for i in range(retries + 1):
        try:
            r = _session.get(url, timeout=30)
            r.raise_for_status()
            return r.json()
        except requests.RequestException:
            if i == retries:
                raise
            time.sleep(2 + i * 3)


def minute(display: str | None) -> int | None:
    if not display:
        return None
    m = re.match(r"(\d+)'?(?:\+(\d+))?", display.replace("'", "'"))
    return int(m.group(1)) if m else None


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z ]", "", s).strip()


def shot_xg(x: float | None, y: float | None, head: bool, fk: bool, pen: bool) -> float:
    if pen:
        return XG_PENALTY
    if x is None or y is None:
        return 0.05
    dx = max(0.1, (100 - x) * 1.05)
    dy = (y - 50) * 0.68
    dist = math.hypot(dx, dy)
    ang = math.atan2(7.32 * dx, dx * dx + dy * dy - (7.32 / 2) ** 2)
    if ang < 0:
        ang += math.pi
    f = [1, dist, ang, float(head), float(fk), dist * head]
    z = sum(w * v for w, v in zip(XG_W, f))
    return round(1 / (1 + math.exp(-z)), 3)


# ------------------------------------------------------------------ Teams

# Deutsche Vereinsnamen (ESPN liefert englische)
DE_NAMES = {
    "Bayern Munich": ("FC Bayern München", "Bayern"), "Bayer Leverkusen": ("Bayer 04 Leverkusen", "Leverkusen"),
    "FC Cologne": ("1. FC Köln", "Köln"), "Hamburg SV": ("Hamburger SV", "HSV"), "Mainz": ("1. FSV Mainz 05", "Mainz"),
    "Schalke 04": ("FC Schalke 04", "Schalke"), "Werder Bremen": ("SV Werder Bremen", "Bremen"),
    "Borussia Mönchengladbach": ("Borussia Mönchengladbach", "Gladbach"), "1. FC Union Berlin": ("1. FC Union Berlin", "Union"),
    "St. Pauli": ("FC St. Pauli", "St. Pauli"), "1. FC Heidenheim 1846": ("1. FC Heidenheim", "Heidenheim"),
    "VfL Wolfsburg": ("VfL Wolfsburg", "Wolfsburg"), "Holstein Kiel": ("Holstein Kiel", "Kiel"), "VfL Bochum": ("VfL Bochum", "Bochum"),
    "Hertha Berlin": ("Hertha BSC", "Hertha"), "Fortuna Düsseldorf": ("Fortuna Düsseldorf", "Düsseldorf"),
    "Inter Milan": ("Inter", "Inter"), "Internazionale": ("Inter", "Inter"),
}

def fetch_teams(code: str) -> dict:
    d = jget(f"{SITE}/{code}/teams")
    out = {}
    for t in d["sports"][0]["leagues"][0]["teams"]:
        t = t["team"]
        logos = {("dark" if "dark" in l.get("rel", []) else "default"): l["href"] for l in t.get("logos", [])}
        name, short = DE_NAMES.get(t["displayName"], (t["displayName"], t.get("shortDisplayName") or t["displayName"]))
        out[t["id"]] = {
            "id": t["id"], "name": name, "short": short,
            "abbr": t.get("abbreviation"), "color": "#" + (t.get("color") or "334455"),
            "alt": "#" + (t.get("alternateColor") or "ffffff"),
            "logo": logos.get("default"), "logoDark": logos.get("dark") or logos.get("default"),
        }
    return out


# ---------------------------------------------------------------- Spiele

def _event_to_match(ev: dict, league_slug_hint: str) -> dict | None:
    comp = ev["competitions"][0]
    # Nur Ligaspiele (Teamspielpläne enthalten auch Pokal/Europapokal)
    slug = (ev.get("league") or {}).get("slug") or (ev.get("season") or {}).get("slug", "")
    if league_slug_hint and slug and slug != league_slug_hint and LEAGUE_SLUG.get(league_slug_hint, "@") not in slug:
        return None
    teams = {c["homeAway"]: c for c in comp["competitors"]}
    if "home" not in teams or "away" not in teams:
        return None

    def score(c):
        s = c.get("score")
        if isinstance(s, dict):
            return int(s.get("value", 0))
        try:
            return int(s)
        except (TypeError, ValueError):
            return None

    st = comp.get("status") or ev.get("status") or {}
    state = st.get("type", {}).get("state", "pre")
    return {
        "id": ev["id"], "kickoff": ev["date"], "timeValid": ev.get("timeValid", comp.get("timeValid", True)),
        "hid": teams["home"]["team"]["id"], "aid": teams["away"]["team"]["id"],
        "state": state, "finished": bool(st.get("type", {}).get("completed")),
        "clock": st.get("displayClock") if state == "in" else None,
        "statusText": st.get("type", {}).get("shortDetail") or st.get("type", {}).get("description"),
        "hg": score(teams["home"]) if state != "pre" else None,
        "ag": score(teams["away"]) if state != "pre" else None,
    }


LEAGUE_SLUG = {"ger.1": "german-bundesliga", "eng.1": "english-premier-league", "esp.1": "spanish-laliga",
               "ita.1": "italian-serie-a", "fra.1": "french-ligue-1"}


def fetch_schedule(code: str, team_ids: list[str], season: int | None = None) -> dict[str, dict]:
    hint = code
    matches: dict[str, dict] = {}
    for tid in team_ids:
        urls = [f"{SITE}/{code}/teams/{tid}/schedule" + (f"?season={season}" if season else "")]
        if season is None:
            urls.append(f"{SITE}/{code}/teams/{tid}/schedule?fixture=true")
        for u in urls:
            try:
                d = jget(u)
            except requests.RequestException as e:
                print(f"[hinweis] Spielplan {tid}: {e}")
                continue
            for ev in d.get("events", []):
                m = _event_to_match(ev, hint)
                if m:
                    matches[m["id"]] = m
            time.sleep(0.2)
    return matches


def assign_matchdays(matches: list[dict]) -> None:
    """ESPN liefert keine Spieltage. Schätzung: n-tes Ligaspiel beider Teams."""
    by_team = defaultdict(list)
    for m in sorted(matches, key=lambda m: m["kickoff"]):
        by_team[m["hid"]].append(m["id"])
        by_team[m["aid"]].append(m["id"])
    idx = {tid: {mid: i for i, mid in enumerate(ids)} for tid, ids in by_team.items()}
    for m in matches:
        m["md"] = max(idx[m["hid"]][m["id"]], idx[m["aid"]][m["id"]]) + 1


def fetch_scoreboard(code: str) -> list[dict]:
    d = jget(f"{SITE}/{code}/scoreboard")
    return [x for x in (_event_to_match(ev, "") for ev in d.get("events", [])) if x]


# ---------------------------------------------------------- Spieldetails

TEAM_STATS = ["possessionPct", "totalShots", "shotsOnTarget", "blockedShots", "wonCorners", "foulsCommitted",
              "yellowCards", "redCards", "offsides", "saves", "accuratePasses", "totalPasses", "accurateCrosses",
              "totalCrosses", "totalLongBalls", "accurateLongBalls", "effectiveTackles", "totalTackles",
              "interceptions", "effectiveClearance", "totalClearance", "penaltyKickGoals", "penaltyKickShots"]
PLAYER_STATS = {"totalGoals": "g", "goalAssists": "a", "totalShots": "sh", "shotsOnTarget": "sot",
                "foulsCommitted": "fc", "foulsSuffered": "fs", "yellowCards": "yc", "redCards": "rc",
                "offsides": "off", "saves": "sv", "goalsConceded": "gc", "ownGoals": "og"}

SHOT_TYPES = {"Shot On Target": "saved", "Shot Off Target": "off", "Shot Blocked": "blocked",
              "Goal": "goal", "Goal - Header": "goal", "Goal - Free-kick": "goal", "Penalty - Scored": "goal",
              "Goal - Penalty": "goal", "Penalty - Saved": "saved", "Penalty - Missed": "off", "Shot Hit Woodwork": "post"}


def _num(v):
    try:
        f = float(v)
        return int(f) if f.is_integer() else round(f, 1)
    except (TypeError, ValueError):
        return None


def process_summary(d: dict, match: dict) -> dict:
    comp = d["header"]["competitions"][0]
    side_of = {c["team"]["id"]: c["homeAway"] for c in comp["competitors"]}
    out = {"id": match["id"], "kickoff": match["kickoff"], "hid": match["hid"], "aid": match["aid"],
           "hg": match.get("hg"), "ag": match.get("ag"), "state": match.get("state"),
           "venue": (d.get("gameInfo") or {}).get("venue", {}).get("fullName"),
           "city": ((d.get("gameInfo") or {}).get("venue", {}).get("address") or {}).get("city"),
           "attendance": (d.get("gameInfo") or {}).get("attendance") or None,
           "stats": {}, "lineups": {}, "events": [], "shots": []}

    for t in (d.get("boxscore") or {}).get("teams", []):
        side = side_of.get(t["team"]["id"]) or t.get("homeAway")
        out["stats"][side] = {s["name"]: _num(s.get("displayValue")) for s in t.get("statistics", []) if s["name"] in TEAM_STATS}

    name_to_id, id_side = {}, {}
    end_min = 90
    for e in d.get("keyEvents", []):
        mm = minute((e.get("clock") or {}).get("displayValue"))
        if mm and mm > end_min and e["type"]["text"] != "Substitution":
            end_min = min(mm, 120)

    for r in d.get("rosters", []):
        side = r.get("homeAway")
        players = []
        for p in r.get("roster", []):
            a = p["athlete"]
            name_to_id[(side, norm(a["displayName"]))] = a["id"]
            name_to_id.setdefault(("*", norm(a["displayName"])), a["id"])
            id_side[a["id"]] = side
            st = {PLAYER_STATS[s["name"]]: _num(s.get("displayValue")) or 0 for s in p.get("stats", []) if s["name"] in PLAYER_STATS}
            players.append({"id": a["id"], "name": a["displayName"], "short": a.get("shortName"), "no": p.get("jersey"),
                            "pos": (p.get("position") or {}).get("abbreviation"), "fp": _num(p.get("formationPlace")),
                            "start": bool(p.get("starter")), "in": None, "out": None, **st})
        out["lineups"][side] = {"formation": r.get("formation"), "players": players}

    pl_index = {p["id"]: p for s in out["lineups"].values() for p in s["players"]}

    def pid(name, side=None):
        n = norm(name)
        return name_to_id.get((side, n)) or name_to_id.get(("*", n))

    for e in d.get("keyEvents", []):
        typ = e["type"]["text"]
        mm = minute((e.get("clock") or {}).get("displayValue"))
        side = side_of.get((e.get("team") or {}).get("id"))
        parts = [p["athlete"] for p in e.get("participants", [])]
        if typ == "Substitution" and len(parts) >= 2:
            pin, pout = parts[0].get("id"), parts[1].get("id")
            if pin in pl_index:
                pl_index[pin]["in"] = mm
            if pout in pl_index:
                pl_index[pout]["out"] = mm
            out["events"].append({"t": "sub", "min": mm, "side": side, "in": parts[0].get("displayName"), "out": parts[1].get("displayName")})
        elif typ.startswith("Goal") or typ.startswith("Penalty - Scored") or typ == "Own Goal":
            og = "Own Goal" in typ or "own goal" in (e.get("text") or "").lower()
            out["events"].append({"t": "goal", "min": mm, "side": side, "player": parts[0].get("displayName") if parts else None,
                                  "pid": parts[0].get("id") if parts else None,
                                  "assist": parts[1].get("displayName") if len(parts) > 1 and not og else None,
                                  "aid": parts[1].get("id") if len(parts) > 1 and not og else None,
                                  "pen": "enalty" in typ or "penalty" in (e.get("text") or "").lower(), "og": og,
                                  "head": "Header" in typ})
        elif typ in ("Yellow Card", "Red Card", "Second Yellow"):
            kind = "yc" if typ == "Yellow Card" else "rc"
            if typ == "Red Card" and "second yellow" in (e.get("text") or "").lower():
                kind = "yrc"
            p0 = parts[0] if parts else {}
            out["events"].append({"t": kind, "min": mm, "side": side, "player": p0.get("displayName"), "pid": p0.get("id")})
            if kind in ("rc", "yrc") and p0.get("id") in pl_index:
                pl_index[p0["id"]]["out"] = mm

    # Minuten
    for p in pl_index.values():
        if p["start"]:
            p["min"] = (p["out"] if p["out"] is not None else end_min)
        elif p["in"] is not None:
            p["min"] = max(1, (p["out"] if p["out"] is not None else end_min) - p["in"])
        else:
            p["min"] = 0

    # Schüsse aus dem Liveticker
    team_name_side = {}
    for c in comp["competitors"]:
        for k in ("displayName", "shortDisplayName", "name", "location"):
            if c["team"].get(k):
                team_name_side[c["team"][k]] = c["homeAway"]
    for c in d.get("commentary", []):
        p = c.get("play") or {}
        typ = (p.get("type") or {}).get("text")
        if typ not in SHOT_TYPES:
            continue
        txt = p.get("text") or ""
        if "own goal" in txt.lower():
            continue
        side = team_name_side.get((p.get("team") or {}).get("displayName"))
        parts = [x["athlete"].get("displayName") for x in p.get("participants", [])]
        shooter = parts[0] if parts else None
        assister = parts[1] if len(parts) > 1 and "ssisted" in txt else None
        pen = "penalty" in txt.lower() or typ.startswith("Penalty")
        head = "header" in txt.lower()
        fk = "free kick" in txt.lower() and "direct" in txt.lower() or typ == "Goal - Free-kick"
        x, y = p.get("fieldPositionX"), p.get("fieldPositionY")
        xg = shot_xg(x, y, head, fk, pen)
        out["shots"].append({"side": side, "min": minute((p.get("clock") or {}).get("displayValue")),
                             "pid": pid(shooter, side) if shooter else None, "name": shooter,
                             "aid": pid(assister, side) if assister else None,
                             "res": SHOT_TYPES[typ], "x": x, "y": y, "xg": xg, "head": head, "pen": pen, "fk": fk})
    sum_xg(out)
    return out


def no_shot_coverage(det: dict) -> bool:
    """True, wenn ESPN für das Spiel keine Schussdaten liefert (z. B. DFB-Pokal): Teamsummen zeigen viele
    Schüsse, im Liveticker stehen aber nur die Tore und keine Positionen. xG wäre dann erfunden."""
    shots = det.get("shots") or []
    if any(s.get("x") is not None for s in shots):
        return False
    total = sum((det.get("stats", {}).get(side, {}).get("totalShots") or 0) for side in ("home", "away"))
    return total >= 6 and len(shots) < total / 2


def sum_xg(det: dict) -> None:
    # Elfmeterschießen (ab Minute 121) zählt nicht als Schüsse und nicht für xG
    det["shots"] = [s for s in det.get("shots") or [] if (s.get("min") or 0) <= 120]
    if no_shot_coverage(det):
        det["noxg"] = True
        for side in ("home", "away"):
            for k in ("xg", "npxg", "xgot"):
                det.get("stats", {}).get(side, {}).pop(k, None)
        det["shots"] = [s for s in det.get("shots") or [] if s.get("res") == "goal"]
        det["xgv"] = XG_VERSION
        return
    det.pop("noxg", None)
    for side in ("home", "away"):
        sh = [s for s in det["shots"] if s["side"] == side]
        det["stats"].setdefault(side, {})["xg"] = round(sum(s["xg"] for s in sh), 2)
        det["stats"][side]["npxg"] = round(sum(s["xg"] for s in sh if not s["pen"]), 2)
        det["stats"][side]["xgot"] = round(sum(s["xg"] for s in sh if s["res"] in ("goal", "saved")), 2)
    det["xgv"] = XG_VERSION


def rescore(det: dict) -> bool:
    """Gespeichertes Spiel mit dem aktuellen xG-Modell neu bewerten. True, wenn etwas geändert wurde."""
    if det.get("xgv") == XG_VERSION:
        return False
    for s in det.get("shots") or []:
        s["xg"] = shot_xg(s.get("x"), s.get("y"), bool(s.get("head")), bool(s.get("fk")), bool(s.get("pen")))
    sum_xg(det)
    return True


# --------------------------------------------------------------- Kader

def fetch_squad(code: str, tid: str) -> list[dict]:
    d = jget(f"{SITE}/{code}/teams/{tid}/roster")
    out = []
    for a in d.get("athletes", []):
        inj = a.get("injuries") or []
        out.append({
            "id": a["id"], "name": a.get("displayName"), "first": a.get("firstName"), "last": a.get("lastName"),
            "no": a.get("jersey"), "pos": (a.get("position") or {}).get("abbreviation"),
            "posName": (a.get("position") or {}).get("displayName"),
            "age": a.get("age"), "dob": (a.get("dateOfBirth") or "")[:10] or None,
            "height": round(a["height"] * 2.54) if a.get("height") else None,
            "nat": a.get("citizenship"), "flag": (a.get("flag") or {}).get("href"),
            "injury": (inj[0].get("status") or inj[0].get("type", {}).get("description")) if inj else None,
        })
    return out


# ------------------------------------------------------- Marktwerte, Fotos

TM_URL = "https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data/players.csv.gz"


def load_transfermarkt(cache: Path) -> dict:
    """Transfermarkt-Datensatz (CC0, dcaribou/transfermarkt-datasets). Stand laut Projekt: Juni 2026.
    Index: (Geburtsdatum, Nachname) -> Marktwert, Foto, Fuß, Vertrag."""
    import csv
    import gzip
    import io
    if not cache.exists() or (time.time() - cache.stat().st_mtime) > 7 * 86400:
        r = _session.get(TM_URL, timeout=120)
        r.raise_for_status()
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_bytes(r.content)
    rows = csv.DictReader(io.StringIO(gzip.decompress(cache.read_bytes()).decode("utf-8")))
    idx = {}
    for r in rows:
        dob = (r.get("date_of_birth") or "")[:10]
        if not dob:
            continue
        rec = {"mv": int(float(r["market_value_in_eur"])) if r.get("market_value_in_eur") else None,
               "mvMax": int(float(r["highest_market_value_in_eur"])) if r.get("highest_market_value_in_eur") else None,
               "img": r.get("image_url") or None, "foot": r.get("foot") or None,
               "contract": (r.get("contract_expiration_date") or "")[:10] or None,
               "tmClub": r.get("current_club_name"), "tmSeason": r.get("last_season")}
        for key in {norm(r.get("last_name") or ""), norm((r.get("name") or "").split(" ")[-1])}:
            if key:
                old = idx.get((dob, key))
                if not old or (r.get("last_season") or "") > (old.get("tmSeason") or ""):
                    idx[(dob, key)] = rec
    return idx


def tm_lookup(idx: dict, p: dict) -> dict | None:
    if not p.get("dob"):
        return None
    for key in (norm(p.get("last") or ""), norm((p.get("name") or "").split(" ")[-1])):
        if key and (p["dob"], key) in idx:
            return idx[(p["dob"], key)]
    return None


# ------------------------------------------------------- Aggregation

def aggregate(details: list[dict], teams: dict) -> tuple[dict, dict, dict]:
    P: dict[str, dict] = {}
    T: dict[str, dict] = {}
    LOG: dict[str, dict] = defaultdict(lambda: {"games": [], "shots": []})
    for m in details:
        if m.get("state") != "post":
            continue
        sides = {"home": m["hid"], "away": m["aid"]}
        for side, tid in sides.items():
            opp = "away" if side == "home" else "home"
            st, os_ = m["stats"].get(side, {}), m["stats"].get(opp, {})
            t = T.setdefault(tid, defaultdict(float))
            t["games"] += 1
            for k, v in st.items():
                if isinstance(v, (int, float)):
                    t[k] += v
            for k in ("xg", "npxg", "xgot", "totalShots", "shotsOnTarget", "possessionPct", "accuratePasses", "totalPasses"):
                if isinstance(os_.get(k), (int, float)):
                    t["opp_" + k] += os_[k]
            gf, ga = (m["hg"], m["ag"]) if side == "home" else (m["ag"], m["hg"])
            t["gf"] += gf or 0
            t["ga"] += ga or 0
            t["xpts"] += xpts_from_shots([s["xg"] for s in m["shots"] if s["side"] == side],
                                         [s["xg"] for s in m["shots"] if s["side"] == opp])
            for e in m["events"]:
                if e["t"] == "goal" and e["side"] == side and e.get("pen"):
                    t["penGoals"] += 1
            # Spieler
            for p in m["lineups"].get(side, {}).get("players", []):
                if not p.get("min"):
                    continue
                r = P.setdefault(p["id"], defaultdict(float, {"id": p["id"], "name": p["name"], "tid": tid}))
                r["tid"] = tid
                my_sh = [x for x in m["shots"] if x.get("pid") == p["id"]]
                LOG[p["id"]]["games"].append([m["id"], sides[opp], side[0], p["min"], p.get("g") or 0, p.get("a") or 0,
                                              p.get("sh") or 0, p.get("sot") or 0, round(sum(x["xg"] for x in my_sh), 2),
                                              round(sum(x["xg"] for x in m["shots"] if x.get("aid") == p["id"]), 2),
                                              p.get("yc") or 0, p.get("rc") or 0, 1 if p["start"] else 0, gf, ga])
                LOG[p["id"]]["shots"].extend([[x["x"], x["y"], x["xg"], x["res"][0], 1 if x["head"] else 0] for x in my_sh if x["x"] is not None])
                r["apps"] += 1
                r["starts"] += 1 if p["start"] else 0
                r["min"] += p["min"]
                for k in ("g", "a", "sh", "sot", "fc", "fs", "yc", "rc", "off", "sv", "og"):
                    r[k] += p.get(k) or 0
                if p.get("pos") == "G":
                    r["gkGames"] += 1
                    r["gc"] += ga or 0
                    r["cs"] += 1 if (ga or 0) == 0 and p["start"] and p["min"] >= 85 else 0
                    on_t = [s for s in m["shots"] if s["side"] == opp and s["res"] in ("goal", "saved") and not s.get("og")]
                    r["xgotFaced"] += sum(s["xg"] for s in on_t)
                    r["sotFaced"] += len(on_t)
        for s in m["shots"]:
            if s.get("pid") in P or s.get("pid"):
                r = P.setdefault(s["pid"], defaultdict(float, {"id": s["pid"], "name": s["name"], "tid": sides.get(s["side"])}))
                r["xg"] += s["xg"]
                r["npxg"] += 0 if s["pen"] else s["xg"]
                r["headSh"] += 1 if s["head"] else 0
                r["boxSh"] += 1 if (s["x"] or 0) >= 83 else 0
                if s["res"] == "goal":
                    r["headG"] += 1 if s["head"] else 0
                    r["penG"] += 1 if s["pen"] else 0
                if s["pen"]:
                    r["penAtt"] += 1
            if s.get("aid"):
                r = P.setdefault(s["aid"], defaultdict(float, {"id": s["aid"], "name": None, "tid": sides.get(s["side"])}))
                r["xa"] += s["xg"]
                r["kp"] += 1
    players = {}
    for pid_, r in P.items():
        r = dict(r)
        for k in ("xg", "npxg", "xa", "xgotFaced"):
            if k in r:
                r[k] = round(r[k], 2)
        for k, v in list(r.items()):
            if isinstance(v, float) and v.is_integer():
                r[k] = int(v)
        if "xgotFaced" in r:
            r["gPrevented"] = round(r["xgotFaced"] - r.get("gc", 0), 2)
        players[pid_] = r
    teamstats = {}
    for tid, t in T.items():
        t = dict(t)
        g = t["games"] or 1
        t["possessionPct"] = round(t.get("possessionPct", 0) / g, 1)
        t["opp_possessionPct"] = round(t.get("opp_possessionPct", 0) / g, 1)
        for k, v in list(t.items()):
            if isinstance(v, float):
                t[k] = round(v, 2) if not v.is_integer() else int(v)
        teamstats[tid] = t
    return players, teamstats, dict(LOG)


def xpts_from_shots(a: list[float], b: list[float]) -> float:
    """Erwartete Punkte: Torverteilung je Team aus den Einzel-xG (Poisson-Binomial)."""
    def dist(xs):
        d = [1.0]
        for p in xs:
            nd = [0.0] * (len(d) + 1)
            for i, v in enumerate(d):
                nd[i] += v * (1 - p)
                nd[i + 1] += v * p
            d = nd
        return d
    da, db = dist(a), dist(b)
    win = sum(pa * pb for i, pa in enumerate(da) for j, pb in enumerate(db) if i > j)
    draw = sum(da[i] * db[i] for i in range(min(len(da), len(db))))
    return 3 * win + draw


# ------------------------------------------------------------- Ablauf

def run_league(slug: str, data: Path, write, season: int, full: bool, tm_idx: dict | None, max_details: int = 450) -> dict:
    code = ESPN[slug]
    lg_dir = data / slug
    info = {}

    teams_path = lg_dir / "teams.json"
    if full or not teams_path.exists():
        teams = fetch_teams(code)
        write(f"{slug}/teams.json", teams)
    else:
        teams = json.loads(teams_path.read_text())

    mpath = lg_dir / "matches.json"
    old = {m["id"]: m for m in json.loads(mpath.read_text()).get("matches", [])} if mpath.exists() else {}
    if full or not old or "hid" not in next(iter(old.values()), {}):
        matches = fetch_schedule(code, list(teams))
    else:
        matches = {k: v for k, v in old.items()}
    for m in fetch_scoreboard(code):
        if m["id"] in matches or m["hid"] in teams:
            prev = matches.get(m["id"], {})
            matches[m["id"]] = {**prev, **m}
    ms = sorted(matches.values(), key=lambda m: m["kickoff"])
    assign_matchdays(ms)

    # Spieldetails (nur neue, laufende oder gerade beendete Spiele)
    (lg_dir / "m").mkdir(parents=True, exist_ok=True)
    todo = []
    now = datetime.now(timezone.utc)
    for m in ms:
        f = lg_dir / "m" / f"{m['id']}.json"
        if m["state"] == "pre":
            continue
        if not f.exists():
            todo.append(m)
            continue
        cached = json.loads(f.read_text())
        kick = datetime.fromisoformat(m["kickoff"].replace("Z", "+00:00"))
        if cached.get("state") != "post" or (m["state"] == "post" and (now - kick).total_seconds() < 6 * 3600):
            todo.append(m)
    fetched = 0
    for m in todo[:max_details]:
        try:
            det = process_summary(jget(f"{SITE}/{code}/summary?event={m['id']}"), m)
            write(f"{slug}/m/{m['id']}.json", det)
            fetched += 1
        except Exception as e:  # noqa: BLE001
            print(f"[hinweis] Spiel {m['id']}: {e}")
        time.sleep(0.25)
    info["details"] = fetched

    # Tore aus Details an die Spielliste hängen (für eigene Statistiken)
    details = []
    for m in ms:
        f = lg_dir / "m" / f"{m['id']}.json"
        if f.exists():
            det = json.loads(f.read_text())
            if rescore(det):
                write(f"{slug}/m/{m['id']}.json", det)
            details.append(det)
            score = {"home": 0, "away": 0}
            goals = []
            for e in sorted((e for e in det["events"] if e["t"] == "goal"), key=lambda e: e["min"] or 0):
                score[e["side"]] += 1
                goals.append({"min": e["min"], "name": e["player"], "pid": e.get("pid"), "score": f"{score['home']}:{score['away']}",
                              "pen": e["pen"], "og": e["og"], "side": e["side"]})
            m["goals"] = goals
            m["xg"] = [det["stats"].get("home", {}).get("xg"), det["stats"].get("away", {}).get("xg")]
            m["cards"] = [sum(1 for e in det["events"] if e["t"] == "yc" and e["side"] == s) for s in ("home", "away")]
            m["reds"] = [sum(1 for e in det["events"] if e["t"] in ("rc", "yrc") and e["side"] == s) for s in ("home", "away")]
        m["home"] = teams.get(m["hid"], {}).get("name", m["hid"])
        m["away"] = teams.get(m["aid"], {}).get("name", m["aid"])
    cur = next((m["md"] for m in ms if m["state"] != "post"), ms[-1]["md"] if ms else None)
    write(f"{slug}/matches.json", {"currentMatchday": cur, "matches": ms})
    info["matches"] = len(ms)

    # Kader (einmal pro Volllauf)
    squads_path = lg_dir / "squads.json"
    squads = json.loads(squads_path.read_text()) if squads_path.exists() else {}
    if full or not squads:
        for tid in teams:
            try:
                sq = fetch_squad(code, tid)
                for p in sq:
                    tm = tm_lookup(tm_idx, p) if tm_idx else None
                    if tm:
                        p.update({k: v for k, v in tm.items() if k not in ("tmSeason",)})
                squads[tid] = sq
            except Exception as e:  # noqa: BLE001
                print(f"[hinweis] Kader {tid}: {e}")
            time.sleep(0.2)
        write(f"{slug}/squads.json", squads)
    info["squads"] = len(squads)

    players, teamstats, logs = aggregate(details, teams)
    write(f"{slug}/playerlogs.json", logs)
    bio = {p["id"]: (tid, p) for tid, sq in squads.items() for p in sq}
    for pid_, r in players.items():
        if pid_ in bio:
            tid, b = bio[pid_]
            r.update({"name": b["name"], "pos": b.get("pos"), "age": b.get("age"), "nat": b.get("nat"),
                      "img": b.get("img"), "mv": b.get("mv"), "no": b.get("no")})
    write(f"{slug}/players.json", list(players.values()))
    write(f"{slug}/teamstats.json", teamstats)
    info["players"] = len(players)

    # Vorsaison für Elo (einmalig)
    prev_path = lg_dir / "prev.json"
    if not prev_path.exists():
        try:
            prev = fetch_schedule(code, list(teams), season=season - 1)
            pm = [{**m, "home": teams.get(m["hid"], {}).get("name", m["hid"]), "away": teams.get(m["aid"], {}).get("name", m["aid"])}
                  for m in prev.values() if m["finished"]]
            write(f"{slug}/prev.json", pm)
        except Exception as e:  # noqa: BLE001
            print(f"[hinweis] Vorsaison: {e}")
    return info
