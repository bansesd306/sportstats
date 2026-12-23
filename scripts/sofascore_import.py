"""Übernimmt eine Datei des Statz-Daten-Knopfs von Sofascore (im eigenen Browser geladen).

Aufruf: python scripts/sofascore_import.py inbox/sofascore.json
Schreibt public/data/<liga>/sofascore.json: {"at": iso, "players": {espnId: {feld: wert}}}
Zuordnung zu den ESPN-Spielern über den Namen, Rest über Nachname + Verein.
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

from fotmob_import import DATA, norm

KEEP = {"tackles": "tackles", "successfulDribbles": "dribbles", "interceptions": "interceptions", "clearances": "clearances",
        "outfielderBlocks": "blocks", "keyPasses": "keyPasses", "bigChancesCreated": "bcc", "bigChancesMissed": "bcm",
        "errorLeadToGoal": "errors", "runsOut": "runsOut", "accuratePasses": "accPasses", "accuratePassesPercentage": "passPct",
        "rating": "rating"}


def run(path: str) -> dict:
    src = json.loads(Path(path).read_text(encoding="utf-8"))
    info = {}
    for lg, block in src.get("leagues", {}).items():
        squads = json.loads((DATA / lg / "squads.json").read_text())
        espn = [(tid, p) for tid, arr in squads.items() for p in arr or []]
        by_full, by_last = defaultdict(list), defaultdict(list)
        for tid, p in espn:
            by_full[norm(p["name"])].append((tid, p))
            by_last[norm(p["name"]).split(" ")[-1]].append((tid, p))
        fm = block.get("players", {})
        votes = defaultdict(Counter)
        sure = {}
        for sid, r in fm.items():
            c = by_full.get(norm(r.get("name", "")), [])
            if len(c) == 1:
                sure[sid] = c[0][1]["id"]
                votes[r.get("teamId")][c[0][0]] += 1
        team_map = {k: v.most_common(1)[0][0] for k, v in votes.items() if v}
        for sid, r in fm.items():
            if sid in sure:
                continue
            tid = team_map.get(r.get("teamId"))
            n = norm(r.get("name", "")).split(" ")
            cands = [p for t, p in by_last.get(n[-1], []) if t == tid] if n and tid else []
            if len(cands) > 1:
                cands = [p for p in cands if norm(p["name"]).split(" ")[0][:1] == n[0][:1]]
            if len(cands) == 1:
                sure[sid] = cands[0]["id"]
        out = {}
        for sid, r in fm.items():
            if sid in sure:
                out[sure[sid]] = {k: r[f] for f, k in KEEP.items() if r.get(f) is not None}
        (DATA / lg / "sofascore.json").write_text(json.dumps({"at": src.get("at"), "players": out}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        info[lg] = {"sofascore-spieler": len(fm), "zugeordnet": len(out)}
    return info


if __name__ == "__main__":
    print(json.dumps(run(sys.argv[1]), ensure_ascii=False, indent=1))
