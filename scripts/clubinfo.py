"""Vereins- und Stadioninfos aus Wikipedia/Wikidata (frei lizenziert).

Schreibt public/data/<liga>/clubs.json:
  { teamId: { club: {title, url, extract, img, founded},
              stadium: {name, title, url, extract, img, capacity, opened, lat, lon, city},
              attendance: {avg, max, games} } }

Stadionname und Zuschauer kommen aus den ESPN-Spieldetails (m/*.json), die Texte und Bilder
aus der deutschen Wikipedia (Fallback: englische). Läuft nur, wenn die Datei älter als 7 Tage ist,
weil sich diese Infos kaum ändern.
"""

from __future__ import annotations

import json
import re
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import requests

UA = {"User-Agent": "StatzApp/1.0 (private football stats app; https://github.com/bansesd306/sportstats)"}
_s = requests.Session()
_s.headers.update(UA)
MAX_AGE_DAYS = 7
VERSION = 5
# Feste Wikipedia-Titel (de), wo die Suche danebenliegt. Schlüssel: Kurzname aus teams.json
CLUB_TITLES = {"Deportivo": "Deportivo La Coruña", "Inter": "Inter Mailand", "Genoa": "CFC Genua 1893",
               "Napoli": "SSC Neapel", "Sassuolo": "US Sassuolo Calcio", "Torino": "FC Turin",
               "Venezia": "Venezia FC", "Auxerre": "AJ Auxerre", "Nice": "OGC Nizza"}
STADIUM_TITLES = {"Fiorentina": "Stadio Artemio Franchi (Florenz)", "Monza": "Stadio Brianteo", "Augsburg": "WWK-Arena",
                  "Hull": "MKM Stadium", "Racing": "Campos de Sport de El Sardinero", "Bologna": "Stadio Renato Dall’Ara"}


def fixed(title: str | None) -> dict | None:
    if not title:
        return None
    try:
        return wiki_summary("de", title) or wiki_summary("en", title)
    except Exception as e:  # noqa: BLE001
        print(f"[hinweis] Wikipedia '{title}': {e}")
        return None


def jget(url: str, params: dict | None = None):
    for i in range(3):
        try:
            r = _s.get(url, params=params, timeout=30)
            if r.status_code == 404:
                return None
            r.raise_for_status()
            return r.json()
        except requests.RequestException:
            if i == 2:
                raise
            time.sleep(2 + 3 * i)


def wiki_search(lang: str, query: str) -> str | None:
    d = jget(f"https://{lang}.wikipedia.org/w/api.php",
             {"action": "query", "list": "search", "srsearch": query, "srlimit": 1, "format": "json"})
    hits = (d or {}).get("query", {}).get("search", [])
    return hits[0]["title"] if hits else None


def wiki_summary(lang: str, title: str) -> dict | None:
    d = jget(f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{quote(title.replace(' ', '_'), safe='')}")
    if not d or d.get("type") == "disambiguation":
        return None
    img = (d.get("originalimage") or d.get("thumbnail") or {}).get("source")
    thumb = (d.get("thumbnail") or {}).get("source")
    # Vorschaubild in sinnvoller Breite (800 px) statt Originalgröße
    if thumb and "/thumb/" in thumb:
        thumb = re.sub(r"/(\d+)px-", "/800px-", thumb)
    return {"title": d.get("title"), "url": (d.get("content_urls") or {}).get("mobile", {}).get("page"),
            "extract": d.get("extract"), "img": thumb or img, "qid": d.get("wikibase_item"),
            "lat": (d.get("coordinates") or {}).get("lat"), "lon": (d.get("coordinates") or {}).get("lon")}


def wikidata_facts(qid: str | None) -> dict:
    if not qid:
        return {}
    d = jget("https://www.wikidata.org/w/api.php",
             {"action": "wbgetentities", "ids": qid, "props": "claims", "format": "json"})
    claims = ((d or {}).get("entities", {}).get(qid) or {}).get("claims", {})

    def first(p):
        for c in claims.get(p, []):
            v = c.get("mainsnak", {}).get("datavalue", {}).get("value")
            if v is not None:
                return v
        return None

    out = {}
    cap = first("P1083")
    if isinstance(cap, dict) and cap.get("amount"):
        out["capacity"] = int(float(cap["amount"]))
    for prop, key in (("P1619", "opened"), ("P571", "founded")):
        t = first(prop)
        if isinstance(t, dict) and t.get("time"):
            out[key] = t["time"][1:5]
    return out


KEYWORDS = ("fußball", "football", "stadion", "stadium", "arena", "sportverein", "fútbol", "calcio")


def _norm(x: str) -> str:
    import unicodedata
    x = unicodedata.normalize("NFKD", x).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9 ]", " ", x)


def _fits(title: str, words: list[str]) -> bool:
    t = _norm(title)
    return any(w in t for w in words)


def lookup(names: list[str], suffix: str) -> dict | None:
    """Erst exakter Artikeltitel, dann Suche. Ein Treffer zählt nur, wenn ein markantes Wort
    aus dem Namen im Titel steht und der Text nach Fußball klingt."""
    words = sorted({w for n in names for w in _norm(n).split() if len(w) > 3
                    and w not in ("stadion", "stadium", "arena", "park", "club", "football", "sport", "city", "united")}, key=len, reverse=True)
    if not words:
        words = [_norm(names[0]).strip()]
    for lang in ("de", "en"):
        for name in names:
            for get_title in (lambda: name, lambda: wiki_search(lang, f"{name} {suffix}")):
                try:
                    title = get_title()
                    if not title or not _fits(title, words):
                        continue
                    s = wiki_summary(lang, title)
                    if s and s.get("extract") and any(k in s["extract"].lower() for k in KEYWORDS):
                        return s
                except Exception as e:  # noqa: BLE001
                    print(f"[hinweis] Wikipedia {lang} '{name}': {e}")
    return None


def run_league(slug: str, data: Path, write) -> dict:
    out_path = data / slug / "clubs.json"
    old = json.loads(out_path.read_text()) if out_path.exists() else {}
    if old and all(v.get("v") == VERSION and v.get("checked") for v in old.values()):
        oldest = min(datetime.fromisoformat(v["checked"]) for v in old.values())
        if (datetime.now(timezone.utc) - oldest).days < MAX_AGE_DAYS:
            return {"übersprungen": "aktuell"}
    teams = json.loads((data / slug / "teams.json").read_text())
    venues: dict[str, Counter] = defaultdict(Counter)
    cities: dict[str, str] = {}
    att: dict[str, list[int]] = defaultdict(list)
    for f in (data / slug / "m").glob("*.json"):
        try:
            m = json.loads(f.read_text())
        except Exception:  # noqa: BLE001
            continue
        if m.get("venue"):
            venues[m["hid"]][m["venue"]] += 1
            cities[m["venue"]] = m.get("city")
        if m.get("attendance"):
            att[m["hid"]].append(int(m["attendance"]))
    result = {}
    for tid, t in teams.items():
        prev = old.get(tid, {})
        venue = venues[tid].most_common(1)[0][0] if venues[tid] else None
        entry = {"v": VERSION, "checked": datetime.now(timezone.utc).isoformat(timespec="seconds"), "attendance": {"avg": round(sum(att[tid]) / len(att[tid])), "max": max(att[tid]), "games": len(att[tid])} if att[tid] else None}
        club = prev.get("club") if prev.get("v") == VERSION else None
        if not club:
            club = fixed(CLUB_TITLES.get(t["short"])) or lookup([t["name"], t["short"]], "Fußballverein")
            if club:
                club.update({k: v for k, v in wikidata_facts(club.get("qid")).items() if k == "founded"})
        entry["club"] = club
        stadium = prev.get("stadium") if prev.get("v") == VERSION and (prev.get("stadium") or {}).get("name") == venue else None
        if not stadium and venue:
            s = fixed(STADIUM_TITLES.get(t["short"])) or lookup([venue, f"{venue} {cities.get(venue) or ''}".strip()], "Stadion") or {}
            s.update({k: v for k, v in wikidata_facts(s.get("qid")).items() if k in ("capacity", "opened")})
            stadium = {**s, "name": venue, "city": cities.get(venue)}
        entry["stadium"] = stadium
        result[tid] = entry
        time.sleep(0.3)
    write(f"{slug}/clubs.json", result)
    return {"teams": len(result), "stadien": sum(1 for v in result.values() if (v.get("stadium") or {}).get("img"))}


def run_all(data: Path, write, leagues) -> dict:
    info, errors = {}, []
    for slug in leagues:
        try:
            info[slug] = run_league(slug, data, write)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{slug}: {e}")
    if errors and not info:
        raise RuntimeError("; ".join(errors))
    if errors:
        info["fehler"] = errors
    info["stand"] = datetime.now(timezone.utc).date().isoformat()
    return info
