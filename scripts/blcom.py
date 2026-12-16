"""bundesliga.com Statistikseiten (öffentlich, serverseitig gerendert): Laufdistanz, Sprints,
Top-Speed, intensive Läufe u. a. Nur Bundesliga, Saisonsummen pro Spieler."""

from __future__ import annotations

import re

import requests

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      "Accept-Language": "de-DE,de;q=0.9"}
BASE = "https://www.bundesliga.com/de/bundesliga/statistiken"


def season_slug(season: int) -> str:
    return f"{season}-{season + 1}"


def _state(html: str):
    import json as _j
    m = re.search(r'<script id="(?:serverApp-state|ng-state)"[^>]*>(.*?)</script>', html, re.S)
    if not m:
        return None
    raw = m.group(1).replace("&q;", '"').replace("&a;", "&").replace("&s;", "'").replace("&l;", "<").replace("&g;", ">")
    return _j.loads(raw)


def probe(season: int, write) -> dict:
    import json as _j
    out = {}
    r = requests.get(f"{BASE}/spieler/laufdistanz/{season_slug(season)}", headers=UA, timeout=30)
    html = r.text
    out["firebase"] = sorted(set(re.findall(r'[a-z0-9\-]+\.firebaseio\.com|[a-z0-9\-]+\.firebasedatabase\.app', html)))[:10]
    out["scripts"] = re.findall(r'<script[^>]+src="([^"]+)"', html)[:20]
    st = _state(html) or {}
    dist = [v for k, v in st.items() if "distanceCovered" in k]
    out["distN"] = [len(v) if isinstance(v, list) else type(v).__name__ for v in dist]
    # Spielerseite
    p = requests.get("https://www.bundesliga.com/de/bundesliga/spieler/santiago-castaneda", headers=UA, timeout=30)
    out["playerStatus"] = p.status_code
    ps = _state(p.text) or {}
    out["playerKeys"] = [str(k)[:140] for k in ps.keys()]
    for k, v in ps.items():
        t = _j.dumps(v, ensure_ascii=False)
        if any(w in t for w in ("distanceCovered", "sprints", "tacklingGames", "Laufdistanz")):
            out.setdefault("playerHits", []).append({"key": str(k)[:140], "data": t[:2500]})
    pt = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", p.text))
    i = pt.find("Laufdistanz")
    out["playerText"] = pt[max(0, i - 300): i + 1500] if i >= 0 else None
    write("bl_probe.json", out)
    return {"firebase": out["firebase"], "player": out["playerStatus"]}
