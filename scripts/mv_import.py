"""Übernimmt Marktwerte, starken Fuß und Größe, die die tägliche StatsHub-Aufgabe Spieler für Spieler abruft.

Eingang inbox/statshub_mv.json:
  {"at": iso, "rows": [{"lg": "bl1", "id": espnId, "sh": statshubId, "mv": euro oder null, "foot": "Right|Left|Both" oder null, "height": cm oder null}, ...]}
Ein Eintrag ohne sh heißt: bei StatsHub nicht gefunden (wird trotzdem gemerkt, damit er nicht jeden Tag wieder vorne steht).

Schreibt public/data/<liga>/mvx.json: {espnId: {"mv": .., "foot": "right|left|both", "h": .., "sh": .., "at": iso}}
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from fotmob_import import DATA

FOOT = {"right": "right", "left": "left", "both": "both"}


def run(path: str) -> dict:
    src = json.loads(Path(path).read_text(encoding="utf-8"))
    at = src.get("at")
    by_lg: dict[str, list] = {}
    for r in src.get("rows") or []:
        if isinstance(r, dict) and r.get("lg") and r.get("id"):
            by_lg.setdefault(r["lg"], []).append(r)
    info = {}
    for lg, rows in by_lg.items():
        p = DATA / lg / "mvx.json"
        if not (DATA / lg).exists():
            continue
        cur = json.loads(p.read_text()) if p.exists() else {}
        found = 0
        for r in rows:
            mv = r.get("mv")
            rec = {"at": at, "sh": r.get("sh")}
            if isinstance(mv, (int, float)) and mv > 0:
                rec["mv"] = int(mv)
                found += 1
            foot = FOOT.get(str(r.get("foot") or "").lower())
            if foot:
                rec["foot"] = foot
            if isinstance(r.get("height"), (int, float)) and 140 < r["height"] < 215:
                rec["h"] = int(r["height"])
            cur[str(r["id"])] = rec
        p.write_text(json.dumps(cur, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        info[lg] = {"zeilen": len(rows), "mit_marktwert": found, "gesamt_gespeichert": len(cur)}
    return info


if __name__ == "__main__":
    print(json.dumps(run(sys.argv[1]), ensure_ascii=False, indent=1))
