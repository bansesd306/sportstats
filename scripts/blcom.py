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
    c = requests.get("https://www.bundesliga.com/de/bundesliga/clubs/fc-bayern-muenchen/kader", headers=UA, timeout=30)
    cs = _state(c.text) or {}
    out["clubStatus"] = c.status_code
    out["clubKeys"] = [str(k)[:160] for k in cs.keys()]
    out["playerLinks"] = sorted(set(re.findall(r'/de/bundesliga/spieler/[a-z0-9\-]+', c.text)))
    for k, v in cs.items():
        t = _j.dumps(v, ensure_ascii=False)
        if "DFL-OBJ-" in t:
            out.setdefault("clubHits", []).append({"key": str(k)[:160], "n": t.count("DFL-OBJ-"), "data": t[:1500]})
    cl = requests.get("https://www.bundesliga.com/de/bundesliga/clubs", headers=UA, timeout=30)
    out["clubLinks"] = sorted(set(re.findall(r'/de/bundesliga/clubs/[a-z0-9\-]+', cl.text)))
    write("bl_probe.json", out)
    return {"club": out["clubStatus"], "players": len(out["playerLinks"]), "clubs": len(out["clubLinks"])}
