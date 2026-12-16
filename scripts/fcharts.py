"""Zweitmeinung von football-charts.com (Dixon-Coles-Modell, kostenlos ohne Schlüssel).

Holt höchstens einmal am Tag je Liga die nächsten Spiele mit Wahrscheinlichkeiten und die
Saison-Hochrechnung (10.000 Simulationen). Ohne Schlüssel erlaubt die API 50 Abrufe am Tag,
wir brauchen 11. Daten: „Data by football-charts.com“, frei für private Nutzung mit Nennung.

Schreibt public/data/<liga>/fcharts.json:
  {"at": iso, "next": [{"hid", "aid", "date", "p": [heim, remis, gast]}],
   "season": {espnTeamId: {"title", "top4", "rel", "pts"}}}
"""

from __future__ import annotations

import difflib
import json
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

API = "https://api.football-charts.com/api/v1"
HEAD = {"Accept": "application/json", "User-Agent": "statz-private-app"}
COUNTRY = {"bl1": "germany", "pl": "england", "laliga": "spain", "seriea": "italy", "ligue1": "france"}
KEY_GUESS = {"bl1": "germany1", "pl": "premier", "laliga": "spain1", "seriea": "italy1", "ligue1": "france1"}
ABBR = {"dep": "deportivo", "atl": "atletico", "utd": "united", "man": "manchester", "nott": "nottingham", "a": "la"}
PHRASE = {"ath bilbao": "athletic club", "ath madrid": "atletico madrid", "paris sg": "paris saint germain", "ein frankfurt": "eintracht frankfurt", "m gladbach": "monchengladbach"}
STOP = {"fc", "cf", "ac", "as", "sc", "sv", "afc", "vfb", "vfl", "tsg", "rb", "ss", "ssc", "us", "ogc", "rc", "stade", "club", "de", "calcio", "1"}


def _get(path: str, **params) -> dict:
    r = requests.get(API + path, params={k: v for k, v in params.items() if v}, headers=HEAD, timeout=30)
    r.raise_for_status()
    return r.json()


def _norm(s: str) -> str:
    s = (s or "").lower().replace("ß", "ss").replace("ø", "o")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    words = [ABBR.get(w, w) for w in "".join(c if c.isalnum() else " " for c in s).split()]
    out = " ".join(w for w in words if w not in STOP) or " ".join(words)
    return PHRASE.get(out, out)


def _matcher(teams: dict):
    """Ordnet einen football-charts-Namen einem ESPN-Team zu (Name, Kurzname, Kürzel)."""
    names = {}
    for tid, t in teams.items():
        for n in (t.get("name"), t.get("short")):
            if n:
                names[_norm(n)] = tid
    cache: dict[str, str | None] = {}

    def find(name: str) -> str | None:
        if name in cache:
            return cache[name]
        n = _norm(name)
        tid = names.get(n)
        if not tid and n:
            hits = {v for k, v in names.items() if n in k or k in n}
            tid = hits.pop() if len(hits) == 1 else None
        if not tid:
            best = difflib.get_close_matches(n, list(names), n=2, cutoff=0.8)
            tids = {names[x] for x in best}
            tid = tids.pop() if len(tids) == 1 else None
        cache[name] = tid
        return tid

    return find


def _pct(v, frac: bool) -> float | None:
    """frac: die API liefert Anteile (0–1) statt Prozent; das wird je Antwort einmal festgestellt."""
    if v is None:
        return None
    return round(float(v) * (100 if frac else 1), 1)


def _league_keys() -> dict:
    try:
        rows = _get("/leagues/").get("leagues") or []
    except Exception:  # noqa: BLE001 - dann gelten die bekannten Schlüssel
        return dict(KEY_GUESS)
    keys = {r.get("league") for r in rows}
    out = {}
    for lg, guess in KEY_GUESS.items():
        if guess in keys:
            out[lg] = guess
            continue
        cand = [r["league"] for r in rows if (r.get("country") or "").lower() == COUNTRY[lg] and r["league"].endswith("1") and not r["league"].startswith("w")]
        out[lg] = cand[0] if cand else guess
    return out


def run(data: Path, write, leagues) -> dict:
    info = {}
    keys = None
    for lg in leagues:
        path = data / lg / "fcharts.json"
        if path.exists():
            old = json.loads(path.read_text())
            at = datetime.fromisoformat(old.get("at", "2000-01-01T00:00:00+00:00"))
            if old.get("next") and datetime.now(timezone.utc) - at < timedelta(hours=20):
                info[lg] = "aktuell"
                continue
        if keys is None:
            keys = _league_keys()
        key = keys[lg]
        teams = json.loads((data / lg / "teams.json").read_text())
        find = _matcher(teams)
        miss = set()

        nxt = []
        fixtures = (_get(f"/leagues/{key}/fixtures/").get("matches") or [])[:20]
        # „calibrated“ ist oft leer; dann gelten die Rohwerte des Modells (mit eigenem Remis-Wert)
        cals = [(lambda d: d.get("calibrated") or d.get("raw") or {})(((m.get("model_predictions") or {}).get("dc_v2") or {})) for m in fixtures]
        frac = all((c.get("home") or 0) + (c.get("away") or 0) <= 1.0001 for c in cals)
        for m, cal in zip(fixtures, cals):
            hid, aid = find(m.get("home_team", "")), find(m.get("away_team", ""))
            h, a = _pct(cal.get("home"), frac), _pct(cal.get("away"), frac)
            if not (hid and aid):
                miss.update(x for x, t in ((m.get("home_team"), hid), (m.get("away_team"), aid)) if not t)
                continue
            if h is None or a is None:
                continue
            d = _pct(cal.get("draw"), frac) if cal.get("draw") is not None else max(0.0, 100 - h - a)
            nxt.append({"hid": hid, "aid": aid, "date": m.get("match_date"), "p": [round(h), round(d), round(a)]})

        season, seen = {}, {}
        proj = (_get(f"/leagues/{key}/projection/").get("projection") or {}).get("teams") or {}
        frac = sum(float(r.get("title") or 0) for r in proj.values()) <= 1.01
        for name, r in proj.items():
            tid = find(name)
            if not tid:
                miss.add(name)
                continue
            if tid in seen:  # zwei Namen auf ein Team: lieber weglassen als falsch anzeigen
                miss.update({name, seen[tid]})
                season.pop(tid, None)
                continue
            seen[tid] = name
            season[tid] = {"title": _pct(r.get("title"), frac), "top4": _pct(r.get("top4"), frac), "rel": _pct(r.get("bottom3"), frac), "pts": r.get("mean_pts")}

        write(f"{lg}/fcharts.json", {"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "key": key, "next": nxt, "season": season})
        info[lg] = {"spiele": len(nxt), "roh": len(fixtures), **({"felder": sorted(fixtures[0])[:12]} if fixtures and not nxt else {}), "teams": len(season), **({"ohne_zuordnung": sorted(miss)} if miss else {})}
    return info
