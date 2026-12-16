"""Offizielle DFL-Werte von bundesliga.com (öffentliche Webseiten, nur Bundesliga).

Liest die Kaderseiten der 18 Clubs und dann jede Spielerseite. Die Saisonwerte stehen
im serverseitig mitgelieferten Seitenzustand. Schreibt public/data/bl1/dfl.json:
  { espnPlayerId: {games, dist, sprints, intRuns, speed, duelsWon, duelPct, aerialWon,
                   ballActions, passPct, crosses, img, dflId} }
Läuft höchstens einmal pro Tag (dauert einige Minuten, weil wir höflich langsam abrufen).
"""

from __future__ import annotations

import json
import re
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

import requests

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      "Accept-Language": "de-DE,de;q=0.9"}
SITE = "https://www.bundesliga.com/de/bundesliga"
MIN_HOURS = 20
_s = requests.Session()
_s.headers.update(UA)

FIELDS = {"matchesPlayed": "games", "distanceCovered": "dist", "sprints": "sprints", "maximumSpeed": "speed",
          "tacklingGamesWon": "duelsWon", "tacklingGamesRatio": "duelPct", "tacklingGamesAirWon": "aerialWon",
          "ballActions": "ballActions", "passesFromPlayRatio": "passPct", "crossesFromPlay": "crosses"}


def _state(html: str) -> dict:
    m = re.search(r'<script id="(?:serverApp-state|ng-state)"[^>]*>(.*?)</script>', html, re.S)
    if not m:
        return {}
    raw = m.group(1).replace("&q;", '"').replace("&a;", "&").replace("&s;", "'").replace("&l;", "<").replace("&g;", ">")
    try:
        return json.loads(raw)
    except ValueError:
        return {}


def _get(url: str) -> str:
    for i in range(3):
        try:
            r = _s.get(url, timeout=30)
            r.raise_for_status()
            return r.text
        except requests.RequestException:
            if i == 2:
                raise
            time.sleep(3 + 4 * i)
    return ""


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return " ".join(re.sub(r"[^a-z ]", " ", s).split())


def club_players(slug: str) -> list[dict]:
    st = _state(_get(f"{SITE}/clubs/{slug}/kader"))
    out = []
    for v in st.values():
        b = v.get("b") if isinstance(v, dict) else None
        if isinstance(b, dict) and isinstance(b.get("players"), dict):
            for group, plist in b["players"].items():
                for p in plist or []:
                    n = p.get("name") or {}
                    out.append({"dflId": p.get("id"), "slug": n.get("slugifiedFull") or n.get("slugifiedShort"),
                                "name": n.get("alias") or n.get("full"), "first": n.get("first"), "last": n.get("last"),
                                "no": p.get("shirtNumber"), "group": group,
                                "img": (p.get("playerImages") or {}).get("FACE_CIRCLE")})
            break
    return out


def player_stats(slug: str) -> dict:
    st = _state(_get(f"{SITE}/spieler/{slug}"))
    out = {}
    for k, v in st.items():
        k = str(k)
        if k.endswith("/seasonStats") and isinstance(v, dict):
            for src, dst in FIELDS.items():
                if isinstance(v.get(src), dict) and v[src].get("value") is not None:
                    out[dst] = v[src]["value"]
        elif "/playerRankings/intensiveRuns/" in k and isinstance(v, dict):
            val = v.get("value") if v.get("value") is not None else (v.get("intensiveRuns") or {}).get("value") if isinstance(v.get("intensiveRuns"), dict) else None
            if val is not None:
                out["intRuns"] = val
        elif "/playerRankings/intensiveRuns/" in k and isinstance(v, list) and v and isinstance(v[0], dict):
            out["intRuns"] = v[0].get("value")
    return out


def run(data: Path, write) -> dict:
    out_path = data / "bl1" / "dfl.json"
    if out_path.exists():
        old = json.loads(out_path.read_text())
        ts = old.get("_updated")
        if ts and (datetime.now(timezone.utc) - datetime.fromisoformat(ts)).total_seconds() < MIN_HOURS * 3600:
            return {"übersprungen": "heute schon geladen"}
    teams = json.loads((data / "bl1" / "teams.json").read_text())
    squads = json.loads((data / "bl1" / "squads.json").read_text())
    html = _get(f"{SITE}/clubs")
    club_slugs = sorted(set(re.findall(r'/de/bundesliga/clubs/([a-z0-9\-]+)', html)) - {"2026-2027"})
    # Vereine zuordnen: ESPN-Team, dessen Name die meisten Wörter mit dem Slug teilt
    def team_for(slug):
        words = set(slug.split("-"))
        best, score = None, 0
        for tid, t in teams.items():
            sc = len(words & set(norm(t["name"]).split())) + len(words & set(norm(t["short"]).split()))
            if sc > score:
                best, score = tid, sc
        return best
    result, matched, total = {}, 0, 0
    for cs in club_slugs:
        tid = team_for(cs)
        try:
            plist = club_players(cs)
        except Exception as e:  # noqa: BLE001
            print(f"[hinweis] Kader {cs}: {e}")
            continue
        sq = squads.get(tid, []) if tid else []
        by_full = {norm(p["name"]): p for p in sq}
        by_last = {}
        for p in sq:
            by_last.setdefault(norm(p.get("last") or p["name"].split()[-1]), []).append(p)
        for p in plist:
            total += 1
            e = by_full.get(norm(p["name"] or "")) or by_full.get(norm(f"{p.get('first') or ''} {p.get('last') or ''}"))
            if not e:
                cands = by_last.get(norm(p.get("last") or ""), [])
                if len(cands) == 1:
                    e = cands[0]
                elif p.get("no"):
                    e = next((c for c in cands if str(c.get("no")) == str(p["no"])), None)
            if not e and p.get("no"):
                same_no = [c for c in sq if str(c.get("no")) == str(p["no"])]
                if len(same_no) == 1 and norm(p.get("last") or "")[:4] in norm(same_no[0]["name"]):
                    e = same_no[0]
            if not e or not p.get("slug"):
                continue
            try:
                stats = player_stats(p["slug"])
            except Exception as ex:  # noqa: BLE001
                print(f"[hinweis] Spieler {p['slug']}: {ex}")
                continue
            time.sleep(0.4)
            if stats:
                matched += 1
                result[e["id"]] = {**stats, "img": p.get("img"), "dflId": p["dflId"], "tid": tid}
        time.sleep(0.5)
    if not result:
        raise RuntimeError("Keine Spielerwerte gefunden")
    result["_updated"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    write("bl1/dfl.json", result)
    return {"spieler": matched, "auf bundesliga.com": total, "clubs": len(club_slugs)}


def probe_match(data: Path, write) -> dict:
    """Einmaliger Test: Welche Spielwerte stehen auf einer öffentlichen Spielseite?"""
    md_html = _get(f"{SITE}/spieltag/2026-2027/14")
    links = sorted(set(re.findall(r'(/de/bundesliga/spieltag/2026-2027/14/[a-z0-9\-]+(?:/[a-z\-]+)?)', md_html)))
    out = {"links": links[:30]}
    if links:
        base_link = links[0].rsplit("/", 1)[0] if links[0].count("/") > 6 else links[0]
        for sub in ("", "/stats", "/statistiken", "/aufstellung", "/spielbericht"):
            url = "https://www.bundesliga.com" + base_link + sub
            try:
                st = _state(_get(url))
            except Exception as e:  # noqa: BLE001
                out[sub or "/"] = f"{type(e).__name__}: {e}"[:150]
                continue
            info = {"keys": [str(k)[:160] for k in list(st)[:60]]}
            raw = json.dumps(st, ensure_ascii=False)
            info["bytes"] = len(raw)
            for word in ("distance", "sprints", "intensiveRuns", "tacklingGames", "possession", "xG", "expectedGoals"):
                i = raw.find(word)
                info[word] = raw[max(0, i - 150): i + 250] if i >= 0 else None
            out[sub or "/"] = info
            time.sleep(1)
    write("bl1/_blmatch_probe.json", out)
    return {"links": len(links)}
