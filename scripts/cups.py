"""Europapokal (Champions League, Europa League, Conference League) und DFB-Pokal von ESPN.

Schreibt pro Wettbewerb public/data/<id>/teams.json, matches.json (mit Runde, Hin-/Rückspiel,
Elfmeterschießen) und m/<spiel>.json (Spieldetails wie bei den Ligen, inkl. eigenem xG).
Dazu cups/coef.json: UEFA-Saisonwertung der Länder (für den Zusatzplatz in der Champions League).
"""

from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

import espn

CUPS = {
    "ucl": {"code": "uefa.champions", "name": "Champions League", "uefa": True},
    "uel": {"code": "uefa.europa", "name": "Europa League", "uefa": True},
    "uecl": {"code": "uefa.europa.conf", "name": "Conference League", "uefa": True},
    "dfb": {"code": "ger.dfb_pokal", "name": "DFB-Pokal", "uefa": False},
}
SLUG_WORDS = {"ucl": ["champions"], "uel": ["europa-league", "uefa.europa"], "uecl": ["conference", "europa.conf"], "dfb": ["pokal", "german-cup", "dfb"]}

# Runden: Schlüssel -> (Reihenfolge, Name, Kurzname). Ligaphase-Spieltage haben 1..8.
ROUNDS = {
    "r1": (1, "1. Runde", "1. Rd."), "r2": (2, "2. Runde", "2. Rd."),
    "po": (9, "Playoffs", "Playoffs"), "r16": (10, "Achtelfinale", "AF"), "qf": (11, "Viertelfinale", "VF"),
    "sf": (12, "Halbfinale", "HF"), "f": (13, "Finale", "Finale"),
}
ROUND_PATTERNS = [  # (Regex auf Slug/Notiz/Kalender-Text, Schlüssel) – Reihenfolge wichtig
    (r"semi", "sf"), (r"quarter", "qf"), (r"round[- ]of[- ]16|last[- ]16|achtel", "r16"),
    (r"play[- ]?off", "po"), (r"\bfinal\b|^final$|-final$", "f"),
    (r"(1st|first)[- ]round|round[- ]1\b", "r1"), (r"(2nd|second)[- ]round|round[- ]2\b", "r2"),
    (r"league[- ]phase|league[- ]stage|matchday", "lp"),
]


def _round_from_text(*texts: str | None) -> str | None:
    for t in texts:
        if not t:
            continue
        s = t.lower()
        for pat, key in ROUND_PATTERNS:
            if re.search(pat, s):
                return key
    return None


def _round_from_date(cid: str, iso: str) -> str:
    """Rückfall: Die Rundentermine liegen jedes Jahr in denselben Monaten."""
    d = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    m, day = d.month, d.day
    if cid == "dfb":
        if m in (7, 8, 9):
            return "r1"
        if m in (10, 11):
            return "r2"
        if m in (12, 1):
            return "r16"
        if m in (2, 3):
            return "qf"
        if m == 4:
            return "sf"
        return "f"
    if m >= 7 or m == 1:
        return "lp"
    if m == 2:
        return "po"
    if m == 3:
        return "r16"
    if m == 4 and day <= 20:
        return "qf"
    if m == 4 or (m == 5 and day <= 10):
        return "sf"
    return "f"


def _calendar_ranges(sb: dict) -> list[tuple[str, str, str]]:
    out = []
    for lg in sb.get("leagues", []):
        for c in lg.get("calendar", []) or []:
            if isinstance(c, dict):
                for e in c.get("entries", []) or [c]:
                    if e.get("startDate") and e.get("endDate"):
                        out.append((e["startDate"], e["endDate"], e.get("label") or e.get("detail") or ""))
    return out


def _team_info(t: dict) -> dict:
    name, short = espn.DE_NAMES.get(t.get("displayName"), (t.get("displayName"), t.get("shortDisplayName") or t.get("displayName")))
    logo = t.get("logo") or next((l.get("href") for l in t.get("logos", []) if l.get("href")), None)
    return {"id": t["id"], "name": name, "short": short, "abbr": t.get("abbreviation"),
            "color": "#" + (t.get("color") or "334455"), "alt": "#" + (t.get("alternateColor") or "ffffff"),
            "logo": logo, "logoDark": logo}


def _event(ev: dict, cid: str, cal: list) -> tuple[dict, dict] | None:
    m = espn._event_to_match(ev, "")
    if not m:
        return None
    comp = ev["competitions"][0]
    notes = " ".join(n.get("headline") or n.get("text") or "" for n in comp.get("notes") or [] if isinstance(n, dict))
    season_slug = (ev.get("season") or {}).get("slug") or ""
    cal_label = next((lab for a, b, lab in cal if a <= ev["date"] <= b), "")
    key = _round_from_text(season_slug, (comp.get("type") or {}).get("abbreviation") if isinstance(comp.get("type"), dict) else None,
                           notes, cal_label) or _round_from_date(cid, ev["date"])
    if not CUPS[cid]["uefa"] and key == "lp":
        key = _round_from_date(cid, ev["date"])
    m["rk"] = key
    teams = {c["homeAway"]: c for c in comp["competitors"]}
    so = [teams[s].get("shootoutScore") for s in ("home", "away")]
    if all(isinstance(x, (int, float)) for x in so) and (so[0] or so[1]):
        m["pens"] = [int(so[0]), int(so[1])]
    for i, s in enumerate(("home", "away")):
        if teams[s].get("winner") is True:
            m["winner"] = teams[s]["team"]["id"]
    tname = ((ev.get("status") or {}).get("type") or {}).get("name", "")
    if "AET" in tname or "PEN" in tname or "EXTRA" in tname.upper():
        m["aet"] = True
    leg = comp.get("leg")
    if isinstance(leg, dict) and leg.get("value"):
        m["leg"] = int(leg["value"])
    if notes:
        m["note"] = notes[:140]
    tinfo = {teams[s]["team"]["id"]: _team_info(teams[s]["team"]) for s in ("home", "away")}
    return m, tinfo


def _season_scoreboard(code: str, season: int) -> tuple[dict, list]:
    """Ganze Saison vom ESPN-Scoreboard. Für die Europapokale lehnt ESPN Datumsbereiche ab (HTTP 400),
    dann liefern wir nichts zurück und fetch_events nimmt die Team-Spielpläne."""
    base = f"{espn.SITE}/{code}/scoreboard"
    for url in (f"{base}?dates={season}0701-{season + 1}0630&limit=1000", f"{base}?dates={season}0701-{season + 1}0630"):
        try:
            sb = espn.jget(url, retries=0)
            if sb.get("events"):
                return sb, list(sb["events"])
        except requests.RequestException as e:
            print(f"[hinweis] {code} Jahresbereich: {e}")
    return {}, []  # fetch_events holt dann die Spielpläne der einzelnen Teams


def fetch_events(cid: str, season: int) -> tuple[list[dict], dict]:
    code = CUPS[cid]["code"]
    sb, evs = _season_scoreboard(code, season)
    cal = _calendar_ranges(sb)
    if len(evs) < 5:  # Rückfall: Spielpläne aller Teams
        try:
            tids = list(espn.fetch_teams(code))
        except Exception:  # noqa: BLE001
            tids = []
        seen = {e["id"] for e in evs}
        for tid in tids:
            try:
                d = espn.jget(f"{espn.SITE}/{code}/teams/{tid}/schedule?season={season}")
            except requests.RequestException:
                continue
            for ev in d.get("events", []):
                slug = ((ev.get("league") or {}).get("slug") or "").lower()
                if ev["id"] in seen or (slug and slug != code and not any(w in slug for w in SLUG_WORDS[cid])):
                    continue
                seen.add(ev["id"])
                evs.append(ev)
            time.sleep(0.2)
    matches, teams = {}, {}
    for ev in evs:
        try:
            r = _event(ev, cid, cal)
        except Exception as e:  # noqa: BLE001
            print(f"[hinweis] {cid} Spiel {ev.get('id')}: {e}")
            continue
        if r:
            matches[r[0]["id"]] = r[0]
            teams.update(r[1])
    return sorted(matches.values(), key=lambda m: m["kickoff"]), teams


def assign_rounds(ms: list[dict]) -> None:
    """md = Reihenfolge der Runde; Ligaphase: n-tes Spiel der beiden Teams (1..8)."""
    lp = [m for m in ms if m["rk"] == "lp"]
    espn.assign_matchdays(lp)
    for m in lp:
        m["md"] = min(8, m["md"])
        m["round"] = f"{m['md']}. Spieltag"
        m["rshort"] = f"{m['md']}. Sp."
    for m in ms:
        if m["rk"] != "lp":
            o, name, short = ROUNDS[m["rk"]]
            m["md"], m["round"], m["rshort"] = o, name, short


def build_ties(ms: list[dict]) -> list[dict]:
    """K.-o.-Duelle: Hin- und Rückspiel zusammenfassen, Sieger bestimmen."""
    groups: dict[tuple, list] = {}
    for m in ms:
        if m["rk"] == "lp":
            continue
        groups.setdefault((m["rk"], *sorted((m["hid"], m["aid"]))), []).append(m)
    ties = []
    for (rk, *_), legs in groups.items():
        legs.sort(key=lambda m: m["kickoff"])
        a, b = legs[0]["hid"], legs[0]["aid"]
        if len(legs) > 1:
            for i, m in enumerate(legs):
                m["leg"] = i + 1
        agg = [0, 0]
        done = all(m["finished"] for m in legs)
        for m in legs:
            if m.get("hg") is None:
                continue
            ga, gb = (m["hg"], m["ag"]) if m["hid"] == a else (m["ag"], m["hg"])
            agg[0] += ga
            agg[1] += gb
        last = legs[-1]
        winner = None
        if done:
            if agg[0] != agg[1]:
                winner = a if agg[0] > agg[1] else b
            elif last.get("pens"):
                p = last["pens"] if last["hid"] == a else last["pens"][::-1]
                winner = a if p[0] > p[1] else b
            else:
                winner = last.get("winner")
        tie = {"rk": rk, "md": legs[0]["md"], "round": legs[0]["round"], "a": a, "b": b, "legs": [m["id"] for m in legs],
               "agg": agg if any(m.get("hg") is not None for m in legs) else None, "winner": winner, "done": done}
        if last.get("pens"):
            tie["pens"] = last["pens"] if last["hid"] == a else last["pens"][::-1]
        if len(legs) > 1:
            for m in legs:
                m["tie"] = {"a": a, "b": b, "agg": tie["agg"], "winner": winner, "done": done}
        ties.append(tie)
    ties.sort(key=lambda t: (t["md"], min(t["legs"])))
    return ties


def _details(cid: str, data: Path, write, ms: list[dict], max_details: int) -> int:
    code = CUPS[cid]["code"]
    d = data / cid / "m"
    d.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    todo = []
    for m in ms:
        if m["state"] == "pre":
            continue
        f = d / f"{m['id']}.json"
        if not f.exists():
            todo.append(m)
            continue
        cached = json.loads(f.read_text())
        kick = datetime.fromisoformat(m["kickoff"].replace("Z", "+00:00"))
        if cached.get("state") != "post" or (m["state"] == "post" and (now - kick).total_seconds() < 6 * 3600):
            todo.append(m)
    n = 0
    for m in todo[:max_details]:
        try:
            det = espn.process_summary(espn.jget(f"{espn.SITE}/{code}/summary?event={m['id']}"), m)
            write(f"{cid}/m/{m['id']}.json", det)
            n += 1
        except Exception as e:  # noqa: BLE001
            print(f"[hinweis] {cid} Details {m['id']}: {e}")
        time.sleep(0.25)
    for m in ms:
        f = d / f"{m['id']}.json"
        if not f.exists():
            continue
        det = json.loads(f.read_text())
        if espn.rescore(det):
            write(f"{cid}/m/{m['id']}.json", det)
        score, goals = {"home": 0, "away": 0}, []
        for e in sorted((e for e in det.get("events", []) if e["t"] == "goal"), key=lambda e: e["min"] or 0):
            score[e["side"]] += 1
            goals.append({"min": e["min"], "name": e["player"], "pid": e.get("pid"), "score": f"{score['home']}:{score['away']}",
                          "pen": e["pen"], "og": e["og"], "side": e["side"]})
        m["goals"] = goals
        m["xg"] = [det["stats"].get("home", {}).get("xg"), det["stats"].get("away", {}).get("xg")]
        m["cards"] = [sum(1 for e in det["events"] if e["t"] == "yc" and e["side"] == s) for s in ("home", "away")]
        m["reds"] = [sum(1 for e in det["events"] if e["t"] in ("rc", "yrc") and e["side"] == s) for s in ("home", "away")]
    return n


def run_cup(cid: str, data: Path, write, season: int, max_details: int = 120) -> dict:
    ms, teams = fetch_events(cid, season)
    if not ms:
        raise RuntimeError("keine Spiele gefunden")
    # Gleiche Namen wie in den Ligen (z. B. deutsche Vereinsnamen, dunkle Logos)
    home_lg = {}
    for lg in ("bl1", "pl", "laliga", "seriea", "ligue1"):
        p = data / lg / "teams.json"
        if p.exists():
            for tid, t in json.loads(p.read_text()).items():
                home_lg[tid] = lg
                if tid in teams:
                    teams[tid].update({k: t[k] for k in ("name", "short", "logo", "logoDark", "color", "alt") if t.get(k)})
    for tid, t in teams.items():
        if tid in home_lg:
            t["lg"] = home_lg[tid]
    assign_rounds(ms)
    n = _details(cid, data, write, ms, max_details)
    ties = build_ties(ms)
    for m in ms:
        m["home"] = teams.get(m["hid"], {}).get("name", m["hid"])
        m["away"] = teams.get(m["aid"], {}).get("name", m["aid"])
    cur = next((m["md"] for m in ms if m["state"] != "post"), ms[-1]["md"])
    write(f"{cid}/teams.json", teams)
    write(f"{cid}/matches.json", {"currentMatchday": cur, "matches": ms, "ties": ties, "name": CUPS[cid]["name"]})
    return {"matches": len(ms), "teams": len(teams), "details": n}


# ------------------------------------------------- UEFA-Länderwertung

COUNTRY_DE = {"ENG": "England", "ESP": "Spanien", "ITA": "Italien", "GER": "Deutschland", "FRA": "Frankreich", "POR": "Portugal",
              "NED": "Niederlande", "BEL": "Belgien", "TUR": "Türkei", "CZE": "Tschechien", "GRE": "Griechenland", "POL": "Polen",
              "AUT": "Österreich", "SUI": "Schweiz", "DEN": "Dänemark", "NOR": "Norwegen", "SCO": "Schottland", "CRO": "Kroatien",
              "SRB": "Serbien", "ISR": "Israel", "CYP": "Zypern", "SWE": "Schweden", "UKR": "Ukraine", "HUN": "Ungarn"}
LEAGUE_COUNTRY = {"bl1": "GER", "pl": "ENG", "laliga": "ESP", "seriea": "ITA", "ligue1": "FRA"}


def _walk(o):
    if isinstance(o, dict):
        yield o
        for v in o.values():
            yield from _walk(v)
    elif isinstance(o, list):
        for v in o:
            yield from _walk(v)


def fetch_uefa_season_ranking(season: int) -> list[dict]:
    """Offizielle UEFA-Saisonwertung der Länder (öffentliche Daten von uefa.com)."""
    hdr = {"User-Agent": espn.HEADERS["User-Agent"], "Accept": "application/json"}
    errs, r = [], None
    for rng in ("SEASON", "SEASONAL"):
        for size in ("pagesize", "pageSize"):
            url = (f"https://comp.uefa.com/v2/coefficients?coefficientRange={rng}&coefficientType=MEN_ASSOCIATION"
                   f"&language=EN&page=1&{size}=60&seasonYear={season + 1}")
            r = requests.get(url, headers=hdr, timeout=30)
            if r.ok:
                break
            errs.append(f"{rng}/{size}: HTTP {r.status_code} {r.text[:260]!r}")
        if r.ok:
            break
    if not r.ok:
        raise RuntimeError(" | ".join(errs))
    d = r.json()
    members = (d.get("data") or {}).get("members") if isinstance(d, dict) else None
    if not isinstance(members, list):
        members = next((v for x in _walk(d) for v in x.values() if isinstance(v, list) and v and isinstance(v[0], dict) and "member" in v[0]), [])
    out = []
    for mem in members:
        info = mem.get("member") or {}
        code = info.get("countryCode") or info.get("code") or info.get("countryId")
        name = info.get("countryName") or info.get("displayName") or info.get("name")
        pts = None
        for x in _walk({k: v for k, v in mem.items() if k != "member"}):
            for k in ("totalValue", "totalPoints", "value", "points"):
                if isinstance(x.get(k), (int, float)) and k != "position":
                    pts = float(x[k])
                    break
            if pts is not None:
                break
        if code and pts is not None:
            out.append({"code": str(code).upper(), "name": COUNTRY_DE.get(str(code).upper(), name), "pts": round(pts, 3)})
    if len(out) < 10:
        raise RuntimeError(f"UEFA-Wertung unbekanntes Format ({len(out)} Länder)")
    out.sort(key=lambda x: -x["pts"])
    for i, x in enumerate(out):
        x["rank"] = i + 1
    return out


def estimate_ranking(data: Path) -> list[dict]:
    """Rückfall: grobe Schätzung nur für die Top-5-Länder aus unseren Europapokal-Spielen
    (Sieg 2, Remis 1 Punkt, geteilt durch die Zahl der Vereine, ohne Bonuspunkte)."""
    country_of = {}
    for lg, cc in LEAGUE_COUNTRY.items():
        p = data / lg / "teams.json"
        if p.exists():
            for tid in json.loads(p.read_text()):
                country_of[tid] = cc
    pts, clubs = {}, {}
    for cid in ("ucl", "uel", "uecl"):
        p = data / cid / "matches.json"
        if not p.exists():
            continue
        for m in json.loads(p.read_text())["matches"]:
            for tid in (m["hid"], m["aid"]):
                if tid in country_of:
                    clubs.setdefault(country_of[tid], set()).add(tid)
            if not m["finished"] or m.get("hg") is None:
                continue
            for tid, gf, ga in ((m["hid"], m["hg"], m["ag"]), (m["aid"], m["ag"], m["hg"])):
                cc = country_of.get(tid)
                if cc:
                    pts[cc] = pts.get(cc, 0) + (2 if gf > ga else 1 if gf == ga else 0)
    out = [{"code": cc, "name": COUNTRY_DE[cc], "pts": round(pts.get(cc, 0) / len(cl), 3)} for cc, cl in clubs.items() if cl]
    out.sort(key=lambda x: -x["pts"])
    for i, x in enumerate(out):
        x["rank"] = i + 1
    return out


def fetch_comp_logos(write) -> int:
    """Wettbewerbs-Zeichen (Liga- und Pokallogos) aus den ESPN-Scoreboards -> cups/comps.json."""
    codes = {**{k: v["code"] for k, v in CUPS.items()}, **espn.ESPN}
    out = {}
    for cid, code in codes.items():
        try:
            lgs = espn.jget(f"{espn.SITE}/{code}/scoreboard").get("leagues") or []
            logos = (lgs[0].get("logos") if lgs else None) or []
            dark = next((l["href"] for l in logos if "dark" in (l.get("rel") or []) and l.get("href")), None)
            out[cid] = dark or next((l["href"] for l in logos if l.get("href")), None)
        except Exception as e:  # noqa: BLE001
            print(f"[hinweis] Wettbewerbslogo {cid}: {e}")
        time.sleep(0.2)
    out = {k: v for k, v in out.items() if v}
    if out:
        write("cups/comps.json", out)
    return len(out)


def run_all(data: Path, write, season: int) -> dict:
    info, errors = {}, []
    info["logos"] = fetch_comp_logos(write)
    for cid in CUPS:
        try:
            info[cid] = run_cup(cid, data, write, season)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{cid}: {e}")
            print(f"[FEHLER] {cid}: {e}")
    try:
        ranking, src = fetch_uefa_season_ranking(season), "uefa"
    except Exception as e:  # noqa: BLE001
        print(f"[hinweis] UEFA-Wertung: {e}")
        ranking, src = estimate_ranking(data), "schaetzung"
    write("cups/coef.json", {"source": src, "season": f"{season}/{str(season + 1)[2:]}", "ranking": ranking,
                             "updated": datetime.now(timezone.utc).isoformat(timespec="seconds")})
    info["coef"] = src
    if errors and len(errors) == len(CUPS):
        raise RuntimeError("; ".join(errors))
    if errors:
        info["fehler"] = errors
    return info


def probe_dfb(data: Path, write, season: int) -> dict:
    """Diagnose: welche Schussdaten liefert ESPN für den DFB-Pokal? (nur Ausgabe im Log)"""
    from collections import Counter
    out = {}
    ms = json.loads((data / "dfb" / "matches.json").read_text())["matches"]
    done = [m for m in ms if m["state"] == "post"][-3:]
    for m in done:
        d = espn.jget(f"{espn.SITE}/ger.dfb_pokal/summary?event={m['id']}")
        com = d.get("commentary") or []
        types = Counter(((c.get("play") or {}).get("type") or {}).get("text") for c in com)
        withpos = sum(1 for c in com if (c.get("play") or {}).get("fieldPositionX") is not None)
        print(f"[probe] {m['id']} keys={sorted(d.keys())}")
        print(f"[probe] {m['id']} commentary={len(com)} withPos={withpos} types={dict(types)}")
        print(f"[probe] {m['id']} keyEvents={Counter((e['type']['text']) for e in d.get('keyEvents', []))}")
        print(f"[probe] {m['id']} shotmap={bool(d.get('shotmap') or d.get('shotsMap'))} plays={len(d.get('plays') or [])}")
        if com:
            print(f"[probe] {m['id']} sample={json.dumps(com[min(5, len(com)-1)])[:600]}")
        out[m["id"]] = len(com)
    # Vergleich: ein Champions-League-Spiel
    u = json.loads((data / "ucl" / "matches.json").read_text())["matches"]
    mm = [m for m in u if m["state"] == "post"][-1]
    d = espn.jget(f"{espn.SITE}/uefa.champions/summary?event={mm['id']}")
    com = d.get("commentary") or []
    print(f"[probe] UCL {mm['id']} commentary={len(com)} types={dict(Counter(((c.get('play') or {}).get('type') or {}).get('text') for c in com))}")
    return out
