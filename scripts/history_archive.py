"""Ältere Ergebnisse für die Vereinshistorie aus frei nutzbaren Archiven (ergänzt scripts/history.py).

ESPN liefert über den Teamspielplan nur wenige Saisons zurück. Diese Quellen füllen die Lücken:
  OpenLigaDB (api.openligadb.de, ohne Key):  Bundesliga, 2. Bundesliga und DFB-Pokal ab 2002/03
  openfootball/football.json (GitHub, CC0):   Ligen der Top-5-Länder (je nach Land ab 2010 bis 2013), kein Pokal

Es werden nur Spiele übernommen, bei denen beide Vereine zu den 96 Teams der App gehören. Vereinsnamen werden
über einen Namensschlüssel zugeordnet (Klammern, Rechtsformen und Jahreszahlen weg, Teilmengen der Wörter).
Nicht zuordenbare Namen werden gezählt und im Log ausgegeben, damit sich die Zuordnung verbessern lässt.
"""

from __future__ import annotations

import re
import time
import unicodedata
from collections import Counter
from datetime import date, timedelta

import requests

OPENLIGA = "https://api.openligadb.de/getmatchdata"
OPENFOOTBALL = "https://raw.githubusercontent.com/openfootball/football.json/master"
FIRST_OPENLIGA = 2002
FIRST_OPENFOOTBALL = 2010

# (OpenLigaDB-Kürzel, Wettbewerbsname, Land der Vereine)
OPENLIGA_COMPS = [("bl1", "Bundesliga", "bl1"), ("bl2", "2. Bundesliga", "bl1"), ("dfb", "DFB-Pokal", "bl1")]
# (openfootball-Datei, Wettbewerbsname, Land)
OPENFOOTBALL_COMPS = [("de.1", "Bundesliga", "bl1"), ("de.2", "2. Bundesliga", "bl1"), ("en.1", "Premier League", "pl"),
                      ("en.2", "Championship", "pl"), ("es.1", "La Liga", "laliga"), ("it.1", "Serie A", "seriea"),
                      ("fr.1", "Ligue 1", "ligue1")]

STOP = {"fc", "cf", "ac", "as", "afc", "sc", "sv", "fsv", "vfl", "vfb", "tsg", "rb", "ssc", "us", "ud", "rc", "rcd", "cd", "ca",
        "ssd", "og", "ogc", "hsc", "fk", "de", "del", "la", "le", "the", "calcio", "club", "balompie", "futbol", "1", "04", "05",
        "07", "09", "96", "98", "1846", "1848", "1860", "1899", "1900", "1907", "1909", "1913", "1919", "1925"}
# Schlüssel des Archivnamens -> Schlüssel des ESPN-Namens (nur wo die Teilmengenregel nicht reicht)
ALIAS = {"olympique lyonnais": "lyon", "internazionale milano": "inter", "internazionale": "inter", "inter milano": "inter",
         "paris saint germain": "paris saint germain", "espanyol barcelona": "espanyol", "athletic bilbao": "athletic",
         "atletico madrid": "atletico madrid", "wolverhampton": "wolverhampton wanderers", "wolves": "wolverhampton wanderers",
         "spurs": "tottenham hotspur", "man city": "manchester city", "man united": "manchester united",
         "borussia monchengladbach": "borussia monchengladbach", "monchengladbach": "borussia monchengladbach",
         "gladbach": "borussia monchengladbach", "koln": "koln", "fortuna dusseldorf": "fortuna dusseldorf",
         "greuther furth": "greuther furth", "spvgg greuther furth": "greuther furth", "saint etienne": "saint etienne",
         "stade rennais": "rennes", "stade brestois 29": "brest", "olympique marseille": "marseille",
         "ac milan": "milan", "milan": "ac milan", "hellas verona": "verona", "verona": "hellas verona"}


def nkey(name: str) -> str:
    s = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\([^)]*\)", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return " ".join(t for t in s.split() if t not in STOP)


class Matcher:
    def __init__(self, teams_by_country: dict[str, dict[str, str]]):
        self.keys = {c: {tid: nkey(n) for tid, n in t.items()} for c, t in teams_by_country.items()}
        self.cache: dict[tuple[str, str], str | None] = {}
        self.unmatched: Counter = Counter()

    def find(self, country: str, name: str) -> str | None:
        ck = (country, name)
        if ck in self.cache:
            return self.cache[ck]
        key = nkey(name)
        cands = self.keys.get(country, {})
        res = None
        for k in (key, ALIAS.get(key, key)):
            res = next((tid for tid, ck2 in cands.items() if ck2 == k), None)
            if res:
                break
        if not res and key:
            toks = set(key.split())
            hits = [tid for tid, ck2 in cands.items() if ck2 and (toks <= set(ck2.split()) or set(ck2.split()) <= toks)]
            if len(hits) == 1:
                res = hits[0]
        if not res:
            self.unmatched[name] += 1
        self.cache[ck] = res
        return res


def _near(have: set, h: str, a: str, d: str) -> bool:
    day = date.fromisoformat(d)
    return any((h, a, (day + timedelta(days=k)).isoformat()) in have for k in (-1, 0, 1))


def add_rows(files: dict, rows: list[list], have: set) -> int:
    n = 0
    for row in rows:
        h, a = row[2], row[3]
        if _near(have, h, a, row[0]):
            continue
        have.add((h, a, row[0]))
        for tid in (h, a):
            files[tid].setdefault("g", []).append(row)
        n += 1
    return n


def _openliga_rows(data: list, comp: str, country: str, m: Matcher, season: int, files: dict) -> list[list]:
    rows = []
    for i, x in enumerate(data):
        if not x.get("matchIsFinished"):
            continue
        res = [r for r in x.get("matchResults") or [] if r.get("resultTypeID") == 2]
        if not res and x.get("matchResults"):
            res = sorted(x["matchResults"], key=lambda r: r.get("resultOrderID", 0))[-1:]
        if not res:
            continue
        h = m.find(country, x["team1"]["teamName"])
        a = m.find(country, x["team2"]["teamName"])
        if not h or not a or h not in files or a not in files:
            continue
        d = (x.get("matchDateTimeUTC") or x.get("matchDateTime") or "")[:10]
        if not d:
            continue
        rows.append([d, comp, h, a, int(res[0]["pointsTeam1"]), int(res[0]["pointsTeam2"]), f"ol{comp[:2]}{season}-{x.get('matchID', i)}", None])
    return rows


def _openfootball_rows(data, comp: str, country: str, m: Matcher, season: int, files: dict) -> list[list]:
    rows = []
    if isinstance(data, dict):
        items = data.get("matches") or []
    else:  # manche Dateien sind eine reine Liste von Spielen oder von Runden
        items = []
        for e in data if isinstance(data, list) else []:
            if isinstance(e, dict) and "matches" in e:
                items.extend(e.get("matches") or [])
            elif isinstance(e, dict):
                items.append(e)
    for i, x in enumerate(items):
        if not isinstance(x, dict):
            continue
        ft = (x.get("score") or {}).get("ft")
        if not ft or len(ft) != 2 or not x.get("date"):
            continue
        h = m.find(country, x.get("team1", ""))
        a = m.find(country, x.get("team2", ""))
        if not h or not a or h not in files or a not in files:
            continue
        rows.append([x["date"][:10], comp, h, a, int(ft[0]), int(ft[1]), f"of{comp[:2]}{season}-{i}", None])
    return rows


def run_archive(files: dict, teams_by_country: dict, done: dict, season_now: int, seconds: float, jget_plain) -> dict:
    """Ergänzt files[tid]["g"] um Archivspiele. done: Fortschritt (Schlüssel 'arch:...'), wird verändert."""
    started = time.time()
    m = Matcher(teams_by_country)
    have: set = set()
    for f in files.values():
        for g in f.get("g", []):
            have.add((g[2], g[3], g[0]))
    added = fetched = 0
    # alle Saisons, die noch nicht erledigt sind; neueste zuerst
    jobs = []
    for s in range(season_now, FIRST_OPENLIGA - 1, -1):
        for code, comp, country in OPENLIGA_COMPS:
            jobs.append(("ol", code, comp, country, s))
    for s in range(season_now, FIRST_OPENFOOTBALL - 1, -1):
        for code, comp, country in OPENFOOTBALL_COMPS:
            jobs.append(("of", code, comp, country, s))
    today = date.today().isoformat()
    ol_blocked = False  # OpenLigaDB antwortet bei zu vielen Abrufen mit 429: dann für diesen Lauf aufhören
    for src, code, comp, country, s in jobs:
        key = f"arch:{src}:{code}:{s}"
        if (s < season_now and key in done) or (s == season_now and done.get(key) == today):
            continue
        if time.time() - started > seconds:
            break
        if src == "ol" and ol_blocked:
            continue
        try:
            if src == "ol":
                data = jget_plain(f"{OPENLIGA}/{code}/{s}")
                rows = _openliga_rows(data if isinstance(data, list) else [], comp, country, m, s, files)
            else:
                data = jget_plain(f"{OPENFOOTBALL}/{s}-{str(s + 1)[2:]}/{code}.json")
                rows = _openfootball_rows(data, comp, country, m, s, files)
        except requests.RequestException as e:
            status = getattr(getattr(e, "response", None), "status_code", None)
            if status in (400, 404):
                done[key] = today if s == season_now else 1
            elif status == 429 and src == "ol":
                ol_blocked = True
                print(f"[hinweis] OpenLigaDB 429 bei {key}: Archiv für diesen Lauf pausiert")
            else:
                print(f"[hinweis] Archiv {key}: {e}")
            continue
        except Exception as e:  # noqa: BLE001 - eine kaputte Datei darf den Lauf nicht abbrechen
            print(f"[hinweis] Archiv {key}: {type(e).__name__}: {e}")
            continue
        added += add_rows(files, rows, have)
        fetched += 1
        done[key] = today if s == season_now else 1
        time.sleep(1.0 if src == "ol" else 0.1)
    for f in files.values():
        if f.get("g"):
            f["g"] = sorted(f["g"], key=lambda g: g[0])
    top = ", ".join(f"{n} ({c})" for n, c in m.unmatched.most_common(12))
    print(f"[history] Archiv: {fetched} Abrufe, +{added} Spiele, nicht zugeordnet: {top or 'keine'}")
    return {"archiveFetched": fetched, "archiveAdded": added, "unmatched": sum(m.unmatched.values())}


def dedupe(files: dict) -> int:
    """Archivzeilen (IDs 'ol…'/'of…') entfernen, wenn ESPN dasselbe Spiel (gleiche Paarung, Datum ±1 Tag) kennt."""
    removed = 0
    for f in files.values():
        rows = f.get("g", [])
        esp = {(g[2], g[3], g[0]) for g in rows if not g[6].startswith(("ol", "of"))}
        keep = [g for g in rows if not g[6].startswith(("ol", "of")) or not _near(esp, g[2], g[3], g[0])]
        removed += len(rows) - len(keep)
        f["g"] = keep
    return removed
