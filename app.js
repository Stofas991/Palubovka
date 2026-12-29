/* Palubovka – jednoduchá webová aplikace bez build kroku.
 * Data: data/liga.json (rozpis + tabulka, ze svazu ČBF), data/zapasy/<id>.json (statistiky),
 *       data/videa.json (odkazy na videa a časové značky), data/akce.json (střely z videa), config.json.
 */
(() => {
  "use strict";

  const app = document.getElementById("app");
  // Beta: nový vzhled na /beta/ (stejná data o složku výš), přepíná se v beta/index.html
  const BETA = !!window.PALUBOVKA_BETA;
  const IN_BETA_DIR = /\/beta\//.test(location.pathname);
  const ROOT = IN_BETA_DIR ? "../" : "";
  const NOVY_VZHLED = true; // modrý vzhled (beta/novy.css); false = původní vzhled (a odebrat novy.css z index.html)
  const HLEDANI = IN_BETA_DIR; // vyhledávání hráčů a týmů (Statistiky + lupa v hlavičce) – zatím jen v betě
  const emo = (e) => (NOVY_VZHLED ? "" : `${e} `);
  // nový přehrávač (vlastní ovládání, tečky střel na ose, popisek ve videu, HD/SD, přednačítání)
  const NOVY_PREHRAVAC = true;
  const state = { liga: null, videa: {}, akce: {}, config: {}, boxes: new Map() };
  const LS_TEAM = "mujTym";
  const LS_TAB = "zapasyTab";

  // ---------- pomocné funkce ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DNY = ["neděle", "pondělí", "úterý", "středa", "čtvrtek", "pátek", "sobota"];
  const MES = ["ledna", "února", "března", "dubna", "května", "června", "července", "srpna", "září", "října", "listopadu", "prosince"];
  const parseDate = (d) => { const [y, m, dd] = d.split("-").map(Number); return new Date(y, m - 1, dd); };
  const fmtDay = (d) => { const x = parseDate(d); return `${DNY[x.getDay()]} ${x.getDate()}. ${MES[x.getMonth()]}${x.getFullYear() !== new Date().getFullYear() ? " " + x.getFullYear() : ""}`; };
  const fmtShort = (d) => { const x = parseDate(d); return `${x.getDate()}. ${x.getMonth() + 1}.`; };
  const todayStr = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
  // beta: web je vždy z pohledu Bílovic; jiné týmy přes tabulku (stránka týmu)
  const myTeam = () => {
    const v = localStorage.getItem(LS_TEAM);
    if (!window.PALUBOVKA_BETA) return v ?? (state.config.vychozi_tym || "");
    // beta: vždy nějaký tým – uložený „můj tým“, jinak Bílovice
    return v && state.liga.tabulka.some((t) => t.id === v) ? v : state.config.vychozi_tym || "";
  };

  function ytId(s) {
    if (!s) return null;
    s = String(s).trim();
    if (/^[\w-]{11}$/.test(s)) return s;
    try {
      const u = new URL(s);
      if (u.hostname.endsWith("youtu.be")) return u.pathname.slice(1, 12);
      if (u.searchParams.get("v")) return u.searchParams.get("v").slice(0, 11);
      const m = u.pathname.match(/\/(?:embed|shorts|live)\/([\w-]{11})/);
      if (m) return m[1];
    } catch (_) { /* není URL */ }
    return null;
  }
  function toSec(t) {
    if (typeof t === "number") return t;
    const p = String(t || "0").split(":").map(Number);
    return p.reduce((acc, v) => acc * 60 + (v || 0), 0);
  }
  function fmtSec(s) {
    s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
  }
  // Video je buď na YouTube, nebo vlastní soubor (MP4 z úložiště) přes https
  const vidKind = (x) => ytId(x.youtube) ? "yt" : (x.url && /^https:\/\//.test(x.url) ? "mp4" : null);
  const videoFor = (id) => state.videa[id] && (state.videa[id].videa || []).some(vidKind) ? state.videa[id] : null;

  async function getJSON(url) {
    const r = await fetch(/^https?:/.test(url) ? url : ROOT + url, { cache: "no-cache" });
    if (!r.ok) throw new Error(url + " " + r.status);
    return r.json();
  }
  // Úpravy (potvrzování akcí, nahrávání, odkazy) jen pro toho, kdo má uložený PIN
  // (otevřel odkaz #/nahrat/pin-… nebo PIN zadal při nahrávání). Ostatní web jen prohlíží.
  const editor = () => !!localStorage.getItem("nahravani-pin");

  async function box(id) {
    if (!state.boxes.has(id)) state.boxes.set(id, getJSON(`data/zapasy/${id}.json`).catch(() => null));
    return state.boxes.get(id);
  }

  // ---------- komponenty ----------
  // Výsledek zápasu z pohledu týmu: "V" výhra, "P" prohra, null když nehrál / neodehráno
  function resultFor(g, teamId) {
    if (!g.skore || !teamId) return null;
    const [a, b] = g.skore;
    if (g.domaci.id === teamId) return a > b ? "V" : "P";
    if (g.hoste.id === teamId) return b > a ? "V" : "P";
    return null;
  }
  const RES_LABEL = { V: "Výhra", P: "Prohra" };

  // Forma: posledních n odehraných zápasů, zleva nejstarší → vpravo nejnovější
  function formBadges(teamId, n = 5, big = false) {
    const games = state.liga.zapasy.filter((g) => resultFor(g, teamId)).slice(-n);
    if (!games.length) return "";
    return `<span class="form ${big ? "big" : ""}">${games.map((g) => {
      const r = resultFor(g, teamId);
      const opp = g.domaci.id === teamId ? g.hoste.nazev : g.domaci.nazev;
      return `<a class="fb ${r === "V" ? "v" : "p"}" href="#/zapas/${g.id}" title="${RES_LABEL[r]} ${g.skore[0]}:${g.skore[1]} – ${esc(opp)} (${fmtShort(g.datum)})">${r}</a>`;
    }).join("")}</span>`;
  }

  function streak(teamId) {
    const res = state.liga.zapasy.map((g) => resultFor(g, teamId)).filter(Boolean);
    if (!res.length) return "";
    const last = res[res.length - 1];
    let n = 0;
    for (let i = res.length - 1; i >= 0 && res[i] === last; i--) n++;
    const word = last === "V" ? (n === 1 ? "výhra" : n < 5 ? "výhry" : "výher") : (n === 1 ? "prohra" : n < 5 ? "prohry" : "proher");
    return `${n} ${word} v řadě`;
  }

  function gameCard(g, persp = null) {
    const mine = myTeam();
    const res = resultFor(g, persp);
    const v = videoFor(g.id);
    const [a, b] = g.skore || [];
    const row = (t, pts, won) => `
      <div class="row"><span class="name ${t.id === mine ? "mine" : ""}">${esc(t.nazev)}</span>
      <span class="pts ${won ? "won" : ""}">${pts ?? ""}</span></div>`;
    const meta = [
      g.skore ? fmtShort(g.datum) : (g.cas || "čas neurčen"),
      g.hala ? esc(g.hala) : "",
      `${g.kolo}. kolo`,
    ].filter(Boolean).join(" · ");
    return `<a class="game ${res ? "res-" + res.toLowerCase() : ""}" href="#/zapas/${g.id}">
      <div class="teams">${row(g.domaci, a, g.skore && a > b)}${row(g.hoste, b, g.skore && b > a)}</div>
      ${res ? `<span class="res ${res.toLowerCase()}">${RES_LABEL[res]}</span>` : ""}
      <div class="meta">${meta}${v ? ` <span class="badge">▶ video</span>` : ""}</div>
    </a>`;
  }

  function teamOptions(selected, allLabel = "Všechny týmy") {
    const teams = [...state.liga.tabulka].sort((x, y) => x.nazev.localeCompare(y.nazev, "cs"));
    return `<option value="">${allLabel}</option>` +
      teams.map((t) => `<option value="${t.id}" ${t.id === selected ? "selected" : ""}>${esc(t.nazev)}</option>`).join("");
  }

  // ---------- stránky ----------
  function pageGames() {
    const tab = localStorage.getItem(LS_TAB) || "program";
    const team = myTeam();
    const today = todayStr();
    let games = state.liga.zapasy.filter((g) => !team || g.domaci.id === team || g.hoste.id === team);
    let html = `<div class="controls">
      <div class="seg" role="tablist">
        <button data-tab="program" class="${tab === "program" ? "on" : ""}">Program</button>
        <button data-tab="vysledky" class="${tab === "vysledky" ? "on" : ""}">Výsledky</button>
      </div>
      <select class="team-select" aria-label="Můj tým">${teamOptions(team)}</select>
    </div>`;

    if (tab === "program") {
      games = games.filter((g) => !g.skore && g.datum >= today);
      // odložené/neodehrané zápasy z minulosti (bez výsledku) dáme na konec
    } else {
      games = games.filter((g) => g.skore).reverse();
    }
    if (team && tab === "vysledky" && formBadges(team)) {
      html += `<div class="card pad formrow"><span class="muted small">Forma</span>${formBadges(team)}<span class="muted small">${streak(team)}</span></div>`;
    }
    if (!games.length) html += `<p class="empty">${tab === "program" ? "Žádné nadcházející zápasy." : "Zatím žádné výsledky."}</p>`;
    let day = null;
    for (const g of games) {
      if (g.datum !== day) { day = g.datum; html += `<h2 class="day">${fmtDay(day)}</h2>`; }
      html += gameCard(g, team);
    }
    if (tab === "program") {
      const pending = state.liga.zapasy.filter((g) => !g.skore && g.datum < today && (!team || g.domaci.id === team || g.hoste.id === team));
      if (pending.length) {
        html += `<h2 class="section">Čeká na výsledek / odloženo</h2>` + pending.map((g) => gameCard(g, team)).join("");
      }
    }
    app.innerHTML = html + footer();
    app.querySelectorAll(".seg button").forEach((b) => b.onclick = () => { localStorage.setItem(LS_TAB, b.dataset.tab); pageGames(); });
    app.querySelector(".team-select").onchange = (e) => { localStorage.setItem(LS_TEAM, e.target.value); pageGames(); };
  }

  function pageVideos() {
    const games = state.liga.zapasy.filter((g) => videoFor(g.id)).reverse();
    if (BETA) {
      const cta = state.config.video_api && editor() ? `<a class="btn primary up-cta" href="#/nahrat">＋ Nahrát video ze zápasu</a>` : "";
      app.innerHTML = (NOVY_VZHLED ? `<h2 class="section">Videa</h2>${cta}` : `${cta}<h2 class="section">Zápasy se záznamem</h2>`) +
        (games.length ? `<div class="b-vids">${games.map((g) => resultCardBeta(g, myTeam(), `${g.kolo}. kolo${g.hala ? " · " + esc(g.hala) : ""}`)).join("")}</div>` : `<p class="empty">Zatím tu nejsou žádná videa.</p>`) + footer();
      return;
    }
    let html = state.config.video_api && editor() ? `<a class="btn primary up-cta" href="#/nahrat">＋ Nahrát video ze zápasu</a>` : "";
    html += `<h2 class="section">Zápasy se záznamem</h2>`;
    html += games.length ? games.map((g) => gameCard(g, myTeam())).join("") : `<p class="empty">Zatím tu nejsou žádná videa.</p>`;
    app.innerHTML = html + footer();
  }

  function pageTable() {
    const mine = myTeam();
    const rows = state.liga.tabulka.map((t) => `
      <tr class="${t.id === mine ? "mine" : ""}" data-team="${t.id}">
        <td>${t.poradi}.</td>
        <td class="l"><a href="#/tym/${t.id}">${esc(t.nazev)}</a></td>
        <td>${t.z}</td><td>${t.v}</td><td>${t.p}</td>
        <td class="hide-sm">${t.dal}:${t.dostal}</td><td><strong>${t.body}</strong></td>
        <td class="l">${formBadges(t.id)}</td>
      </tr>`).join("");
    app.innerHTML = `<h2 class="section">Tabulka</h2>${BETA && !NOVY_VZHLED ? `<p class="muted small" style="margin:-4px 2px 10px">Klikni na tým a uvidíš jeho zápasy, hráče a čísla ze sezóny – a můžeš si ho nastavit jako svůj.</p>` : ""}
      <div class="card scroll"><table>
        <thead><tr><th>#</th><th class="l">Tým</th><th>Z</th><th>V</th><th>P</th><th class="hide-sm">Skóre</th><th>B</th><th class="l">Forma</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` + footer();
  }

  // ---------- statistiky (data/hraci.json) ----------
  let statsP = null;
  function stats() {
    if (!statsP) statsP = getJSON("data/hraci.json").then(prepStats).catch(() => null);
    return statsP;
  }
  function prepStats(d) {
    const byId = new Map(state.liga.zapasy.map((g) => [g.id, g]));
    const players = new Map();
    const rows = [];
    for (const r of d.radky) {
      const g = byId.get(r[0]);
      if (!g) continue;
      const row = { g, pid: r[1], tym: r[2], body: r[3], tri: r[4], dva: r[5], tv: r[6], tvp: r[7], f: r[8], zak: r[9] };
      rows.push(row);
      let p = players.get(row.pid);
      if (!p) {
        const h = d.hraci[row.pid] || {};
        p = { id: row.pid, jmeno: h.jmeno || row.pid, cislo: h.cislo, tym: h.tym || row.tym, z: 0, body: 0, tri: 0, dva: 0, tv: 0, tvp: 0, f: 0, zak: 0, max: -1, maxRow: null, rows: [] };
        players.set(row.pid, p);
      }
      p.z++; p.body += row.body; p.tri += row.tri; p.dva += row.dva; p.tv += row.tv; p.tvp += row.tvp; p.f += row.f; p.zak += row.zak;
      if (row.body > p.max) { p.max = row.body; p.maxRow = row; }
      p.rows.push(row);
    }
    const list = [...players.values()];
    for (const p of list) { p.avg = p.body / p.z; p.thPct = p.tvp ? p.tv / p.tvp : null; }
    return { rows, players: list, byPid: players };
  }
  const teamName = (id) => (state.liga.tabulka.find((t) => t.id === id) || {}).nazev ||
    ((state.liga.zapasy.find((g) => g.domaci.id === id) || {}).domaci || {}).nazev || "";
  const oppOf = (g, teamId) => (g.domaci.id === teamId ? g.hoste : g.domaci);
  const num = (x, d = 1) => x.toLocaleString("cs-CZ", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (x) => (x == null ? "–" : `${Math.round(x * 100)} %`);
  const minGames = () => Math.max(3, Math.ceil(Math.max(0, ...state.liga.tabulka.map((t) => t.z)) * 0.4));
  const plink = (p) => `<a href="#/hrac/${encodeURIComponent(p.id)}">${esc(p.jmeno)}</a>`;

  // Žebříček: řádky s pruhem relativně k vedoucímu
  function leaders(title, list, val, fmt, note = "", sub = null) {
    if (!list.length) return "";
    const mine = myTeam();
    const top = Math.max(...list.map(val)) || 1;
    return `<section class="card lead-card"><h3>${title}</h3>${note ? `<p class="muted small note">${note}</p>` : ""}
      <ol class="leaders">${list.map((p, i) => `
        <li class="${p.tym === mine ? "mine" : ""}"><a href="#/hrac/${encodeURIComponent(p.id)}">
          <span class="rk">${i + 1}.</span>
          <span class="nm">${esc(p.jmeno)}<small>${esc(sub ? sub(p) : teamName(p.tym))}</small></span>
          <span class="lbar"><i style="width:${Math.max(2, (val(p) / top) * 100)}%"></i></span>
          <span class="val">${fmt(p)}</span></a></li>`).join("")}</ol></section>`;
  }

  function recordsHtml(scope, mine) {
    let html = "";
    // Týmové rekordy
    const games = state.liga.zapasy.filter((g) => g.skore && (scope === "liga" || g.domaci.id === mine || g.hoste.id === mine));
    if (games.length) {
      const persp = (g) => {
        if (scope === "tym") { const home = g.domaci.id === mine; return { t: home ? g.domaci : g.hoste, o: home ? g.hoste : g.domaci, a: g.skore[home ? 0 : 1], b: g.skore[home ? 1 : 0] }; }
        const homeWon = g.skore[0] >= g.skore[1];
        return { t: homeWon ? g.domaci : g.hoste, o: homeWon ? g.hoste : g.domaci, a: Math.max(...g.skore), b: Math.min(...g.skore) };
      };
      const pick = (f, dir = 1) => games.slice().sort((x, y) => dir * (f(y) - f(x)))[0];
      const quarterBest = (() => {
        let best = null;
        for (const g of games) {
          const cum = [...g.ctvrtiny, g.skore];
          cum.forEach((q, i) => {
            const prev = i ? cum[i - 1] : [0, 0];
            [0, 1].forEach((s) => {
              const team = s ? g.hoste : g.domaci;
              if (scope === "tym" && team.id !== mine) return;
              const pts = q[s] - prev[s];
              if (!best || pts > best.pts) best = { g, team, pts, q: i + 1 };
            });
          });
        }
        return best;
      })();
      const recs = [];
      const big = scope === "tym" ? pick((g) => persp(g).a - persp(g).b) : pick((g) => Math.abs(g.skore[0] - g.skore[1]));
      if (big) { const x = persp(big); recs.push(["Nejvyšší výhra", `+${x.a - x.b}`, `${x.t.nazev} ${x.a}:${x.b} ${x.o.nazev}`, big]); }
      if (scope === "tym") {
        const worst = pick((g) => persp(g).a - persp(g).b, -1);
        if (worst) { const x = persp(worst); if (x.a < x.b) recs.push(["Nejvyšší prohra", `${x.a - x.b}`, `${x.t.nazev} ${x.a}:${x.b} ${x.o.nazev}`, worst]); }
      }
      const most = scope === "tym" ? pick((g) => persp(g).a) : pick((g) => Math.max(...g.skore));
      if (most) { const x = scope === "tym" ? persp(most) : persp(most); recs.push(["Nejvíc bodů v zápase", `${x.a}`, `${x.t.nazev} proti ${x.o.nazev}`, most]); }
      const close = pick((g) => Math.abs(g.skore[0] - g.skore[1]), -1);
      if (close) recs.push(["Nejtěsnější zápas", `${Math.abs(close.skore[0] - close.skore[1])} b`, `${close.domaci.nazev} ${close.skore[0]}:${close.skore[1]} ${close.hoste.nazev}`, close]);
      if (quarterBest) recs.push(["Nejlepší čtvrtina", `${quarterBest.pts}`, `${quarterBest.team.nazev}, ${quarterBest.q}. čtvrtina proti ${oppOf(quarterBest.g, quarterBest.team.id).nazev}`, quarterBest.g]);
      html += `<h2 class="section">Rekordy sezóny</h2><div class="tiles">${recs.map(([l, v, d, g]) => `
        <a class="tile" href="#/zapas/${g.id}"><span class="tl">${l}</span><span class="tv">${esc(v)}</span><span class="td">${esc(d)} · ${fmtShort(g.datum)}</span></a>`).join("")}</div>`;
    }
    return html;
  }

  async function pageStats() {
    const mine = myTeam();
    let scope = localStorage.getItem("statsScope") || "liga";
    if (!mine) scope = "liga";
    app.innerHTML = `<h2 class="section">Statistiky</h2>
      ${mine ? `<div class="controls"><div class="seg">
        <button data-s="liga" class="${scope === "liga" ? "on" : ""}">Celá liga</button>
        <button data-s="tym" class="${scope === "tym" ? "on" : ""}">${esc(teamName(mine))}</button></div></div>` : ""}
      <div id="stats"><p class="loading">Počítám statistiky…</p></div>` + footer();
    app.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => { localStorage.setItem("statsScope", b.dataset.s); pageStats(); });
    const st = await stats();
    const el = document.getElementById("stats");
    if (!el) return;
    if (!st) { el.innerHTML = `<p class="empty">Statistiky se nepodařilo načíst.</p>`; return; }
    const inScope = (tym) => scope === "liga" || tym === mine;
    const ps = st.players.filter((p) => inScope(p.tym));
    const minZ = scope === "liga" ? minGames() : 1;
    const minTH = scope === "liga" ? 15 : 5;
    const sortBy = (arr, f) => arr.slice().sort((a, b) => f(b) - f(a) || a.jmeno.localeCompare(b.jmeno, "cs")).slice(0, 10);

    const singleGame = st.rows.filter((r) => inScope(r.tym)).sort((a, b) => b.body - a.body).slice(0, 10)
      .map((r) => ({ ...st.byPid.get(r.pid), row: r }));

    let html = `<div class="lead-grid">
      ${leaders("Nejlepší střelci", sortBy(ps, (p) => p.body), (p) => p.body, (p) => `${p.body}`)}
      ${leaders("Průměr bodů na zápas", sortBy(ps.filter((p) => p.z >= minZ), (p) => p.avg), (p) => p.avg, (p) => num(p.avg), `aspoň ${minZ} ${minZ < 5 ? "zápasy" : "zápasů"}`)}
      ${leaders("Nejvíc bodů v jednom zápase", singleGame, (p) => p.row.body, (p) => `${p.row.body}`, "",
        (p) => `${fmtShort(p.row.g.datum)} proti ${oppOf(p.row.g, p.row.tym).nazev}`)}
      ${leaders("Trojky", sortBy(ps.filter((p) => p.tri > 0), (p) => p.tri), (p) => p.tri, (p) => `${p.tri}`)}
      ${leaders("Trestné hody", sortBy(ps.filter((p) => p.tvp >= minTH), (p) => p.thPct), (p) => p.thPct, (p) => `${pct(p.thPct)} <small>${p.tv}/${p.tvp}</small>`, `aspoň ${minTH} pokusů`)}
      ${leaders("Nejvíc faulů", sortBy(ps.filter((p) => p.f > 0), (p) => p.f), (p) => p.f, (p) => `${p.f} <small>Ø ${num(p.f / p.z)}</small>`)}
    </div>`;

    html += recordsHtml(scope, mine);
    el.innerHTML = html;
  }

  // ---------- profil hráče ----------
  async function pagePlayer(pid) {
    app.innerHTML = `<p class="loading">Načítám…</p>`;
    const st = await stats();
    const p = st && st.byPid.get(pid);
    if (!p) { app.innerHTML = `<p class="empty">Hráč nenalezen.</p>`; return; }
    const rankBy = (f, pool) => pool.slice().sort((a, b) => f(b) - f(a)).findIndex((x) => x.id === p.id) + 1;
    const rTotal = rankBy((x) => x.body, st.players);
    const qual = st.players.filter((x) => x.z >= minGames());
    const rAvg = p.z >= minGames() ? rankBy((x) => x.avg, qual) : 0;
    const rTeam = rankBy((x) => x.body, st.players.filter((x) => x.tym === p.tym));
    const teamGames = state.liga.zapasy.filter((g) => g.skore && (g.domaci.id === p.tym || g.hoste.id === p.tym)).length;
    const badges = [
      rTotal <= 10 ? `${rTotal}. nejlepší střelec ligy` : "",
      rAvg && rAvg <= 10 ? `${rAvg}. v průměru bodů` : "",
      rTeam === 1 ? "nejlepší střelec týmu" : "",
    ].filter(Boolean);
    const tiles = [
      ["Zápasy", `${p.z}`, `z ${teamGames} · ${p.zak}× v základu`],
      ["Body", `${p.body}`, `Ø ${num(p.avg)} na zápas`],
      ["Nejvíc v zápase", `${p.max}`, p.maxRow ? `${fmtShort(p.maxRow.g.datum)} proti ${oppOf(p.maxRow.g, p.tym).nazev}` : ""],
      ["Trojky", `${p.tri}`, `Ø ${num(p.tri / p.z)} na zápas`],
      ["Trestné hody", pct(p.thPct), `${p.tv} z ${p.tvp}`],
      ["Fauly", `${p.f}`, `Ø ${num(p.f / p.z)} na zápas`],
    ];
    app.innerHTML = `<a class="back" href="#/tym/${p.tym}/hraci">‹ ${esc(teamName(p.tym))}</a>
      <div class="card pad">
        <h2 style="margin:0">${p.cislo ? `<span class="muted">${esc(p.cislo)}</span> ` : ""}${esc(p.jmeno)}</h2>
        <p class="muted small" style="margin:4px 0 0"><a href="#/tym/${p.tym}">${esc(teamName(p.tym))}</a></p>
        ${badges.length ? `<div class="chips">${badges.map((b) => `<span class="badge">${b}</span>`).join("")}</div>` : ""}
      </div>
      <div class="tiles">${tiles.map(([l, v, d]) => `<div class="tile"><span class="tl">${l}</span><span class="tv">${esc(v)}</span><span class="td">${esc(d)}</span></div>`).join("")}</div>
      ${videoShots(pid, p)}
      <h2 class="section">Body v zápasech</h2>
      <div class="card pad">${pointsChart(p)}</div>
      <h2 class="section">Zápasy</h2>
      <div class="card scroll"><table><thead><tr><th class="l">Zápas</th><th>Výsl.</th><th>B</th><th>3b</th><th>TH</th><th>F</th></tr></thead><tbody>
      ${p.rows.slice().reverse().map((r) => {
        const res = resultFor(r.g, r.tym); const home = r.g.domaci.id === r.tym;
        return `<tr class="click" data-href="#/zapas/${r.g.id}"><td class="l"><a href="#/zapas/${r.g.id}">${home ? "" : "@ "}${esc(oppOf(r.g, r.tym).nazev)}</a><br><small class="muted">${fmtShort(r.g.datum)}</small></td>
          <td><span class="fb ${res === "V" ? "v" : "p"}">${res}</span> <small>${r.g.skore[home ? 0 : 1]}:${r.g.skore[home ? 1 : 0]}</small></td>
          <td><strong>${r.body}</strong></td><td>${r.tri}</td><td>${r.tv}/${r.tvp}</td><td>${r.f}</td></tr>`;
      }).join("")}</tbody></table></div>
      <p class="muted small">@ = venku.</p>` + footer();
    bindPointsChart(p);
  }

  // Střelba z potvrzených akcí na videích: úspěšnost + odkazy přímo na situace
  function videoShots(pid, p) {
    const shots = [];
    for (const [gid, e] of Object.entries(state.akce || {})) {
      const g = state.liga.zapasy.find((x) => x.id === gid);
      if (g) for (const a of e.akce || []) if (a.hrac === pid && (a.stav === "dano" || a.stav === "nedano")) shots.push({ ...a, g });
    }
    if (!shots.length) return "";
    const games = new Set(shots.map((a) => a.g.id)).size;
    const isFT = (a) => a.body === 1 || a.typ === "TH";
    const tile = (label, arr) => {
      const m = arr.filter((a) => a.stav === "dano").length;
      return `<div class="tile"><span class="tl">${label}</span><span class="tv">${arr.length ? Math.round((m / arr.length) * 100) + " %" : "–"}</span><span class="td">${m} z ${arr.length}</span></div>`;
    };
    const list = shots.slice().sort((a, b) => b.g.datum.localeCompare(a.g.datum) || a.t - b.t);
    const perGame = [...new Set(list.map((a) => a.g.id))].map((gid) => {
      const s = list.filter((a) => a.g.id === gid), g = s[0].g;
      const vb = s.filter((a) => a.stav === "dano").reduce((x, a) => x + (a.body || (isFT(a) ? 1 : 2)), 0);
      const ob = p?.rows.find((r) => r.g.id === gid)?.body;
      return `<li class="reel-g"><div><strong>${fmtShort(g.datum)} proti ${esc(oppOf(g, s[0].tym).nazev)}</strong><br>
        <span class="who">${s.length} ${s.length === 1 ? "střela" : s.length < 5 ? "střely" : "střel"} · video zachytilo ${vb}${ob != null ? ` z ${ob}` : ""} bodů</span></div>
        <a class="btn primary" href="#/zapas/${gid}/s-${encodeURIComponent(pid)}">▶ Sestřih</a></li>`;
    }).join("");
    return `<h2 class="section">Střelba z videa</h2>
      <div class="card"><ul class="events">${perGame}</ul></div>
      <div class="tiles">${tile("Z pole", shots.filter((a) => !isFT(a)))}${tile("Trojky", shots.filter((a) => a.body === 3))}${tile("Trestné hody", shots.filter(isFT))}</div>
      <div class="card"><ul class="events">${list.slice(0, 30).map((a) => `<li><a class="evl" href="${clipHash(a.g.id, a)}"><span class="t">${fmtSec(a.t)}</span>
        <span><span class="${a.stav === "dano" ? "made" : "miss"}">${a.stav === "dano" ? "●" : "○"}</span> ${a.stav === "dano" ? "koš" : "nedáno"} · ${a.body === 1 || a.typ === "TH" ? "trestný hod" : a.body === 3 ? "trojka" : "za 2"}<br>
        <span class="who">${fmtShort(a.g.datum)} proti ${esc(oppOf(a.g, a.tym).nazev)}</span></span><span class="play">▶</span></a></li>`).join("")}</ul></div>
      <p class="muted small">Z potvrzených akcí na videu (${games} ${games === 1 ? "zápas" : games < 5 ? "zápasy" : "zápasů"}). Video nemusí zachytit celý zápas, procenta jsou jen z toho, co na něm je. Klepni pro přehrání situace.</p>`;
  }

  // Sloupcový graf bodů po zápasech (jedna řada → bez legendy; čárkovaně průměr)
  function pointsChart(p) {
    const max = Math.max(10, ...p.rows.map((r) => r.body));
    const avgPct = (p.avg / max) * 100;
    return `<div class="pchart-info" id="pinfo">${chartInfo(p.rows[p.rows.length - 1], p)}</div>
      <div class="pchart" role="img" aria-label="Body hráče v jednotlivých zápasech, průměr ${num(p.avg)}">
        <div class="avgline" style="bottom:${avgPct}%"><span>Ø ${num(p.avg)}</span></div>
        ${p.rows.map((r, i) => `<button class="pbar ${i === p.rows.length - 1 ? "on" : ""}" data-i="${i}" aria-label="${fmtShort(r.g.datum)}: ${r.body} bodů">
          <i style="height:${Math.max(1.5, (r.body / max) * 100)}%"></i>${r.body === p.max ? `<em>${r.body}</em>` : ""}</button>`).join("")}
      </div>
      <div class="pchart-x"><span>${fmtShort(p.rows[0].g.datum)}</span><span>${fmtShort(p.rows[p.rows.length - 1].g.datum)}</span></div>
      <p class="muted small" style="margin:6px 0 0">Klepni na sloupec pro detail zápasu.</p>`;
  }
  function chartInfo(r, p) {
    const res = resultFor(r.g, r.tym);
    return `<strong>${r.body} ${r.body === 1 ? "bod" : r.body > 1 && r.body < 5 ? "body" : "bodů"}</strong> · ${fmtShort(r.g.datum)} proti ${esc(oppOf(r.g, p.tym).nazev)}
      <span class="res ${res === "V" ? "v" : "p"} sm">${RES_LABEL[res]}</span> <a href="#/zapas/${r.g.id}">detail ›</a>`;
  }
  function bindPointsChart(p) {
    const info = document.getElementById("pinfo");
    document.querySelectorAll(".pbar").forEach((b) => {
      const show = () => {
        document.querySelectorAll(".pbar").forEach((x) => x.classList.toggle("on", x === b));
        info.innerHTML = chartInfo(p.rows[Number(b.dataset.i)], p);
      };
      b.onclick = show; b.onmouseenter = show; b.onfocus = show;
    });
    document.querySelectorAll("tr.click").forEach((tr) => tr.onclick = (e) => { if (!e.target.closest("a")) location.hash = tr.dataset.href; });
  }

  // ---------- tým ----------
  function teamSplit(id) {
    const played = state.liga.zapasy.filter((g) => resultFor(g, id));
    const me = (g) => (g.domaci.id === id ? 0 : 1);
    const o = { z: played.length, dal: 0, dostal: 0, doma: [0, 0], venku: [0, 0], q: [[0, 0], [0, 0], [0, 0], [0, 0]], qn: 0, best: null, worst: null };
    for (const g of played) {
      const s = me(g), a = g.skore[s], b = g.skore[1 - s], won = a > b;
      o.dal += a; o.dostal += b;
      const bucket = s === 0 ? o.doma : o.venku; bucket[won ? 0 : 1]++;
      const d = a - b;
      if (!o.best || d > o.best.d) o.best = { g, d, a, b };
      if (!o.worst || d < o.worst.d) o.worst = { g, d, a, b };
      if (g.ctvrtiny.length === 3) {
        const cum = [...g.ctvrtiny, g.skore];
        cum.forEach((q, i) => { const prev = i ? cum[i - 1] : [0, 0]; o.q[i][0] += q[s] - prev[s]; o.q[i][1] += q[1 - s] - prev[1 - s]; });
        o.qn++;
      }
    }
    return o;
  }

  function quartersChart(o) {
    if (!o.qn) return "";
    const rows = o.q.map(([a, b], i) => ({ i, a: a / o.qn, b: b / o.qn, d: (a - b) / o.qn }));
    const m = Math.max(3, ...rows.map((r) => Math.abs(r.d)));
    return `<div class="qchart">${rows.map((r) => `
      <div class="qrow"><span class="ql">${r.i + 1}. čtvrtina</span>
        <span class="qs">${num(r.a)} : ${num(r.b)}</span>
        <span class="qbar"><span class="half neg">${r.d < 0 ? `<i style="width:${(-r.d / m) * 100}%"></i>` : ""}</span><span class="half pos">${r.d > 0 ? `<i style="width:${(r.d / m) * 100}%"></i>` : ""}</span></span>
        <span class="qd ${r.d >= 0 ? "v" : "p"}">${r.d > 0 ? "+" : ""}${num(r.d)}</span></div>`).join("")}
      <p class="muted small" style="margin:8px 0 0">Průměrné skóre ve čtvrtině (my : soupeř) a rozdíl. Zelená = čtvrtinu vyhráváte.</p></div>`;
  }

  function h2h(a, b) {
    return state.liga.zapasy.filter((g) => g.skore && ((g.domaci.id === a && g.hoste.id === b) || (g.domaci.id === b && g.hoste.id === a)));
  }

  async function pageTeam(id, tab = "prehled") {
    const t = state.liga.tabulka.find((x) => x.id === id);
    const games = state.liga.zapasy.filter((g) => g.domaci.id === id || g.hoste.id === id);
    const name = teamName(id) || "Tým";
    const played = games.filter((g) => g.skore);
    const upcoming = games.filter((g) => !g.skore);
    const today = todayStr();
    const tabs = [["prehled", "Přehled"], ["zapasy", "Zápasy"], ["hraci", "Hráči"]];
    let html = `<a class="back" href="#/tabulka">‹ Tabulka</a>
      <div class="card pad"><h2 style="margin:0">${esc(name)}</h2>
      ${t ? `<p class="muted small" style="margin:6px 0 0">${t.poradi}. místo · ${t.v} výher, ${t.p} proher · ${t.body} bodů</p>` : ""}
      ${formBadges(id, 5, true) ? `<div class="formrow"><span class="muted small">Forma</span>${formBadges(id, 5, true)}<span class="muted small">${streak(id)}</span></div>` : ""}
      <div class="links"><button class="btn ${myTeam() === id ? "" : "primary"}" id="setmine">${myTeam() === id ? "✓ Můj tým" : "Nastavit jako můj tým"}</button></div></div>
      <div class="controls"><div class="seg">${tabs.map(([k, l]) => `<button data-t="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div></div>`;

    if (tab === "prehled") {
      const o = teamSplit(id);
      const next = upcoming.find((g) => g.datum >= today);
      if (next) {
        const opp = oppOf(next, id);
        const prev = h2h(id, opp.id);
        html += `<h2 class="section">Příští zápas</h2>${gameCard(next, id)}
          <div class="card pad small"><div class="formrow" style="margin:0"><span class="muted">Forma soupeře</span>${formBadges(opp.id) || "–"}</div>
          ${prev.length ? `<p style="margin:10px 0 4px" class="muted">Vzájemné zápasy v sezóně:</p>${prev.map((g) => {
            const r = resultFor(g, id);
            return `<a class="h2h" href="#/zapas/${g.id}"><span class="fb ${r === "V" ? "v" : "p"}">${r}</span> ${esc(g.domaci.nazev)} ${g.skore[0]}:${g.skore[1]} ${esc(g.hoste.nazev)} <small class="muted">${fmtShort(g.datum)}</small></a>`;
          }).join("")}` : `<p style="margin:10px 0 0" class="muted">V sezóně jste spolu ještě nehráli.</p>`}</div>`;
      }
      if (o.z) {
        const tiles = [
          ["Průměrně dáváte", num(o.dal / o.z), `bodů na zápas`],
          ["Průměrně dostáváte", num(o.dostal / o.z), `bodů na zápas`],
          ["Doma", `${o.doma[0]}–${o.doma[1]}`, "výhry–prohry"],
          ["Venku", `${o.venku[0]}–${o.venku[1]}`, "výhry–prohry"],
        ];
        if (o.best && o.best.d > 0) tiles.push(["Nejvyšší výhra", `+${o.best.d}`, `${o.best.a}:${o.best.b} s ${oppOf(o.best.g, id).nazev}`, o.best.g.id]);
        if (o.worst && o.worst.d < 0) tiles.push(["Nejvyšší prohra", `${o.worst.d}`, `${o.worst.a}:${o.worst.b} s ${oppOf(o.worst.g, id).nazev}`, o.worst.g.id]);
        html += `<h2 class="section">Sezóna v číslech</h2><div class="tiles">${tiles.map(([l, v, d, gid]) =>
          `<${gid ? `a href="#/zapas/${gid}"` : "div"} class="tile"><span class="tl">${l}</span><span class="tv">${esc(v)}</span><span class="td">${esc(d)}</span></${gid ? "a" : "div"}>`).join("")}</div>
          <h2 class="section">Čtvrtiny</h2><div class="card pad">${quartersChart(o)}</div>
          <h2 class="section">Kdo dává body</h2><div class="card pad" id="share"><p class="loading">Počítám…</p></div>`;
      } else {
        html += `<p class="empty">Tým zatím neodehrál žádný zápas.</p>`;
      }
    } else if (tab === "zapasy") {
      html += `${upcoming.length ? `<h2 class="section">Program</h2>${upcoming.map((g) => gameCard(g, id)).join("")}` : ""}
        ${played.length ? `<h2 class="section">Odehrané</h2>${played.slice().reverse().map((g) => gameCard(g, id)).join("")}` : ""}`;
    } else {
      html += `<div class="card scroll" id="roster"><p class="loading">Počítám statistiky…</p></div>
        <p class="muted small">Z = zápasy, Ø = průměr bodů, TH = trestné hody (proměněné/pokusy), F = fauly. Klepni na hráče pro jeho profil.</p>`;
    }
    app.innerHTML = html + footer();
    document.getElementById("setmine").onclick = () => { localStorage.setItem(LS_TEAM, myTeam() === id ? "" : id); if (BETA) brandBeta(); pageTeam(id, tab); };
    app.querySelectorAll("[data-t]").forEach((b) => b.onclick = () => { location.hash = `#/tym/${id}${b.dataset.t === "prehled" ? "" : "/" + b.dataset.t}`; });

    if (tab === "zapasy") return;
    const st = await stats();
    const roster = st ? st.players.filter((p) => p.tym === id).sort((a, b) => b.body - a.body) : [];
    const share = document.getElementById("share");
    if (share) {
      const total = roster.reduce((s, p) => s + p.body, 0) || 1;
      const top = roster.slice(0, 6);
      const rest = roster.slice(6).reduce((s, p) => s + p.body, 0);
      const items = [...top.map((p) => ({ l: plink(p), v: p.body })), ...(rest ? [{ l: `<span class="muted">Ostatní (${roster.length - 6})</span>`, v: rest }] : [])];
      share.innerHTML = items.length ? `<div class="share">${items.map((x) => `
        <div class="srow"><span class="sl">${x.l}</span><span class="lbar"><i style="width:${(x.v / total) * 100}%"></i></span><span class="sv">${Math.round((x.v / total) * 100)} %</span></div>`).join("")}</div>
        <p class="muted small" style="margin:8px 0 0">Podíl na všech bodech týmu v sezóně (${total} bodů).</p>` : `<p class="empty">Zatím bez statistik.</p>`;
    }
    const el = document.getElementById("roster");
    if (el) {
      el.innerHTML = roster.length ? `<table><thead><tr><th class="l">Hráč</th><th>Z</th><th>Body</th><th>Ø</th><th>3b</th><th>TH</th><th>F</th></tr></thead><tbody>${
        roster.map((p) => `<tr><td class="l">${p.cislo ? `<span class="muted">${esc(p.cislo)}</span> ` : ""}${plink(p)}</td><td>${p.z}</td><td><strong>${p.body}</strong></td><td>${num(p.avg)}</td><td>${p.tri}</td><td>${p.tv}/${p.tvp}</td><td>${p.f}</td></tr>`).join("")
      }</tbody></table>` : `<p class="empty">Statistiky zatím nejsou.</p>`;
    }
  }

  // Průběh zápasu: kumulativní skóre po čtvrtinách (2 řady → legenda + popisky na konci čar)
  function progressChart(g) {
    if (!g.skore || g.ctvrtiny.length !== 3) return "";
    const pts = [[0, 0], ...g.ctvrtiny, g.skore];
    const W = 340, H = 180, L = 34, R = 34, T = 14, B = 26;
    const max = Math.ceil(Math.max(...g.skore) / 20) * 20;
    const x = (i) => L + (i * (W - L - R)) / 4;
    const y = (v) => T + (1 - v / max) * (H - T - B);
    const grid = [];
    for (let v = 0; v <= max; v += 20) grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${L - 6}" y="${y(v) + 4}" class="ax" text-anchor="end">${v}</text>`);
    const xs = ["Start", "1.", "2.", "3.", "4."].map((l, i) => `<text x="${x(i)}" y="${H - 8}" class="ax" text-anchor="middle">${l}</text>`).join("");
    const line = (s, cls, team) => {
      const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[s]).toFixed(1)}`).join("");
      const dots = pts.slice(1).map((p, i) => `<circle cx="${x(i + 1)}" cy="${y(p[s])}" r="4" class="${cls} dot"><title>${esc(team.nazev)} po ${i + 1}. čtvrtině: ${p[s]}</title></circle>`).join("");
      return `<path d="${d}" class="${cls} ln"/>${dots}`;
    };
    const ya = y(g.skore[0]), yb = y(g.skore[1]);
    const sep = Math.abs(ya - yb) < 14 ? (ya < yb ? [-7, 7] : [7, -7]) : [0, 0];
    const hit = BETA ? `<line class="b-guide" x1="${x(4)}" x2="${x(4)}" y1="${T}" y2="${H - B}"/>` +
      pts.map((_, i) => `<rect class="b-hit" data-i="${i}" x="${i ? x(i) - (W - L - R) / 8 : L - 10}" y="0" width="${(W - L - R) / 4}" height="${H}"/>`).join("") : "";
    return `<div class="card pad prog ${BETA ? "b-prog" : ""}" ${BETA ? `data-pts='${JSON.stringify(pts)}' data-xs='${JSON.stringify(pts.map((_, i) => x(i)))}'` : ""}>
      ${NOVY_VZHLED ? `<div class="b-cardh"><span>Průběh skóre</span></div>` : ""}
      <div class="legend"><span><i class="sw s1"></i>${esc(g.domaci.nazev)}</span><span><i class="sw s2"></i>${esc(g.hoste.nazev)}</span></div>
      ${BETA ? `<div class="b-prog-info" aria-live="polite"></div>` : ""}
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Průběh skóre po čtvrtinách">${grid.join("")}${xs}
        ${line(0, "s1", g.domaci)}${line(1, "s2", g.hoste)}
        <text x="${x(4) + 8}" y="${ya + 4 + sep[0]}" class="lbl">${g.skore[0]}</text>
        <text x="${x(4) + 8}" y="${yb + 4 + sep[1]}" class="lbl">${g.skore[1]}</text>${hit}
      </svg></div>`;
  }

  // ---- YouTube přehrávač ----
  let ytReady = null;
  function loadYT() {
    if (!ytReady) {
      ytReady = new Promise((res) => {
        window.onYouTubeIframeAPIReady = () => res(window.YT);
        const s = document.createElement("script");
        s.src = "https://www.youtube.com/iframe_api";
        document.head.appendChild(s);
      });
    }
    return ytReady;
  }

  // #/zapas/ID/t0-75.1 = pustit video (část 0) kousek před 75,1 s
  const clipHash = (gid, a) => `#/zapas/${gid}/t${a.v || 0}-${Number(a.t).toFixed(1)}`;
  async function pageGame(id, sub) {
    const g = state.liga.zapasy.find((x) => x.id === id);
    if (!g) { app.innerHTML = `<p class="empty">Zápas nenalezen.</p>`; return; }
    const v = videoFor(id);
    const [a, b] = g.skore || [];
    const when = `${fmtDay(g.datum)}${g.cas ? ", " + g.cas : ""}`;
    const place = [g.hala, g.mesto].filter(Boolean).join(", ");
    const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;

    let quarters = "";
    if (g.skore && g.ctvrtiny && g.ctvrtiny.length) {
      const cum = [...g.ctvrtiny, g.skore];
      const per = cum.map((q, i) => i === 0 ? q : [q[0] - cum[i - 1][0], q[1] - cum[i - 1][1]]);
      quarters = `<div class="quarters">Čtvrtiny: ${per.map((q) => `${q[0]}:${q[1]}`).join(" · ")}</div>`;
    }

    const repo = state.config.github_repo || "";
    const addUrl = repo && !repo.startsWith("VLASTNIK/") && g.datum <= todayStr()
      ? `https://github.com/${repo}/issues/new?template=pridat-video.yml&zapas=${id}&title=${encodeURIComponent(`Video: ${g.domaci.nazev} – ${g.hoste.nazev} (${fmtShort(g.datum)})`)}`
      : "";

    app.innerHTML = `
      <a class="back" href="#/" onclick="if(history.length>1){history.back();return false}">‹ Zpět</a>
      <div class="card hero">
        <div class="vs">
          <a class="tname" href="#/tym/${g.domaci.id}">${esc(g.domaci.nazev)}</a>
          <div class="score">${g.skore ? `${a} : ${b}` : "–"}</div>
          <a class="tname" href="#/tym/${g.hoste.id}">${esc(g.hoste.nazev)}</a>
        </div>
        ${quarters}
        <div class="when">${when} · ${g.kolo}. kolo<br><a href="${mapUrl}" target="_blank" rel="noopener">${esc(place)}</a></div>
      </div>
      ${progressChart(g)}
      ${g.skore ? "" : preview(g)}
      <div id="video"></div>
      <div class="links">
        <a class="btn" href="https://cz.basketball/zapas/${id}" target="_blank" rel="noopener">Na CZ.BASKETBALL</a>
        ${g.live ? `<a class="btn" href="${esc(g.live)}" target="_blank" rel="noopener">Živě</a>` : ""}
        ${editor() && state.config.video_api && g.datum <= todayStr() && [g.domaci.id, g.hoste.id].includes(myTeam()) ? `<a class="btn ${v ? "" : "primary"}" href="#/nahrat/${g.id}">⬆ Nahrát video</a>` : ""}
        ${addUrl && editor() ? `<a class="btn" href="${addUrl}" target="_blank" rel="noopener">＋ Odkaz na YouTube</a>` : ""}
      </div>
      <div id="box"></div>` + footer();

    const jm = sub && /^t(\d+)-([\d.]+)$/.exec(sub), sm = sub && /^s-(.+)$/.exec(sub);
    if (v) renderVideo(v, g, jm ? { v: Number(jm[1]), t: Number(jm[2]) } : sm ? { hrac: sm[1] } : null);

    if (g.skore) {
      const bx = await box(id);
      const el = document.getElementById("box");
      if (!bx || !el) return;
      const team = (t) => {
        const ps = bx.hraci.filter((p) => p.tym === t.id);
        if (!ps.length) return "";
        return `<h2 class="section">${esc(t.nazev)}</h2><div class="card scroll"><table>
          <thead><tr><th class="l">Hráč</th><th>Body</th><th>3b</th><th>TH</th><th>F</th></tr></thead><tbody>${
          ps.map((p) => `<tr><td class="l"><span class="muted">${esc(p.cislo)}</span> <a href="#/hrac/${encodeURIComponent(p.hrac_id || p.jmeno)}">${esc(p.jmeno)}</a></td><td><strong>${p.body}</strong></td><td>${p.tri}</td><td>${p.tv}/${p.tv_pokusy}</td><td>${p.fauly}</td></tr>`).join("")
        }</tbody></table></div>`;
      };
      const mvp = bx.hraci.slice().sort((x, y) => y.body - x.body || y.tri - x.tri)[0];
      const mvpHtml = mvp ? `<a class="card pad mvp" href="#/hrac/${encodeURIComponent(mvp.hrac_id || mvp.jmeno)}"><span class="muted small">Hráč zápasu (nejvíc bodů)</span>
        <strong>${esc(mvp.jmeno)}</strong><span>${mvp.body} bodů${mvp.tri ? ` · ${mvp.tri}× trojka` : ""} · ${esc(mvp.tym === g.domaci.id ? g.domaci.nazev : g.hoste.nazev)}</span></a>` : "";
      // střelba z potvrzených akcí na videu: pokusy oficiální statistika nemá (kromě TH)
      const vAkce = ((state.akce[id] || {}).akce || []).filter((a) => (a.stav === "dano" || a.stav === "nedano") && a.tym);
      const vTeam = (t) => {
        const sh = vAkce.filter((a) => a.tym === t.id);
        if (!sh.length) return "";
        const k = (a) => (a.body === 1 || a.typ === "TH" ? "tv" : a.body === 3 ? "tri" : "dva");
        const sum = (arr) => {
          const o = { dva: [0, 0], tri: [0, 0], tv: [0, 0], body: 0 };
          for (const a of arr) { const x = o[k(a)]; x[1]++; if (a.stav === "dano") { x[0]++; o.body += a.body || (k(a) === "tv" ? 1 : k(a) === "tri" ? 3 : 2); } }
          return o;
        };
        const pc = (m, n) => (n ? `${Math.round((m / n) * 100)} %` : "–");
        const cell = (x) => (x[1] ? `${x[0]}/${x[1]}` : `<span class="muted">–</span>`);
        const row = (label, o, ofic) => {
          const fm = o.dva[0] + o.tri[0], fa = o.dva[1] + o.tri[1];
          return `<tr><td class="l">${label}</td><td>${cell(o.dva)}</td><td>${cell(o.tri)}</td><td>${cell(o.tv)}</td><td><strong>${pc(fm, fa)}</strong></td><td>${o.body}<span class="muted">/${ofic}</span></td></tr>`;
        };
        const ps = bx.hraci.filter((p) => p.tym === t.id && sh.some((a) => a.hrac === p.hrac_id));
        const bez = sh.filter((a) => !a.hrac || !ps.some((p) => p.hrac_id === a.hrac));
        const ofTeam = bx.hraci.filter((p) => p.tym === t.id).reduce((x, p) => x + (p.body || 0), 0);
        return `<h3 class="kt-h">${esc(t.nazev)}</h3><div class="card scroll"><table class="vtab">
          <thead><tr><th class="l">Hráč</th><th>Za 2</th><th>3b</th><th>TH</th><th>Pole</th><th>Body</th></tr></thead><tbody>${
          ps.map((p) => row(`<span class="muted">${esc(p.cislo)}</span> <a href="#/hrac/${encodeURIComponent(p.hrac_id)}">${esc(p.jmeno)}</a>`, sum(sh.filter((a) => a.hrac === p.hrac_id)), p.body || 0)).join("")}
          ${bez.length ? row(`<span class="muted">hráč neurčen</span>`, sum(bez), "–") : ""}
          ${row("<strong>Tým celkem</strong>", sum(sh), ofTeam)}</tbody></table></div>`;
      };
      const vHtml = vAkce.length ? `<h2 class="section">Střelba z videa</h2>
        <p class="muted small" style="margin:0 0 8px">Dané/pokusy z potvrzených akcí na videu. Body: z videa / oficiálně. Video nemusí zachytit celý zápas, takže procenta jsou odhad.</p>
        ${vTeam(g.domaci)}${vTeam(g.hoste)}` : "";
      el.innerHTML = mvpHtml + team(g.domaci) + team(g.hoste) + vHtml +
        (bx.rozhodci && bx.rozhodci.length ? `<p class="muted small">Rozhodčí: ${bx.rozhodci.map(esc).join(", ")}</p>` : "");
    }
  }

  function preview(g) {
    const prev = h2h(g.domaci.id, g.hoste.id);
    const row = (t) => {
      const tt = state.liga.tabulka.find((x) => x.id === t.id);
      return `<div class="prev-row"><a href="#/tym/${t.id}">${esc(t.nazev)}</a><span class="muted small">${tt ? `${tt.poradi}. místo` : ""}</span>${formBadges(t.id) || ""}</div>`;
    };
    return `<h2 class="section">Před zápasem</h2><div class="card pad">${row(g.domaci)}${row(g.hoste)}
      ${prev.length ? `<p class="muted small" style="margin:12px 0 4px">Vzájemné zápasy v sezóně</p>${prev.map((x) =>
        `<a class="h2h" href="#/zapas/${x.id}">${esc(x.domaci.nazev)} <strong>${x.skore[0]}:${x.skore[1]}</strong> ${esc(x.hoste.nazev)} <small class="muted">${fmtShort(x.datum)}</small></a>`).join("")}` : ""}</div>`;
  }

  // ---- přehrávač: YouTube i vlastní MP4 se stejným ovládáním ----
  // Nový přehrávač má dvě <video>: jedno hraje, druhé si v tichosti předem načte další akci,
  // takže skok na ni je okamžitý (jen se přepne, které je vidět). Kvalita HD / SD (úsporná verze „nizsi“).
  const LS_KVALITA = "pv-kvalita";
  function makePlayer(host, vids) {
    let cur = -1, kind = null, yt = null, video = null, zaloha = null;
    const pomalyNet = () => { const c = navigator.connection; return !!(c && (c.saveData || /(^|-)(2g|3g)$/.test(c.effectiveType || ""))); };
    let kvalita = localStorage.getItem(LS_KVALITA) || (pomalyNet() ? "sd" : "hd");
    const srcOf = (x) => (kvalita === "sd" && x.nizsi ? x.nizsi : x.url);
    const prohod = () => {
      const old = video;
      old.pause();
      video = zaloha; zaloha = old;
      video.muted = false; video.playbackRate = old.playbackRate;
      zaloha.muted = true; zaloha.pre = null;
      video.classList.add("on"); zaloha.classList.remove("on");
    };
    const show = async (i, start, play) => {
      const x = vids[i];
      if (x.kind === "mp4") {
        if (kind !== "mp4") {
          host.innerHTML = NOVY_PREHRAVAC
            ? `<video class="pv-v on" playsinline preload="metadata"></video><video class="pv-v" playsinline muted preload="auto"></video>`
            : `<video controls playsinline preload="metadata"></video>`;
          [video, zaloha] = host.querySelectorAll("video"); yt = null; kind = "mp4"; cur = -1;
          if (NOVY_PREHRAVAC) host.querySelectorAll("video").forEach((v) => v.addEventListener("click", () => (video.paused ? video.play().catch(() => {}) : video.pause())));
        }
        const src = srcOf(x);
        // předem načtená akce: jen přepnout na druhé video
        if (zaloha && zaloha.pre && zaloha.pre.src === src && Math.abs(zaloha.pre.t - start) < 0.6 && zaloha.readyState >= 2) {
          prohod(); cur = i;
          if (play) video.play().catch(() => {});
          return;
        }
        if (cur !== i || video.getAttribute("src") !== src) video.src = src;
        cur = i;
        const go = () => { video.currentTime = start; if (play) video.play().catch(() => {}); };
        video.readyState >= 1 ? go() : video.addEventListener("loadedmetadata", go, { once: true });
        return;
      }
      const YT = await loadYT();
      if (kind !== "yt") {
        host.innerHTML = `<div id="yt"></div>`; video = null; kind = "yt";
        await new Promise((res) => {
          yt = new YT.Player("yt", {
            videoId: x.id, host: "https://www.youtube-nocookie.com",
            playerVars: { playsinline: 1, rel: 0, modestbranding: 1, start: Math.floor(start) },
            events: { onReady: res },
          });
        });
        cur = i;
        if (play) yt.playVideo();
        return;
      }
      if (cur !== i) { cur = i; play ? yt.loadVideoById({ videoId: x.id, startSeconds: start }) : yt.cueVideoById({ videoId: x.id, startSeconds: start }); }
      else { yt.seekTo(start, true); if (play) yt.playVideo(); }
    };
    return {
      show,
      part: () => Math.max(0, cur),
      time: () => (kind === "mp4" ? video.currentTime : yt && yt.getCurrentTime ? yt.getCurrentTime() : 0),
      pause: () => (kind === "mp4" ? video.pause() : yt && yt.pauseVideo && yt.pauseVideo()),
      duration: () => (kind === "mp4" ? video.duration || 0 : yt && yt.getDuration ? yt.getDuration() : 0),
      play: () => (kind === "mp4" ? video.play().catch(() => {}) : yt && yt.playVideo && yt.playVideo()),
      paused: () => (kind === "mp4" ? video.paused : !(yt && yt.getPlayerState && yt.getPlayerState() === 1)),
      seek: (t) => (kind === "mp4" ? (video.currentTime = t) : yt && yt.seekTo && yt.seekTo(t, true)),
      rate: (r) => (kind === "mp4" ? (video.playbackRate = r) : yt && yt.setPlaybackRate && yt.setPlaybackRate(r)),
      buffered: () => {
        if (kind !== "mp4") return 0;
        const b = video.buffered, t = video.currentTime;
        for (let k = 0; k < b.length; k++) if (b.start(k) <= t + 0.5 && b.end(k) >= t) return b.end(k);
        return t;
      },
      video: () => video,
      // předem načíst místo v záložním videu (další akce)
      preload: (i, t) => {
        if (kind !== "mp4" || !zaloha || !vids[i] || vids[i].kind !== "mp4") return;
        const src = srcOf(vids[i]);
        t = Math.max(0, t);
        if (zaloha.pre && zaloha.pre.src === src && Math.abs(zaloha.pre.t - t) < 0.6) return;
        zaloha.pre = { src, t };
        if (zaloha.getAttribute("src") !== src) zaloha.src = src;
        const go = () => { zaloha.currentTime = t; };
        zaloha.readyState >= 1 ? go() : zaloha.addEventListener("loadedmetadata", go, { once: true });
      },
      maSd: () => kind === "mp4" && !!(vids[Math.max(0, cur)] || {}).nizsi,
      kvalita: () => kvalita,
      setKvalita: (q) => {
        kvalita = q; localStorage.setItem(LS_KVALITA, q);
        if (kind !== "mp4") return;
        const x = vids[Math.max(0, cur)], src = srcOf(x);
        if (zaloha) zaloha.pre = null;
        if (video.getAttribute("src") === src) return;
        const t = video.currentTime, hral = !video.paused;
        video.src = src;
        video.addEventListener("loadedmetadata", () => { video.currentTime = t; if (hral) video.play().catch(() => {}); }, { once: true });
      },
    };
  }

  async function renderVideo(v, g, jump) {
    const el = document.getElementById("video");
    const vids = v.videa.map((x) => ({ ...x, id: ytId(x.youtube), kind: vidKind(x) })).filter((x) => x.kind);
    const events = (v.udalosti || []).map((e) => ({ ...e, s: toSec(e.cas), v: e.video || 0 }))
      .sort((x, y) => x.v - y.v || x.s - y.s);
    const players = [...new Set(events.map((e) => e.hrac).filter(Boolean))].sort((x, y) => x.localeCompare(y, "cs"));
    let filter = "";

    const ICO = {
      play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
      pause: '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
      prev: '<svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zM9.5 12 18 18V6z"/></svg>',
      next: '<svg viewBox="0 0 24 24"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>',
      back: '<svg viewBox="0 0 24 24"><path d="M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z"/><text x="12" y="16.2" font-size="6.5" text-anchor="middle" font-weight="700" font-family="system-ui">5</text></svg>',
      fs: '<svg viewBox="0 0 24 24"><path d="M5 5h5v2H7v3H5zm9 0h5v5h-2V7h-3zM5 14h2v3h3v2H5zm12 0h2v5h-5v-2h3z"/></svg>',
    };
    const bar = NOVY_PREHRAVAC ? `<div class="pv-bar">
        <div class="pv-track" id="pv-track" aria-label="Časová osa – klepni pro přetočení"><div class="pv-buf" id="pv-buf"></div><div class="pv-prog" id="pv-prog"></div><div class="pv-osa" id="pv-osa"></div><div class="pv-knob" id="pv-knob"></div></div>
        <div class="pv-ctl">
          <button data-pv="prev" aria-label="Předchozí akce" title="Předchozí akce">${ICO.prev}</button>
          <button data-pv="back" aria-label="5 sekund zpět" title="5 s zpět">${ICO.back}</button>
          <button data-pv="play" class="pv-play" aria-label="Přehrát / pauza">${ICO.play}</button>
          <button data-pv="next" aria-label="Další akce" title="Další akce">${ICO.next}</button>
          <span class="pv-time" id="pv-time">0:00</span>
          <button class="pv-reel" id="pv-reel" hidden></button>
          <button data-pv="rate" class="pv-rate" id="pv-rate" title="Rychlost přehrávání">1×</button>
          <button data-pv="q" class="pv-q-b" id="pv-q" title="Kvalita videa (SD = úsporná pro pomalý internet)" hidden>HD</button>
          <button data-pv="fs" aria-label="Celá obrazovka" title="Celá obrazovka">${ICO.fs}</button>
        </div></div>` : "";
    if (NOVY_PREHRAVAC) el.classList.add("pv-mode");
    el.innerHTML = `
      ${NOVY_PREHRAVAC ? `<div class="pv" id="pv"><div class="pv-media"><div class="player-wrap" id="pw"></div><div class="pv-cap" id="pv-cap" hidden></div></div>${bar}</div>` : `<div class="player-wrap" id="pw"></div>`}
      ${vids.length > 1 ? `<div class="parts">${vids.map((x, i) => `<button data-i="${i}" class="${i === 0 ? "on" : ""}">${esc(x.nazev || `Část ${i + 1}`)}</button>`).join("")}</div>` : ""}
      <div id="akce"></div>
      ${events.length ? `<h2 class="section">Momenty zápasu</h2><div class="card">
        ${players.length > 1 ? `<div class="filter-chips"><button class="chip on" data-p="">Vše</button>${players.map((p) => `<button class="chip" data-p="${esc(p)}">${esc(p)}</button>`).join("")}</div>` : ""}
        <ul class="events" id="events"></ul></div>` : ""}`;

    const drawEvents = () => {
      const ul = document.getElementById("events");
      if (!ul) return;
      ul.innerHTML = events.map((e, i) => ({ e, i })).filter(({ e }) => !filter || e.hrac === filter).map(({ e, i }) => `
        <li><button data-e="${i}"><span class="t">${fmtSec(e.s)}</span>
        <span><span>${esc(e.text || "Moment")}${e.body ? ` (${e.body}b)` : ""}</span><br>
        <span class="who">${esc(e.hrac || "")}${vids.length > 1 ? `${e.hrac ? " · " : ""}${esc(vids[e.v]?.nazev || `část ${e.v + 1}`)}` : ""}</span></span></button></li>`).join("");
    };
    drawEvents();

    const P = makePlayer(document.getElementById("pw"), vids);
    const select = (i, start = 0, play = false) => {
      i = Math.min(Math.max(0, i), vids.length - 1);
      el.querySelectorAll(".parts button").forEach((b) => b.classList.toggle("on", Number(b.dataset.i) === i));
      return P.show(i, start, play);
    };
    const seekTo = (part, t, play = true) => {
      select(part, Math.max(0, t), play);
      const pw = document.getElementById("pw");
      if (!el.classList.contains("reviewing") && pw.getBoundingClientRect().top < 0 || pw.getBoundingClientRect().top > innerHeight * 0.5) pw.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    el.querySelectorAll(".parts button").forEach((b) => b.onclick = () => select(Number(b.dataset.i)));
    el.querySelectorAll(".chip[data-p]").forEach((c) => c.onclick = () => {
      filter = c.dataset.p; el.querySelectorAll(".chip[data-p]").forEach((x) => x.classList.toggle("on", x === c)); drawEvents();
    });
    el.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-e]");
      if (!b) return;
      const e = events[Number(b.dataset.e)];
      seekTo(e.v, e.s - 3); // 3 s před akcí
    });

    if (NOVY_PREHRAVAC) ovladani(el, P, seekTo, ICO);
    await (jump && jump.t != null ? select(jump.v, Math.max(0, jump.t - 4), true) : select(0));
    renderAkce(g, vids, P, seekTo, jump && jump.hrac, jump && jump.vysl);
  }

  // Vlastní ovládání přehrávače: osa s tečkami střel a čtvrtinami, skok na předchozí/další akci,
  // 5 s zpět, rychlost, celá obrazovka a popisek právě přehrávané akce přímo ve videu.
  // Seznam střel (P.pv.rows) a sestřih dodává renderAkce.
  function ovladani(el, P, seekTo, ICO) {
    const pv = (P.pv = { rows: [], qs: [], label: () => "", reel: () => null, krok: null, stopReel: () => {}, idx: () => -1 });
    const $ = (id) => el.querySelector("#" + id);
    const track = $("pv-track");
    let osaKey = "", rate = 1, tazeni = false, lastNow = null;
    const fmt = (t) => fmtSec(Math.max(0, Math.floor(t || 0)));
    const okno = (a, t) => (a.v || 0) === P.part() && t >= a.t - 4.5 && t <= a.t + 3;
    const kresliOsu = () => {
      const d = P.duration(), part = P.part();
      const key = `${d}|${part}|${pv.rows.length}|${pv.rows[0]?.t}|${pv.qs.length}`;
      if (key === osaKey || !d) return;
      osaKey = key;
      const pct = (t) => `${Math.min(100, Math.max(0, (t / d) * 100)).toFixed(2)}%`;
      $("pv-osa").innerHTML =
        pv.qs.filter((m) => (m.v || 0) === part).map((m, i) => `<span class="pv-q" style="left:${pct(m.t)}"><i>${m.body >= 5 ? "P" : m.body || i + 1}</i></span>`).join("") +
        pv.rows.filter((a) => (a.v || 0) === part).map((a) => `<button class="pv-d ${a.stav === "dano" ? "d" : "n"} ${a.tym === pv.home ? "h" : "a"}" style="left:${pct(a.t)}" data-pvd="${pv.idx(a)}" aria-label="${esc(pv.label(a).replace(/<[^>]+>/g, ""))}"></button>`).join("");
    };
    pv.redraw = () => { osaKey = ""; kresliOsu(); };
    const tick = () => {
      if (!document.body.contains(el)) return clearInterval(timer);
      const t = P.time(), d = P.duration();
      if (!tazeni && d) {
        $("pv-prog").style.width = `${(t / d) * 100}%`;
        $("pv-knob").style.left = `${(t / d) * 100}%`;
        $("pv-buf").style.width = `${(P.buffered() / d) * 100}%`;
      }
      $("pv-time").innerHTML = d ? `${fmt(t)}<span class="pv-tot"> / ${fmt(d)}</span>` : fmt(t);
      el.querySelector(".pv-play").innerHTML = P.paused() ? ICO.play : ICO.pause;
      kresliOsu();
      // popisek ve videu + zvýraznění v seznamu
      const r = pv.reel();
      const a = r ? r.items[r.i] : pv.rows.find((x) => okno(x, t));
      const cap = $("pv-cap");
      if (a && okno(a, t)) {
        cap.innerHTML = `<span class="pv-cap-d ${a.stav === "dano" ? "d" : "n"}">${a.stav === "dano" ? "●" : "○"}</span>${pv.label(a)}${r ? `<small>${r.i + 1}/${r.items.length}</small>` : ""}`;
        cap.hidden = false;
      } else cap.hidden = true;
      const now = a && okno(a, t) ? pv.idx(a) : null;
      if (now !== lastNow) {
        lastNow = now;
        document.querySelectorAll("#shots .now").forEach((x) => x.classList.remove("now"));
        const li = now != null && document.querySelector(`#shots [data-a="${now}"]`);
        if (li) {
          li.closest("li").classList.add("now");
          // při sestřihu se seznam posouvá s ním (pod přilepeným videem)
          if (r) {
            const pvBox = el.querySelector("#pv").getBoundingClientRect(), b = li.getBoundingClientRect();
            const sticky = getComputedStyle(el.querySelector("#pv")).position === "sticky";
            const shots = document.getElementById("shots");
            if (shots && shots.scrollHeight > shots.clientHeight + 4 && getComputedStyle(shots).overflowY === "auto") li.scrollIntoView({ block: "nearest" });
            else if (sticky && (b.top < pvBox.bottom || b.bottom > innerHeight - 80)) scrollBy({ top: b.top - pvBox.bottom - 12, behavior: "smooth" });
          }
        }
      }
      // přednačíst další akci (v sestřihu další položku, jinak další střelu po aktuálním čase)
      const dalsi = r ? r.items[r.i + 1] : pv.rows.slice().sort((x, y) => (x.v || 0) - (y.v || 0) || x.t - y.t)
        .find((x) => (x.v || 0) > P.part() || ((x.v || 0) === P.part() && x.t - 4 > t + 0.5));
      if (dalsi && P.preload) P.preload(dalsi.v || 0, dalsi.t - 4);
      const qb = $("pv-q");
      qb.hidden = !P.maSd || !P.maSd();
      if (!qb.hidden) qb.textContent = P.kvalita() === "sd" ? "SD" : "HD";
      const rb = $("pv-reel");
      rb.hidden = !r;
      if (r) rb.textContent = "✕ Sestřih";
    };
    const timer = setInterval(tick, 200);
    // výška hlavičky – pod ní se na telefonu přilepí video
    const hdr = document.querySelector("header.top");
    document.documentElement.style.setProperty("--hdr", `${hdr && getComputedStyle(hdr).position === "sticky" ? hdr.offsetHeight : 0}px`);
    $("pv-reel").onclick = () => pv.stopReel();
    // posun po ose (klepnutí i tažení)
    const naOsu = (e) => {
      const b = track.getBoundingClientRect(), d = P.duration();
      const f = Math.min(1, Math.max(0, (e.clientX - b.left) / b.width));
      $("pv-prog").style.width = $("pv-knob").style.left = `${f * 100}%`;
      return f * d;
    };
    track.addEventListener("pointerdown", (e) => {
      const dot = e.target.closest("[data-pvd]");
      if (dot) return;
      tazeni = true; track.setPointerCapture(e.pointerId); naOsu(e);
    });
    track.addEventListener("pointermove", (e) => { if (tazeni) naOsu(e); });
    track.addEventListener("pointerup", (e) => { if (!tazeni) return; tazeni = false; pv.stopReel(); P.seek(naOsu(e)); });
    track.addEventListener("click", (e) => {
      const dot = e.target.closest("[data-pvd]");
      if (!dot) return;
      pv.stopReel();
      const a = pv.byIdx(Number(dot.dataset.pvd));
      if (a) seekTo(a.v || 0, a.t - 4);
    });
    const skok = (smer) => {
      const r = pv.reel();
      if (r) return pv.krok(smer);
      const t = P.time(), part = P.part();
      const rows = pv.rows.slice().sort((x, y) => (x.v || 0) - (y.v || 0) || x.t - y.t);
      const za = (a) => (a.v || 0) > part || ((a.v || 0) === part && a.t - 4 > t + 0.5);
      const a = smer > 0 ? rows.find(za) : rows.filter((x) => (x.v || 0) < part || ((x.v || 0) === part && x.t - 4 < t - 2)).pop();
      if (a) seekTo(a.v || 0, a.t - 4);
    };
    el.querySelector(".pv-ctl").addEventListener("click", (e) => {
      const b = e.target.closest("[data-pv]");
      if (!b) return;
      const k = b.dataset.pv;
      if (k === "play") P.paused() ? P.play() : P.pause();
      else if (k === "back") P.seek(Math.max(0, P.time() - 5));
      else if (k === "prev" || k === "next") skok(k === "next" ? 1 : -1);
      else if (k === "q") P.setKvalita(P.kvalita() === "sd" ? "hd" : "sd");
      else if (k === "rate") {
        const rs = [1, 1.5, 2, 0.5];
        rate = rs[(rs.indexOf(rate) + 1) % rs.length];
        P.rate(rate); b.textContent = `${String(rate).replace(".", ",")}×`;
      } else if (k === "fs") {
        const box = el.querySelector("#pv"), v = P.video();
        if (document.fullscreenElement) document.exitFullscreen();
        else if (box.requestFullscreen) box.requestFullscreen().catch(() => v && v.webkitEnterFullscreen && v.webkitEnterFullscreen());
        else if (v && v.webkitEnterFullscreen) v.webkitEnterFullscreen();
      }
      tick();
    });
    // klávesy (mimo potvrzování akcí): mezerník, ←/→ = předchozí/další akce
    const onKey = (e) => {
      if (!document.body.contains(el)) return document.removeEventListener("keydown", onKey);
      if (el.classList.contains("reviewing") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest && e.target.closest("input, textarea, select, button, [contenteditable]")) return;
      if (e.key === " ") { P.paused() ? P.play() : P.pause(); e.preventDefault(); }
      else if (e.key === "ArrowRight") { skok(1); e.preventDefault(); }
      else if (e.key === "ArrowLeft") { skok(-1); e.preventDefault(); }
    };
    document.addEventListener("keydown", onKey);
  }

  // ---------- střely z videa (data/akce.json) ----------
  // Akce: {t, v, stav: dano|nedano|neni|(chybí = čeká na potvrzení), tym, hrac, body: 1|2|3, typ: "TH", ai: návrh AI, kos}
  const STAV_TXT = { dano: "dáno", nedano: "nedáno", neni: "není střela" };
  const typTxt = (a) => (a.body === 1 || a.typ === "TH" ? "trestný hod" : a.body === 3 ? "trojka" : "za 2");
  const LS_DRAFT = (id) => `akce-koncept-${id}`;

  async function renderAkce(g, vids, P, seekTo, startHrac, startVysl) {
    const host = document.getElementById("akce");
    if (!host) return;
    const saved = state.akce[g.id];
    const bx = await box(g.id);
    const people = new Map((bx ? bx.hraci : []).map((p) => [p.hrac_id, p]));
    const teamOf = (tid) => (tid === g.domaci.id ? g.domaci : tid === g.hoste.id ? g.hoste : null);
    const pname = (a) => {
      const p = a.hrac && people.get(a.hrac);
      return p ? `<span class="muted">${esc(p.cislo)}</span> ${esc(p.jmeno)}` : a.tym ? esc(teamOf(a.tym)?.nazev || "") : "";
    };

    // Kontrola: označené střely vs. oficiální statistika (cz.basketball)
    const kontrolaHtml = (list) => {
      if (!bx) return "";
      const st = (a) => a.body === 1 || a.typ === "TH" ? "tv" : a.body === 3 ? "tri" : "dva";
      const vid = (pred) => {
        const o = { body: 0, tri: 0, dva: 0, tv: 0, tvp: 0 };
        for (const a of list) {
          if (!pred(a) || (a.stav !== "dano" && a.stav !== "nedano")) continue;
          const k = st(a);
          if (k === "tv") o.tvp++;
          if (a.stav === "dano") { o[k]++; o.body += a.body || (k === "tv" ? 1 : k === "tri" ? 3 : 2); }
        }
        return o;
      };
      const cell = (v, o, extra = "") => `<td class="${v === o ? "ok" : "ko"}">${v}<span class="muted">/${o}</span>${extra}</td>`;
      const tym = (t, i) => {
        const hraci = bx.hraci.filter((p) => p.tym === t.id);
        const tv = vid((a) => a.tym === t.id), oficialne = (g.skore || [])[i] ?? hraci.reduce((x, p) => x + (p.body || 0), 0);
        const nezn = vid((a) => a.tym === t.id && !a.hrac);
        const rows = hraci.map((p) => {
          const v = vid((a) => a.hrac === p.hrac_id);
          if (!p.body && !v.body && !p.tv_pokusy && !v.tvp) return "";
          const sedi = v.body === (p.body || 0) && v.tri === (p.tri || 0) && v.dva === (p.dva || 0) && v.tv === (p.tv || 0);
          return `<tr><td>${sedi ? "✓" : "⚠"} <b>${esc(p.cislo)}</b> ${esc(p.jmeno.split(" ").slice(-1)[0])}</td>${cell(v.body, p.body || 0)}${cell(v.tri, p.tri || 0)}${cell(v.dva, p.dva || 0)}${cell(v.tv, p.tv || 0, `<span class="muted"> (${v.tvp}/${p.tv_pokusy || 0})</span>`)}</tr>`;
        }).join("");
        return `<h3 class="kt-h">${tv.body === oficialne ? "✓" : "⚠"} ${esc(t.nazev)}: ${tv.body} z ${oficialne} bodů</h3>
          ${nezn.body ? `<p class="muted small">z toho ${nezn.body} b. bez určeného hráče</p>` : ""}
          <table class="kt"><thead><tr><th>Hráč</th><th>Body</th><th>Trojky</th><th>Za 2</th><th>TH (pokusy)</th></tr></thead><tbody>${rows}</tbody></table>`;
      };
      const ceka = list.filter((a) => !a.stav).length;
      return `<details class="kontrola"><summary><b>Kontrola s oficiální statistikou</b></summary>
        <p class="muted small">Čísla: z videa / oficiálně (cz.basketball).${ceka ? ` Ještě čeká ${ceka} nepotvrzených akcí.` : ""}
        Nesoulad znamená chybějící záběr (video nepokrývá celý zápas), přehlédnutou akci nebo špatně přiřazeného hráče.</p>
        ${tym(g.domaci, 0)}${tym(g.hoste, 1)}</details>`;
    };

    // Podezřelé akce k projití: index -> důvod
    const podezrele = (list) => {
      const out = new Map();
      const st = (a) => a.body === 1 || a.typ === "TH" ? "tv" : a.body === 3 ? "tri" : "dva";
      const sum = {};
      list.forEach((a) => {
        if (a.stav !== "dano" || !a.hrac) return;
        const o = (sum[a.hrac] ||= { body: 0, tri: 0, dva: 0, tv: 0 });
        o[st(a)]++; o.body += a.body || (st(a) === "tv" ? 1 : st(a) === "tri" ? 3 : 2);
      });
      const nazvy = { tri: "trojek", dva: "košů za 2", tv: "trestných hodů" };
      list.forEach((a, i) => {
        if (a.stav !== "dano" && a.stav !== "nedano") return;
        if (!a.hrac) return out.set(i, "střela bez určeného hráče");
        const p = people.get(a.hrac);
        if (a.stav === "dano" && p) {
          const v = sum[a.hrac], k = st(a);
          if (v[k] > (p[k] || 0)) return out.set(i, `${p.jmeno.split(" ").slice(-1)[0]} má z videa víc ${nazvy[k]} (${v[k]}) než oficiálně (${p[k] || 0})`);
        }
        if (a.typ === "TH" && p && !p.tv_pokusy) return out.set(i, "trestný hod hráče, který oficiálně žádný neházel");
        // jiný tým než ostatní střely na stejný koš v okolí (±3 min)
        if (a.kos && a.tym) {
          const okoli = list.filter((x) => x !== a && x.kos === a.kos && x.tym && x.stav && x.stav !== "neni" && (x.v || 0) === (a.v || 0) && Math.abs(x.t - a.t) < 180);
          const jiny = okoli.filter((x) => x.tym !== a.tym).length;
          if (okoli.length >= 3 && jiny > okoli.length / 2) out.set(i, "jiný tým než ostatní střely na tento koš");
        }
      });
      return out;
    };

    // Začátky čtvrtin se označí při potvrzování (akce se stav "q", body = číslo čtvrtiny)
    const ctvrtiny = (list) => list.filter((a) => a.stav === "q").sort((x, y) => (x.v || 0) - (y.v || 0) || x.t - y.t);
    const ctvrtinaOf = (qs, a) => {
      let q = 0;
      for (const m of qs) if ((m.v || 0) < (a.v || 0) || ((m.v || 0) === (a.v || 0) && m.t <= a.t)) q = m.body || q + 1;
      return q;
    };
    const qTxt = (n) => (n >= 5 ? "prodloužení" : `${n}. čtvrtina`);

    const summary = () => {
      const list = (saved && saved.akce) || [];
      const shots = list.filter((a) => a.stav === "dano" || a.stav === "nedano");
      const waiting = list.filter((a) => !a.stav && a.ai !== "nic").length;
      const qs = ctvrtiny(list);
      const isFT = (a) => a.body === 1 || a.typ === "TH";
      const f = { hrac: startHrac && shots.some((a) => a.hrac === startHrac) ? startHrac : "", vysl: startVysl != null ? startVysl : "dano", typ: "", q: "" };
      let reel = null; // {items, i, timer}
      let rozbaleno = false;
      const shooters = [...new Set(shots.filter((a) => a.hrac).map((a) => a.hrac))];
      const teamLine = (t) => {
        const s = shots.filter((a) => a.tym === t.id);
        if (!s.length) return "";
        const fg = s.filter((a) => !isFT(a)), ft = s.filter(isFT);
        const m = (arr) => arr.filter((a) => a.stav === "dano").length;
        if (BETA) {
          const p = fg.length ? Math.round((m(fg) / fg.length) * 100) : 0;
          return `<div class="b-vs-row"><i class="${t.id === g.domaci.id ? "h" : "a"}"></i><b>${esc(t.nazev)}</b>
            <span class="b-vs-n"><b>${m(fg)}/${fg.length}</b> z pole · ${p} %${ft.length ? ` · TH ${m(ft)}/${ft.length}` : ""}</span>
            <span class="b-vs-bar"><span style="width:${p}%"></span></span></div>`;
        }
        return `<div class="vstat"><strong>${esc(t.nazev)}</strong><span>z pole ${m(fg)}/${fg.length}${fg.length ? ` (${Math.round((m(fg) / fg.length) * 100)} %)` : ""}</span>${ft.length ? `<span>TH ${m(ft)}/${ft.length}</span>` : ""}</div>`;
      };
      const vyber = () => shots.filter((a) =>
        (!f.hrac || (f.hrac.startsWith("tym:") ? a.tym === f.hrac.slice(4) : a.hrac === f.hrac)) &&
        (!f.vysl || a.stav === f.vysl) &&
        (!f.typ || (f.typ === "TH" ? isFT(a) : !isFT(a) && (a.body || 2) === Number(f.typ))) &&
        (!f.q || ctvrtinaOf(qs, a) === Number(f.q)));
      const seg = (key, opts) => `<div class="seg reel-seg">${opts.map(([v, l]) => `<button data-k="${key}" data-v="${v}" class="${f[key] === v ? "on" : ""}">${l}</button>`).join("")}</div>`;
      const playerOpts = () => [g.domaci, g.hoste].map((t) => {
        const ps = shooters.filter((h) => shots.find((a) => a.hrac === h).tym === t.id)
          .sort((x, y) => Number(people.get(x)?.cislo || 99) - Number(people.get(y)?.cislo || 99));
        const n = (h) => shots.filter((a) => a.hrac === h).length;
        return ps.length ? `<optgroup label="${esc(t.nazev)}"><option value="tym:${t.id}" ${f.hrac === "tym:" + t.id ? "selected" : ""}>Celý tým ${esc(t.nazev)}</option>${ps.map((h) => `<option value="${esc(h)}" ${f.hrac === h ? "selected" : ""}>${esc(people.get(h)?.cislo || "")} ${esc(people.get(h)?.jmeno || h)} (${n(h)} ${n(h) === 1 ? "střela" : n(h) < 5 ? "střely" : "střel"})</option>`).join("")}</optgroup>` : "";
      }).join("");
      // časová osa: čtvrtiny + tečky vybraných střel (jen pro jedno video)
      const osa = (rows) => {
        if (vids.length !== 1) return "";
        const dur = Math.max(P.duration() || 0, ...list.map((a) => a.t + 5));
        const pct = (t) => `${Math.min(100, (t / dur) * 100).toFixed(2)}%`;
        const hranice = qs.map((m, i) => `<span class="osa-q" style="left:${pct(m.t)}">${m.body >= 5 ? "P" : m.body || i + 1}</span>`).join("");
        const tecky = rows.map((a) => `<button class="osa-d ${a.stav === "dano" ? "d" : "n"} ${a.tym === g.domaci.id ? "h" : "a"}" style="left:${pct(a.t)}" data-a="${list.indexOf(a)}" title="${fmtSec(a.t)}"></button>`).join("");
        return `<div class="osa" aria-label="Časová osa zápasu">${hranice}${tecky}</div>
          <div class="osa-leg muted small"><span><i class="h"></i>${esc(g.domaci.nazev)}</span><span><i class="a"></i>${esc(g.hoste.nazev)}</span>${qs.length ? "" : "<span>čtvrtiny zatím neoznačené</span>"}</div>`;
      };
      const reelBar = () => {
        const el = host.querySelector("#reel");
        if (!el) return;
        if (!reel) { el.innerHTML = ""; return; }
        const a = reel.items[reel.i];
        el.innerHTML = `<div class="reel-bar"><span><b>Sestřih ${reel.i + 1}/${reel.items.length}</b> · ${pname(a) || "neurčeno"} · ${a.stav === "dano" ? "koš" : "nedáno"} ${typTxt(a)} · ${fmtSec(a.t)}</span>
          <span><button data-r="prev" ${reel.i ? "" : "disabled"}>⏮</button><button data-r="next">⏭</button><button data-r="stop">⏹</button></span></div>`;
        el.querySelectorAll("[data-r]").forEach((b) => b.onclick = () => (b.dataset.r === "stop" ? stopReel() : krok(b.dataset.r === "next" ? 1 : -1)));
      };
      const hrajReel = () => {
        const a = reel.items[reel.i];
        reel.konec = a.t + 2.5;
        seekTo(a.v || 0, a.t - 4);
        reelBar();
      };
      const krok = (d) => {
        if (!reel) return;
        reel.i += d;
        if (reel.i < 0) reel.i = 0;
        if (reel.i >= reel.items.length) return stopReel(true);
        hrajReel();
      };
      const stopReel = (pause) => {
        if (reel) clearInterval(reel.timer);
        if (pause) P.pause();
        reel = null; reelBar();
      };
      const startReel = () => {
        const items = vyber().slice().sort((x, y) => (x.v || 0) - (y.v || 0) || x.t - y.t);
        if (!items.length) return;
        stopReel();
        reel = { items, i: 0, konec: 0 };
        reel.timer = setInterval(() => {
          if (!document.body.contains(host) || document.getElementById("video")?.classList.contains("reviewing")) return stopReel();
          if (reel && P.time() >= reel.konec && P.part() === (reel.items[reel.i].v || 0)) krok(1);
        }, 250);
        hrajReel();
      };
      const popisek = (a) => {
        const p = a.hrac && people.get(a.hrac);
        const who = p ? `<b>#${esc(p.cislo)}</b> ${esc(p.jmeno)}` : esc(teamOf(a.tym)?.nazev || "neurčeno");
        return `${who} · ${a.stav === "dano" ? "koš" : "nedáno"} ${typTxt(a)}`;
      };
      const pvSync = (rows) => {
        if (!P.pv) return;
        Object.assign(P.pv, {
          rows, home: g.domaci.id, qs, label: popisek,
          reel: () => reel, krok, stopReel: () => stopReel(), idx: (a) => list.indexOf(a), byIdx: (i) => list[i],
        });
        P.pv.redraw();
      };
      const draw = () => {
        const rows = vyber();
        pvSync(rows);
        const pts = rows.filter((a) => a.stav === "dano").reduce((x, a) => x + (a.body || (isFT(a) ? 1 : 2)), 0);
        host.querySelector("#osa").innerHTML = NOVY_PREHRAVAC ? "" : osa(rows);
        const sel = host.querySelector("#reel-hrac"); sel.value = f.hrac; host.querySelector(".reel-hrac").classList.toggle("on", !!f.hrac);
        const kdo = !f.hrac ? "" : f.hrac.startsWith("tym:") ? esc(teamOf(f.hrac.slice(4))?.nazev || "") : `<b>${esc(people.get(f.hrac)?.cislo || "")}</b> ${esc(people.get(f.hrac)?.jmeno || f.hrac)}`;
        host.querySelector("#reel-kdo").innerHTML = f.hrac ? `<div class="reel-kdo"><span>Vybráno: ${kdo}</span><button data-zrus>✕ Všichni</button></div>` : "";
        const zr = host.querySelector("[data-zrus]"); if (zr) zr.onclick = () => { f.hrac = ""; stopReel(); draw(); };
        host.querySelector("#reel-go").textContent = rows.length ? `▶ Přehrát sestřih (${rows.length})` : "Nic nevybráno";
        host.querySelector("#reel-go").disabled = !rows.length;
        host.querySelector("#reel-info").textContent = rows.length ? `${rows.length} ${rows.length === 1 ? "střela" : rows.length < 5 ? "střely" : "střel"}${pts ? `, ${pts} b.` : ""} · ~${Math.round((rows.length * 6.5) / 60) || 1} min` : "";
        let lastQ = -1;
        // krátký seznam celý, dlouhý jen prvních 5 + rozbalit
        const MALO = BETA && matchMedia("(min-width: 900px)").matches ? Infinity : 8, UKAZ = 5, sbalit = rows.length > MALO && !rozbaleno;
        const toggle = rows.length > MALO ? `<li class="sb-toggle"><button data-sb>${rozbaleno ? "Sbalit seznam ▴" : `Zobrazit všech ${rows.length} ▾`}</button></li>` : "";
        host.querySelector("#shots").innerHTML = rows.length ? (sbalit ? rows.slice(0, UKAZ) : rows).map((a) => {
          const q = qs.length ? ctvrtinaOf(qs, a) : -1;
          const head = q !== lastQ && q > 0 ? `<li class="q-head">${qTxt(q)}</li>` : "";
          lastQ = q;
          return `${head}<li>${NOVY_PREHRAVAC ? `<button class="sh-b" data-sh="${list.indexOf(a)}" aria-label="Sdílet tuhle akci" title="Sdílet odkaz na akci"><svg viewBox="0 0 24 24"><path d="M14 4h6v6h-2V7.4l-7.3 7.3-1.4-1.4L16.6 6H14zM5 6h6v2H6v10h10v-5h2v7H4V6z"/></svg></button>` : ""}<button data-a="${list.indexOf(a)}"><span class="t">${fmtSec(a.t)}</span>
          <span><span class="${a.stav === "dano" ? "made" : "miss"}">${a.stav === "dano" ? "●" : "○"}</span> ${pname(a) || "<span class='muted'>neurčeno</span>"}<br>
          <span class="who">${a.stav === "dano" ? "koš" : "nedáno"} · ${typTxt(a)}${vids.length > 1 ? ` · ${esc(vids[a.v]?.nazev || `část ${(a.v || 0) + 1}`)}` : ""}</span></span></button></li>`;
        }).join("") + toggle : `<li class="empty small">Nic tu není.</li>`;
        const sb = host.querySelector("[data-sb]"); if (sb) sb.onclick = () => {
          rozbaleno = !rozbaleno; draw();
          if (BETA && !rozbaleno) { const sh = host.querySelector("#shots"); if (sh.getBoundingClientRect().top < 0) sh.scrollIntoView({ block: "start" }); }
        };
        host.querySelectorAll("[data-k]").forEach((b) => b.classList.toggle("on", f[b.dataset.k] === b.dataset.v));
      };
      host.innerHTML = `${BETA ? "" : `<h2 class="section">Střely z videa</h2>`}<div class="card ${BETA ? "b-shots" : ""}">${BETA ? `<div class="b-cardh pad b-shots-h"><span>Střely z videa</span></div>` : ""}
        ${shots.length ? `<div class="pad vstats">${teamLine(g.domaci)}${teamLine(g.hoste)}</div>
        ${NOVY_PREHRAVAC ? `<div class="pad pv-f">
          <label class="reel-hrac"><select id="reel-hrac" aria-label="Hráč"><option value="">Všichni hráči</option>${playerOpts()}</select></label>
          <select data-k="vysl" aria-label="Výsledek"><option value="dano">Dané koše</option><option value="nedano">Nedané</option><option value="">Dané i nedané</option></select>
          <select data-k="typ" aria-label="Typ střely"><option value="">Všechny typy</option><option value="2">Za 2</option><option value="3">Za 3</option><option value="TH">Trestné hody</option></select>
          ${qs.length ? `<select data-k="q" aria-label="Čtvrtina"><option value="">Celý zápas</option>${[...new Set(qs.map((m, i) => m.body || i + 1))].map((n) => `<option value="${n}">${n >= 5 ? "Prodloužení" : `${n}. čtvrtina`}</option>`).join("")}</select>` : ""}
          <div id="reel-kdo" hidden></div>
          <div class="reel-go"><button class="btn primary" id="reel-go"></button><span class="muted small" id="reel-info"></span></div>
          <div id="reel" hidden></div><div id="osa" hidden></div>
        </div>` : `<div class="pad reel-f">
          <label class="reel-hrac ${BETA ? "b-frow" : ""}"><span>${BETA ? "Hráč" : "Čí střely"}</span>
            <select id="reel-hrac"><option value="">${BETA ? "Všichni hráči" : "Všichni hráči (oba týmy)"}</option>${playerOpts()}</select></label>
          <div id="reel-kdo"></div>
          ${BETA ? `<div class="b-frow"><span>Střely</span>${seg("vysl", [["dano", "Dané"], ["nedano", "Nedané"], ["", "Vše"]])}</div>` : seg("vysl", [["dano", "Koše"], ["nedano", "Nedané"], ["", "Vše"]])}
          ${BETA ? `<div class="b-frow"><span>Typ</span>${seg("typ", [["", "Vše"], ["2", "Za 2"], ["3", "Za 3"], ["TH", "TH"]])}</div>` : seg("typ", [["", "Vše"], ["2", "Za 2"], ["3", "Trojky"], ["TH", "TH"]])}
          ${qs.length ? (BETA ? `<div class="b-frow"><span>Čtvrtina</span>${seg("q", [["", "Vše"], ...[...new Set(qs.map((m, i) => m.body || i + 1))].map((n) => [String(n), n >= 5 ? "P" : `${n}.`])])}</div>` : seg("q", [["", "Vše"], ...[...new Set(qs.map((m, i) => m.body || i + 1))].map((n) => [String(n), n >= 5 ? "Prodl." : `${n}. Q`])])) : ""}
          <div class="reel-go"><button class="btn primary" id="reel-go"></button><span class="muted small" id="reel-info"></span></div>
          <div id="reel"></div>
          <div id="osa"></div>
        </div>`}
        <ul class="events shots-list" id="shots"></ul>` : `<p class="pad muted" style="margin:0">${!editor() ? "Střely z videa se teprve připravují." : waiting ? `AI našla ${waiting} ${waiting === 1 ? "možnou akci" : waiting < 5 ? "možné akce" : "možných akcí"} u košů. Projdi je a ke každé klikni, kdo střílel – trvá to pár minut.` : "Zatím žádné potvrzené střely."}</p>`}
        ${editor() ? `<div class="pad"><button class="btn ${waiting ? "primary" : ""}" id="review">${waiting ? `Potvrdit akce (${waiting} čeká)` : "Upravit akce"}</button></div>` : ""}</div>`;
      if (shots.length) {
        draw();
        host.querySelectorAll("[data-k]").forEach((b) => {
          if (b.tagName === "SELECT") { b.value = f[b.dataset.k]; b.onchange = () => { f[b.dataset.k] = b.value; rozbaleno = false; stopReel(); draw(); }; }
          else b.onclick = () => { f[b.dataset.k] = b.dataset.v; if (BETA) rozbaleno = false; stopReel(); draw(); };
        });
        host.querySelector("#reel-hrac").onchange = (e) => { f.hrac = e.target.value; if (BETA) rozbaleno = false; stopReel(); draw(); };
        host.querySelector("#reel-go").onclick = startReel;
        const jdi = (ev) => { const b = ev.target.closest("[data-a]"); if (b) { stopReel(); const a = list[Number(b.dataset.a)]; seekTo(a.v || 0, a.t - 4); } };
        host.querySelector("#shots").onclick = async (ev) => {
          const sh = ev.target.closest("[data-sh]");
          if (!sh) return jdi(ev);
          const a = list[Number(sh.dataset.sh)];
          const url = `${location.origin}${location.pathname}#/zapas/${g.id}/t${a.v || 0}-${a.t}`;
          const text = `${g.domaci.nazev} – ${g.hoste.nazev}: ${popisek(a).replace(/<[^>]+>/g, "")} (${fmtSec(a.t)})`;
          try {
            if (navigator.share) await navigator.share({ title: "Palubovka", text, url });
            else { await navigator.clipboard.writeText(url); sh.classList.add("ok"); setTimeout(() => sh.classList.remove("ok"), 1500); }
          } catch (_) { /* zrušeno */ }
        };
        host.querySelector("#osa").onclick = jdi;
        const pv = document.querySelector("#pw video");
        if (pv && !pv.duration) pv.addEventListener("loadedmetadata", draw, { once: true });
        if (f.hrac) host.querySelector("#reel-go").scrollIntoView({ block: "center" });
      }
      const rb = host.querySelector("#review"); if (rb) rb.onclick = () => { stopReel(); review(); };
    };

    // ---- potvrzování: přeskakuje mezi akcemi, u každé klik na výsledek a hráče ----
    const review = () => {
      const base = ((saved && saved.akce) || []).map((a) => ({ ...a }));
      let list;
      // koncept platí jen pro tutéž verzi akcí a videa – po novém zpracování se zahodí
      const sig = `${vids[0]?.url || ""}|${saved?.upraveno || ""}|${base.length}`;
      try {
        const d = JSON.parse(localStorage.getItem(LS_DRAFT(g.id)));
        list = d && d.sig === sig && Array.isArray(d.list) ? d.list : base;
      } catch (_) { list = base; }
      const mine = [g.domaci.id, g.hoste.id].includes(myTeam()) ? myTeam() : g.domaci.id;
      // chvíle, které AI kontrola vyřadila („asi nic“), se přeskakují, dokud je člověk nechce projít
      let showNic = false;
      const todo = (a) => !a.stav && (showNic || a.ai !== "nic");
      // fronta: když něco čeká, ukazují se jen akce, které na začátku čekaly (i po ohodnocení
      // zůstanou ve frontě, aby šly opravit); ostatní až po přepnutí na „všechny“
      let fronta = list.some(todo) ? new Set(list.filter(todo)) : null;
      const vidim = () => (fronta ? list.filter((x) => fronta.has(x)) : list);
      let cur = Math.max(0, list.findIndex(todo)), team = list[cur]?.tym || mine, stopAt = null;
      let last = null, flash = false;
      const descr = (a) => {
        if (a.stav === "neni") return "není střela";
        if (a.stav === "q") return `začátek – ${qTxt(a.body || 1)}`;
        const p = a.hrac && people.get(a.hrac);
        const who = p ? `${p.cislo} ${p.jmeno}` : `${teamOf(a.tym)?.nazev || ""} (hráč neurčen)`;
        return `${a.stav === "dano" ? "Koš" : "Nedáno"} · ${typTxt(a)} · ${who}`;
      };
      const timer = setInterval(() => {
        if (!document.body.contains(host)) return clearInterval(timer);
        if (stopAt !== null && P.time() >= stopAt) { stopAt = null; P.pause(); }
      }, 200);
      const save = () => localStorage.setItem(LS_DRAFT(g.id), JSON.stringify({ sig, list }));
      const play = () => { const a = list[cur]; if (!a) return; stopAt = a.t + 2.5; seekTo(a.v || 0, a.t - 4); };
      // tým podle koše: na jeden koš útočí (v daném poločase) jeden tým – vezme se tým
      // nejbližší potvrzené střely na stejný koš
      const autoTeam = () => {
        const a = list[cur];
        if (!a) return;
        if (a.tym) { team = a.tym; return; }
        if (!a.kos) return;
        let best = null;
        for (const x of list) {
          if (x === a || x.kos !== a.kos || !x.tym || !x.stav || x.stav === "neni" || (x.v || 0) !== (a.v || 0)) continue;
          if (!best || Math.abs(x.t - a.t) < Math.abs(best.t - a.t)) best = x;
        }
        if (best) team = best.tym;
      };
      const next = () => {
        last = cur; flash = true;
        const vv = vidim(), pos = vv.indexOf(list[cur]);
        const n = vv.find((a, i) => i > pos && todo(a)) || vv.find(todo);
        if (!n) { draw(); return; } // vše ve frontě hotovo
        cur = list.indexOf(n);
        autoTeam(); draw(); play();
      };
      const officialPts = (pid) => people.get(pid)?.body ?? 0;
      const videoPts = (pid) => list.filter((a) => a.hrac === pid && a.stav === "dano").reduce((s, a) => s + (a.body || 2), 0);

      const draw = () => {
        const a = list[cur];
        const done = list.filter((x) => x.stav).length;
        const nic = list.filter((x) => !x.stav && x.ai === "nic").length, zbyva = list.filter(todo).length;
        const roster = (bx ? bx.hraci : []).filter((p) => p.tym === team).sort((x, y) => Number(x.cislo) - Number(y.cislo));
        const pts = a ? (a.body || (a.typ === "TH" ? 1 : 2)) : 2;
        const la = last !== null ? list[last] : null;
        const vv = vidim(), pos = Math.max(0, vv.indexOf(a)), ceka = vv.filter(todo).length;
        const susAll = podezrele(list), sus = new Map([...susAll].filter(([i]) => !fronta || fronta.has(list[i])));
        const dalsiSus = [...sus.keys()].find((i) => i > cur) ?? [...sus.keys()][0];
        const vsechnyCeka = list.filter((x) => !x.stav && x.ai !== "nic").length;
        host.innerHTML = `<h2 class="section">Potvrzení akcí</h2><div class="card pad review">
          <div class="rv-dots ${vv.length <= 60 ? "num" : ""}" aria-label="Přehled akcí">${vv.map((x) => [x, list.indexOf(x)]).map(([x, i], k) => `<button data-i="${i}" class="${x.stav === "dano" ? "d" : x.stav === "nedano" ? "n" : x.stav === "neni" ? "x" : x.stav === "q" ? "q" : x.ai === "nic" ? "z" : "w"} ${i === cur ? "cur" : ""} ${sus.has(i) ? "sus" : ""}" title="${fmtSec(x.t)}${x.stav ? " – " + esc(descr(x)) : " – čeká"}">${vv.length <= 60 ? k + 1 : ""}</button>`).join("")}</div>
          <div class="rv-prog">
            <div class="rv-bar"><i style="width:${vv.length ? Math.round(((vv.length - ceka) / vv.length) * 100) : 0}%"></i></div>
            <div class="rv-mode"><span>${fronta ? "Neprošlé" : "Všechny akce"}: hotovo <b>${vv.length - ceka} z ${vv.length}</b>${ceka ? ` · zbývá <b>${ceka}</b>` : ""}</span>
              ${fronta ? `<button data-mode="vse">Zobrazit všechny</button>` : vsechnyCeka ? `<button data-mode="fronta">Jen neprošlé (${vsechnyCeka})</button>` : ""}</div>
            <div class="rv-leg"><span><i class="w"></i>čeká</span><span><i class="d"></i>koš</span><span><i class="n"></i>nedáno</span><span><i class="x"></i>není střela</span></div>
          </div>
          ${fronta && !ceka ? `<div class="rv-hotovo">✓ Všech ${vv.length} hotovo. Teď dej <b>Uložit na web</b> dole. Opravit cokoli staršího jde přes „Zobrazit všechny“.</div>` : ""}
          ${la && la.stav ? `<div class="rv-last ${flash ? "flash" : ""}" role="status"><span>✓ Uloženo: č. ${vv.indexOf(la) + 1} (${fmtSec(la.t)}) – ${esc(descr(la))}</span><button data-fix>Opravit</button></div>` : ""}
          ${a ? `<div class="rv-head">
            <button class="rv-nav" data-go="-1" ${pos === 0 ? "disabled" : ""}>‹</button>
            <div><strong>Č. ${pos + 1} z ${vv.length}</strong> · ${fmtSec(a.t)}${vids.length > 1 ? ` · ${esc(vids[a.v || 0]?.nazev || "")}` : ""}
              <span class="rv-chip ${a.stav ? "ok" : ""}">${a.stav ? "hotovo" : "čeká"}</span><br>
              <span class="muted small">${a.stav ? `<b class="rv-done">✓ ${esc(descr(a))}</b>` : a.ai ? `AI: ${a.ai === "dano" ? "asi koš" : a.ai === "nedano" ? "asi nedáno" : a.ai === "kandidat" ? "míč u koše" : a.ai === "nic" ? "asi nic (vyřazeno)" : "nejisté"}${a.typ === "TH" ? " · trestný hod" : ""}` : "přidáno ručně"}</span></div>
            <button class="rv-nav" data-go="1" ${pos >= vv.length - 1 ? "disabled" : ""}>›</button></div>
          ${a.stav === "q" ? `<p class="rv-qinfo">⏱ Značka: ${esc(descr(a))}. Podle značek se střely řadí do čtvrtin a dá se z nich pouštět sestřih.</p>
          <div class="rv-row"><button class="btn" data-delq>Smazat značku</button></div>` : `
          ${sus.has(cur) ? `<p class="rv-sus-why">⚠ ${esc(sus.get(cur))}</p>` : ""}
          <div class="rv-row three">
            <button class="rv-st ${a.stav === "dano" ? "on ok" : ""}" data-s="dano">✓ Koš</button>
            <button class="rv-st ${a.stav === "nedano" ? "on ko" : ""}" data-s="nedano">✗ Nedáno</button>
            <button class="rv-st ${a.stav === "neni" ? "on" : ""}" data-s="neni">Není střela</button></div>
          <div class="rv-row seg">${[g.domaci, g.hoste].map((t) => `<button data-t="${t.id}" class="${team === t.id ? "on" : ""}">${esc(t.nazev)}</button>`).join("")}</div>
          <div class="rv-row three">${[[1, "TH (1)"], [2, "Za 2"], [3, "Trojka"]].map(([n, l]) => `<button class="rv-pts ${pts === n ? "on" : ""}" data-b="${n}">${l}</button>`).join("")}</div>
          <p class="muted small" style="margin:10px 0 6px">Kdo střílel? <span class="muted">(u každého body z videa / oficiálně)</span></p>
          ${(() => {
            const n = {};
            for (const x of list) if (x.tym === team && x.hrac && x.stav && x.stav !== "neni") n[x.hrac] = (n[x.hrac] || 0) + 1;
            const top = Object.entries(n).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([id]) => roster.find((p) => p.hrac_id === id)).filter(Boolean);
            return top.length ? `<div class="rv-top"><span class="muted small">Nejčastěji:</span>${top.map((p) => `<button data-h="${p.hrac_id}" class="${a.hrac === p.hrac_id ? "on" : ""}"><b>${esc(p.cislo)}</b> ${esc(p.jmeno.split(" ").slice(-1)[0])}</button>`).join("")}</div>` : "";
          })()}
          <div class="rv-players">${roster.map((p) => {
            const vp = videoPts(p.hrac_id), op = officialPts(p.hrac_id);
            return `<button data-h="${p.hrac_id}" class="${a.hrac === p.hrac_id ? "on" : ""}"><b>${esc(p.cislo)}</b> ${esc(p.jmeno.split(" ").slice(-1)[0])}<small class="${vp > op ? "over" : vp === op && op ? "full" : ""}">${vp}/${op}</small></button>`;
          }).join("")}<button data-h="" class="${a.stav && !a.hrac && a.tym === team ? "on" : ""}"><b>?</b> nevím</button></div>`}` : `<p class="muted">Žádné akce.</p>`}
          ${sus.size ? `<div class="rv-sus"><span>⚠ ${sus.size} ${sus.size === 1 ? "akce asi nesedí" : sus.size < 5 ? "akce asi nesedí" : "akcí asi nesedí"}</span><button data-sus="${dalsiSus}">Projít další ›</button></div>` : ""}
          ${nic ? `<div class="rv-nic"><span>AI kontrola vyřadila ${nic} ${nic === 1 ? "chvíli" : nic < 5 ? "chvíle" : "chvil"} jako „asi nic“ – ${showNic ? "procházíš je také" : "přeskakují se"}.</span><button data-nic>${showNic ? "Přeskakovat" : "Projít i ty"}</button></div>` : ""}
          <div class="rv-row"><button class="btn" id="rv-replay">↺ Přehrát znovu</button><button class="btn" id="rv-add">＋ Akce v aktuálním čase</button></div>
          <div class="rv-row"><button class="btn" id="rv-q">⏱ Tady začíná čtvrtina</button><span class="muted small">pusť video na rozskok / první míč čtvrtiny a klikni</span></div>
          ${done ? kontrolaHtml(list).replace("<details", !zbyva ? "<details open" : "<details") : ""}
          <div class="rv-row"><button class="btn primary" id="rv-send">Uložit na web</button><button class="btn" id="rv-close">Zavřít</button></div>
          <p class="muted small kbd-hint" style="margin:4px 0 0">Klávesy: <kbd>K</kbd> koš · <kbd>N</kbd> nedáno · <kbd>X</kbd> není střela · číslo dresu = hráč (<kbd>Enter</kbd> hned) · <kbd>?</kbd> nevím · <kbd>S</kbd> druhý tým · <kbd>T</kbd>/<kbd>D</kbd>/<kbd>Y</kbd> TH/za 2/trojka · <kbd>←</kbd><kbd>→</kbd> akce · <kbd>R</kbd> znovu · <kbd>Esc</kbd> zavřít</p>
          <p class="muted small" style="margin:8px 0 0">Rozpracované se ukládá v tomto zařízení. „Uložit na web“ otevře GitHub – stačí tam kliknout na Create (Submit new issue).</p>
        </div>`;
        flash = false;
        bind();
        markTyped();
      };
      const bind = () => {
        const a = list[cur];
        const nb = host.querySelector("[data-nic]"); if (nb) nb.onclick = () => {
          showNic = !showNic;
          if (fronta) list.forEach((x) => { if (!x.stav && x.ai === "nic") showNic ? fronta.add(x) : fronta.delete(x); });
          if (!fronta && list.some(todo)) fronta = new Set(list.filter(todo));
          if (fronta && !fronta.has(list[cur])) cur = list.indexOf(vidim().find(todo) || vidim()[0]);
          if (showNic && !todo(list[cur])) { const n = vidim().find(todo); if (n) cur = list.indexOf(n); }
          draw(); play();
        };
        const fx = host.querySelector("[data-fix]"); if (fx) fx.onclick = () => { cur = last; draw(); play(); };
        host.querySelectorAll(".rv-dots [data-i], [data-sus]").forEach((b) => b.onclick = () => { cur = Number(b.dataset.i ?? b.dataset.sus); autoTeam(); draw(); play(); });
        host.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => {
          const vv = vidim(), pos = vv.indexOf(list[cur]), n = vv[Math.min(Math.max(0, pos + Number(b.dataset.go)), vv.length - 1)];
          if (n) cur = list.indexOf(n); autoTeam(); draw(); play();
        });
        host.querySelectorAll("[data-mode]").forEach((b) => b.onclick = () => {
          fronta = b.dataset.mode === "fronta" ? new Set(list.filter(todo)) : null;
          if (fronta && !fronta.has(list[cur])) cur = list.indexOf(vidim()[0]);
          autoTeam(); draw(); play();
        });
        host.querySelectorAll("[data-t]").forEach((b) => b.onclick = () => { team = b.dataset.t; draw(); });
        host.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => {
          a.stav = b.dataset.s; save();
          if (a.stav === "neni") { delete a.hrac; delete a.tym; save(); return next(); }
          if (a.tym && (a.hrac || a.hrac === null)) return next();
          draw();
        });
        host.querySelectorAll("[data-b]").forEach((b) => b.onclick = () => { a.body = Number(b.dataset.b); if (a.body === 1) a.typ = "TH"; else delete a.typ; save(); draw(); });
        host.querySelectorAll("[data-h]").forEach((b) => b.onclick = () => {
          a.hrac = b.dataset.h || null; a.tym = team; a.body = a.body || (a.typ === "TH" ? 1 : 2);
          if (!a.stav || a.stav === "neni") a.stav = "dano";
          save(); next();
        });
        const rp = host.querySelector("#rv-replay"); if (rp) rp.onclick = play;
        host.querySelector("#rv-add").onclick = () => {
          const t = Math.round(P.time() * 10) / 10, v = P.part();
          const n = { t, v, tym: team };
          list.push(n); if (fronta) fronta.add(n);
          list.sort((x, y) => (x.v || 0) - (y.v || 0) || x.t - y.t);
          cur = list.indexOf(n); save(); draw();
        };
        const prenumeruj = () => { ctvrtiny(list).forEach((m, i) => { m.body = Math.min(5, i + 1); }); };
        host.querySelector("#rv-q").onclick = () => {
          const t = Math.round(P.time() * 10) / 10, v = P.part();
          const m = { t, v, stav: "q" };
          list.push(m); if (fronta) fronta.add(m);
          list.sort((x, y) => (x.v || 0) - (y.v || 0) || x.t - y.t);
          prenumeruj(); cur = list.indexOf(m); save(); draw();
        };
        const dq = host.querySelector("[data-delq]");
        if (dq) dq.onclick = () => { if (fronta) fronta.delete(list[cur]); list.splice(cur, 1); prenumeruj(); cur = Math.max(0, list.indexOf(vidim()[0] || list[0])); save(); draw(); };
        host.querySelector("#rv-close").onclick = () => { clearInterval(timer); document.getElementById("video").classList.remove("reviewing"); summary(); };
        host.querySelector("#rv-send").onclick = () => send(list);
      };
      // klávesové zkratky (hlavně pro počítač); číslo dresu se píše číslicemi
      // Hledá se jen v právě otevřeném týmu. Jednoznačné číslo se vybere hned,
      // jinak se 500 ms čeká na další číslici; výběr jde přes click() jako myší.
      let typed = "", typedT = null;
      const rosterNow = () => (bx ? bx.hraci : []).filter((x) => x.tym === team && x.cislo);
      const typedBox = () => {
        let el = document.getElementById("rv-typed");
        if (!el) { el = document.createElement("div"); el.id = "rv-typed"; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite"); document.body.appendChild(el); }
        return el;
      };
      // zvýraznění tlačítek a ukazatel „#1_“; volá se i po každém překreslení panelu
      const markTyped = () => {
        const ro = rosterNow(), exact = typed && ro.find((x) => x.cislo === typed);
        host.querySelectorAll("[data-h]").forEach((b) => {
          const p = b.dataset.h && ro.find((x) => x.hrac_id === b.dataset.h);
          b.classList.toggle("typed", !!(exact && p === exact));
          b.classList.toggle("typed-maybe", !!(typed && p && p !== exact && p.cislo.startsWith(typed)));
        });
        const el = document.getElementById("rv-typed") || (typed ? typedBox() : null);
        if (!el) return;
        el.classList.remove("bad");
        el.textContent = typed ? `#${typed}_` : "";
        el.classList.toggle("show", !!typed);
      };
      const typedReset = () => { clearTimeout(typedT); typed = ""; markTyped(); };
      const typedBad = (num) => {
        clearTimeout(typedT); typed = ""; markTyped();
        const el = typedBox(); el.textContent = `#${num} – nikdo`; el.classList.add("show", "bad");
        clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show", "bad"), 1100);
        const grid = host.querySelector(".rv-players");
        if (grid) { grid.classList.remove("typed-bad"); void grid.offsetWidth; grid.classList.add("typed-bad"); }
      };
      const pick = () => {
        const num = typed; if (!num) return;
        const p = rosterNow().find((x) => x.cislo === num);
        if (!p) return typedBad(num);
        typedReset();
        const b = host.querySelector(`.rv-players [data-h="${p.hrac_id}"]`); if (b) b.click();
      };
      const typeDigit = (d) => {
        const num = typed + d, ro = rosterNow();
        const exact = ro.find((x) => x.cislo === num), longer = ro.some((x) => x.cislo !== num && x.cislo.startsWith(num));
        if (!exact && !longer) return typedBad(num);
        typed = num; clearTimeout(typedT); markTyped();
        if (exact && !longer) return pick();
        typedT = setTimeout(pick, 500);
      };
      // kliknutí myší ruší rozepsané číslo (jinak by ho časovač použil už na další akci)
      host.addEventListener("click", (e) => { if (e.isTrusted && typed) typedReset(); }, true);
      const inText = (t) => t && t.closest && (t.closest("input, textarea, select") || t.isContentEditable);
      const onKey = (e) => {
        if (!document.body.contains(host) || !document.getElementById("video")?.classList.contains("reviewing")) { typedReset(); return document.removeEventListener("keydown", onKey); }
        if (e.ctrlKey || e.metaKey || e.altKey || inText(e.target)) return;
        const click = (sel) => { const b = host.querySelector(sel); if (b && !b.disabled) b.click(); e.preventDefault(); };
        if (/^\d$/.test(e.key) && host.querySelector(".rv-players")) { typeDigit(e.key); return e.preventDefault(); }
        if (e.key === "Enter" && typed) { clearTimeout(typedT); pick(); return e.preventDefault(); }
        if (typed && e.key !== "Shift") typedReset();
        const map = { k: '[data-s="dano"]', n: '[data-s="nedano"]', x: '[data-s="neni"]', arrowleft: '[data-go="-1"]', arrowright: '[data-go="1"]',
          r: "#rv-replay", " ": "#rv-replay", escape: "#rv-close", t: '[data-b="1"]', d: '[data-b="2"]', y: '[data-b="3"]', "?": '[data-h=""]', s: "[data-t]:not(.on)" };
        const sel = map[e.key.toLowerCase()];
        if (sel) click(sel);
      };
      if (window.__rvKey) document.removeEventListener("keydown", window.__rvKey);
      window.__rvKey = onKey;
      document.addEventListener("keydown", onKey);
      document.getElementById("video").classList.add("reviewing");
      autoTeam(); draw(); play();
    };

    // Odeslání: na worker (s PINem) – na webu je to hned, do data/akce.json to v pozadí zapíše
    // workflow „Uložit změny z webu“. Bez PINu nebo při chybě se dá použít původní GitHub issue.
    const send = async (list) => {
      const code = { dano: "d", nedano: "n", neni: "x", q: "q" };
      const lines = list.map((a) => [Number(a.t).toFixed(1), a.v || 0, code[a.stav] || "-", a.tym || "-", a.hrac || "-", a.body || "-", a.typ || "-", code[a.ai] || ({ nejiste: "q", kandidat: "k", nic: "z" })[a.ai] || "-", a.kos || "-"].join("_"));
      const body = `<!-- palubovka-akce -->\nZápas: ${g.id}\n\nAkce (čas_část_výsledek_tým_hráč_body_typ_ai_koš):\n${lines.join("\n")}\n`;
      const api = (state.config.video_api || "").replace(/\/$/, ""), pin = localStorage.getItem("nahravani-pin") || "";
      const btn = host.querySelector("#rv-send");
      if (api && pin) {
        if (btn) { btn.disabled = true; btn.textContent = "Ukládám…"; }
        try {
          const r = await fetch(api + "/api/akce", { method: "POST", headers: { "x-pin": pin, "content-type": "application/json" }, body: JSON.stringify({ zapas: g.id, body, akce: list }) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.chyba || `chyba ${r.status}`);
          state.akce[g.id] = ziveEntry(state.akce[g.id], { akce: list.map((a) => ({ ...a })), cas: j.cas });
          if (btn) { btn.textContent = "✓ Uloženo na web"; setTimeout(() => { btn.disabled = false; btn.textContent = "Uložit na web"; }, 2500); }
          return;
        } catch (e) {
          if (btn) { btn.disabled = false; btn.textContent = "Uložit na web"; }
          if (!confirm(`Uložení se nepovedlo (${e.message}). Zkusit to přes GitHub jako dřív?`)) return;
        }
      }
      const repo = state.config.github_repo || "";
      const title = `Akce: ${g.domaci.nazev} – ${g.hoste.nazev} (${fmtShort(g.datum)})`;
      let url = `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
      if (url.length > 7500) {
        try { await navigator.clipboard.writeText(body); } catch (_) { /* nepovolená schránka */ }
        url = `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent("Sem vlož obsah ze schránky (Ctrl+V / podržet → Vložit) a odešli.")}`;
        alert("Akcí je hodně, zkopíroval jsem je do schránky. Na GitHubu je vlož do textu a odešli.");
      }
      window.open(url, "_blank", "noopener");
    };

    if (saved && saved.akce && saved.akce.length) summary();
    else if (editor()) host.innerHTML = `<div class="pad"><button class="btn" id="review">＋ Značit střely ručně</button></div>`, host.querySelector("#review").onclick = review;
  }

  function footer() {
    const upd = state.liga.aktualizovano ? new Date(state.liga.aktualizovano) : null;
    return `<p class="footer">Data: Česká basketbalová federace (cz.basketball)${upd ? ` · aktualizováno ${upd.toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}</p>`;
  }


  // ---------- nahrávání videa (Cloudflare Worker + R2, viz worker/) ----------
  function pageUpload(gid) {
    const pm = /^pin-(\w+)$/.exec(gid || "");
    if (pm) { localStorage.setItem("nahravani-pin", pm[1]); history.replaceState(null, "", "#/nahrat"); gid = undefined; }
    const api = (state.config.video_api || "").replace(/\/$/, "");
    const mine = myTeam();
    const games = state.liga.zapasy.filter((g) => [g.domaci.id, g.hoste.id].includes(mine) && g.datum <= todayStr())
      .sort((a, b) => b.datum.localeCompare(a.datum));
    if (!api) {
      app.innerHTML = `<h2 class="section">Nahrát video</h2><p class="empty">Nahrávání ještě není zapnuté (chybí <code>video_api</code> v config.json).</p>`;
      return;
    }
    const sel = games.find((g) => g.id === gid) || games[0];
    const fmtB = (n) => n > 1e9 ? (n / 1e9).toFixed(2).replace(".", ",") + " GB" : Math.round(n / 1e6) + " MB";
    // čas natočení: z hlavičky videa (mvhd – Android i iPhone ho zapisují v UTC), jinak z názvu (PXL_20261215_184500)
    const zNazvu = (n) => { const m = /(20\d{2})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/.exec(n || ""); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null; };
    const mp4Info = async (f) => {
      const rd = async (o, n) => new DataView(await f.slice(o, Math.min(f.size, o + n)).arrayBuffer());
      const typ = (d, p) => String.fromCharCode(d.getUint8(p + 4), d.getUint8(p + 5), d.getUint8(p + 6), d.getUint8(p + 7));
      try {
        let off = 0, apple = false;
        for (let i = 0; i < 40 && off + 8 <= f.size; i++) {
          const h = await rd(off, 16);
          let size = h.getUint32(0);
          if (size === 1) size = Number(h.getBigUint64(8)); else if (size === 0) size = f.size - off;
          if (size < 8) break;
          if (typ(h, 0) === "ftyp") apple = typ(h, 4) === "qt  ";  // iPhone (QuickTime)
          if (typ(h, 0) === "moov") {
            const m = await rd(off, Math.min(size, 65536));
            for (let p = 8; p + 32 <= m.byteLength;) {
              const s2 = m.getUint32(p);
              if (typ(m, p) === "mvhd") {
                const v1 = m.getUint8(p + 8) === 1;
                const ct = v1 ? Number(m.getBigUint64(p + 12)) : m.getUint32(p + 12);
                const ts = m.getUint32(p + (v1 ? 28 : 20)), du = v1 ? Number(m.getBigUint64(p + 32)) : m.getUint32(p + 24);
                const delka = ts ? du / ts : null;
                // iPhone zapisuje začátek natáčení, Android konec (ukládá hlavičku až po zastavení)
                const t = (ct - 2082844800) * 1000 - (apple || !delka ? 0 : delka * 1000);
                return { od: t > Date.UTC(2020, 0, 1) ? t : null, delka };
              }
              if (s2 < 8) break;
              p += s2;
            }
            break;
          }
          off += size;
        }
      } catch {}
      return {};
    };
    const hhmm = (t) => new Date(t).toLocaleTimeString("cs", { hour: "2-digit", minute: "2-digit" });
    const datum = (t) => new Date(t).toLocaleDateString("cs", { day: "numeric", month: "numeric" });
    const podleCasu = (arr) => [...arr].sort((a, b) => (a.od ?? Infinity) - (b.od ?? Infinity) || a.name.localeCompare(b.name, "cs", { numeric: true }));
    const fmtT = (s) => s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${Math.max(1, Math.round(s))} s`;
    let files = [], busy = false, pin = localStorage.getItem("nahravani-pin") || "";
    const RESUME = "nahravani-rozpracovano";
    const fid = (f) => f.stara ? f.key : `${f.name}|${f.size}|${f.lastModified}`;
    const loadR = () => { try { return JSON.parse(localStorage.getItem(RESUME)) || {}; } catch { return {}; } };
    const saveR = (r) => localStorage.setItem(RESUME, JSON.stringify(r));

    app.innerHTML = `
      <h2 class="section">Nahrát video ze zápasu</h2>
      <div class="card pad up">
        <label class="up-l">Zápas
          <select id="up-g">${games.map((g) => `<option value="${g.id}" ${g === sel ? "selected" : ""}>${fmtShort(g.datum)} · ${esc(g.domaci.nazev)} – ${esc(g.hoste.nazev)}${videoFor(g.id) ? " (už má video)" : ""}</option>`).join("")}</select></label>
        <p id="up-pin-ok" class="muted small" ${pin ? "" : "hidden"}>${pm ? "PIN z odkazu uložen v tomto zařízení." : "PIN uložen v tomto zařízení."} <a href="#" id="up-pin-zmena">Změnit</a></p>
        <label class="up-l" id="up-pin-l" ${pin ? "hidden" : ""}>PIN týmu
          <input id="up-pin" type="password" inputmode="numeric" autocomplete="off" value="${esc(pin)}" placeholder="PIN pro nahrávání"></label>
        <label class="btn primary up-pick">Vybrat videa z telefonu<input id="up-f" type="file" accept="video/*" multiple hidden></label>
        <p class="muted small">Klidně víc částí najednou – stránka je sama seřadí podle času natočení a spojí v pořadí níže.
          U každé uvidíš, kdy byla natočená; šipkami jde pořadí upravit. Kvalita: originál z telefonu, nic nezmenšuj.</p>
        <p id="up-stare-info" class="muted small" hidden>K zápasu už jsou nahrané části z dřívějška (níže „už nahráno“).
          Přidej k nim nové, šipkami je seřaď podle času natočení a dej <b>Nahrát a zpracovat</b> – video se spojí znovu celé,
          už potvrzené akce zůstanou. Nechceš-li některou dřívější část použít, odeber ji ✕.</p>
        <ol id="up-list" class="up-list"></ol>
        <div id="up-sum" class="muted small"></div>
        <div id="up-misto" class="muted small"></div>
        <button id="up-go" class="btn primary" disabled>Nahrát a zpracovat</button>
        <div id="up-prog" class="up-prog" hidden><div class="bar"><i></i></div><p id="up-msg" class="small"></p></div>
        <div id="up-out"></div>
      </div>
      <div class="card pad muted small">
        <b>Jak to funguje:</b> video se nahraje do našeho úložiště, pak ho server spojí do jednoho záznamu,
        AI najde střelby na koš a u zápasu se objeví <b>„Potvrdit akce“</b> – tam už jen doklikáte, kdo střílel.
        Během nahrávání nech stránku otevřenou (displej se sám nezhasne). Když se spojení přeruší, vyber stejná videa znovu a nahrávání naváže.
      </div>`;

    const $ = (id) => document.getElementById(id);
    $("up-pin-zmena").addEventListener("click", (e) => { e.preventDefault(); $("up-pin-ok").hidden = true; $("up-pin-l").hidden = false; $("up-pin").focus(); });
    const draw = () => {
      const cas = (f) => f.od ? `natočeno ${datum(f.od)} ${hhmm(f.od)}${f.delka ? `–${hhmm(f.od + f.delka * 1000)} (${fmtT(f.delka)})` : ""}` : f.delka ? fmtT(f.delka) : "čas natočení neznámý";
      const pozn = (f, i) => {
        const p = files[i - 1];
        if (!i || !f.od || !p?.od || !p.delka) return "";
        const mezera = (f.od - (p.od + p.delka * 1000)) / 1000;
        if (mezera < -10) return `<div class="up-warn">⚠ Překrývá se s předchozí částí (${fmtT(-mezera)}) – točilo se současně? Takové záběry za sebe nepatří.</div>`;
        if (f.od < p.od) return `<div class="up-warn">⚠ Natočeno dřív než předchozí část – zkontroluj pořadí.</div>`;
        if (mezera > 60) return `<div class="muted small">mezera ${fmtT(mezera)}</div>`;
        return "";
      };
      $("up-list").innerHTML = files.map((f, i) => `${pozn(f, i)}<li><span>${esc(f.name)}<br><small class="muted">${cas(f)} · ${fmtB(f.size)}${f.stara ? " · už nahráno" : loadR()[fid(f)] ? " · rozpracováno, naváže se" : ""}</small></span>
        <span class="up-btns"><button data-u="${i}" ${i ? "" : "disabled"} aria-label="Posunout výš">↑</button><button data-d="${i}" ${i < files.length - 1 ? "" : "disabled"} aria-label="Posunout níž">↓</button><button data-x="${i}" aria-label="Odebrat">✕</button></span></li>`).join("");
      const nove = files.filter((f) => !f.stara), tot = nove.reduce((s, f) => s + f.size, 0);
      $("up-sum").textContent = nove.length ? `${nove.length} ${nove.length === 1 ? "nový soubor" : nove.length < 5 ? "nové soubory" : "nových souborů"} k nahrání · celkem ${fmtB(tot)}` : "";
      $("up-stare-info").hidden = !files.some((f) => f.stara);
      $("up-go").disabled = busy || !files.length;
    };
    $("up-f").addEventListener("change", (e) => {
      // soubor, který už je nahraný dřív (stejný název a velikost), se znovu nenahrává
      const add = [...e.target.files].filter((f) => !files.some((x) => fid(x) === fid(f) || (x.stara && x.name === f.name && x.size === f.size)));
      e.target.value = "";
      $("up-sum").textContent = "Čtu čas natočení…";
      Promise.all(add.map(async (f) => { const x = await mp4Info(f); f.od = x.od ?? zNazvu(f.name); f.delka = x.delka; })).then(() => {
        files = podleCasu([...files, ...add]);
        draw();
      });
    });
    $("up-list").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b || busy) return;
      const i = +(b.dataset.u ?? b.dataset.d ?? b.dataset.x);
      if (b.dataset.x != null) files.splice(i, 1);
      else { const j = b.dataset.u != null ? i - 1 : i + 1; [files[i], files[j]] = [files[j], files[i]]; }
      draw();
    });

    const nactiStare = async () => {
      const zapas = $("up-g").value, p = pin || $("up-pin").value.trim();
      files = files.filter((f) => !f.stara);
      if (p) {
        try {
          const r = await fetch(api + "/api/casti", { method: "POST", headers: { "x-pin": p, "content-type": "application/json" }, body: JSON.stringify({ zapas }) });
          const j = await r.json();
          if (r.ok && $("up-g").value === zapas && !busy) files = podleCasu([...(j.casti || []).map((c) => ({ stara: true, key: c.key, name: c.nazev, size: c.velikost,
            od: c.natoceno ? Date.parse(c.natoceno) - (c.zacatek || /\.mov$/i.test(c.nazev) || !c.delka ? 0 : c.delka * 1000) : zNazvu(c.nazev),
            delka: c.delka || null })), ...files]);
        } catch {}
      }
      draw();
    };
    $("up-g").addEventListener("change", nactiStare);
    $("up-pin").addEventListener("change", () => { pin = $("up-pin").value.trim(); nactiStare(); });

    const call = async (path, body, method = "POST") => {
      const r = await fetch(api + path, { method, headers: { "x-pin": pin, ...(body instanceof Blob ? {} : { "content-type": "application/json" }) }, body: body instanceof Blob ? body : JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(j.chyba || `Chyba ${r.status}`), { status: r.status });
      return j;
    };
    const retry = async (fn, n = 5) => {
      for (let i = 0; ; i++) {
        try { return await fn(); } catch (e) {
          if (i >= n || [400, 401, 507].includes(e.status)) throw e;
          await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
        }
      }
    };

    $("up-go").addEventListener("click", async () => {
      pin = $("up-pin").value.trim();
      const zapas = $("up-g").value;
      const msg = (t) => ($("up-msg").textContent = t);
      const bar = (p) => ($("up-prog").querySelector("i").style.width = `${(p * 100).toFixed(1)}%`);
      $("up-out").innerHTML = "";
      try {
        await call("/api/kontrola", {});
        const m = await call("/api/misto", { velikost: files.filter((f) => !f.stara).reduce((s, f) => s + f.size, 0) });
        if (!m.vejde) throw new Error(m.zprava);
      } catch (e) {
        if (e.status === 401) { localStorage.removeItem("nahravani-pin"); $("up-pin-ok").hidden = true; $("up-pin-l").hidden = false; }
        $("up-out").innerHTML = `<p class="up-err">${esc(e.message)}</p>`; return;
      }
      localStorage.setItem("nahravani-pin", pin);
      busy = true; draw(); $("up-prog").hidden = false;
      let lock = null;
      try { lock = await navigator.wakeLock?.request("screen"); } catch {}
      const total = files.filter((f) => !f.stara).reduce((s, f) => s + f.size, 0) || 1;
      let doneB = 0, upB = 0; const t0 = Date.now();
      const keys = [];
      try {
        for (const [fi, f] of files.entries()) {
          if (f.stara) { keys.push(f.key); continue; }
          const R = loadR();
          let st = R[fid(f)];
          if (!st || st.zapas !== zapas) {
            const s0 = await retry(() => call("/api/mpu/start", { zapas, nazev: f.name, typ: f.type || "video/mp4", velikost: f.size,
              natoceno: f.od ? new Date(f.od).toISOString() : "", delka: f.delka || 0, zacatek: 1 }));
            st = { zapas, key: s0.key, uploadId: s0.uploadId, kus: s0.kus, parts: {} };
            R[fid(f)] = st; saveR(R);
          }
          const n = Math.ceil(f.size / st.kus) || 1;
          const todo = [];
          for (let i = 1; i <= n; i++) if (st.parts[i]) doneB += Math.min(st.kus, f.size - (i - 1) * st.kus); else todo.push(i);
          const inFlight = {};
          let lastShow = 0;
          const show = (force) => {  // průběh nejvýš 3× za sekundu – časté překreslování brzdí mobilní prohlížeč
            const now = Date.now();
            if (!force && now - lastShow < 330) return;
            lastShow = now;
            const fl = Object.values(inFlight).reduce((s, x) => s + x, 0), cur = doneB + fl;
            const sp = (upB + fl) / Math.max((Date.now() - t0) / 1000, 1);
            bar(cur / total);
            msg(`Část ${fi + 1}/${files.length}: ${f.name} · ${fmtB(cur)} z ${fmtB(total)}${sp > 1e5 ? ` · ${(sp * 8 / 1e6).toFixed(1).replace(".", ",")} Mb/s · zbývá asi ${fmtT((total - cur) / sp)}` : ""}`);
          };
          const worker = async () => {
            while (todo.length) {
              const i = todo.shift();
              const blob = f.slice((i - 1) * st.kus, Math.min(f.size, i * st.kus));
              const r = await retry(() => new Promise((res, rej) => {
                const x = new XMLHttpRequest();
                x.open("PUT", `${api}/api/mpu/part?key=${encodeURIComponent(st.key)}&uploadId=${encodeURIComponent(st.uploadId)}&n=${i}`);
                x.setRequestHeader("x-pin", pin);
                x.upload.onprogress = (e) => { inFlight[i] = e.loaded; show(); };
                x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} x.status === 200 ? res(j) : rej(Object.assign(new Error(j.chyba || `Chyba ${x.status}`), { status: x.status })); };
                x.onerror = () => { inFlight[i] = 0; rej(new Error("Výpadek spojení")); };
                x.send(blob);
              }));
              delete inFlight[i]; doneB += blob.size; upB += blob.size;
              st.parts[i] = r.etag; const R2 = loadR(); R2[fid(f)] = st; saveR(R2); show(true);
            }
          };
          show(true);
          // Firefox na Androidu se při 3 souběžných kouscích zadrhává (hlášení „neodpovídá“) – stačí 2
          const nPar = /Android.*Firefox/i.test(navigator.userAgent) ? 2 : 3;
          await Promise.all(Array.from({ length: nPar }, worker));
          const parts = Object.entries(st.parts).map(([k, v]) => ({ partNumber: +k, etag: v })).sort((a, b) => a.partNumber - b.partNumber);
          await retry(() => call("/api/mpu/finish", { key: st.key, uploadId: st.uploadId, parts }));
          const R3 = loadR(); delete R3[fid(f)]; saveR(R3);
          keys.push(st.key);
        }
        msg("Nahráno ✓ Spouštím zpracování…"); bar(1);
        localStorage.setItem("nahravani-hotovo", JSON.stringify({ zapas, klice: keys }));
        const z = await retry(() => call("/api/zpracovat", { zapas, klice: keys }), 2);
        localStorage.removeItem("nahravani-hotovo");
        $("up-out").innerHTML = `<div class="up-ok"><b>Hotovo, video je nahrané ✅</b><br>Teď ho server spojí a AI označí chvíle u koše. ${z.hned ? "Zpracování už běží" : "Zpracování začne do pár minut"} a u celého zápasu trvá asi 15–20 minut.
          Pak se u zápasu objeví video a tlačítko <b>Potvrdit akce</b>.<br><a href="#/zapas/${zapas}">Přejít na zápas</a>${z.sledovat ? ` · <a href="${esc(z.sledovat)}" target="_blank" rel="noopener">průběh zpracování</a>` : ""}</div>`;
        files = [];
      } catch (e) {
        const hot = keys.length && keys.length === files.length;
        $("up-out").innerHTML = hot
          ? `<p class="up-err">Video je nahrané, ale zpracování se nepodařilo spustit: ${esc(e.message)}.</p><button class="btn" id="up-again">Zkusit spustit znovu</button>`
          : `<p class="up-err">Nahrávání se přerušilo: ${esc(e.message)}. Vyber stejná videa znovu a dej Nahrát – naváže se, kde skončilo.</p>`;
        if (hot) $("up-again").onclick = async () => {
          try { await call("/api/zpracovat", { zapas, klice: keys }); localStorage.removeItem("nahravani-hotovo"); $("up-out").innerHTML = `<div class="up-ok"><b>Zpracování spuštěno ✅</b> Výsledek se objeví u zápasu.</div>`; files = []; draw(); }
          catch (e2) { alert(e2.message); }
        };
      } finally {
        busy = false; draw();
        try { await lock?.release(); } catch {}
      }
    });
    nactiStare();
    fetch(api + "/stav").then((r) => r.json()).then((m) => {
      const el = $("up-misto"); if (!el || m.limit_gb == null) return;
      el.innerHTML = `Úložiště: ${String(m.pouzito_gb).replace(".", ",")} z ${String(m.limit_gb).replace(".", ",")} GB (${m.videi} ${m.videi === 1 ? "zápas" : m.videi >= 2 && m.videi <= 4 ? "zápasy" : "zápasů"}) · celý zápas zabere asi 1,5–2,5 GB`;
    }).catch(() => {});
  }

  // ---------- BETA: nový vzhled úvodní stránky a zápasu ----------
  const DNY_K = ["ne", "po", "út", "st", "čt", "pá", "so"];
  const shortDay = (d) => DNY_K[parseDate(d).getDay()];
  const isMyClub = (t) => t.id === (state.config.vychozi_tym || "");
  const initials = (n) => n.split(/\s+/).filter(Boolean).slice(0, 3).map((w) => w[0]).join("").toUpperCase();
  const crest = (t, size = 44) => isMyClub(t)
    ? `<img class="b-crest" src="${ROOT}assets/logo-bilovice.png" alt="" width="${size}" height="${Math.round(size * 1.07)}">`
    : `<span class="b-crest b-ini" style="width:${size}px;height:${size}px">${esc(initials(t.nazev))}</span>`;
  const shotsOf = (id) => ((state.akce[id] || {}).akce || []).filter((a) => a.stav === "dano" || a.stav === "nedano");
  const dnyDo = (d) => Math.round((parseDate(d) - parseDate(todayStr())) / 864e5);
  const zaKdy = (n) => (n <= 0 ? "dnes" : n === 1 ? "zítra" : n < 5 ? `za ${n} dny` : `za ${n} dní`);
  const resChip = (r) => (r ? `<span class="b-chip ${r === "V" ? "v" : "p"}">${r === "V" ? "VÝHRA" : "PROHRA"}</span>` : "");

  // řádek zápasu z pohledu týmu (nebo obecně, když tým není vybraný)
  function bRow(g, team) {
    const persp = team && (g.domaci.id === team || g.hoste.id === team) ? team : null;
    const home = persp ? g.domaci.id === persp : true;
    const opp = persp ? (home ? g.hoste : g.domaci) : null;
    const r = resultFor(g, persp);
    const v = videoFor(g.id);
    const sk = g.skore ? (persp && !home ? `${g.skore[1]}:${g.skore[0]}` : `${g.skore[0]}:${g.skore[1]}`) : (g.cas || "–");
    const name = persp ? `${home ? "" : "@ "}${esc(opp.nazev)}` : `${esc(g.domaci.nazev)} – ${esc(g.hoste.nazev)}`;
    const sub = [persp ? (home ? "doma" : "venku") : "", `${g.kolo}. kolo`].filter(Boolean).join(" · ");
    const resTxt = r ? `<small class="${r === "V" ? "v" : "p"}">${r === "V" ? "VÝHRA" : "PROHRA"}${v ? " · ▶" : ""}</small>` : v ? `<small class="v">▶ video</small>` : "";
    return `<a class="b-row" href="#/zapas/${g.id}">
      <span class="b-date"><b>${fmtShort(g.datum)}</b><small>${shortDay(g.datum)}</small></span>
      <span class="b-opp"><b>${name}</b><small>${sub}</small></span>
      <span class="b-res"><b>${sk}</b>${resTxt}</span></a>`;
  }

  // ruční stažení dat z ČBF (správce s PINem): spustí GitHub Action přes worker a hlídá, kdy jsou data nová
  async function syncCbf(btn) {
    const api = (state.config.video_api || "").replace(/\/$/, "");
    const stamp = state.liga.aktualizovano;
    btn.disabled = true; btn.textContent = "Spouštím…";
    let info = btn.parentElement.querySelector(".b-sync-info");
    if (!info) { info = document.createElement("p"); info.className = "muted small b-sync-info"; btn.parentElement.after(info); }
    try {
      const r = await fetch(api + "/api/sync", { method: "POST", headers: { "x-pin": localStorage.getItem("nahravani-pin") || "" } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.chyba || r.status);
      btn.textContent = "Stahuje se…";
      info.innerHTML = `Stahování z ČBF běží (asi 1–2 minuty). <a href="${esc(j.sledovat)}" target="_blank" rel="noopener">Průběh</a>`;
    } catch (e) {
      btn.disabled = false; btn.textContent = "⟳ Stáhnout z ČBF";
      info.textContent = `Nepovedlo se spustit: ${e.message}`;
      return;
    }
    // každých 20 s se podívá, jestli jsou na webu nová data (nejdéle ~5 min)
    for (let i = 0; i < 15; i++) {
      await new Promise((res) => setTimeout(res, 20000));
      if (!document.body.contains(btn)) return;
      const l = await getJSON("data/liga.json").catch(() => null);
      if (l && l.aktualizovano !== stamp) {
        btn.textContent = "✓ Nová data";
        info.innerHTML = `Data jsou aktualizovaná. <button class="btn primary" onclick="location.reload()">Načíst znovu</button>`;
        return;
      }
    }
    btn.disabled = false; btn.textContent = "⟳ Stáhnout z ČBF";
    info.textContent = "ČBF zatím nic nového nemá (nebo se data ještě nasazují). Zkus to za chvíli znovu – web to po zápase zkouší i sám každých 15 minut.";
  }

  // hlavička bety: logo a název „mého týmu“ (výchozí Bílovice)
  function brandBeta() {
    const nm = document.getElementById("b-name");
    if (!nm) return;
    const team = myTeam(), t = state.liga.tabulka.find((x) => x.id === team);
    const club = !t || isMyClub(t);
    document.getElementById("b-logo").innerHTML = club ? `<img src="${ROOT}assets/logo-bilovice.png" alt="" width="52" height="56">` : crest(t, 46);
    document.getElementById("b-small").textContent = club ? "Basket" : "Můj tým";
    nm.textContent = club ? "Bílovice" : t.nazev;
    document.title = `${club ? "Basket Bílovice" : t.nazev} – zápasy a videa${IN_BETA_DIR ? " (beta)" : ""}`;
  }

  // karta „Sezóna v číslech“: průměry s pořadím v lize, doma/venku, rekordy, čtvrtiny
  function seasonCard(team) {
    const o = teamSplit(team);
    if (!o.z) return "";
    const all = state.liga.tabulka.map((t) => ({ id: t.id, o: teamSplit(t.id) })).filter((x) => x.o.z);
    const rank = (f, asc) => all.slice().sort((a, b) => (asc ? f(a.o) - f(b.o) : f(b.o) - f(a.o))).findIndex((x) => x.id === team) + 1;
    const off = (x) => x.dal / x.z, def = (x) => x.dostal / x.z, dif = (x) => (x.dal - x.dostal) / x.z;
    const rOff = rank(off), rDef = rank(def, true);
    const d = dif(o);
    const tile = (v, l, sub, cls = "", plain = false) => `<div class="b-ss ${cls}"><b>${v}</b><span>${l}</span>${sub ? `<small class="${plain ? "n" : ""}">${sub}</small>` : ""}</div>`;
    const rec = (x, lbl) => x ? `<a class="b-ss-rec" href="#/zapas/${x.g.id}"><span>${lbl}</span><b class="${x.d > 0 ? "v" : "p"}">${x.d > 0 ? "+" : ""}${x.d}</b><small class="muted">${x.a}:${x.b} · ${x.g.domaci.id === team ? "" : "@ "}${esc(oppOf(x.g, team).nazev)}</small></a>` : "";
    return `<section class="card pad b-season"><div class="b-cardh"><span>Sezóna v číslech</span><span>${o.z} ${o.z < 5 ? "zápasy" : "zápasů"}</span></div>
      <div class="b-ss-grid">
        ${tile(num(off(o)), "dáno na zápas", `${rOff}. útok ligy`)}
        ${tile(num(def(o)), "dostáno na zápas", `${rDef}. obrana ligy`)}
        ${tile(`${d > 0 ? "+" : ""}${num(d)}`, "rozdíl na zápas", "", d >= 0 ? "v" : "p")}
        ${NOVY_VZHLED ? `</div><details class="n-det"><summary>Víc čísel ze sezóny</summary><div class="b-ss-grid">` : ""}
        ${tile(`${o.doma[0]}–${o.doma[1]}`, "doma", "výhry–prohry", "", true)}
        ${tile(`${o.venku[0]}–${o.venku[1]}`, "venku", "výhry–prohry", "", true)}
        ${tile(o.dal, "bodů celkem", `dostáno ${o.dostal}`, "", true)}
      </div>
      ${o.best && o.best.d > 0 ? rec(o.best, "Nejvyšší výhra") : ""}${o.worst && o.worst.d < 0 ? rec(o.worst, "Nejvyšší prohra") : ""}
      ${o.qn ? `<div class="b-ss-q"><div class="b-cardh"><span>Čtvrtiny v průměru</span></div>${quartersChart(o).replace("(my : soupeř)", "(tým : soupeř)").replace("Zelená = čtvrtinu vyhráváte.", "Zelená = čtvrtinu v průměru vyhrává.")}</div>` : ""}${NOVY_VZHLED ? "</details>" : ""}
    </section>`;
  }

  // Odběr rozpisu do kalendáře v telefonu (soubor data/kalendar/<tým>.ics generuje synchronizace s ČBF)
  function calSheet(team) {
    const t = state.liga.tabulka.find((x) => x.id === team) || { nazev: teamName(team) };
    const https = new URL(`${ROOT}data/kalendar/${team}.ics`, location.href).href;
    const webcal = https.replace(/^https?:/, "webcal:");
    const ua = navigator.userAgent, ios = /iPhone|iPad|iPod|Macintosh/.test(ua), android = /Android/.test(ua);
    const opt = (href, title, sub, primary) => `<a class="b-cal-o ${primary ? "on" : ""}" href="${href}" target="_blank" rel="noopener"><b>${title}</b><small class="muted">${sub}</small></a>`;
    const box = document.createElement("div");
    box.className = "b-sheet";
    box.innerHTML = `<div class="b-sheet-bg" data-close></div><div class="b-sheet-in" role="dialog" aria-label="Zápasy do kalendáře">
      <div class="b-sheet-h"><div><b>${emo("📅")}Zápasy do kalendáře</b><small class="muted">${esc(t.nazev)} · všechny zápasy sezóny</small></div><button data-close aria-label="Zavřít">✕</button></div>
      <div class="b-cal-list">
        ${opt(webcal, "iPhone, iPad, Mac", "otevře Kalendář a nabídne odběr", ios)}
        ${opt(`https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`, "Google Kalendář", "Android i počítač – přidá se k tvému Google účtu", android)}
        ${opt(`https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(https)}&name=${encodeURIComponent(t.nazev + " – zápasy")}`, "Outlook", "Outlook.com / Microsoft 365", false)}
        <button class="b-cal-o" data-copy><b>Kopírovat odkaz</b><small class="muted">pro jinou aplikaci kalendáře</small></button>
        <p class="muted small b-cal-note">Zápasy se v kalendáři aktualizují samy – nový čas, změna haly i výsledek po zápase. Odběr jde kdykoli zrušit v nastavení kalendáře.</p>
      </div></div>`;
    document.body.appendChild(box);
    document.body.classList.add("b-noscroll");
    const close = () => { box.remove(); document.body.classList.remove("b-noscroll"); document.removeEventListener("keydown", esc1); };
    const esc1 = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", esc1);
    box.querySelectorAll("[data-close]").forEach((x) => x.onclick = close);
    const cp = box.querySelector("[data-copy]");
    cp.onclick = async () => {
      try { await navigator.clipboard.writeText(https); cp.querySelector("b").textContent = "✓ Odkaz zkopírován"; }
      catch (_) { prompt("Zkopíruj odkaz:", https); }
    };
  }

  // Upozornění do telefonu (Web Push) – „výsledek / video je venku“. Odesílá worker (cron), viz worker/src/index.js.
  const VAPID_PUB = "BLJ679BK10lzYG9AwhAjIC40siDj6eow6PDAZwPNVQeoVSGMBknNt7xX5_ngXHnYgijFHa1OSlEJ29FxJFJj-5c";
  const LS_PUSH = "palubovka-push";
  async function pushButton(btn, team) {
    const api = (state.config.video_api || "").replace(/\/$/, "");
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
    if (!api || !("serviceWorker" in navigator)) return;
    if (ios && !standalone) {
      // na iPhonu chodí upozornění jen z webu přidaného na plochu
      btn.hidden = false;
      btn.onclick = () => pushHint();
      return;
    }
    if (!("PushManager" in window) || !("Notification" in window)) return;
    // service worker se registruje při startu – na první návštěvě chvíli počkat
    const reg = (await navigator.serviceWorker.getRegistration()) ||
      (IN_BETA_DIR ? null : await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 4000))]));
    if (!reg || !btn.isConnected) return;
    const label = async () => {
      const sub = await reg.pushManager.getSubscription();
      const on = sub && Notification.permission === "granted" && localStorage.getItem(LS_PUSH) === team;
      btn.textContent = on ? `${emo("🔕")}Upozornění zapnutá · vypnout` : `${emo("🔔")}Upozornit na výsledek`;
      btn.classList.toggle("on", !!on);
      return { sub, on };
    };
    btn.hidden = false;
    await label();
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const { sub, on } = await label();
        if (on) {
          await fetch(`${api}/push/odhlasit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
          await sub.unsubscribe();
          localStorage.removeItem(LS_PUSH);
        } else {
          const perm = await Notification.requestPermission();
          if (perm !== "granted") { alert("Upozornění jsou v prohlížeči zakázaná. Povol je v nastavení webu (ikona zámku vedle adresy) a zkus to znovu."); return; }
          const s = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: VAPID_PUB });
          const r = await fetch(`${api}/push/prihlasit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sub: s.toJSON(), tym: team }) });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).chyba || r.status);
          localStorage.setItem(LS_PUSH, team);
        }
      } catch (e) {
        alert("Upozornění se nepodařilo zapnout: " + (e.message || e));
      } finally {
        btn.disabled = false;
        label();
      }
    };
  }
  function pushHint() {
    const box = document.createElement("div");
    box.className = "b-sheet";
    box.innerHTML = `<div class="b-sheet-bg" data-close></div><div class="b-sheet-in" role="dialog" aria-label="Upozornění na iPhonu">
      <div class="b-sheet-h"><div><b>${emo("🔔")}Upozornění na iPhonu</b><small class="muted">iPhone je posílá jen webům přidaným na plochu</small></div><button data-close aria-label="Zavřít">✕</button></div>
      <div class="b-cal-list">
        <ol class="b-steps"><li>Dole v Safari klepni na <b>Sdílet</b> <span aria-hidden="true">(čtvereček se šipkou ↑)</span>.</li>
        <li>Vyber <b>Přidat na plochu</b> a potvrď.</li>
        <li>Otevři Palubovku <b>z ikony na ploše</b> a tady klepni na <b>${emo("🔔")}Upozornit na výsledek</b>.</li></ol>
        <p class="muted small b-cal-note">Potřebuješ iOS 16.4 nebo novější. Upozornění přijde, až bude venku výsledek nebo video ze zápasu.</p>
      </div></div>`;
    document.body.appendChild(box);
    document.body.classList.add("b-noscroll");
    const close = () => { box.remove(); document.body.classList.remove("b-noscroll"); document.removeEventListener("keydown", k); };
    const k = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", k);
    box.querySelectorAll("[data-close]").forEach((x) => x.onclick = close);
  }

  // „Soupeř pod lupou“: forma, útok/obrana s pořadím v lize, nejlepší střelci a minulý vzájemný zápas.
  // Střelci se doplní, až se načtou statistiky hráčů (data/hraci.json).
  function scoutCard(g, team) {
    const opp = oppOf(g, team), ot = state.liga.tabulka.find((t) => t.id === opp.id);
    const o = teamSplit(opp.id);
    const all = state.liga.tabulka.map((t) => ({ id: t.id, o: teamSplit(t.id) })).filter((x) => x.o.z);
    const rank = (f, asc) => all.slice().sort((a, b) => (asc ? f(a.o) - f(b.o) : f(b.o) - f(a.o))).findIndex((x) => x.id === opp.id) + 1;
    const off = (x) => x.dal / x.z, def = (x) => x.dostal / x.z;
    const prev = h2h(g.domaci.id, g.hoste.id).filter((x) => x.skore && x.id !== g.id).pop();
    const tile = (v, l, sub) => `<div class="b-ss"><b>${v}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ""}</div>`;
    let prevTxt = "";
    if (prev) {
      const my = prev.domaci.id === team ? prev.skore[0] : prev.skore[1], their = prev.domaci.id === team ? prev.skore[1] : prev.skore[0];
      prevTxt = `<a class="b-ss-rec" href="#/zapas/${prev.id}"><span>Minule ${fmtShort(prev.datum)}</span><b class="${my > their ? "v" : "p"}">${my}:${their}</b><small class="muted" data-scout-prev>${my > their ? "vyhráli jsme" : "prohráli jsme"}</small></a>`;
    }
    const html = `<section class="card pad b-scout" data-scout="${g.id}">
      <div class="b-cardh"><span>Soupeř pod lupou</span><a href="#/tym/${opp.id}">Profil týmu ›</a></div>
      <a class="b-sc-head" href="#/tym/${opp.id}">${crest(opp, 40)}<span class="b-sc-n"><b>${esc(opp.nazev)}</b><small class="muted">${[ot ? `${ot.poradi}. místo · ${ot.v}–${ot.p}` : "", o.z ? `doma ${o.doma[0]}–${o.doma[1]}, venku ${o.venku[0]}–${o.venku[1]}` : ""].filter(Boolean).join(" · ")}</small></span>${formBadges(opp.id).replace(/<a /g, "<span ").replace(/<\/a>/g, "</span>")}</a>
      ${o.z ? `<div class="b-ss-grid">
        ${tile(num(off(o)), "dávají na zápas", `${rank(off)}. útok ligy`)}
        ${tile(num(def(o)), "dostávají", `${rank(def, true)}. obrana ligy`)}
        ${(() => { const d = (o.dal - o.dostal) / o.z; return `<div class="b-ss ${d >= 0 ? "v" : "p"}"><b>${d > 0 ? "+" : ""}${num(d)}</b><span>rozdíl na zápas</span></div>`; })()}
      </div>` : ""}
      <div class="b-sc-pl" data-scout-pl></div>
      ${prevTxt}
    </section>`;
    stats().then((st) => {
      const el = document.querySelector(`[data-scout="${g.id}"]`);
      if (!st || !el) return;
      const ps = st.players.filter((p) => p.tym === opp.id && p.z >= 2);
      const top = ps.slice().sort((a, b) => b.avg - a.avg).slice(0, 3);
      const tri = ps.filter((p) => !top.includes(p) && p.tri / p.z >= 1).sort((a, b) => b.tri / b.z - a.tri / a.z)[0];
      const rows = top.map((p) => [p, `${num(p.avg)} b/z`, p.tri / p.z >= 1 ? `${num(p.tri / p.z)} trojky na zápas` : p.thPct != null && p.tvp >= 8 ? `TH ${pct(p.thPct)}` : `${p.z} zápasů`]);
      if (tri) rows.push([tri, `${num(tri.tri / tri.z)} 3b/z`, "trojkař"]);
      const pl = el.querySelector("[data-scout-pl]");
      if (pl && rows.length) pl.innerHTML = `<p class="muted small b-sc-t">Na koho si dát pozor</p>` + rows.map(([p, v, k]) =>
        `<a class="b-leadrow" href="#/hrac/${encodeURIComponent(p.id)}"><span class="muted">${esc(p.cislo || "")}</span><span><b>${esc(p.jmeno)}</b><small class="muted">${esc(k)}</small></span><strong>${v}</strong></a>`).join("");
      if (prev) {
        const best = st.rows.filter((r) => r.g.id === prev.id && r.tym === opp.id).sort((a, b) => b.body - a.body)[0];
        const pe = el.querySelector("[data-scout-prev]");
        if (best && pe) pe.textContent += ` · nejvíc nám dal ${(st.byPid.get(best.pid) || {}).jmeno || ""} (${best.body})`;
      }
    });
    return html;
  }

  // nový vzhled: hlavička neodehraného zápasu – týmy proti sobě, uprostřed datum a čas
  function duelHlava(g, nadpis, tlacitko) {
    const kdy = parseDate(g.datum), n = dnyDo(g.datum), place = [g.hala, g.mesto].filter(Boolean).join(", ");
    const tym = (t, kde) => `<a class="n-tym" href="#/tym/${t.id}">${crest(t, 96)}<span>${esc(t.nazev)}</span><small>${kde}</small></a>`;
    const stred = `<span>${DNY[kdy.getDay()]}</span><b>${kdy.getDate()}. ${MES[kdy.getMonth()]}</b>${g.cas ? `<strong>${g.cas}</strong>` : ""}`;
    return `<div class="n-hlava"><h1>${nadpis}</h1><span>${n < 0 ? "zatím bez výsledku" : g.cas ? zaKdy(n) : "čas se upřesní"}</span></div>
      <div class="n-duel">${tym(g.domaci, "domácí")}<a class="n-kruh" href="#/zapas/${g.id}">${stred}</a>${tym(g.hoste, "hosté")}</div>
      <div class="n-pata">${place ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}" target="_blank" rel="noopener">${esc(place)}</a>` : ""}${tlacitko}</div>`;
  }

  // nový vzhled: hlavička konkrétního neodehraného zápasu – týmy pod sebou, vedle kdy, kde a kolo
  function zapasHlava(g) {
    const kdy = parseDate(g.datum), n = dnyDo(g.datum), place = [g.hala, g.mesto].filter(Boolean).join(", ");
    const tym = (t, kde) => `<a href="#/tym/${t.id}">${crest(t, 72)}<span>${esc(t.nazev)}<small>${kde}</small></span></a>`;
    const udaj = (k, v, pod) => `<div><dt>${k}</dt><dd>${v}${pod ? `<small>${pod}</small>` : ""}</dd></div>`;
    return `<section class="n-hero n-zapas"><h1>${tym(g.domaci, "domácí")}${tym(g.hoste, "hosté")}</h1>
      <dl>${udaj("Kdy", `${DNY[kdy.getDay()]} ${kdy.getDate()}. ${MES[kdy.getMonth()]}${g.cas ? ` v ${g.cas}` : ""}`, n < 0 ? "zatím bez výsledku" : g.cas ? zaKdy(n) : "čas se upřesní")}
        ${place ? udaj("Kde", `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}" target="_blank" rel="noopener">${esc(g.hala || g.mesto)}</a>`, g.hala ? esc(g.mesto || "") : "") : ""}
        ${udaj("Soutěž", `${g.kolo}. kolo`, esc(state.liga.nazev || ""))}</dl></section>`;
  }

  // nový vzhled: stránka před zápasem – srovnání týmů, na koho si dát pozor, minulé zápasy
  function predZapasem(g, team) {
    const [A, B] = [g.domaci, g.hoste].map((t) => ({ t, tab: state.liga.tabulka.find((x) => x.id === t.id), o: teamSplit(t.id) }));
    const opp = team ? oppOf(g, team) : null;
    const radek = (popis, a, b, lepsi) => `<tr><td class="${lepsi > 0 ? "lep" : ""}">${a}</td><th scope="row">${popis}</th><td class="${lepsi < 0 ? "lep" : ""}">${b}</td></tr>`;
    const forma = (t) => formBadges(t.id) || "–";
    let srov = "";
    if (A.tab && B.tab && A.o.z && B.o.z) {
      const da = A.o.dal / A.o.z, db = B.o.dal / B.o.z, oa = A.o.dostal / A.o.z, ob = B.o.dostal / B.o.z;
      srov = `<section class="n-srov"><div class="b-cardh"><span>Srovnání týmů</span><span>lepší číslo je modře</span></div>
        <table><thead><tr><td>${esc(A.t.nazev)}</td><th></th><td>${esc(B.t.nazev)}</td></tr></thead><tbody>
        ${radek("místo v tabulce", `${A.tab.poradi}.`, `${B.tab.poradi}.`, B.tab.poradi - A.tab.poradi)}
        ${radek("výhry a prohry", `${A.tab.v}–${A.tab.p}`, `${B.tab.v}–${B.tab.p}`, A.tab.v / (A.tab.z || 1) - B.tab.v / (B.tab.z || 1))}
        ${radek("dává bodů na zápas", num(da), num(db), da - db)}
        ${radek("dostává bodů na zápas", num(oa), num(ob), ob - oa)}
        ${radek("posledních 5 zápasů", forma(A.t), forma(B.t), 0)}
        </tbody></table></section>`;
    }
    const minule = h2h(g.domaci.id, g.hoste.id).filter((x) => x.skore && x.id !== g.id);
    const html = `<div class="n-pred" data-pred="${g.id}">${srov}
      ${opp ? `<section class="n-pozor" hidden></section>` : ""}
      ${minule.length ? `<section class="n-minule"><div class="b-cardh"><span>${team ? "Jak jsme spolu hráli" : "Vzájemné zápasy"}</span></div><div class="b-list">${minule.slice().reverse().map((x) => bRow(x, team)).join("")}</div><p class="muted" data-nejvic hidden></p></section>` : ""}</div>`;
    if (opp) stats().then((st) => {
      const el = document.querySelector(`[data-pred="${g.id}"]`);
      if (!st || !el) return;
      const ps = st.players.filter((p) => p.tym === opp.id && p.z >= 2);
      const top = ps.slice().sort((a, b) => b.avg - a.avg).slice(0, 3);
      const tri = ps.filter((p) => !top.includes(p) && p.tri / p.z >= 1).sort((a, b) => b.tri / b.z - a.tri / a.z)[0];
      const rows = top.map((p) => [p, num(p.avg), "bodů na zápas", p.tri / p.z >= 1 ? `střílí i trojky, ${num(p.tri / p.z)} na zápas` : p.thPct != null && p.tvp >= 8 ? `trestné hody ${pct(p.thPct)}` : `${p.z} odehraných zápasů`]);
      if (tri) rows.push([tri, num(tri.tri / tri.z), "trojky na zápas", "nejlepší trojkař z ostatních"]);
      const po = el.querySelector(".n-pozor");
      if (rows.length) {
        po.innerHTML = `<div class="b-cardh"><span>Na koho si dát pozor</span></div><p class="muted n-popis">Nejlepší střelci týmu ${esc(opp.nazev)}</p>` + rows.map(([p, v, j, k]) =>
          `<a class="b-leadrow" href="#/hrac/${encodeURIComponent(p.id)}"><span>${esc(p.cislo || "")}</span><span><b>${esc(p.jmeno)}</b><small class="muted">${esc(k)}</small></span><strong>${v}<small class="muted">${j}</small></strong></a>`).join("");
        po.hidden = false;
      }
      const prev = minule[minule.length - 1], ne = el.querySelector("[data-nejvic]");
      const best = prev && st.rows.filter((x) => x.g.id === prev.id && x.tym === opp.id).sort((a, b) => b.body - a.body)[0];
      if (best && ne) { ne.textContent = `Naposledy nám nejvíc bodů dal ${(st.byPid.get(best.pid) || {}).jmeno || "soupeř"} (${best.body}).`; ne.hidden = false; }
    });
    return html;
  }

  // karta odehraného zápasu: loga po stranách, skóre uprostřed, vítěz zvýrazněný, tlačítko na video/detail
  function resultCardBeta(last, team, label) {
    const r = resultFor(last, team);
    const v = videoFor(last.id), n = shotsOf(last.id).length;
    let main = "";
      const [sa, sb] = last.skore, wh = sa > sb;
      const lside = (t, win) => `<a class="b-nx-team ${win ? "win" : "lose"}" href="#/tym/${t.id}">${crest(t, 52)}<span>${esc(t.nazev)}</span></a>`;
      main += `<section class="card b-next b-last">
        <div class="b-cardh"><span>${label}</span><span>${shortDay(last.datum)} ${fmtShort(last.datum)}</span></div>
        <div class="b-nx">
          ${lside(last.domaci, wh)}
          <a class="b-nx-mid" href="#/zapas/${last.id}"><strong class="b-ls"><span class="${wh ? "w" : ""}">${sa}</span><i>:</i><span class="${wh ? "" : "w"}">${sb}</span></strong>${resChip(r)}</a>
          ${lside(last.hoste, !wh)}
        </div>
        <div class="pad b-last-btn"><a class="btn primary b-wide" href="#/zapas/${last.id}${v ? "/video" : ""}">${v ? `▶ Video${n ? " a střely" : ""}` : "Detail zápasu"}</a></div>
      </section>`;
    return main;
  }

  // Úvod = stránka „mého týmu“; stejná stránka slouží i pro jakýkoli jiný tým (#/tym/<id>)
  function pageHomeBeta(forTeam, sub) {
    const team = forTeam || myTeam(), today = todayStr();
    const isOther = !!forTeam;
    const again = () => pageHomeBeta(forTeam);
    const tab = localStorage.getItem(LS_TAB) === "program" ? "program" : "vysledky";
    const mine = state.liga.zapasy.filter((g) => !team || g.domaci.id === team || g.hoste.id === team);
    const played = mine.filter((g) => g.skore).reverse();
    const upcoming = mine.filter((g) => !g.skore && g.datum >= today).sort((x, y) => (x.datum + (x.cas || "")).localeCompare(y.datum + (y.cas || "")));
    const pending = mine.filter((g) => !g.skore && g.datum < today);
    const tt = state.liga.tabulka.find((t) => t.id === team);
    const next = team ? upcoming[0] : null, last = team ? played[0] : null;

    let main = "", scoutNext = "", hero = "";
    if (next) {
      const home = next.domaci.id === team, opp = home ? next.hoste : next.domaci;
      const ot = state.liga.tabulka.find((t) => t.id === opp.id);
      const prev = h2h(next.domaci.id, next.hoste.id).filter((x) => x.skore).pop();
      const pr = prev && resultFor(prev, team);
      const my = !isOther;
      const prevTxt = prev ? `${pr === "V" ? (my ? "minule jsme vyhráli" : "minule vyhráli") : (my ? "minule jsme prohráli" : "minule prohráli")} ${prev.domaci.id === team ? `${prev.skore[0]}:${prev.skore[1]}` : `${prev.skore[1]}:${prev.skore[0]}`}` : "";
      const place = [next.hala, next.mesto].filter(Boolean).join(", ");
      const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
      const side = (t) => `<a class="b-nx-team" href="#/tym/${t.id}">${crest(t, 52)}<span>${esc(t.nazev)}</span></a>`;
      if (NOVY_VZHLED && my) hero = duelHlava(next, "Příští zápas", `<a class="btn" href="#/zapas/${next.id}">Co čekat od soupeře</a>`);
      else main += `<section class="card b-next">
        <div class="b-cardh soft"><span>Příští zápas</span><span>${zaKdy(dnyDo(next.datum))}</span></div>
        <div class="b-nx">
          ${side(next.domaci)}
          <a class="b-nx-mid b-nx-date" href="#/zapas/${next.id}"><b>${DNY[parseDate(next.datum).getDay()]}</b><strong>${parseDate(next.datum).getDate()}. ${MES[parseDate(next.datum).getMonth()]}</strong>${next.cas ? `<span class="b-nx-time">v ${next.cas}</span>` : ""}</a>
          ${side(next.hoste)}
        </div>
        ${place ? `<a class="b-nx-place" href="${mapUrl}" target="_blank" rel="noopener">${emo("📍")}${esc(place)}</a>` : ""}
        <div class="b-nx-foot muted small">${[home ? "doma" : "venku", ot ? `soupeř je ${ot.poradi}. v tabulce` : "", prevTxt].filter(Boolean).join(" · ")}</div>
      </section>`;
      if (!isOther && !NOVY_VZHLED) scoutNext = scoutCard(next, team);
    }
    if (last) {
      main += resultCardBeta(last, team, "Poslední zápas");
    }
    main += scoutNext;
    const list = tab === "program" ? upcoming : played, KOLIK = NOVY_VZHLED ? 3 : 4;
    main += `<div class="seg b-seg" role="tablist">
        <button data-tab="vysledky" class="${tab === "vysledky" ? "on" : ""}">Výsledky</button>
        <button data-tab="program" class="${tab === "program" ? "on" : ""}">Program${upcoming.length ? ` (${upcoming.length})` : ""}</button></div>
      <div class="card b-list">${list.length ? list.map((g, i) => (i === KOLIK ? `<div class="b-more" hidden>` : "") + bRow(g, team)).join("") + (list.length > KOLIK ? `</div><button class="b-full" data-more>Zobrazit vše (${list.length}) ▾</button>` : "") : `<p class="empty">${tab === "program" ? "Žádné nadcházející zápasy." : "Zatím žádné výsledky."}</p>`}</div>
      ${team ? `<div class="b-acts"><button class="b-cal" data-cal>${emo("📅")}Zápasy do kalendáře</button><button class="b-cal" data-push hidden>${emo("🔔")}Upozornit na výsledek</button></div>` : ""}
      ${tab === "program" && pending.length ? `<h2 class="section">Čeká na výsledek / odloženo</h2><div class="card b-list">${pending.map((g) => bRow(g, team)).join("")}</div>` : ""}
      ${team ? seasonCard(team) : ""}
`;

    const strip = tt ? `<a class="card b-strip" href="#/tabulka">
        <span><b>${tt.poradi}.</b> <small>místo</small></span><i></i>
        <span><b>${tt.v}–${tt.p}</b> <small>V–P</small></span><i></i>
        ${formBadges(team).replace(/<a /g, "<span ").replace(/<\/a>/g, "</span>")}<em>›</em></a>` : "";
    const tObj = state.liga.tabulka.find((t) => t.id === team) || { id: team, nazev: teamName(team) };
    const head = isOther ? `<a class="back" href="#/tabulka" onclick="if(history.length>1){history.back();return false}">‹ Zpět</a>
      <div class="card b-thead">${crest(tObj, 52)}<div class="b-thead-n"><small class="muted">Tým · ${esc(state.liga.nazev || "")}</small><h1>${esc(tObj.nazev)}</h1></div>
        <button class="btn ${myTeam() === team ? "" : "primary"}" id="setmine">${myTeam() === team ? "✓ Můj tým" : "☆ Nastavit jako můj tým"}</button></div>` : "";
    app.innerHTML = `${head}${NOVY_VZHLED && !isOther ? `<section class="n-hero">${hero || `<div class="n-hlava"><h1>${esc(tObj.nazev)}</h1><span>další zápas zatím není v rozpisu</span></div>`}</section>` : ""}<div class="b-home"><div class="b-main">${strip}${main}</div>
      <aside class="b-side">${isOther || NOVY_VZHLED ? "" : `<section class="card pad b-lead" id="b-lead" hidden></section>`}<section class="card b-roster" id="b-roster" hidden></section></aside></div>` + footer();
    const sm = document.getElementById("setmine");
    if (sm) sm.onclick = () => { localStorage.setItem(LS_TEAM, myTeam() === team ? "" : team); brandBeta(); again(); };
    app.querySelectorAll(".b-seg button").forEach((b) => b.onclick = () => { localStorage.setItem(LS_TAB, b.dataset.tab); again(); });
    const cb = app.querySelector("[data-cal]"); if (cb) cb.onclick = () => calSheet(team);
    const pb = app.querySelector("[data-push]"); if (pb) pushButton(pb, team);
    const mb = app.querySelector("[data-more]");
    if (mb) mb.onclick = () => {
      const box = app.querySelector(".b-more"), open = box.hidden;
      box.hidden = !open;
      mb.textContent = open ? "Skrýt ▴" : `Zobrazit vše (${list.length}) ▾`;
      if (!open && mb.getBoundingClientRect().top < 0) app.querySelector(".b-list").scrollIntoView({ block: "start" });
    };
    if (team) stats().then((st) => {
      const el = document.getElementById("b-lead");
      if (!st || !el) return;
      const ps = st.players.filter((p) => p.tym === team && p.z >= 3);
      if (!ps.length) return;
      const top = ps.slice().sort((a, b) => b.avg - a.avg).slice(0, 2).map((p) => [p, "bodů na zápas", p.avg.toFixed(1).replace(".", ",")]);
      const tri = ps.slice().sort((a, b) => b.tri - a.tri)[0];
      if (tri && tri.tri) top.push([tri, "trojek celkem", tri.tri]);
      el.innerHTML = `<div class="b-cardh"><span>Lídři týmu</span><a href="#/statistiky">Vše ›</a></div>` + top.map(([p, k, v]) =>
        `<a class="b-leadrow" href="#/hrac/${encodeURIComponent(p.id)}"><span class="muted">${esc(p.cislo || "")}</span><span><b>${esc(p.jmeno)}</b><small class="muted">${k}</small></span><strong>${v}</strong></a>`).join("");
      el.hidden = false;
    });
    // soupiska týmu se statistikami (nahrazuje dřívější záložku „Hráči“)
    if (team) stats().then((st) => {
      const el = document.getElementById("b-roster");
      if (!st || !el) return;
      const ps = st.players.filter((p) => p.tym === team).sort((a, b) => b.body - a.body || a.jmeno.localeCompare(b.jmeno, "cs"));
      if (!ps.length) return;
      const N = NOVY_VZHLED ? 5 : 8;
      el.innerHTML = `<div class="b-cardh pad"><span>Hráči</span><span>${ps.length}</span></div>
        <table class="b-rost"><thead><tr><th class="l">Hráč</th><th>Z</th><th>Body</th><th>Ø</th><th>3b</th></tr></thead><tbody>
        ${ps.map((p, i) => `<tr class="${i >= N ? "more" : ""}" ${i >= N ? "hidden" : ""}><td class="l"><span class="muted">${esc(p.cislo || "")}</span> <a href="#/hrac/${encodeURIComponent(p.id)}">${esc(p.jmeno)}</a></td><td>${p.z}</td><td><b>${p.body}</b></td><td>${num(p.avg)}</td><td>${p.tri}</td></tr>`).join("")}
        </tbody></table>${ps.length > N ? `<button class="b-full" data-rall>Všichni hráči (${ps.length}) ▾</button>` : ""}`;
      el.hidden = false;
      const ra = el.querySelector("[data-rall]");
      if (ra) ra.onclick = () => { el.querySelectorAll("tr.more").forEach((tr) => (tr.hidden = false)); ra.remove(); };
      if (sub === "hraci") el.scrollIntoView({ block: "start" });
    });
  }

  async function pageGameBeta(id, sub) {
    const g = state.liga.zapasy.find((x) => x.id === id);
    if (!g) { app.innerHTML = `<p class="empty">Zápas nenalezen.</p>`; return; }
    const v = videoFor(id);
    const persp = [g.domaci.id, g.hoste.id].includes(myTeam()) ? myTeam() : null;
    const r = resultFor(g, persp);
    const [a, b] = g.skore || [];
    const place = [g.hala, g.mesto].filter(Boolean).join(", ");
    const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
    let qHtml = "";
    if (g.skore && g.ctvrtiny && g.ctvrtiny.length) {
      const cum = [...g.ctvrtiny, g.skore];
      const per = cum.map((q, i) => (i === 0 ? q : [q[0] - cum[i - 1][0], q[1] - cum[i - 1][1]]));
      qHtml = `<div class="b-qs">${per.map((q, i) => `<span><small>${i < 4 ? `${i + 1}. Č` : "PRODL."}</small><b class="${q[0] > q[1] ? "w" : ""}">${q[0]}</b>:<b class="${q[1] > q[0] ? "w" : ""}">${q[1]}</b></span>`).join("")}</div>`;
    }
    const tName = (t, side) => `<a class="b-team ${side}" href="#/tym/${t.id}">${crest(t, 48)}<span>${esc(t.nazev)}</span></a>`;
    const tabs = [["prehled", "Přehled"], ...(v ? [["video", "Video"]] : []), ...(g.skore ? [["stat", "Statistiky"]] : [])];
    const jm = sub && /^t(\d+)-([\d.]+)$/.exec(sub), sm = sub && /^s-(.+?)(?:~(dano|nedano|vse))?$/.exec(sub);
    let cur = jm || sm || sub === "video" ? "video" : sub === "stat" ? "stat" : "prehled";
    if (!tabs.some((t) => t[0] === cur)) cur = "prehled";
    const repo = state.config.github_repo || "";
    const addUrl = repo && g.datum <= todayStr()
      ? `https://github.com/${repo}/issues/new?template=pridat-video.yml&zapas=${id}&title=${encodeURIComponent(`Video: ${g.domaci.nazev} – ${g.hoste.nazev} (${fmtShort(g.datum)})`)}` : "";
    const nShots = shotsOf(id).length;

    app.innerHTML = `
      <a class="back" href="#/" onclick="if(history.length>1){history.back();return false}">‹ Zpět</a>
      ${NOVY_VZHLED && !g.skore ? zapasHlava(g) : `<div class="card b-hero">
        <div class="b-meta muted">${g.kolo}. kolo · ${shortDay(g.datum)} ${fmtShort(g.datum)}${g.cas ? " · " + g.cas : ""} · <a href="${mapUrl}" target="_blank" rel="noopener">${esc(g.hala || place)}</a></div>
        <div class="b-score">${tName(g.domaci, "h")}
          <div class="b-mid"><div class="b-num">${g.skore ? `${a}<i> : </i>${b}` : g.cas || "–"}</div>${resChip(r)}</div>
          ${tName(g.hoste, "a")}</div>
        ${qHtml}
      </div>`}
      ${tabs.length > 1 ? `<nav class="seg b-tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-p="${k}" class="${k === cur ? "on" : ""}">${l}</button>`).join("")}</nav>` : ""}
      <section class="b-pane" data-pane="prehled">
        ${v ? `<div class="b-cards2">
          <button class="card b-vidcard" data-go="video"><span class="b-play">▶</span><span><b>Přehrát video</b><small class="muted">${NOVY_VZHLED && nShots ? "celý zápas i sestřihy střel podle hráče" : `celý zápas${v.videa.length > 1 ? ` · ${v.videa.length} části` : ""}`}</small></span></button>
          ${nShots && !NOVY_VZHLED ? `<button class="card b-vidcard" data-go="video"><span class="b-num2">${nShots}</span><span><b>Střely z videa</b><small class="muted">sestřihy podle hráče, dané i nedané</small></span></button>` : ""}</div>` : ""}
        ${g.skore ? `<div id="b-top"></div>` : NOVY_VZHLED ? predZapasem(g, persp) : [g.domaci.id, g.hoste.id].includes(myTeam()) ? scoutCard(g, myTeam()) : preview(g)}
        ${g.skore ? progressChart(g) : ""}
        <div class="links">
          <a class="btn" href="https://cz.basketball/zapas/${id}" target="_blank" rel="noopener">${NOVY_VZHLED && !g.skore ? "Zápas na webu ČBF" : "Zápis na cz.basketball"}</a>
          ${g.live ? `<a class="btn" href="${esc(g.live)}" target="_blank" rel="noopener">Živě</a>` : ""}
          ${editor() && state.config.video_api && g.datum <= todayStr() && [g.domaci.id, g.hoste.id].includes(myTeam()) ? `<a class="btn ${v ? "" : "primary"}" href="#/nahrat/${g.id}">⬆ Nahrát video</a>` : ""}
          ${addUrl && editor() ? `<a class="btn" href="${addUrl}" target="_blank" rel="noopener">＋ Odkaz na YouTube</a>` : ""}
          ${editor() && state.config.video_api && g.datum <= todayStr() && [g.domaci.id, g.hoste.id].includes(myTeam()) ? `<button class="btn" id="b-sync">⟳ Stáhnout z ČBF</button>` : ""}
        </div>
      </section>
      ${v ? `<section class="b-pane" data-pane="video"><div id="video"></div></section>` : ""}
      ${g.skore ? `<section class="b-pane" data-pane="stat"><div id="b-stat"><p class="loading">Načítám…</p></div></section>` : ""}` + footer();

    const show = (k) => {
      cur = k;
      app.querySelectorAll(".b-tabs button").forEach((x) => x.classList.toggle("on", x.dataset.p === k));
      app.querySelectorAll(".b-pane").forEach((p) => (p.hidden = p.dataset.pane !== k));
      history.replaceState(null, "", `#/zapas/${id}${k === "prehled" ? "" : "/" + k}`);
    };
    app.querySelectorAll(".b-tabs button").forEach((x) => x.onclick = () => show(x.dataset.p));
    app.querySelectorAll("[data-go]").forEach((x) => x.onclick = () => { show(x.dataset.go); app.querySelector(".b-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" }); });
    show(cur);
    const sb = document.getElementById("b-sync");
    if (sb) sb.onclick = () => syncCbf(sb);
    const pr = app.querySelector(".b-prog");
    if (pr) {
      const pts = JSON.parse(pr.dataset.pts), xs = JSON.parse(pr.dataset.xs);
      const info = pr.querySelector(".b-prog-info"), guide = pr.querySelector(".b-guide");
      const sk = (a, b) => `<b class="${a > b ? "w" : ""}">${a}</b>:<b class="${b > a ? "w" : ""}">${b}</b>`;
      const set = (i) => {
        guide.setAttribute("x1", xs[i]); guide.setAttribute("x2", xs[i]);
        pr.querySelectorAll(".dot").forEach((d, k) => d.classList.toggle("on", (k % 4) + 1 === i));
        const [a, b] = pts[i], d = a - b;
        const lead = d === 0 ? "nerozhodně" : `vede ${esc((d > 0 ? g.domaci : g.hoste).nazev)} o ${Math.abs(d)}`;
        const q = i ? [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]] : null;
        info.innerHTML = i === 0 ? `<span class="muted">Začátek zápasu · 0:0</span>` :
          `<span class="b-pi-h">${i === 4 ? "Konec zápasu" : `Po ${i}. čtvrtině`}</span>
           <span class="b-pi-s"><i class="s1"></i>${sk(a, b)}<i class="s2"></i></span>
           <span class="muted">${lead} · ${i}. čtvrtina ${sk(q[0], q[1])}</span>`;
      };
      pr.querySelectorAll(".b-hit").forEach((r) => { const f = () => set(Number(r.dataset.i)); r.onmouseenter = f; r.onclick = f; });
      set(4);
    }
    if (v) renderVideo(v, g, jm ? { v: Number(jm[1]), t: Number(jm[2]) } : sm ? { hrac: sm[1], vysl: sm[2] ? (sm[2] === "vse" ? "" : sm[2]) : undefined } : null);
    if (!g.skore) return;

    const bx = await box(id);
    const topEl = document.getElementById("b-top"), stEl = document.getElementById("b-stat");
    if (!bx) { if (stEl) stEl.innerHTML = `<p class="empty">Statistiky zatím nejsou.</p>`; return; }
    const pl = (p) => `#/hrac/${encodeURIComponent(p.hrac_id || p.jmeno)}`;
    if (topEl) {
      const col = (t, cls) => {
        const ps = bx.hraci.filter((p) => p.tym === t.id).sort((x, y) => y.body - x.body).slice(0, 3);
        return `<div><div class="b-colh"><i class="${cls}"></i>${esc(t.nazev)}</div>${ps.map((p) => `<a class="b-toprow" href="${pl(p)}"><span class="muted">${esc(p.cislo)}</span><span>${esc(p.jmeno)}</span><b>${p.body}</b></a>`).join("")}</div>`;
      };
      topEl.innerHTML = `<div class="card pad"><div class="b-cardh"><span>Nejvíc bodů</span></div><div class="b-top2">${col(g.domaci, "h")}${col(g.hoste, "a")}</div></div>`;
    }
    if (!stEl) return;
    const vAkce = shotsOf(id).filter((x) => x.tym);
    const isFT = (x) => x.body === 1 || x.typ === "TH";
    const fg = (arr) => { const f = arr.filter((x) => !isFT(x)); return f.length ? `${f.filter((x) => x.stav === "dano").length}/${f.length}` : "–"; };
    const tSel = persp || g.domaci.id;
    const pane = (t) => {
      const ps = bx.hraci.filter((p) => p.tym === t.id).sort((x, y) => y.body - x.body || Number(x.cislo) - Number(y.cislo));
      const sh = vAkce.filter((x) => x.tym === t.id), hasV = sh.length > 0;
      const sum = (k) => ps.reduce((s, p) => s + (p[k] || 0), 0);
      return `<div class="b-st-pane ${t.id === tSel ? "on" : ""}" data-pane-t="${t.id}">
        <div class="card scroll"><table class="b-box"><thead><tr><th class="l">Hráč</th><th>Body</th>${hasV ? "<th>Pole*</th>" : ""}<th>3b</th><th>TH</th><th>F</th></tr></thead><tbody>
        ${ps.map((p) => `<tr class="${p.body ? "" : "zero"}"><td class="l"><span class="muted">${esc(p.cislo)}</span> <a href="${pl(p)}">${esc(p.jmeno)}</a></td><td><b>${p.body}</b></td>${hasV ? `<td>${fg(sh.filter((x) => x.hrac === p.hrac_id))}</td>` : ""}<td>${p.tri}</td><td>${p.tv}/${p.tv_pokusy}</td><td class="${p.fauly >= 4 ? "foul" : ""}">${p.fauly}</td></tr>`).join("")}
        <tr class="tot"><td class="l">Tým celkem</td><td>${sum("body")}</td>${hasV ? `<td>${fg(sh)}</td>` : ""}<td>${sum("tri")}</td><td>${sum("tv")}/${sum("tv_pokusy")}</td><td>${sum("fauly")}</td></tr></tbody></table></div>
        ${hasV ? `<p class="muted small b-note">* Pole = dané / všechny střely z pole, které zachytilo video (video nemusí mít celý zápas). Ostatní čísla jsou oficiální ze zápisu.</p>` : ""}</div>`;
    };
    // obě tabulky se vykreslí najednou na stejné místo → přepnutí nic neposune
    stEl.innerHTML = `<div class="b-teamsel">${[g.domaci, g.hoste].map((x, i) => `<button data-t="${x.id}" class="${x.id === tSel ? "on" : ""}"><i class="${i ? "a" : "h"}"></i><span>${esc(x.nazev)}</span></button>`).join("")}</div>
      <div class="b-st-stack">${pane(g.domaci)}${pane(g.hoste)}</div>
      ${bx.rozhodci && bx.rozhodci.length ? `<p class="muted small b-note">Rozhodčí: ${bx.rozhodci.map(esc).join(", ")}</p>` : ""}`;
    stEl.querySelectorAll("[data-t]").forEach((x) => x.onclick = () => {
      stEl.querySelectorAll("[data-t]").forEach((b) => b.classList.toggle("on", b === x));
      stEl.querySelectorAll("[data-pane-t]").forEach((p) => p.classList.toggle("on", p.dataset.paneT === x.dataset.t));
    });
  }


  async function pagePlayerBeta(pid) {
    app.innerHTML = `<p class="loading">Načítám…</p>`;
    const st = await stats();
    const p = st && st.byPid.get(pid);
    if (!p) { app.innerHTML = `<p class="empty">Hráč nenalezen.</p>`; return; }
    const rankBy = (f, pool) => pool.slice().sort((a, b) => f(b) - f(a)).findIndex((x) => x.id === p.id) + 1;
    const rTotal = rankBy((x) => x.body, st.players);
    const qual = st.players.filter((x) => x.z >= minGames());
    const rAvg = p.z >= minGames() ? rankBy((x) => x.avg, qual) : 0;
    const rTeam = rankBy((x) => x.body, st.players.filter((x) => x.tym === p.tym));
    const badges = [rTeam === 1 ? "nejlepší střelec týmu" : "", rTotal <= 10 ? `${rTotal}. střelec ligy` : "", rAvg && rAvg <= 10 ? `${rAvg}. v průměru bodů` : ""].filter(Boolean);
    const tn = teamName(p.tym);
    const parts = p.jmeno.trim().split(/\s+/);
    const nameHtml = parts.length > 1 ? `${esc(parts[0])}<br>${esc(parts.slice(1).join(" "))}` : esc(p.jmeno);
    const kpi = [[num(p.avg), "bodů / zápas"], [p.z, "zápasů"], [p.tri, "trojek"], [pct(p.thPct), `TH ${p.tv}/${p.tvp}`]];

    // střely z videa po zápasech (nejnovější první)
    const isFT = (a) => a.body === 1 || a.typ === "TH";
    const byGame = [];
    for (const [gid, e] of Object.entries(state.akce || {})) {
      const g = state.liga.zapasy.find((x) => x.id === gid);
      const sh = g ? (e.akce || []).filter((a) => a.hrac === pid && (a.stav === "dano" || a.stav === "nedano")) : [];
      if (sh.length) byGame.push({ g, sh });
    }
    byGame.sort((x, y) => y.g.datum.localeCompare(x.g.datum));
    const made = (arr) => arr.filter((a) => a.stav === "dano").length;
    let vid = "";
    if (byGame.length) {
      const { g, sh } = byGame[0];
      const fg = sh.filter((a) => !isFT(a)), pc = fg.length ? Math.round((made(fg) / fg.length) * 100) : 0;
      const base = `#/zapas/${g.id}/s-${encodeURIComponent(pid)}`;
      const nd = made(sh), nn = sh.length - nd;
      const others = byGame.slice(1).map(({ g: og, sh: os }) => {
        const f2 = os.filter((a) => !isFT(a));
        return `<a class="b-pv-row" href="#/zapas/${og.id}/s-${encodeURIComponent(pid)}~vse"><span>${fmtShort(og.datum)} · ${esc(oppOf(og, p.tym).nazev)}</span><b>${made(f2)}/${f2.length}</b><em>▶</em></a>`;
      }).join("");
      vid = `<section class="card pad b-pvid">
        <div class="b-cardh"><span>Střely z videa · ${esc(oppOf(g, p.tym).nazev)} ${fmtShort(g.datum)}</span></div>
        ${fg.length ? `<div class="b-pv-big"><b>${made(fg)} / ${fg.length}</b><span class="muted">z pole · ${pc} %</span></div>
        <div class="b-pv-bar"><span style="width:${pc}%"></span></div>` : ""}
        <a class="btn primary b-wide b-cond" href="${base}~vse">▶ Přehrát všechny střely (${sh.length})</a>
        <div class="b-pv-two">
          <a class="btn ${nd ? "" : "dis"}" href="${base}~dano">▶ Dané (${nd})</a>
          <a class="btn ${nn ? "" : "dis"}" href="${base}~nedano">▶ Nedané (${nn})</a></div>
        ${others ? `<div class="b-pv-more"><div class="b-cardh"><span>Další zápasy s videem</span></div>${others}</div>` : ""}
      </section>`;
    }

    const rows = p.rows.slice().reverse();
    const hot = (b) => b >= Math.max(10, p.avg * 1.4);
    const MAX = 6;
    const log = `<section class="card b-plog"><div class="b-cardh pad"><span>Zápas po zápase</span></div>
      <table><thead><tr><th class="l">Soupeř</th><th>Body</th><th>3b</th><th>TH</th><th>F</th></tr></thead><tbody>
      ${rows.map((r, i) => {
        const res = resultFor(r.g, r.tym), home = r.g.domaci.id === r.tym;
        return `<tr class="click ${i >= MAX ? "more" : ""}" data-href="#/zapas/${r.g.id}" ${i >= MAX ? "hidden" : ""}><td class="l"><a href="#/zapas/${r.g.id}">${home ? "" : "@ "}${esc(oppOf(r.g, r.tym).nazev)}</a>
          <small class="muted">${fmtShort(r.g.datum)} · <span class="${res === "V" ? "v" : "p"}">${res}</span> ${r.g.skore[home ? 0 : 1]}:${r.g.skore[home ? 1 : 0]}</small></td>
          <td class="b-pts ${hot(r.body) ? "hot" : ""}">${r.body}</td><td>${r.tri}</td><td>${r.tv}/${r.tvp}</td><td>${r.f}</td></tr>`;
      }).join("")}</tbody></table>
      ${rows.length > MAX ? `<button class="b-plog-all" data-all>Všech ${rows.length} zápasů ›</button>` : ""}</section>`;

    app.innerHTML = `<a class="back" href="#/tym/${p.tym}/hraci">‹ ${esc(tn)}</a>
      <section class="b-phero">
        ${p.cislo ? `<div class="b-phero-num" aria-hidden="true">${esc(p.cislo)}</div>` : ""}
        <div class="b-phero-in">
          <div class="b-phero-top"><a class="b-phero-team" href="#/tym/${p.tym}">${p.cislo ? `#${esc(p.cislo)} · ` : ""}${esc(tn)}</a>
            ${p.tym === myTeam() ? `<button class="b-isme ${localStorage.getItem(LS_JA) === p.id ? "on" : ""}" data-isme title="Zvýraznit hráče v žebříčcích statistik">${localStorage.getItem(LS_JA) === p.id ? "★ Zvýrazněný" : "☆ Zvýraznit"}</button>` : ""}</div>
          <h1>${nameHtml}</h1>
          ${badges.length ? `<div class="b-phero-badges">${badges.map((b) => `<span>${b}</span>`).join("")}</div>` : ""}
          <div class="b-kpi">${kpi.map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`).join("")}</div>
        </div>
      </section>
      <div class="b-pgrid">
        <div class="b-pmain">${log}<section class="card pad"><div class="b-cardh"><span>Body v zápasech</span><span>max ${p.max}</span></div>${pointsChart(p)}</section></div>
        <aside class="b-pside">${vid}
          <section class="card pad b-pmore"><div class="b-cardh"><span>Sezóna celkem</span></div>
            <div class="b-pm"><span>Body</span><b>${p.body}</b></div>
            <div class="b-pm"><span>Nejvíc v zápase</span><b>${p.max}</b></div>
            <div class="b-pm"><span>V základní pětce</span><b>${p.zak}×</b></div>
            <div class="b-pm"><span>Fauly</span><b>${p.f} <small class="muted">(Ø ${num(p.f / p.z)})</small></b></div>
          </section></aside>
      </div>` + footer();
    bindPointsChart(p);
    const im = app.querySelector("[data-isme]");
    if (im) im.onclick = () => {
      const on = localStorage.getItem(LS_JA) === p.id;
      if (on) localStorage.removeItem(LS_JA); else localStorage.setItem(LS_JA, p.id);
      im.classList.toggle("on", !on); im.textContent = on ? "☆ Zvýraznit" : "★ Zvýrazněný";
    };
    const all = app.querySelector("[data-all]");
    if (all) all.onclick = () => { app.querySelectorAll(".b-plog tr.more").forEach((tr) => (tr.hidden = false)); all.remove(); };
  }


  // ---------- BETA: statistiky s celým pořadím ----------
  const LS_JA = "jaHrac";
  const STAT_KATS = (minZ, minTH) => [
    { k: "body", t: "Nejlepší střelci", v: (p) => p.body, f: (p) => `${p.body}`, x: (p) => `Ø ${num(p.avg)}` },
    { k: "prumer", t: "Průměr bodů na zápas", v: (p) => p.avg, f: (p) => num(p.avg), x: (p) => `${p.body} b.`, ok: (p) => p.z >= minZ, note: minZ > 1 ? `aspoň ${minZ} ${minZ < 5 ? "zápasy" : "zápasů"}` : "" },
    { k: "zapas", t: "Nejvíc bodů v jednom zápase", v: (p) => p.max, f: (p) => `${p.max}`, x: (p) => (p.maxRow ? `${fmtShort(p.maxRow.g.datum)} · ${oppOf(p.maxRow.g, p.maxRow.tym).nazev}` : ""), ok: (p) => p.max > 0 },
    { k: "trojky", t: "Trojky", v: (p) => p.tri, f: (p) => `${p.tri}`, x: (p) => `Ø ${num(p.tri / p.z)}`, ok: (p) => p.tri > 0 },
    { k: "th", t: "Trestné hody", v: (p) => p.thPct, f: (p) => pct(p.thPct), x: (p) => `${p.tv}/${p.tvp}`, ok: (p) => p.tvp >= minTH, note: `aspoň ${minTH} pokusů` },
    { k: "fauly", t: "Nejvíc faulů", v: (p) => p.f, f: (p) => `${p.f}`, x: (p) => `Ø ${num(p.f / p.z)}`, ok: (p) => p.f > 0 },
    { k: "zapasy", t: "Odehrané zápasy", v: (p) => p.z, f: (p) => `${p.z}`, x: (p) => `${p.zak}× v základu` },
  ];
  // pořadí se sdílenými místy (stejná hodnota = stejné místo)
  function ranked(ps, kat) {
    const list = ps.filter((p) => !kat.ok || kat.ok(p)).sort((a, b) => kat.v(b) - kat.v(a) || a.jmeno.localeCompare(b.jmeno, "cs"));
    let rk = 0, prev = null;
    return list.map((p, i) => { const v = kat.v(p); if (v !== prev) { rk = i + 1; prev = v; } return { p, rk }; });
  }

  // ---------- vyhledávání hráčů a týmů ----------
  const bezDia = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  let hledatHned = false; // lupa v hlavičce: po otevření statistik rovnou psát
  // každé napsané slovo musí být začátkem některého slova v názvu
  const sedi = (nazev, q) => { const w = bezDia(nazev).split(/[^a-z0-9]+/); return q.every((x) => w.some((y) => y.startsWith(x))); };
  function bindHledani() {
    const box = app.querySelector(".n-hledat"), inp = box.querySelector("input"), out = box.querySelector(".n-nalez"), MAX = 8;
    const kresli = async () => {
      const text = inp.value, q = bezDia(text).split(/[^a-z0-9]+/).filter(Boolean);
      const st = q.length ? await stats() : null;
      if (inp.value !== text || !box.isConnected) return; // mezitím se psalo dál
      const pod = document.getElementById("stats");
      if (pod) pod.hidden = !!q.length;
      if (!q.length) { out.innerHTML = ""; return; }
      const tymy = state.liga.tabulka.filter((t) => sedi(t.nazev, q));
      const hraci = (st ? st.players : []).filter((p) => sedi(p.jmeno, q)).sort((a, b) => a.jmeno.localeCompare(b.jmeno, "cs"));
      out.innerHTML = (tymy.length ? `<div class="b-cardh"><span>Týmy</span></div>${tymy.map((t) => `<a class="n-nalez-r" href="#/tym/${t.id}">${crest(t, 36)}<span><b>${esc(t.nazev)}</b><small class="muted">${t.poradi}. místo · ${t.v}–${t.p}</small></span></a>`).join("")}` : "") +
        (hraci.length ? `<div class="b-cardh"><span>Hráči</span></div>${hraci.slice(0, MAX).map((p) => `<a class="n-nalez-r" href="#/hrac/${encodeURIComponent(p.id)}"><i>${esc(p.cislo || "")}</i><span><b>${esc(p.jmeno)}</b><small class="muted">${esc(teamName(p.tym))}</small></span><strong>${num(p.avg)}<small class="muted">bodů na zápas</small></strong></a>`).join("")}${hraci.length > MAX ? `<p class="muted">A ještě ${hraci.length - MAX} dalších, napiš víc písmen.</p>` : ""}` : "") ||
        `<p class="muted">${st ? `Nikoho takového v lize nemáme. Hledají se hráči, kteří letos nastoupili, a týmy naší ligy.` : "Hráče se nepodařilo načíst, zkus to za chvíli."}</p>`;
    };
    inp.oninput = kresli;
    inp.onkeydown = (e) => { if (e.key === "Escape") { inp.value = ""; kresli(); } };
    box.onsubmit = (e) => { e.preventDefault(); const a = out.querySelectorAll("a"); if (a.length === 1) location.hash = a[0].getAttribute("href"); else inp.blur(); };
    if (hledatHned) { hledatHned = false; inp.focus(); }
  }
  if (HLEDANI) {
    const b = document.createElement("button");
    b.className = "n-lupa"; b.type = "button"; b.setAttribute("aria-label", "Hledat hráče nebo tým");
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>`;
    b.onclick = () => {
      const inp = app.querySelector(".n-hledat input");
      if (inp) { window.scrollTo(0, 0); inp.focus(); } else { hledatHned = true; location.hash = "#/statistiky"; }
    };
    document.querySelector(".b-top-in").appendChild(b);
  }

  async function pageStatsBeta(open) {
    const mine = myTeam();
    let scope = localStorage.getItem("statsScope") || "liga";
    app.innerHTML = `<h2 class="section">Statistiky</h2>${HLEDANI ? `<form class="n-hledat" role="search"><input type="search" placeholder="Hledat hráče nebo tým" aria-label="Hledat hráče nebo tým" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><div class="n-nalez"></div></form>` : ""}<div id="stats"><p class="loading">Počítám statistiky…</p></div>` + footer();
    if (HLEDANI) bindHledani();
    const st = await stats();
    const el = document.getElementById("stats");
    if (!el) return;
    if (!st) { el.innerHTML = `<p class="empty">Statistiky se nepodařilo načíst.</p>`; return; }
    // hledaný hráč platí jen pro hráče aktuálního „mého týmu“ (jinak by zůstal zvýrazněný, i když ho výběr neukazuje)
    const jaUlozeny = localStorage.getItem(LS_JA) || "";
    const ja = st.byPid.get(jaUlozeny)?.tym === mine ? jaUlozeny : "";
    const myPs = st.players.filter((p) => p.tym === mine).sort((a, b) => a.jmeno.localeCompare(b.jmeno, "cs"));
    const cls = (p) => [p.tym === mine ? "mine" : "", p.id === ja ? "me" : ""].join(" ");
    const TOP = NOVY_VZHLED ? 3 : 5;
    const draw = () => {
      const ps = st.players.filter((p) => scope === "liga" || p.tym === mine);
      const kats = STAT_KATS(scope === "liga" ? minGames() : 1, scope === "liga" ? 15 : 5);
      const card = (kat) => {
        const r = ranked(ps, kat);
        if (!r.length) return "";
        const top = kat.v(r[0].p) || 1;
        const me = r.find((x) => x.p.id === ja);
        const row = ({ p, rk }) => `<li class="${cls(p)}"><a href="#/hrac/${encodeURIComponent(p.id)}"><span class="rk">${rk}.</span>
          <span class="nm">${esc(p.jmeno)}<small>${esc(scope === "liga" ? teamName(p.tym) : kat.x(p))}</small></span>
          <span class="lbar"><i style="width:${Math.max(2, (kat.v(p) / top) * 100)}%"></i></span><span class="val">${kat.f(p)}</span></a></li>`;
        return `<section class="card lead-card b-lead-card"><div class="b-lc-h"><h3>${kat.t}</h3><p class="muted small note${kat.note ? "" : " n-nic"}">${kat.note || "&nbsp;"}</p></div>
          <ol class="leaders">${r.slice(0, TOP).map(row).join("")}</ol>
          ${me && r.indexOf(me) >= TOP ? `<ol class="leaders b-mepos"><li class="b-gap">⋯</li>${row(me)}</ol>` : ""}
          <button class="b-full" data-kat="${kat.k}">Celé pořadí (${r.length}) ›</button></section>`;
      };
      el.innerHTML = `<div class="b-st-bar">
          <div class="seg"><button data-s="liga" class="${scope === "liga" ? "on" : ""}">Celá liga</button><button data-s="tym" class="${scope === "tym" ? "on" : ""}">${esc(teamName(mine))}</button></div>
          <label class="b-ja"><span>${HLEDANI ? "Zvýraznit hráče" : "Hledaný hráč"}</span><select id="b-ja"><option value="">– nikdo –</option>${myPs.map((p) => `<option value="${esc(p.id)}" ${p.id === ja ? "selected" : ""}>${esc(p.cislo || "")} ${esc(p.jmeno)}</option>`).join("")}</select></label>
        </div>
        ${ja && st.byPid.get(ja) ? `<p class="muted small b-ja-note">${esc(st.byPid.get(ja).jmeno)} je zvýrazněný oranžově, ostatní hráči ${esc(teamName(mine))} modře.</p>` : NOVY_VZHLED ? "" : `<p class="muted small b-ja-note">Vyber hledaného hráče a v každém pořadí uvidíš, kolikátý je.</p>`}
        <div class="lead-grid">${kats.map(card).join("")}</div>` + recordsHtml(scope, mine);
      el.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => { scope = b.dataset.s; localStorage.setItem("statsScope", scope); draw(); });
      el.querySelector("#b-ja").onchange = (e) => { if (e.target.value) localStorage.setItem(LS_JA, e.target.value); else localStorage.removeItem(LS_JA); pageStatsBeta(); };
      el.querySelectorAll("[data-kat]").forEach((b) => b.onclick = () => { history.pushState(null, "", `#/statistiky/${b.dataset.kat}`); sheet(b.dataset.kat, true); });
    };
    const sheet = (k, pushed) => {
      document.querySelector(".b-sheet")?.remove();
      const ps = st.players.filter((p) => scope === "liga" || p.tym === mine);
      const kat = STAT_KATS(scope === "liga" ? minGames() : 1, scope === "liga" ? 15 : 5).find((x) => x.k === k);
      if (!kat) return;
      const r = ranked(ps, kat);
      const me = r.find((x) => x.p.id === ja);
      const box = document.createElement("div");
      box.className = "b-sheet";
      box.innerHTML = `<div class="b-sheet-bg" data-close></div><div class="b-sheet-in" role="dialog" aria-label="${kat.t}">
        <div class="b-sheet-h"><div><b>${kat.t}</b><small class="muted">${scope === "liga" ? "celá liga" : esc(teamName(mine))} · ${r.length} hráčů${kat.note ? " · " + kat.note : ""}</small></div><button data-close aria-label="Zavřít">✕</button></div>
        ${me ? `<div class="b-sheet-me"><span>${esc(me.p.jmeno)} je <b>${me.rk}.</b> z ${r.length} · ${kat.f(me.p)}</span><button data-me>Najít</button></div>` : ""}
        <input class="b-sheet-q" type="search" placeholder="Hledat hráče nebo tým…" aria-label="Hledat">
        <div class="b-sheet-list"><table class="b-rank"><thead><tr><th>#</th><th class="l">Hráč</th><th>${kat.k === "th" ? "TH %" : "Hodnota"}</th><th class="x">${kat.k === "th" ? "dáno" : ""}</th><th>Z</th></tr></thead><tbody>
        ${r.map(({ p, rk }) => `<tr class="${cls(p)}" data-q="${esc((p.jmeno + " " + teamName(p.tym)).toLowerCase())}" data-pid="${esc(p.id)}"><td class="rk">${rk}.</td>
          <td class="l"><a href="#/hrac/${encodeURIComponent(p.id)}">${esc(p.jmeno)}</a><small>${esc(teamName(p.tym))}</small></td>
          <td class="v">${kat.f(p)}</td><td class="x">${esc(kat.x(p))}</td><td>${p.z}</td></tr>`).join("")}</tbody></table></div></div>`;
      document.body.appendChild(box);
      document.body.classList.add("b-noscroll");
      const close = () => { box.remove(); document.body.classList.remove("b-noscroll"); };
      box.querySelectorAll("[data-close]").forEach((x) => x.onclick = () => { if (pushed) history.back(); else { history.replaceState(null, "", "#/statistiky"); close(); } });
      box.querySelectorAll("a").forEach((a) => a.addEventListener("click", close));
      const q = box.querySelector(".b-sheet-q");
      q.oninput = () => { const t = q.value.trim().toLowerCase(); box.querySelectorAll("tbody tr").forEach((tr) => (tr.hidden = !!t && !tr.dataset.q.includes(t))); };
      const showMe = () => box.querySelector(`tr[data-pid="${CSS.escape(ja)}"]`)?.scrollIntoView({ block: "center" });
      const mb = box.querySelector("[data-me]"); if (mb) mb.onclick = showMe;
      if (me && r.indexOf(me) > 8) showMe();
      sheetClose = close;
      document.addEventListener("keydown", function esc1(e) { if (e.key === "Escape" && document.body.contains(box)) { box.querySelector("[data-close]").click(); } if (!document.body.contains(box)) document.removeEventListener("keydown", esc1); });
    };
    draw();
    if (open) sheet(open);
  }
  let sheetClose = null;

  // beta: v tabulkách vede na tým kliknutí kamkoli do řádku (odkazy uvnitř, např. forma, mají přednost)
  if (BETA) app.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-team]");
    if (!tr || e.target.closest("a, button")) return;
    location.hash = `#/tym/${tr.dataset.team}`;
  });

  // ---------- router ----------
  function route() {
    const h = location.hash.replace(/^#\/?/, "");
    const [page, arg, sub] = h.split("/").map(decodeURIComponent);
    const tab = page === "tabulka" || page === "tym" ? "tabulka" : page === "videa" || page === "nahrat" ? "videa" : page === "statistiky" || page === "hrac" ? "statistiky" : "zapasy";
    document.querySelectorAll(".tabbar a, .topnav a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
    if (sheetClose && document.querySelector(".b-sheet")) {
      sheetClose(); sheetClose = null;
      if (page === "statistiky" && !arg && app.querySelector(".b-st-bar")) return; // zavřené pořadí → zůstat na stránce
    }
    window.scrollTo(0, 0);
    app.dataset.page = page || "domu";
    if (BETA) brandBeta();
    if (BETA && page === "zapas" && arg) return pageGameBeta(arg, sub);
    if (BETA && !page) return pageHomeBeta();
    if (BETA && page === "tym" && arg) return arg === myTeam() && sub !== "hraci" ? (location.hash = "#/") : pageHomeBeta(arg, sub);
    if (BETA && page === "hrac" && arg) return pagePlayerBeta(arg);
    if (BETA && page === "statistiky") return pageStatsBeta(arg);
    if (page === "zapas" && arg) return pageGame(arg, sub);
    if (page === "tym" && arg) return pageTeam(arg, sub || "prehled");
    if (page === "hrac" && arg) return pagePlayer(arg);
    if (page === "statistiky") return pageStats();
    if (page === "tabulka") return pageTable();
    if (page === "videa") return pageVideos();
    if (page === "nahrat") return pageUpload(arg);
    return pageGames();
  }

  // Akce uložené z webu, které ještě nejsou v data/akce.json (zápis do repozitáře chvíli trvá)
  function ziveEntry(st, z) {
    return { ...(st || {}), akce: z.akce, ulozeno: z.cas, upraveno: z.cas.slice(0, 10), potvrzeno: z.akce.every((a) => a.stav) };
  }
  async function nactiZive() {
    const api = (state.config.video_api || "").replace(/\/$/, "");
    if (!api) return;
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 2000);
      const zive = await fetch(api + "/zive/akce", { signal: ctl.signal, cache: "no-store" }).then((r) => r.json());
      clearTimeout(t);
      for (const [id, z] of Object.entries(zive || {})) {
        const st = state.akce[id];
        const novejsi = !st || (st.ulozeno ? z.cas > st.ulozeno : z.cas.slice(0, 10) >= (st.upraveno || ""));
        if (novejsi && Array.isArray(z.akce)) state.akce[id] = ziveEntry(st, z);
      }
    } catch (_) { /* bez workeru se použije data/akce.json */ }
  }

  // „＋ Odkaz na YouTube“: s PINem se video přidá přes worker (bez GitHubu)
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest('a[href*="template=pridat-video.yml"]');
    if (!a || !localStorage.getItem("nahravani-pin") || !state.config.video_api) return;
    const m = /[?&]zapas=(\d+)/.exec(a.href);
    if (!m) return;
    e.preventDefault();
    ytSheet(m[1]);
  });
  function ytSheet(id) {
    const g = state.liga.zapasy.find((x) => x.id === id);
    const has = ((state.videa[id] || {}).videa || []).length;
    const box = document.createElement("div");
    box.className = "b-sheet";
    box.innerHTML = `<div class="b-sheet-bg" data-close></div><div class="b-sheet-in" role="dialog" aria-label="Přidat video z YouTube">
      <div class="b-sheet-h"><div><b>＋ Video z YouTube</b><small class="muted">${g ? esc(`${g.domaci.nazev} – ${g.hoste.nazev} · ${fmtShort(g.datum)}`) : id}</small></div><button data-close aria-label="Zavřít">✕</button></div>
      <form class="b-cal-list b-yt">
        <label><b>Odkazy na YouTube</b><small class="muted">Každé video na řádek, za odkaz můžeš napsat název (např. „1. poločas“).</small>
          <textarea name="videa" rows="3" required placeholder="https://youtu.be/xxxxxxxxxxx 1. poločas"></textarea></label>
        <label><b>Časové značky</b> <small class="muted">nepovinné – „12:34 trojka – Novák“, u více videí „2/5:10 …“</small>
          <textarea name="udalosti" rows="3"></textarea></label>
        ${has ? `<label class="b-yt-r"><input type="checkbox" name="nahradit"> Nahradit videa, která už u zápasu jsou (${has})</label>` : ""}
        <p class="b-yt-err" hidden></p>
        <button class="btn primary" type="submit">Přidat video</button>
      </form></div>`;
    document.body.appendChild(box);
    document.body.classList.add("b-noscroll");
    const close = () => { box.remove(); document.body.classList.remove("b-noscroll"); document.removeEventListener("keydown", k); };
    const k = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", k);
    box.querySelectorAll("[data-close]").forEach((x) => x.onclick = close);
    const f = box.querySelector("form"), err = box.querySelector(".b-yt-err");
    f.videa.focus();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const yt = /(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/)([\w-]{11})/;
      const lines = f.videa.value.split("\n").map((l) => l.trim()).filter(Boolean);
      const vids = lines.map((l) => { const m = yt.exec(l); return m && { youtube: `https://youtu.be/${m[1]}`, nazev: l.slice(m.index + m[0].length).replace(/^\S*/, "").trim() }; }).filter(Boolean);
      if (!vids.length) { err.textContent = "Nenašel jsem žádný odkaz na YouTube."; err.hidden = false; return; }
      const nahradit = f.nahradit && f.nahradit.checked;
      const body = `### Zápas\n\n${id}\n\n### Videa\n\n${lines.join("\n")}\n\n### Časové značky (nepovinné)\n\n${f.udalosti.value.trim() || "_No response_"}\n\n### Když už u zápasu videa jsou\n\n${nahradit ? "Nahradit existující" : "Přidat k existujícím"}\n`;
      const btn = f.querySelector("button[type=submit]");
      btn.disabled = true; btn.textContent = "Ukládám…"; err.hidden = true;
      try {
        const api = state.config.video_api.replace(/\/$/, "");
        const r = await fetch(api + "/api/video", { method: "POST", headers: { "x-pin": localStorage.getItem("nahravani-pin"), "content-type": "application/json" }, body: JSON.stringify({ zapas: id, body }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.chyba || `chyba ${r.status}`);
        // hned ukázat na webu; časové značky a trvalý zápis doplní workflow do pár minut
        const en = nahradit ? { videa: [], udalosti: [] } : { videa: [], udalosti: [], ...(state.videa[id] || {}) };
        const known = new Set(en.videa.map((v) => v.youtube));
        en.videa = [...en.videa, ...vids.filter((v) => !known.has(v.youtube)).map((v, i) => ({ ...v, nazev: v.nazev || `Část ${en.videa.length + i + 1}` }))];
        state.videa[id] = en;
        close();
        route();
      } catch (e2) {
        err.textContent = "Nepovedlo se: " + e2.message; err.hidden = false;
        btn.disabled = false; btn.textContent = "Přidat video";
      }
    };
  }

  async function init() {
    try {
      const [liga, videa, config, akce] = await Promise.all([
        getJSON("data/liga.json"),
        getJSON("data/videa.json").catch(() => ({})),
        getJSON("config.json").catch(() => ({})),
        getJSON("data/akce.json").catch(() => ({})),
      ]);
      state.liga = liga; state.videa = videa; state.config = config; state.akce = akce;
      await nactiZive();
      const appName = config.aplikace || liga.nazev;
      const ln = document.getElementById("liga-nazev"), ls = document.getElementById("liga-sezona");
      if (ln) ln.textContent = appName;
      if (ls) ls.textContent = BETA ? [liga.nazev, liga.kategorie, liga.sezona].filter(Boolean).join(" · ") : [config.tym_nazev, liga.nazev, liga.sezona].filter(Boolean).join(" · ");
      document.title = `${appName} – zápasy a videa`;
      window.addEventListener("hashchange", route);
      route();
    } catch (e) {
      app.innerHTML = `<p class="empty">Nepodařilo se načíst data. Zkus obnovit stránku.<br><small>${esc(e.message)}</small></p>`;
    }
    if (!IN_BETA_DIR && "serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  init();
})();
