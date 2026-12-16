"""Offizielle DFL-Spielwerte je Bundesliga-Spiel von bundesliga.com (öffentliche Spielseiten).

Pro Spiel liest die Statistik-Seite den serverseitig mitgelieferten Seitenzustand:
  - Teamwerte: offizielles xG, Ballbesitz, Laufdistanz, Sprints, gewonnene Zweikämpfe, Pässe, Passquote, …
  - Top-Spieler: schnellster, meiste km, meiste Zweikämpfe, meiste Schüsse
  - Aufstellung mit Positionen auf dem Feld; vor dem Spiel die voraussichtliche Aufstellung
Schreibt public/data/bl1/dflm.json: {espnMatchId: {...}}. Fertige Spiele werden nur einmal geladen.
"""

from __future__ import annotations

import json
import re
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

from blcom import SITE, _get, _state

GENERIC = {"1", "fc", "sv", "vfl", "vfb", "tsg", "fsv", "sc", "borussia", "04", "05", "07", "bayer", "rb", "sport", "club"}
MAX_PAGES = 200


def _n(s: str) -> list[str]:
    s = (s or "").lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9 ]", " ", s).split()


def _team_for(slug: str, teams: dict) -> str | None:
    words = set(slug.split("-"))
    best, score = None, 0
    for tid, t in teams.items():
        tw = set(_n(t["name"])) | set(_n(t.get("short", "")))
        sc = sum(len(w) for w in words & tw if w not in GENERIC) * 10 + len(words & tw & GENERIC)
        if sc > score:
            best, score = tid, sc
    return best


def _person(p: dict) -> dict:
    pos = p.get("position") or {}
    return {"n": p.get("tacticalName") or p.get("name"), "full": p.get("name"), "no": p.get("shirtNumber"),
            "role": (p.get("role") or "")[:3], "x": pos.get("x"), "y": pos.get("y"), "dfl": p.get("dflDatalibraryObjectId")}


def _parse(st: dict) -> dict:
    out = {}
    for k, v in st.items():
        k = str(k)
        if not k.startswith("_getDataFromFirebase") or not isinstance(v, dict):
            continue
        if k.endswith("/stats"):
            stats, top = {}, {}
            for key, val in v.items():
                if isinstance(val, dict) and "homeValue" in val:
                    stats[key] = [val.get("homeValue"), val.get("awayValue")]
            for key, val in (v.get("playerRankings") or {}).items():
                if isinstance(val, dict) and ("home" in val or "away" in val):
                    top[key] = [{"n": (val.get(s) or {}).get("playerName"), "v": (val.get(s) or {}).get("value"),
                                 "dfl": (val.get(s) or {}).get("dflDatalibraryObjectId")} if val.get(s) else None for s in ("home", "away")]
            if stats:
                out["stats"] = stats
            if top:
                out["top"] = top
        elif k.endswith("/lineup"):
            lu = {}
            for side in ("home", "away"):
                s = v.get(side) or {}
                xi = s.get("startingEleven") or s.get("startingElevenPredicted")
                if not xi or not xi.get("persons"):
                    continue
                lu[side] = {"form": xi.get("tacticalFormationName"), "pred": "startingElevenPredicted" in s and "startingEleven" not in s,
                            "xi": [_person(p) for p in xi["persons"]],
                            "bench": [_person(p) for p in (s.get("bench") or {}).get("persons", [])],
                            "coach": next((c.get("name") for c in (s.get("coaches") or {}).get("persons", [])), None)}
            if lu:
                out["lineup"] = lu
    return out


def run(data: Path, write) -> dict:
    path = data / "bl1" / "dflm.json"
    old = json.loads(path.read_text()) if path.exists() else {}
    teams = json.loads((data / "bl1" / "teams.json").read_text())
    matches = json.loads((data / "bl1" / "matches.json").read_text())["matches"]
    by_pair = {(m["hid"], m["aid"]): m for m in matches}
    now = datetime.now(timezone.utc)

    def ko(m):
        return datetime.fromisoformat(m["kickoff"].replace("Z", "+00:00"))

    def wanted(m):
        e = old.get(m["id"]) or {}
        if m.get("finished"):
            return not e.get("final")
        return m["state"] == "pre" and m.get("timeValid", True) and ko(m) - now < timedelta(days=8)

    season = f"{now.year - (now.month < 7)}-{now.year - (now.month < 7) + 1}"
    need_md = sorted({m["md"] for m in matches if wanted(m)})
    pages, got, pred = 0, 0, 0
    out = dict(old)
    for md in need_md:
        if pages >= MAX_PAGES:
            break
        try:
            html = _get(f"{SITE}/spieltag/{season}/{md}")
        except Exception as e:  # noqa: BLE001
            print(f"[hinweis] Spieltag {md}: {e}")
            continue
        pages += 1
        slugs = sorted(set(re.findall(rf"/de/bundesliga/spieltag/{season}/{md}/([a-z0-9\-]+-vs-[a-z0-9\-]+)", html)))
        for slug in slugs:
            hs, as_ = slug.split("-vs-", 1)
            m = by_pair.get((_team_for(hs, teams), _team_for(as_, teams)))
            if not m or not wanted(m) or pages >= MAX_PAGES:
                continue
            try:
                st = _state(_get(f"https://www.bundesliga.com/de/bundesliga/spieltag/{season}/{md}/{slug}/stats"))
            except Exception as e:  # noqa: BLE001
                print(f"[hinweis] {slug}: {e}")
                continue
            pages += 1
            time.sleep(0.6)
            d = _parse(st)
            if not d:
                continue
            if m.get("finished"):
                dist = (d.get("stats") or {}).get("distanceCovered") or [0, 0]
                d["final"] = bool(dist[0]) and now - ko(m) > timedelta(hours=4)
                got += 1
            else:
                d.pop("stats", None)
                d.pop("top", None)
                pred += 1
            d["slug"] = f"{md}/{slug}"
            out[m["id"]] = d
        time.sleep(0.5)
    write("bl1/dflm.json", out)
    return {"spiele": got, "vorab-aufstellungen": pred, "seiten": pages, "gesamt": len(out)}
