/* Statz-Daten-Knopf (FotMob, Sofascore).
   Läuft nur, wenn du ihn selbst auf fotmob.com antippst, in deinem eigenen Browser.
   Holt die Spieler- und Team-Statistiklisten der Top-5-Ligen (dieselben Daten, die die Seite
   beim Durchblättern lädt) und packt sie in eine Datei zum Herunterladen. */
(async () => {
  const P_STATS = "goals goal_assist _goals_and_goal_assist rating mins_played_goal goals_per_90 expected_goals expected_goals_per_90 expected_goalsontarget ontarget_scoring_att total_scoring_att touches_in_opp_box accurate_pass big_chance_created total_att_assist accurate_long_balls expected_assists expected_assists_per_90 _expected_goals_and_expected_assists_per_90 won_contest big_chance_missed penalty_won won_tackle interception effective_clearance outfielder_block penalty_conceded poss_won_att_3rd clean_sheet save_percentage saves goals_prevented goals_conceded fouls yellow_card red_card".split(" ");
  const T_STATS = "rating_team goals_team_match goals_conceded_team_match possession_percentage_team clean_sheet_team expected_goals_team expected_goals_conceded_team ontarget_scoring_att_team big_chance_team big_chance_missed_team accurate_pass_team accurate_long_balls_team accurate_cross_team penalty_won_team touches_in_opp_box_team corner_taken_team interception_team won_tackle_team effective_clearance_team poss_won_att_3rd_team saves_team penalty_conceded_team fk_foul_lost_team total_yel_card_team total_red_card_team".split(" ");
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

  const UP = "https://bansesd306.github.io";
  const finish = (text, name, summary) => {
    say(`${summary} Tippe auf „An Statz senden“.`);
    const blob = new Blob([text], { type: "application/json" });
    const dl = btn("Datei laden", () => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); });
    const send = btn("An Statz senden", () => {
      const w = window.open(UP + "/sportstats/upload.html", "statzupload");
      if (!w) { say("Fenster wurde blockiert. Bitte Pop-ups erlauben oder „Datei laden“ nutzen."); return; }
      const onMsg = (e) => {
        if (e.origin !== UP) return;
        if (e.data === "statz-ready") w.postMessage(text, UP);
        if (e.data === "statz-ok") { removeEventListener("message", onMsg); say("✓ An Statz übergeben. Im neuen Tab siehst du, ob das Speichern geklappt hat."); }
      };
      addEventListener("message", onMsg);
    });
    box.insertBefore(send, box.children[1]);
    box.insertBefore(dl, box.children[2]);
  };

  /* ---------- Sofascore: Zweikämpfe, Tacklings, Ballgewinne usw. für alle 5 Ligen ---------- */
  if (/sofascore\.com$/.test(location.hostname)) {
    const SL = [[35, "bl1"], [17, "pl"], [8, "laliga"], [23, "seriea"], [34, "ligue1"]];
    const GROUPS = ["summary", "attack", "defence", "passing", "goalkeeper"];
    const slog = [];
    const sout = { v: 2, src: "sofascore", at: new Date().toISOString(), leagues: {}, log: slog, sample: null };
    const get = async (u) => { const r = await fetch(u, { credentials: "include", headers: { Accept: "application/json" } }); if (!r.ok) throw new Error("HTTP " + r.status + " " + u.slice(0, 90)); return r.json(); };
    const flat = (o) => { const r = {}; for (const [k, v] of Object.entries(o || {})) { if (v == null || typeof v !== "object") r[k] = v; } return r; };
    let n = 0;
    try {
      for (const [ut, key] of SL) {
        say(`Sofascore: ${key} …`);
        try {
          const seasons = await get(`/api/v1/unique-tournament/${ut}/seasons`);
          const sid = seasons.seasons[0].id;
          const L = (sout.leagues[key] = { ut, sid, players: {} });
          for (const g of GROUPS) {
            for (let off = 0, pages = 1, pg = 0; pg < pages && pg < 12; pg++, off += 100) {
              const js = await get(`/api/v1/unique-tournament/${ut}/season/${sid}/statistics?limit=100&offset=${off}&order=-rating&accumulation=total&group=${g}`);
              if (!sout.sample) sout.sample = JSON.stringify(js).slice(0, 8000);
              pages = js.pages || 1;
              for (const r of js.results || []) {
                const id = r.player && r.player.id; if (!id) continue;
                const e = L.players[id] || (L.players[id] = { name: r.player.name, team: r.team && r.team.name, teamId: r.team && r.team.id });
                Object.assign(e, flat(r));
              }
              n++; say(`Sofascore: ${key} (${g}), ${n} Abrufe …`);
              await sleep(250);
            }
          }
          slog.push(`${key}: ${Object.keys(L.players).length} Spieler`);
        } catch (e) { slog.push(`${key}: ${e.message || e}`); }
      }
      const text = JSON.stringify(sout);
      const cnt = Object.values(sout.leagues).reduce((s, l) => s + Object.keys(l.players).length, 0);
      if (!cnt) throw new Error("Keine Spielerwerte gefunden (" + slog.join("; ") + ")");
      finish(text, "statz-sofascore-" + new Date().toISOString().slice(0, 10) + ".json", `Fertig: ${cnt} Spieler, ${Math.round(text.length / 1024)} KB.`);
    } catch (e) {
      say("Fehler: " + (e.message || e));
      const text = JSON.stringify(sout);
      btn("Fehlerbericht laden", () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = "statz-fehler.json"; document.body.appendChild(a); a.click(); a.remove(); });
    }
    return;
  }
  if (!/fotmob\.com$/.test(location.hostname)) { say("Diese Seite kennt Statz noch nicht. Der Knopf funktioniert auf fotmob.com und sofascore.com."); return; }

  const log = [];
  const out = { v: 2, src: "fotmob", at: new Date().toISOString(), from: location.href, leagues: {}, log, sample: null };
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
        const sid = [...found.values()][0];
        if (sid) {
          for (const [kind, first] of [["players", "expected_goals"], ["teams", "rating_team"]]) {
            try {
              const h3 = await (await fetch(`/de/leagues/${id}/stats/season/${sid}/${kind}/${first}/${slug}`, { credentials: "include" })).text();
              while ((m = re.exec(h3))) found.set(m[2] + "/" + m[3], m[1]);
              for (const mm of h3.matchAll(/"statLinkId":"([a-z0-9_]+)"/g)) if (mm[1] && !found.has(kind + "/" + mm[1]) && /_team$/.test(mm[1]) === (kind === "teams")) found.set(kind + "/" + mm[1], sid);
            } catch (e) { log.push(`${key} ${kind}: ${e}`); }
          }
          P_STATS.forEach((x) => { if (!found.has("players/" + x)) found.set("players/" + x, sid); });
          T_STATS.forEach((x) => { if (!found.has("teams/" + x)) found.set("teams/" + x, sid); });
        }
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
        if (!out.sample) { const pp = Object.assign({}, js.pageProps || {}); delete pp.faqItems; out.sample = JSON.stringify(pp).slice(0, 20000); }
        const sd = js.pageProps && js.pageProps.data && js.pageProps.data.statsData;
        if (Array.isArray(sd)) out.leagues[j.key][j.kind][j.stat] = sd.map((x) => [x.id, x.teamId, x.name, x.statValue && x.statValue.value, x.substatValue && x.substatValue.value, x.position]);
        else if (findLists(js.pageProps || js).length) out.leagues[j.key][j.kind][j.stat] = findLists(js.pageProps || js).sort((a, b) => b.length - a.length)[0].map(pick);
        else log.push(`leer: ${j.key} ${j.kind} ${j.stat}`);
      } catch (e) { fail++; log.push(`${j.key} ${j.kind} ${j.stat}: ${e.message || e}`); }
      done++;
      say(`${done} von ${jobs.length} Listen geladen${fail ? ` (${fail} Fehler)` : ""} …`);
    };
    for (let i = 0; i < jobs.length; i += 3) { await Promise.all(jobs.slice(i, i + 3).map(run)); await sleep(250); }

    const text = JSON.stringify(out);
    const blob = new Blob([text], { type: "application/json" });
    const name = "statz-fotmob-" + new Date().toISOString().slice(0, 10) + ".json";
    finish(text, name, `Fertig: ${done - fail} Listen, ${Math.round(text.length / 1024)} KB.`);
  } catch (e) {
    say("Fehler: " + (e.message || e));
    const text = JSON.stringify(out);
    btn("Fehlerbericht laden", () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = "statz-fehler.json"; document.body.appendChild(a); a.click(); a.remove(); });
  }
})();
