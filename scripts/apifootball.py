"""API-Football (api-sports.io), kostenloser Plan: 100 Abrufe pro Tag.

Erster Schritt: Test, ob der Gratisplan die laufende Saison liefert und welche Detailwerte
(/fixtures/players: Zweikämpfe, Tacklings, Dribblings, Pässe, Note) es gibt.
Ergebnis landet in status.json unter "apifootball" und in public/data/af_probe.json.
"""

from __future__ import annotations

import os

import requests

BASE = "https://v3.football.api-sports.io"
LEAGUE_IDS = {"bl1": 78, "pl": 39, "laliga": 140, "seriea": 135, "ligue1": 61}


def _get(path: str, key: str, **params):
    r = requests.get(f"{BASE}/{path}", headers={"x-apisports-key": key}, params=params, timeout=30)
    r.raise_for_status()
    return r.json()


def probe(season: int, write) -> dict:
    key = os.environ.get("API_FOOTBALL_KEY", "").strip()
    if not key:
        raise RuntimeError("Kein Schlüssel: GitHub-Secret API_FOOTBALL_KEY fehlt")
    out: dict = {}
    st = _get("status", key)
    if st.get("errors"):
        raise RuntimeError(f"Schlüssel abgelehnt: {st['errors']}")
    resp = st.get("response") or {}
    out["plan"] = (resp.get("subscription") or {}).get("plan")
    out["requests"] = resp.get("requests")
    lg = _get("leagues", key, id=LEAGUE_IDS["bl1"])
    seasons = ((lg.get("response") or [{}])[0]).get("seasons") or []
    out["seasons"] = [{"year": s.get("year"), "current": s.get("current"),
                       "players": (s.get("coverage") or {}).get("fixtures", {}).get("statistics_players")}
                      for s in seasons[-4:]]
    fx = _get("fixtures", key, league=LEAGUE_IDS["bl1"], season=season, status="FT")
    out["fixturesErrors"] = fx.get("errors")
    fixtures = fx.get("response") or []
    out["fixturesFound"] = len(fixtures)
    if fixtures:
        fid = fixtures[-1]["fixture"]["id"]
        pl = _get("fixtures/players", key, fixture=fid)
        out["playersErrors"] = pl.get("errors")
        teams = pl.get("response") or []
        if teams and teams[0].get("players"):
            sample = teams[0]["players"][0]
            out["sample"] = {"name": sample["player"]["name"], "stats": sample["statistics"][0]}
    write("af_probe.json", out)
    return {k: v for k, v in out.items() if k != "sample"}
