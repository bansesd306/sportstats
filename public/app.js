"use strict";

const LEAGUES = [
  { id: "bl1", name: "Bundesliga", elo: "GER", zones: { cl: 4, el: 5, ecl: 6, playoff: 16, rel: 17 } },
  { id: "pl", name: "Premier League", elo: "ENG", zones: { cl: 4, el: 5, ecl: 6, rel: 18 } },
  { id: "laliga", name: "La Liga", elo: "ESP", zones: { cl: 4, el: 5, ecl: 6, rel: 18 } },
  { id: "seriea", name: "Serie A", elo: "ITA", zones: { cl: 4, el: 5, ecl: 6, rel: 18 } },
  { id: "ligue1", name: "Ligue 1", elo: "FRA", zones: { cl: 3, el: 4, ecl: 5, playoff: 16, rel: 17 } },
];

const PLAYER_METRICS = [
  { k: "goals", l: "Tore" }, { k: "assists", l: "Vorlagen" }, { k: "ga", l: "Tore + Vorl." },
  { k: "xg", l: "xG" }, { k: "npxg", l: "npxG" }, { k: "xa", l: "xA" },
  { k: "gmxg", l: "Tore − xG", noP90: true }, { k: "shots", l: "Schüsse" }, { k: "kp", l: "Key Passes" },
  { k: "xgchain", l: "xGChain" }, { k: "xgbuildup", l: "xGBuildup" }, { k: "min", l: "Minuten", noP90: true },
];
const RADAR_METRICS = ["goals", "npxg", "xa", "assists", "shots", "kp", "xgchain", "xgbuildup"];

const state = {
  league: localStorage.getItem("league") || "bl1",
  tab: (location.hash.slice(1) in { spiele: 1, tabelle: 1, spieler: 1, teams: 1, mehr: 1 } ? location.hash.slice(1) : null) || localStorage.getItem("tab") || "spiele",
  md: null, tableMode: "gesamt",
  pMetric: "xg", pPer90: false, pMinMin: 270, pTeam: "", pSearch: "", picks: [],
};
const cache = {};

// ------------------------------------------------------------------ helpers
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, d = 2) => (n == null || isNaN(n) ? "–" : Number(n).toFixed(d).replace(/\.?0+$/, (m) => (d ? m.replace(/0+$/, "").replace(/\.$/, "") : m)));
const fix = (n, d = 2) => (n == null || isNaN(n) ? "–" : Number(n).toFixed(d));
const img = (src) => (src ? `<img class="logo" loading="lazy" src="${esc(src)}" alt="">` : "");
const league = () => LEAGUES.find((l) => l.id === state.league) || LEAGUES[0];

async function load(path) {
  if (cache[path]) return cache[path];
  try {
    const r = await fetch(`data/${path}`, { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    return (cache[path] = await r.json());
  } catch {
    return null;
  }
}

function dateLabel(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" }) +
    " · " + d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}

function isLive(m) {
  if (m.finished) return false;
  const t = new Date(m.kickoff).getTime(), now = Date.now();
  return now >= t && now - t < 2.2 * 3600e3;
}

function openSheet(html) {
  $("#sheet-inner").innerHTML = `<button class="sheet-close" data-close>×</button>` + html;
  $("#sheet").classList.remove("hidden");
}
function closeSheet() { $("#sheet").classList.add("hidden"); }

// Tabelle aus Spielen berechnen (für Heim/Auswärts und Formkurve)
function tableFromMatches(matches, side) {
  const t = {};
  const row = (name, logo) => (t[name] ||= { team: name, logo, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, res: [] });
  for (const m of matches.filter((m) => m.finished && m.hg != null).sort((a, b) => a.kickoff.localeCompare(b.kickoff))) {
    for (const [name, logo, gf, ga, isHome] of [[m.home, m.homeLogo, m.hg, m.ag, true], [m.away, m.awayLogo, m.ag, m.hg, false]]) {
      if (side === "home" && !isHome) continue;
      if (side === "away" && isHome) continue;
      const r = row(name, logo);
      r.p++; r.gf += gf; r.ga += ga;
      const res = gf > ga ? "W" : gf === ga ? "D" : "L";
      r[res === "W" ? "w" : res === "D" ? "d" : "l"]++;
      r.pts += res === "W" ? 3 : res === "D" ? 1 : 0;
      r.res.push(res);
    }
  }
  return Object.values(t)
    .map((r) => ({ ...r, gd: r.gf - r.ga }))
    .sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf)
    .map((r, i) => ({ ...r, pos: i + 1 }));
}

const formHtml = (res) => `<span class="form">${(res || []).slice(-5).map((r) => `<i class="${r}">${{ W: "S", D: "U", L: "N" }[r]}</i>`).join("")}</span>`;

function zoneClass(pos, n) {
  const z = league().zones;
  if (pos <= z.cl) return "zone-cl";
  if (pos <= z.ecl) return "zone-el";
  if (z.playoff && pos === z.playoff) return "zone-pl";
  if (pos >= z.rel && pos <= n) return "zone-rel";
  return "";
}

// --------------------------------------------------------------- Spiele
async function viewSpiele() {
  const data = await load(`${state.league}/matches.json`);
  if (!data?.matches?.length) return empty("Noch keine Spieldaten für diese Liga.");
  const mds = [...new Set(data.matches.map((m) => m.md).filter(Boolean))].sort((a, b) => a - b);
  if (state.md == null || !mds.includes(state.md)) {
    // aktueller Spieltag: erster mit nicht beendetem Spiel, sonst der letzte
    const next = data.matches.filter((m) => !m.finished).sort((a, b) => a.kickoff.localeCompare(b.kickoff))[0];
    state.md = data.currentMatchday && mds.includes(data.currentMatchday) ? data.currentMatchday : next?.md ?? mds.at(-1);
  }
  const list = data.matches.filter((m) => m.md === state.md).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  let lastDay = "";
  const cards = list.map((m) => {
    const day = new Date(m.kickoff).toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "long" });
    const head = day !== lastDay ? `<div class="muted small" style="margin:10px 2px 4px">${esc(day)}</div>` : "";
    lastDay = day;
    const live = isLive(m);
    const score = m.hg != null
      ? `<div class="score ${live ? "live" : ""}">${m.hg}:${m.ag}</div>`
      : `<div class="time">${new Date(m.kickoff).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}</div>`;
    const goals = (m.goals || []).map((g) => `${g.min ?? "?"}' ${esc(g.name)} (${esc(g.score)})${g.pen ? " Elfm." : ""}${g.og ? " ET" : ""}`).join("<br>");
    return `${head}<div class="card match" data-toggle>
      <div class="row">
        <div class="grow team ellipsis">${img(m.homeLogo)}<span class="ellipsis">${esc(m.homeShort || m.home)}</span></div>
        ${score}
        <div class="grow team away ellipsis"><span class="ellipsis">${esc(m.awayShort || m.away)}</span>${img(m.awayLogo)}</div>
      </div>
      ${live ? `<div class="small" style="text-align:center;color:var(--accent)">● Live</div>` : ""}
      ${goals ? `<div class="goals">${goals}</div>` : ""}
    </div>`;
  }).join("");
  return `<div class="md-nav">
      <button data-md="-1" aria-label="Vorheriger Spieltag">‹</button>
      <b>${state.md}. Spieltag</b>
      <button data-md="1" aria-label="Nächster Spieltag">›</button>
    </div>${cards}
    ${state.league === "bl1" ? `<p class="muted small" style="text-align:center">Tippe auf ein Spiel für die Torschützen.</p>` : ""}`;
}

// --------------------------------------------------------------- Tabelle
async function viewTabelle() {
  const [table, matches, xg] = await Promise.all([
    load(`${state.league}/table.json`), load(`${state.league}/matches.json`), load(`${state.league}/xg_teams.json`),
  ]);
  const seg = `<div class="seg">${[["gesamt", "Gesamt"], ["heim", "Heim"], ["auswaerts", "Auswärts"], ...(xg?.length ? [["xg", "xG-Tabelle"]] : [])]
    .map(([k, l]) => `<button data-tmode="${k}" class="${state.tableMode === k ? "active" : ""}">${l}</button>`).join("")}</div>`;

  if (state.tableMode === "xg") {
    if (!xg?.length) return seg + empty("xG-Daten fehlen noch.");
    const rows = xg.map((r, i) => {
      const diff = r.pts - r.xpts;
      return `<tr data-team="${esc(r.team)}"><td>${i + 1}</td><td class="team-cell ellipsis">${esc(r.team)}</td>
        <td>${r.p}</td><td>${fix(r.xg, 1)}</td><td>${fix(r.xga, 1)}</td><td><b>${fix(r.xpts, 1)}</b></td><td>${r.pts}</td>
        <td class="${diff >= 0 ? "pos" : "neg"}">${diff >= 0 ? "+" : ""}${fix(diff, 1)}</td></tr>`;
    }).join("");
    return seg + `<p class="muted small">Sortiert nach erwarteten Punkten (xPts). „±“ zeigt, wie viel Glück (+) oder Pech (−) ein Team bisher hatte.</p>
      <div class="tbl-wrap"><table><thead><tr><th>#</th><th>Team</th><th>Sp</th><th>xG</th><th>xGA</th><th>xPts</th><th>Pkt</th><th>±</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  const ms = matches?.matches || [];
  const formMap = Object.fromEntries(tableFromMatches(ms).map((r) => [r.team, r.res]));
  let rows;
  if (state.tableMode === "gesamt" && table?.length) rows = table.map((r) => ({ ...r, res: formMap[r.team] }));
  else rows = tableFromMatches(ms, state.tableMode === "heim" ? "home" : state.tableMode === "auswaerts" ? "away" : null);
  if (!rows.length) return seg + empty("Noch keine Tabelle verfügbar.");
  const n = rows.length;
  const body = rows.map((r) => `<tr data-team="${esc(r.team)}" class="${state.tableMode === "gesamt" ? zoneClass(r.pos, n) : ""}">
      <td>${r.pos}</td><td class="team-cell"><div class="row">${img(r.logo)}<span class="ellipsis">${esc(r.short || r.team)}</span></div></td>
      <td>${r.p}</td><td class="hide-narrow">${r.w}-${r.d}-${r.l}</td><td>${r.gf}:${r.ga}</td><td class="${r.gd > 0 ? "pos" : r.gd < 0 ? "neg" : ""}">${r.gd > 0 ? "+" : ""}${r.gd}</td>
      <td><b>${r.pts}</b></td><td>${formHtml(r.res)}</td></tr>`).join("");
  return seg + `<div class="tbl-wrap"><table><thead><tr><th>#</th><th>Team</th><th>Sp</th><th class="hide-narrow">S-U-N</th><th>Tore</th><th>Diff</th><th>Pkt</th><th>Form</th></tr></thead><tbody>${body}</tbody></table></div>
    ${state.tableMode === "gesamt" ? `<p class="muted small">Tippe auf ein Team für Details. Blau: Champions League · Orange: Europapokal · Gelb: Relegation · Rot: Abstieg</p>` : ""}`;
}

// --------------------------------------------------------------- Spieler
function enrich(p) {
  const p90 = p.min > 0 ? 90 / p.min : 0;
  return { ...p, ga: p.goals + p.assists, gmxg: +(p.goals - p.xg).toFixed(2), p90 };
}
const val = (p, k, per90) => {
  const m = PLAYER_METRICS.find((x) => x.k === k);
  return per90 && !m?.noP90 ? p[k] * p.p90 : p[k];
};

function percentile(arr, v) {
  if (!arr.length) return 0;
  let below = 0;
  for (const x of arr) if (x < v) below++;
  return Math.round((below / arr.length) * 100);
}

async function viewSpieler() {
  const raw = await load(`${state.league}/xg_players.json`);
  if (!raw?.length) {
    const der = await load(`${state.league}/derived.json`);
    if (der?.scorers?.length) return viewScorersOwn(der);
    const sc = (await load(`${state.league}/scorers_fd.json`)) || (await load(`${state.league}/scorers.json`));
    if (!sc?.length) return empty("Noch keine Spielerdaten.");
    return `<h2>Torjäger</h2><div class="tbl-wrap"><table><thead><tr><th>Spieler</th><th>Tore</th><th>Vorl.</th></tr></thead><tbody>
      ${sc.map((s) => `<tr><td>${esc(s.name)} <span class="muted small">${esc(s.team || "")}</span></td><td><b>${s.goals}</b></td><td>${s.assists ?? "–"}</td></tr>`).join("")}</tbody></table></div>`;
  }
  const players = raw.map(enrich);
  const teams = [...new Set(players.map((p) => p.team))].sort();
  const q = state.pSearch.toLowerCase();
  const list = players
    .filter((p) => p.min >= state.pMinMin && (!state.pTeam || p.team.includes(state.pTeam)) && (!q || p.name.toLowerCase().includes(q)))
    .sort((a, b) => val(b, state.pMetric, state.pPer90) - val(a, state.pMetric, state.pPer90))
    .slice(0, 150);
  const m = PLAYER_METRICS.find((x) => x.k === state.pMetric);
  const rows = list.map((p, i) => `<tr data-player="${esc(p.id)}">
      <td><div class="row"><span class="pick ${state.picks.includes(p.id) ? "on" : ""}" data-pick="${esc(p.id)}"></span>
        <div class="grow"><div class="ellipsis">${i + 1}. ${esc(p.name)}</div><div class="muted small ellipsis">${esc(p.team)} · ${p.min}′</div></div></div></td>
      <td><b>${fix(val(p, state.pMetric, state.pPer90), state.pPer90 || ["xg", "npxg", "xa", "xgchain", "xgbuildup", "gmxg"].includes(state.pMetric) ? 2 : 0)}</b></td>
    </tr>`).join("");
  return `<div class="controls">
      <select data-pmetric>${PLAYER_METRICS.map((x) => `<option value="${x.k}" ${x.k === state.pMetric ? "selected" : ""}>${x.l}</option>`).join("")}</select>
      <select data-pteam><option value="">Alle Teams</option>${teams.map((t) => `<option ${t === state.pTeam ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
      <select data-pmin>${[0, 270, 450, 900].map((v) => `<option value="${v}" ${v === state.pMinMin ? "selected" : ""}>ab ${v}′</option>`).join("")}</select>
      <input type="search" placeholder="Spieler suchen" value="${esc(state.pSearch)}" data-psearch>
    </div>
    <div class="seg"><button data-p90="0" class="${!state.pPer90 ? "active" : ""}">Gesamt</button><button data-p90="1" class="${state.pPer90 ? "active" : ""}">Pro 90 Min.</button></div>
    <p class="muted small">Tippe auf einen Spieler für Details, auf den Kreis, um zwei Spieler zu vergleichen.</p>
    <div class="tbl-wrap"><table><thead><tr><th>Spieler</th><th>${esc(m?.l)}${state.pPer90 && !m?.noP90 ? "/90" : ""}</th></tr></thead><tbody>${rows || `<tr><td colspan=2 class="muted">Keine Treffer</td></tr>`}</tbody></table></div>
    ${state.picks.length === 2 ? `<button class="fab" data-compare>Vergleichen</button>` : state.picks.length === 1 ? `<button class="fab" style="opacity:.6">1 von 2 gewählt</button>` : ""}`;
}

function poolFor(players) {
  return players.filter((p) => p.min >= 450 && !String(p.pos).includes("GK"));
}

async function playerSheet(id) {
  const players = ((await load(`${state.league}/xg_players.json`)) || []).map(enrich);
  const p = players.find((x) => x.id === id);
  if (!p) return;
  const pool = poolFor(players);
  const bars = RADAR_METRICS.map((k) => {
    const label = PLAYER_METRICS.find((m) => m.k === k).l;
    const pct = percentile(pool.map((x) => x[k] * x.p90), p[k] * p.p90);
    return `<div style="margin:8px 0"><div class="row small"><span class="grow">${label} /90</span><b>${fix(p[k] * p.p90, 2)}</b><span class="muted" style="width:52px;text-align:right">${pct}. Pz.</span></div>
      <div class="bar"><div style="width:${pct}%;background:${pct >= 80 ? "var(--accent)" : pct >= 50 ? "var(--accent2)" : pct >= 25 ? "var(--draw)" : "var(--loss)"}"></div></div></div>`;
  }).join("");
  openSheet(`<h2 style="margin-top:0">${esc(p.name)}</h2><div class="muted small">${esc(p.team)} · Position ${esc(p.pos)} · ${p.games} Spiele · ${p.min} Min.</div>
    <div class="stat-grid" style="margin:12px 0">
      ${[["Tore", p.goals], ["Vorlagen", p.assists], ["xG", fix(p.xg, 1)], ["xA", fix(p.xa, 1)], ["Schüsse", p.shots], ["Key Passes", p.kp],
        ["npxG", fix(p.npxg, 1)], ["Tore − xG", (p.gmxg > 0 ? "+" : "") + fix(p.gmxg, 1)], ["Karten", `${p.yc}/${p.rc}`]]
        .map(([l, v]) => `<div class="card"><b>${v}</b><span class="muted small">${l}</span></div>`).join("")}
    </div>
    <h2>Perzentile in der Liga</h2>
    <p class="muted small">Verglichen mit allen Feldspielern ab 450 Minuten, pro 90 Minuten. 90. Pz. heißt: besser als 90 % der Liga.</p>
    ${p.min < 450 ? `<p class="small" style="color:var(--draw)">Achtung: wenig Einsatzzeit, die Werte schwanken stark.</p>` : ""}
    ${bars}`);
}

async function compareSheet() {
  const players = ((await load(`${state.league}/xg_players.json`)) || []).map(enrich);
  const [a, b] = state.picks.map((id) => players.find((p) => p.id === id));
  if (!a || !b) return;
  const pool = poolFor(players);
  const rows = ["goals", "assists", "xg", "npxg", "xa", "shots", "kp", "xgchain", "xgbuildup"].map((k) => {
    const label = PLAYER_METRICS.find((m) => m.k === k).l;
    const arr = pool.map((x) => x[k] * x.p90);
    const va = a[k] * a.p90, vb = b[k] * b.p90;
    const pa = percentile(arr, va), pb = percentile(arr, vb);
    return `<div class="cmp-row"><div class="lbl">${label} /90</div>
      <div class="v">${fix(va)}</div>
      <div class="dual"><div><div class="a" style="width:${pa}%"></div></div><div><div class="b" style="width:${pb}%"></div></div></div>
      <div class="v r">${fix(vb)}</div></div>`;
  }).join("");
  openSheet(`<h2 style="margin-top:0">Spielervergleich</h2>
    <div class="legend"><span class="a">${esc(a.name)}</span><span class="b">${esc(b.name)}</span></div>
    <div class="legend small muted" style="font-weight:400"><span>${esc(a.team)} · ${a.min}′</span><span>${esc(b.team)} · ${b.min}′</span></div>
    <p class="muted small">Zahlen pro 90 Minuten. Die Balkenlänge zeigt das Perzentil in der Liga.</p>
    ${rows}
    <div class="row" style="margin-top:14px"><div class="grow small muted">Gesamt: ${a.goals} Tore / ${a.assists} Vorl.</div><div class="small muted">Gesamt: ${b.goals} Tore / ${b.assists} Vorl.</div></div>
    <button class="chip" style="margin-top:14px" data-clearpicks>Auswahl zurücksetzen</button>`);
}

// --------------------------------------------------------------- Teams
function eloSpark(h) {
  if (!h || h.length < 2) return "";
  const min = Math.min(...h), max = Math.max(...h), W = 60, H = 18;
  const pts = h.map((v, i) => `${(i / (h.length - 1)) * W},${H - ((v - min) / Math.max(1, max - min)) * H}`).join(" ");
  return `<svg width="${W}" height="${H}" viewBox="-1 -1 ${W + 2} ${H + 2}"><polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="1.5"/></svg>`;
}

async function viewElo() {
  const [elo, table] = await Promise.all([load("elo.json"), load(`${state.league}/table.json`)]);
  const rows = elo?.[state.league];
  if (!rows?.length) return empty("Noch keine Teamstärke berechnet.");
  const logos = Object.fromEntries((table || []).map((t) => [t.team, t.logo]));
  return `<h2>Teamstärke (Elo)</h2>
    <p class="muted small">Eigene Berechnung aus allen Ergebnissen: Siege gegen starke Gegner und hohe Siege zählen mehr. ${state.league === "bl1" ? "Inklusive der letzten zwei Saisons." : "Nur aktuelle Saison."} Trend: Veränderung der letzten 5 Spiele.</p>
    <div class="tbl-wrap"><table><thead><tr><th>#</th><th>Team</th><th>Elo</th><th>Trend</th><th>Verlauf</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr><td>${i + 1}</td><td class="team-cell"><div class="row">${img(logos[r.team])}<span class="ellipsis">${esc(r.team)}</span></div></td>
      <td><b>${r.elo}</b></td><td class="${r.trend > 0 ? "pos" : r.trend < 0 ? "neg" : ""}">${r.trend > 0 ? "+" : ""}${r.trend}</td><td>${eloSpark(r.hist)}</td></tr>`).join("")}
    </tbody></table></div>`;
}

async function viewTeams() {
  const xg = await load(`${state.league}/xg_teams.json`);
  if (!xg?.length) return viewTeamsOwn();
  const rows = [...xg].sort((a, b) => (b.xg - b.xga) / b.p - (a.xg - a.xga) / a.p).map((t) => {
    const d = (t.xg - t.xga) / t.p;
    return `<tr data-team="${esc(t.team)}"><td class="team-cell ellipsis">${esc(t.team)}</td>
      <td>${fix(t.xg / t.p)}</td><td>${fix(t.xga / t.p)}</td><td class="${d >= 0 ? "pos" : "neg"}">${d >= 0 ? "+" : ""}${fix(d)}</td>
      <td>${fix(t.ppda, 1)}</td></tr>`;
  }).join("");
  return `<p class="muted small">Teamstärke nach Torchancen pro Spiel. PPDA: gegnerische Pässe pro eigener Defensivaktion, je niedriger, desto intensiver das Pressing. Tippe auf ein Team für den Verlauf.</p>
    <div class="tbl-wrap"><table><thead><tr><th>Team</th><th>xG/Sp</th><th>xGA/Sp</th><th>xG-Diff</th><th>PPDA</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

async function teamSheet(name) {
  const der = await load(`${state.league}/derived.json`);
  if (der?.teams?.[name]) return teamSheetOwn(name);
  const xg = await load(`${state.league}/xg_teams.json`);
  const t = xg?.find((x) => x.team === name);
  if (!t) return;
  const last = t.last.slice(-12);
  const W = 320, H = 110, bw = W / Math.max(1, last.length), max = Math.max(2.5, ...last.flatMap((m) => [m.xg, m.xga]));
  const bars = last.map((m, i) => {
    const x = i * bw, h1 = (m.xg / max) * (H / 2 - 6), h2 = (m.xga / max) * (H / 2 - 6);
    return `<rect x="${x + 3}" y="${H / 2 - h1}" width="${bw - 6}" height="${h1}" rx="2" fill="var(--accent)"/>
      <rect x="${x + 3}" y="${H / 2}" width="${bw - 6}" height="${h2}" rx="2" fill="var(--loss)" opacity=".8"/>
      <text x="${x + bw / 2}" y="${H - 1}" font-size="8" fill="var(--muted)" text-anchor="middle">${m.gf}:${m.ga}</text>`;
  }).join("");
  const luck = t.pts - t.xpts;
  openSheet(`<h2 style="margin-top:0">${esc(t.team)}</h2>
    <div class="stat-grid" style="margin:10px 0">
      ${[["xG", fix(t.xg, 1)], ["xGA", fix(t.xga, 1)], ["xPts", fix(t.xpts, 1)], ["Tore", `${t.gf}:${t.ga}`], ["Punkte", t.pts], ["Glück/Pech", (luck >= 0 ? "+" : "") + fix(luck, 1)]]
        .map(([l, v]) => `<div class="card"><b>${v}</b><span class="muted small">${l}</span></div>`).join("")}
    </div>
    <h2>Letzte ${last.length} Spiele</h2>
    <p class="muted small">Grün nach oben: eigene xG. Rot nach unten: xG des Gegners. Darunter das echte Ergebnis.</p>
    <svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="var(--line)"/>${bars}</svg>`);
}

// --------------------------------------------------------------- eigene Statistiken
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function probBar(p) {
  return `<div class="pbar"><div style="width:${p[0]}%;background:var(--win)">${p[0] >= 12 ? p[0] + "%" : ""}</div><div style="width:${p[1]}%;background:var(--draw)">${p[1] >= 12 ? p[1] + "%" : ""}</div><div style="width:${p[2]}%;background:var(--loss)">${p[2] >= 12 ? p[2] + "%" : ""}</div></div>`;
}

function bucketChart(forBy, againstBy, labels) {
  if (!againstBy) {
    const max = Math.max(1, ...forBy);
    return `<div class="buckets">${labels.map((l, i) => `<div class="bk"><div class="bk-bars"><div class="bk-f" style="height:${(forBy[i] / max) * 100}%"><span>${forBy[i]}</span></div></div><div class="bk-l">${l}</div></div>`).join("")}</div>`;
  }
  const max = Math.max(1, ...forBy, ...againstBy);
  return `<div class="buckets">${labels.map((l, i) => `<div class="bk">
      <div class="bk-bars"><div class="bk-f" style="height:${(forBy[i] / max) * 100}%"><span>${forBy[i]}</span></div><div class="bk-a" style="height:${(againstBy[i] / max) * 100}%"><span>${againstBy[i]}</span></div></div>
      <div class="bk-l">${l}</div></div>`).join("")}</div>
    <div class="small muted" style="text-align:center">Grün: eigene Tore · Rot: Gegentore</div>`;
}

const kv = (rows) => `<div class="card">${rows.filter(Boolean).map(([k, v]) => `<div class="row small" style="padding:4px 0;border-bottom:1px solid var(--line)"><span class="grow muted">${k}</span><b>${v}</b></div>`).join("")}</div>`;

async function viewTeamsOwn() {
  const sub = state.teamSub || "prognose";
  const seg = `<div class="seg">${[["prognose", "Prognose"], ["saison", "Saison-Simulation"], ["elo", "Elo"], ["fakten", "Liga-Fakten"]]
    .map(([k, l]) => `<button data-tsub="${k}" class="${sub === k ? "active" : ""}">${l}</button>`).join("")}</div>`;
  if (sub === "elo") return seg + (await viewElo());
  const [fc, der, table] = await Promise.all([load(`${state.league}/forecast.json`), load(`${state.league}/derived.json`), load(`${state.league}/table.json`)]);
  const logos = Object.fromEntries((table || []).map((t) => [t.team, t.logo]));
  const shortOf = Object.fromEntries((table || []).map((t) => [t.team, t.short || t.team]));
  if (sub === "prognose") {
    if (!fc?.next?.length) return seg + empty("Keine anstehenden Spiele.");
    return seg + `<h2>${fc.nextMd}. Spieltag: Wer gewinnt?</h2>
      <p class="muted small">Wahrscheinlichkeiten aus der Elo-Stärke inklusive Heimvorteil. Grün: Heimsieg · Gelb: Remis · Rot: Auswärtssieg.</p>
      ${fc.next.map((m) => `<div class="card"><div class="row small" style="margin-bottom:6px">
        <div class="grow row">${img(logos[m.home])}<span class="ellipsis">${esc(shortOf[m.home] || m.home)}</span></div>
        <span class="muted">${dateLabel(m.kickoff)}</span>
        <div class="grow row" style="justify-content:flex-end"><span class="ellipsis">${esc(shortOf[m.away] || m.away)}</span>${img(logos[m.away])}</div></div>${probBar(m.p)}</div>`).join("")}`;
  }
  if (sub === "saison") {
    if (!fc?.season?.length) return seg + empty("Noch keine Simulation.");
    const cell = (v) => `<td style="color:${v >= 50 ? "var(--text)" : v >= 5 ? "var(--muted)" : "#4a5663"}">${v >= 99.95 ? "✓" : v < 0.05 ? "–" : v >= 10 ? Math.round(v) + "%" : v.toFixed(1) + "%"}</td>`;
    return seg + `<div class="compact"><p class="muted small">${fc.sims.toLocaleString("de-DE")} simulierte Saisonverläufe der restlichen ${fc.remaining} Spiele, Basis ist die Elo-Stärke. Pkt: erwartete Punkte am Saisonende.</p>
      <div class="tbl-wrap"><table><thead><tr><th>Team</th><th>Pkt</th><th>Meist.</th><th>CL</th><th>Eur.</th>${fc.season.some((r) => r.playoff) ? "<th>Rel.</th>" : ""}<th>Abst.</th></tr></thead><tbody>
      ${fc.season.map((r) => `<tr data-team="${esc(r.team)}"><td class="team-cell"><div class="row">${img(logos[r.team])}<span class="ellipsis">${esc(shortOf[r.team] || r.team)}</span></div></td>
        <td><b>${r.expPts.toFixed(0)}</b></td>${cell(r.title)}${cell(r.cl)}${cell(r.europe)}${fc.season.some((x) => x.playoff) ? cell(r.playoff) : ""}${cell(r.rel)}</tr>`).join("")}
      </tbody></table></div><p class="muted small">Eur.: Champions, Europa oder Conference League · Rel.: Relegation</p></div>`;
  }
  const f = der?.league;
  if (!f?.games) return seg + empty("Noch keine Liga-Fakten.");
  return seg + `<div class="stat-grid" style="margin-bottom:8px">
      ${[["Tore/Spiel", f.perGame], ["Heimsiege", f.homeWin + "%"], ["Remis", f.draw + "%"], ["Auswärtssiege", f.awayWin + "%"], ["Elfmetertore", f.pens], ["Eigentore", f.ownGoals]]
        .map(([l, v]) => `<div class="card"><b>${v}</b><span class="muted small">${l}</span></div>`).join("")}</div>
    ${f.goalsBy.some((x) => x) ? `<h2>Wann fallen die Tore?</h2>${bucketChart(f.goalsBy, null, der.buckets)}` : ""}
    <h2>Häufigste Ergebnisse</h2>${kv(f.commonScores.map(([s, n]) => [s, n + "×"]))}
    <h2>Rekorde</h2>${kv([["Torreichstes Spiel", `${esc(f.highest.home)} ${f.highest.score} ${esc(f.highest.away)}`], ["Torlose Spiele", f.zeroZero], ["Tore ab der 80. Minute", f.lateGoals + ` (${pct(f.lateGoals, f.goals)}%)`]])}`;
}

async function teamSheetOwn(name) {
  const [der, elo, fc, xg, table] = await Promise.all([load(`${state.league}/derived.json`), load("elo.json"), load(`${state.league}/forecast.json`), load(`${state.league}/xg_teams.json`), load(`${state.league}/table.json`)]);
  const t = der?.teams?.[name];
  if (!t) return;
  const e = elo?.[state.league]?.find((r) => r.team === name);
  const s = fc?.season?.find((r) => r.team === name);
  const row = table?.find((r) => r.team === name);
  const [hw, hd, hl, hgf, hga] = t.home, [aw, ad, al, agf, aga] = t.away;
  const streakTxt = t.streak ? `${t.streak.len} ${{ W: "Siege", D: "Remis", L: "Niederlagen" }[t.streak.type]} in Folge` : "–";
  const scorers = (der.scorers || []).filter((p) => p.team === name).slice(0, 5);
  const x = xg?.find((r) => r.team === name);
  openSheet(`<div class="row" style="margin-bottom:6px">${row?.logo ? `<img src="${esc(row.logo)}" style="width:36px;height:36px;object-fit:contain">` : ""}<h2 style="margin:0">${esc(name)}</h2></div>
    <div class="stat-grid" style="margin:10px 0">
      ${[["Platz", row?.pos ?? "–"], ["Punkte", row?.pts ?? "–"], ["Elo", e ? `${e.elo}` : "–"],
        ["Meister", s ? s.title.toFixed(1) + "%" : "–"], ["Champions L.", s ? Math.round(s.cl) + "%" : "–"], ["Abstieg", s ? s.rel.toFixed(1) + "%" : "–"]]
        .map(([l, v]) => `<div class="card"><b>${v}</b><span class="muted small">${l}</span></div>`).join("")}
    </div>
    <h2>Form</h2>${kv([["Aktuelle Serie", streakTxt], ["Ungeschlagen seit", t.unbeaten + " Spielen"], ["Ohne Sieg seit", t.winless + " Spielen"],
      ["Letzte 5 Spiele", `${t.form5.pts} Pkt, ${t.form5.gf}:${t.form5.ga} Tore`], ["Längste Siegesserie", t.longestWin], ["Längste Serie ohne Niederlage", t.longestUnbeaten]])}
    <h2>Heim und Auswärts</h2>${kv([["Heim", `${hw}-${hd}-${hl} · ${hgf}:${hga} · ${hw * 3 + hd} Pkt`], ["Auswärts", `${aw}-${ad}-${al} · ${agf}:${aga} · ${aw * 3 + ad} Pkt`]])}
    <h2>Spielverlauf</h2>${kv([
      ["Zu null gespielt", `${t.cleanSheets} von ${t.p}`], ["Ohne eigenes Tor", `${t.failedToScore} von ${t.p}`],
      ["Beide treffen", `${pct(t.btts, t.p)}%`], ["Über 2,5 Tore", `${pct(t.over25, t.p)}%`],
      t.forBy && ["1:0 erzielt → Punkte", `${t.firstGoal}× · ${t.firstGoal ? (t.firstGoalPts / t.firstGoal).toFixed(2) : "–"} Pkt/Spiel`],
      t.forBy && ["0:1 kassiert → Punkte", `${t.conceded1st}× · ${t.conceded1st ? (t.conceded1stPts / t.conceded1st).toFixed(2) : "–"} Pkt/Spiel`],
      t.forBy && ["Punkte nach Rückstand", t.ptsFromBehind], t.forBy && ["Punkte nach Führung verspielt", t.ptsLostFromLead],
      t.forBy && ["Halbzeitführung → Sieg", `${t.htLeadWon} von ${t.htLead}`],
      t.forBy && ["Tore / Gegentore ab 80.", `${t.lateGoals} / ${t.lateConceded}`],
      t.biggestWin && ["Höchster Sieg", `${t.biggestWin.score} gegen ${esc(t.biggestWin.opp)}`],
      t.biggestLoss && ["Höchste Niederlage", `${t.biggestLoss.score} gegen ${esc(t.biggestLoss.opp)}`]])}
    ${t.forBy ? `<h2>Tore nach Spielminute</h2>${bucketChart(t.forBy, t.againstBy, der.buckets)}` : ""}
    ${scorers.length ? `<h2>Torschützen</h2>${kv(scorers.map((p) => [esc(p.name), `${p.goals}${p.pens ? ` (${p.pens} Elfm.)` : ""}`]))}` : ""}
    ${s ? `<h2>Mögliche Endplatzierung</h2><div class="posdist">${s.posDist.map((v, i) => `<div title="Platz ${i + 1}: ${v}%"><div style="height:${Math.min(100, v * 1.6)}%"></div><span>${i + 1}</span></div>`).join("")}</div>` : ""}
    ${x ? `<h2>xG</h2>${kv([["xG / xGA", `${fix(x.xg, 1)} / ${fix(x.xga, 1)}`], ["xPts", fix(x.xpts, 1)]])}` : ""}
    <h2>Alle Spiele</h2><div class="card">${t.results.slice().reverse().map((r) => `<div class="row small" style="padding:4px 0"><span class="form"><i class="${r.res}">${{ W: "S", D: "U", L: "N" }[r.res]}</i></span>
      <span class="muted" style="width:28px">${r.md ?? ""}.</span><span class="grow ellipsis">${r.ha === "h" ? "vs" : "@"} ${esc(r.opp)}</span><b>${r.gf}:${r.ga}</b></div>`).join("")}</div>`);
}

const SCORER_COLS = [["goals", "Tore"], ["npg", "o. Elfm."], ["winners", "Siegtore"], ["equalizers", "Ausgl."], ["first", "1. Tor"], ["h2", "2. HZ"], ["late", "ab 80."], ["braces", "Doppelp."], ["scoredIn", "Spiele m. Tor"]];

async function viewScorersOwn(der) {
  const key = state.sSort || "goals";
  const q = state.pSearch.toLowerCase();
  const list = der.scorers.filter((p) => (!state.pTeam || p.team === state.pTeam) && (!q || p.name.toLowerCase().includes(q)))
    .sort((a, b) => b[key] - a[key] || b.goals - a.goals).slice(0, 120);
  const teams = [...new Set(der.scorers.map((p) => p.team))].sort();
  return `<div class="controls">
      <select data-pteam><option value="">Alle Teams</option>${teams.map((t) => `<option ${t === state.pTeam ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
      <input type="search" placeholder="Spieler suchen" value="${esc(state.pSearch)}" data-psearch></div>
    <p class="muted small">Tippe auf eine Spalte zum Sortieren. Siegtor: der Treffer, der den Sieg entschieden hat. Ausgl.: Tore zum Ausgleich.</p>
    <div class="tbl-wrap"><table><thead><tr><th>Spieler</th>${SCORER_COLS.map(([k, l]) => `<th class="sortable ${k === key ? "sorted" : ""}" data-ssort="${k}">${l}</th>`).join("")}</tr></thead><tbody>
    ${list.map((p) => `<tr><td><div class="ellipsis" style="max-width:150px">${esc(p.name)}</div><div class="muted small ellipsis" style="max-width:150px">${esc(p.team)}</div></td>${SCORER_COLS.map(([k]) => `<td>${k === key ? `<b>${p[k]}</b>` : p[k]}</td>`).join("")}</tr>`).join("")}
    </tbody></table></div>`;
}

// --------------------------------------------------------------- Mehr
async function viewMehr() {
  const status = await load("status.json");
  const src = Object.entries(status?.sources || {}).map(([k, v]) => `<div class="row small" style="margin:4px 0"><span>${v.ok ? "🟢" : "🔴"}</span><span class="grow">${esc(k)}</span>
      <span class="muted">${v.ok ? new Date(v.updated).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : esc(v.error || "Fehler")}</span></div>`).join("");
  return `<h2>Datenstand</h2><div class="card">${src || `<span class="muted">Noch keine Daten geladen.</span>`}</div>
    <h2>Als App installieren</h2>
    <div class="card small">iPhone: In Safari auf Teilen tippen, dann „Zum Home-Bildschirm“.<br>Android: In Chrome im Menü „App installieren“ wählen.</div>
    <p class="muted small" style="text-align:center">Daten: OpenLigaDB, football-data.org</p>`;
}

const empty = (t) => `<div class="empty">${esc(t)}</div>`;

// --------------------------------------------------------------- render
const VIEWS = { spiele: viewSpiele, tabelle: viewTabelle, spieler: viewSpieler, teams: viewTeams, mehr: viewMehr };

async function render() {
  $("#leagues").innerHTML = LEAGUES.map((l) => `<button class="chip ${l.id === state.league ? "active" : ""}" data-league="${l.id}">${l.name}</button>`).join("");
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab));
  const view = $("#view");
  const html = await VIEWS[state.tab]();
  view.innerHTML = html;
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("button, th[data-ssort], [data-toggle], [data-player], [data-team], [data-close], [data-pick]");
  if (!t) { if (e.target.id === "sheet") closeSheet(); return; }
  const d = t.dataset;
  if (d.league) { state.league = d.league; state.md = null; state.picks = []; state.pTeam = ""; localStorage.setItem("league", d.league); render(); }
  else if (d.tab) { state.tab = d.tab; localStorage.setItem("tab", d.tab); render(); window.scrollTo(0, 0); }
  else if (d.md) { state.md += Number(d.md); render(); }
  else if (d.tsub) { state.teamSub = d.tsub; render(); }
  else if (d.ssort) { state.sSort = d.ssort; render(); }
  else if (d.tmode) { state.tableMode = d.tmode; render(); }
  else if (d.p90) { state.pPer90 = d.p90 === "1"; render(); }
  else if (d.pick) {
    e.stopPropagation();
    const i = state.picks.indexOf(d.pick);
    if (i >= 0) state.picks.splice(i, 1); else state.picks = [...state.picks.slice(-1), d.pick];
    render();
  }
  else if (d.compare !== undefined) compareSheet();
  else if (d.clearpicks !== undefined) { state.picks = []; closeSheet(); render(); }
  else if (d.close !== undefined) closeSheet();
  else if (d.player) playerSheet(d.player);
  else if (d.team) teamSheet(d.team);
  else if (d.toggle !== undefined) t.classList.toggle("open");
});

document.addEventListener("change", (e) => {
  const d = e.target.dataset;
  if (d.pmetric !== undefined) state.pMetric = e.target.value;
  else if (d.pteam !== undefined) state.pTeam = e.target.value;
  else if (d.pmin !== undefined) state.pMinMin = Number(e.target.value);
  else return;
  render();
});

let searchTimer;
document.addEventListener("input", (e) => {
  if (e.target.dataset.psearch === undefined) return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    state.pSearch = e.target.value;
    await render();
    const s = $("[data-psearch]");
    if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  }, 250);
});

// Live-Spiele: alle 60 s neu laden, solange die App offen ist
setInterval(() => {
  if (document.hidden || state.tab !== "spiele") return;
  delete cache[`${state.league}/matches.json`];
  render();
}, 60000);

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
render();
