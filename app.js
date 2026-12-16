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
    html += games.length ? games.map(gameCard).join("") : `<p class="empty">Zatím tu nejsou žádná videa.</p>`;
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

  async function pageTeam(id) {
    const t = state.liga.tabulka.find((x) => x.id === id);
    const games = state.liga.zapasy.filter((g) => g.domaci.id === id || g.hoste.id === id);
    const name = t ? t.nazev : (games[0] && (games[0].domaci.id === id ? games[0].domaci.nazev : games[0].hoste.nazev)) || "Tým";
    const played = games.filter((g) => g.skore);
    const upcoming = games.filter((g) => !g.skore);
    app.innerHTML = `<a class="back" href="#/tabulka">‹ Tabulka</a>
      <div class="card pad"><h2 style="margin:0">${esc(name)}</h2>
      ${t ? `<p class="muted small" style="margin:6px 0 0">${t.poradi}. místo · ${t.v} výher, ${t.p} proher · skóre ${t.dal}:${t.dostal}</p>` : ""}
      ${formBadges(id, 5, true) ? `<div class="formrow"><span class="muted small">Forma</span>${formBadges(id, 5, true)}<span class="muted small">${streak(id)}</span></div>` : ""}
      <div class="links"><button class="btn ${myTeam() === id ? "" : "primary"}" id="setmine">${myTeam() === id ? "✓ Můj tým" : "Nastavit jako můj tým"}</button></div></div>
      <h2 class="section">Hráči v sezóně</h2><div class="card scroll" id="roster"><p class="loading">Počítám statistiky…</p></div>
      ${upcoming.length ? `<h2 class="section">Program</h2>${upcoming.map((g) => gameCard(g, id)).join("")}` : ""}
      ${played.length ? `<h2 class="section">Odehrané</h2>${played.slice().reverse().map((g) => gameCard(g, id)).join("")}` : ""}` + footer();
    document.getElementById("setmine").onclick = () => { localStorage.setItem(LS_TEAM, myTeam() === id ? "" : id); pageTeam(id); };

    const boxes = await Promise.all(played.map((g) => box(g.id)));
    const agg = new Map();
    for (const b of boxes) {
      if (!b) continue;
      for (const p of b.hraci.filter((p) => p.tym === id)) {
        const k = p.hrac_id || p.jmeno;
        const a = agg.get(k) || { jmeno: p.jmeno, cislo: p.cislo, z: 0, body: 0, tri: 0, tv: 0, tvp: 0, fauly: 0 };
        a.z++; a.body += p.body; a.tri += p.tri; a.tv += p.tv; a.tvp += p.tv_pokusy; a.fauly += p.fauly; a.cislo = p.cislo;
        agg.set(k, a);
      }
    }
    const list = [...agg.values()].sort((x, y) => y.body - x.body);
    const el = document.getElementById("roster");
    if (!el) return;
    el.innerHTML = list.length ? `<table><thead><tr><th class="l">Hráč</th><th>Z</th><th>Body</th><th>Ø</th><th>3b</th><th>TH</th><th>F</th></tr></thead><tbody>${
      list.map((p) => `<tr><td class="l">${p.cislo ? `<span class="muted">${esc(p.cislo)}</span> ` : ""}${esc(p.jmeno)}</td><td>${p.z}</td><td><strong>${p.body}</strong></td><td>${(p.body / p.z).toFixed(1)}</td><td>${p.tri}</td><td>${p.tv}/${p.tvp}</td><td>${p.fauly}</td></tr>`).join("")
    }</tbody></table>` : `<p class="empty">Statistiky zatím nejsou.</p>`;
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
    const addUrl = repo && !repo.startsWith("VLASTNIK/")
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
          ps.map((p) => `<tr><td class="l"><span class="muted">${esc(p.cislo)}</span> ${esc(p.jmeno)}</td><td><strong>${p.body}</strong></td><td>${p.tri}</td><td>${p.tv}/${p.tv_pokusy}</td><td>${p.fauly}</td></tr>`).join("")
        }</tbody></table></div>`;
      };
      el.innerHTML = team(g.domaci) + team(g.hoste) +
        (bx.rozhodci && bx.rozhodci.length ? `<p class="muted small">Rozhodčí: ${bx.rozhodci.map(esc).join(", ")}</p>` : "");
    }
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
    const [page, arg] = h.split("/");
    const tab = page === "tabulka" || page === "tym" ? "tabulka" : page === "videa" ? "videa" : "zapasy";
    document.querySelectorAll(".tabbar a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
    window.scrollTo(0, 0);
    if (page === "zapas" && arg) return pageGame(arg);
    if (page === "tym" && arg) return pageTeam(arg);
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
