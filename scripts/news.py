"""Schlagzeilen aus frei zugänglichen RSS-Feeds (nur Titel, Anriss, Link, Bild).

Schreibt public/data/<liga>/news.json:
  {"updated": iso, "sources": {name: anzahl|fehler}, "items": [{t, d, url, src, at, img, teams:[id]}]}
Feeds, die von GitHub-Servern aus nicht erreichbar sind, werden einfach übersprungen.
"""

from __future__ import annotations

import html
import json
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

import requests

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      "Accept-Language": "de-DE,de;q=0.9"}

# (Quelle, URL) je Liga – deutschsprachig zuerst, ESPN (englisch) als Rückfall
FEEDS = {
    "bl1": [("kicker", "https://newsfeed.kicker.de/news/bundesliga"),
            ("Sportschau", "https://www.sportschau.de/fussball/bundesliga/index~rss2.xml"),
            ("SPORT1", "https://www.sport1.de/news.rss"),
            ("11FREUNDE", "https://11freunde.de/feed")],
    # Für die anderen Ligen hat kicker keinen eigenen Feed: allgemeine Fußball-Feeds, nur Meldungen mit Verein der Liga
    "pl": [("kicker", "https://newsfeed.kicker.de/news/fussball"),
           ("BBC", "https://feeds.bbci.co.uk/sport/football/premier-league/rss.xml")],
    "laliga": [("kicker", "https://newsfeed.kicker.de/news/fussball")],
    "seriea": [("kicker", "https://newsfeed.kicker.de/news/fussball")],
    "ligue1": [("kicker", "https://newsfeed.kicker.de/news/fussball")],
}
ESPN_SLUG = {"bl1": "ger.1", "pl": "eng.1", "laliga": "esp.1", "seriea": "ita.1", "ligue1": "fra.1"}
MAX_ITEMS = 80
# Feeds ohne Ligabezug (z. B. SPORT1 allgemein) nur übernehmen, wenn ein Verein der Liga vorkommt
NEEDS_TEAM = {("bl1", "SPORT1"), ("bl1", "11FREUNDE"), ("pl", "kicker"), ("laliga", "kicker"), ("seriea", "kicker"), ("ligue1", "kicker")}

EXTRA_ALIASES = {
    "Borussia Dortmund": ["BVB"], "Borussia Mönchengladbach": ["Gladbach"], "FC Bayern München": ["Bayern", "FC Bayern"],
    "Bayer 04 Leverkusen": ["Leverkusen", "Bayer 04"], "RB Leipzig": ["Leipzig"], "Eintracht Frankfurt": ["Frankfurt", "SGE"],
    "VfB Stuttgart": ["Stuttgart"], "Hamburger SV": ["HSV"], "1. FC Köln": ["Köln"], "SV Werder Bremen": ["Werder", "Bremen"],
    "TSG Hoffenheim": ["Hoffenheim"], "VfL Wolfsburg": ["Wolfsburg"], "1. FSV Mainz 05": ["Mainz"], "SC Freiburg": ["Freiburg"],
    "FC Augsburg": ["Augsburg"], "1. FC Union Berlin": ["Union"], "1. FC Heidenheim": ["Heidenheim"], "FC St. Pauli": ["St. Pauli"],
    "Manchester United": ["Man United", "ManUnited"], "Manchester City": ["Man City", "ManCity"], "Paris Saint-Germain": ["PSG"],
    "Inter Mailand": ["Inter"], "AC Mailand": ["Milan"], "Atlético Madrid": ["Atletico", "Atlético"], "Real Madrid": ["Real Madrid"],
    "FC Barcelona": ["Barça", "Barca", "Barcelona"], "Juventus Turin": ["Juve", "Juventus"],
}
GENERIC = {"fc", "sv", "vfl", "vfb", "tsg", "1.", "fsv", "sc", "ac", "as", "ss", "us", "cf", "rc", "ogc", "afc", "cd", "ud", "rcd",
           "borussia", "united", "city", "real", "sporting", "olympique", "stade", "racing", "athletic", "club", "de", "fk", "04", "05"}


def _aliases(t: dict) -> list[str]:
    al = {t.get("name") or "", t.get("short") or ""}
    al.update(EXTRA_ALIASES.get(t.get("name") or "", []))
    words = [w for w in re.split(r"\s+", t.get("name") or "") if w.lower() not in GENERIC and len(w) > 3]
    if len(words) == 1:
        al.add(words[0])
    return sorted({a for a in al if len(a) >= 3}, key=len, reverse=True)


def _clean(s: str | None, n: int = 0) -> str:
    s = html.unescape(re.sub(r"<[^>]+>", " ", s or ""))
    s = re.sub(r"\s+", " ", s).strip()
    return (s[: n - 1].rsplit(" ", 1)[0] + "…") if n and len(s) > n else s


def _date(s: str | None) -> str | None:
    if not s:
        return None
    try:
        d = parsedate_to_datetime(s)
    except (TypeError, ValueError):
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc).isoformat(timespec="seconds")


def _rss(src: str, url: str) -> list[dict]:
    r = requests.get(url, headers=UA, timeout=20)
    r.raise_for_status()
    root = ET.fromstring(r.content)
    out = []
    items = root.findall(".//item") or root.findall(".//{http://www.w3.org/2005/Atom}entry")
    for it in items:
        def tx(tag):
            e = it.find(tag)
            return e.text if e is not None else None
        link = tx("link")
        if not link:
            le = it.find("{http://www.w3.org/2005/Atom}link")
            link = le.get("href") if le is not None else None
        img = None
        for e in it:
            if e.tag.endswith("enclosure") and (e.get("type") or "").startswith("image"):
                img = e.get("url")
            elif e.tag.endswith(("content", "thumbnail")) and e.get("url") and not img:
                img = e.get("url")
        title = _clean(tx("title") or tx("{http://www.w3.org/2005/Atom}title"))
        if not title or not link:
            continue
        out.append({"t": title, "d": _clean(tx("description") or tx("{http://www.w3.org/2005/Atom}summary"), 220),
                    "url": link.strip(), "src": src, "img": img,
                    "at": _date(tx("pubDate") or tx("{http://purl.org/dc/elements/1.1/}date") or tx("{http://www.w3.org/2005/Atom}updated"))})
    return out


def _espn(lg: str) -> list[dict]:
    r = requests.get(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{ESPN_SLUG[lg]}/news?limit=30", headers=UA, timeout=20)
    r.raise_for_status()
    out = []
    for a in r.json().get("articles", []):
        link = (a.get("links") or {}).get("web", {}).get("href")
        if not link or not a.get("headline"):
            continue
        img = next((i.get("url") for i in a.get("images") or [] if i.get("url")), None)
        out.append({"t": a["headline"], "d": _clean(a.get("description"), 220), "url": link, "src": "ESPN",
                    "img": img, "at": _date(a.get("published"))})
    return out


def run(data: Path, write, leagues) -> dict:
    info = {}
    for lg in leagues:
        teams = json.loads((data / lg / "teams.json").read_text()) if (data / lg / "teams.json").exists() else {}
        als = {tid: _aliases(t) for tid, t in teams.items()}
        cnt = {}
        for a_list in als.values():
            for a in a_list:
                cnt[a] = cnt.get(a, 0) + 1
        pats = []
        for tid, a_list in als.items():
            for a in a_list:
                if cnt[a] > 1:  # z. B. „Madrid“ oder „Manchester“: mehrdeutig, weglassen
                    continue
                pats.append((tid, re.compile(r"(?<![\wÄÖÜäöüß])" + re.escape(a) + r"(?![\wÄÖÜäöüß])")))
        items, srcs = [], {}
        for src, url in FEEDS.get(lg, []):
            try:
                got = _rss(src, url)
                srcs[src] = len(got)
                items += got
            except Exception as e:  # noqa: BLE001 - Feed einzeln überspringen
                srcs[src] = f"{type(e).__name__}"[:60]
        german = sum(v for v in srcs.values() if isinstance(v, int))
        if german < 10 or lg != "bl1":
            try:
                got = _espn(lg)
                srcs["ESPN"] = len(got)
                items += got
            except Exception as e:  # noqa: BLE001
                srcs["ESPN"] = f"{type(e).__name__}"[:60]
        seen, out = set(), []
        for it in items:
            key = re.sub(r"\W+", "", it["t"].lower())[:60]
            if key in seen or it["url"] in seen:
                continue
            text = f'{it["t"]} {it["d"]}'
            it["teams"] = sorted({tid for tid, p in pats if p.search(text)})
            if (lg, it["src"]) in NEEDS_TEAM and not it["teams"]:
                continue
            seen.update((key, it["url"]))
            out.append(it)
        out.sort(key=lambda x: x.get("at") or "", reverse=True)
        out = out[:MAX_ITEMS]
        write(f"{lg}/news.json", {"updated": datetime.now(timezone.utc).isoformat(timespec="seconds"), "sources": srcs, "items": out})
        info[lg] = {"n": len(out), **srcs}
    return info
