"""Übernimmt eine Datei des Statz-Daten-Knopfs (FotMob, im eigenen Browser geladen).

Aufruf: python scripts/fotmob_import.py statz-fotmob-JJJJ-MM-TT.json
Schreibt public/data/<liga>/fotmob.json:
  {"at": iso, "players": {espnId: {stat: [wert, zusatz]}}, "teams": {espnTeamId: {stat: [wert, zusatz]}}}
Spieler werden über den Namen (innerhalb der Liga) den ESPN-Spielern zugeordnet,
Vereine über die Mehrheit ihrer zugeordneten Spieler.
"""

from __future__ import annotations

import json
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "public" / "data"

# Nur Listen mit Inhalt, die wir in der App zeigen (Kürzel → FotMob-Name)
P_KEEP = {
    "rating": "rating", "expected_goals": "xg", "expected_goalsontarget": "xgot", "expected_assists": "xa",
    "_expected_goals_and_expected_assists_per_90": "xgxa90", "total_att_assist": "chances", "big_chance_created": "bcc",
    "big_chance_missed": "bcm", "total_scoring_att": "shots90", "ontarget_scoring_att": "sot90", "touches_in_opp_box": "boxTouches90",
    "won_contest": "dribbles90", "accurate_pass": "accPass90", "accurate_long_balls": "longBalls90", "interception": "int90",
    "effective_clearance": "clear90", "outfielder_block": "blocks90", "poss_won_att_3rd": "possWonAtt90", "fouls": "fouls90",
    "penalty_won": "penWon", "penalty_conceded": "penConc", "saves": "saves90", "goals_conceded": "conceded90", "clean_sheet": "cleanSheets",
}
T_KEEP = {
    "rating_team": "rating", "expected_goals_team": "xg", "expected_goals_conceded_team": "xga", "big_chance_team": "bc",
    "big_chance_missed_team": "bcm", "possession_percentage_team": "poss", "accurate_pass_team": "accPass", "accurate_long_balls_team": "longBalls",
    "accurate_cross_team": "crosses", "touches_in_opp_box_team": "boxTouches", "interception_team": "int", "effective_clearance_team": "clear",
    "poss_won_att_3rd_team": "possWonAtt", "saves_team": "saves", "fk_foul_lost_team": "fouls", "corner_taken_team": "corners",
    "clean_sheet_team": "cleanSheets", "ontarget_scoring_att_team": "sot",
}


def norm(s: str) -> str:
    s = (s or "").lower().replace("ß", "ss").replace("ø", "o").replace("ł", "l").replace("đ", "d").replace("ı", "i")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return " ".join("".join(c if c.isalnum() else " " for c in s).split())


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

        # 1. Spieler-Namen eindeutig zuordnen, daraus FotMob-Team → ESPN-Team lernen
        fm_players = {}
        for stat, rows in block.get("players", {}).items():
            for r in rows or []:
                if isinstance(r, list) and len(r) >= 3:
                    fm_players[r[0]] = (r[1], r[2])
        team_votes = defaultdict(Counter)
        sure = {}
        for fid, (ftid, name) in fm_players.items():
            c = by_full.get(norm(name), [])
            if len(c) == 1:
                sure[fid] = c[0][1]["id"]
                team_votes[ftid][c[0][0]] += 1
        team_map = {ftid: v.most_common(1)[0][0] for ftid, v in team_votes.items() if v}
        # 2. Rest über Nachname + Verein
        for fid, (ftid, name) in fm_players.items():
            if fid in sure:
                continue
            tid = team_map.get(ftid)
            n = norm(name).split(" ")
            cands = [p for t, p in by_last.get(n[-1], []) if t == tid] if n and tid else []
            if len(cands) > 1:
                cands = [p for p in cands if norm(p["name"]).split(" ")[0][:1] == n[0][:1]]
            if len(cands) == 1:
                sure[fid] = cands[0]["id"]

        players, teams = defaultdict(dict), defaultdict(dict)
        for stat, key in P_KEEP.items():
            for r in block.get("players", {}).get(stat) or []:
                if isinstance(r, list) and r[0] in sure and r[3] is not None:
                    players[sure[r[0]]][key] = [r[3], r[4]]
        for stat, key in T_KEEP.items():
            for r in block.get("teams", {}).get(stat) or []:
                if isinstance(r, list) and team_map.get(r[0]) and r[3] is not None:
                    teams[team_map[r[0]]][key] = [r[3], r[4]]
        out = {"at": src.get("at"), "players": players, "teams": teams}
        (DATA / lg / "fotmob.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        info[lg] = {"fotmob-spieler": len(fm_players), "zugeordnet": len(players), "teams": len(teams)}
    return info


if __name__ == "__main__":
    print(json.dumps(run(sys.argv[1]), ensure_ascii=False, indent=1))
