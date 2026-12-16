"""Übernimmt die StatsHub-Bestenlisten, die eine tägliche Claude-Aufgabe über den StatsHub-Connector abruft.

Der App-Server kommt an StatsHub nicht direkt heran; deshalb schreibt die Aufgabe inbox/statshub.json:
  {"at": iso, "leagues": {"bl1": {"duelsWon": [[name, verein, wert, minuten], ...], "aerialsWon": [...], "tackles": [...]}}}
Die Reihenfolge der Zeilen ist der Platz in der Liga (Platz 1 zuerst).

Schreibt public/data/<liga>/statshub.json:
  {"at": iso, "n": {stat: anzahl}, "players": {espnId: {stat: [wert, platz, minuten]}}}
Spieler werden wie beim FotMob-Import über den Namen innerhalb der Liga den ESPN-Spielern zugeordnet.
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

from fotmob_import import DATA, norm

STATS = ("duelsWon", "aerialsWon", "tackles")


def run(path: str) -> dict:
    src = json.loads(Path(path).read_text(encoding="utf-8"))
    info = {}
    for lg, block in (src.get("leagues") or {}).items():
        sq_path = DATA / lg / "squads.json"
        if not sq_path.exists():
            continue
        squads = json.loads(sq_path.read_text())
        by_full, by_last = defaultdict(list), defaultdict(list)
        for tid, arr in squads.items():
            for p in arr or []:
                by_full[norm(p["name"])].append((tid, p))
                by_last[norm(p["name"]).split(" ")[-1]].append((tid, p))

        rows = [(stat, i + 1, r) for stat in STATS for i, r in enumerate(block.get(stat) or []) if isinstance(r, list) and len(r) >= 3]
        # 1. eindeutige volle Namen → daraus StatsHub-Verein → ESPN-Verein lernen
        votes, sure = defaultdict(Counter), {}
        for _, _, r in rows:
            c = by_full.get(norm(r[0]), [])
            if len(c) == 1:
                sure[(r[0], r[1])] = c[0][1]["id"]
                votes[r[1]][c[0][0]] += 1
        team_map = {k: v.most_common(1)[0][0] for k, v in votes.items() if v}
        # 2. Rest über Nachname + Verein (+ erster Buchstabe des Vornamens)
        for _, _, r in rows:
            key = (r[0], r[1])
            if key in sure:
                continue
            tid, n = team_map.get(r[1]), norm(r[0]).split(" ")
            cands = [p for t, p in by_last.get(n[-1], []) if t == tid] if n and tid else []
            if len(cands) > 1:
                cands = [p for p in cands if norm(p["name"]).split(" ")[0][:1] == n[0][:1]]
            if len(cands) == 1:
                sure[key] = cands[0]["id"]
                continue
            # 3. Gleiche Namensteile in anderer Reihenfolge oder Kurzname („Dermane Karim“, „Alexsandro“)
            words = set(n)
            cands = [p for p in squads.get(tid) or [] if (w := set(norm(p["name"]).split())) and (w <= words or words <= w)] if tid else []
            if len(cands) == 1:
                sure[key] = cands[0]["id"]

        players, missing = defaultdict(dict), []
        for stat, rank, r in rows:
            pid = sure.get((r[0], r[1]))
            if pid is None:
                missing.append(r[0])
                continue
            players[pid][stat] = [r[2], rank, r[3] if len(r) > 3 else None]
        out = {"at": src.get("at"), "n": {s: len(block.get(s) or []) for s in STATS}, "players": players}
        (DATA / lg / "statshub.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        info[lg] = {"zeilen": len(rows), "spieler": len(players), "ohne_zuordnung": sorted(set(missing))}
    return info


if __name__ == "__main__":
    print(json.dumps(run(sys.argv[1]), ensure_ascii=False, indent=1))
