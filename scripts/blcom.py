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


def probe(season: int, write) -> dict:
    out = {}
    r = requests.get(f"{BASE}/spieler/laufdistanz/{season_slug(season)}", headers=UA, timeout=30)
    out["status"] = r.status_code
    html = r.text
    out["len"] = len(html)
    out["links"] = sorted(set(re.findall(r'/de/bundesliga/statistiken/(?:spieler|clubs)/[a-z0-9\-]+', html)))
    out["ngState"] = bool(re.search(r'<script id="(?:serverApp-state|ng-state)"', html))
    i = html.find("Laufdistanz")
    out["snippet"] = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html[i:i + 6000]))[:1500]
    m = re.search(r'<script id="(?:serverApp-state|ng-state)"[^>]*>(.*?)</script>', html, re.S)
    out["state"] = m.group(1)[:3000] if m else None
    write("bl_probe.json", out)
    return {"status": out["status"], "links": len(out["links"]), "ngState": out["ngState"]}
