/* Palubovka – jednoduchá webová aplikace bez build kroku.
 * Data: data/liga.json (rozpis + tabulka, ze svazu ČBF), data/zapasy/<id>.json (statistiky),
 *       data/videa.json (odkazy na YouTube a časové značky), config.json.
 */
(() => {
  "use strict";

  const app = document.getElementById("app");
  const state = { liga: null, videa: {}, config: {}, boxes: new Map() };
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
  const myTeam = () => localStorage.getItem(LS_TEAM) ?? (state.config.vychozi_tym || "");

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
  const videoFor = (id) => state.videa[id] && (state.videa[id].videa || []).some((v) => ytId(v.youtube)) ? state.videa[id] : null;

  async function getJSON(url) {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) throw new Error(url + " " + r.status);
    return r.json();
  }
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
    let html = `<h2 class="section">Zápasy se záznamem</h2>`;
    html += games.length ? games.map((g) => gameCard(g, myTeam())).join("") : `<p class="empty">Zatím tu nejsou žádná videa.</p>`;
    app.innerHTML = html + footer();
  }

  function pageTable() {
    const mine = myTeam();
    const rows = state.liga.tabulka.map((t) => `
      <tr class="${t.id === mine ? "mine" : ""}">
        <td>${t.poradi}.</td>
        <td class="l"><a href="#/tym/${t.id}">${esc(t.nazev)}</a></td>
        <td>${t.z}</td><td>${t.v}</td><td>${t.p}</td>
        <td class="hide-sm">${t.dal}:${t.dostal}</td><td><strong>${t.body}</strong></td>
        <td class="l">${formBadges(t.id)}</td>
      </tr>`).join("");
    app.innerHTML = `<h2 class="section">Tabulka</h2>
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
    document.getElementById("setmine").onclick = () => { localStorage.setItem(LS_TEAM, myTeam() === id ? "" : id); pageTeam(id, tab); };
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
    return `<div class="card pad prog">
      <div class="legend"><span><i class="sw s1"></i>${esc(g.domaci.nazev)}</span><span><i class="sw s2"></i>${esc(g.hoste.nazev)}</span></div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Průběh skóre po čtvrtinách">${grid.join("")}${xs}
        ${line(0, "s1", g.domaci)}${line(1, "s2", g.hoste)}
        <text x="${x(4) + 8}" y="${ya + 4 + sep[0]}" class="lbl">${g.skore[0]}</text>
        <text x="${x(4) + 8}" y="${yb + 4 + sep[1]}" class="lbl">${g.skore[1]}</text>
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

  async function pageGame(id) {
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
        ${addUrl ? `<a class="btn ${v ? "" : "primary"}" href="${addUrl}" target="_blank" rel="noopener">＋ Přidat video</a>` : ""}
      </div>
      <div id="box"></div>` + footer();

    if (v) renderVideo(v, g);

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
      el.innerHTML = mvpHtml + team(g.domaci) + team(g.hoste) +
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

  async function renderVideo(v, g) {
    const el = document.getElementById("video");
    const vids = v.videa.map((x) => ({ ...x, id: ytId(x.youtube) })).filter((x) => x.id);
    const events = (v.udalosti || []).map((e) => ({ ...e, s: toSec(e.cas), v: e.video || 0 }))
      .sort((x, y) => x.v - y.v || x.s - y.s);
    const players = [...new Set(events.map((e) => e.hrac).filter(Boolean))].sort((x, y) => x.localeCompare(y, "cs"));
    let current = 0, filter = "";

    el.innerHTML = `
      <div class="player-wrap"><div id="yt"></div></div>
      ${vids.length > 1 ? `<div class="parts">${vids.map((x, i) => `<button data-i="${i}" class="${i === 0 ? "on" : ""}">${esc(x.nazev || `Část ${i + 1}`)}</button>`).join("")}</div>` : ""}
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

    const YT = await loadYT();
    const player = new YT.Player("yt", {
      videoId: vids[0].id,
      host: "https://www.youtube-nocookie.com",
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
    });
    const select = (i, start = 0, autoplay = false) => {
      el.querySelectorAll(".parts button").forEach((b) => b.classList.toggle("on", Number(b.dataset.i) === i));
      if (i !== current) {
        current = i;
        autoplay ? player.loadVideoById({ videoId: vids[i].id, startSeconds: start }) : player.cueVideoById({ videoId: vids[i].id, startSeconds: start });
      } else {
        player.seekTo(start, true); if (autoplay) player.playVideo();
      }
    };
    el.querySelectorAll(".parts button").forEach((b) => b.onclick = () => select(Number(b.dataset.i)));
    el.querySelectorAll(".chip").forEach((c) => c.onclick = () => {
      filter = c.dataset.p; el.querySelectorAll(".chip").forEach((x) => x.classList.toggle("on", x === c)); drawEvents();
    });
    el.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-e]");
      if (!b) return;
      const e = events[Number(b.dataset.e)];
      select(e.v, Math.max(0, e.s - 3), true); // 3 s před akcí
      document.querySelector(".player-wrap").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function footer() {
    const upd = state.liga.aktualizovano ? new Date(state.liga.aktualizovano) : null;
    return `<p class="footer">Data: Česká basketbalová federace (cz.basketball)${upd ? ` · aktualizováno ${upd.toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}</p>`;
  }

  // ---------- router ----------
  function route() {
    const h = location.hash.replace(/^#\/?/, "");
    const [page, arg, sub] = h.split("/").map(decodeURIComponent);
    const tab = page === "tabulka" || page === "tym" ? "tabulka" : page === "videa" ? "videa" : page === "statistiky" || page === "hrac" ? "statistiky" : "zapasy";
    document.querySelectorAll(".tabbar a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
    window.scrollTo(0, 0);
    if (page === "zapas" && arg) return pageGame(arg);
    if (page === "tym" && arg) return pageTeam(arg, sub || "prehled");
    if (page === "hrac" && arg) return pagePlayer(arg);
    if (page === "statistiky") return pageStats();
    if (page === "tabulka") return pageTable();
    if (page === "videa") return pageVideos();
    return pageGames();
  }

  async function init() {
    try {
      const [liga, videa, config] = await Promise.all([
        getJSON("data/liga.json"),
        getJSON("data/videa.json").catch(() => ({})),
        getJSON("config.json").catch(() => ({})),
      ]);
      state.liga = liga; state.videa = videa; state.config = config;
      const appName = config.aplikace || liga.nazev;
      document.getElementById("liga-nazev").textContent = appName;
      document.getElementById("liga-sezona").textContent = [config.tym_nazev, liga.nazev, liga.sezona].filter(Boolean).join(" · ");
      document.title = `${appName} – zápasy a videa`;
      window.addEventListener("hashchange", route);
      route();
    } catch (e) {
      app.innerHTML = `<p class="empty">Nepodařilo se načíst data. Zkus obnovit stránku.<br><small>${esc(e.message)}</small></p>`;
    }
    if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  init();
})();
