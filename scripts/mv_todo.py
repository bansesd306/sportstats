"""Liste der Spieler, deren Marktwert die tägliche StatsHub-Aufgabe als Nächstes nachladen soll.

Reihenfolge: erst Spieler ganz ohne Marktwert (mit Einsatzminuten zuerst), danach die am längsten nicht
aufgefrischten Werte. Aufruf: python3 scripts/mv_todo.py [anzahl]  → JSON auf stdout:
  [{"lg": "bl1", "id": espnId, "name": "...", "team": "Vereinsname", "sh": statshubId oder null}, ...]
"""

from __future__ import annotations

import json
import sys

from fotmob_import import DATA

LEAGUES = ("bl1", "pl", "laliga", "seriea", "ligue1")


def todo(n: int) -> list[dict]:
    rows = []
    for lg in LEAGUES:
        sq_p = DATA / lg / "squads.json"
        if not sq_p.exists():
            continue
        squads = json.loads(sq_p.read_text())
        teams = json.loads((DATA / lg / "teams.json").read_text())
        mins = {p["id"]: p.get("min") or 0 for p in json.loads((DATA / lg / "players.json").read_text())}
        mvx_p = DATA / lg / "mvx.json"
        mvx = json.loads(mvx_p.read_text()) if mvx_p.exists() else {}
        for tid, arr in squads.items():
            for p in arr or []:
                x = mvx.get(p["id"]) or {}
                has_mv = bool(x.get("mv") or (p.get("mv") and not x))
                # Sortierschlüssel: 0 = fehlt ganz, 1 = nur alter Transfermarkt-Wert, 2 = StatsHub-Wert (nach Alter)
                prio = 0 if not has_mv and not x.get("at") else (1 if not x.get("at") else 2)
                rows.append((prio, x.get("at") or "", -mins.get(p["id"], 0),
                             {"lg": lg, "id": p["id"], "name": p["name"], "team": (teams.get(tid) or {}).get("name", ""), "sh": x.get("sh")}))
    rows.sort(key=lambda r: r[:3])
    return [r[3] for r in rows[:n]]


if __name__ == "__main__":
    print(json.dumps(todo(int(sys.argv[1]) if len(sys.argv) > 1 else 100), ensure_ascii=False, indent=0))
