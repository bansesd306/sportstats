"use strict";

/* ================================================================ Grundlagen */
const LEAGUES = [
  // Startplätze für die Saison 2027/28 (Grundverteilung, ohne Zusatzplätze). cup = Pokal mit Europa-League-Platz.
  { id: "bl1", name: "Bundesliga", cc: "GER", country: "Deutschland", cup: "DFB-Pokal", zones: { cl: 4, el: 5, ecl: 6, playoff: 16, rel: 17 }, games: 34 },
  { id: "pl", name: "Premier League", cc: "ENG", country: "England", cup: "FA Cup", cup2: "Ligapokal (Conference League)", zones: { cl: 4, el: 5, ecl: 6, rel: 18 }, games: 38 },
  { id: "laliga", name: "La Liga", cc: "ESP", country: "Spanien", cup: "Copa del Rey", zones: { cl: 4, el: 5, ecl: 6, rel: 18 }, games: 38 },
  { id: "seriea", name: "Serie A", cc: "ITA", country: "Italien", cup: "Coppa Italia", zones: { cl: 4, el: 5, ecl: 6, rel: 18 }, games: 38 },
  { id: "ligue1", name: "Ligue 1", cc: "FRA", country: "Frankreich", cup: "Coupe de France", zones: { cl: 4, el: 5, ecl: 6, playoff: 16, rel: 17 }, games: 34 },
];
// Pokalwettbewerbe: eigene Daten unter data/<id>/ (gleiches Format wie die Ligen, md = Runde)
const CUPS = [
  { id: "ucl", name: "Champions League", short: "CL", isCup: true, uefa: true },
  { id: "uel", name: "Europa League", short: "EL", isCup: true, uefa: true },
  { id: "uecl", name: "Conference League", short: "ECL", isCup: true, uefa: true },
  { id: "dfb", name: "DFB-Pokal", short: "Pokal", isCup: true, flag: "🇩🇪" },
];
const FLAGS = { bl1: "🇩🇪", pl: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", laliga: "🇪🇸", seriea: "🇮🇹", ligue1: "🇫🇷", dfb: "🇩🇪" };
let COMP_LOGOS = {};
const COMPS = [...LEAGUES, ...CUPS];
const isCup = () => !!league().isCup;
const TABS = [
  ["spiele", "Spiele", '<path d="M8 3v3M16 3v3M3.5 9h17M5 5h14a1.5 1.5 0 0 1 1.5 1.5v12A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-12A1.5 1.5 0 0 1 5 5z"/>'],
  ["tabelle", "Tabelle", '<path d="M4 5h16M4 10h16M4 15h16M4 20h10"/>'],
  ["stats", "Statistiken", '<path d="M5 20V11M12 20V4M19 20v-6"/>'],
  ["prognose", "Prognosen", '<path d="M3 17l5-5 4 4 8-9M15 7h5v5"/>'],
  ["news", "News", '<path d="M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5M8 16h3"/>'],
  ["mehr", "Mehr", '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>'],
];
const icon = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;

const S = {
  lg: localStorage.getItem("lg") || "bl1",
  md: {}, tblMode: "gesamt", formN: 5, statCat: "g", statCatT: "xg", statP90: false, statMin: 300, statPos: "", statTeam: "", statKind: "uebersicht",
  teamTab: "uebersicht", preTab: "uebersicht", teamStatGroup: "angriff", playerP90: false, cmpWorld: false, cmpPos: "role", tblView: localStorage.getItem("tblView") === "erweitert" ? "erweitert" : "normal", matchTab: "info", picks: [], search: "", progTab: "spieltag",
};
const cache = {};
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const f1 = (n) => (n == null || isNaN(n) ? "–" : (+n).toFixed(1));
const f2 = (n) => (n == null || isNaN(n) ? "–" : (+n).toFixed(2));
const int = (n) => (n == null || isNaN(n) ? "–" : Math.round(n).toLocaleString("de-DE"));
const pctf = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "–");
const sign = (n, d = 1) => (n == null || isNaN(n) ? "–" : (n > 0 ? "+" : "") + (+n).toFixed(d));
const league = () => COMPS.find((l) => l.id === S.lg) || LEAGUES[0];

async function load(path, fresh = false) {
  if (!fresh && cache[path]) return cache[path];
  try {
    const r = await fetch(`data/${path}`, { cache: "no-cache" });
    if (!r.ok) throw 0;
    const d = await r.json();
    if (/^\w+\/fotmob\.json$/.test(path)) await refineFm(path.split("/")[0], d);
    return (cache[path] = d);
  } catch { return null; }
}
// FotMob liefert pro-90-Werte nur auf eine Nachkommastelle gerundet (viele Gleichstände).
// Wo die Zusatzzahl die Saisonsumme ist, rechnen wir genau nach: Summe / Minuten × 90 (Spieler) bzw. Summe / Spiele (Teams).
const FM_COUNT_P = ["int90", "clear90", "blocks90", "boxTouches90", "saves90", "conceded90"];
const FM_COUNT_T = ["int", "clear", "saves"];
async function refineFm(lg, fm) {
  if (!fm) return;
  const [pl, ts] = await Promise.all([load(`${lg}/players.json`), load(`${lg}/teamstats.json`)]);
  const min = Object.fromEntries((pl || []).map((p) => [p.id, p.min]));
  for (const [id, x] of Object.entries(fm.players || {})) {
    const m = min[id];
    if (!m) continue;
    for (const k of FM_COUNT_P) { const v = x[k]; if (v && typeof v[1] === "number" && Math.abs((v[1] / m) * 90 - v[0]) < 0.11) v[0] = (v[1] / m) * 90; }
  }
  for (const [id, x] of Object.entries(fm.teams || {})) {
    const g = ts?.[id]?.games;
    if (!g) continue;
    for (const k of FM_COUNT_T) { const v = x[k]; if (v && typeof v[1] === "number" && Math.abs(v[1] / g - v[0]) < 0.11) v[0] = v[1] / g; }
  }
}
const _merged = new WeakSet();
// Opta-Werte (FotMob) als eigene Felder am Spieler: [Feld, FotMob-Kürzel, Index (0 = Wert, 1 = Zusatz)]
const OPTA_FIELDS = [["o_rating", "rating", 0], ["o_drib", "dribbles90", 0], ["o_dribPct", "dribbles90", 1], ["o_bcc", "bcc", 0], ["o_bcm", "bcm", 0], ["o_chances", "chances", 0],
  ["o_int", "int90", 0], ["o_clear", "clear90", 0], ["o_block", "blocks90", 0], ["o_possWonAtt", "possWonAtt90", 0], ["o_boxT", "boxTouches90", 0], ["o_accPass", "accPass90", 0], ["o_passPct", "accPass90", 1],
  ["o_long", "longBalls90", 0], ["o_longPct", "longBalls90", 1], ["o_xgot", "xgot", 0], ["o_saves", "saves90", 0], ["o_penWon", "penWon", 0], ["o_penConc", "penConc", 0]];
const DFL_KEYS = ["dist", "sprints", "intRuns", "speed", "duelsWon", "duelPct", "aerialWon", "ballActions", "passPct", "crosses"];
const L = (f) => LL(S.lg, f);
const LL = async (lg, f) => {
  const d = await load(`${lg}/${f}`);
  if (d && (f === "players.json" || f === "squads.json") && !_merged.has(d)) {
    _merged.add(d);
    const dfl = await load(`${lg}/dfl.json`);
    if (dfl) {
      const add = (p) => { const x = dfl[p.id]; if (!x) return; DFL_KEYS.forEach((k) => { if (x[k] != null) p[k] = x[k]; }); if (x.games != null) p.dflGames = x.games; if (x.img) p.dimg = x.img; };
      if (Array.isArray(d)) d.forEach(add); else Object.values(d).forEach((arr) => (arr || []).forEach(add));
    }
    // Marktwert, starker Fuß und Größe von StatsHub (täglich nachgeladen) gehen vor dem Transfermarkt-Stand vom Juni
    const mvx = await load(`${lg}/mvx.json`);
    if (mvx) {
      const addM = (p) => { const x = mvx[p.id]; if (!x) return; if (x.mv) { p.mv = x.mv; p.mvAt = x.at; } if (x.foot) p.foot = x.foot; if (x.h && !p.height) p.height = x.h; };
      if (Array.isArray(d)) d.forEach(addM); else Object.values(d).forEach((arr) => (arr || []).forEach(addM));
    }
    const fm = await load(`${lg}/fotmob.json`);
    if (fm?.players) {
      const addO = (p) => { const x = fm.players[p.id]; if (!x) return; for (const [k, src, i] of OPTA_FIELDS) if (x[src]?.[i] != null) p[k] = x[src][i]; };
      if (Array.isArray(d)) d.forEach(addO); else Object.values(d).forEach((arr) => (arr || []).forEach(addO));
    }
    const sofa = await load(`${lg}/sofascore.json`);
    if (sofa?.players) {
      const addS = (p) => { const x = sofa.players[p.id]; if (!x) return; for (const [k, v] of Object.entries(x)) if (["tackles", "dribbles", "interceptions", "clearances", "blocks", "errors", "runsOut"].includes(k)) p["sf_" + k] = v; };
      if (Array.isArray(d)) d.forEach(addS); else Object.values(d).forEach((arr) => (arr || []).forEach(addS));
    }
    // Spielerrollen (roles.json, aus den Aufstellungen abgeleitet)
    const roles = await load(`${lg}/roles.json`);
    if (roles) {
      const addR = (p) => { const x = roles[p.id]; if (x) { p.role = x.r; if (x.alt) p.role2 = x.alt; } };
      if (Array.isArray(d)) d.forEach(addR); else Object.values(d).forEach((arr) => (arr || []).forEach(addR));
    }
    // StatsHub (tägliche Bestenlisten): Tacklings überall, Zweikämpfe/Kopfballduelle dort, wo keine DFL-Werte da sind
    const sh = await load(`${lg}/statshub.json`);
    if (sh?.players) {
      const addS = (p) => {
        const x = sh.players[p.id]; if (!x) return;
        if (x.tackles) p.s_tackles = x.tackles[0];
        if (lg !== "bl1") { if (x.duelsWon && p.duelsWon == null) p.duelsWon = x.duelsWon[0]; if (x.aerialsWon && p.aerialWon == null) p.aerialWon = x.aerialsWon[0]; }
      };
      if (Array.isArray(d)) d.forEach(addS); else Object.values(d).forEach((arr) => (arr || []).forEach(addS));
    }
  }
  return d;
};

async function base() {
  const [teams, mjson, table] = await Promise.all([L("teams.json"), L("matches.json"), L("table.json")]);
  const byName = {};
  for (const t of Object.values(teams || {})) byName[t.name] = t;
  return { teams: teams || {}, byName, matches: mjson?.matches || [], curMd: mjson?.currentMatchday, table: table || [] };
}

const crest = (t, cls = "") => (t?.logoDark || t?.logo ? `<img class="crest ${cls}" loading="lazy" src="${esc(t.logoDark || t.logo)}" alt="">` : `<span class="crest ${cls}"></span>`);
function photo(p, cls = "") {
  const ini = esc((p?.name || "?").split(" ").map((x) => x[0]).slice(0, 2).join(""));
  const src = p?.dimg || p?.img;
  if (!src) return `<span class="photo ${cls}">${ini}</span>`;
  if (p.dimg) return `<img class="photo ${cls} cut" loading="lazy" referrerpolicy="no-referrer" src="${esc(src)}" alt="" onerror="this.outerHTML='<span class=&quot;photo ${cls}&quot;>${ini}</span>'">`;
  // Transfermarkt-Porträts sind schmaler als der Kreis: Foto ganz zeigen, die Seiten mit demselben Foto weichgezeichnet füllen
  return `<span class="photo pw ${cls}" style="--ph:url('${esc(src)}')"><img loading="lazy" referrerpolicy="no-referrer" src="${esc(src)}" alt="" onerror="this.parentNode.outerHTML='<span class=&quot;photo ${cls}&quot;>${ini}</span>'"></span>`;
}
const mvFmt = (v) => (!v ? "–" : v >= 1e6 ? (v / 1e6).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " Mio. €" : Math.round(v / 1e3) + " Tsd. €");
const dt = (iso, o) => new Date(iso).toLocaleString("de-DE", o);
const timeStr = (m) => (m.timeValid === false ? "offen" : dt(m.kickoff, { hour: "2-digit", minute: "2-digit" }));
const dayStr = (m) => dt(m.kickoff, { weekday: "long", day: "numeric", month: "long" });
// Lesbare Schriftfarbe auf einer Hintergrundfarbe (#rgb oder #rrggbb)
function txtOn(c) {
  const m = String(c || "").match(/^#?([0-9a-f]{6}|[0-9a-f]{3})/i);
  if (!m) return "#fff";
  let h = m[1]; if (h.length === 3) h = h.split("").map((x) => x + x).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.35 ? "#08110d" : "#fff";
}
const go = (h) => { location.hash = h; };
const POS_DE = { G: "Torwart", D: "Abwehr", M: "Mittelfeld", F: "Sturm" };
const ROLE_DE = { TW: "Torwart", IV: "Innenverteidiger", AV: "Außenverteidiger", DM: "Defensives Mittelfeld", ZM: "Zentrales Mittelfeld", OM: "Offensives Mittelfeld", FL: "Flügelspieler", ST: "Stürmer" };
const ROLE_PL = { TW: "Torhüter", IV: "Innenverteidiger", AV: "Außenverteidiger", DM: "defensive Mittelfeldspieler", ZM: "zentrale Mittelfeldspieler", OM: "offensive Mittelfeldspieler", FL: "Flügelspieler", ST: "Stürmer" };
const POSNAME_DE = { Goalkeeper: "Torwart", Defender: "Verteidiger", Midfielder: "Mittelfeldspieler", Forward: "Stürmer" };
const posGroup = (p) => (p === "G" || p === "GK" ? "G" : /^(D|CD|LB|RB|CB|LWB|RWB)/.test(p || "") ? "D" : /^(F|CF|ST|LW|RW|S)/.test(p || "") ? "F" : p ? "M" : "?");

/* ================================================================ Router */
function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] && COMPS.some((l) => l.id === parts[0])) {
    if (S.lg !== parts[0]) { S.lg = parts[0]; localStorage.setItem("lg", S.lg); }
    parts.shift();
  }
  return { view: parts[0] || "spiele", arg: parts[1] };
}
const DETAIL = new Set(["spiel", "team", "spieler", "vergleich", "rang"]);

let renderSeq = 0;
// Dateien, die fast jede Seite braucht, im Leerlauf vorladen, damit das nächste Antippen sofort geht
function prefetch() {
  const files = ["players.json", "squads.json", "teamstats.json", "derived.json", "fotmob.json", "statshub.json", "forecast.json", "clubs.json", "playerlogs.json", ...(S.lg === "bl1" ? ["dfl.json", "dflm.json"] : [])];
  const run = () => { const f = files.shift(); if (!f) return; LL(S.lg, f).finally(() => (window.requestIdleCallback || setTimeout)(run)); };
  (window.requestIdleCallback || setTimeout)(run);
}
// Knopf für einen Wettbewerb: Wettbewerbszeichen (falls geladen), Länderflagge, Name
const lgBtn = (l) => `<button class="lg ${l.id === S.lg ? "on" : ""}" data-lg="${l.id}">${COMP_LOGOS[l.id] ? `<img class="cl" src="${esc(COMP_LOGOS[l.id])}" alt="" onerror="this.remove()">` : ""}${FLAGS[l.id] ? `<span class="fl">${FLAGS[l.id]}</span>` : ""}${l.name}</button>`;

async function render() {
  if (!COMP_LOGOS._loaded) COMP_LOGOS = { ...((await load("cups/comps.json")) || {}), _loaded: 1 };
  const { view, arg } = route();
  const detail = DETAIL.has(view);
  const tab = detail ? sessionStorage.getItem("tab") || "spiele" : view;
  if (!detail) sessionStorage.setItem("tab", view);
  $("#tabbar").innerHTML = TABS.map(([k, l, p]) => `<button class="${k === tab ? "on" : ""}" data-go="#/${S.lg}/${k}">${icon(p)}${l}</button>`).join("");
  $("#top").innerHTML = detail
    ? `<div class="top-row"><button class="back" data-back>${icon('<path d="M15 18l-6-6 6-6"/>')}</button><div class="top-title" id="ttl"></div></div>`
    : `<div class="top-row"><div class="brand"><svg class="logo"><use href="#ball"/></svg><span>Stat<b>z</b></span></div><a class="getdata" href="import.html">${icon('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>')}Daten holen</a></div>
       <nav class="leagues intl">${CUPS.filter((l) => l.uefa).map(lgBtn).join("")}</nav>
       <nav class="leagues">${["bl1", "dfb", "pl", "laliga", "seriea", "ligue1"].map((id) => lgBtn(COMPS.find((l) => l.id === id))).join("")}</nav>`;
  const v = $("#view");
  if (!v.innerHTML) v.innerHTML = `<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>`;
  const cupBlocked = isCup() && ["stats", "prognose", "news", "team", "rang", "vergleich", "spieler"].includes(view);
  const fn = cupBlocked ? vCupNoData : { spiele: vSpiele, spiel: vSpiel, tabelle: vTabelle, team: vTeam, spieler: vSpieler, stats: vStats, prognose: vPrognose, news: vNews, mehr: vMehr, vergleich: vVergleich, rang: vRang }[view] || vSpiele;
  const oldSc = $(".mdbar .scroller"), keep = oldSc && v.dataset.view === view ? oldSc.scrollLeft : null;
  const segKeep = v.dataset.view === view ? [...document.querySelectorAll(".seg, .leagues")].map((x) => x.scrollLeft) : [];
  // Ladebalken oben, falls das Laden spürbar dauert (erstes Öffnen einer Datei übers Handynetz)
  const seq = ++renderSeq, slow = setTimeout(() => { if (seq === renderSeq) document.body.classList.add("busy"); }, 120);
  let html;
  try { html = await fn(arg); } finally { clearTimeout(slow); if (seq === renderSeq) document.body.classList.remove("busy"); }
  if (seq !== renderSeq) return; // inzwischen woanders hingetippt
  hideTip();
  v.innerHTML = html; v.dataset.view = view;
  markTips(v);
  if (view === "rang") { const me = $(".rkrow.me"); if (me) me.scrollIntoView({ block: "center" }); }
  document.querySelectorAll(".seg, .leagues").forEach((x, i) => {
    if (segKeep[i] != null) x.scrollLeft = segKeep[i];
    const on = x.querySelector(".on");
    if (on) { const l = on.offsetLeft - x.offsetLeft, r = l + on.offsetWidth; if (l < x.scrollLeft) x.scrollLeft = l - 14; else if (r > x.scrollLeft + x.clientWidth) x.scrollLeft = r - x.clientWidth + 14; }
  });
  const sc = $(".mdbar .scroller"), on = $(".md.on");
  if (sc && on) {
    if (keep != null) sc.scrollLeft = keep; else sc.scrollLeft = on.offsetLeft - sc.offsetLeft - sc.clientWidth / 2 + on.offsetWidth / 2;
    const l = on.offsetLeft - sc.offsetLeft, rgt = l + on.offsetWidth;
    if (l < sc.scrollLeft) sc.scrollLeft = l - 6; else if (rgt > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = rgt - sc.clientWidth + 6;
  }
}
let _pref = "";
const _render = render;
render = async (...a) => { await _render(...a); if (_pref !== S.lg) { _pref = S.lg; prefetch(); } };
const setTitle = (t) => { const e = $("#ttl"); if (e) e.innerHTML = t; };

/* ================================================================ Spiele */
function matchCard(m, teams) {
  const h = teams[m.hid] || { name: m.home }, a = teams[m.aid] || { name: m.away };
  const live = m.state === "in";
  let mid;
  if (m.state === "pre") mid = `<div class="kick">${timeStr(m)}</div>${m.timeValid === false ? `<div class="sub">Termin offen</div>` : ""}`;
  else mid = `<div class="score ${live ? "live" : ""}">${m.hg ?? "–"}:${m.ag ?? "–"}</div>
      <div class="sub">${live ? `<span class="badge live">● ${esc(m.clock || "Live")}</span>` : m.pens ? `i. E. ${m.pens[0]}:${m.pens[1]}` : m.aet ? "n. V." : m.xg?.[0] != null ? `xG ${f1(m.xg[0])}:${f1(m.xg[1])}` : esc(m.statusText || "")}</div>`;
  const lost = (tid) => (m.tie?.winner ? (m.leg === 2 || m.tie.done) && m.tie.winner !== tid : m.winner ? m.winner !== tid : null);
  let hl = m.finished && m.hg < m.ag, al = m.finished && m.ag < m.hg;
  if (m.finished && (m.winner || m.tie?.winner) && (m.pens || m.leg === 2)) { hl = !!lost(m.hid); al = !!lost(m.aid); }
  const red = (n) => (n ? `<span class="redcard"></span>`.repeat(Math.min(n, 3)) : "");
  const tieLine = m.tie && m.leg === 2 && m.tie.agg ? `<div class="tieline">Gesamt ${m.hid === m.tie.a ? m.tie.agg[0] : m.tie.agg[1]}:${m.hid === m.tie.a ? m.tie.agg[1] : m.tie.agg[0]}${m.tie.winner ? ` · weiter: ${esc((teams[m.tie.winner] || {}).short || "")}` : ""}</div>` : m.tie && m.leg ? `<div class="tieline">${m.leg}. Spiel${m.leg === 1 ? " (Hinspiel)" : ""}</div>` : "";
  return `<a class="card match tap ${tieLine ? "hastie" : ""}" href="#/${S.lg}/spiel/${m.id}">
    <div class="nm hm"><span class="${hl ? "loser" : ""}">${esc(h.short || h.name)}</span>${red(m.reds?.[0])}</div>
    <div class="cr">${crest(h)}</div>
    <div class="mid">${mid}</div>
    <div class="cr">${crest(a)}</div>
    <div class="nm a">${red(m.reds?.[1])}<span class="${al ? "loser" : ""}">${esc(a.short || a.name)}</span></div>${tieLine}</a>`;
}

const FAV = new Set(JSON.parse(localStorage.getItem("fav") || "[]"));
const isFav = (id) => FAV.has(`${S.lg}:${id}`);
async function vSpiele() {
  if (isCup()) return vSpieleCup();
  const { teams, matches, curMd } = await base();
  if (!matches.length) return `<div class="empty">Noch keine Spiele geladen. Der Datenjob läuft gleich wieder.</div>`;
  const mds = [...new Set(matches.map((m) => m.md))].sort((a, b) => a - b);
  let md = S.md[S.lg] ?? curMd ?? mds[0];
  if (!mds.includes(md)) md = mds[0];
  S.md[S.lg] = md;
  const list = matches.filter((m) => m.md === md).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  let last = "", out = "";
  const favs = list.filter((m) => isFav(m.hid) || isFav(m.aid));
  if (favs.length) out += `<div class="dayhead">★ Meine Vereine</div>${favs.map((m) => matchCard(m, teams)).join("")}`;
  for (const m of list) {
    const d = m.timeValid === false && m.state === "pre" ? "Termin noch offen" : dayStr(m);
    if (d !== last) { out += `<div class="dayhead">${esc(d)}</div>`; last = d; }
    out += matchCard(m, teams);
  }
  if (favs.length) out = out.replace(/<div class="dayhead">(?!★)/, '<div class="dayhead">Alle Spiele · ');
  const i = mds.indexOf(md);
  return `<div class="mdbar">
      <button class="arrow" data-md="${mds[Math.max(0, i - 1)]}">‹</button>
      <div class="scroller">${mds.map((x) => `<button class="md ${x === md ? "on" : ""} ${x === curMd ? "cur" : ""}" data-md="${x}">${x}</button>`).join("")}</div>
      <button class="arrow" data-md="${mds[Math.min(mds.length - 1, i + 1)]}">›</button></div>
    <div class="h">${md}. Spieltag<span class="grow"></span>${md === curMd ? `<span class="badge live">aktuell</span>` : ""}</div>${out}
    <p class="note">Tippe auf ein Spiel für Statistiken, Schusskarte, xG-Verlauf und Aufstellungen. Spieltage werden aus der Reihenfolge der Spiele berechnet, Nachholspiele können deshalb verschoben erscheinen.</p>`;
}

/* ================================================================ Spielseite */
const STAT_ROWS = [
  ["xg", "Expected Goals (xG)", 2], ["xgot", "xGOT (aufs Tor)", 2], ["possessionPct", "Ballbesitz", "%"], ["totalShots", "Schüsse"], ["shotsOnTarget", "Schüsse aufs Tor"],
  ["blockedShots", "Geblockte Schüsse"], ["wonCorners", "Ecken"], ["totalPasses", "Pässe"], ["passPct", "Passquote", "%"], ["totalCrosses", "Flanken"],
  ["crossPct", "Flankenquote", "%"], ["totalLongBalls", "Lange Bälle"], ["totalTackles", "Tacklings"], ["tacklePct", "Erfolgreiche Tacklings", "%"],
  ["interceptions", "Abgefangene Bälle"], ["totalClearance", "Klärungen"], ["saves", "Paraden"], ["foulsCommitted", "Fouls"], ["offsides", "Abseits"],
  ["yellowCards", "Gelbe Karten"], ["redCards", "Rote Karten"],
];
function enrichStats(s) {
  if (!s) return {};
  return { ...s, passPct: s.totalPasses ? (s.accuratePasses / s.totalPasses) * 100 : null, crossPct: s.totalCrosses ? (s.accurateCrosses / s.totalCrosses) * 100 : null,
    tacklePct: s.totalTackles ? (s.effectiveTackles / s.totalTackles) * 100 : null };
}
function statRow(label, a, b, fmt, lowerBetter, colors) {
  if (a == null && b == null) return "";
  const A = +a || 0, B = +b || 0, tot = A + B || 1;
  const disp = (v) => (v == null ? "–" : fmt === "%" ? Math.round(v) + "%" : fmt === 2 ? f2(v) : fmt === 1 ? f1(v) : int(v));
  const better = lowerBetter ? (A < B ? 0 : A > B ? 1 : -1) : A > B ? 0 : A < B ? 1 : -1;
  const wa = fmt === "%" ? A : (A / tot) * 100, wb = fmt === "%" ? B : (B / tot) * 100;
  return `<div class="statrow" style="--hc:${colors[0]};--ac:${colors[1]}"><div class="lbl"><b class="${better === 0 ? "hi" : ""}">${disp(a)}</b><span>${label}</span><b class="${better === 1 ? "hi" : ""}">${disp(b)}</b></div>
    <div class="dbar"><div><i style="width:${Math.min(100, wa)}%"></i></div><div><i style="width:${Math.min(100, wb)}%"></i></div></div></div>`;
}
function teamColors(h, a) {
  const ok = (c) => c && !/^#(000000|ffffff|fff|000|334455)$/i.test(c);
  let c1 = ok(h?.color) ? h.color : "#5ab0ff", c2 = ok(a?.color) ? a.color : "#ff9f5a";
  if (c1.toLowerCase() === c2.toLowerCase()) c2 = ok(a?.alt) && a.alt.toLowerCase() !== c1.toLowerCase() ? a.alt : "#ff9f5a";
  return [c1, c2];
}
function pitchSvg(shots, colors, opts = {}) {
  // Halbes Feld: x 50..100 (Tor oben), y 0..100
  const W = 340, H = 250, sx = (y) => 20 + (y / 100) * (W - 40), sy = (x) => 14 + ((100 - x) / 50) * (H - 20);
  const lines = `<rect x="20" y="14" width="${W - 40}" height="${H - 20}" fill="none" stroke="#ffffff30"/>
    <rect x="${sx(21.1)}" y="14" width="${sx(78.9) - sx(21.1)}" height="${sy(84.3) - 14}" fill="none" stroke="#ffffff30"/>
    <rect x="${sx(36.8)}" y="14" width="${sx(63.2) - sx(36.8)}" height="${sy(94.8) - 14}" fill="none" stroke="#ffffff30"/>
    <rect x="${sx(44.6)}" y="8" width="${sx(55.4) - sx(44.6)}" height="6" fill="#ffffff40"/>
    <circle cx="${sx(50)}" cy="${sy(89.5)}" r="2" fill="#ffffff40"/>
    <path d="M ${sx(50) - 52} ${H - 6} A 52 52 0 0 1 ${sx(50) + 52} ${H - 6}" fill="none" stroke="#ffffff30"/>`;
  const col = { g: "#36e2a0", s: "#5ab0ff", o: "#8696a5", b: "#ffc857", p: "#ff9f5a" };
  const dots = shots.filter((s) => s[0] != null && s[0] >= 50).map((s) => {
    const [x, y, xg, res] = s;
    const r = 4 + Math.sqrt(xg) * 16;
    const c = opts.byTeam ? colors[s[5]] : col[res] || "#8696a5";
    return `<circle cx="${sx(y)}" cy="${sy(x)}" r="${r}" fill="${c}" fill-opacity="${res === "g" ? 0.95 : 0.45}" stroke="${res === "g" ? "#fff" : c}" stroke-width="${res === "g" ? 1.5 : 1}"/>`;
  }).join("");
  return `<svg class="pitch" viewBox="0 0 ${W} ${H}" style="background:linear-gradient(#123426,#0e2a1d)">${lines}${dots}</svg>`;
}

async function vSpiel(id) {
  const { teams, matches } = await base();
  const m = matches.find((x) => x.id === id);
  if (!m) return `<div class="empty">Spiel nicht gefunden.</div>`;
  const det = m.state !== "pre" ? await L(`m/${id}.json`) : null;
  const dm = S.lg === "bl1" ? (await L("dflm.json"))?.[id] : null;
  const h = teams[m.hid] || { name: m.home }, a = teams[m.aid] || { name: m.away };
  const colors = teamColors(h, a);
  setTitle(`${esc(h.short || h.name)} – ${esc(a.short || a.name)}`);
  const goals = det?.events?.filter((e) => e.t === "goal") || [];
  const sc = (side) => goals.filter((g) => g.side === side).map((g) => `${esc(g.player?.split(" ").slice(-1)[0] || "?")} ${g.min}'${g.pen ? " (E)" : ""}${g.og ? " (ET)" : ""}`).join("<br>");
  const scoreTxt = m.state === "pre" ? `<div class="kick" style="font-size:22px">${timeStr(m)}</div>` : `<div class="big ${m.state === "in" ? "pos" : ""}">${m.hg}:${m.ag}</div>`;
  const hero = `<div class="hero" style="--c1:${colors[0]}40;--c2:${colors[1]}40">
    <div class="teams">
      <a href="${teamHref(h, m.hid)}">${crest(h, "lg2")}<div class="tn">${esc(h.short || h.name)}</div></a>
      <div>${scoreTxt}<div class="sub">${m.state === "in" ? `<span class="badge live">● ${esc(m.clock || "Live")}</span>` : m.state === "post" ? "Endstand" : m.timeValid === false ? "Termin offen" : dt(m.kickoff, { weekday: "short", day: "numeric", month: "short" })}</div></div>
      <a href="${teamHref(a, m.aid)}">${crest(a, "lg2")}<div class="tn">${esc(a.short || a.name)}</div></a>
    </div>
    ${goals.length ? `<div class="scorers"><div>${sc("home")}</div><div>${sc("away")}</div></div>` : ""}
    ${m.tie?.agg && m.leg === 2 ? `<div class="meta"><b>Gesamt ${m.hid === m.tie.a ? m.tie.agg.join(":") : m.tie.agg.slice().reverse().join(":")}</b>${m.pens ? ` · i. E. ${m.pens.join(":")}` : ""}</div>` : m.pens ? `<div class="meta"><b>i. E. ${m.pens.join(":")}</b></div>` : ""}
    <div class="meta">${isCup() ? `${esc(league().name)} · ${esc(m.round || "")}${m.tie && m.leg ? ` · ${m.leg === 1 ? "Hinspiel" : "Rückspiel"}` : ""}` : `${m.md}. Spieltag`} · ${m.timeValid === false ? "Termin offen" : dt(m.kickoff, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}${det?.venue ? " · " + esc(det.venue) : ""}${det?.attendance ? ` · ${int(det.attendance)} Zuschauer` : ""}</div></div>`;

  if (m.state === "pre" || !det) {
    const sc = await vorberichtSecs(m, h, a, colors, teams, matches, false).catch(() => null);
    const cup = isCup() ? await cupPreview(m, h, a) : "";
    const lu = !isCup() && dm?.lineup ? await dflLineups(dm, h, a, colors, true) : "";
    if (!sc) return hero + cup;
    const ptabs = [["uebersicht", "Übersicht"], ...(lu ? [["aufstellung", "Aufstellungen"]] : []), ["vergleich", "Direkter Vergleich"], ["form", "Form"], ["saison", "Saison"]];
    const pt = ptabs.some(([k]) => k === S.preTab) ? S.preTab : "uebersicht";
    const pseg = `<div class="seg">${ptabs.map(([k, l]) => `<button class="${pt === k ? "on" : ""}" data-vtab="${k}">${l}</button>`).join("")}</div>`;
    const pbody = pt === "aufstellung" ? lu : pt === "vergleich" ? sc.h2h : pt === "form" ? sc.form : pt === "saison" ? sc.saison : cup + sc.prog + sc.facts;
    return hero + pseg + (pbody || `<div class="empty">Noch keine Daten.</div>`);
  }

  const tabs = [["info", "Übersicht"], ["stats", "Statistiken"], ["schuesse", det.noxg ? "Schüsse" : "Schüsse & xG"], ["aufstellung", "Aufstellungen"], ["vergleich", "Direkter Vergleich"]];
  const seg = `<div class="seg">${tabs.map(([k, l]) => `<button class="${S.matchTab === k ? "on" : ""}" data-mtab="${k}">${l}</button>`).join("")}</div>`;
  let body = "";
  const hs = enrichStats(det.stats.home), as = enrichStats(det.stats.away);
  if (S.matchTab === "stats") {
    body = `<div class="card">${STAT_ROWS.map(([k, l, f]) => statRow(l, hs[k], as[k], f, ["foulsCommitted", "yellowCards", "redCards", "offsides"].includes(k), colors)).join("")}</div>
      ${det.noxg ? "" : `<p class="note">xG = Expected Goals aus unserem eigenen Modell: Jeder Schuss bekommt nach Entfernung, Winkel, Kopfball und Freistoß eine Torwahrscheinlichkeit. xG aufs Tor zählt nur Schüsse, die aufs Tor kamen.</p>`}
      ${await dflMatchStats(dm, h, a, colors)}`;
  } else if (S.matchTab === "schuesse" && det.noxg) {
    const goals = det.events.filter((e) => e.t === "goal").sort((x, y) => (x.min || 0) - (y.min || 0));
    const tot = (k) => `${int(hs[k])} : ${int(as[k])}`;
    body = `<div class="card"><b>Für dieses Spiel gibt es keine Schussdaten.</b>
      <p class="note" style="margin:6px 0 0">Die Quelle (ESPN) liefert für ${esc(league().name)} nur die Torschüsse ohne Position. Eine Schusskarte oder xG müsste ich deshalb erfinden, das lasse ich weg. Auch StatsHub hat für den DFB-Pokal kein xG.</p></div>
      ${hs.totalShots != null ? `<div class="h">Schüsse insgesamt</div><div class="card">${[["totalShots", "Schüsse"], ["shotsOnTarget", "Schüsse aufs Tor"], ["blockedShots", "Geblockte Schüsse"]].map(([k, l]) => statRow(l, hs[k], as[k], 0, false, colors)).join("")}</div>` : ""}
      ${goals.length ? `<div class="h">Tore</div><div class="card tight list">${goals.map((g) => `<div class="li">${crest(g.side === "home" ? h : a, "sm")}<span class="dim small" style="width:30px">${g.min ?? ""}'</span><span class="grow ell small">${esc(g.player || "?")}${g.pen ? " · Elfm." : ""}${g.og ? " · Eigentor" : ""}</span></div>`).join("")}</div>` : ""}`;
  } else if (S.matchTab === "schuesse") {
    const shots = det.shots.map((s) => [s.x, s.y, s.xg, s.res[0], s.head, s.side === "home" ? 0 : 1]);
    const list = det.shots.slice().sort((x, y) => (x.min || 0) - (y.min || 0)).map((s) => {
      const t = s.side === "home" ? h : a;
      const res = { goal: "Tor", saved: "gehalten", off: "daneben", blocked: "geblockt", post: "Pfosten" }[s.res];
      return `<div class="li">${crest(t, "sm")}<span class="dim small" style="width:30px">${s.min ?? ""}'</span><span class="grow ell small">${esc(s.name || "?")}${s.head ? " · Kopf" : ""}${s.pen ? " · Elfm." : ""}</span>
        <span class="small ${s.res === "goal" ? "pos" : "muted"}">${res}</span><b class="small num" style="width:40px;text-align:right">${f2(s.xg)}</b></div>`;
    }).join("");
    body = `<div class="card">${pitchSvg(shots, colors, { byTeam: true })}
      <div class="legend"><span><i style="background:${colors[0]}"></i>${esc(h.short)} ${f2(hs.xg)} xG</span><span><i style="background:${colors[1]}"></i>${esc(a.short)} ${f2(as.xg)} xG</span><span>Größe = xG · voll = Tor</span></div></div>
      ${xgFlow(det, colors, h, a)}
      <div class="h">Alle Schüsse</div><div class="card tight list">${list || `<div class="li muted">Keine Schussdaten</div>`}</div>`;
  } else if (S.matchTab === "vergleich") {
    body = await vorbericht(m, h, a, colors, teams, matches, true);
  } else if (S.matchTab === "aufstellung") {
    body = (dm?.lineup ? await dflLineups(dm, h, a, colors, false) : "") + ["home", "away"].map((side) => {
      const t = side === "home" ? h : a, lu = det.lineups[side];
      if (!lu) return "";
      const row = (p) => `<a class="pl tap" href="#/${S.lg}/spieler/${p.id}"><span class="no">${esc(p.no || "")}</span><span class="grow ell">${esc(p.name)}<span class="dim small"> · ${esc(p.pos === "SUB" ? "" : p.pos || "")}</span></span>
        <span class="tags">${p.g ? `<span>⚽${p.g > 1 ? "×" + p.g : ""}</span>` : ""}${p.a ? `<span class="muted">🅰${p.a > 1 ? "×" + p.a : ""}</span>` : ""}${p.yc ? `<span class="yc"></span>` : ""}${p.rc ? `<span class="rc"></span>` : ""}${p.in != null ? `<span class="pos">▲${p.in}'</span>` : ""}${p.out != null && p.start ? `<span class="neg">▼${p.out}'</span>` : ""}${p.sh ? `<span>${p.sh} Sch.</span>` : ""}</span></a>`;
      return `<div class="h">${crest(t, "sm")} ${esc(t.short || t.name)}<span class="grow"></span>${esc(lu.formation || "")}</div>
        <div class="card tight lineup list">${lu.players.filter((p) => p.start).sort((x, y) => (x.fp || 99) - (y.fp || 99)).map(row).join("")}</div>
        <div class="note">Bank</div><div class="card tight lineup list">${lu.players.filter((p) => !p.start).sort((x, y) => (y.min || 0) - (x.min || 0)).map(row).join("")}</div>`;
    }).join("");
  } else {
    const evs = det.events.slice().sort((x, y) => (x.min || 0) - (y.min || 0));
    const evHtml = evs.map((e) => {
      let txt = "";
      if (e.t === "goal") txt = `⚽ <b>${esc(e.player || "")}</b>${e.pen ? " (Elfm.)" : ""}${e.og ? " (Eigentor)" : ""}${e.assist ? `<small>Vorlage: ${esc(e.assist)}</small>` : ""}`;
      else if (e.t === "yc") txt = `<span class="yc"></span> ${esc(e.player || "")}`;
      else if (e.t === "rc" || e.t === "yrc") txt = `<span class="rc"></span> ${esc(e.player || "")}${e.t === "yrc" ? " (Gelb-Rot)" : ""}`;
      else if (e.t === "sub") txt = `<span class="pos">▲</span> ${esc(e.in || "")}<small><span class="neg">▼</span> ${esc(e.out || "")}</small>`;
      return `<div class="tl-ev"><div class="l">${e.side === "home" ? txt : ""}</div><div class="m">${e.min ?? ""}'</div><div class="r">${e.side === "away" ? txt : ""}</div></div>`;
    }).join("");
    body = `<div class="card">${["xg", "possessionPct", "totalShots", "shotsOnTarget", "wonCorners"].map((k) => { const r = STAT_ROWS.find((x) => x[0] === k); return statRow(r[1], hs[k], as[k], r[2], false, colors); }).join("")}</div>
      <div class="h">Spielverlauf</div><div class="card">${evHtml || `<div class="muted small">Keine Ereignisse</div>`}</div>`;
  }
  return hero + seg + body;
}

function xgFlow(det, colors, h, a) {
  const W = 340, H = 130, maxMin = Math.max(90, ...det.shots.map((s) => s.min || 0));
  const series = ["home", "away"].map((side) => {
    let c = 0; const pts = [[0, 0]];
    det.shots.filter((s) => s.side === side).sort((x, y) => (x.min || 0) - (y.min || 0)).forEach((s) => { pts.push([s.min || 0, c]); c += s.xg; pts.push([s.min || 0, c]); });
    pts.push([maxMin, c]); return { pts, total: c };
  });
  const maxY = Math.max(1, ...series.map((s) => s.total));
  const X = (mm) => 10 + (mm / maxMin) * (W - 20), Y = (v) => H - 14 - (v / maxY) * (H - 28);
  const paths = series.map((s, i) => `<polyline fill="none" stroke="${colors[i]}" stroke-width="2.5" points="${s.pts.map(([mm, v]) => `${X(mm)},${Y(v)}`).join(" ")}"/>`).join("");
  const goalsDots = det.shots.filter((s) => s.res === "goal").map((s) => {
    const side = s.side === "home" ? 0 : 1;
    const cum = det.shots.filter((x) => x.side === s.side && (x.min || 0) <= (s.min || 0)).reduce((t, x) => t + x.xg, 0);
    return `<circle cx="${X(s.min || 0)}" cy="${Y(cum)}" r="4.5" fill="${colors[side]}" stroke="#fff" stroke-width="1.5"/>`;
  }).join("");
  const grid = [45, 90].map((mm) => `<line x1="${X(mm)}" x2="${X(mm)}" y1="8" y2="${H - 14}" stroke="#ffffff15"/><text x="${X(mm)}" y="${H - 2}" fill="#56636f" font-size="9" text-anchor="middle">${mm}'</text>`).join("");
  return `<div class="h">xG-Verlauf</div><div class="card"><svg viewBox="0 0 ${W} ${H}" class="chart" style="height:auto">${grid}${paths}${goalsDots}</svg>
    <div class="legend"><span><i style="background:${colors[0]}"></i>${esc(h.short)} ${f2(series[0].total)}</span><span><i style="background:${colors[1]}"></i>${esc(a.short)} ${f2(series[1].total)}</span><span>Punkte = Tore</span></div></div>`;
}

/* Offizielle DFL-Werte je Spiel (bundesliga.com) */
const DFLM_ROWS = [["XGoals", "xG (offiziell, DFL)", 2], ["distanceCovered", "Laufdistanz (km)", 1], ["sprints", "Sprints"], ["intensiveRuns", "Intensive Läufe"], ["tacklesWon", "Gewonnene Zweikämpfe"]];
const DFLM_TOP = [["maximumSpeed", "Schnellster Spieler", " km/h", 2], ["totalDistanceCovered", "Meiste Laufkilometer", " km", 1], ["challengesWon", "Meiste gewonnene Zweikämpfe", "", 0], ["shots", "Meiste Schüsse", "", 0]];
async function dflIdMap() {
  const dfl = await L("dfl.json");
  const r = {};
  for (const [pid, x] of Object.entries(dfl || {})) if (x?.dflId) r[x.dflId] = pid;
  return r;
}
async function dflMatchStats(dm, h, a, colors) {
  if (!dm?.stats) return "";
  if (!dm.stats.XGoals && dm.stats.xGoals) dm.stats.XGoals = dm.stats.xGoals;
  const ids = await dflIdMap();
  const rows = DFLM_ROWS.map(([k, l, f]) => (dm.stats[k] && (dm.stats[k][0] || dm.stats[k][1]) ? statRow(l, dm.stats[k][0], dm.stats[k][1], f, false, colors) : "")).join("");
  const nm = (x) => (x ? (ids[x.dfl] ? `<a href="#/${S.lg}/spieler/${ids[x.dfl]}">${esc(x.n)}</a>` : esc(x.n)) : "–");
  const top = DFLM_TOP.filter(([k]) => dm.top?.[k]?.some((x) => x?.v != null)).map(([k, l, u, d]) => {
    const [x, y] = dm.top[k];
    const v = (p) => (p?.v == null ? "" : `<b>${(+p.v).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d })}${u}</b>`);
    return `<div class="dtop"><div class="small muted" style="text-align:center">${l}</div><div class="dtop2"><div>${v(x)}<span class="ell">${crest(h, "sm")} ${nm(x)}</span></div><div class="r">${v(y)}<span class="ell">${nm(y)} ${crest(a, "sm")}</span></div></div></div>`;
  }).join("");
  if (!rows && !top) return "";
  return `<div class="h">Offizielle Daten der DFL</div><div class="card">${rows}</div>${top ? `<div class="card">${top}</div>` : ""}
    <p class="note">Laufdaten, Sprints und das offizielle xG misst die DFL mit Kameras im Stadion (Quelle: bundesliga.com). Unser eigenes xG oben kann davon abweichen.</p>`;
}
function formationSvg(lu, color, ids) {
  const W = 340, H = 250;
  const dots = lu.xi.filter((p) => p.x != null && p.y != null).map((p) => {
    const cx = 18 + (p.x / 100) * (W - 36), cy = 14 + (p.y / 100) * (H - 30);
    const label = esc(String(p.n || "").split(" ").slice(-1)[0]);
    const inner = `<circle cx="${cx}" cy="${cy}" r="12" fill="${color}" stroke="#fff" stroke-width="1.5"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#fff">${esc(p.no ?? "")}</text>
      <text x="${cx}" y="${cy + 25}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#eef2f6">${label}</text>`;
    return ids[p.dfl] ? `<a href="#/${S.lg}/spieler/${ids[p.dfl]}">${inner}</a>` : inner;
  }).join("");
  const pitch = `<rect x="2" y="2" width="${W - 4}" height="${H - 4}" rx="8" fill="#12301f" stroke="#ffffff30"/>
    <line x1="2" x2="${W - 2}" y1="2" y2="2" stroke="#ffffff40"/><circle cx="${W / 2}" cy="2" r="38" fill="none" stroke="#ffffff25"/>
    <rect x="${W / 2 - 80}" y="${H - 52}" width="160" height="50" fill="none" stroke="#ffffff25"/><rect x="${W / 2 - 36}" y="${H - 20}" width="72" height="18" fill="none" stroke="#ffffff25"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="chart formation" style="height:auto">${pitch}${dots}</svg>`;
}
async function dflLineups(dm, h, a, colors, pre) {
  const ids = await dflIdMap();
  const out = ["home", "away"].map((side, i) => {
    const lu = dm.lineup[side];
    if (!lu?.xi?.length) return "";
    const t = side === "home" ? h : a;
    return `<div class="h">${crest(t, "sm")} ${esc(t.short || t.name)}<span class="grow"></span>${esc(lu.form || "")}</div>
      <div class="card">${formationSvg(lu, colors[i], ids)}${lu.coach ? `<div class="small muted" style="margin-top:6px">Trainer: ${esc(lu.coach)}</div>` : ""}</div>`;
  }).join("");
  if (!out) return "";
  const isPred = Object.values(dm.lineup).some((x) => x.pred);
  return (pre ? `<div class="h" style="margin-top:18px">${isPred ? "Voraussichtliche Aufstellungen" : "Aufstellungen"}</div>` : "") + out +
    `<p class="note">${isPred ? "Voraussichtliche Aufstellung laut bundesliga.com, kann sich bis zum Anpfiff ändern." : "Formation und Positionen laut bundesliga.com."}</p>`;
}

/* ================================================================ Vorbericht */
function probBar(p, h, a, colors) {
  const seg = (v, bg) => `<div style="width:${v}%;background:${bg};color:${txtOn(bg)}">${v >= 9 ? v + "%" : ""}</div>`;
  return `<div class="probbar big">${seg(p[0], colors[0])}${seg(p[1], "#56636f")}${seg(p[2], colors[1])}</div>
    <div class="probleg"><span><b>${p[0]}%</b> Sieg ${esc(h.short)}</span><span><b>${p[1]}%</b> Remis</span><span><b>${p[2]}%</b> Sieg ${esc(a.short)}</span></div>`;
}
// Spiele eines Teams (alle Wettbewerbe) aus public/data/hist/<id>.json, ergänzt um die aktuelle Liga-Saison
// Zeile: [Datum, Wettbewerb, HeimId, GastId, HeimTore, GastTore, SpielId, Elfmeterschießen]
async function histOf(tid, matches) {
  const f = await load(`hist/${tid}.json`);
  const by = new Map();
  for (const g of f?.g || []) by.set(g[6] || g[0] + g[2] + g[3], g);
  for (const m of matches || []) if (m.finished && m.hg != null && (m.hid === tid || m.aid === tid)) by.set(m.id, [m.kickoff.slice(0, 10), league().name, m.hid, m.aid, m.hg, m.ag, m.id, null]);
  return { f, games: [...by.values()].sort((x, y) => x[0].localeCompare(y[0])), names: f?.t || {} };
}
// Wappen für beliebige Gegner: Ligateams aus teams.json, sonst ESPN-Logo nach Team-ID, bei Fehler der Kurzname
function crestOf(id, name, teams) {
  const t = teams[id];
  if (t) return crest(t, "md");
  const nm = esc(name || "?");
  return `<img class="crest md" loading="lazy" referrerpolicy="no-referrer" src="https://a.espncdn.com/i/teamlogos/soccer/500/${esc(id)}.png" alt="${nm}" title="${nm}" onerror="this.outerHTML='<span class=&quot;crest md&quot;></span>'">`;
}
const resOf = (g, tid) => { const my = g[2] === tid ? g[4] : g[5], op = g[2] === tid ? g[5] : g[4]; if (my !== op) return my > op ? "W" : "L"; if (g[7]) { const [x, y] = g[7].split(":").map(Number); return (g[2] === tid ? x > y : y > x) ? "W" : "L"; } return "D"; };
const resOf90 = (g, tid) => { const my = g[2] === tid ? g[4] : g[5], op = g[2] === tid ? g[5] : g[4]; return my > op ? "W" : my < op ? "L" : "D"; };
const dDate = (s) => new Date(s + "T12:00:00").toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
const seasonOf = (s) => { const y = +s.slice(0, 4), mo = +s.slice(5, 7); const st = mo >= 7 ? y : y - 1; return `${String(st).slice(2)}/${String(st + 1).slice(2)}`; };
const isLeague = (c) => /liga|league$|serie [ab]|ligue [12]|championship|premier/i.test(c || "") && !/champions|europa|conference|nations/i.test(c || "");
const COMP_SHORT = { "Bundesliga": "BL", "2. Bundesliga": "2. BL", "DFB-Pokal": "Pokal", "Champions League": "CL", "Europa League": "EL", "Conference League": "ECL", "Premier League": "PL", "La Liga": "LaLiga", "Serie A": "Serie A", "Ligue 1": "Ligue 1", "Supercup": "Supercup" };
const compShort = (c) => COMP_SHORT[c] || c || "";

// Wettbewerbs-Logos (aus ESPN, gespeichert von scripts/history.py in hist/comps.json)
let CLOGOS = {};
const clogo = (name, big) => { const l = CLOGOS[name]; return l ? `<img class="cl ${big ? "big" : ""}" loading="lazy" referrerpolicy="no-referrer" src="${esc(l.logoDark || l.logo)}" alt="" title="${esc(name)}" onerror="this.remove()">` : ""; };
const cname = (name) => `${clogo(name)}${esc(name)}`;
async function vorbericht(m, h, a, colors, teams, matches, done) { return (await vorberichtSecs(m, h, a, colors, teams, matches, done)).all; }
async function vorberichtSecs(m, h, a, colors, teams, matches, done) {
  const [fc, elo, der, H, A, comps] = await Promise.all([L("forecast.json"), load("elo.json"), L("derived.json"), histOf(m.hid, matches), histOf(m.aid, matches), load("hist/comps.json")]);
  CLOGOS = comps || {};
  const cut = m.kickoff.slice(0, 10);
  const hn = h.short || h.name, an = a.short || a.name;
  let out = "";
  const sec = {};

  // Prognose (nur vor dem Spiel)
  if (!done) {
    const p = fc?.next?.find((x) => x.home === m.home && x.away === m.away)?.p || eloProb(elo, m);
    if (p) out += `<div class="h">Prognose</div><div class="card">${probBar(p, h, a, colors)}</div>`;
  }

  sec.prog = out; out = "";
  // Direkter Vergleich
  const pair = new Map();
  for (const g of [...H.games, ...A.games]) if (((g[2] === m.hid && g[3] === m.aid) || (g[2] === m.aid && g[3] === m.hid)) && g[0] < cut && g[6] !== m.id) pair.set(g[6] || g[0] + g[2], g);
  const all = [...pair.values()].sort((x, y) => y[0].localeCompare(x[0]));
  const filt = S.h2hF === "liga" ? all.filter((g) => isLeague(g[1])) : S.h2hF === "heim" ? all.filter((g) => g[2] === m.hid) : all;
  // Zeitraum, für den Daten vorliegen (früheste erfasste Partie beider Vereine), damit "seit" ehrlich bleibt
  const firstGame = [...H.games, ...A.games].map((g) => g[0]).sort()[0];
  const since = firstGame ? firstGame.slice(0, 4) : null;
  out += `<div class="h">Direkter Vergleich</div>
    <div class="toggle" style="margin-bottom:10px">${[["alle", "Alle Wettbewerbe"], ["liga", "Nur Liga"], ["heim", `Nur bei ${esc(hn)}`]].map(([k, l]) => `<button class="${(S.h2hF || "alle") === k ? "on" : ""}" data-h2hf="${k}">${l}</button>`).join("")}</div>`;
  if (!filt.length) {
    out += `<div class="card muted small">${H.f || A.f ? `Keine Duelle${since ? ` seit ${since}` : ""} gefunden.` : "Die Vereinshistorie wird gerade aufgebaut und ist nach dem nächsten Datenlauf da."}</div>`;
  } else {
    let w = 0, d = 0, l = 0, gh = 0, ga = 0;
    for (const g of filt) { const r = resOf90(g, m.hid); r === "W" ? w++ : r === "D" ? d++ : l++; gh += g[2] === m.hid ? g[4] : g[5]; ga += g[2] === m.hid ? g[5] : g[4]; }
    const n = filt.length;
    out += `<div class="card h2h">
      <div class="h2hbig"><div>${crest(h, "lg2")}<b style="color:${colors[0]}">${w}</b><span>Siege</span></div><div><b class="dim">${d}</b><span>Remis</span></div><div>${crest(a, "lg2")}<b style="color:${colors[1]}">${l}</b><span>Siege</span></div></div>
      <div class="wdl"><i style="flex:${w || 0.001};background:${colors[0]}"></i><i style="flex:${d || 0.001};background:#56636f"></i><i style="flex:${l || 0.001};background:${colors[1]}"></i></div>
      <div class="h2hsub"><span><b>${n}</b> Duelle${since ? ` · Daten ab ${since}` : ""}</span><span>Tore <b>${gh}:${ga}</b></span><span>Ø <b>${f1((gh + ga) / n)}</b> pro Spiel</span></div></div>`;
    const row = (g) => {
      const hw = g[4] > g[5], aw = g[5] > g[4], th = teams[g[2]] || { short: H.names[g[2]] || A.names[g[2]] }, ta = teams[g[3]] || { short: H.names[g[3]] || A.names[g[3]] };
      const inLg = matches.some((x) => x.id === g[6]);
      return `<${inLg ? `a href="#/${S.lg}/spiel/${g[6]}"` : "div"} class="li h2hrow ${inLg ? "tap" : ""}"><span class="d"><span>${dDate(g[0])}</span><span class="tiny dim ell cn">${CLOGOS[g[1]] ? clogo(g[1]) : ""}${esc(compShort(g[1]))}</span></span>
        <span class="t r ell ${hw ? "b" : ""}">${esc(th.short || "")}</span><span class="sc ${resOf(g, m.hid)}">${g[4]}:${g[5]}${g[7] ? `<small>i.E. ${g[7]}</small>` : ""}</span><span class="t ell ${aw ? "b" : ""}">${esc(ta.short || "")}</span></${inLg ? "a" : "div"}>`;
    };
    const first = filt.slice(0, 6), rest = filt.slice(6);
    out += `<div class="h">Letzte Duelle</div><div class="card tight list">${first.map(row).join("")}</div>` +
      (rest.length ? fold("h2hall", `Alle ${filt.length} Duelle`, "", `<div class="list">${rest.map(row).join("")}</div>`) : "");
  }

  sec.h2h = out; out = "";
  // Fakten
  const facts = h2hFacts(all, m, h, a).concat(seasonFacts(der, m, h, a));
  if (facts.length) {
    const row = ([t, tone, ic, txt]) => `<div class="li t${tone}"><span class="fi">${t ? crest(t, "md") : ic}</span><span class="grow">${txt}</span></div>`;
    const grp = (title, list) => (list.length ? `<div class="fgrp">${title}</div>${list.map(row).join("")}` : "");
    const isH = (f) => f[0] === h, isA = (f) => f[0] === a;
    const gen = facts.filter((f) => !f[0]);
    const good = [...facts.filter((f) => f[1] === "g" && isH(f)), ...facts.filter((f) => f[1] === "g" && isA(f))];
    const bad = [...facts.filter((f) => f[1] === "r" && isH(f)), ...facts.filter((f) => f[1] === "r" && isA(f))];
    const mid = [...facts.filter((f) => f[0] && f[1] !== "g" && f[1] !== "r" && isH(f)), ...facts.filter((f) => f[0] && f[1] !== "g" && f[1] !== "r" && isA(f))];
    out += `<div class="h">Auffällig</div><div class="card tight list facts">${grp("Allgemein", gen)}${grp("Positiv", good)}${grp("Negativ", bad)}${grp("Sonstiges", mid)}</div>`;
  }

  sec.facts = out; out = "";
  // Form in allen Wettbewerben
  const formCard = (T, t, tid, c) => {
    const gs = T.games.filter((g) => g[0] < cut && g[6] !== m.id).slice(-6).reverse();
    if (!gs.length) return "";
    return `<div class="card tight list"><div class="li" style="gap:10px">${crest(t, "sm")}<b class="grow ell">${esc(t.short || t.name)}</b>${formHtml(gs.slice().reverse().map((g) => resOf(g, tid)), 6)}</div>
      ${gs.map((g) => { const oname = (id) => teams[id]?.short || teams[id]?.name || T.names[id] || H.names[id] || A.names[id] || ""; const home = g[2] === tid, oid = home ? g[3] : g[2]; const inLg = matches.some((x) => x.id === g[6]);
        return `<${inLg ? `a href="#/${S.lg}/spiel/${g[6]}"` : "div"} class="li frow ${inLg ? "tap" : ""}"><span class="tiny dim" style="width:50px;flex:none">${dDate(g[0])}</span><span class="tiny muted cc" style="width:38px;flex:none" title="${esc(g[1])}">${CLOGOS[g[1]] ? clogo(g[1], true) : esc(compShort(g[1]))}</span>
          <span class="hag ${home ? "hm" : "aw"}" title="${home ? "Heimspiel" : "Auswärtsspiel"}">${home ? "H" : "A"}</span><span class="oc">${crestOf(oid, oname(oid), teams)}</span><span class="grow ell on">${esc(oname(oid))}</span><span class="sc ${resOf(g, tid)}">${home ? g[4] : g[5]}:${home ? g[5] : g[4]}${g[7] ? "*" : ""}</span></${inLg ? "a" : "div"}>`; }).join("")}</div>`;
  };
  const fH = formCard(H, h, m.hid), fA = formCard(A, a, m.aid);
  if (fH || fA) out += `<div class="h">Form · alle Wettbewerbe</div>${fH}${fA}<p class="note">* nach Elfmeterschießen</p>`;

  sec.form = out; out = "";
  // Saisonvergleich (Liga)
  const e = elo?.[S.lg] || [];
  const eh = e.find((x) => x.team === m.home), ea = e.find((x) => x.team === m.away);
  const th = der?.teams?.[m.home], ta = der?.teams?.[m.away];
  const tbl = computeTable(matches.filter((x) => x.kickoff < m.kickoff), teams);
  const ph = tbl.find((r) => r.id === m.hid), pa = tbl.find((r) => r.id === m.aid);
  const kv = (k, x, y) => `<div class="kv"><span class="v" style="width:96px;text-align:left">${x ?? "–"}</span><span class="k" style="text-align:center">${k}</span><span class="v" style="width:96px">${y ?? "–"}</span></div>`;
  out += `<div class="h">Saison im Vergleich</div><div class="card tight list">
    ${ph && pa ? kv("Tabellenplatz", `${ph.pos}. (${ph.pts} P.)`, `${pa.pos}. (${pa.pts} P.)`) : ""}
    ${kv("Elo", eh?.elo, ea?.elo)}${kv("Punkte letzte 5", th?.form5?.pts, ta?.form5?.pts)}${kv("Tore letzte 5", th?.form5 && `${th.form5.gf}:${th.form5.ga}`, ta?.form5 && `${ta.form5.gf}:${ta.form5.ga}`)}
    ${kv("Heim / Ausw. (S-U-N)", th && `${th.home[0]}-${th.home[1]}-${th.home[2]}`, ta && `${ta.away[0]}-${ta.away[1]}-${ta.away[2]}`)}</div>`;

  // Entwicklung der letzten Jahre
  out += seasonsChart(H.f, A.f, h, a, colors);
  sec.saison = out;
  sec.all = sec.prog + sec.h2h + sec.facts + sec.form + sec.saison;
  return sec;
}

// Fakten: [Wappen-Team oder null, Ton ("g" gut, "r" schlecht, "y" mittelmäßig, "n" ohne Wertung), Symbol, Text ohne Vereinsnamen als Satzanfang]
function h2hFacts(all, m, h, a) {
  const F = [];
  if (!all.length) return F;
  const hn = h.short || h.name, an = a.short || a.name;
  const T = (tid) => (tid === m.hid ? h : a), N = (tid) => (tid === m.hid ? hn : an), other = (tid) => (tid === m.hid ? m.aid : m.hid);
  const last = all[0];
  for (const tid of [m.hid, m.aid]) {
    let unb = 0, wl = 0, ws = 0;
    for (const g of all) { if (resOf90(g, tid) !== "L") unb++; else break; }
    for (const g of all) { if (resOf90(g, tid) !== "W") wl++; else break; }
    for (const g of all) { if (resOf90(g, tid) === "W") ws++; else break; }
    if (ws >= 3) F.push([T(tid), "g", "🔥", `gewann die letzten <b>${ws}</b> Duelle gegen ${esc(N(other(tid)))} alle.`]);
    else if (unb >= 4 && unb > ws) F.push([T(tid), "g", "🛡️", `ist seit <b>${unb}</b> Duellen gegen ${esc(N(other(tid)))} ungeschlagen.`]);
    if (wl >= 4) {
      const lw = all.find((g) => resOf90(g, tid) === "W");
      F.push([T(tid), "r", "⏳", `wartet seit <b>${wl}</b> Duellen auf einen Sieg${lw ? ` – zuletzt am ${dDate(lw[0])} (${lw[4]}:${lw[5]}, ${cname(lw[1])})` : ""}.`]);
    }
  }
  for (const tid of [m.hid, m.aid]) {
    const best = all.filter((g) => resOf90(g, tid) === "W").sort((x, y) => Math.abs(y[4] - y[5]) - Math.abs(x[4] - x[5]) || y[0].localeCompare(x[0]))[0];
    if (best && Math.abs(best[4] - best[5]) >= 3) F.push([T(tid), "g", "💥", `Höchster Sieg im Duell: <b>${best[4]}:${best[5]}</b> am ${dDate(best[0])} (${cname(best[1])}).`]);
  }
  const hg = all.filter((g) => g[2] === m.hid);
  if (hg.length >= 3) {
    const w = hg.filter((g) => g[4] > g[5]).length, d = hg.filter((g) => g[4] === g[5]).length, l = hg.length - w - d;
    F.push([h, w > l ? "g" : w < l ? "r" : "y", "🏟️", `Heimbilanz gegen ${esc(an)}: <b>${w}</b> Siege, <b>${d}</b> Remis, <b>${l}</b> Niederlagen.`]);
  }
  const l10 = all.slice(0, 10);
  if (l10.length >= 4) {
    const btts = l10.filter((g) => g[4] && g[5]).length, o25 = l10.filter((g) => g[4] + g[5] > 2).length;
    F.push([null, "n", "⚽", `In <b>${o25}</b> der letzten ${l10.length} Duelle fielen mehr als 2 Tore, in <b>${btts}</b> trafen beide Teams.`]);
  }
  const cups = all.filter((g) => !isLeague(g[1]));
  if (cups.length) {
    const byC = {}; cups.forEach((g) => (byC[g[1]] = (byC[g[1]] || 0) + 1));
    F.push([null, "n", "🏆", `Außerhalb der Liga trafen sie <b>${cups.length}</b>-mal aufeinander (${Object.entries(byC).map(([c, n]) => `${cname(c)} ${n}×`).join(", ")}), zuletzt am ${dDate(cups[0][0])}: ${cups[0][4]}:${cups[0][5]}${cups[0][7] ? ` (i.E. ${cups[0][7]})` : ""}.`]);
  }
  const cnt = {}; all.forEach((g) => { const k = g[2] === m.hid ? `${g[4]}:${g[5]}` : `${g[5]}:${g[4]}`; cnt[k] = (cnt[k] || 0) + 1; });
  const top = Object.entries(cnt).sort((x, y) => y[1] - x[1])[0];
  if (top && top[1] >= 3) F.push([null, "n", "🔁", `Häufigstes Ergebnis aus Sicht von ${esc(hn)}: <b>${top[0]}</b> (${top[1]}-mal).`]);
  if (last) F.push([null, "n", "🕘", `Letztes Duell: ${dDate(last[0])}, ${cname(last[1])}, ${last[2] === m.hid ? esc(hn) : esc(an)} – ${last[2] === m.hid ? esc(an) : esc(hn)} <b>${last[4]}:${last[5]}</b>${last[7] ? ` (i.E. ${last[7]})` : ""}.`]);
  return F;
}

// Saisonwerte, bei denen ein Team zur Liga-Spitze gehört. Ton: g = gut, r = schlecht, y = Mittelfeld, n = ohne Wertung (weiß)
const SEASON_FACTS = [
  ["ptsLostFromLead", "Punkte nach Führung verspielt", "r"], ["ptsFromBehind", "Punkte nach Rückstand geholt", "g"],
  ["cleanSheets", "Spiele ohne Gegentor", "g"], ["failedToScore", "Spiele ohne eigenes Tor", "r"],
  ["lateGoals", "Tore ab der 76. Minute", "g"], ["lateConceded", "Gegentore ab der 76. Minute", "r"],
  ["btts", "Spiele, in denen beide Teams trafen", "n"], ["firstGoal", "Spiele mit dem 1:0", "g"],
];
function seasonFacts(der, m, h, a) {
  const T = der?.teams; if (!T) return [];
  const all = Object.entries(T), F = [];
  for (const [team, t] of [[m.home, h], [m.away, a]]) {
    const me = T[team]; if (!me) continue;
    const st = me.streak;
    if (st?.len >= 3) F.push([t, st.type === "W" ? "g" : st.type === "L" ? "r" : "y", "📈", `${{ W: "gewann", D: "spielte", L: "verlor" }[st.type]} in der Liga <b>${st.len}</b>-mal in Folge${st.type === "D" ? " remis" : ""}.`]);
    for (const [k, l, tone] of SEASON_FACTS) {
      if (me[k] == null) continue;
      const rk = 1 + all.filter(([, x]) => (x[k] ?? -1) > me[k]).length;
      if (rk <= (k === "ptsLostFromLead" ? 3 : 2) && me[k] > 0) F.push([t, tone, "📊", `<b>${me[k]}</b> ${l} – ${rk === 1 ? "<b>Liga-Höchstwert</b>" : `Platz ${rk} der Liga`}.`]);
    }
  }
  return F;
}

function seasonsChart(fh, fa, h, a, colors) {
  const sh = fh?.seasons || {}, sa = fa?.seasons || {};
  const years = [...new Set([...Object.keys(sh), ...Object.keys(sa)])].sort().slice(-12);
  if (years.length < 2) return "";
  const W = 340, H = 170, top = 14, bot = 22, n1 = 20;
  const y2 = (s) => (!s ? null : s.tier === 1 ? s.pos : n1 + s.pos); // 2. Liga unter der 1. Liga
  const maxY = Math.max(20, ...years.flatMap((y) => [y2(sh[y]), y2(sa[y])]).filter(Boolean));
  const X = (i) => 22 + (i / (years.length - 1)) * (W - 44), Y = (v) => top + ((v - 1) / (maxY - 1)) * (H - top - bot);
  const line = (src, c) => {
    let d = "", dots = "";
    years.forEach((y, i) => { const v = y2(src[y]); if (v == null) { d += " "; return; } d += `${d.trim() && !d.endsWith(" ") ? "L" : "M"}${X(i)},${Y(v)}`; dots += `<circle cx="${X(i)}" cy="${Y(v)}" r="3.5" fill="${c}"/><text x="${X(i)}" y="${Y(v) - 7}" text-anchor="middle" font-size="9" font-weight="700" fill="${c}">${src[y].pos}</text>`; });
    return `<path d="${d.replace(/ /g, "")}" fill="none" stroke="${c}" stroke-width="2.2"/>${dots}`;
  };
  const tier2 = maxY > n1 ? `<rect x="0" y="${Y(n1 + 0.5)}" width="${W}" height="${H - bot - Y(n1 + 0.5)}" fill="#ffffff08"/><text x="4" y="${Y(n1 + 0.5) + 11}" font-size="9" fill="#8696a5">2. Liga</text>` : "";
  const labels = years.map((y, i) => (i % 2 === years.length % 2 || years.length <= 7 ? `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#8696a5">${String(y).slice(2)}/${String(+y + 1).slice(2)}</text>` : "")).join("");
  const LG2 = { "2. Bundesliga": "2. BL", "Championship": "Champ.", "La Liga 2": "LaLiga 2", "Serie B": "Serie B", "Ligue 2": "Ligue 2" };
  const cell = (x, right) => {
    if (!x) return `<div class="ss ${right ? "r" : ""}"><span class="dim">–</span></div>`;
    const gd = x.gf - x.ga;
    return `<div class="ss ${right ? "r" : ""}"><div class="sp"><b>${x.pos}.</b>${x.tier === 2 ? `<span class="tier">${esc(LG2[x.lg] || x.lg)}</span>` : ""}</div><div class="sd">${x.pts} Punkte · TD ${gd > 0 ? "+" : ""}${gd}</div></div>`;
  };
  const rows = years.slice().reverse().slice(0, 8).map((y) => `<div class="srow">${cell(sh[y], false)}<span class="sy">${String(y).slice(2)}/${String(+y + 1).slice(2)}</span>${cell(sa[y], true)}</div>`).join("");
  const shead = `<div class="srow shead"><div class="ss"><span class="row">${crest(h, "sm")}<b class="ell">${esc(h.short || h.name)}</b></span></div><span class="sy"></span><div class="ss r"><span class="row" style="justify-content:flex-end">${crest(a, "sm")}<b class="ell">${esc(a.short || a.name)}</b></span></div></div>`;
  return `<div class="h">Die letzten Jahre</div><div class="card"><svg viewBox="0 0 ${W} ${H}" class="chart" style="height:auto">${tier2}<line x1="0" x2="${W}" y1="${Y(1)}" y2="${Y(1)}" stroke="#ffffff10"/>${line(sh, colors[0])}${line(sa, colors[1])}${labels}</svg>
    <div class="legend"><span><i style="background:${colors[0]}"></i>${esc(h.short)}</span><span><i style="background:${colors[1]}"></i>${esc(a.short)}</span><span>Abschlussplatz je Saison</span></div></div>
    <div class="card tight list seasons">${shead}${rows}</div>`;
}

function eloProb(elo, m) {
  const e = elo?.[S.lg] || [];
  const rh = e.find((x) => x.team === m.home)?.elo, ra = e.find((x) => x.team === m.away)?.elo;
  if (!rh || !ra) return null;
  const diff = rh + 65 - ra, ex = 1 / (1 + 10 ** (-diff / 400)), dr = Math.max(0.12, 0.3 - Math.abs(diff) / 2000);
  let w = Math.max(0.02, ex - dr / 2), l = Math.max(0.02, 1 - ex - dr / 2); const s = w + dr + l;
  return [Math.round((w / s) * 100), Math.round((dr / s) * 100), Math.round((l / s) * 100)];
}

/* ================================================================ Tabellen */
function computeTable(matches, teams, filter) {
  const rows = {};
  for (const [id, t] of Object.entries(teams)) rows[id] = { id, t, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, res: [], xg: 0, xga: 0, yc: 0, rc: 0 };
  const done = matches.filter((m) => m.finished && m.hg != null).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  for (const m of done) {
    for (const [tid, gf, ga, home, i] of [[m.hid, m.hg, m.ag, true, 0], [m.aid, m.ag, m.hg, false, 1]]) {
      if (filter && !filter(m, home)) continue;
      const r = rows[tid]; if (!r) continue;
      r.p++; r.gf += gf; r.ga += ga;
      const k = gf > ga ? "w" : gf === ga ? "d" : "l"; r[k]++; r.pts += { w: 3, d: 1, l: 0 }[k]; r.res.push({ w: "W", d: "D", l: "L" }[k]);
      if (m.xg) { r.xg += m.xg[i] || 0; r.xga += m.xg[1 - i] || 0; }
      if (m.cards) { r.yc += m.cards[i] || 0; r.rc += m.reds?.[i] || 0; }
    }
  }
  return Object.values(rows).map((r) => ({ ...r, gd: r.gf - r.ga }))
    .sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || a.t.name.localeCompare(b.t.name)).map((r, i) => ({ ...r, pos: i + 1 }));
}
function zoneOf(pos) {
  const z = league().zones;
  if (pos <= z.cl) return "z-cl"; if (pos <= z.el) return "z-el"; if (pos <= z.ecl) return "z-ecl";
  if (z.playoff && pos === z.playoff) return "z-pl"; if (pos >= z.rel) return "z-rel"; return "";
}
const formHtml = (res, n = 5) => `<span class="form">${(res || []).slice(-n).map((r) => `<i class="${r}">${{ W: "S", D: "U", L: "N" }[r]}</i>`).join("")}</span>`;
const teamCell = (t) => `<td class="l teamc"><div class="row">${crest(t, "sm")}<span class="ell">${esc(t?.short || t?.name || "")}</span></div></td>`;

async function vTabelle() {
  if (isCup()) return vCupTabelle();
  const { teams, matches } = await base();
  const half = league().games / 2;
  const modes = [["gesamt", "Gesamt"], ["heim", "Heim"], ["auswaerts", "Auswärts"], ["form", "Formtabelle"], ["hin", "Hinrunde"], ["rueck", "Rückrunde"], ["xg", "xG-Tabelle"], ["fair", "Fairplay"]];
  const seg = `<div class="seg">${modes.map(([k, l]) => `<button class="${S.tblMode === k ? "on" : ""}" data-tbl="${k}">${l}</button>`).join("")}</div>`;
  const mode = S.tblMode;
  if (!matches.length) return seg + `<div class="empty">Noch keine Daten.</div>`;
  const overall = computeTable(matches, teams);
  const formOf = Object.fromEntries(overall.map((r) => [r.id, r.res]));
  let head, body, pre = "", post = "", cols = null, wide = false;
  if (mode === "xg") {
    const ts = await L("teamstats.json");
    const rows = overall.map((r) => { const s = ts?.[r.id] || {}; return { ...r, xg: s.xg || 0, xga: s.opp_xg || 0, xpts: s.xpts || 0 }; }).sort((a, b) => b.xpts - a.xpts);
    cols = [30, null, 38, 38, 48, 42, 28, 46];
    head = `<th class="l">#</th><th class="l">Team</th><th>xG</th><th>xGA</th><th>xG±</th><th>xPts</th><th>Pkt</th><th>Δ</th>`;
    body = rows.map((r, i) => `<tr class="tap" data-go="#/${S.lg}/team/${r.id}"><td class="l dim">${i + 1}</td>${teamCell(r.t)}<td>${f1(r.xg)}</td><td>${f1(r.xga)}</td>
      <td class="${r.xg - r.xga >= 0 ? "pos" : "neg"}">${sign(r.xg - r.xga)}</td><td><b>${f1(r.xpts)}</b></td><td>${r.pts}</td><td class="${r.pts - r.xpts >= 0 ? "pos" : "neg"}">${sign(r.pts - r.xpts)}</td></tr>`).join("");
    post = `<p class="note"><b>So liest du die xG-Tabelle:</b> xPts sind die Punkte, die ein Team nach seinen Torchancen im Schnitt geholt hätte. Δ ist die Differenz zu den echten Punkten: <span class="pos">Plus</span> heißt, das Team hat mehr Punkte geholt, als seine Chancen hergeben (Glück, starke Abschlüsse, guter Torwart). <span class="neg">Minus</span> heißt, es hätte nach den Chancen mehr verdient.</p>`;
  } else if (mode === "fair") {
    const rows = overall.slice().sort((a, b) => (a.yc + 3 * a.rc) - (b.yc + 3 * b.rc));
    cols = [28, null, 28, 40, 32, 56, 42];
    head = `<th class="l">#</th><th class="l">Team</th><th>Sp</th><th>Gelb</th><th>Rot</th><th>Gelb/Sp</th><th>Wert</th>`;
    body = rows.map((r, i) => `<tr class="tap" data-go="#/${S.lg}/team/${r.id}"><td class="l dim">${i + 1}</td>${teamCell(r.t)}<td>${r.p}</td><td>${r.yc}</td><td>${r.rc}</td><td>${f2(r.yc / (r.p || 1))}</td><td><b>${r.yc + 3 * r.rc}</b></td></tr>`).join("");
    post = `<p class="note">Fairplay-Wertung: Gelb zählt 1, Rot zählt 3. Weniger ist besser.</p>`;
  } else {
    let filter = null;
    if (mode === "heim") filter = (m, home) => home;
    if (mode === "auswaerts") filter = (m, home) => !home;
    if (mode === "hin") filter = (m) => m.md <= half;
    if (mode === "rueck") filter = (m) => m.md > half;
    if (mode === "form") {
      const lastIds = {};
      for (const tid of Object.keys(teams)) lastIds[tid] = new Set(matches.filter((m) => m.finished && (m.hid === tid || m.aid === tid)).sort((a, b) => b.kickoff.localeCompare(a.kickoff)).slice(0, S.formN).map((m) => m.id));
      filter = (m, home) => lastIds[home ? m.hid : m.aid]?.has(m.id);
      pre = `<div class="toggle" style="margin-bottom:10px">${[5, 10].map((n) => `<button class="${S.formN === n ? "on" : ""}" data-formn="${n}">Letzte ${n} Spiele</button>`).join("")}</div>`;
    }
    const rows = computeTable(matches, teams, filter);
    const ez = mode === "gesamt" ? await europaState(rows) : null;
    if (mode === "rueck" && !rows.some((r) => r.p)) return seg + `<div class="empty">Die Rückrunde hat noch nicht begonnen.</div>`;
    const posCell = (r) => `<td class="l">${ez ? zoneHtml(r.pos, ez) : ""}${r.pos}</td>`;
    const diffCell = (r) => `<td class="${r.gd > 0 ? "pos" : r.gd < 0 ? "neg" : ""}">${sign(r.gd, 0)}</td>`;
    const fres = (r) => (mode === "gesamt" ? formOf[r.id] : r.res);
    if (S.tblView === "kompakt") {
      cols = [36, null, 26, 38, 32, 62];
      head = `<th class="l">#</th><th class="l">Team</th><th>Sp</th><th>Diff</th><th>Pkt</th><th class="l">Form</th>`;
      body = rows.map((r) => `<tr class="tap" data-go="#/${S.lg}/team/${r.id}">${posCell(r)}${teamCell(r.t)}<td>${r.p}</td>${diffCell(r)}<td><b>${r.pts}</b></td><td class="l">${formHtml(fres(r), 3)}</td></tr>`).join("");
    } else if (S.tblView === "erweitert") {
      const ts = await L("teamstats.json");
      const ha = (home) => Object.fromEntries(computeTable(matches, teams, (m, h) => (filter ? filter(m, h) : true) && h === home).map((x) => [x.id, x.pts]));
      const hp = ha(true), ap = ha(false);
      wide = true;
      head = `<th class="l stk">#</th><th class="l stk2">Team</th><th>Sp</th><th>S</th><th>U</th><th>N</th><th>Tore</th><th>Diff</th><th>Pkt</th><th>Pkt/Sp</th><th>Heim</th><th>Ausw.</th><th>xG</th><th>xGA</th><th>xPts</th><th>Elfm.</th><th>Gelb</th><th>Rot</th><th class="l">Form</th>`;
      body = rows.map((r) => { const t = ts?.[r.id] || {}; return `<tr class="tap" data-go="#/${S.lg}/team/${r.id}">${posCell(r).replace('<td class="l">', '<td class="l stk">')}${teamCell(r.t).replace('class="l teamc"', 'class="l teamc stk2"')}<td>${r.p}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td>${r.gf}:${r.ga}</td>${diffCell(r)}<td><b>${r.pts}</b></td><td>${f2(r.pts / (r.p || 1))}</td><td>${hp[r.id] ?? "–"}</td><td>${ap[r.id] ?? "–"}</td><td>${t.xg != null ? f1(t.xg) : "–"}</td><td>${t.opp_xg != null ? f1(t.opp_xg) : "–"}</td><td>${t.xpts != null ? f1(t.xpts) : "–"}</td><td>${t.penGoals ?? "–"}</td><td>${r.yc}</td><td>${r.rc}</td><td class="l">${formHtml(fres(r))}</td></tr>`; }).join("");
    } else {
      cols = [34, null, 28, 54, 40, 36];
      head = `<th class="l">#</th><th class="l">Team</th><th>Sp</th><th>Tore</th><th>Diff</th><th>Pkt</th>`;
      const fullCell = (t) => `<td class="l teamc full"><div class="row">${crest(t, "sm")}<span>${esc(t?.name || t?.short || "")}</span></div></td>`;
      body = rows.map((r) => `<tr class="tap" data-go="#/${S.lg}/team/${r.id}">${posCell(r)}${fullCell(r.t)}<td>${r.p}</td><td>${r.gf}:${r.ga}</td>${diffCell(r)}<td><b>${r.pts}</b></td></tr>`).join("");
    }
    if (mode === "gesamt") {
      post = europaNote(ez);
    }
  }
  const views = [["normal", "Normal"], ["erweitert", "Erweitert"]];
  const vsw = ["xg", "fair"].includes(mode) ? "" : `<div class="toggle" style="margin-bottom:10px">${views.map(([k, l]) => `<button class="${S.tblView === k ? "on" : ""}" data-tview="${k}">${l}</button>`).join("")}</div>`;
  const colg = cols ? `<colgroup>${cols.map((w) => `<col${w ? ` style="width:${w}px"` : ""}>`).join("")}</colgroup>` : "";
  const cls = wide ? "tbl wide" : `tbl fit ${S.tblView === "kompakt" && !["xg", "fair"].includes(mode) ? "compact" : ""}`;
  return seg + vsw + pre + `<div class="tblwrap ${wide ? "scroll" : ""}"><table class="${cls}">${colg}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>` + post + (wide ? `<p class="note">In der erweiterten Ansicht kannst du seitlich wischen, Platz und Team bleiben stehen.</p>` : "") + `<p class="note">Tippe auf einen Spaltenkopf zum Sortieren (nochmal tippen dreht die Reihenfolge um), auf ein Team für alle Details.</p>`;
}

/* ================================================================ Pokale & Europa-Plätze */
const teamHref = (t, id) => (!isCup() ? `#/${S.lg}/team/${id}` : t?.lg ? `#/${t.lg}/team/${id}` : `#/${S.lg}/tabelle`);
function vCupNoData() {
  return `<div class="empty">Für ${esc(league().name)} gibt es bisher Spiele, Ergebnisse und die Tabelle. Statistiken, Prognosen und News kommen später dazu.</div>
    <div class="toggle" style="justify-content:center"><button data-go="#/${S.lg}/spiele">Spiele</button><button data-go="#/${S.lg}/tabelle">Tabelle</button></div>`;
}
async function vSpieleCup() {
  const { teams, matches, curMd } = await base();
  if (!matches.length) return `<div class="empty">Noch keine Spiele für ${esc(league().name)} geladen. Der Datenjob holt sie beim nächsten Lauf.</div>`;
  const mds = [...new Set(matches.map((m) => m.md))].sort((a, b) => a - b);
  let md = S.md[S.lg] ?? curMd ?? mds[0];
  if (!mds.includes(md)) md = mds[0];
  S.md[S.lg] = md;
  const lab = {}, full = {};
  for (const m of matches) { lab[m.md] ??= m.rshort || m.md; full[m.md] ??= m.round || `${m.md}. Runde`; }
  const list = matches.filter((m) => m.md === md).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  let last = "", out = "";
  for (const m of list) {
    const d = m.timeValid === false && m.state === "pre" ? "Termin noch offen" : dayStr(m);
    if (d !== last) { out += `<div class="dayhead">${esc(d)}</div>`; last = d; }
    out += matchCard(m, teams);
  }
  const i = mds.indexOf(md);
  return `<div class="mdbar">
      <button class="arrow" data-md="${mds[Math.max(0, i - 1)]}">‹</button>
      <div class="scroller">${mds.map((x) => `<button class="md wide ${x === md ? "on" : ""} ${x === curMd ? "cur" : ""}" data-md="${x}">${esc(lab[x])}</button>`).join("")}</div>
      <button class="arrow" data-md="${mds[Math.min(mds.length - 1, i + 1)]}">›</button></div>
    <div class="h">${esc(full[md])}<span class="grow"></span>${md === curMd ? `<span class="badge live">aktuell</span>` : ""}</div>${out}
    <p class="note">Tippe auf ein Spiel für Statistiken, Schusskarte und Aufstellungen. Bei Hin- und Rückspiel steht unter dem Rückspiel das Gesamtergebnis.</p>`;
}
// Wer ist im Wettbewerb noch dabei? (Verlierer fertiger Duelle und Ligaphasen-Plätze 25+ fliegen raus)
function cupAlive(d) {
  if (!d?.matches?.length) return null;
  const all = new Set(d.matches.flatMap((m) => [m.hid, m.aid])), out = new Set();
  for (const t of d.ties || []) if (t.done && t.winner) out.add(t.winner === t.a ? t.b : t.a);
  const lp = d.matches.filter((m) => m.rk === "lp");
  const ids = [...new Set(lp.flatMap((m) => [m.hid, m.aid]))];
  if (lp.length && lp.every((m) => m.finished) && lp.length >= ids.length * 4) { // Ligaphase komplett: 8 Spiele pro Team
    computeTable(lp, Object.fromEntries(ids.map((id) => [id, { name: id }]))).filter((r) => r.pos > 24).forEach((r) => out.add(r.id));
  }
  const fin = (d.ties || []).find((t) => t.rk === "f" && t.done && t.winner);
  const alive = fin ? [fin.winner] : [...all].filter((id) => !out.has(id));
  const next = d.matches.find((m) => m.state !== "post");
  return { alive, champion: fin?.winner || null, stage: next?.round || null };
}
async function europaState(rows) {
  const lg = league(), z = lg.zones;
  const [coef, ...cd] = await Promise.all([load("cups/coef.json"), ...CUPS.map((c) => load(`${c.id}/matches.json`))]);
  const posOf = Object.fromEntries(rows.map((r) => [r.id, r.pos])), tOf = Object.fromEntries(rows.map((r) => [r.id, r.t]));
  const cups = {};
  CUPS.forEach((c, i) => { const a = cupAlive(cd[i]); if (a) cups[c.id] = { ...a, mine: a.alive.filter((id) => posOf[id]) }; });
  const rk = coef?.ranking || [], me = rk.find((x) => x.code === lg.cc);
  const eps = !!me && me.rank <= 2;
  const seasonOver = rows.every((r) => r.p >= lg.games);
  // Pokal: Rutscht der Pokal-Platz in der Liga weiter? Bundesliga: aus den echten DFB-Pokal-Daten
  let cupShift = !seasonOver, cupInfo = null;
  if (lg.id === "bl1" && cups.dfb) {
    const top = (id) => posOf[id] && posOf[id] <= z.ecl + (eps ? 1 : 0);
    cupShift = cups.dfb.champion ? !!top(cups.dfb.champion) : cups.dfb.mine.some(top);
    cupInfo = cups.dfb;
  }
  const clEnd = z.cl + (eps ? 1 : 0);
  // Europapokal-Sieger hinter den CL-Plätzen bekommen einen Extra-Platz, ihr Liga-Platz rückt nach
  const euro = ["ucl", "uel"].flatMap((c) => (cups[c]?.mine || []).filter((id) => posOf[id] > clEnd && posOf[id] <= z.ecl + 3))
    .concat((cups.uecl?.mine || []).filter((id) => posOf[id] > z.el && posOf[id] <= z.ecl + 3));
  const shift = (eps ? 1 : 0) + (cupShift ? 1 : 0) + Math.min(2, new Set(euro).size);
  return { lg, z, eps, me, rk, cups, cupShift, cupInfo, clEnd, shift, posOf, tOf, src: coef?.source };
}
function zoneHtml(pos, ez) {
  const z = league().zones;
  if (!ez) return `<span class="zone ${zoneOf(pos)}"></span>`;
  if (pos <= z.cl) return `<span class="zone z-cl"></span>`;
  if (pos <= ez.clEnd) return `<span class="zone z-el up-cl"></span>`;
  if (pos <= z.el) return `<span class="zone z-el"></span>`;
  if (pos <= z.ecl) return `<span class="zone z-ecl ${ez.shift ? "up-el" : ""}"></span>`;
  if (pos <= z.ecl + ez.shift) return `<span class="zone maybe"></span>`;
  return `<span class="zone ${zoneOf(pos)}"></span>`;
}
function europaNote(ez) {
  const { lg, z } = ez;
  const nm = (id) => `${esc(ez.tOf[id]?.short || ez.tOf[id]?.name || "?")} <span class="dim">(${ez.posOf[id]}.)</span>`;
  const items = [];
  // 1. Pokal
  if (lg.id === "bl1" && ez.cupInfo) {
    const c = ez.cupInfo;
    const who = c.champion ? `Pokalsieger: <b>${nm(c.champion)}</b>.` : c.mine.length ? `Noch im Pokal: ${c.mine.sort((a, b) => ez.posOf[a] - ez.posOf[b]).map(nm).join(", ")}${c.stage ? ` · als Nächstes: ${esc(c.stage)}` : ""}.` : "";
    items.push(["DFB-Pokal", `Der Sieger bekommt einen Platz in der Europa League. Holt ihn ein Team, das über die Liga sowieso nach Europa kommt, rutscht der Platz in der Tabelle nach unten: Platz ${z.ecl + ez.clEnd - z.cl} spielt dann Europa League, Platz ${z.ecl + 1 + ez.clEnd - z.cl} Conference League. ${who}`, ez.cupShift]);
  } else {
    items.push([lg.cup, `Der Sieger bekommt einen Platz in der Europa League${lg.cup2 ? `, der Sieger im ${esc(lg.cup2)}` : ""}. Holt ihn ein Team, das über die Liga sowieso nach Europa kommt, rutscht der Platz in der Tabelle nach unten (Platz ${z.ecl} in die Europa League, Platz ${z.ecl + 1} in die Conference League). Das passiert fast jedes Jahr.`, true]);
  }
  // 2. UEFA-Wertung
  if (ez.me) {
    const second = ez.rk.find((x) => x.rank === (ez.me.rank <= 2 ? 3 : 2));
    const gap = second ? Math.abs(ez.me.pts - second.pts).toLocaleString("de-DE", { maximumFractionDigits: 3 }) : null;
    items.push(["Extra-Platz durch die UEFA-Wertung", `Die zwei Länder mit der besten UEFA-Wertung dieser Saison bekommen einen ${z.cl + 1}. Platz in der Champions League. ${esc(lg.country)} ist gerade <b>${ez.me.rank}.</b> (${ez.me.pts.toLocaleString("de-DE", { maximumFractionDigits: 3 })} Punkte${gap ? `, ${ez.me.rank <= 2 ? "Vorsprung auf Platz 3" : "Rückstand auf Platz 2"}: ${gap}` : ""}). ${ez.eps ? `Stand jetzt spielt also auch Platz ${z.cl + 1} Champions League.` : `Stand jetzt bleibt es bei ${z.cl} Plätzen.`}${ez.src === "schaetzung" ? " <span class=\"dim\">(eigene Schätzung nur aus den Ergebnissen, ohne Bonuspunkte)</span>" : ""}`, ez.eps]);
  } else {
    items.push(["Extra-Platz durch die UEFA-Wertung", `Die zwei Länder mit der besten UEFA-Wertung dieser Saison bekommen einen ${z.cl + 1}. Platz in der Champions League. Die Wertung ist gerade nicht abrufbar.`, false]);
  }
  // 3. Europapokal-Sieger
  const alive = (c) => (ez.cups[c]?.mine || []).slice().sort((a, b) => ez.posOf[a] - ez.posOf[b]);
  const lines = [["Champions League", "ucl"], ["Europa League", "uel"], ["Conference League", "uecl"]].filter(([, c]) => alive(c).length)
    .map(([n, c]) => `${n}: ${ez.cups[c].champion ? `<b>Sieger ${nm(ez.cups[c].champion)}</b>` : alive(c).map(nm).join(", ")}`);
  items.push(["Europapokal-Sieger", `Wer die Champions League oder die Europa League gewinnt, spielt nächste Saison sicher Champions League, der Sieger der Conference League sicher Europa League. Steht so ein Team in der Liga hinter den Champions-League-Plätzen, kommt es zusätzlich dazu und sein Platz in der Tabelle rückt nach unten weiter. ${lines.length ? `Noch dabei: ${lines.join(" · ")}.` : "Aus dieser Liga ist niemand mehr dabei."}`, lines.length > 0]);
  const legend = `<div class="zlegend"><span><span class="zone z-cl"></span>Champions League</span><span><span class="zone z-el"></span>Europa League</span><span><span class="zone z-ecl"></span>Conference League</span><span><span class="zone maybe"></span>möglich</span>${z.playoff ? `<span><span class="zone z-pl"></span>Relegation</span>` : ""}<span><span class="zone z-rel"></span>Abstieg</span></div>`;
  return legend + `<div class="h">Wer noch nach Europa rutschen kann</div><div class="card euro">${items.map(([t, txt, on]) => `<div class="eitem ${on ? "on" : ""}"><b>${esc(t)}</b><p>${txt}</p></div>`).join("")}
    <p class="note" style="margin:8px 0 0">Zweifarbige Balken: sicher die untere Farbe, möglich die obere. Gestrichelt: nur Europa, wenn Plätze nach unten rutschen. Stand: Regeln der UEFA wie in den letzten Jahren${z.playoff ? `, Platz ${z.playoff} spielt Relegation gegen ein Team aus der 2. Liga` : ""}.</p></div>`;
}
async function vCupTabelle() {
  const { teams, matches } = await base();
  const d = await L("matches.json"), ties = d?.ties || [], lg = league();
  if (!matches.length) return `<div class="empty">Noch keine Daten für ${esc(lg.name)}.</div>`;
  const lp = matches.filter((m) => m.rk === "lp");
  const hasLp = lg.uefa && lp.length;
  const mode = hasLp ? S.cupTbl || "liga" : "ko";
  const seg = hasLp ? `<div class="seg">${[["liga", "Ligaphase"], ["ko", "K.-o.-Runde"]].map(([k, l]) => `<button class="${mode === k ? "on" : ""}" data-cuptbl="${k}">${l}</button>`).join("")}</div>` : "";
  const go_ = (id) => (teams[id]?.lg ? `class="tap" data-go="#/${teams[id].lg}/team/${id}"` : "");
  if (mode === "liga") {
    const ids = [...new Set(lp.flatMap((m) => [m.hid, m.aid]))];
    const rows = computeTable(lp, Object.fromEntries(ids.map((id) => [id, teams[id] || { name: id }])));
    const zc = (p) => (p <= 8 ? "z-cl" : p <= 24 ? "z-pl" : "z-out");
    const body = rows.map((r) => `<tr ${go_(r.id)}><td class="l"><span class="zone ${zc(r.pos)}"></span>${r.pos}</td><td class="l teamc full ${r.t.lg === "bl1" ? "de" : ""}"><div class="row">${crest(r.t, "sm")}<span>${esc(r.t.name || r.t.short)}</span></div></td><td>${r.p}</td><td>${r.gf}:${r.ga}</td><td class="${r.gd > 0 ? "pos" : r.gd < 0 ? "neg" : ""}">${sign(r.gd, 0)}</td><td><b>${r.pts}</b></td></tr>`).join("");
    return seg + `<div class="tblwrap"><table class="tbl fit"><colgroup><col style="width:38px"><col><col style="width:28px"><col style="width:54px"><col style="width:40px"><col style="width:36px"></colgroup>
      <thead><tr><th class="l">#</th><th class="l">Team</th><th>Sp</th><th>Tore</th><th>Diff</th><th>Pkt</th></tr></thead><tbody>${body}</tbody></table></div>
      <div class="zlegend"><span><span class="zone z-cl"></span>Platz 1–8: direkt im Achtelfinale</span><span><span class="zone z-pl"></span>9–24: Playoffs</span><span><span class="zone z-out"></span>25–36: raus</span></div>
      <p class="note">Bundesliga-Teams sind grün geschrieben. Tippe auf ein Team aus den Top-5-Ligen für seine Seite.</p>`;
  }
  const ko = ties.filter((t) => t.rk !== "lp");
  if (!ko.length) return seg + `<div class="empty">Die K.-o.-Runde hat noch nicht begonnen.</div>`;
  const byMd = {};
  for (const t of ko) (byMd[t.md] ??= []).push(t);
  const mById = Object.fromEntries(matches.map((m) => [m.id, m]));
  const out = Object.keys(byMd).map(Number).sort((a, b) => b - a).map((md) => {
    const ts = byMd[md];
    return `<div class="h">${esc(ts[0].round)}</div><div class="card tight list">${ts.map((t) => {
      const A = teams[t.a] || { name: t.a }, B = teams[t.b] || { name: t.b };
      const legs = t.legs.map((id) => mById[id]).filter(Boolean);
      const legTxt = legs.length > 1 ? legs.map((m) => (m.hg != null ? `${m.hid === t.a ? m.hg : m.ag}:${m.hid === t.a ? m.ag : m.hg}` : dt(m.kickoff, { day: "numeric", month: "short" }))).join(" · ") : legs[0]?.state === "pre" ? dt(legs[0].kickoff, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
      const cls = (id) => (t.winner ? (t.winner === id ? "win" : "loser") : "");
      return `<a class="tie tap" href="#/${S.lg}/spiel/${t.legs[t.legs.length - 1]}">
        <span class="tn l ${cls(t.a)} ${A.lg === "bl1" && lg.uefa ? "de" : ""}"><span class="ell">${esc(A.short || A.name)}</span>${crest(A, "sm")}</span>
        <span class="ts"><b>${t.agg ? t.agg.join(":") : "–:–"}</b>${t.pens ? `<small>i. E. ${t.pens.join(":")}</small>` : ""}${legTxt ? `<small>${legTxt}</small>` : ""}</span>
        <span class="tn r ${cls(t.b)} ${B.lg === "bl1" && lg.uefa ? "de" : ""}">${crest(B, "sm")}<span class="ell">${esc(B.short || B.name)}</span></span></a>`;
    }).join("")}</div>`;
  }).join("");
  return seg + out + `<p class="note">Bei Hin- und Rückspiel steht in der Mitte das Gesamtergebnis, darunter die einzelnen Spiele. Fett = weiter.</p>`;
}
async function cupPreview(m, h, a) {
  const { teams, matches } = await base();
  let out = "";
  if (m.tie && m.leg === 2) {
    const first = matches.find((x) => x.tie && x.leg === 1 && [x.hid, x.aid].sort().join() === [m.hid, m.aid].sort().join() && x.rk === m.rk);
    if (first?.hg != null) out += `<div class="h">Hinspiel</div>${matchCard(first, teams)}`;
  }
  return out;
}

/* ================================================================ Team */
const TEAM_GROUPS = {
  angriff: ["Angriff", [["gf", "Tore"], ["xg", "Expected Goals (xG)", 2], ["npxg", "xG ohne Elfmeter", 2], ["totalShots", "Schüsse"], ["shotsOnTarget", "Schüsse aufs Tor"], ["sotPct", "Schussgenauigkeit", "%"], ["conv", "Chancenverwertung", "%"], ["blockedShots", "Geblockte Schüsse"], ["wonCorners", "Ecken"], ["penGoals", "Elfmetertore"], ["offsides", "Abseits", 0, true]]],
  abwehr: ["Abwehr", [["ga", "Gegentore", 0, true], ["opp_xg", "xG gegen (xGA)", 2, true], ["opp_totalShots", "Schüsse gegen", 0, true], ["opp_shotsOnTarget", "Schüsse aufs Tor gegen", 0, true], ["saves", "Paraden"], ["savePct", "Paradenquote", "%"], ["totalTackles", "Tacklings"], ["tacklePct", "Erfolgreiche Tacklings", "%"], ["interceptions", "Abgefangene Bälle"], ["totalClearance", "Klärungen"]]],
  passen: ["Ballbesitz & Pässe", [["possessionPct", "Ballbesitz Ø", "%"], ["totalPasses", "Pässe"], ["accuratePasses", "Angekommene Pässe"], ["passPct", "Passquote", "%"], ["totalCrosses", "Flanken"], ["crossPct", "Flankenquote", "%"], ["totalLongBalls", "Lange Bälle"], ["longPct", "Quote lange Bälle", "%"]]],
  disziplin: ["Disziplin", [["foulsCommitted", "Fouls", 0, true], ["yellowCards", "Gelbe Karten", 0, true], ["redCards", "Rote Karten", 0, true]]],
  erwartet: ["Erwartete Werte", [["gd", "Tordifferenz", "d0"], ["xgd", "xG-Differenz", "d2"], ["fin", "Tore minus xG (Abschlussstärke)", "d2"], ["gkd", "xG gegen minus Gegentore (Abwehr/Torwart)", "d2"], ["xpts", "Expected Points (xPts)", 2], ["xgot", "xGOT (aufs Tor)", 2], ["opp_xgot", "xG aufs Tor gegen", 2, true]]],
};
function teamDerived(ts) {
  if (!ts) return null;
  return { ...ts, passPct: ts.totalPasses ? (ts.accuratePasses / ts.totalPasses) * 100 : null, crossPct: ts.totalCrosses ? (ts.accurateCrosses / ts.totalCrosses) * 100 : null,
    tacklePct: ts.totalTackles ? (ts.effectiveTackles / ts.totalTackles) * 100 : null, longPct: ts.totalLongBalls ? (ts.accurateLongBalls / ts.totalLongBalls) * 100 : null,
    sotPct: ts.totalShots ? (ts.shotsOnTarget / ts.totalShots) * 100 : null, conv: ts.totalShots ? (ts.gf / ts.totalShots) * 100 : null,
    savePct: ts.opp_shotsOnTarget ? (ts.saves / ts.opp_shotsOnTarget) * 100 : null,
    gd: (ts.gf || 0) - (ts.ga || 0), xgd: (ts.xg || 0) - (ts.opp_xg || 0), fin: (ts.gf || 0) - (ts.xg || 0), gkd: (ts.opp_xg || 0) - (ts.ga || 0) };
}
const AVG_KEYS = new Set(["possessionPct", "passPct", "crossPct", "tacklePct", "longPct", "sotPct", "conv", "savePct"]);
function rankOf(all, id, key, lowerBetter) {
  const val = (t) => (AVG_KEYS.has(key) ? t[key] || 0 : (t[key] || 0) / (t.games || 1));
  const arr = Object.entries(all).map(([tid, t]) => [tid, val(t)]).sort((a, b) => (lowerBetter ? a[1] - b[1] : b[1] - a[1]));
  return arr.findIndex(([tid]) => tid === id) + 1;
}

async function vTeam(id) {
  const { teams, matches } = await base();
  const t = teams[id];
  if (!t) return `<div class="empty">Team nicht gefunden.</div>`;
  setTitle(esc(t.name));
  const [tsAll, squads, players, elo, fc, der, clubs] = await Promise.all([L("teamstats.json"), L("squads.json"), L("players.json"), load("elo.json"), L("forecast.json"), L("derived.json"), L("clubs.json")]);
  const table = computeTable(matches, teams);
  const row = table.find((r) => r.id === id) || {};
  const e = elo?.[S.lg]?.find((x) => x.team === t.name);
  const sim = fc?.season?.find((x) => x.team === t.name);
  const d = der?.teams?.[t.name];
  const all = Object.fromEntries(Object.entries(tsAll || {}).map(([k, v]) => [k, teamDerived(v)]));
  const ts = all[id];
  const sq = squads?.[id] || [];
  const totalMv = sq.reduce((s, p) => s + (p.mv || 0), 0);
  const hero = `<div class="hero" style="--c1:${t.color}66;--c2:${t.alt}22"><div class="row" style="gap:14px">${crest(t, "lg2")}<div class="grow"><div style="font-size:21px;font-weight:800;line-height:1.15">${esc(t.name)}</div>
    <div class="muted small" style="margin-top:3px">${row.pos ? `${row.pos}. Platz · ${row.pts} Punkte` : ""}${e ? ` · Elo ${e.elo}` : ""}</div><div style="margin-top:6px">${formHtml(row.res)}</div></div><button class="favbtn ${isFav(id) ? "on" : ""}" data-fav="${id}" aria-label="Favorit">${isFav(id) ? "★" : "☆"}</button></div></div>`;
  const tabs = [["uebersicht", "Übersicht"], ["profil", "Profil"], ["stats", "Statistiken"], ["kader", `Kader${sq.length ? " (" + sq.length + ")" : ""}`], ["spiele", "Spiele"], ["verlauf", "Serien & Verlauf"], ["prognose", "Prognose"], ["verein", "Verein & Stadion"], ["news", "News"]];
  const seg = `<div class="seg">${tabs.map(([k, l]) => `<button class="${S.teamTab === k ? "on" : ""}" data-ttab="${k}">${l}</button>`).join("")}</div>`;
  const mine = matches.filter((m) => m.hid === id || m.aid === id).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  let body = "";

  if (S.teamTab === "stats") {
    if (!ts) return hero + seg + `<div class="empty">Noch keine Spielstatistiken.</div>`;
    const grp = S.teamStatGroup;
    const gseg = `<div class="seg sub">${Object.entries(TEAM_GROUPS).map(([k, [l]]) => `<button class="${grp === k ? "on" : ""}" data-tgrp="${k}">${l}</button>`).join("")}</div>`;
    const n = Object.keys(all).length;
    const rows = TEAM_GROUPS[grp][1].map(([k, l, fmt, low]) => {
      const tot = ts[k], pg = AVG_KEYS.has(k) ? null : (tot || 0) / (ts.games || 1);
      const rk = rankOf(all, id, k, low);
      const pc = Math.round(((n - rk) / Math.max(1, n - 1)) * 100);
      const v = fmt === "d0" ? sign(tot, 0) : fmt === "d2" ? sign(tot, 2) : fmt === "%" ? Math.round(tot || 0) + "%" : fmt === 2 ? f1(tot) : int(tot);
      return `<div class="kv tap"${rkAttr("t", k, id)}><span class="k">${l}<div class="tiny dim">${pg != null ? `${typeof fmt === "string" && fmt[0] === "d" ? sign(pg, 2) : f2(pg)} pro Spiel` : "Saisonschnitt"}</div></span><span class="v">${v}</span>
        <span class="pct"><div class="pbar"><i style="width:${Math.max(4, pc)}%;background:${pc >= 70 ? "var(--win)" : pc >= 40 ? "var(--blue)" : "var(--red)"}"></i></div><div class="ptxt">Platz ${rk}</div></span></div>`;
    }).join("");
    body = gseg + `<div class="card tight list">${rows}</div><p class="note">Saisonwerte aus ${ts.games} Ligaspielen. Der Balken zeigt den Rang in der Liga, pro Spiel gerechnet. Tippe auf einen Wert für die komplette Rangliste aller Teams.</p>`;
    if (grp === "angriff" && d?.forBy) body += `<div class="h">Tore nach Spielminute</div><div class="card">${buckets(d.forBy, d.againstBy, der.buckets)}</div>`;
    if (grp === "erwartet") body += xgChart(mine.filter((m) => m.finished && m.xg), id);
  } else if (S.teamTab === "kader") {
    if (!sq.length) body = `<div class="empty">Kader wird beim nächsten Volllauf geladen.</div>`;
    else {
      const pstats = Object.fromEntries((players || []).map((p) => [p.id, p]));
      const groups = { G: [], D: [], M: [], F: [], "?": [] };
      sq.forEach((p) => groups[posGroup(p.pos)].push(p));
      const ages = sq.filter((p) => p.age);
      body = `<div class="kpis"><div class="kpi"><b>${sq.length}</b><span>Spieler</span></div><div class="kpi"><b>${ages.length ? f1(ages.reduce((s, p) => s + p.age, 0) / ages.length) : "–"}</b><span>Ø Alter</span></div><div class="kpi"><b>${totalMv ? mvFmt(totalMv).replace(" €", "") : "–"}</b><span>Kaderwert</span></div></div>`;
      for (const [g, list] of Object.entries(groups)) {
        if (!list.length) continue;
        body += `<div class="h">${POS_DE[g] || "Weitere"}</div><div class="card tight list sq">${list.sort((a, b) => (b.mv || 0) - (a.mv || 0)).map((p) => {
          const st = pstats[p.id];
          return `<a class="li tap" href="#/${S.lg}/spieler/${p.id}">${photo(p)}<div class="grow"><div class="ell" style="font-weight:600">${esc(p.name)}</div>
            <div class="meta">${p.no ? `#${esc(p.no)} ·` : ""} ${p.flag ? `<img class="flag" src="${esc(p.flag)}" alt="">` : ""}${p.age ? ` ${p.age} J.` : ""}${st ? ` · ${st.apps} Sp. · ${st.g || 0} T · ${st.a || 0} V` : ""}${p.injury ? ` · <span class="neg">${esc(p.injury)}</span>` : ""}</div></div>
            <div class="mv">${p.mv ? mvFmt(p.mv) : ""}</div></a>`;
        }).join("")}</div>`;
      }
      body += `<p class="note">Marktwerte: StatsHub, täglich werden rund 100 Spieler aufgefrischt; wo noch nichts da ist, Transfermarkt-Stand Juni 2026. Fotos: Transfermarkt-Datensatz (Juni 2026), Neuzugänge haben deshalb teils noch kein Foto.</p>`;
    }
  } else if (S.teamTab === "spiele") {
    body = `<div class="card tight list">${mine.map((m) => {
      const home = m.hid === id, opp = teams[home ? m.aid : m.hid] || {};
      const gf = home ? m.hg : m.ag, ga = home ? m.ag : m.hg;
      const res = m.finished ? (gf > ga ? "W" : gf === ga ? "D" : "L") : null;
      return `<a class="li tap" href="#/${S.lg}/spiel/${m.id}"><span class="dim small" style="width:24px">${m.md}.</span><span class="small muted" style="width:44px">${m.timeValid === false && !m.finished ? "offen" : dt(m.kickoff, { day: "2-digit", month: "2-digit" })}</span>
        <span class="tiny dim" style="width:12px">${home ? "H" : "A"}</span>${crest(opp, "sm")}<span class="grow ell">${esc(opp.short || opp.name || "")}</span>
        ${m.xg && m.finished ? `<span class="tiny dim">xG ${f1(home ? m.xg[0] : m.xg[1])}:${f1(home ? m.xg[1] : m.xg[0])}</span>` : ""}
        ${res ? `<span class="form"><i class="${res}" style="width:34px">${gf}:${ga}</i></span>` : `<span class="small muted">${m.state === "in" ? `<span class="badge live">Live</span>` : timeStr(m)}</span>`}</a>`;
    }).join("")}</div>`;
  } else if (S.teamTab === "verlauf") {
    body = d ? teamVerlauf(d, der, id) : `<div class="empty">Noch keine Daten.</div>`;
  } else if (S.teamTab === "verein") {
    body = vereinHtml(t, clubs?.[id], sq, totalMv);
  } else if (S.teamTab === "news") {
    const nj = await L("news.json");
    const its = (nj?.items || []).filter((x) => (x.teams || []).includes(id));
    body = its.length ? newsList(its, teams) : `<div class="empty">Gerade keine Schlagzeilen zu ${esc(t.short || t.name)}.</div>`;
  } else {
    const next = mine.find((m) => m.state !== "post");
    const last = mine.filter((m) => m.finished).slice(-3).reverse();
    const top = (players || []).filter((p) => p.tid === id).sort((a, b) => (b.g || 0) - (a.g || 0) || (b.xg || 0) - (a.xg || 0)).slice(0, 5);
    const tblGo = ` data-rk data-go="#/${S.lg}/tabelle"`;
    const gd = (row.gf ?? 0) - (row.ga ?? 0), xgd = ts ? ts.xg - ts.opp_xg : null;
    const fm = await L("fotmob.json");
    const allVals = `${ts ? `<div class="kpis four">${[["xG", f1(ts.xg), "xg"], ["xG gegen", f1(ts.opp_xg), "opp_xg"], ["xPts", f1(ts.xpts), "xpts"], ["Ballbesitz", Math.round(ts.possessionPct) + "%", "possessionPct"]].map(([l, v, k]) => `<div class="kpi tap"${rkAttr("t", k, id)}><b>${v}</b><span>${l}</span></div>`).join("")}</div>` : ""}
      ${await teamDflKpis(id, mine)}${await teamOpta(id, teams)}`;
    const zn = row.pos ? zoneOf(row.pos) : "", ZN = { "z-cl": ["Champions L.", "var(--blue)"], "z-el": ["Europa L.", "var(--orange)"], "z-ecl": ["Conference L.", "#b48cff"], "z-pl": ["Relegation", "var(--amber)"], "z-rel": ["Abstieg", "var(--red)"] }[zn];
    const cls = (v) => (v > 0 ? "pos" : v < 0 ? "neg" : "");
    const kpiHtml = `<div class="kpis four big">${[["Platz", row.pos ?? "–", tblGo, ZN ? `color:${ZN[1]}` : "", ZN ? ZN[0] : "Platz"], ["Punkte", row.pts ?? "–", tblGo], ["Tordifferenz", sign(gd, 0), rkAttr("t", "gd", id), "", "Tordiff.", cls(gd)], ["xG-Differenz", xgd == null ? "–" : sign(xgd), rkAttr("t", "xgd", id), "", "xG-Diff.", cls(xgd)]]
      .map(([l, v, a, st, lab, c]) => `<div class="kpi tap"${a}${ZN && l === "Platz" ? ` style="box-shadow:inset 0 -3px 0 ${ZN[1]}"` : ""}><b class="${c || ""}" style="${st || ""}">${v}</b><span>${lab || l}</span></div>`).join("")}</div>`;
    const profHtml = `${ts ? teamProfile(id, all, fm, der, teams, table) : ""}
      ${fold("team-alle", "Alle Werte", "Elo-Kurve, xG, xPts, Laufwerte und Opta-Werte mit Ligaplatz", `<div class="kpis four" style="margin-top:0">${[["Tore", `${row.gf ?? 0}:${row.ga ?? 0}`, rkAttr("t", "gf", id)], ["Elo", e?.elo ?? "–", rkAttr("te", "elo", id)]].map(([l, v, a]) => `<div class="kpi tap"${a}><b>${v}</b><span>${l}</span></div>`).join("")}</div>${allVals}`)}`;
    const matchHtml = `${next ? `<div class="h">Nächstes Spiel</div>${matchCard(next, teams)}` : ""}
      ${last.length ? `<div class="h">Letzte Spiele</div>${last.map((m) => matchCard(m, teams)).join("")}` : ""}
      `;
    const topHtml = `${top.length ? `<div class="h">Top-Torschützen</div><div class="card tight list">${top.map((p) => `<a class="li tap" href="#/${S.lg}/spieler/${p.id}">${photo(p)}<span class="grow ell" style="font-weight:600">${esc(p.name)}</span><span class="small muted">xG ${f1(p.xg)}</span><b style="width:28px;text-align:right">${p.g || 0}</b></a>`).join("")}</div>` : ""}`;
    const simHtml = `${sim ? `<div class="h">Saisonprognose</div><div class="card"><div class="kpis" style="margin:0 0 12px">${[["Meister", sim.title], ["Champions L.", sim.cl], ["Abstieg", sim.rel]].map(([l, v]) => `<div class="kpi" style="background:var(--card2)"><b>${v >= 99.95 ? "✓" : v < 0.05 ? "–" : f1(v) + "%"}</b><span>${l}</span></div>`).join("")}</div>
        <div class="posdist">${sim.posDist.map((v, i) => `<div><i style="height:${Math.min(100, v * 1.5)}%"></i><span>${i + 1}</span></div>`).join("")}</div><div class="note">Wahrscheinlichkeit für jede Endplatzierung aus 10.000 simulierten Saisons</div></div>` : ""}`;

    body = S.teamTab === "profil" ? profHtml : S.teamTab === "prognose" ? (simHtml.trim() || `<div class="empty">Noch keine Saisonprognose.</div>`) : kpiHtml + matchHtml + topHtml;
  }
  return hero + seg + body;
}

/* Aufklappbarer Abschnitt; offen/zu bleibt beim Neuzeichnen erhalten */
const OPEN = new Set(JSON.parse(sessionStorage.getItem("open") || "[]"));
const fold = (key, title, sub, inner) => `<details class="fold" data-fold="${key}"${OPEN.has(key) ? " open" : ""}><summary><span class="grow"><b>${esc(title)}</b>${sub ? `<span class="tiny muted">${esc(sub)}</span>` : ""}</span><i class="chev"></i></summary><div class="foldin">${inner}</div></details>`;
document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (!(d instanceof HTMLDetailsElement) || !d.dataset.fold) return;
  d.open ? OPEN.add(d.dataset.fold) : OPEN.delete(d.dataset.fold);
  sessionStorage.setItem("open", JSON.stringify([...OPEN]));
}, true);

/* Team-Steckbrief: Stärken/Schwächen-Chips und ein Radar statt langer Zahlenlisten */
// [Quelle, Schlüssel, Index (nur FotMob), Text gut, Text schlecht, weniger ist besser]
const TEAM_CHIPS = [["t", "gf", 0, "Tore"], ["t", "xg", 0, "xG"], ["t", "totalShots", 0, "Schüsse"], ["t", "conv", 0, "Chancenverwertung"], ["tf", "bc", 0, "Großchancen"],
  ["tf", "boxTouches", 0, "Strafraumkontakte"], ["t", "possessionPct", 0, "Ballbesitz"], ["t", "passPct", 0, "Passquote"], ["tf", "possWonAtt", 0, "Ballgewinne vorne"],
  ["t", "ga", 0, "wenig Gegentore", "viele Gegentore", true], ["t", "opp_xg", 0, "wenig xG zugelassen", "viel xG zugelassen", true], ["t", "opp_totalShots", 0, "wenig Schüsse zugelassen", "viele Schüsse zugelassen", true],
  ["t", "savePct", 0, "Paradenquote"], ["t", "interceptions", 0, "Abgefangene Bälle"], ["t", "wonCorners", 0, "Ecken"], ["tf", "bcm", 0, "wenig Großchancen vergeben", "viele Großchancen vergeben", true],
  ["t", "foulsCommitted", 0, "wenig Fouls", "viele Fouls", true],
  ["t", "fin", 0, "trifft öfter als die xG erwarten", "trifft seltener als die xG erwarten"], ["t", "gkd", 0, "weniger Gegentore als xG gegen", "mehr Gegentore als xG gegen"],
  ["tv", "ptsLostFromLead", 0, "kaum Führungen verspielt", "viele Punkte nach Führung verspielt", true], ["tv", "ptsFromBehind", 0, "viele Punkte nach Rückstand", "kaum Punkte nach Rückstand"],
  ["tv", "lateGoals", 0, "viele Tore ab der 80.", "kaum Tore ab der 80."], ["tv", "lateConceded", 0, "kaum Gegentore ab der 80.", "viele Gegentore ab der 80.", true],
  ["tv", "htLeadWon", 0, "Halbzeitführung fast immer gehalten", "Halbzeitführungen oft nicht gehalten"], ["tv", "homePts", 0, "Heimstärke", "Heimschwäche"], ["tv", "awayPts", 0, "Auswärtsstärke", "Auswärtsschwäche"],
  ["tv", "form5", 0, "Form der letzten 5 Spiele", "schwache Form zuletzt"], ["tv", "cleanSheets", 0, "oft zu null", "selten zu null"]];
const TEAM_RADAR = [["t", "gf", 0, "Tore"], ["t", "xg", 0, "xG"], ["t", "totalShots", 0, "Schüsse"], ["tf", "bc", 0, "Groß-chancen"], ["tf", "boxTouches", 0, "Strafraum-kontakte"],
  ["t", "possessionPct", 0, "Ball-besitz"], ["t", "passPct", 0, "Passquote"], ["tf", "possWonAtt", 0, "Ball-gewinne vorne"], ["t", "opp_xg", 0, "wenig xG-gegen", 0, true], ["t", "ga", 0, "wenig Gegen-tore", 0, true]];
function teamRank(src, k, i, lower, id, all, fm, der, teams) {
  if (src === "tv") {
    if (!der?.teams || !TV[k]) return null;
    const byName = Object.fromEntries(Object.values(teams || {}).map((t) => [t.name, t.id]));
    const vals = {}; for (const [name, t] of Object.entries(der.teams)) if (byName[name]) vals[byName[name]] = TV[k][1](t);
    const v = vals[id]; if (v == null) return null;
    const arr = Object.values(vals).filter((x) => x != null);
    return { rk: 1 + arr.filter((x) => (lower ? x < v : x > v)).length, n: arr.length };
  }
  if (src === "t") { const n = Object.keys(all).length; return all[id]?.[k] == null ? null : { rk: rankOf(all, id, k, lower), n }; }
  const T = fm?.teams || {}, v = T[id]?.[k]?.[i];
  if (v == null) return null;
  const vals = Object.values(T).map((x) => x[k]?.[i]).filter((x) => x != null);
  return { rk: 1 + vals.filter((x) => (lower ? x < v : x > v)).length, n: vals.length };
}
function teamProfile(id, all, fm, der, teams) {
  const good = [], bad = [];
  for (const [src, k, i, lGood, lBad, lower] of TEAM_CHIPS) {
    const r = teamRank(src, k, i, lower, id, all, fm, der, teams);
    if (!r) continue;
    const a = src === "tf" ? rkAttr("tf", k, i, id) : rkAttr(src, k, id);
    if (r.rk <= 3) good.push([r.rk, `<span class="chip good tap"${a}><b>${r.rk}.</b>${esc(lGood)}</span>`]);
    else if (r.rk >= r.n - 2) bad.push([r.n - r.rk, `<span class="chip bad tap"${a}><b>${r.rk}.</b>${esc(lBad || lGood)}</span>`]);
  }
  const chips = (arr, n) => arr.sort((x, y) => x[0] - y[0]).slice(0, n).map((x) => x[1]).join("");
  const radar = TEAM_RADAR.map(([src, k, i, l, , lower]) => {
    const r = teamRank(src, k, i, lower, id, all, fm);
    return r ? { l, pc: Math.round(((r.n - r.rk) / Math.max(1, r.n - 1)) * 100), href: src === "t" ? rkHref("t", k, id) : rkHref("tf", k, i, id) } : null;
  }).filter(Boolean);
  return `${good.length || bad.length ? `<div class="h">Stärken und Schwächen</div><div class="card"><div class="chips">${chips(good, 7)}${chips(bad, 5)}</div><div class="tiny muted" style="margin-top:8px">Grün: Top 3 der Liga. Rot: unter den letzten 3. Die Zahl ist der Ligaplatz.</div></div>` : ""}
    ${radar.length >= 5 ? `<div class="h">Profil im Ligavergleich</div><div class="card tight"><div class="pizza">${pizzaSvg(radar)}</div><div class="tiny muted" style="padding:0 14px 12px">Je weiter außen und grüner, desto besser im Vergleich zur Liga (100 = bester Wert, 0 = schlechtester). Tippe auf ein Stück für die Rangliste.</div></div>` : ""}`;
}

const OPTA_T = [["rating", 0, "FotMob-Bewertung", 2], ["xg", 0, "xG (Opta)", 1], ["xga", 0, "xG gegen (Opta)", 1, true], ["bc", 0, "Großchancen", 0], ["bcm", 0, "Großchancen vergeben", 0, true],
  ["boxTouches", 0, "Ballkontakte im Strafraum", 0], ["accPass", 0, "Angekommene Pässe pro Spiel", 0], ["accPass", 1, "Passquote", "%"],
  ["longBalls", 1, "Quote lange Bälle", "%"], ["crosses", 1, "Flankenquote", "%"], ["possWonAtt", 0, "Ballgewinne im letzten Drittel pro Spiel", 1], ["int", 0, "Abgefangene Bälle pro Spiel", 2],
  ["clear", 0, "Klärungen pro Spiel", 2], ["saves", 0, "Paraden pro Spiel", 2], ["fouls", 0, "Fouls pro Spiel", 1, true], ["cleanSheets", 0, "Zu-null-Spiele", 0]];
async function teamOpta(id, teams) {
  const fm = await L("fotmob.json");
  const mine = fm?.teams?.[id];
  if (!mine) return "";
  const all = Object.values(fm.teams);
  const rows = OPTA_T.map(([k, i, l, fmt, lower]) => {
    const v = mine[k]?.[i];
    if (v == null) return "";
    const rank = 1 + all.filter((x) => x[k]?.[i] != null && (lower ? x[k][i] < v : x[k][i] > v)).length;
    const disp = fmt === "%" ? Math.round(v) + "%" : fmt === 2 ? f2(v) : fmt === 1 ? f1(v) : int(v);
    return `<div class="kv tap"${rkAttr("tf", k, i, id)}><span class="k">${l}</span><span class="v">${disp}</span><span class="pct"><span class="dim small">${rank}.</span></span></div>`;
  }).join("");
  return rows ? `<div class="h">Opta-Werte (FotMob)</div><div class="card tight list">${rows}</div><p class="note">Rechts: Platz in der Liga. Quelle: FotMob/Opta über den Daten-Knopf.</p>` : "";
}
async function teamDflKpis(id, mine) {
  const agg = await dflTeamAgg(mine);
  const a = agg?.[id];
  if (!a) return "";
  return `<div class="kpis four">${[["Ø km/Spiel", f1(a.km), "km"], ["Ø km Gegner", f1(a.kmOpp), "kmOpp"], ["Ø Sprints", int(a.spr), "spr"], ["xG (DFL)", f1(a.xg), "xg"]].map(([l, v, k]) => `<div class="kpi tap"${rkAttr("td", k, id)}><b>${v}</b><span>${l}</span></div>`).join("")}</div>`;
}
function vereinHtml(t, c, sq, totalMv) {
  if (!c) return `<div class="empty">Vereins- und Stadioninfos werden beim nächsten Datenlauf geladen.</div>`;
  const st = c.stadium || {}, cl = c.club || {}, at = c.attendance;
  const ages = sq.map((p) => p.age).filter(Boolean), avgAge = ages.length ? ages.reduce((a, b) => a + b, 0) / ages.length : null;
  const foreign = sq.filter((p) => p.nat && !["Germany", "Deutschland"].includes(p.nat)).length;
  const maps = st.lat ? `https://www.openstreetmap.org/?mlat=${st.lat}&mlon=${st.lon}#map=16/${st.lat}/${st.lon}` : `https://www.openstreetmap.org/search?query=${encodeURIComponent((st.name || "") + " " + (st.city || ""))}`;
  const fill = at && st.capacity ? Math.min(100, Math.round((at.avg / st.capacity) * 100)) : null;
  return `<div class="card tight stadium">${st.img ? `<img src="${esc(st.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
      <div style="padding:14px"><div style="font-size:18px;font-weight:800">${esc(st.name || "Stadion")}</div><div class="small muted">${esc(st.city || "")}</div></div></div>
    <div class="kpis four">${[["Plätze", st.capacity ? int(st.capacity) : "–"], ["Eröffnet", st.opened || "–"], ["Zuschauer Ø", at ? int(at.avg) : "–"], ["Auslastung", fill != null ? fill + "%" : "–"]].map(([l, v]) => `<div class="kpi"><b style="font-size:15px">${v}</b><span>${l}</span></div>`).join("")}</div>
    ${at ? `<p class="note" style="margin-top:-4px">Zuschauerzahlen aus ${at.games} Heimspielen dieser Saison, Rekord: ${int(at.max)}.</p>` : ""}
    ${st.extract ? `<div class="card small" style="line-height:1.55">${esc(st.extract)}</div>` : ""}
    <div class="row" style="gap:8px;margin:0 0 14px"><a class="btn" href="${maps}" target="_blank" rel="noopener">Karte & Anfahrt</a>${st.url ? `<a class="btn" href="${esc(st.url)}" target="_blank" rel="noopener">Stadion auf Wikipedia</a>` : ""}</div>
    <div class="h">Verein</div>
    <div class="card"><div class="row" style="gap:12px;margin-bottom:10px">${crest(t, "lg2")}<div><div style="font-weight:800">${esc(t.name)}</div><div class="small muted">${cl.founded ? `gegründet ${cl.founded}` : ""}</div></div></div>
      <div class="kpis" style="margin:0 0 10px">${[["Kaderwert", totalMv ? mvFmt(totalMv).replace(" €", "") : "–"], ["Ø Alter", avgAge ? f1(avgAge) : "–"], ["Legionäre", sq.length ? foreign : "–"]].map(([l, v]) => `<div class="kpi" style="background:var(--card2)"><b style="font-size:15px">${v}</b><span>${l}</span></div>`).join("")}</div>
      ${cl.extract ? `<div class="small" style="line-height:1.55;color:#c3cdd6">${esc(cl.extract)}</div>` : ""}
      ${cl.url ? `<a class="btn" style="margin-top:12px" href="${esc(cl.url)}" target="_blank" rel="noopener">Mehr auf Wikipedia</a>` : ""}</div>
    <p class="note">Texte und Bilder: Wikipedia / Wikimedia Commons (CC BY-SA). Marktwerte Stand Juni 2026.</p>`;
}

function buckets(forBy, againstBy, labels) {
  const max = Math.max(1, ...forBy, ...(againstBy || []));
  return `<div class="buckets">${labels.map((l, i) => `<div class="bk"><div class="bars"><div style="height:${(forBy[i] / max) * 100}%;background:var(--win)"><span>${forBy[i]}</span></div>${againstBy ? `<div style="height:${(againstBy[i] / max) * 100}%;background:var(--red)"><span>${againstBy[i]}</span></div>` : ""}</div><div class="lb">${l}</div></div>`).join("")}</div>
    ${againstBy ? `<div class="legend" style="justify-content:center"><span><i style="background:var(--win)"></i>Tore</span><span><i style="background:var(--red)"></i>Gegentore</span></div>` : ""}`;
}

function teamVerlauf(t, der, id) {
  const kv = (rows) => `<div class="card tight list">${rows.filter(Boolean).map(([k, v, rk]) => `<div class="kv${rk ? " tap" : ""}"${rk ? rkAttr("tv", rk, id) : ""}><span class="k">${k}</span><span class="v">${v}</span></div>`).join("")}</div>`;
  const st = t.streak ? `${t.streak.len} ${{ W: t.streak.len === 1 ? "Sieg" : "Siege", D: "Remis", L: t.streak.len === 1 ? "Niederlage" : "Niederlagen" }[t.streak.type]}` : "–";
  return `<div class="h">Serien</div>${kv([["Aktuelle Serie", st], ["Ungeschlagen seit", `${t.unbeaten} Spielen`, "unbeaten"], ["Ohne Sieg seit", `${t.winless} Spielen`, "winless"], ["Längste Siegesserie", t.longestWin, "longestWin"], ["Längste Serie ohne Niederlage", t.longestUnbeaten, "longestUnbeaten"], ["Letzte 5 Spiele", `${t.form5.pts} Punkte, ${t.form5.gf}:${t.form5.ga} Tore`, "form5"]])}
    <div class="h">Heim und auswärts</div>${kv([["Heim (S-U-N)", `${t.home[0]}-${t.home[1]}-${t.home[2]} · ${t.home[3]}:${t.home[4]} · ${t.home[0] * 3 + t.home[1]} Pkt`, "homePts"], ["Auswärts (S-U-N)", `${t.away[0]}-${t.away[1]}-${t.away[2]} · ${t.away[3]}:${t.away[4]} · ${t.away[0] * 3 + t.away[1]} Pkt`, "awayPts"]])}
    <div class="h">Spielverlauf</div>${kv([["Zu null gespielt", `${t.cleanSheets} von ${t.p}`, "cleanSheets"], ["Ohne eigenes Tor", `${t.failedToScore} von ${t.p}`, "failedToScore"], ["Beide Teams treffen", pctf(t.btts, t.p), "btts"], ["Über 2,5 Tore", pctf(t.over25, t.p), "over25"],
      t.forBy && ["Nach 1:0 → Punkte im Schnitt", t.firstGoal ? `${f2(t.firstGoalPts / t.firstGoal)} (${t.firstGoal}×)` : "–", "firstGoalPts"], t.forBy && ["Nach 0:1 → Punkte im Schnitt", t.conceded1st ? `${f2(t.conceded1stPts / t.conceded1st)} (${t.conceded1st}×)` : "–", "conceded1stPts"],
      t.forBy && ["Punkte nach Rückstand geholt", t.ptsFromBehind, "ptsFromBehind"], t.forBy && ["Punkte nach Führung verspielt", t.ptsLostFromLead, "ptsLostFromLead"], t.forBy && ["Halbzeitführung → Sieg", `${t.htLeadWon} von ${t.htLead}`, "htLeadWon"],
      t.forBy && ["Tore / Gegentore ab der 80.", `${t.lateGoals} / ${t.lateConceded}`, "lateGoals"], t.biggestWin && ["Höchster Sieg", `${t.biggestWin.score} gegen ${esc(t.biggestWin.opp)}`], t.biggestLoss && ["Höchste Niederlage", `${t.biggestLoss.score} gegen ${esc(t.biggestLoss.opp)}`]])}
    ${t.forBy ? `<div class="h">Tore nach Spielminute</div><div class="card">${buckets(t.forBy, t.againstBy, der.buckets)}</div>` : ""}`;
}

function xgChart(ms, id) {
  if (!ms.length) return "";
  const W = 340, H = 150, n = ms.length, bw = (W - 20) / n;
  const vals = ms.map((m) => { const home = m.hid === id; return { xg: home ? m.xg[0] : m.xg[1], xga: home ? m.xg[1] : m.xg[0] }; });
  const max = Math.max(2.5, ...vals.flatMap((v) => [v.xg, v.xga]));
  const mid = H / 2;
  const bars = vals.map((v, i) => {
    const x = 10 + i * bw, h1 = (v.xg / max) * (mid - 12), h2 = (v.xga / max) * (mid - 12);
    return `<rect x="${x + 1.5}" y="${mid - h1}" width="${bw - 3}" height="${h1}" rx="2" fill="var(--win)"/><rect x="${x + 1.5}" y="${mid}" width="${bw - 3}" height="${h2}" rx="2" fill="var(--red)" opacity=".85"/>`;
  }).join("");
  const tx = vals.reduce((s, v) => s + v.xg, 0), ta = vals.reduce((s, v) => s + v.xga, 0);
  return `<div class="h">xG pro Spiel</div><div class="card"><svg viewBox="0 0 ${W} ${H}" class="chart" style="height:auto"><line x1="10" x2="${W - 10}" y1="${mid}" y2="${mid}" stroke="#ffffff20"/>${bars}</svg>
    <div class="legend"><span><i style="background:var(--win)"></i>xG ${f1(tx)}</span><span><i style="background:var(--red)"></i>xG gegen ${f1(ta)}</span><span>Ø ${f2(tx / n)} : ${f2(ta / n)}</span></div></div>`;
}

/* ================================================================ Spieler */
const P_STATS = {
  angriff: ["Abschluss", [["g", "Tore"], ["xg", "Expected Goals (xG)", 2], ["npxg", "xG ohne Elfmeter", 2], ["gmxg", "Tore minus xG", 2], ["sh", "Schüsse"], ["sot", "Schüsse aufs Tor"], ["sotPct", "Schussgenauigkeit", "%"], ["conv", "Chancenverwertung", "%"], ["boxSh", "Schüsse im Strafraum"], ["xgPerShot", "xG pro Schuss", 2], ["headSh", "Kopfballschüsse"], ["headG", "Kopfballtore"], ["penG", "Elfmetertore"], ["off", "Abseits"]]],
  kreativ: ["Vorlagen & Passspiel", [["a", "Vorlagen"], ["xa", "Expected Assists (xA)", 2], ["kp", "Schussvorlagen"], ["passPct", "Passquote", "%"], ["crosses", "Flanken"], ["ballActions", "Ballaktionen"]]],
  zweikampf: ["Zweikämpfe", [["duelsWon", "Gewonnene Zweikämpfe"], ["duelPct", "Zweikampfquote", "%"], ["aerialWon", "Gewonnene Kopfballduelle"]]],
  physis: ["Laufen & Tempo", [["dist", "Laufdistanz (km)", 1], ["intRuns", "Intensive Läufe"], ["sprints", "Sprints"], ["speed", "Top-Speed (km/h)", 1]]],
  disziplin: ["Fouls & Karten", [["fs", "Gefoult worden"], ["fc", "Fouls begangen"], ["yc", "Gelbe Karten"], ["rc", "Rote Karten"]]],
  torwart: ["Torwart", [["sv", "Paraden"], ["savePct", "Paradenquote", "%"], ["gc", "Gegentore"], ["gPrevented", "Verhinderte Gegentore", 2], ["cs", "Zu-null-Spiele"], ["sotFaced", "Schüsse aufs Tor gegen"], ["xgotFaced", "xG aufs Tor gegen", 2]]],
  einsatz: ["Überblick", [["apps", "Spiele"], ["starts", "Startelf"], ["min", "Minuten"], ["ga", "Tore + Vorlagen"], ["xgxa", "xG + xA", 2], ["minPerG", "Minuten pro Tor"]]],
};
// Anzeige-Gliederung der Spielerwerte. ["e", Schlüssel, (Opta-Schlüssel, der diesen Wert ersetzt)] = eigener/DFL-Wert, ["o", Opta-Schlüssel, Index] = Opta über FotMob
const PG_FIELD = [
  ["abschluss", "Torabschluss", [["e", "g"], ["e", "xg"], ["e", "npxg"], ["e", "gmxg"], ["e", "sh"], ["e", "sot"], ["e", "sotPct"], ["e", "conv"], ["e", "boxSh"], ["e", "xgPerShot"], ["e", "headSh"], ["e", "headG"], ["e", "penG"], ["o", "boxTouches90", 0], ["o", "xgot", 0], ["o", "bcm", 0], ["o", "penWon", 0]]],
  ["chancen", "Chancenkreierung", [["e", "xa"], ["e", "kp"], ["o", "chances", 0], ["o", "bcc", 0]]],
  ["passen", "Passspiel & Vorlagen", [["e", "a"], ["o", "accPass90", 0], ["o", "accPass90", 1], ["e", "passPct", "accPass90"], ["o", "longBalls90", 0], ["o", "longBalls90", 1], ["e", "crosses"], ["e", "ballActions"]]],
  ["ball", "Dribbling & Ballführung", [["o", "dribbles90", 0], ["o", "dribbles90", 1]]],
  ["defensiv", "Defensive & Zweikämpfe", [["e", "duelsWon"], ["e", "duelPct"], ["e", "aerialWon"], ["e", "s_tackles"], ["o", "int90", 0], ["o", "clear90", 0], ["o", "blocks90", 0], ["o", "possWonAtt90", 0]]],
  ["physis", "Laufen & Tempo", [["e", "dist"], ["e", "intRuns"], ["e", "sprints"], ["e", "speed"]]],
  ["disziplin", "Fouls & Karten", [["e", "fs"], ["e", "fc"], ["e", "yc"], ["e", "rc"], ["e", "off"], ["o", "penConc", 0]]],
  ["einsatz", "Überblick", [["o", "rating", 0], ["e", "apps"], ["e", "starts"], ["e", "min"], ["e", "ga"], ["e", "xgxa"], ["e", "minPerG"]]],
];
const O_SHORT = { boxTouches900: "Strafraum-kontakte", bcm0: "Groß-chancen vergeben", bcc0: "Groß-chancen kreiert", chances0: "Chancen-kreiert", accPass900: "Pässe", accPass901: "Pass-quote", longBalls900: "lange-Bälle", longBalls901: "Quote lange-Bälle",
  dribbles900: "Dribblings", dribbles901: "Dribbling-quote", int900: "Abgefangen", clear900: "Klärungen", blocks900: "Blocks", possWonAtt900: "Ball-gewinne vorne", xgot0: "xGOT", penWon0: "Elfmeter geholt", penConc0: "Elfmeter verursacht", rating0: "Bewertung" };
const PG_GK = [
  ["torwart", "Torwart", [["e", "sv"], ["e", "savePct"], ["e", "gc"], ["e", "gPrevented"], ["e", "cs"], ["e", "sotFaced"], ["e", "xgotFaced"]]],
  ["passen", "Passspiel", [["o", "accPass90", 0], ["o", "accPass90", 1], ["e", "passPct", "accPass90"], ["o", "longBalls90", 0], ["o", "longBalls90", 1]]],
  ["disziplin", "Fouls & Karten", [["e", "fc"], ["e", "yc"], ["e", "rc"], ["o", "penConc", 0]]],
  ["einsatz", "Überblick", [["o", "rating", 0], ["e", "apps"], ["e", "starts"], ["e", "min"]]],
];
const NO_P90 = new Set([...OPTA_FIELDS.map((x) => x[0]), "min", "apps", "starts", "sotPct", "conv", "savePct", "xgPerShot", "minPerG", "speed", "duelPct", "passPct"]);
function penrich(p) {
  const r = { ...p };
  r.gmxg = (p.g || 0) - (p.xg || 0); r.ga = (p.g || 0) + (p.a || 0); r.xgxa = (p.xg || 0) + (p.xa || 0);
  r.sotPct = p.sh ? ((p.sot || 0) / p.sh) * 100 : null; r.conv = p.sh ? ((p.g || 0) / p.sh) * 100 : null;
  r.xgPerShot = p.sh ? (p.xg || 0) / p.sh : null; r.minPerG = p.g ? p.min / p.g : null;
  r.savePct = (p.sv || 0) + (p.gc || 0) ? ((p.sv || 0) / ((p.sv || 0) + (p.gc || 0))) * 100 : null;
  r.p90 = p.min ? 90 / p.min : 0; r.pg = posGroup(p.pos);
  return r;
}
const ZERO_OK = new Set(["g", "a", "sh", "sot", "xg", "npxg", "xa", "kp", "fs", "fc", "yc", "rc", "off", "sv", "gc", "cs", "boxSh", "headSh", "headG", "penG", "og", "ga", "xgxa", "gmxg"]);
const pval = (p, k, p90) => { const v = p[k] == null && ZERO_OK.has(k) ? 0 : p[k]; if (v == null) return null; return p90 && !NO_P90.has(k) ? v * p.p90 : v; };


const SHORT_L = { dist: "Lauf-distanz", intRuns: "intensive Läufe", sprints: "Sprints", speed: "Top-Speed", duelsWon: "Zwei-kämpfe", duelPct: "Zweikampf-quote", aerialWon: "Kopfball-duelle", ballActions: "Ball-aktionen", passPct: "Passquote", crosses: "Flanken", g: "Tore", xg: "xG", npxg: "npxG", gmxg: "Tore−xG", sh: "Schüsse", sot: "aufs Tor", sotPct: "Genauigkeit", conv: "Verwertung", boxSh: "im Strafraum", headSh: "Kopfball-schüsse", headG: "Kopfball-tore", penG: "Elfmeter", xgPerShot: "xG/Schuss", a: "Vorlagen", xa: "xA", kp: "Schuss-vorlagen", ga: "Tore+Vorl.", xgxa: "xG+xA", fs: "gefoult", fc: "wenig Fouls", yc: "wenig Gelb", rc: "wenig Rot", off: "wenig Abseits", sv: "Paraden", savePct: "Paraden-quote", gc: "wenig Gegentore", xgotFaced: "xGOT gegen", gPrevented: "verhindert", cs: "zu null", sotFaced: "Schüsse gegen" };
const pcColor = (pc) => `hsl(${Math.round(pc * 1.25)},68%,${44 + Math.round(Math.abs(pc - 50) / 50 * 4)}%)`;
function pizzaSvg(items) {
  const W = 320, C = W / 2, R0 = 16, R = 112, n = items.length, gap = 0.035;
  const pt = (r, a) => [C + r * Math.sin(a), C - r * Math.cos(a)];
  const arc = (r1, r2, a1, a2) => {
    const [x1, y1] = pt(r2, a1), [x2, y2] = pt(r2, a2), [x3, y3] = pt(r1, a2), [x4, y4] = pt(r1, a1), lg = a2 - a1 > Math.PI ? 1 : 0;
    return `M${x1.toFixed(1)},${y1.toFixed(1)}A${r2},${r2} 0 ${lg} 1 ${x2.toFixed(1)},${y2.toFixed(1)}L${x3.toFixed(1)},${y3.toFixed(1)}A${r1},${r1} 0 ${lg} 0 ${x4.toFixed(1)},${y4.toFixed(1)}Z`;
  };
  let out = "";
  [25, 50, 75, 100].forEach((q) => { out += `<circle cx="${C}" cy="${C}" r="${R0 + (R - R0) * q / 100}" fill="none" stroke="#ffffff${q === 50 ? "26" : "12"}" ${q === 50 ? 'stroke-dasharray="3 3"' : ""}/>`; });
  items.forEach((it, i) => {
    const a1 = (i / n) * 2 * Math.PI + gap, a2 = ((i + 1) / n) * 2 * Math.PI - gap, am = (a1 + a2) / 2;
    const r = R0 + (R - R0) * Math.max(4, it.pc) / 100;
    if (it.href) out += `<a href="${it.href}">`;
    out += `<path d="${arc(R0, R, a1, a2)}" fill="#ffffff08"/><path d="${arc(R0, r, a1, a2)}" fill="${pcColor(it.pc)}" opacity=".92"/>`;
    const [bx, by] = pt(Math.max(r, R0 + 26) - 0, am);
    out += `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="11" fill="#0b0f14" stroke="${pcColor(it.pc)}" stroke-width="1.5"/><text x="${bx.toFixed(1)}" y="${(by + 3.6).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="#fff">${it.pc}</text>`;
    const [lx, ly] = pt(R + 16, am), sx = Math.sin(am), anchor = Math.abs(sx) < 0.25 ? "middle" : sx > 0 ? "start" : "end";
    const lines = String(it.l).split("-"), dy0 = ly + 3.5 - (lines.length - 1) * 5.5 + (Math.cos(am) < -0.5 ? 5 : Math.cos(am) > 0.5 ? -4 : 0);
    out += `<text x="${lx.toFixed(1)}" y="${dy0.toFixed(1)}" text-anchor="${anchor}" font-size="10.5" fill="#c3cdd6">${lines.map((t, j) => `<tspan x="${lx.toFixed(1)}" dy="${j ? 11 : 0}">${esc(t)}</tspan>`).join("")}</text>`;
    if (it.href) out += `</a>`;
  });
  return `<svg viewBox="-46 -4 ${W + 92} ${W + 8}" width="100%" style="max-width:400px;display:block;margin:0 auto">${out}</svg>`;
}

async function vSpieler(id) {
  const [{ teams, matches }, players, squads, logs] = await Promise.all([base(), L("players.json"), L("squads.json"), L("playerlogs.json")]);
  let bio = null, tid = null;
  for (const [t, sq] of Object.entries(squads || {})) { const f = sq.find((x) => x.id === id); if (f) { bio = f; tid = t; } }
  const raw = (players || []).find((x) => x.id === id);
  if (!raw && !bio) return `<div class="empty">Spieler nicht gefunden.</div>`;
  const p = penrich({ ...(bio || {}), ...(raw || { min: 0, apps: 0 }), name: bio?.name || raw?.name, pos: bio?.pos || raw?.pos, img: bio?.img || raw?.img, dimg: bio?.dimg || raw?.dimg, mv: bio?.mv ?? raw?.mv });
  const teamId = raw?.tid || tid, t = teams[teamId] || {};
  setTitle(esc(p.name));
  let poolSrc = players || [];
  if (S.cmpWorld) {
    const all = await Promise.all(LEAGUES.map((l) => LL(l.id, "players.json")));
    poolSrc = all.flatMap((arr) => arr || []);
  }
  const byRole = S.cmpPos === "role" && !!p.role;
  const pool = poolSrc.map(penrich).filter((x) => x.min >= 450 && (S.cmpPos === "all" || (byRole ? x.role === p.role : x.pg === p.pg)));
  const isGK = p.pg === "G";
  const hero = `<div class="hero" style="--c1:${t.color || "#1d2a36"}66;--c2:${t.alt || "#1d2a36"}22"><div class="row" style="gap:14px">${photo(p, "xl")}<div class="grow">
      <div style="font-size:20px;font-weight:800;line-height:1.2">${esc(p.name)}</div>
      <a class="row small" style="margin-top:5px;gap:6px" href="#/${S.lg}/team/${teamId}">${crest(t, "sm")}<span>${esc(t.name || "")}</span></a>
      <div class="small muted" style="margin-top:4px">${esc(ROLE_DE[p.role] || POSNAME_DE[bio?.posName] || bio?.posName || POS_DE[p.pg] || "")}${p.role2 ? ` / ${esc(ROLE_DE[p.role2])}` : ""}${p.no ? ` · #${esc(p.no)}` : ""}</div></div></div>
    <div class="kpis four" style="margin:14px 0 0">${[["Alter", p.age ?? "–", "age"], ["Größe", p.height ? p.height + " cm" : "–", "height"], ["Fuß", { right: "rechts", left: "links", both: "beidf." }[p.foot] || "–"], ["Marktwert", p.mv ? mvFmt(p.mv).replace(" €", "") : "–", "mv"]]
      .map(([l, v, k]) => `<div class="kpi${k ? " tap" : ""}"${k ? rkAttr("p", k, id) : ""} style="background:#0b0f1488"><b style="font-size:15px">${v}</b><span>${l}</span></div>`).join("")}</div>
    ${p.dist != null ? `<div class="kpis four" style="margin:8px 0 0">${[["km pro 90", p.min ? f1((p.dist / p.min) * 90) : "–", rkAttr("p", "dist", id, "90")], ["Top-Speed", p.speed != null ? f1(p.speed) : "–", rkAttr("p", "speed", id)], ["Sprints", p.sprints ?? "–", rkAttr("p", "sprints", id)], ["Zweikämpfe", p.duelPct != null ? Math.round(p.duelPct) + "%" : p.duelsWon ?? "–", rkAttr("p", p.duelPct != null ? "duelPct" : "duelsWon", id)]]
      .map(([l, v, a]) => `<div class="kpi tap"${a} style="background:#0b0f1488"><b style="font-size:15px">${v}</b><span>${l}</span></div>`).join("")}</div>` : ""}
    <div class="small muted" style="margin-top:10px">${bio?.flag ? `<img class="flag" src="${esc(bio.flag)}" alt=""> ` : ""}${esc(p.nat || "")}${p.contract ? ` · Vertrag bis ${dt(p.contract, { month: "2-digit", year: "numeric" })}` : ""}${p.injury ? ` · <span class="neg">${esc(p.injury)}</span>` : ""}</div></div>`;
  const tog = `<div class="row" style="justify-content:space-between;margin:4px 0 0"><span class="small muted">Saison: ${p.apps || 0} Spiele · ${int(p.min)} Minuten</span>
    <div class="toggle">${[[false, "Gesamt"], [true, "Pro 90"]].map(([v, l]) => `<button class="${S.playerP90 === v ? "on" : ""}" data-pp90="${v}">${l}</button>`).join("")}</div></div>
    <div class="seg" data-noswipe style="margin-top:12px">${[[false, `Vergleich: ${esc(league().name)}`], [true, "Vergleich: Top-5-Ligen"]].map(([v, l]) => `<button class="${S.cmpWorld === v ? "on" : ""}" data-cmpw="${v}">${l}</button>`).join("")}</div>
    <div class="seg" data-noswipe>${[...(p.role ? [["role", `Gleiche Rolle`]] : []), ["pos", POS_DE[p.pg] ? `Gleiche Position` : "Gleiche Position"], ["all", "Alle"]].map(([v, l]) => `<button class="${(S.cmpPos === "role" && !p.role ? "pos" : S.cmpPos) === v ? "on" : ""}" data-cmppos="${v}">${l}</button>`).join("")}</div>`;
  const LOWER = ["gc", "fc", "yc", "rc", "off", "minPerG"];
  const pcFrom = (v, arr, lower) => (arr.length > 5 ? Math.max(0, Math.min(100, Math.round(((arr.filter((x) => (lower ? x > v : x < v)).length + arr.filter((x) => x === v).length / 2) / arr.length) * 100))) : null);
  const pctOf = (k) => {
    const v = pval(p, k, !NO_P90.has(k));
    if (v == null || p.min < 270 || ["apps", "starts", "min", "xgotFaced", "sotFaced", "s_tackles"].includes(k)) return null;
    if (S.cmpWorld && DFL_KEYS.includes(k)) return null;
    if (p.dist == null && ["duelsWon", "duelPct", "aerialWon"].includes(k)) return null; // nur bei den Besten der Liga bekannt
    return pcFrom(v, pool.map((x) => pval(x, k, !NO_P90.has(k))).filter((x) => x != null), LOWER.includes(k));
  };
  const fmAll = S.cmpWorld ? await Promise.all(LEAGUES.map((l) => load(`${l.id}/fotmob.json`))) : [await L("fotmob.json")];
  const mine = (await L("fotmob.json"))?.players?.[id];
  const allP = Object.assign({}, ...fmAll.map((f) => f?.players || {}));
  const peers = pool.map((x) => allP[x.id]).filter(Boolean);
  const PIZZA_SKIP = new Set(["headG", "penG", "gmxg", "xgotFaced", "sotFaced", "s_tackles", "penWon0", "penConc0", "rating0"]);
  const sections = (isGK ? PG_GK : PG_FIELD).map(([g, title, defs]) => {
    const items = defs.map(([src, k, i]) => {
      if (src === "o") {
        const v = mine?.[k]?.[i]; if (v == null) return null;
        const m = pfMeta(k, i), l = m.l.replace(" (Opta)", "");
        const pc = p.min >= 270 ? pcFrom(v, peers.map((x) => x[k]?.[i]).filter((x) => x != null), m.lower) : null;
        const disp = m.fmt === "%" ? Math.round(v) + "%" : m.fmt === 2 ? f2(v) : m.fmt === 1 ? f1(v) : int(v);
        return { sk: k + i, l, short: O_SHORT[k + i] || l.replace(/ pro 90$/, "").replace(/^Angekommene /, "").replace(/^Erfolgreiche /, ""), disp, pc, attr: rkAttr("pf", k, i, id), href: rkHref("pf", k, i, id) };
      }
      if (i && mine?.[i]) return null; // doppelter Wert: Opta-Wert geht vor
      if (S.cmpWorld && DFL_KEYS.includes(k)) return null;
      const v = pval(p, k, S.playerP90);
      if (v == null && !["g", "a", "sh"].includes(k)) return null;
      const m = pMeta(k), fmt = m.fmt;
      const disp = v == null ? "–" : fmt === "%" ? Math.round(v) + "%" : fmt === 2 || (S.playerP90 && !NO_P90.has(k)) ? f2(v) : fmt === 1 ? f1(v) : int(v);
      const rkp = S.playerP90 && !NO_P90.has(k) ? ["p", k, id, "90"] : ["p", k, id];
      return { sk: k, l: m.l, short: SHORT_L[k] || m.l, disp, pc: pctOf(k), attr: rkAttr(...rkp), href: rkHref(...rkp) };
    }).filter(Boolean);
    if (!items.some((x) => x.disp !== "–")) return "";
    const withPc = items.filter((x) => x.pc != null && !PIZZA_SKIP.has(x.sk));
    const pizza = g !== "einsatz" && withPc.length >= 3 ? `<div class="pizza">${pizzaSvg(withPc.map((x) => ({ l: x.short, pc: x.pc, href: x.href })))}</div>` : "";
    return fold(`p-${g}`, title, foldSub(items), `<div class="card tight">${pizza}<div class="list">${items.map((x) => `<div class="kv tap"${x.attr}><span class="k">${x.l}</span><span class="v">${x.disp}</span><span class="pct">${x.pc != null ? `<span class="pchip" style="background:${pcColor(x.pc)}">${x.pc}</span>` : ""}</span></div>`).join("")}</div></div>`);
  }).join("");
  const pcNote = fold("p-help", "So liest du die Kreise", "Was die Zahlen 0 bis 100 bedeuten", `<div class="small" style="line-height:1.5;padding:0 6px 10px">Jedes Stück ist ein Wert. Je weiter es nach außen geht und je grüner es ist, desto besser ist der Spieler darin im Vergleich zu allen Spielern ${S.cmpWorld ? "der Top-5-Ligen" : "der Liga"} ${S.cmpPos === "all" ? "aller Positionen" : byRole ? `mit derselben Rolle (${ROLE_PL[p.role]})` : POS_DE[p.pg] ? `auf derselben Position (${POS_DE[p.pg]})` : "aller Positionen"} mit mindestens 450 Minuten. Die Zahl heißt: besser als so viel Prozent dieser Spieler (pro 90 Minuten gerechnet). 50 ist Durchschnitt, 90 heißt Top 10 %. <b>Tippe auf einen Wert oder ein Stück</b>, dann siehst du die komplette Rangliste dazu.</div>`);
  const lg = logs?.[id];
  let shotHtml = "", logHtml = "";
  if (lg?.shots?.length) shotHtml = `<div class="h">Schusskarte (${lg.shots.length} Schüsse)</div><div class="card">${pitchSvg(lg.shots, [], {})}
    <div class="legend"><span><i style="background:#36e2a0"></i>Tor</span><span><i style="background:#5ab0ff"></i>gehalten</span><span><i style="background:#8696a5"></i>daneben</span><span><i style="background:#ffc857"></i>geblockt</span><span>Größe = xG</span></div></div>`;
  if (lg?.games?.length) {
    const mById = Object.fromEntries(matches.map((m) => [m.id, m]));
    logHtml = `${fold("p-log", `Alle Spiele (${lg.games.length})`, "Minuten, Tore, Vorlagen, Schüsse, xG und xA je Spiel", `<div class="tblwrap"><table class="tbl"><thead><tr><th class="l">ST</th><th class="l">Gegner</th><th>Min</th><th>T</th><th>V</th><th>Sch</th><th>xG</th><th>xA</th><th class="l">Erg.</th></tr></thead><tbody>
      ${lg.games.slice().sort((x, y) => (mById[y[0]]?.kickoff || "").localeCompare(mById[x[0]]?.kickoff || "")).map(([mid, opp, ha, min, g, a, sh, sot, xg, xa, yc, rc, st, gf, ga]) => {
        const o = teams[opp] || {}, md = mById[mid]?.md;
        const res = gf > ga ? "W" : gf === ga ? "D" : "L";
        return `<tr class="tap" data-go="#/${S.lg}/spiel/${mid}"><td class="l dim">${md ?? ""}</td><td class="l teamc"><div class="row">${crest(o, "sm")}<span class="ell">${ha === "a" ? "@ " : ""}${esc(o.short || "")}</span></div></td>
          <td>${min}${st ? "" : "*"}</td><td>${g || ""}</td><td>${a || ""}</td><td>${sh || ""}</td><td>${xg ? f2(xg) : ""}</td><td>${xa ? f2(xa) : ""}</td><td class="l"><span class="form"><i class="${res}" style="width:30px">${gf}:${ga}</i></span>${yc ? ` <span class="yc"></span>` : ""}${rc ? ` <span class="rc"></span>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div><p class="note">* eingewechselt · ST = Spieltag</p>`)}`;
  }
  const prof = await playerProfile(id, p, pool, pctOf);
  return hero + tog + prof + pcNote + `<div class="h">Alle Werte nach Bereich <span class="qm" data-tip="__quellen">i</span></div>` + sections + shotHtml + logHtml +
    `<button class="card tap" style="width:100%;text-align:center;font-weight:700;color:var(--accent)" data-pickplayer="${id}">${S.picks.includes(id) ? "✓ Für Vergleich gewählt" : "Mit anderem Spieler vergleichen"}</button>`;
}

/* Spieler-Steckbrief: eine Pizza mit den wichtigsten Werten für seine Position, dazu Stärken/Schwächen */
// [Quelle, Schlüssel, Index (nur Opta), Kurzname]  Quelle e = eigene/DFL-Werte, o = Opta über FotMob
const P_PROFILE = {
  F: [["e", "npxg", 0, "npxG"], ["e", "g", 0, "Tore"], ["e", "sh", 0, "Schüsse"], ["e", "xgPerShot", 0, "xG/Schuss"], ["o", "boxTouches90", 0, "Strafraum-kontakte"], ["o", "dribbles90", 0, "Dribblings"],
    ["e", "xa", 0, "xA"], ["e", "kp", 0, "Schuss-vorlagen"], ["o", "bcc", 0, "Groß-chancen kreiert"], ["o", "possWonAtt90", 0, "Ball-gewinne vorne"]],
  M: [["e", "xa", 0, "xA"], ["e", "kp", 0, "Schuss-vorlagen"], ["o", "chances", 0, "Chancen-kreiert"], ["e", "npxg", 0, "npxG"], ["o", "dribbles90", 0, "Dribblings"], ["o", "accPass90", 0, "Pässe"],
    ["o", "accPass90", 1, "Passquote"], ["o", "longBalls90", 0, "lange-Bälle"], ["o", "possWonAtt90", 0, "Ball-gewinne vorne"], ["o", "int90", 0, "Abgefangen"]],
  D: [["o", "int90", 0, "Abgefangen"], ["o", "clear90", 0, "Klärungen"], ["o", "blocks90", 0, "Blocks"], ["e", "duelPct", 0, "Zweikampf-quote"], ["e", "aerialWon", 0, "Kopfball-duelle"],
    ["o", "accPass90", 0, "Pässe"], ["o", "accPass90", 1, "Passquote"], ["o", "longBalls90", 0, "lange-Bälle"], ["e", "xa", 0, "xA"], ["e", "fc", 0, "wenig Fouls"]],
  G: [["e", "savePct", 0, "Paraden-quote"], ["e", "gPrevented", 0, "verhindert"], ["e", "sv", 0, "Paraden"], ["e", "cs", 0, "zu null"], ["o", "accPass90", 1, "Passquote"], ["o", "longBalls90", 1, "Quote lange-Bälle"], ["o", "accPass90", 0, "Pässe"]],
};
const P_PROF_LONG = { npxg: "npxG", g: "Tore", sh: "Schüsse", xgPerShot: "xG pro Schuss", boxTouches90: "Strafraumkontakte", dribbles90: "Dribblings", xa: "xA", kp: "Schussvorlagen", bcc: "Großchancen kreiert",
  possWonAtt90: "Ballgewinne vorne", chances: "Chancen kreiert", accPass90: "Pässe", longBalls90: "lange Bälle", int90: "Abgefangene Bälle", clear90: "Klärungen", blocks90: "Blocks", duelPct: "Zweikampfquote",
  aerialWon: "Kopfballduelle", fc: "wenig Fouls", xg: "xG", fs: "Fouls gezogen", savePct: "Paradenquote", gPrevented: "verhinderte Gegentore", sv: "Paraden", cs: "Zu-null-Spiele" };
const foldSub = (items) => { const top = items.filter((x) => x.pc != null).sort((a, b) => b.pc - a.pc)[0]; return `${items.length} Werte${top && top.pc >= 70 ? ` · am besten: ${String(top.l).replace(/ \(.*\)$/, "")} (${top.pc})` : ""}`; };
// Wichtige Werte je Rolle (gleiche Schreibweise wie P_PROFILE)
const P_PROFILE_ROLE = {
  ST: [["e", "npxg", 0, "npxG"], ["e", "g", 0, "Tore"], ["e", "sh", 0, "Schüsse"], ["e", "xgPerShot", 0, "xG/Schuss"], ["o", "boxTouches90", 0, "Strafraum-kontakte"], ["o", "dribbles90", 0, "Dribblings"],
    ["e", "xa", 0, "xA"], ["o", "bcc", 0, "Groß-chancen kreiert"], ["o", "possWonAtt90", 0, "Ball-gewinne vorne"], ["e", "aerialWon", 0, "Kopfball-duelle"]],
  FL: [["o", "dribbles90", 0, "Dribblings"], ["o", "dribbles90", 1, "Dribbling-quote"], ["e", "xa", 0, "xA"], ["e", "kp", 0, "Schuss-vorlagen"], ["o", "chances", 0, "Chancen-kreiert"], ["o", "bcc", 0, "Groß-chancen kreiert"],
    ["e", "npxg", 0, "npxG"], ["e", "sh", 0, "Schüsse"], ["o", "boxTouches90", 0, "Strafraum-kontakte"], ["o", "possWonAtt90", 0, "Ball-gewinne vorne"]],
  OM: [["e", "xa", 0, "xA"], ["e", "kp", 0, "Schuss-vorlagen"], ["o", "chances", 0, "Chancen-kreiert"], ["o", "bcc", 0, "Groß-chancen kreiert"], ["e", "npxg", 0, "npxG"], ["e", "sh", 0, "Schüsse"],
    ["o", "dribbles90", 0, "Dribblings"], ["o", "boxTouches90", 0, "Strafraum-kontakte"], ["o", "accPass90", 1, "Passquote"], ["o", "possWonAtt90", 0, "Ball-gewinne vorne"]],
  ZM: [["o", "accPass90", 0, "Pässe"], ["o", "accPass90", 1, "Passquote"], ["o", "longBalls90", 0, "lange-Bälle"], ["e", "xa", 0, "xA"], ["o", "chances", 0, "Chancen-kreiert"], ["o", "dribbles90", 0, "Dribblings"],
    ["o", "int90", 0, "Abgefangen"], ["o", "possWonAtt90", 0, "Ball-gewinne vorne"], ["e", "duelPct", 0, "Zweikampf-quote"], ["e", "npxg", 0, "npxG"]],
  DM: [["o", "int90", 0, "Abgefangen"], ["o", "blocks90", 0, "Blocks"], ["o", "clear90", 0, "Klärungen"], ["e", "duelPct", 0, "Zweikampf-quote"], ["o", "accPass90", 0, "Pässe"], ["o", "accPass90", 1, "Passquote"],
    ["o", "longBalls90", 0, "lange-Bälle"], ["o", "possWonAtt90", 0, "Ball-gewinne vorne"], ["e", "xa", 0, "xA"], ["e", "fc", 0, "wenig Fouls"]],
  AV: [["o", "chances", 0, "Chancen-kreiert"], ["e", "xa", 0, "xA"], ["o", "dribbles90", 0, "Dribblings"], ["e", "crosses", 0, "Flanken"], ["o", "int90", 0, "Abgefangen"], ["o", "blocks90", 0, "Blocks"],
    ["e", "duelPct", 0, "Zweikampf-quote"], ["o", "accPass90", 0, "Pässe"], ["o", "possWonAtt90", 0, "Ball-gewinne vorne"], ["o", "clear90", 0, "Klärungen"]],
  IV: [["o", "clear90", 0, "Klärungen"], ["o", "int90", 0, "Abgefangen"], ["o", "blocks90", 0, "Blocks"], ["e", "duelPct", 0, "Zweikampf-quote"], ["e", "aerialWon", 0, "Kopfball-duelle"],
    ["o", "accPass90", 0, "Pässe"], ["o", "accPass90", 1, "Passquote"], ["o", "longBalls90", 0, "lange-Bälle"], ["o", "longBalls90", 1, "Quote lange-Bälle"], ["e", "fc", 0, "wenig Fouls"]],
  TW: null,
};
async function playerProfile(id, p, pool, pctOf) {
  if (p.min < 270) return "";
  const fms = S.cmpWorld ? await Promise.all(LEAGUES.map((l) => load(`${l.id}/fotmob.json`))) : [await L("fotmob.json")];
  const allP = Object.assign({}, ...fms.map((f) => f?.players || {}));
  const mine = (await L("fotmob.json"))?.players?.[id];
  const peers = pool.map((x) => allP[x.id]).filter(Boolean);
  let defs = P_PROFILE_ROLE[p.role] || P_PROFILE[p.pg] || P_PROFILE.M;
  // Ohne Opta-Werte (Spieler fehlt bei FotMob): mit eigenen Werten auffüllen
  if (!mine && p.pg !== "G") defs = [...defs, ...[["e", "xg", 0, "xG"], ["e", "xa", 0, "xA"], ["e", "kp", 0, "Schuss-vorlagen"], ["e", "sh", 0, "Schüsse"], ["e", "fs", 0, "gefoult"], ["e", "fc", 0, "wenig Fouls"]].filter((d) => !defs.some((x) => x[1] === d[1]))];
  const items = defs.map(([src, k, i, l]) => {
    let pc = null, href;
    if (src === "e") { pc = pctOf(k); href = rkHref("p", k, id, ...(NO_P90.has(k) ? [] : ["90"])); }
    else {
      const v = mine?.[k]?.[i], arr = peers.map((x) => x[k]?.[i]).filter((x) => x != null);
      if (v != null && arr.length > 5) { const b = arr.filter((x) => x < v).length, same = arr.filter((x) => x === v).length; pc = Math.round(((b + same / 2) / arr.length) * 100); }
      href = rkHref("pf", k, i, id);
    }
    const long = (P_PROF_LONG[k] || l.replace("-", "")) + (k === "accPass90" && i === 1 ? "" : k === "longBalls90" && i === 1 ? " (Quote)" : "");
    return pc == null ? null : { l, long: i === 1 && k === "accPass90" ? "Passquote" : long, pc, href };
  }).filter(Boolean);
  if (items.length < 5) return "";
  const good = items.filter((x) => x.pc >= 80).sort((a, b) => b.pc - a.pc).slice(0, 4), bad = items.filter((x) => x.pc <= 20).sort((a, b) => a.pc - b.pc).slice(0, 3);
  const chip = (x, cls) => `<span class="chip ${cls} tap" data-rk data-go="${x.href}"><b>${x.pc}</b>${esc(x.long)}</span>`;
  return `<div class="h">Profil${p.role ? " als " + ROLE_DE[p.role] : { G: " als Torwart", D: " als Verteidiger", M: " als Mittelfeldspieler", F: " als Stürmer" }[p.pg] || ""}</div><div class="card tight"><div class="pizza">${pizzaSvg(items)}</div>
    ${good.length || bad.length ? `<div class="chips" style="padding:0 14px 6px">${good.map((x) => chip(x, "good")).join("")}${bad.map((x) => chip(x, "bad")).join("")}</div>` : ""}
    <div class="tiny muted" style="padding:4px 14px 12px">Die wichtigsten Werte für diese Rolle, pro 90 Minuten. Grün = Top 20 %, Rot = untere 20 %. Alle weiteren Werte stehen unten zum Aufklappen.</div></div>`;
}

/* Opta-Werte aus FotMob (über den Daten-Knopf geladen) */
const OPTA_P = {
  angriff: ["Opta: Abschluss & Kreativität", [["rating", 0, "FotMob-Bewertung", 2], ["xg", 0, "xG (Opta)", 1], ["xgot", 0, "xGOT (Opta)", 1], ["xa", 0, "xA (Opta)", 1], ["xgxa90", 0, "xG + xA pro 90", 2],
    ["shots90", 0, "Schüsse pro 90", 1], ["sot90", 1, "Schussgenauigkeit", "%"], ["boxTouches90", 0, "Ballkontakte im Strafraum pro 90", 2], ["chances", 0, "Kreierte Chancen", 0], ["bcc", 0, "Großchancen kreiert", 0], ["bcm", 0, "Großchancen vergeben", 0, true], ["penWon", 0, "Elfmeter herausgeholt", 0]]],
  ball: ["Opta: Ballführung & Passspiel", [["dribbles90", 0, "Erfolgreiche Dribblings pro 90", 1], ["dribbles90", 1, "Dribbling-Erfolgsquote", "%"], ["accPass90", 0, "Angekommene Pässe pro 90", 1], ["accPass90", 1, "Passquote (Opta)", "%"],
    ["longBalls90", 0, "Angekommene lange Bälle pro 90", 1], ["longBalls90", 1, "Quote lange Bälle", "%"]]],
  defensive: ["Opta: Defensive", [["int90", 0, "Abgefangene Bälle pro 90", 2], ["clear90", 0, "Klärungen pro 90", 2], ["blocks90", 0, "Geblockte Schüsse pro 90", 2], ["possWonAtt90", 0, "Ballgewinne im letzten Drittel pro 90", 1],
    ["fouls90", 0, "Fouls pro 90", 1, true], ["penConc", 0, "Elfmeter verursacht", 0, true]]],
  torwart: ["Opta: Torwart", [["saves90", 0, "Paraden pro 90", 2], ["conceded90", 0, "Gegentore pro 90", 2, true], ["cleanSheets", 0, "Zu-null-Spiele", 0]]],
};
/* ================================================================ Rangliste zu einem einzelnen Wert (Antippen auf Spieler- und Teamseiten) */
// Link: #/<liga>/rang/<art>~<wert>[~<index>]~<id>[~90]
//   p  = Spielerwert (players/squads), pf = FotMob-Spielerwert [wert, index], ps = nicht genutzt
//   t  = Teamwert (teamstats), tf = FotMob-Teamwert [wert, index], td = DFL-Laufdaten Team, te = Elo
const rkHref = (...parts) => `#/${S.lg}/rang/${parts.map((x) => encodeURIComponent(x)).join("~")}`;
const rkAttr = (...parts) => ` data-rk data-go="${rkHref(...parts)}"`;
const BIO_KEYS = { age: ["Alter", 0], height: ["Größe (cm)", 0], mv: ["Marktwert", "mv"] };
const ASC_DEFAULT = new Set(["minPerG", "gc", "conceded90"]);
function pMeta(k) {
  if (BIO_KEYS[k]) return { l: BIO_KEYS[k][0], fmt: BIO_KEYS[k][1] };
  for (const [, rows] of Object.values(P_STATS)) { const r = rows.find((x) => x[0] === k); if (r) return { l: r[1], fmt: r[2] }; }
  const c = LEADER_CATS.find((x) => x[0] === k);
  const fmt = PCT_CATS.has(k) ? "%" : k === "o_rating" ? 2 : k.startsWith("o_") ? 1 : 0;
  return { l: c ? c[1].replace(" (Opta)", "").replace(" (Torwart)", "") : k, fmt };
}
function pfMeta(k, i) {
  for (const [, rows] of Object.values(OPTA_P)) { const r = rows.find((x) => x[0] === k && x[1] === i); if (r) return { l: r[2], fmt: r[3], lower: r[4] }; }
  return { l: k, fmt: 1 };
}
function tMeta(kind, k, i) {
  if (kind === "te") return { l: "Elo-Wertung", fmt: "raw" };
  if (kind === "tv") { const x = TV[k] || [k, null, 0]; return { l: x[0], fmt: x[2], lower: x[3] }; }
  if (kind === "td") return { km: { l: "Ø km pro Spiel", fmt: 1 }, kmOpp: { l: "Ø km der Gegner", fmt: 1, lower: true }, spr: { l: "Ø Sprints pro Spiel", fmt: 0 }, xg: { l: "xG (offiziell, DFL)", fmt: 1 } }[k] || { l: k, fmt: 1 };
  if (kind === "tf") { const r = OPTA_T.find((x) => x[0] === k && x[1] === i); return r ? { l: r[2], fmt: r[3], lower: r[4] } : { l: k, fmt: 1 }; }
  for (const [, rows] of Object.values(TEAM_GROUPS)) { const r = rows.find((x) => x[0] === k); if (r) return { l: r[1], fmt: r[2], lower: r[3] }; }
  const c = TEAM_CATS.find((x) => x[0] === k);
  return c ? { l: c[1], fmt: AVG_KEYS.has(k) ? "%" : 0, lower: c[2] } : { l: k, fmt: 0 };
}
const rkFmt = (v, fmt, dec) => (v == null || isNaN(v) ? "–" : fmt === "d0" ? sign(v, 0) : fmt === "d2" ? sign(v, 2) : fmt === "raw" ? Math.round(v) : fmt === "mv" ? mvFmt(v).replace(" €", "") : fmt === "%" ? Math.round(v) + "%" : fmt === 2 || dec ? f2(v) : fmt === 1 ? f1(v) : int(v));
function parseRk(arg) {
  const parts = decodeURIComponent(arg || "").split("~");
  const kind = parts[0], two = kind === "pf" || kind === "tf";
  return { kind, key: parts[1], idx: two ? +parts[2] : 0, id: parts[two ? 3 : 2], p90: parts[two ? 4 : 3] === "90" };
}
function rkInit(arg) {
  const r = parseRk(arg);
  S.rkP90 = r.p90; S.rkWorld = false; S.rkAsc = null; S.rkMin = null;
  S.rkPos = r.kind === "p" && (P_STATS.torwart[1].some((x) => x[0] === r.key)) || (r.kind === "pf" && OPTA_P.torwart[1].some((x) => x[0] === r.key));
}
// DFL-Laufdaten aller Teams (Durchschnitt pro Spiel) aus den Spielseiten
async function dflTeamAgg(matches) {
  if (S.lg !== "bl1") return null;
  const dm = await L("dflm.json");
  if (!dm) return null;
  const acc = {};
  const add = (id, k, v) => { if (v == null) return; ((acc[id] ||= { km: [], kmOpp: [], spr: [], xg: [] })[k]).push(v); };
  for (const m of matches) {
    const st = dm[m.id]?.stats; if (!st?.distanceCovered?.[0]) continue;
    [[m.hid, 0], [m.aid, 1]].forEach(([id, i]) => {
      add(id, "km", st.distanceCovered[i]); add(id, "kmOpp", st.distanceCovered[1 - i]);
      if (st.sprints) add(id, "spr", st.sprints[i]);
      const xg = st.XGoals || st.xGoals; if (xg) add(id, "xg", xg[i]);
    });
  }
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  return Object.fromEntries(Object.entries(acc).map(([id, a]) => [id, { km: avg(a.km), kmOpp: avg(a.kmOpp), spr: avg(a.spr), xg: a.xg.length ? a.xg.reduce((x, y) => x + y, 0) : null, n: a.km.length }]));
}
// Alle Spieler einer oder aller Ligen: Kader (Alter, Größe, Marktwert) plus Saisonwerte
async function playerPool(world) {
  const out = [];
  for (const lg of world ? LEAGUES.map((l) => l.id) : [S.lg]) {
    const [pl, sq, fm, teams] = await Promise.all([LL(lg, "players.json"), LL(lg, "squads.json"), load(`${lg}/fotmob.json`), load(`${lg}/teams.json`)]);
    const byId = {};
    for (const [tid, arr] of Object.entries(sq || {})) for (const b of arr || []) byId[b.id] = { ...b, tid, min: 0, apps: 0 };
    for (const p of pl || []) byId[p.id] = { ...(byId[p.id] || {}), ...p, name: byId[p.id]?.name || p.name, pos: byId[p.id]?.pos || p.pos, img: byId[p.id]?.img || p.img };
    for (const p of Object.values(byId)) out.push({ ...penrich(p), lg, team: teams?.[p.tid], fm: fm?.players?.[p.id] });
  }
  return out;
}
// Selbst berechnete Werte aus dem Spielverlauf (derived.json, nach Teamname)
const TV = {
  cleanSheets: ["Zu null gespielt (Anteil)", (t) => (t.p ? (t.cleanSheets / t.p) * 100 : null), "%"],
  failedToScore: ["Ohne eigenes Tor (Anteil)", (t) => (t.p ? (t.failedToScore / t.p) * 100 : null), "%", true],
  btts: ["Beide Teams treffen", (t) => (t.p ? (t.btts / t.p) * 100 : null), "%"],
  over25: ["Über 2,5 Tore", (t) => (t.p ? (t.over25 / t.p) * 100 : null), "%"],
  firstGoalPts: ["Nach 1:0 → Punkte im Schnitt", (t) => (t.firstGoal ? t.firstGoalPts / t.firstGoal : null), 2],
  conceded1stPts: ["Nach 0:1 → Punkte im Schnitt", (t) => (t.conceded1st ? t.conceded1stPts / t.conceded1st : null), 2],
  ptsFromBehind: ["Punkte nach Rückstand geholt", (t) => t.ptsFromBehind, 0],
  ptsLostFromLead: ["Punkte nach Führung verspielt", (t) => t.ptsLostFromLead, 0, true],
  htLeadWon: ["Halbzeitführung → Sieg (Quote)", (t) => (t.htLead ? (t.htLeadWon / t.htLead) * 100 : null), "%"],
  lateGoals: ["Tore ab der 80. Minute", (t) => t.lateGoals, 0],
  lateConceded: ["Gegentore ab der 80. Minute", (t) => t.lateConceded, 0, true],
  unbeaten: ["Ungeschlagen seit (Spiele)", (t) => t.unbeaten, 0],
  winless: ["Ohne Sieg seit (Spiele)", (t) => t.winless, 0, true],
  longestWin: ["Längste Siegesserie", (t) => t.longestWin, 0],
  longestUnbeaten: ["Längste Serie ohne Niederlage", (t) => t.longestUnbeaten, 0],
  form5: ["Punkte aus den letzten 5 Spielen", (t) => t.form5?.pts, 0],
  homePts: ["Heimpunkte", (t) => (t.home ? t.home[0] * 3 + t.home[1] : null), 0],
  awayPts: ["Auswärtspunkte", (t) => (t.away ? t.away[0] * 3 + t.away[1] : null), 0],
};
async function teamVals(lg, r, perGame, lteams) {
  const vals = {};
  if (r.kind === "t") {
    const ts = (await load(`${lg}/teamstats.json`)) || {};
    for (const [tid, t] of Object.entries(ts)) { const d = teamDerived(t); const v = d[r.key]; vals[tid] = v == null ? null : perGame ? v / (d.games || 1) : v; }
  } else if (r.kind === "tf") {
    const fm = await load(`${lg}/fotmob.json`);
    for (const [tid, t] of Object.entries(fm?.teams || {})) vals[tid] = t[r.key]?.[r.idx] ?? null;
  } else if (r.kind === "td") {
    const { matches } = await base();
    for (const [tid, a] of Object.entries((await dflTeamAgg(matches)) || {})) vals[tid] = a[r.key];
  } else {
    const byName = Object.fromEntries(Object.values(lteams).map((t) => [t.name, t.id]));
    if (r.kind === "te") { const elo = await load("elo.json"); for (const e of elo?.[lg] || []) if (byName[e.team]) vals[byName[e.team]] = e.elo; }
    if (r.kind === "tv" && TV[r.key]) { const der = await load(`${lg}/derived.json`); for (const [name, t] of Object.entries(der?.teams || {})) if (byName[name]) vals[byName[name]] = TV[r.key][1](t); }
  }
  return vals;
}
async function vRang(arg) {
  const r = parseRk(arg);
  if (S.rkP90 === undefined) rkInit(arg);
  const team = r.kind.startsWith("t");
  const { teams } = await base();
  const ctrl = (attr, opts, cur) => `<div class="toggle">${opts.map(([v, l]) => `<button class="${cur === v ? "on" : ""}" ${attr}="${v}">${l}</button>`).join("")}</div>`;
  let meta, rows, focusName = "", sub = "";
  if (team) {
    meta = tMeta(r.kind, r.key, r.idx);
    const world = S.rkWorld && r.kind !== "td";
    const perGame = r.kind === "t" && S.rkP90 && !AVG_KEYS.has(r.key);
    rows = [];
    for (const lg of world ? LEAGUES.map((l) => l.id) : [S.lg]) {
      const lteams = (await load(`${lg}/teams.json`)) || {};
      const vals = await teamVals(lg, r, perGame, lteams);
      for (const [tid, v] of Object.entries(vals)) if (v != null && !isNaN(v)) rows.push({ id: tid, lg, v, t: lteams[tid] || {} });
    }
    if (r.kind === "t" && !AVG_KEYS.has(r.key)) sub = ctrl("data-rkp90", [[false, "Gesamt"], [true, "Pro Spiel"]], S.rkP90);
    const asc = S.rkAsc ?? !!meta.lower;
    rows.sort((a, b) => (asc ? a.v - b.v : b.v - a.v));
    rows.forEach((x) => (x.rank = 1 + rows.filter((y) => (asc ? y.v < x.v : y.v > x.v)).length));
    const isMe = (x) => x.id === r.id && x.lg === S.lg;
    focusName = teams[r.id]?.short || teams[r.id]?.name || "";
    const dec = perGame || meta.fmt === 2;
    const max = Math.max(...rows.map((x) => Math.abs(x.v)), 0.01);
    setTitle(esc(meta.l));
    const me = rows.find(isMe);
    const head = me ? `<div class="card rkhead"><div class="row" style="gap:12px">${crest(me.t, "lg2")}<div class="grow"><div style="font-weight:800;font-size:17px">${esc(focusName)}</div><div class="muted small">Platz ${me.rank} von ${rows.length}${world ? " (Top-5-Ligen)" : ""}</div></div><b class="num pos" style="font-size:24px">${rkFmt(me.v, meta.fmt, dec)}</b></div></div>` : "";
    const sortT = ctrl("data-rkasc", [[false, "Höchste zuerst"], [true, "Niedrigste zuerst"]], asc);
    const worldT = r.kind === "td" ? "" : ctrl("data-rkworld", [[false, esc(league().name)], [true, "Top-5-Ligen"]], S.rkWorld);
    const lgShort = (lg) => ({ bl1: "BL", pl: "PL", laliga: "LL", seriea: "SA", ligue1: "L1" }[lg]);
    return head + explain(meta.l) + `<div class="controls rkctl">${sub}${sortT}${worldT}</div><div class="card tight list">${rows.map((x) => `<a class="li tap rkrow ${isMe(x) ? "me" : ""}" href="#/${x.lg}/team/${x.id}"><span class="rkn">${x.rank}</span>${crest(x.t)}<span class="grow" style="min-width:0"><div class="ell" style="font-weight:${isMe(x) ? 800 : 600}">${esc(x.t.name || "")}${world ? ` <span class="tiny dim">${lgShort(x.lg)}</span>` : ""}</div><div class="pbar" style="margin-top:5px"><i style="width:${(Math.abs(x.v) / max) * 100}%;background:${isMe(x) ? "var(--accent)" : "#ffffff40"}"></i></div></span><b class="num" style="min-width:58px;text-align:right">${rkFmt(x.v, meta.fmt, dec)}</b></a>`).join("")}</div>
      <p class="note">${rows.length} Teams ${world ? "der Top-5-Ligen" : "der " + esc(league().name)}. Gleiche Werte teilen sich einen Platz. Tippe auf ein Team für seine Seite.</p>`;
  }
  // Spieler
  const isPf = r.kind === "pf";
  meta = isPf ? pfMeta(r.key, r.idx) : pMeta(r.key);
  const noP90 = isPf || NO_P90.has(r.key) || BIO_KEYS[r.key];
  const p90 = S.rkP90 && !noP90;
  const rate = isPf || (NO_P90.has(r.key) && !["min", "apps", "starts"].includes(r.key) && !BIO_KEYS[r.key]);
  const minMin = S.rkMin ?? (p90 || rate ? 450 : 0);
  const all = await playerPool(S.rkWorld);
  const focus = all.find((x) => x.id === r.id);
  const val = (p) => (isPf ? p.fm?.[r.key]?.[r.idx] ?? null : BIO_KEYS[r.key] ? p[r.key] ?? null : pval(p, r.key, p90));
  const list = all.filter((p) => p.id === r.id || ((p.min || 0) >= minMin && (!S.rkPos || !focus || (focus.role ? p.role === focus.role : p.pg === focus.pg)) && val(p) != null && !(p.min === 0 && !BIO_KEYS[r.key])))
    .map((p) => ({ p, v: val(p) })).filter((x) => x.v != null);
  const asc = S.rkAsc ?? (ASC_DEFAULT.has(r.key) || !!meta.lower);
  list.sort((a, b) => (asc ? a.v - b.v : b.v - a.v));
  list.forEach((x) => (x.rank = 1 + list.filter((y) => (asc ? y.v < x.v : y.v > x.v)).length));
  const dec = p90 || ["xg", "npxg", "xa", "xgxa", "gmxg", "gPrevented"].includes(r.key);
  const max = Math.max(...list.map((x) => Math.abs(x.v)), 0.01);
  setTitle(esc(meta.l) + (p90 ? " pro 90" : ""));
  const me = list.find((x) => x.p.id === r.id);
  const head = me ? `<div class="card rkhead"><div class="row" style="gap:12px">${photo(me.p)}<div class="grow" style="min-width:0"><div class="ell" style="font-weight:800;font-size:17px">${esc(me.p.name)}</div><div class="muted small">Platz ${me.rank} von ${list.length}</div></div><b class="num pos" style="font-size:24px">${rkFmt(me.v, meta.fmt, dec)}</b></div></div>`
    : focus ? `<div class="card small muted">${esc(focus.name)} hat für diesen Wert noch keine Zahl.</div>` : "";
  const posName = focus && (ROLE_PL[focus.role] || POS_DE[focus.pg]) || null;
  const controls = `<div class="controls rkctl">
    ${noP90 ? "" : ctrl("data-rkp90", [[false, "Gesamt"], [true, "Pro 90"]], S.rkP90)}
    ${ctrl("data-rkasc", [[false, "Höchste zuerst"], [true, "Niedrigste zuerst"]], asc)}
    ${posName ? ctrl("data-rkpos", [[false, "Alle Positionen"], [true, `Nur ${posName}`]], !!S.rkPos) : ""}
    ${DFL_KEYS.includes(r.key) ? "" : ctrl("data-rkworld", [[false, esc(league().name)], [true, "Top-5-Ligen"]], S.rkWorld)}
    <select data-rkmin>${[0, 300, 450, 900].map((v) => `<option value="${v}" ${v === minMin ? "selected" : ""}>ab ${v} Minuten</option>`).join("")}</select></div>`;
  return head + explain(meta.l) + controls + `<div class="card tight list">${list.map((x) => { const p = x.p, mine = p.id === r.id; return `<a class="li tap rkrow ${mine ? "me" : ""}" href="#/${p.lg}/spieler/${p.id}"><span class="rkn">${x.rank}</span>${photo(p)}<span class="grow" style="min-width:0"><div class="ell" style="font-weight:${mine ? 800 : 600}">${esc(p.name)}</div><div class="row tiny muted" style="gap:5px">${crest(p.team, "sm")}<span class="ell">${esc(p.team?.short || "")}${p.min ? ` · ${int(p.min)} Min.` : ""}</span></div><div class="pbar" style="margin-top:4px"><i style="width:${(Math.abs(x.v) / max) * 100}%;background:${mine ? "var(--accent)" : "#ffffff40"}"></i></div></span><b class="num" style="min-width:58px;text-align:right">${rkFmt(x.v, meta.fmt, dec)}</b></a>`; }).join("")}</div>
    <p class="note">${list.length} Spieler ${S.rkWorld ? "der Top-5-Ligen" : "der " + esc(league().name)}${minMin ? ` mit mindestens ${minMin} Minuten` : ""}${S.rkPos && posName ? `, nur ${posName}` : ""}. Gleiche Werte teilen sich einen Platz. Tippe auf einen Spieler für seine Seite.</p>`;
}

/* ================================================================ Statistiken (Ranglisten) */
const CAT_ICON = { g: '<i class="ic">⚽</i>', ga: '<i class="ic">⚽</i>', headG: '<i class="ic">⚽</i>', penG: '<i class="ic">⚽</i>', a: '<i class="ic">👟</i>', kp: '<i class="ic">👟</i>',
  sv: '<i class="ic">🧤</i>', cs: '<i class="ic">🧤</i>', savePct: '<i class="ic">🧤</i>', gPrevented: '<i class="ic">🧤</i>', yc: '<span class="yc"></span>', rc: '<span class="rc"></span>',
  dist: '<i class="ic">🏃</i>', sprints: '<i class="ic">⚡</i>', intRuns: '<i class="ic">⚡</i>', speed: '<i class="ic">⚡</i>', duelsWon: '<i class="ic">💪</i>', duelPct: '<i class="ic">💪</i>', aerialWon: '<i class="ic">💪</i>', s_tackles: '<i class="ic">💪</i>' };
const LEADER_CATS = [
  ["g", "Tore"], ["a", "Vorlagen"], ["ga", "Tore + Vorlagen"], ["xg", "xG"], ["npxg", "xG ohne Elfmeter"], ["xa", "xA"], ["xgxa", "xG + xA"], ["gmxg", "Tore minus xG"],
  ["sh", "Schüsse"], ["sot", "Schüsse aufs Tor"], ["kp", "Schussvorlagen"], ["boxSh", "Schüsse im Strafraum"], ["headG", "Kopfballtore"], ["fs", "Gefoult worden"], ["fc", "Fouls"], ["yc", "Gelbe Karten"], ["rc", "Rote Karten"], ["off", "Abseits"],
  ["dist", "Laufdistanz (km)"], ["sprints", "Sprints"], ["intRuns", "Intensive Läufe"], ["speed", "Top-Speed (km/h)"], ["duelsWon", "Gewonnene Zweikämpfe"], ["duelPct", "Zweikampfquote"], ["aerialWon", "Gewonnene Kopfballduelle"], ["s_tackles", "Tacklings"], ["ballActions", "Ballaktionen"], ["passPct", "Passquote"],
  ["o_rating", "FotMob-Bewertung (Opta)"], ["o_drib", "Erfolgreiche Dribblings pro 90 (Opta)"], ["o_dribPct", "Dribbling-Erfolgsquote (Opta)"], ["o_chances", "Kreierte Chancen (Opta)"], ["o_bcc", "Großchancen kreiert (Opta)"],
  ["o_bcm", "Großchancen vergeben (Opta)"], ["o_boxT", "Ballkontakte im Strafraum pro 90 (Opta)"], ["o_accPass", "Angekommene Pässe pro 90 (Opta)"], ["o_passPct", "Passquote (Opta)"], ["o_longPct", "Quote lange Bälle (Opta)"],
  ["o_int", "Abgefangene Bälle pro 90 (Opta)"], ["o_clear", "Klärungen pro 90 (Opta)"], ["o_block", "Geblockte Schüsse pro 90 (Opta)"], ["o_possWonAtt", "Ballgewinne im letzten Drittel pro 90 (Opta)"],
  ["sf_tackles", "Tacklings (Sofascore, gesamt)"], ["sf_dribbles", "Erfolgreiche Dribblings (Sofascore)"], ["sf_interceptions", "Abgefangene Bälle (Sofascore)"], ["sf_clearances", "Klärungen (Sofascore)"], ["sf_blocks", "Geblockte Schüsse (Sofascore)"], ["sf_errors", "Fehler vor Gegentor (Sofascore)"],
  ["sv", "Paraden (Torwart)"], ["gPrevented", "Verhinderte Gegentore (Torwart)"], ["cs", "Zu-null-Spiele (Torwart)"], ["savePct", "Paradenquote (Torwart)"], ["min", "Minuten"],
  ["sotPct", "Schussgenauigkeit"], ["conv", "Chancenverwertung"], ["xgPerShot", "xG pro Schuss"], ["headSh", "Kopfballschüsse"], ["penG", "Elfmetertore"], ["crosses", "Flanken"],
  ["o_xgot", "xGOT (Opta)"], ["o_long", "Angekommene lange Bälle pro 90 (Opta)"], ["o_penWon", "Elfmeter herausgeholt (Opta)"], ["o_penConc", "Elfmeter verursacht (Opta)"],
  ["gc", "Gegentore (Torwart)"], ["sotFaced", "Schüsse aufs Tor gegen (Torwart)"], ["xgotFaced", "xG aufs Tor gegen (Torwart)"], ["o_saves", "Paraden pro 90 (Torwart, Opta)"],
  ["apps", "Spiele"], ["starts", "Startelf"], ["minPerG", "Minuten pro Tor"],
];
// Gliederung im Auswahlmenü (jeder Wert steht in genau einem Bereich)
const CAT_GROUPS = [
  ["Tore & Abschluss", ["g", "xg", "npxg", "gmxg", "sh", "sot", "sotPct", "conv", "boxSh", "xgPerShot", "headSh", "headG", "penG", "o_boxT", "o_xgot", "o_bcm", "o_penWon", "minPerG"]],
  ["Chancenkreierung", ["xa", "kp", "o_chances", "o_bcc", "xgxa"]],
  ["Passspiel & Vorlagen", ["a", "ga", "o_accPass", "o_passPct", "passPct", "o_long", "o_longPct", "crosses", "ballActions"]],
  ["Dribbling", ["o_drib", "o_dribPct"]],
  ["Defensive & Zweikämpfe", ["duelsWon", "duelPct", "aerialWon", "s_tackles", "o_int", "o_clear", "o_block", "o_possWonAtt"]],
  ["Laufen & Tempo", ["dist", "intRuns", "sprints", "speed"]],
  ["Fouls & Karten", ["fs", "fc", "yc", "rc", "off", "o_penConc"]],
  ["Torwart", ["sv", "savePct", "gPrevented", "cs", "gc", "sotFaced", "xgotFaced", "o_saves"]],
  ["Überblick", ["o_rating", "min", "apps", "starts"]],
];
const catSelect = (cur) => { const lab = Object.fromEntries(LEADER_CATS); const used = new Set(CAT_GROUPS.flatMap((g) => g[1]));
  return [...CAT_GROUPS, ["Weitere", LEADER_CATS.map((c) => c[0]).filter((k) => !used.has(k))]].filter((g) => g[1].length).map(([t, ks]) => `<optgroup label="${esc(t)}">${ks.filter((k) => lab[k]).map((k) => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(lab[k])}</option>`).join("")}</optgroup>`).join(""); };
const TEAM_CATS = [["xg", "xG"], ["opp_xg", "xG gegen", true], ["xpts", "xPts"], ["gf", "Tore"], ["ga", "Gegentore", true], ["possessionPct", "Ballbesitz"], ["passPct", "Passquote"], ["totalShots", "Schüsse"], ["shotsOnTarget", "Schüsse aufs Tor"],
  ["opp_totalShots", "Schüsse gegen", true], ["wonCorners", "Ecken"], ["totalTackles", "Tacklings"], ["interceptions", "Abgefangene Bälle"], ["totalClearance", "Klärungen"], ["saves", "Paraden"], ["foulsCommitted", "Fouls"], ["yellowCards", "Gelbe Karten"], ["redCards", "Rote Karten"], ["offsides", "Abseits"],
  ["sotPct", "Schussgenauigkeit"], ["conv", "Chancenverwertung"], ["blockedShots", "Geblockte Schüsse"], ["penGoals", "Elfmetertore"], ["opp_shotsOnTarget", "Schüsse aufs Tor gegen", true], ["savePct", "Paradenquote"], ["tacklePct", "Erfolgreiche Tacklings"],
  ["totalPasses", "Pässe"], ["accuratePasses", "Angekommene Pässe"], ["totalCrosses", "Flanken"], ["crossPct", "Flankenquote"], ["totalLongBalls", "Lange Bälle"], ["longPct", "Quote lange Bälle"],
  ["gd", "Tordifferenz"], ["xgd", "xG-Differenz"], ["fin", "Tore minus xG (Abschlussstärke)"], ["gkd", "xG gegen minus Gegentore (Abwehr/Torwart)"], ["xgot", "xGOT (aufs Tor)"], ["opp_xgot", "xG aufs Tor gegen", true]];

const PCT_CATS = new Set(["savePct", "duelPct", "passPct", "o_dribPct", "o_passPct", "o_longPct", "sotPct", "conv"]);
const catFmt = (k, v, dec) => (v == null ? "–" : PCT_CATS.has(k) ? Math.round(v) + "%" : k === "o_rating" || ["o_int", "o_clear", "o_block", "o_boxT", "o_saves"].includes(k) ? f2(v) : dec ? f2(v) : ["dist", "speed"].includes(k) || (k.startsWith("o_") && !Number.isInteger(v)) ? f1(v) : int(v));
// Übersicht: alle Werte nacheinander mit den Top 5
const OVERVIEW = [
  ["Tore & Abschluss", ["g", "xg", "npxg", "sh", "sot", "o_boxT", "o_bcm"]],
  ["Chancenkreierung", ["xa", "kp", "o_chances", "o_bcc", "xgxa"]],
  ["Passspiel & Dribbling", ["a", "ga", "o_drib", "o_dribPct", "o_accPass", "o_passPct", "o_longPct"]],
  ["Defensive & Zweikämpfe", ["duelsWon", "duelPct", "aerialWon", "s_tackles", "o_int", "o_possWonAtt", "o_clear", "o_block"]],
  ["Laufen & Tempo", ["dist", "sprints", "intRuns", "speed"]],
  ["Torhüter", ["sv", "cs", "gPrevented", "savePct"]],
  ["Bewertung & Disziplin", ["o_rating", "fs", "fc", "yc", "rc"]],
];
async function statsOverview(teams) {
  const players = ((await L("players.json")) || []).map(penrich);
  const label = Object.fromEntries(LEADER_CATS);
  const RATE = new Set(["o_dribPct", "o_passPct", "o_longPct", "savePct", "duelPct", "o_rating"]);
  const block = (k) => {
    if (!label[k]) return "";
    const gk = label[k].includes("(Torwart)") || ["sv", "cs", "gPrevented"].includes(k);
    const per90 = k === "dist"; // Laufdistanz fair pro 90 Minuten statt Saisonsumme
    const minMin = RATE.has(k) || k.startsWith("o_") || per90 ? 450 : 0;
    const val = (p) => pval(p, k, per90);
    const top = players.filter((p) => p.min >= minMin && (!gk || p.pg === "G") && val(p) != null && (k !== "gPrevented" || p.pg === "G"))
      .sort((a, b) => val(b) - val(a)).slice(0, 5);
    if (!top.length || !val(top[0])) return "";
    const dec = ["xg", "npxg", "xa", "gPrevented"].includes(k);
    return `<div class="card ov"><div class="ovh"><b>${esc(per90 ? "Laufdistanz pro 90 (km)" : label[k].replace(" (Torwart)", "").replace(" (Opta)", ""))}</b>${k.startsWith("o_") ? `<span class="tag">Opta</span>` : ""}<button class="ovall" data-statjump="${k}">Alle →</button></div>
      ${top.map((p, i) => `<a class="ovr tap" href="#/${S.lg}/spieler/${p.id}"><span class="dim small" style="width:16px">${i + 1}</span>${photo(p)}<span class="grow" style="min-width:0"><div class="ell" style="font-weight:${i ? 600 : 800}">${esc(p.name)}</div><div class="row tiny muted" style="gap:5px">${crest(teams[p.tid], "sm")}<span class="ell">${esc(teams[p.tid]?.short || "")}</span></div></span><b class="num ${i ? "" : "pos"}" style="font-size:${i ? 16 : 19}px">${catFmt(k, val(p), dec)}</b></a>`).join("")}</div>`;
  };
  const ts = await L("teamstats.json");
  const tblock = (k, l, lower) => {
    if (!ts) return "";
    const avg = AVG_KEYS.has(k);
    const rows = Object.entries(ts).map(([tid, t]) => { const d = teamDerived(t); return { tid, v: avg ? d[k] : d[k] || 0 }; }).filter((r) => r.v != null).sort((a, b) => (lower ? a.v - b.v : b.v - a.v)).slice(0, 3);
    return `<div class="card ov"><div class="ovh"><b>${esc(l)}</b><button class="ovall" data-statjumpt="${k}">Alle →</button></div>${rows.map((r, i) => `<a class="ovr tap" href="#/${S.lg}/team/${r.tid}"><span class="dim small" style="width:16px">${i + 1}</span>${crest(teams[r.tid])}<span class="grow ell" style="font-weight:${i ? 600 : 800}">${esc(teams[r.tid]?.short || "")}</span><b class="num ${i ? "" : "pos"}">${avg ? Math.round(r.v) + "%" : Number.isInteger(r.v) ? r.v : f1(r.v)}</b></a>`).join("")}</div>`;
  };
  return `<p class="note" style="margin-top:0">Wische in jeder Reihe zur Seite für weitere Werte.</p>` + OVERVIEW.map(([title, keys]) => { const h = keys.map(block).join(""); return h ? `<div class="h">${title}</div><div class="ovrow">${h}</div>` : ""; }).join("") +
    `<div class="h">Teams</div><div class="ovrow">` + [["xg", "xG"], ["opp_xg", "Wenigste xG gegen", true], ["possessionPct", "Ballbesitz"], ["passPct", "Passquote"], ["totalShots", "Schüsse"], ["totalTackles", "Tacklings"]].map(([k, l, lo]) => tblock(k, l, lo)).join("") + `</div>` +
    `<p class="note">Tippe auf „Alle →“ für die komplette Rangliste mit Filtern. Quoten und Opta-Werte erst ab 450 Minuten. Tacklings${S.lg === "bl1" ? "" : ", Zweikämpfe und Kopfballduelle"} kommen täglich von StatsHub und nur für die besten 30 bis 40 der Liga.</p>`;
}

// Alle weiteren Teamwerte (Opta, Spielverlauf, Laufdaten) als Links zur jeweiligen Rangliste
function moreTeamVals() {
  const row = (l, href) => `<div class="kv tap" data-rk data-go="${href}"><span class="k">${esc(l)}</span><i class="chev"></i></div>`;
  const rows = [
    ...OPTA_T.map(([k, i, l]) => row(l.replace(" (Opta)", "") + " · Opta", rkHref("tf", k, i, "0"))),
    ...Object.entries(TV).map(([k, x]) => row(x[0], rkHref("tv", k, "0"))),
    ...(S.lg === "bl1" ? [["km", "Ø km pro Spiel"], ["kmOpp", "Ø km der Gegner"], ["spr", "Ø Sprints pro Spiel"], ["xg", "xG (offiziell, DFL)"]].map(([k, l]) => row(l, rkHref("td", k, "0"))) : []),
    row("Elo-Wertung", rkHref("te", "elo", "0")),
  ];
  return `<div class="h">Weitere Teamwerte</div><div class="card tight list">${rows.join("")}</div><p class="note">Tippe einen Wert an, dann siehst du die Rangliste aller Teams.</p>`;
}
async function vStats() {
  const seg = `<div class="seg">${[["uebersicht", "Übersicht"], ["spieler", "Spieler"], ["teams", "Teams"]].map(([k, l]) => `<button class="${S.statKind === k ? "on" : ""}" data-skind="${k}">${l}</button>`).join("")}</div>`;
  const { teams } = await base();
  if (S.statKind === "uebersicht") return seg + (await statsOverview(teams));
  if (S.statKind === "teams") {
    const ts = await L("teamstats.json");
    if (!ts) return seg + `<div class="empty">Noch keine Teamstatistiken.</div>`;
    const cat = TEAM_CATS.find((c) => c[0] === S.statCatT) || TEAM_CATS[0];
    const avg = AVG_KEYS.has(cat[0]);
    const rows = Object.entries(ts).map(([tid, t]) => { const d = teamDerived(t); const v = avg ? d[cat[0]] : S.statP90 ? (d[cat[0]] || 0) / (d.games || 1) : d[cat[0]] || 0; return { tid, v }; })
      .sort((a, b) => (cat[2] ? a.v - b.v : b.v - a.v));
    const max = Math.max(...rows.map((r) => Math.abs(r.v || 0)), 0.01);
    return seg + `<div class="controls"><select data-statcatt>${TEAM_CATS.map(([k, l]) => `<option value="${k}" ${k === cat[0] ? "selected" : ""}>${l}</option>`).join("")}</select>
      <div class="toggle" style="flex:none">${[[false, "Gesamt"], [true, "Pro Spiel"]].map(([v, l]) => `<button class="${S.statP90 === v ? "on" : ""}" data-sp90="${v}">${l}</button>`).join("")}</div></div>
      ${explain(cat[1])}<div class="card tight list">${rows.map((r, i) => `<a class="li tap" href="#/${S.lg}/team/${r.tid}"><span class="dim small" style="width:20px">${i + 1}</span>${crest(teams[r.tid])}<span class="grow"><div class="ell small" style="font-weight:600">${esc(teams[r.tid]?.short || "")}</div><div class="pbar" style="margin-top:5px"><i style="width:${(Math.abs(r.v || 0) / max) * 100}%;background:var(--accent)"></i></div></span><b class="num" style="width:58px;text-align:right">${avg ? Math.round(r.v) + "%" : S.statP90 || !Number.isInteger(r.v) ? f2(r.v) : r.v}</b></a>`).join("")}</div></div>${moreTeamVals()}`;
  }
  const players = ((await L("players.json")) || []).map(penrich);
  if (!players.length) return seg + `<div class="empty">Noch keine Spielerstatistiken.</div>`;
  const cat = LEADER_CATS.find((c) => c[0] === S.statCat) || LEADER_CATS[0];
  const gkOnly = cat[1].includes("(Torwart)");
  const q = S.search.toLowerCase();
  const list = players.filter((p) => p.min >= S.statMin && (!S.statPos || (S.statPos.startsWith("r:") ? p.role === S.statPos.slice(2) : p.pg === S.statPos)) && (!S.statTeam || p.tid === S.statTeam) && (!gkOnly || p.pg === "G") && (!q || (p.name || "").toLowerCase().includes(q)) && pval(p, cat[0], S.statP90) != null)
    .sort((a, b) => (pval(b, cat[0], S.statP90) ?? -1e9) - (pval(a, cat[0], S.statP90) ?? -1e9)).slice(0, 100);
  const max = Math.max(...list.map((p) => Math.abs(pval(p, cat[0], S.statP90) || 0)), 0.01);
  const dec = (S.statP90 && !NO_P90.has(cat[0])) || ["xg", "npxg", "xa", "xgxa", "gmxg", "gPrevented", "xgPerShot", "xgotFaced"].includes(cat[0]);
  return seg + `<div class="controls">
      <select data-statcat>${catSelect(cat[0])}</select>
      <select data-statteam><option value="">Alle Teams</option>${Object.values(teams).sort((a, b) => a.name.localeCompare(b.name)).map((t) => `<option value="${t.id}" ${t.id === S.statTeam ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
      <select data-statpos><option value="">Alle Positionen</option><optgroup label="Rolle">${Object.entries(ROLE_DE).map(([k, l]) => `<option value="r:${k}" ${"r:" + k === S.statPos ? "selected" : ""}>${l}</option>`).join("")}</optgroup><optgroup label="Grobe Position">${Object.entries(POS_DE).map(([k, l]) => `<option value="${k}" ${k === S.statPos ? "selected" : ""}>${l}</option>`).join("")}</optgroup></select>
      <select data-statmin>${[0, 300, 600, 900].map((v) => `<option value="${v}" ${v === S.statMin ? "selected" : ""}>ab ${v} Minuten</option>`).join("")}</select>
      <input type="search" placeholder="Spieler suchen" value="${esc(S.search)}" data-search></div>${explain(cat[1])}
    <div class="row" style="justify-content:space-between;margin-bottom:10px"><span class="small muted">Top ${list.length}</span><div class="toggle">${[[false, "Gesamt"], [true, "Pro 90 Min."]].map(([v, l]) => `<button class="${S.statP90 === v ? "on" : ""}" data-sp90="${v}">${l}</button>`).join("")}</div></div>
    <div class="card tight list">${list.map((p, i) => {
      const v = pval(p, cat[0], S.statP90);
      return `<div class="li"><span class="dim small" style="width:22px">${i + 1}</span><a class="row grow tap" href="#/${S.lg}/spieler/${p.id}" style="gap:10px;min-width:0">${photo(p)}<span class="grow"><div class="ell" style="font-weight:600;font-size:14px">${esc(p.name)}</div>
        <div class="row tiny muted" style="gap:5px">${crest(teams[p.tid], "sm")}<span class="ell">${esc(teams[p.tid]?.short || "")} · ${int(p.min)}′</span></div><div class="pbar" style="margin-top:5px"><i style="width:${(Math.abs(v || 0) / max) * 100}%;background:var(--accent)"></i></div></span></a>
        <span class="lv">${CAT_ICON[cat[0]] || ""}<b class="num">${catFmt(cat[0], v, dec)}</b></span><span class="pick ${S.picks.includes(p.id) ? "on" : ""}" data-pick="${p.id}" title="Zum Vergleich auswählen">${S.picks.includes(p.id) ? "✓" : "VS"}</span></div>`;
    }).join("")}</div>
    <p class="note">Tippe auf einen Spieler für seine Seite. Mit „VS“ wählst du zwei Spieler für einen direkten Vergleich.</p>
    ${S.picks.length === 2 ? `<button class="fab" data-go="#/${S.lg}/vergleich">Vergleichen</button>` : ""}`;
}

async function vVergleich() {
  const { teams } = await base();
  const players = ((await L("players.json")) || []).map(penrich);
  const [a, b] = S.picks.map((id) => players.find((p) => p.id === id));
  setTitle("Spielervergleich");
  if (!a || !b) return `<div class="empty">Bitte zwei Spieler aus derselben Liga wählen.</div>`;
  const pool = players.filter((x) => x.min >= 450);
  const keys = [["g", "Tore"], ["xg", "xG"], ["npxg", "xG ohne Elfm."], ["a", "Vorlagen"], ["xa", "xA"], ["sh", "Schüsse"], ["sot", "Schüsse aufs Tor"], ["kp", "Schussvorlagen"], ["boxSh", "Schüsse im Strafraum"], ["fs", "Gefoult worden"], ["fc", "Fouls"], ["sv", "Paraden"]];
  const rows = keys.map(([k, l]) => {
    const va = pval(a, k, true), vb = pval(b, k, true), arr = pool.map((x) => pval(x, k, true));
    const pc = (v) => Math.round((arr.filter((x) => x < v).length / Math.max(1, arr.length)) * 100);
    if (!va && !vb) return "";
    return `<div class="cmp"><div class="lb">${l} pro 90</div><div class="num">${f2(va)}</div>
      <div class="dbar" style="--hc:var(--blue);--ac:var(--accent)"><div><i style="width:${pc(va)}%"></i></div><div><i style="width:${pc(vb)}%"></i></div></div><div class="num r">${f2(vb)}</div></div>`;
  }).join("");
  const head = (p, c) => `<a href="#/${S.lg}/spieler/${p.id}" style="text-align:center;flex:1;display:flex;flex-direction:column;align-items:center">${photo(p, "xl")}<div style="font-weight:700;margin-top:6px;color:${c}">${esc(p.name)}</div><div class="tiny muted">${esc(teams[p.tid]?.short || "")} · ${int(p.min)}′ · ${p.g || 0} T / ${p.a || 0} V</div></a>`;
  return `<div class="card"><div class="row" style="align-items:flex-start">${head(a, "var(--blue)")}${head(b, "var(--accent)")}</div></div>
    <div class="card">${rows}</div><p class="note">Werte pro 90 Minuten. Die Balkenlänge zeigt das Perzentil in der Liga (alle Spieler ab 450 Minuten).</p>
    <button class="card tap" style="width:100%;text-align:center;font-weight:700" data-clearpicks>Auswahl zurücksetzen</button>`;
}

/* ================================================================ Prognosen */
async function vPrognose() {
  const tabs = [["spieltag", "Nächster Spieltag"], ["saison", "Saison-Simulation"], ["elo", "Elo-Stärke"]];
  const seg = `<div class="seg">${tabs.map(([k, l]) => `<button class="${S.progTab === k ? "on" : ""}" data-ptab="${k}">${l}</button>`).join("")}</div>`;
  const [{ byName, teams }, fc, elo, fc2] = await Promise.all([base(), L("forecast.json"), load("elo.json"), L("fcharts.json")]);
  const T = (n) => byName[n] || { name: n, short: n };
  if (S.progTab === "elo") {
    const rows = elo?.[S.lg] || [];
    if (!rows.length) return seg + `<div class="empty">Noch keine Elo-Werte.</div>`;
    return seg + `<p class="note">Eigene Elo-Berechnung aus allen Ergebnissen inklusive Vorsaison: Siege gegen starke Gegner und hohe Siege zählen mehr. Trend = Veränderung in den letzten 5 Spielen.</p>
      <div class="tblwrap"><table class="tbl"><thead><tr><th class="l">#</th><th class="l">Team</th><th>Elo</th><th>Trend</th><th>Verlauf</th></tr></thead><tbody>${rows.map((r, i) => `<tr class="tap" data-go="#/${S.lg}/team/${T(r.team).id || ""}"><td class="l dim">${i + 1}</td>${teamCell(T(r.team))}<td><b>${r.elo}</b></td><td class="${r.trend > 0 ? "pos" : r.trend < 0 ? "neg" : ""}">${sign(r.trend, 0)}</td><td>${spark(r.hist)}</td></tr>`).join("")}</tbody></table></div>`;
  }
  if (S.progTab === "saison") {
    if (!fc?.season) return seg + `<div class="empty">Noch keine Simulation.</div>`;
    const cell = (v) => `<td style="color:${v >= 50 ? "var(--text)" : v >= 5 ? "var(--muted)" : "var(--dim)"}">${v >= 99.95 ? "✓" : v < 0.05 ? "–" : v >= 10 ? Math.round(v) + "%" : f1(v) + "%"}</td>`;
    const pl = fc.season.some((r) => r.playoff);
    return seg + `<p class="note">${int(fc.sims)} simulierte Saisonverläufe der restlichen ${fc.remaining} Spiele auf Basis der Elo-Stärke. Pkt = erwartete Punkte am Saisonende.</p>
      <div class="tblwrap"><table class="tbl"><thead><tr><th class="l">Team</th><th>Pkt</th><th>Meister</th><th>CL</th><th>Europa</th>${pl ? "<th>Rel.</th>" : ""}<th>Abstieg</th></tr></thead><tbody>
      ${fc.season.map((r) => `<tr class="tap" data-go="#/${S.lg}/team/${T(r.team).id || ""}">${teamCell(T(r.team))}<td><b>${Math.round(r.expPts)}</b></td>${cell(r.title)}${cell(r.cl)}${cell(r.europe)}${pl ? cell(r.playoff) : ""}${cell(r.rel)}</tr>`).join("")}</tbody></table></div>` + secondOpinion(fc2, teams);
  }
  if (!fc?.next?.length) return seg + `<div class="empty">Keine anstehenden Spiele.</div>`;
  return seg + `<div class="h">${fc.nextMd}. Spieltag</div>` + fc.next.map((m) => {
    const h = T(m.home), a = T(m.away), c = teamColors(h, a);
    return `<div class="card"><div class="row small" style="margin-bottom:8px"><div class="row grow" style="gap:6px">${crest(h, "sm")}<b class="ell">${esc(h.short)}</b></div><span class="tiny muted">${dt(m.kickoff, { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span><div class="row grow" style="justify-content:flex-end;gap:6px"><b class="ell">${esc(a.short)}</b>${crest(a, "sm")}</div></div>
      <div class="probbar"><div style="width:${m.p[0]}%;background:${c[0]};color:${txtOn(c[0])}">${m.p[0] >= 12 ? m.p[0] + "%" : ""}</div><div style="width:${m.p[1]}%;background:#56636f;color:#fff">${m.p[1] >= 12 ? m.p[1] + "%" : ""}</div><div style="width:${m.p[2]}%;background:${c[1]};color:${txtOn(c[1])}">${m.p[2] >= 12 ? m.p[2] + "%" : ""}</div></div>${(() => { const o = fc2?.next?.find((x) => x.hid === h.id && x.aid === a.id); return o ? `<div class="tiny muted" style="margin-top:6px">Zweitmeinung football-charts: ${o.p[0]} % · ${o.p[1]} % · ${o.p[2]} %</div>` : ""; })()}</div>`;
  }).join("") + `<p class="note">Sieg / Remis / Niederlage aus der Elo-Stärke beider Teams plus Heimvorteil. Die Zweitmeinung stammt aus dem Modell von football-charts.com (Data by football-charts.com).</p>`;
}
function secondOpinion(fc2, teams) {
  const rows = Object.entries(fc2?.season || {}).map(([tid, r]) => ({ t: teams[tid], ...r })).filter((r) => r.t);
  if (!rows.length) return "";
  const pc = (v) => (v == null ? "–" : v >= 99.95 ? "✓" : v < 0.05 ? "–" : v >= 10 ? Math.round(v) + " %" : f1(v) + " %");
  const list = (arr, k) => arr.map((r) => `<div class="kv"><span class="row grow" style="gap:6px">${crest(r.t, "sm")}<span class="ell">${esc(r.t.short)}</span></span><b class="num">${pc(r[k])}</b></div>`).join("");
  const title = rows.filter((r) => r.title >= 0.05).sort((a, b) => b.title - a.title).slice(0, 4), rel = rows.filter((r) => r.rel >= 0.05).sort((a, b) => b.rel - a.rel).slice(0, 4);
  return `<div class="h">Zweitmeinung football-charts</div><div class="card tight list"><div class="kv small muted">Meisterschaft</div>${list(title, "title")}<div class="kv small muted">Abstieg</div>${list(rel, "rel")}</div>
    <p class="note">Eigenes Modell von football-charts.com (Dixon-Coles, 10.000 Simulationen). Data by football-charts.com${fc2.at ? `, Stand ${dt(fc2.at, { day: "2-digit", month: "2-digit" })}` : ""}</p>`;
}
function spark(h) {
  if (!h || h.length < 2) return "";
  const mn = Math.min(...h), mx = Math.max(...h), W = 60, H = 18;
  return `<svg width="${W}" height="${H}" viewBox="-1 -1 ${W + 2} ${H + 2}"><polyline points="${h.map((v, i) => `${(i / (h.length - 1)) * W},${H - ((v - mn) / Math.max(1, mx - mn)) * H}`).join(" ")}" fill="none" stroke="var(--accent)" stroke-width="1.6"/></svg>`;
}

/* ================================================================ Mehr */
async function vMehr() {
  const [der, status] = await Promise.all([L("derived.json"), load("status.json", true)]);
  const f = der?.league;
  const facts = f?.games ? `<div class="h">Liga-Fakten ${esc(league().name)}</div>
    <div class="kpis">${[["Tore/Spiel", f.perGame], ["Heimsiege", f.homeWin + "%"], ["Remis", f.draw + "%"], ["Auswärtssiege", f.awayWin + "%"], ["Elfmetertore", f.pens], ["Eigentore", f.ownGoals]].map(([l, v]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join("")}</div>
    ${f.goalsBy.some((x) => x) ? `<div class="card"><div class="small muted">Wann fallen die Tore?</div>${buckets(f.goalsBy, null, der.buckets)}</div>` : ""}
    <div class="card tight list">${[["Häufigste Ergebnisse", f.commonScores.map(([s, n]) => `${s} (${n}×)`).join(", ")], ["Torreichstes Spiel", `${esc(f.highest.home)} ${f.highest.score} ${esc(f.highest.away)}`], ["Torlose Spiele", f.zeroZero], ["Tore ab der 80. Minute", f.lateGoals]].map(([k, v]) => `<div class="kv"><span class="k">${k}</span><span class="v small" style="max-width:55%">${v}</span></div>`).join("")}</div>` : "";
  const names = { espn: "Volllauf (alle Daten)", espn_live: "Live-Update", elo: "Elo-Berechnung", derive: "Eigene Statistiken", news: "Schlagzeilen", blcom: "DFL-Laufdaten", clubinfo: "Vereinsinfos", fcharts: "football-charts-Prognosen" };
  const src = Object.entries(status?.sources || {}).map(([k, v]) => `<div class="kv"><span>${v.ok ? "🟢" : "🔴"}</span><span class="k">${esc(names[k] || k)}</span>
    <span class="v small muted">${v.ok ? dt(v.updated, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : esc(v.error || "Fehler")}</span></div>`).join("");
  const lex = `<div class="h" id="lexikon">Lexikon</div>
    <div class="card small" style="line-height:1.6"><b style="color:var(--accent)">So berechnen wir xG</b><br>
    Für jeden Schuss kennen wir die Position auf dem Platz und ob es ein Kopfball, Freistoß oder Elfmeter war. Daraus berechnen wir die Entfernung zum Tor und den Winkel, in dem das Tor für den Schützen offen ist.
    Ein Rechenmodell (logistische Regression) hat an 6.428 echten Schüssen aus der Bundesliga und La Liga gelernt, wie oft aus welcher Lage ein Tor fällt. Diese Schüsse stammen aus den frei verfügbaren StatsBomb-Daten.
    Beispiele: Elfmeter 0,76 · frei vor dem Tor aus 6 m etwa 0,45 · vom Elfmeterpunkt aus dem Spiel etwa 0,20 · aus 16 m etwa 0,09 · Kopfball aus 10 m etwa 0,06 · aus 25 m etwa 0,02.<br>
    <span class="muted">Profi-Modelle (Opta, StatsBomb) kennen zusätzlich Torwartposition, Verteidiger im Weg und Art der Vorlage. Unser Modell ist deshalb etwas ungenauer, liegt im Mittel aber nah dran.</span></div>
    <div class="card tight list">${GLOSS.filter(([, t, x]) => x.length > 25).map(([, t, x]) => `<details class="lex"><summary>${esc(t)}</summary><p>${esc(x)}</p></details>`).join("")}</div>`;
  return facts + lex + `<div class="h">Datenstand</div><div class="card tight list">${src || `<div class="kv muted">Noch keine Daten</div>`}</div>
    <div class="h">Woher die Daten kommen</div><div class="card small" style="line-height:1.6">Spiele, Aufstellungen, Spielstatistiken, Kader und Schüsse: ESPN.<br>Bundesliga-Laufdaten, offizielles xG und Formationen: bundesliga.com.<br>Schlagzeilen: RSS-Feeds von kicker, Sportschau, 11FREUNDE, BBC und ESPN.<br>xG, xA, xPts: eigenes Modell, trainiert auf 6.400 Schüssen aus StatsBomb Open Data.<br>Marktwerte und Fotos: Transfermarkt-Datensatz von dcaribou (Stand Juni 2026).<br>Zweikämpfe, Kopfballduelle und Tacklings: StatsHub, täglich über Claude abgerufen.<br>Zweitmeinung bei den Prognosen: football-charts.com.<br>Elo, Prognosen, Serien: eigene Berechnung.</div>
    <div class="h">Daten holen (FotMob, Sofascore)</div><a class="card tap" style="display:block" href="upload.html"><b style="color:var(--accent)">GitHub-Schlüssel für den Knopf eintragen →</b><div class="small muted" style="margin-top:4px">Einmalig, damit der Knopf die Daten selbst speichern kann.</div></a><a class="card tap" style="display:block" href="import.html"><b style="color:var(--accent)">Daten holen →</b><div class="small muted" style="margin-top:4px">Lesezeichen, mit dem du Statistikseiten selbst an Statz übergibst.</div></a>
    <div class="h">Version</div><div class="card small">App-Stand 23.12. 20:00 UTC</div>
    <div class="h">Als App installieren</div>${isApp() ? `<div class="card small">✓ Statz läuft als App, ohne Browser-Leiste.</div>` : `${installPrompt ? `<button class="card tap" style="width:100%;text-align:center;font-weight:800;color:var(--accent)" data-install>Statz als App installieren</button>` : ""}<div class="card small" style="line-height:1.6">Dann liegt Statz als eigenes Symbol auf dem Startbildschirm und öffnet sich ohne Chrome-Leiste.<br><b>Android:</b> in Chrome oben rechts auf ⋮ tippen, dann „App installieren“ (oder „Zum Startbildschirm hinzufügen“ → „Installieren“).<br><b>iPhone:</b> in Safari auf Teilen tippen, dann „Zum Home-Bildschirm“.</div>`}`;
}

/* ================================================================ News */
const ago = (iso) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  return m < 60 ? `vor ${Math.max(1, m)} Min.` : m < 1440 ? `vor ${Math.round(m / 60)} Std.` : m < 2880 ? "gestern" : dt(iso, { day: "2-digit", month: "2-digit" });
};
function newsList(items, teams) {
  return items.map((x) => `<a class="card news tap" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">
    ${x.img ? `<img class="nimg" loading="lazy" referrerpolicy="no-referrer" src="${esc(x.img)}" alt="" onerror="this.remove()">` : ""}
    <div class="grow"><div class="nt">${esc(x.t)}</div>${x.d ? `<div class="nd">${esc(x.d)}</div>` : ""}
    <div class="nm2">${(x.teams || []).slice(0, 3).map((tid) => crest(teams[tid], "sm")).join("")}<span>${esc(x.src)} · ${ago(x.at)}</span></div></div></a>`).join("");
}
async function vNews() {
  const [{ teams }, nj] = await Promise.all([base(), L("news.json")]);
  const items = nj?.items || [];
  if (!items.length) return `<div class="empty">Noch keine Schlagzeilen geladen.</div>`;
  const counts = {};
  items.forEach((x) => (x.teams || []).forEach((t) => (counts[t] = (counts[t] || 0) + 1)));
  const tids = Object.keys(teams).filter((t) => counts[t]).sort((a, b) => counts[b] - counts[a]);
  if (S.newsTeam && !teams[S.newsTeam]) S.newsTeam = "";
  const seg = `<div class="seg"><button class="${!S.newsTeam ? "on" : ""}" data-newsteam="">Alle</button>${tids.map((t) => `<button class="${S.newsTeam === t ? "on" : ""}" data-newsteam="${t}">${esc(teams[t].short || teams[t].name)}</button>`).join("")}</div>`;
  const shown = S.newsTeam ? items.filter((x) => (x.teams || []).includes(S.newsTeam)) : items;
  return seg + newsList(shown, teams) + `<div class="note">Schlagzeilen von ${esc(Object.keys(nj.sources || {}).filter((k) => typeof nj.sources[k] === "number" && nj.sources[k] > 0).join(", ") || "–")} · Tippen öffnet den Artikel beim Anbieter.</div>`;
}

/* ================================================================ Lexikon: Erklärung zu jedem Wert */
const GLOSS = [
  [["xg", "expected goals (xg)", "expected goals", "xg (schnitt)"], "Expected Goals (xG)", "Wie viele Tore ein Spieler oder Team nach der Qualität der Chancen „hätte erzielen müssen“. Jeder Schuss bekommt eine Torwahrscheinlichkeit zwischen 0 und 1: Ein Elfmeter ist etwa 0,76 wert, ein Schuss aus 25 Metern nur etwa 0,02. Die Summe aller Schüsse ergibt das xG. Wie wir es berechnen, steht unter „Mehr“ im Lexikon."],
  [["npxg", "xg ohne elfmeter", "npxg"], "xG ohne Elfmeter (npxG)", "Wie xG, aber ohne Elfmeter. Zeigt besser, wie viele gute Chancen sich jemand aus dem Spiel heraus erarbeitet, weil Elfmeter vom Zufall und vom Schützenamt abhängen."],
  [["xga", "xg gegen", "xg gegen (xga)"], "xG gegen (xGA)", "Expected Goals der Gegner: Wie viele Gegentore ein Team nach der Qualität der zugelassenen Chancen hätte bekommen müssen. Niedrig ist gut und zeigt eine stabile Abwehr."],
  [["xgot", "xg aufs tor", "xgot", "xgot (aufs tor)"], "xGOT – xG der Schüsse aufs Tor", "Zählt nur Schüsse, die aufs Tor gingen (inkl. Tore). Zeigt, wie viel Torgefahr tatsächlich beim Torwart ankam. Hinweis: Wir kennen nicht, wohin im Tor der Schuss ging, deshalb ist es das xG dieser Schüsse und kein echtes Opta-xGOT."],
  [["xg aufs tor gegen", "xgot gegen"], "xGOT gegen", "Torgefahr der Schüsse, die beim eigenen Torwart ankamen. Daraus berechnen wir „Verhinderte Gegentore“."],
  [["xa", "expected assists (xa)", "expected assists"], "Expected Assists (xA)", "Das xG der Schüsse, die ein Spieler vorbereitet hat. Bereitet er eine Großchance vor (z. B. 0,5 xG) und der Mitspieler vergibt, bekommt er trotzdem 0,5 xA. Misst also die Qualität der Vorlagen, egal ob getroffen wurde."],
  [["xg + xa", "xg+xa"], "xG + xA", "Erwartete Tore plus erwartete Vorlagen: Wie stark ein Spieler insgesamt an Torchancen beteiligt ist."],
  [["xpts", "expected points (xpts)", "expected points"], "Expected Points (xPts)", "Wie viele Punkte ein Team nach den Chancen verdient hätte. Wir spielen jedes Spiel mit den xG-Werten jedes Schusses tausendfach durch und berechnen, wie oft das Team gewonnen, unentschieden gespielt oder verloren hätte. 70 % Siegchance = 2,1 xPts (plus Unentschieden-Anteil)."],
  [["δ", "pkt − xpts", "punkte minus xpts"], "Δ (Punkte minus xPts)", "Positiv: Das Team hat mehr Punkte geholt, als die Chancen hergeben (Glück, starke Abschlüsse oder Torwart). Negativ: weniger als verdient. Große Abweichungen gleichen sich auf Dauer oft aus."],
  [["xg±", "xg diff"], "xG-Differenz", "Eigenes xG minus xG der Gegner. Einer der besten Werte, um zu sehen, wie gut ein Team wirklich spielt."],
  [["tore minus xg", "tore−xg"], "Tore minus xG", "Positiv: mehr Tore als erwartet (guter Abschluss oder Glück). Negativ: Chancen werden liegen gelassen."],
  [["xg pro schuss", "xg/schuss"], "xG pro Schuss", "Durchschnittliche Qualität der Schüsse. Hoch heißt: schießt vor allem aus guten Positionen, niedrig: viele Fernschüsse."],
  [["schussgenauigkeit", "genauigkeit"], "Schussgenauigkeit", "Anteil der Schüsse, die aufs Tor gingen (inklusive Tore)."],
  [["chancenverwertung", "verwertung"], "Chancenverwertung", "Anteil der Schüsse, die zu einem Tor wurden."],
  [["schüsse aufs tor", "aufs tor"], "Schüsse aufs Tor", "Schüsse, die der Torwart halten müsste oder die drin sind. Schüsse daneben, an den Pfosten oder geblockte zählen nicht."],
  [["geblockte schüsse"], "Geblockte Schüsse", "Schüsse, die ein Feldspieler vor dem Tor abgefälscht oder geblockt hat."],
  [["schüsse im strafraum", "im strafraum"], "Schüsse im Strafraum", "Schüsse von innerhalb des 16-Meter-Raums. Von dort fallen die meisten Tore."],
  [["schussvorlagen", "schuss-vorlagen"], "Schussvorlagen", "Pässe, nach denen ein Mitspieler direkt geschossen hat (auch ohne Tor). Englisch: Key Passes."],
  [["paraden", "paraden (torwart)"], "Paraden", "Gehaltene Schüsse aufs Tor."],
  [["paradenquote", "paradenquote (torwart)", "paraden-quote"], "Paradenquote", "Anteil der Schüsse aufs Tor, die der Torwart gehalten hat."],
  [["verhinderte gegentore", "verhinderte gegentore (torwart)", "verhindert"], "Verhinderte Gegentore", "xG der Schüsse aufs Tor, die der Torwart abbekommen hat, minus tatsächliche Gegentore. +3 heißt: Er hat etwa 3 Tore mehr verhindert, als ein Durchschnittstorwart. Negativ: Er hat mehr kassiert als erwartet."],
  [["zu-null-spiele", "zu null", "zu-null-spiele (torwart)"], "Zu-null-Spiele", "Spiele ohne Gegentor, in denen der Torwart (fast) durchgespielt hat."],
  [["laufdistanz (km)", "lauf-distanz", "laufdistanz"], "Laufdistanz", "Gesamte Strecke, die der Spieler gelaufen ist, gemessen vom offiziellen DFL-Tracking mit Kameras im Stadion. Pro 90 Minuten laufen Feldspieler meist 10 bis 12,5 km. Quelle: bundesliga.com, nur Bundesliga."],
  [["sprints"], "Sprints", "Läufe mit mehr als 25 km/h, die mindestens eine Sekunde dauern (DFL-Tracking). Quelle: bundesliga.com."],
  [["intensive läufe"], "Intensive Läufe", "Läufe mit mehr als etwa 20 km/h, also schnelle Läufe inklusive Sprints (DFL-Tracking). Quelle: bundesliga.com."],
  [["top-speed (km/h)", "top-speed"], "Top-Speed", "Höchste gemessene Geschwindigkeit des Spielers in dieser Saison. Über 35 km/h gilt als sehr schnell."],
  [["gewonnene zweikämpfe", "zwei-kämpfe"], "Gewonnene Zweikämpfe", "Duelle um den Ball, die der Spieler gewonnen hat: am Boden und in der Luft, offensiv wie defensiv (offizielle DFL-Daten)."],
  [["zweikampfquote", "zweikampf-quote"], "Zweikampfquote", "Anteil der gewonnenen an allen Zweikämpfen. Über 55 % ist stark, Stürmer liegen oft unter 45 %, weil sie meist mit dem Rücken zum Tor kämpfen."],
  [["gewonnene kopfballduelle", "kopfball-duelle"], "Gewonnene Kopfballduelle", "Luftduelle, die der Spieler gewonnen hat."],
  [["ballaktionen", "ball-aktionen"], "Ballaktionen", "Wie oft der Spieler am Ball war: Pässe, Annahmen, Dribblings, Schüsse, Klärungen usw. Zeigt, wie stark jemand ins Spiel eingebunden ist."],
  [["flanken"], "Flanken", "Hereingaben aus dem Spiel von der Seite in den Strafraum."],
  [["tacklings"], "Tacklings", "Zweikämpfe am Boden, bei denen ein Spieler dem Gegner den Ball abnehmen will."],
  [["erfolgreiche tacklings"], "Erfolgreiche Tacklings", "Anteil der Tacklings, bei denen der Ball gewonnen wurde."],
  [["abgefangene bälle"], "Abgefangene Bälle", "Gegnerische Pässe, die abgefangen wurden (Interceptions)."],
  [["klärungen"], "Klärungen", "Bälle, die aus der Gefahrenzone weggeschlagen wurden."],
  [["passquote"], "Passquote", "Anteil der Pässe, die beim Mitspieler angekommen sind."],
  [["flankenquote"], "Flankenquote", "Anteil der Flanken, die einen Mitspieler erreicht haben."],
  [["quote lange bälle"], "Quote lange Bälle", "Anteil der weiten Pässe, die beim Mitspieler angekommen sind."],
  [["lange bälle"], "Lange Bälle", "Weite Pässe über etwa 30 Meter."],
  [["ballbesitz", "ballbesitz ø"], "Ballbesitz", "Anteil der Spielzeit mit dem Ball, aus den Pässen beider Teams geschätzt."],
  [["elo"], "Elo-Wertung", "Eigene Stärke-Zahl für jedes Team (Methode aus dem Schach, im Fußball z. B. von clubelo.com genutzt). Jedes Team startet mit seinem Wert aus der Vorsaison. Vor jedem Spiel wird aus dem Abstand der Werte (plus 40 Punkte Heimvorteil) eine Siegchance berechnet. Danach gibt der Verlierer Punkte an den Sieger ab: viele, wenn ein Außenseiter gewinnt, wenige bei einem Favoritensieg. Höhere Siege zählen etwas mehr, und zu 30 % fließt auch das xG-Ergebnis ein, damit Glückssiege weniger zählen. Neuere Spiele zählen automatisch mehr, weil jedes neue Ergebnis den Wert verschiebt und alte Ergebnisse so nach und nach an Gewicht verlieren. 1500 ist Durchschnitt, +100 Elo bedeutet etwa 64 % Siegchance auf neutralem Platz."],
  [["pz.", "perzentil"], "Perzentil", "Wie viel Prozent der Spieler auf derselben Position der Spieler in diesem Wert übertrifft. 90 = Top 10 %, 50 = Durchschnitt."],
  [["gefoult worden", "gefoult"], "Gefoult worden", "Wie oft der Spieler gefoult wurde. Hoch bei dribbelstarken Spielern."],
  [["fouls", "fouls begangen", "wenig fouls"], "Fouls", "Begangene Fouls. In den Kreisen gilt: weniger ist besser."],
  [["abseits", "wenig abseits"], "Abseits", "Wie oft der Spieler oder das Team im Abseits stand."],
  [["minuten pro tor"], "Minuten pro Tor", "Spielminuten geteilt durch Tore: alle wie viele Minuten der Spieler trifft. Niedrig ist gut."],
  [["sch"], "Sch", "Schüsse"], [["t"], "T", "Tore"], [["v"], "V", "Vorlagen"], [["st"], "ST", "Spieltag"],
  [["sp"], "Sp", "Spiele"], [["pkt"], "Pkt", "Punkte"], [["diff"], "Diff", "Tordifferenz"], [["s-u-n"], "S-U-N", "Siege, Unentschieden, Niederlagen"],
  [["form"], "Form", "Die letzten fünf Spiele, das neueste rechts. S = Sieg, U = Unentschieden, N = Niederlage."],
  [["wert"], "Fairplay-Wert", "Gelb zählt 1 Punkt, Rot (auch Gelb-Rot) zählt 3. Weniger ist fairer."],
  [["auslastung"], "Auslastung", "Durchschnittliche Zuschauer geteilt durch die Stadionkapazität."],
  [["schüsse"], "Schüsse", "Alle Torschüsse: aufs Tor, daneben und geblockt."],
  [["tore"], "Tore", "Erzielte Tore in dieser Saison (ohne Eigentore, Elfmeter zählen mit)."],
  [["vorlagen"], "Vorlagen", "Pässe oder Flanken, aus denen direkt ein Tor fiel."],
  [["kopfballschüsse"], "Kopfballschüsse", "Schüsse mit dem Kopf."], [["kopfballtore"], "Kopfballtore", "Tore mit dem Kopf."], [["elfmetertore"], "Elfmetertore", "Per Elfmeter erzielte Tore."],
  [["gegentore"], "Gegentore", "Tore, die der Torwart kassiert hat, solange er im Spiel war."],
  [["schüsse aufs tor gegen"], "Schüsse aufs Tor gegen", "Schüsse aufs Tor, die der Torwart abbekommen hat (gehalten und Gegentore)."],
  [["spiele"], "Spiele", "Spiele mit mindestens einer Minute Einsatz."], [["startelf"], "Startelf", "Spiele von Beginn an."], [["minuten"], "Minuten", "Gespielte Minuten ohne Nachspielzeit-Zuschlag."],
  [["tore + vorlagen"], "Tore + Vorlagen", "Scorerpunkte: Tore plus Vorlagen."],
  [["gelbe karten"], "Gelbe Karten", "Gelbe Karten in dieser Saison (Gelb-Rot zählt als Rot)."], [["rote karten"], "Rote Karten", "Rote Karten und Gelb-Rot."],
  [["ballkontakte im strafraum pro 90", "ballkontakte im strafraum", "strafraumkontakte", "strafraum-kontakte"], "Ballkontakte im Strafraum", "Wie oft ein Spieler pro 90 Minuten den Ball im gegnerischen Strafraum berührt. Zeigt, wie oft er in Torgefahr-Zonen auftaucht."],
  [["großchancen kreiert", "groß-chancen kreiert"], "Großchancen kreiert", "Pässe oder Aktionen, nach denen ein Mitspieler eine klare Torchance hatte (Opta-Definition: der Schütze hat eine sehr gute Chance, meist aus kurzer Distanz und frei)."],
  [["großchancen vergeben", "großchancen"], "Großchancen vergeben", "Klare Torchancen, die der Spieler selbst nicht verwertet hat. Weniger ist besser."],
  [["kreierte chancen", "chancen kreiert", "chancen-kreiert"], "Kreierte Chancen", "Pässe, aus denen ein Mitspieler zum Abschluss kam. Entspricht den Schussvorlagen laut Opta."],
  [["elfmeter herausgeholt"], "Elfmeter herausgeholt", "Wie oft der Spieler einen Elfmeter durch ein Foul an ihm erzwungen hat."],
  [["elfmeter verursacht"], "Elfmeter verursacht", "Wie oft ein Foul des Spielers zu einem Elfmeter geführt hat. Weniger ist besser."],
  [["pässe", "angekommene pässe"], "Angekommene Pässe", "Pässe pro 90 Minuten, die beim Mitspieler angekommen sind. Hoch bei Spielern, die das Spiel aufbauen."],
  [["dribblings", "dribbling-quote", "dribbling-erfolgsquote"], "Dribblings", "Erfolgreiche Dribblings pro 90 Minuten: Der Spieler geht an einem Gegner vorbei und behält den Ball. Die Quote zeigt, wie oft solche Versuche klappen."],
  [["ballgewinne im letzten drittel", "ballgewinne vorne", "ball-gewinne vorne"], "Ballgewinne im letzten Drittel", "Wie oft der Spieler pro 90 Minuten dem Gegner im letzten Drittel des Platzes den Ball abnimmt. Zeigt Pressing und Gegenpressing."],
  [["blocks", "geblockte schüsse"], "Geblockte Schüsse", "Schüsse, die der Spieler vor dem Tor mit dem Körper geblockt hat."],
  [["fotmob-bewertung", "bewertung"], "FotMob-Bewertung", "Durchschnittsnote von 1 bis 10, aus vielen Spielaktionen berechnet. 7,0 ist ordentlich, über 7,5 sehr stark."],
  [["__quellen"], "Woher die Werte kommen", "Eigene Werte (Tore, Schüsse, xG, xA, Karten, Einsätze) stammen aus ESPN und unserem eigenen xG-Modell. Laufdistanz, Sprints und Zweikämpfe der Bundesliga kommen von der DFL (bundesliga.com). Dribblings, Pässe, Defensivwerte und Bewertung sind Opta-Daten über FotMob. Tacklings und Zweikämpfe außerhalb der Bundesliga kommen von StatsHub, nur für die Besten der Liga. Marktwerte: Transfermarkt, Stand Juni 2026."],
  [["marktwert", "kaderwert"], "Marktwert", "Geschätzter Wert laut Transfermarkt-Community. Stand Juni 2026, da neuere Daten nicht frei verfügbar sind."],
];
const GLOSS_MAP = new Map();
GLOSS.forEach(([keys, title, text]) => keys.forEach((k) => GLOSS_MAP.set(k, [title, text])));
const tipKey = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
// Erklärung finden, auch wenn der Name Zusätze trägt („… pro 90“, „(Opta)“)
function glossFor(txt) {
  let k = tipKey(txt || "");
  for (const f of [(x) => x, (x) => x.replace(/ \((opta|torwart|dfl)\)$/, ""), (x) => x.replace(/ pro (90|spiel)$/, ""), (x) => x.replace(/^(angekommene|erfolgreiche) /, "")]) { k = f(k); if (GLOSS_MAP.has(k)) return k; }
  return GLOSS_MAP.has(tipKey(txt || "")) ? tipKey(txt) : null;
}
function markTips(root) {
  root.querySelectorAll(".kv .k, th, .kpi span, .statrow .lbl span, .glossable").forEach((el) => {
    if (el.dataset.tip || el.dataset.qmDone || el.querySelector("[data-tip]")) return;
    if (el.closest("[data-rk]")) {
      // Antippbare Zeilen (Rangliste): kleines „?“ neben dem Namen erklärt den Wert
      if (!el.classList.contains("k")) return;
      const gq = glossFor(el.textContent);
      if (!gq) return;
      const q = document.createElement("span");
      q.className = "qm"; q.dataset.tip = gq; q.textContent = "?"; el.appendChild(q);
      el.dataset.qmDone = "1";
      return;
    }
    const first = el.firstChild, mixed = first?.nodeType === 3 && el.children.length;
    const txt = first?.nodeType === 3 ? first.textContent : el.textContent;
    const g = GLOSS_MAP.get(tipKey(txt || ""));
    if (!g) return;
    let target = el;
    if (mixed) { target = document.createElement("span"); target.textContent = first.textContent; first.replaceWith(target); }
    target.dataset.tip = tipKey(txt); target.classList.add("hastip");
  });
}
function showTip(key, anchor) {
  const g = GLOSS_MAP.get(key); if (!g) return;
  let box = $("#tip");
  if (!box) { box = document.createElement("div"); box.id = "tip"; document.body.appendChild(box); }
  box.innerHTML = `<b>${esc(g[0])}</b><p>${esc(g[1])}</p>`;
  box.className = "show";
  const r = anchor.getBoundingClientRect(), bw = Math.min(340, innerWidth - 24);
  box.style.width = bw + "px";
  box.style.left = Math.max(12, Math.min(innerWidth - bw - 12, r.left + r.width / 2 - bw / 2)) + "px";
  const h = box.offsetHeight, below = r.bottom + 8 + h < innerHeight - 90;
  box.style.top = (below ? r.bottom + 8 : Math.max(12, r.top - h - 8)) + "px";
}
const explain = (label) => { const g = GLOSS_MAP.get(tipKey(label)); return g ? `<div class="explain"><b>${esc(g[0])}:</b> ${esc(g[1])}</div>` : ""; };
const hideTip = () => { const b = $("#tip"); if (b) b.className = ""; };
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-tip]");
  const open = $("#tip.show");
  const inTh = t && t.closest(".tbl th");
  if (inTh) { hideTip(); return; }
  if (t && !(open && open.dataset.for === t.dataset.tip)) { e.stopImmediatePropagation(); showTip(t.dataset.tip, t); $("#tip").dataset.for = t.dataset.tip; return; }
  if (open) { hideTip(); $("#tip").dataset.for = ""; if (!t) return; e.stopImmediatePropagation(); }
}, true);
addEventListener("scroll", hideTip, { passive: true });

/* ================================================================ Tabellen sortieren: Spaltenkopf antippen */
const sortVal = (td) => {
  const t = (td?.innerText || "").trim().replace(/\u2212/g, "-");
  if (!t || t === "–") return null;
  let m = t.match(/^(-?\d+):(\d+)$/); if (m) return +m[1] + +m[2] / 1000;
  m = t.replace(/\./g, "").replace(",", ".").match(/^[+-]?\d+(\.\d+)?/);
  if (m && /^[+-]?[\d.,]+\s*(%|′|'|km|Mio\.?|J\.)?\s*\*?$/.test(t)) return parseFloat(m[0]);
  return t.toLowerCase();
};
document.addEventListener("click", (e) => {
  const th = e.target.closest(".tbl th");
  if (!th) return;
  const table = th.closest("table"), tb = table.tBodies[0];
  if (!tb) return;
  const idx = [...th.parentNode.children].indexOf(th);
  const rows = [...tb.rows];
  const vals = rows.map((r) => sortVal(r.cells[idx]));
  const text = vals.some((v) => typeof v === "string");
  const first = text || idx === 0 ? "asc" : "desc";
  const dir = th.dataset.sort ? (th.dataset.sort === "desc" ? "asc" : "desc") : first;
  table.querySelectorAll("th").forEach((x) => { delete x.dataset.sort; x.classList.remove("s-asc", "s-desc"); });
  th.dataset.sort = dir; th.classList.add("s-" + dir);
  const order = rows.map((r, i) => [r, vals[i], i]).sort((a, b) => {
    if (a[1] == null && b[1] == null) return a[2] - b[2];
    if (a[1] == null) return 1; if (b[1] == null) return -1;
    const c = typeof a[1] === "string" || typeof b[1] === "string" ? String(a[1]).localeCompare(String(b[1]), "de") : a[1] - b[1];
    return (dir === "asc" ? c : -c) || a[2] - b[2];
  });
  order.forEach(([r]) => tb.appendChild(r));
});


/* ================================================================ Wischen: links/rechts wechselt die Kategorie */
// Nimmt die Reiterleiste, die über der Wischstelle am nächsten liegt (z. B. Unterreiter vor Hauptreitern).
// Auf Hauptseiten ohne Reiter wechselt es den unteren Tab. Nicht, wenn man in einer seitlich wischbaren Reihe startet.
let swipe = null;
const hScrollable = (el) => {
  for (; el && el !== document.body; el = el.parentElement) {
    if (el.tagName === "INPUT" || el.tagName === "SELECT") return true;
    const ox = getComputedStyle(el).overflowX;
    if ((ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth + 2) return true;
  }
  return false;
};
document.addEventListener("touchstart", (e) => {
  if (e.touches.length !== 1) { swipe = null; return; }
  const t = e.touches[0];
  swipe = hScrollable(e.target) || e.target.closest("#tabbar, #top, #tip") ? null : { x: t.clientX, y: t.clientY, t: Date.now() };
}, { passive: true });
document.addEventListener("touchend", (e) => {
  if (!swipe) return;
  const t = e.changedTouches[0], dx = t.clientX - swipe.x, dy = t.clientY - swipe.y, y0 = swipe.y;
  swipe = null;
  if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
  const dir = dx < 0 ? 1 : -1; // nach links wischen = nächste Kategorie
  const bars = [...document.querySelectorAll("#view .seg:not([data-noswipe]), #view .mdbar")].filter((b) => b.offsetParent && b.querySelector(".on"));
  let bar = null;
  for (const b of bars) if (b.getBoundingClientRect().top < y0) bar = b;
  if (!bar) bar = bars[0];
  if (bar) {
    const btns = [...bar.querySelectorAll(bar.classList.contains("mdbar") ? ".scroller .md" : ":scope > button")];
    const i = btns.findIndex((b) => b.classList.contains("on")), nb = btns[i + dir];
    if (i < 0 || !nb) return;
    swipeFx(dir); nb.click(); return;
  }
  const { view } = route();
  if (DETAIL.has(view)) return;
  const tabs = TABS.map((x) => x[0]), i = tabs.indexOf(view), nt = tabs[i + dir];
  if (i >= 0 && nt) { swipeFx(dir); go(`#/${S.lg}/${nt}`); }
}, { passive: true });
function swipeFx(dir) {
  const v = $("#view");
  v.classList.remove("swl", "swr"); void v.offsetWidth; v.classList.add(dir > 0 ? "swl" : "swr");
}
/* ================================================================ Events */
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-fav],[data-vtab],[data-rkp90],[data-rkasc],[data-rkpos],[data-rkworld],[data-cmppos],[data-statjump],[data-statjumpt],[data-newsteam],[data-go],[data-lg],[data-md],[data-tbl],[data-formn],[data-ttab],[data-tgrp],[data-mtab],[data-h2hf],[data-cuptbl],[data-pp90],[data-cmpw],[data-tview],[data-sp90],[data-skind],[data-ptab],[data-pick],[data-pickplayer],[data-clearpicks],[data-back]");
  if (!t) return;
  const d = t.dataset;
  if (d.pick) { e.preventDefault(); e.stopPropagation(); const i = S.picks.indexOf(d.pick); if (i >= 0) S.picks.splice(i, 1); else S.picks = [...S.picks.slice(-1), d.pick]; return render(); }
  if (d.pickplayer) { if (!S.picks.includes(d.pickplayer)) S.picks = [...S.picks.slice(-1), d.pickplayer]; if (S.picks.length === 2) return go(`#/${S.lg}/vergleich`); S.statKind = "spieler"; return go(`#/${S.lg}/stats`); }
  if (d.back !== undefined) { if (history.length > 1) history.back(); else go(`#/${S.lg}/spiele`); return; }
  if (d.go) return go(d.go);
  if (d.lg) { S.lg = d.lg; localStorage.setItem("lg", d.lg); S.picks = []; S.statTeam = ""; return go(`#/${d.lg}/${route().view}`); }
  if (d.md) S.md[S.lg] = +d.md;
  else if (d.tbl) S.tblMode = d.tbl;
  else if (d.formn) S.formN = +d.formn;
  else if (d.ttab) S.teamTab = d.ttab;
  else if (d.fav) { const k = `${S.lg}:${d.fav}`; FAV.has(k) ? FAV.delete(k) : FAV.add(k); localStorage.setItem("fav", JSON.stringify([...FAV])); }
  else if (d.newsteam !== undefined) S.newsTeam = d.newsteam;
  else if (d.statjump) { S.statKind = "spieler"; S.statCat = d.statjump; S.statPos = ""; S.statTeam = ""; scrollTo(0, 0); }
  else if (d.statjumpt) { S.statKind = "teams"; S.statCatT = d.statjumpt; scrollTo(0, 0); }
  else if (d.tgrp) S.teamStatGroup = d.tgrp;
  else if (d.rkp90) S.rkP90 = d.rkp90 === "true";
  else if (d.rkasc) S.rkAsc = d.rkasc === "true";
  else if (d.rkpos) S.rkPos = d.rkpos === "true";
  else if (d.rkworld) S.rkWorld = d.rkworld === "true";
  else if (d.mtab) S.matchTab = d.mtab;
  else if (d.vtab) S.preTab = d.vtab;
  else if (d.h2hf) S.h2hF = d.h2hf;
  else if (d.pp90) S.playerP90 = d.pp90 === "true";
  else if (d.cmpw) S.cmpWorld = d.cmpw === "true";
  else if (d.cmppos) S.cmpPos = d.cmppos;
  else if (d.tview) { S.tblView = d.tview; localStorage.setItem("tblView", d.tview); }
  else if (d.sp90) S.statP90 = d.sp90 === "true";
  else if (d.skind) S.statKind = d.skind;
  else if (d.ptab) S.progTab = d.ptab;
  else if (d.cuptbl) S.cupTbl = d.cuptbl;
  else if (d.clearpicks !== undefined) { S.picks = []; return go(`#/${S.lg}/stats`); }
  render();
});
document.addEventListener("change", (e) => {
  const d = e.target.dataset, v = e.target.value;
  if (d.statcat !== undefined) S.statCat = v; else if (d.statcatt !== undefined) S.statCatT = v; else if (d.statteam !== undefined) S.statTeam = v;
  else if (d.rkmin !== undefined) S.rkMin = +v;
  else if (d.statpos !== undefined) S.statPos = v; else if (d.statmin !== undefined) S.statMin = +v; else return;
  render();
});
let st;
document.addEventListener("input", (e) => {
  if (e.target.dataset.search === undefined) return;
  clearTimeout(st);
  st = setTimeout(async () => { S.search = e.target.value; await render(); const s = $("[data-search]"); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 250);
});
let lastView = "";
window.addEventListener("hashchange", () => {
  const { view, arg } = route();
  const key = view + "/" + (arg || "");
  if (key !== lastView) {
    if (view === "team") S.teamTab = "uebersicht";
    if (view === "spiel") S.matchTab = "info";
    if (view === "rang") rkInit(arg);
  }
  lastView = key;
  $("#view").innerHTML = ""; render(); window.scrollTo(0, 0);
});
setInterval(() => {
  if (document.hidden) return;
  const { view } = route();
  if (view !== "spiele" && view !== "spiel") return;
  for (const k of Object.keys(cache)) if (k.endsWith("matches.json") || k.includes("/m/")) delete cache[k];
  render();
}, 60000);
// Installieren als App (ohne Browser-Leiste)
let installPrompt = null;
const isApp = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; if (route().view === "mehr") render(); });
window.addEventListener("appinstalled", () => { installPrompt = null; if (route().view === "mehr") render(); });
document.addEventListener("click", async (e) => {
  if (!e.target.closest("[data-install]") || !installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => null);
  installPrompt = null; render();
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => r.update());
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
if (!location.hash) history.replaceState(null, "", `#/${S.lg}/spiele`);
render();
