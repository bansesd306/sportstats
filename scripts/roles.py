"""Spielerrollen aus den Aufstellungen der Spiele ableiten.

ESPN nennt für jeden Startelf-Spieler einen Positionskürzel (z. B. "CD-L", "AM-R") und die Formation.
Die Kürzel hängen von der Formation ab (in einem 4-2-3-1 heißen die beiden Sechser "LM"/"RM"),
deshalb wird hier aus Kürzel + Formation eine einheitliche Rolle bestimmt:

  TW Torwart · IV Innenverteidiger · AV Außenverteidiger/Schienenspieler · DM defensives Mittelfeld
  ZM zentrales Mittelfeld · OM offensives Mittelfeld · FL Flügel · ST Stürmer

Pro Liga entsteht <liga>/roles.json: {spieler-id: {"r": Hauptrolle, "n": Startelf-Einsätze, "alt": zweite Rolle (optional)}}
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from pathlib import Path


ALLOWED = {"G": {"TW"}, "D": {"IV", "AV", "DM"}, "M": {"AV", "DM", "ZM", "OM", "FL", "ST"}, "F": {"FL", "ST", "OM"}}


def role_of(pos: str | None, formation: str | None) -> str | None:
    if not pos:
        return None
    try:
        lines = [int(x) for x in (formation or "").split("-")]
    except ValueError:
        lines = []
    back = lines[0] if lines else 4
    if pos == "G":
        return "TW"
    if pos in ("CD", "CD-L", "CD-R"):
        return "IV"
    if pos in ("LB", "RB"):
        return "AV"
    if pos in ("DM", "SW"):
        return "DM"
    if pos in ("CM", "CM-L", "CM-R"):
        return "ZM"
    if pos == "AM":
        return "OM"
    if pos in ("AM-L", "AM-R", "LF", "RF"):
        return "FL"
    if pos in ("LM", "RM"):
        if lines[:4] == [4, 2, 3, 1]:
            return "DM"  # ESPN nennt die Doppelsechs hier LM/RM
        if back == 3:
            return "AV"  # Schienenspieler
        mids = lines[1:-1]
        if len(mids) == 1 and mids[0] == 3:
            return "ZM"  # 4-3-3, 5-3-2: drei zentrale Mittelfeldspieler
        return "FL"
    if pos in ("F", "CF", "CF-L", "CF-R", "RCF"):
        if pos == "RCF":
            return "OM"
        if pos in ("CF-L", "CF-R"):
            if len(lines) >= 4 and lines[-1] == 1:
                return "OM"  # 4-3-2-1, 3-4-2-1: zwei Zehner hinter der Spitze
            if lines and lines[-1] == 3:
                return "FL"  # 3-4-3: breite Stürmer
        return "ST"
    return None


def run(data_dir: Path, write) -> dict:
    done = {}
    for lg in sorted(p for p in data_dir.iterdir() if (p / "m").is_dir()):
        cnt: dict[str, Counter] = defaultdict(Counter)
        for f in (lg / "m").glob("*.json"):
            try:
                m = json.loads(f.read_text())
            except ValueError:
                continue
            for side in ("home", "away"):
                lu = (m.get("lineups") or {}).get(side) or {}
                for p in lu.get("players") or []:
                    if p.get("start"):
                        r = role_of(p.get("pos"), lu.get("formation"))
                        if r:
                            cnt[p["id"]][r] += 1
        # Passt die Rolle nicht zur groben Position im Kader (z. B. Verteidiger als Flügel), zählt sie nicht
        coarse = {}
        sp = lg / "squads.json"
        if sp.exists():
            for arr in json.loads(sp.read_text()).values():
                for b in arr:
                    coarse[b["id"]] = b.get("pos")
        out = {}
        for pid, c in cnt.items():
            ok = ALLOWED.get(coarse.get(pid))
            if ok:
                c = Counter({r: n for r, n in c.items() if r in ok})
            if not c:
                continue
            tot = sum(c.values())
            (r1, n1), *rest = c.most_common()
            e = {"r": r1, "n": tot}
            if rest and rest[0][1] / tot >= 0.3:
                e["alt"] = rest[0][0]
            out[pid] = e
        write(f"{lg.name}/roles.json", out)
        done[lg.name] = len(out)
    return done
