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
    out["state"] = None
    if m:
        import json as _j
        raw = m.group(1).replace("&q;", '"').replace("&a;", "&").replace("&s;", "'").replace("&l;", "<").replace("&g;", ">")
        try:
            st = _j.loads(raw)
        except Exception as e:  # noqa: BLE001
            out["stateErr"] = str(e); st = None
        found = []
        def walk(o, path):
            if isinstance(o, list) and len(o) >= 10 and all(isinstance(x, dict) for x in o[:3]):
                found.append({"path": path, "n": len(o), "first": _j.dumps(o[0], ensure_ascii=False)[:1500], "last": _j.dumps(o[-1], ensure_ascii=False)[:300]})
            if isinstance(o, dict):
                for k, v in o.items(): walk(v, path + "/" + str(k)[:80])
            elif isinstance(o, list):
                for i, v in enumerate(o[:3]): walk(v, path + f"[{i}]")
        if st is not None:
            walk(st, "")
            out["topkeys"] = [str(k)[:120] for k in st.keys()] if isinstance(st, dict) else None
        out["lists"] = found[:15]
    write("bl_probe.json", out)
    return {"status": out["status"], "links": len(out["links"]), "ngState": out["ngState"]}
