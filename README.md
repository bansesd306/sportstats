# Statz – private Fußballstatistik-App

Werbefreie Web-App (PWA) fürs Handy mit Tabellen, Spielen, xG, Spielervergleichen und Elo für Bundesliga und die Top-5-Ligen.

- `public/` – die App (läuft auf GitHub Pages)
- `scripts/fetch_data.py` – holt Daten aus kostenlosen Quellen nach `public/data/`
- `.github/workflows/data.yml` – aktualisiert die Daten automatisch (alle 3 Std., an Spieltagen alle 15 Min. die Bundesliga)

Quellen: OpenLigaDB, football-data.org (Secret `FOOTBALL_DATA_KEY`), Understat, ClubElo.
