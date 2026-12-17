"""Vereinshistorie für die Spiel-Vorberichte (direkter Vergleich, Form, Entwicklung der letzten Jahre).

Quelle: ESPNs öffentliche Web-API (inoffiziell, nur für private Nutzung), wie scripts/espn.py.

Schreibt nach public/data/hist/:
  <teamId>.json   alle Pflichtspiele des Vereins seit FIRST_SEASON in allen Wettbewerben, die ESPN führt
                  (Liga, Pokal, Europapokal), plus Abschlussplatz je Saison in 1. oder 2. Liga.
                  Die App lädt bei einem Spiel die Dateien beider Teams und baut daraus den Vorbericht.
  tables.json     Zwischenspeicher der Abschlusstabellen (für die App nicht nötig)

Je Team, Saison und Wettbewerb ein Teamspielplan-Abruf; Fortschritt in done2.json.
Abgeschlossene Saisons werden nur einmal geholt; pro Lauf höchstens MAX_REQUESTS Abrufe, damit sich der
erste Aufbau über mehrere Läufe verteilt. Die laufende Saison wird höchstens einmal pro Tag neu geholt.
Für Spiele der nächsten Tage kommt zusätzlich der direkte Vergleich aus ESPNs Spielvorschau dazu
(headToHeadGames), falls ältere Duelle in den Teamspielplänen fehlen.
"""

from __future__ import annotations

import json
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import requests

from espn import DE_NAMES, ESPN, SITE, jget
from history_archive import dedupe, run_archive

STANDINGS = "https://site.api.espn.com/apis/v2/sports/soccer"
FIRST_SEASON = 2000
MAX_REQUESTS = 2500
MAX_SECONDS = 600
ARCHIVE_SECONDS = 240  # Zeitbudget für die Archivquellen (OpenLigaDB, openfootball) innerhalb eines Laufs  # Zeitbudget je Lauf: lieber in mehreren Läufen fertig werden als am Job-Limit (40 min) abgebrochen zu werden
# Ligen, deren Abschlusstabellen wir für „Platz in Saison X“ brauchen (1. und 2. Liga der Top-5-Länder)
TABLE_LEAGUES = {"ger.1": "Bundesliga", "ger.2": "2. Bundesliga", "eng.1": "Premier League", "eng.2": "Championship",
                 "esp.1": "La Liga", "esp.2": "La Liga 2", "ita.1": "Serie A", "ita.2": "Serie B",
                 "fra.1": "Ligue 1", "fra.2": "Ligue 2"}
# Deutsche Namen der Wettbewerbe (ESPN liefert englische)
COMP_DE = {
    "German Bundesliga": "Bundesliga", "German 2. Bundesliga": "2. Bundesliga", "German DFB Pokal": "DFB-Pokal",
    "German Cup": "DFB-Pokal", "DFB Pokal": "DFB-Pokal", "German Supercup": "Supercup", "German DFL-Supercup": "Supercup",
    "German Bundesliga Promotion/Relegation Playoff": "Relegation", "German Bundesliga Relegation": "Relegation",
    "UEFA Champions League": "Champions League", "UEFA Europa League": "Europa League",
    "UEFA Europa Conference League": "Conference League", "UEFA Conference League": "Conference League",
    "UEFA Super Cup": "UEFA-Supercup", "English Premier League": "Premier League", "English FA Cup": "FA Cup",
    "English League Cup": "League Cup", "English Carabao Cup": "League Cup", "English Football League Championship": "Championship",
    "English League Championship": "Championship", "Spanish LALIGA": "La Liga", "Spanish LaLiga": "La Liga", "Spanish Primera División": "La Liga",
    "Spanish Copa del Rey": "Copa del Rey", "Spanish Supercopa": "Supercopa", "Spanish LALIGA 2": "La Liga 2", "Spanish Segunda División": "La Liga 2",
    "Italian Serie A": "Serie A", "Italian Serie B": "Serie B", "Italian Coppa Italia": "Coppa Italia", "Italian Supercoppa": "Supercoppa",
    "French Ligue 1": "Ligue 1", "French Ligue 2": "Ligue 2", "French Coupe de France": "Coupe de France",
    "French Coupe de la Ligue": "Coupe de la Ligue", "French Trophée des Champions": "Supercup",
}
# Zusätzliche Wettbewerbe je Heimatliga (ESPN-Codes): Pokal und Europapokal. Der Teamspielplan einer Liga
# enthält nur Ligaspiele, Pokale müssen mit eigenem Code abgefragt werden. Name kommt aus dieser Tabelle.
CUPS = {"ger.1": [("ger.dfb_pokal", "DFB-Pokal")], "eng.1": [("eng.fa", "FA Cup"), ("eng.league_cup", "League Cup")],
        "esp.1": [("esp.copa_del_rey", "Copa del Rey")], "ita.1": [("ita.coppa_italia", "Coppa Italia")],
        "fra.1": [("fra.coupe_de_france", "Coupe de France")]}
EURO = [("uefa.champions", "Champions League"), ("uefa.europa", "Europa League"), ("uefa.europa.conf", "Conference League")]
FRIENDLY = ("friendl", "club friendly", "testspiel")


def comp_name(raw: str | None) -> str:
    raw = (raw or "").strip()
    if raw in COMP_DE:
        return COMP_DE[raw]
    for k, v in COMP_DE.items():
        if k.lower() in raw.lower():
            return v
    return raw


def _score(c: dict):
    s = c.get("score")
    if isinstance(s, dict):
        s = s.get("value", s.get("displayValue"))
    try:
        return int(float(s))
    except (TypeError, ValueError):
        return None


def team_name(t: dict) -> str:
    dn = t.get("displayName") or t.get("name") or ""
    return DE_NAMES.get(dn, (dn, t.get("shortDisplayName") or dn))[1]


def parse_schedule_event(ev: dict, forced: str | None = None) -> tuple[list, dict] | None:
    """-> ([datum, wettbewerb, heimId, gastId, heimTore, gastTore, eventId, elfmeter], {teamId: name})"""
    comp = (ev.get("competitions") or [{}])[0]
    st = (comp.get("status") or ev.get("status") or {}).get("type", {})
    if not st.get("completed"):
        return None
    teams = {c.get("homeAway"): c for c in comp.get("competitors", [])}
    if "home" not in teams or "away" not in teams:
        return None
    hg, ag = _score(teams["home"]), _score(teams["away"])
    if hg is None or ag is None:
        return None
    lg = ev.get("league") or {}
    cname = comp_name(lg.get("name") or lg.get("shortName") or (ev.get("season") or {}).get("displayName") or "")
    cname = forced or cname
    if any(f in cname.lower() for f in FRIENDLY):
        return None
    pens = None
    sh, sa = teams["home"].get("shootoutScore"), teams["away"].get("shootoutScore")
    if sh is not None and sa is not None:
        pens = f"{int(sh)}:{int(sa)}"
    h, a = teams["home"]["team"], teams["away"]["team"]
    row = [ev["date"][:10], cname, str(h["id"]), str(a["id"]), hg, ag, str(ev.get("id", "")), pens]
    return row, {str(h["id"]): team_name(h), str(a["id"]): team_name(a)}


def parse_h2h_event(e: dict) -> list | None:
    """Ein Eintrag aus summary.headToHeadGames[].events (Spielvorschau)."""
    try:
        hid, aid = str(e["homeTeamId"]), str(e["awayTeamId"])
        hg, ag = int(e["homeTeamScore"]), int(e["awayTeamScore"])
    except (KeyError, TypeError, ValueError):
        return None
    d = (e.get("gameDate") or "")[:10]
    if not d:
        return None
    return [d, comp_name(e.get("leagueName") or e.get("leagueAbbreviation")), hid, aid, hg, ag, str(e.get("id", "")), None]


def fetch_tables(cache: dict, season_now: int, budget: list) -> None:
    for code in TABLE_LEAGUES:
        for s in range(FIRST_SEASON, season_now + 1):
            key = str(s)
            if key in cache.get(code, {}) and s < season_now:
                continue
            if budget[0] <= 0:
                return
            budget[0] -= 1
            try:
                d = jget(f"{STANDINGS}/{code}/standings?season={s}")
            except requests.RequestException as e:
                print(f"[hinweis] Tabelle {code} {s}: {e}")
                cache.setdefault(code, {})[key] = []
                continue
            rows = []
            groups = d.get("children") or [d]
            for g in groups[:1]:
                for ent in (g.get("standings") or {}).get("entries", []):
                    st = {x.get("name"): x.get("value") for x in ent.get("stats", [])}
                    tid = str(ent.get("team", {}).get("id", ""))
                    if not tid or st.get("rank") is None:
                        continue
                    rows.append([tid, int(st.get("rank") or 0), int(st.get("points") or 0), int(st.get("gamesPlayed") or 0),
                                 int(st.get("wins") or 0), int(st.get("ties") or 0), int(st.get("losses") or 0),
                                 int(st.get("pointsFor") or 0), int(st.get("pointsAgainst") or 0)])
            rows.sort(key=lambda r: r[1])
            cache.setdefault(code, {})[key] = rows
            time.sleep(0.2)


def run(data: Path, write, season_now: int) -> dict:
    hdir = data / "hist"
    hdir.mkdir(parents=True, exist_ok=True)
    budget = [MAX_REQUESTS]
    today = date.today().isoformat()

    tpath = hdir / "tables.json"
    tables = json.loads(tpath.read_text()) if tpath.exists() else {}
    fetch_tables(tables, season_now, budget)
    write("hist/tables.json", tables)

    # Teams aller fünf Ligen
    league_teams: dict[str, str] = {}
    for slug, code in ESPN.items():
        tp = data / slug / "teams.json"
        if tp.exists():
            for tid in json.loads(tp.read_text()):
                league_teams[str(tid)] = code

    files: dict[str, dict] = {}
    for tid in league_teams:
        p = hdir / f"{tid}.json"
        files[tid] = json.loads(p.read_text()) if p.exists() else {}

    # Je Team, Saison und Wettbewerb ein Abruf des ESPN-Teamspielplans (?season=). ESPN lehnt für Pokale und
    # Europapokale Datumsbereiche am Scoreboard ab (HTTP 400), der Teamspielplan mit dem Wettbewerbs-Code geht.
    # Fortschritt je "Team:Saison:Code" in done2.json. Europapokale nur für Teams, die in der Vorsaison
    # Top 9 ihrer 1. Liga waren (oder deren Tabelle fehlt): spart rund 80 % der Abrufe.
    dpath = hdir / "done2.json"
    done = json.loads(dpath.read_text()) if dpath.exists() else {}

    # Ältere Ergebnisse aus Archiven (OpenLigaDB, openfootball), bevor die langsamen ESPN-Abrufe laufen
    names_by_country: dict[str, dict[str, str]] = {}
    for slug in ESPN:
        tp = data / slug / "teams.json"
        if tp.exists():
            names_by_country[slug] = {str(t): v["name"] for t, v in json.loads(tp.read_text()).items()}
    try:
        arch = run_archive(files, names_by_country, done, season_now, ARCHIVE_SECONDS, lambda u: jget(u, retries=0))
    except Exception as e:  # noqa: BLE001 - Archivfehler dürfen den ESPN-Teil und das Speichern nicht verhindern
        print(f"[hinweis] Archiv abgebrochen: {type(e).__name__}: {e}")
        arch = {"archiveError": str(e)[:100]}

    def top_prev(tid: str, s: int) -> bool:
        for code, by_season in tables.items():
            if code.endswith(".1"):
                rows = by_season.get(str(s - 1)) or []
                for r in rows:
                    if r[0] == tid:
                        return r[1] <= 9
        return True  # unbekannt (z. B. Aufsteiger): sicherheitshalber abfragen

    cpath = hdir / "comps.json"
    comp_logos = json.loads(cpath.read_text()) if cpath.exists() else {}
    for code, cname in [(c, n) for c, n in TABLE_LEAGUES.items() if c.endswith(".1")] + [x for lst in CUPS.values() for x in lst] + EURO:
        if cname in comp_logos or budget[0] <= 0:
            continue
        budget[0] -= 1
        try:
            d = jget(f"{SITE}/{code}/scoreboard", retries=0)
            logos = ((d.get("leagues") or [{}])[0]).get("logos") or []
            dark = next((l["href"] for l in logos if "dark" in (l.get("rel") or [])), None)
            dflt = next((l["href"] for l in logos if "default" in (l.get("rel") or [])), None) or (logos[0]["href"] if logos else None)
            if dark or dflt:
                comp_logos[cname] = {"logo": dflt or dark, "logoDark": dark or dflt}
        except requests.RequestException as e:
            print(f"[hinweis] Logo {code}: {e}")

    fetched = games_added = errors = 0
    started = time.time()
    slow = 0.0
    last_err = ""
    per_season: dict[int, int] = {}
    order = [season_now] + list(range(season_now - 1, FIRST_SEASON - 1, -1))
    for s in order:
        for tid, home in league_teams.items():
            f = files[tid]
            jobs = [(home, None)] + [(c, n) for c, n in CUPS.get(home, [])] + ([(c, n) for c, n in EURO] if top_prev(tid, s) else [])
            for code, forced in jobs:
                key = f"{tid}:{s}:{code}"
                if s < season_now and key in done:
                    continue
                if s == season_now and done.get(key) == today:
                    continue
                if budget[0] <= 0 or time.time() - started > MAX_SECONDS:
                    break
                budget[0] -= 1
                t0 = time.time()
                try:
                    d = jget(f"{SITE}/{code}/teams/{tid}/schedule?season={s}", retries=0 if forced else 2)
                except requests.RequestException as e:
                    status = getattr(getattr(e, "response", None), "status_code", None)
                    if status in (400, 404) and forced:
                        done[key] = today if s == season_now else 1  # Team spielte nicht in diesem Wettbewerb
                    else:
                        errors += 1
                        last_err = f"{code} {s} {status or e}"[:120]
                    continue
                games = {g[6] or f"{g[0]}{g[2]}{g[3]}": g for g in f.get("g", [])}
                names = f.setdefault("t", {})
                for ev in d.get("events", []):
                    r = parse_schedule_event(ev, forced)
                    if not r:
                        continue
                    row, nm = r
                    k = row[6] or f"{row[0]}{row[2]}{row[3]}"
                    if k not in games:
                        games_added += 1
                    games[k] = row
                    names.update(nm)
                per_season[s] = per_season.get(s, 0) + len(d.get("events", []))
                f["g"] = sorted(games.values(), key=lambda g: g[0])
                done[key] = today if s == season_now else 1
                fetched += 1
                slow = max(slow, time.time() - t0)
                time.sleep(0.1)
        if time.time() - started > MAX_SECONDS:
            break
    print("[history] ESPN-Ereignisse je Saison: " + ", ".join(f"{k}={v}" for k, v in sorted(per_season.items())))
    print(f"[history] {fetched} Abrufe in {time.time() - started:.0f}s, +{games_added} Spiele, {errors} Fehler (zuletzt: {last_err}), langsamster {slow:.1f}s")
    dup = dedupe(files)
    if dup:
        print(f"[history] {dup} doppelte Archivzeilen entfernt")
    write("hist/done2.json", done)
    write("hist/comps.json", comp_logos)

    # Direkter Vergleich aus der ESPN-Spielvorschau für Spiele der nächsten 8 Tage
    h2h_added = 0
    now = datetime.now(timezone.utc)
    for slug, code in ESPN.items():
        mp = data / slug / "matches.json"
        if not mp.exists():
            continue
        for m in json.loads(mp.read_text()).get("matches", []):
            if m.get("state") != "pre":
                continue
            try:
                ko = datetime.fromisoformat(m["kickoff"].replace("Z", "+00:00"))
            except (KeyError, ValueError):
                continue
            if not (now <= ko <= now + timedelta(days=8)):
                continue
            hid, aid = str(m["hid"]), str(m["aid"])
            if hid not in files or files[hid].get("h2hChecked", {}).get(aid) == today:
                continue
            if budget[0] <= 0:
                break
            budget[0] -= 1
            try:
                d = jget(f"{SITE}/{code}/summary?event={m['id']}")
            except requests.RequestException as e:
                print(f"[hinweis] Vorschau {m['id']}: {e}")
                continue
            files[hid].setdefault("h2hChecked", {})[aid] = today
            for grp in d.get("headToHeadGames") or []:
                for e in grp.get("events") or []:
                    row = parse_h2h_event(e)
                    if not row or {row[2], row[3]} != {hid, aid}:
                        continue
                    for tid in (hid, aid):
                        if tid not in files:
                            continue
                        g = files[tid].setdefault("g", [])
                        if not any(x[6] == row[6] or (x[0] == row[0] and x[2] == row[2] and x[3] == row[3]) for x in g):
                            g.append(row)
                            g.sort(key=lambda x: x[0])
                            h2h_added += 1
            time.sleep(0.2)

    # Abschlussplätze je Saison an die Teamdateien hängen und schreiben
    for tid, f in files.items():
        seasons = {}
        for code, by_season in tables.items():
            for s, rows in by_season.items():
                for r in rows:
                    if r[0] == tid:
                        seasons[s] = {"lg": TABLE_LEAGUES[code], "tier": 2 if code.endswith(".2") else 1, "pos": r[1], "n": len(rows),
                                      "pts": r[2], "p": r[3], "w": r[4], "d": r[5], "l": r[6], "gf": r[7], "ga": r[8]}
        f["seasons"] = dict(sorted(seasons.items()))
        f["tid"] = tid
        f.pop("done", None)
        f["from"] = FIRST_SEASON
        f["h2hChecked"] = {k: v for k, v in f.get("h2hChecked", {}).items() if v == today}
        write(f"hist/{tid}.json", f)

    missing = sum(1 for s in range(FIRST_SEASON, season_now) for t, c in league_teams.items() if f"{t}:{s}:{c}" not in done)
    return {"teams": len(files), "fetched": fetched, "errors": errors, **arch, "gamesAdded": games_added, "h2hAdded": h2h_added, "seasonsMissing": missing,
            "requestsLeft": budget[0], "seconds": round(time.time() - started)}
