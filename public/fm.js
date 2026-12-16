/* Statz-Daten-Knopf für FotMob.
   Läuft nur, wenn du ihn selbst auf fotmob.com antippst, in deinem eigenen Browser.
   Holt die Spieler- und Team-Statistiklisten der Top-5-Ligen (dieselben Daten, die die Seite
   beim Durchblättern lädt) und packt sie in eine Datei zum Herunterladen. */
(async () => {
  const LEAGUES = [[54, "bundesliga", "bl1"], [47, "premier-league", "pl"], [87, "laliga", "laliga"], [55, "serie", "seriea"], [53, "ligue-1", "ligue1"]];
  const old = document.getElementById("statz-box");
  if (old) old.remove();
  const box = document.createElement("div");
  box.id = "statz-box";
  box.style.cssText = "position:fixed;z-index:2147483647;left:10px;right:10px;top:10px;background:#0b0f14;color:#fff;border:3px solid #36e2a0;border-radius:14px;padding:14px;font:16px/1.4 sans-serif;text-align:center";
  const msg = document.createElement("div");
  box.appendChild(msg);
  document.body.appendChild(box);
  const say = (t) => { msg.innerHTML = "<b>Statz</b>: " + t; };
  const btn = (label, fn) => { const b = document.createElement("button"); b.textContent = label; b.style.cssText = "background:#36e2a0;color:#06231a;border:0;border-radius:10px;padding:12px 16px;margin:10px 4px 0;font:bold 16px sans-serif"; b.onclick = fn; box.appendChild(b); return b; };
  btn("Schließen", () => box.remove());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const log = [];
  const out = { v: 1, at: new Date().toISOString(), from: location.href, leagues: {}, log, sample: null };
  try {
    let build = null;
    try { build = JSON.parse(document.getElementById("__NEXT_DATA__").textContent).buildId; } catch (e) { /* weiter unten */ }
    if (!build) {
      const m = performance.getEntriesByType("resource").map((e) => e.name).join(" ").match(/\/_next\/data\/([^/]+)\//);
      build = m && m[1];
    }
    if (!build) throw new Error("Build-ID nicht gefunden – bitte auf einer FotMob-Seite starten");
    log.push("build " + build);

    // 1. Für jede Liga: Statistik-Seite laden und darin die Saison-ID und alle Statistik-Namen finden
    const jobs = [];
    for (const [id, slug, key] of LEAGUES) {
      say(`Suche Statistiken: ${key} …`);
      try {
        const html = await (await fetch(`/de/leagues/${id}/stats/${slug}/players`, { credentials: "include" })).text();
        const re = new RegExp(`/leagues/${id}/stats/season/(\\d+)/(players|teams)/([a-z0-9_]+)`, "g");
        const found = new Map();
        let m;
        while ((m = re.exec(html))) found.set(m[2] + "/" + m[3], m[1]);
        // auch die Team-Seite durchsuchen (manche Team-Werte stehen nur dort)
        const html2 = await (await fetch(`/de/leagues/${id}/stats/${slug}/teams`, { credentials: "include" })).text();
        while ((m = re.exec(html2))) found.set(m[2] + "/" + m[3], m[1]);
        log.push(`${key}: ${found.size} Listen`);
        out.leagues[key] = { id, players: {}, teams: {} };
        for (const [k, sid] of found) { const [kind, stat] = k.split("/"); jobs.push({ id, slug, key, sid, kind, stat }); }
        if (!found.size) log.push(`${key}: keine Links, Seite ${html.length} Zeichen`);
      } catch (e) { log.push(`${key}: ${e}`); }
      await sleep(300);
    }
    if (!jobs.length) throw new Error("Keine Statistik-Listen gefunden");

    // 2. Jede Liste laden und die Zahlen herausziehen
    const pick = (o) => { const r = {}; for (const [k, v] of Object.entries(o)) if (v == null || typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length < 80)) r[k] = v; return r; };
    const findLists = (node, depth = 0, acc = []) => {
      if (!node || depth > 12 || typeof node !== "object") return acc;
      if (Array.isArray(node)) {
        if (node.length >= 3 && node.every((x) => x && typeof x === "object" && !Array.isArray(x)) && node.some((x) => Object.values(x).some((v) => typeof v === "number"))) acc.push(node);
        else node.forEach((x) => findLists(x, depth + 1, acc));
      } else Object.values(node).forEach((x) => findLists(x, depth + 1, acc));
      return acc;
    };
    let done = 0, fail = 0;
    const run = async (j) => {
      const url = `/_next/data/${build}/de/leagues/${j.id}/stats/season/${j.sid}/${j.kind}/${j.stat}/${j.slug}.json?lng=de&id=${j.id}&season=${j.sid}&type=${j.kind}&stat=${j.stat}&slug=${j.slug}`;
      try {
        const r = await fetch(url, { credentials: "include" });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const js = await r.json();
        if (!out.sample) out.sample = JSON.stringify(js).slice(0, 30000);
        const lists = findLists(js.pageProps || js).sort((a, b) => b.length - a.length);
        if (lists.length) out.leagues[j.key][j.kind][j.stat] = lists[0].map(pick);
        else log.push(`leer: ${j.key} ${j.kind} ${j.stat}`);
      } catch (e) { fail++; log.push(`${j.key} ${j.kind} ${j.stat}: ${e.message || e}`); }
      done++;
      say(`${done} von ${jobs.length} Listen geladen${fail ? ` (${fail} Fehler)` : ""} …`);
    };
    for (let i = 0; i < jobs.length; i += 3) { await Promise.all(jobs.slice(i, i + 3).map(run)); await sleep(250); }

    const text = JSON.stringify(out);
    const blob = new Blob([text], { type: "application/json" });
    const name = "statz-fotmob-" + new Date().toISOString().slice(0, 10) + ".json";
    say(`Fertig: ${done - fail} Listen, ${Math.round(text.length / 1024)} KB. Jetzt „Datei laden“ tippen und die Datei an Claude schicken.`);
    const dl = btn("Datei laden", () => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); });
    box.insertBefore(dl, box.children[1]);
  } catch (e) {
    say("Fehler: " + (e.message || e));
    const text = JSON.stringify(out);
    btn("Fehlerbericht laden", () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = "statz-fehler.json"; document.body.appendChild(a); a.click(); a.remove(); });
  }
})();
