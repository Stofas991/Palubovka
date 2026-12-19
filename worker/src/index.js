// Palubovka – nahrávání videí ze zápasů do Cloudflare R2.
//
// Telefon posílá video po kouscích (50 MB), takže zvládne i několik GB
// a při výpadku sítě se navazuje. Po nahrání všech částí se spustí
// GitHub Action „Zpracovat video“, která části spojí a najde akce.
//
//   POST /api/kontrola            ověření PINu
//   POST /api/mpu/start           {zapas, nazev, velikost} -> {key, uploadId}
//   PUT  /api/mpu/part?key&uploadId&n   tělo = kousek -> {etag}
//   POST /api/mpu/finish          {key, uploadId, parts:[{partNumber, etag}]}
//   POST /api/mpu/abort           {key, uploadId}
//   POST /api/zpracovat           {zapas, klice:[...]} -> spustí zpracování
//   POST /api/casti               {zapas} -> části nahrané k zápasu dřív
//   GET  /v/<klic>                přehrávání (podporuje Range, tj. přetáčení)
//   GET  /fronta                  videa čekající na zpracování (čte GitHub Action)
//   GET  /stav                    kolik místa v úložišti je zabráno
//   POST /api/misto               {velikost} -> vejde se nové video?
//   POST /api/sync                spustí stažení dat z ČBF (tlačítko na webu)
//   POST /push/prihlasit|odhlasit odběr upozornění do telefonu (viz dole)
//   POST /api/akce                {zapas, body, akce} -> uloží potvrzené akce (na webu hned)
//   POST /api/video               {zapas, body} -> přidá odkazy na YouTube
//   GET  /zive/akce               akce uložené z webu za poslední týden (web je bere místo starších)

const KUS = 50 * 1024 * 1024; // velikost kousku – musí sedět s webem

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (url.pathname.startsWith("/v/") && (req.method === "GET" || req.method === "HEAD")) return await serve(req, env, url);
      if (url.pathname === "/fronta" && req.method === "GET") return json(await fronta(env), 200, cors);
      if (url.pathname === "/stav" && req.method === "GET") return json(await misto(env, 0), 200, cors);
      if (url.pathname === "/zive/akce" && req.method === "GET") return json(await ziveAkce(env), 200, { ...cors, "cache-control": "no-store" });
      if (url.pathname.startsWith("/push/") && req.method === "POST") return json(await pushApi(req, env, url), 200, cors);
      if (!url.pathname.startsWith("/api/")) return new Response("Palubovka video", { headers: cors });
      if (!okPin(req, env)) return json({ chyba: "Špatný PIN" }, 401, cors);
      const r = await api(req, env, url);
      return json(r, 200, cors);
    } catch (e) {
      return json({ chyba: String(e.message || e) }, e.status || 500, cors);
    }
  },
  async scheduled(ev, env, ctx) {
    ctx.waitUntil(hlidat(env).then((r) => console.log(JSON.stringify(r)), (e) => console.log("chyba", e.message)));
  },
};

async function api(req, env, url) {
  const p = url.pathname;
  if (p === "/api/kontrola") return { ok: true };
  if (p === "/api/misto") return await misto(env, Number((await req.json()).velikost) || 0);
  if (p === "/api/mpu/start") {
    const b = await req.json();
    const zapas = cislo(b.zapas);
    const nazev = String(b.nazev || "video.mp4").normalize("NFKD").replace(/[^\w.-]+/g, "_").slice(-80);
    const m = await misto(env, Number(b.velikost) || 0);
    if (!m.vejde) throw chyba(m.zprava, 507);
    const key = `syrove/${zapas}/${Date.now()}-${nazev}`;
    const mpu = await env.VIDEA.createMultipartUpload(key, {
      httpMetadata: { contentType: b.typ || "video/mp4" },
      customMetadata: { zapas, puvodni: String(b.nazev || "").slice(0, 200),
        natoceno: String(b.natoceno || "").slice(0, 40), delka: String(Number(b.delka) || ""), zacatek: b.zacatek ? "1" : "" },
    });
    return { key, uploadId: mpu.uploadId, kus: KUS };
  }
  if (p === "/api/mpu/part" && req.method === "PUT") {
    const key = klic(url.searchParams.get("key")), n = Number(url.searchParams.get("n"));
    if (!(n >= 1 && n <= 10000)) throw chyba("Špatné číslo kousku", 400);
    const mpu = env.VIDEA.resumeMultipartUpload(key, url.searchParams.get("uploadId"));
    const part = await mpu.uploadPart(n, req.body);
    return { etag: part.etag, partNumber: part.partNumber };
  }
  if (p === "/api/mpu/finish") {
    const b = await req.json();
    const mpu = env.VIDEA.resumeMultipartUpload(klic(b.key), b.uploadId);
    const obj = await mpu.complete(b.parts);
    return { ok: true, key: obj.key, velikost: obj.size };
  }
  if (p === "/api/mpu/abort") {
    const b = await req.json();
    await env.VIDEA.resumeMultipartUpload(klic(b.key), b.uploadId).abort();
    return { ok: true };
  }
  if (p === "/api/casti") {
    // části nahrané k zápasu dřív (zůstávají 3 dny) – na webu jde k nim doplnit další
    const zapas = cislo((await req.json()).zapas);
    const l = await env.VIDEA.list({ prefix: `syrove/${zapas}/`, include: ["customMetadata"] });
    return {
      casti: l.objects.map((o) => ({
        key: o.key, velikost: o.size, nahrano: o.uploaded,
        natoceno: (o.customMetadata && o.customMetadata.natoceno) || "", delka: Number(o.customMetadata && o.customMetadata.delka) || 0,
        zacatek: !!(o.customMetadata && o.customMetadata.zacatek),
        nazev: (o.customMetadata && o.customMetadata.puvodni) || o.key.split("/").pop().replace(/^\d+-/, ""),
      })),
    };
  }
  if (p === "/api/zpracovat") {
    const b = await req.json();
    const zapas = cislo(b.zapas);
    const klice = (b.klice || []).map(klic);
    if (!klice.length || klice.length > 20) throw chyba("Chybí nahrané části", 400);
    for (const k of klice) if (!k.startsWith(`syrove/${zapas}/`) || !(await env.VIDEA.head(k))) throw chyba(`Soubor ${k} nenalezen`, 400);
    // zápas se zařadí do fronty; GitHub Action ji kontroluje každých 5 minut
    // test: zpracuje se celé, ale výsledek se uloží jen pod test/ a na web nepůjde
    const test = b.test === true;
    await env.VIDEA.put(`fronta/${zapas}.json`, JSON.stringify({ zapas, klice: klice.join(","), cas: new Date().toISOString(), pokusy: 0, ...(test ? { test } : {}) }),
      { httpMetadata: { contentType: "application/json" } });
    const sledovat = `https://github.com/${env.GH_REPO}/actions/workflows/zpracovat-video.yml`;
    if (!env.GH_TOKEN) return { ok: true, fronta: true, sledovat };
    // s tokenem se zpracování spustí hned
    const r = await fetch(`https://api.github.com/repos/${env.GH_REPO}/dispatches`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.GH_TOKEN}`,
        accept: "application/vnd.github+json",
        "user-agent": "palubovka-video",
      },
      body: JSON.stringify({ event_type: "zpracovat-video", client_payload: { zapas, klice: klice.join(","), test } }),
    });
    return { ok: true, fronta: true, hned: r.ok, sledovat };
  }
  if (p === "/api/sync") {
    const sledovat = `https://github.com/${env.GH_REPO}/actions/workflows/sync.yml`;
    if (!env.GH_TOKEN) throw chyba("Chybí token pro GitHub", 500);
    const r = await fetch(`https://api.github.com/repos/${env.GH_REPO}/dispatches`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.GH_TOKEN}`, accept: "application/vnd.github+json", "user-agent": "palubovka-video" },
      body: JSON.stringify({ event_type: "sync-cbf" }),
    });
    if (!r.ok) throw chyba(`GitHub odmítl spuštění (${r.status})`, 502);
    return { ok: true, sledovat };
  }
  if (p === "/api/akce" || p === "/api/video") return await zWebu(req, env, p === "/api/akce" ? "akce" : "video");
  throw chyba("Neznámá adresa", 404);
}

// Hlídání místa: hotová videa + výřezy (trvalé) se nesmí dostat přes LIMIT_GB.
// Nahrané surové části (syrove/) se po zpracování mažou, počítá se s nimi zvlášť.
async function misto(env, nove) {
  const limit = Number(env.LIMIT_GB || 9) * 1e9;
  let trvale = 0, syrove = 0, videa = 0, cursor;
  do {
    const l = await env.VIDEA.list({ cursor, limit: 1000 });
    for (const o of l.objects) {
      if (o.key.startsWith("syrove/")) syrove += o.size;
      else trvale += o.size;
      if (o.key.startsWith("zapasy/")) videa++;
    }
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  const odhad = Math.min(nove * 0.8, 5e9) + 1e8; // výsledné video (HD + úsporná SD) bývá menší než originál z telefonu
  const vejde = trvale + odhad <= limit && syrove + nove <= 25e9;
  const gb = (x) => Math.round(x / 1e8) / 10;
  return {
    pouzito_gb: gb(trvale), syrove_gb: gb(syrove), limit_gb: gb(limit), videi: videa, vejde,
    zprava: vejde ? "" : trvale + odhad > limit
      ? `Úložiště je skoro plné (${gb(trvale)} z ${gb(limit)} GB). Je potřeba smazat starší videa.`
      : "Čeká moc nezpracovaných nahrávek, zkus to později.",
  };
}

async function fronta(env) {
  const l = await env.VIDEA.list({ prefix: "fronta/" });
  const out = [];
  for (const o of l.objects) {
    const x = await env.VIDEA.get(o.key);
    if (x) { const j = await x.json(); if ((j.pokusy || 0) < 3) out.push(j); }
  }
  return out.sort((a, b) => a.cas.localeCompare(b.cas));
}

// Přehrávání s podporou Range (přetáčení ve videu).
async function serve(req, env, url) {
  const key = klic(decodeURIComponent(url.pathname.slice(3)));
  if (!key.startsWith("zapasy/")) return new Response("Nenalezeno", { status: 404 });
  const obj = await env.VIDEA.get(key, { range: req.headers, onlyIf: req.headers });
  if (!obj) return new Response("Nenalezeno", { status: 404 });
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set("etag", obj.httpEtag);
  h.set("accept-ranges", "bytes");
  h.set("cache-control", "public, max-age=86400");
  h.set("access-control-allow-origin", "*");
  if (!("body" in obj)) return new Response(null, { status: 304, headers: h });
  let status = 200;
  if (obj.range && req.headers.has("range")) {
    const off = obj.range.offset ?? obj.size - obj.range.suffix;
    const len = obj.range.length ?? obj.size - off;
    h.set("content-range", `bytes ${off}-${off + len - 1}/${obj.size}`);
    h.set("content-length", String(len));
    status = 206;
  } else h.set("content-length", String(obj.size));
  return new Response(req.method === "HEAD" ? null : obj.body, { status, headers: h });
}

function okPin(req, env) {
  const a = req.headers.get("x-pin") || "", b = env.PIN || "";
  if (!b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function corsHeaders(req, env) {
  const o = req.headers.get("origin") || "";
  const ok = (env.POVOLENE_ORIGINY || "").split(",").map((s) => s.trim()).includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
  return {
    "access-control-allow-origin": ok ? o : "https://palubovka.cz",
    "access-control-allow-methods": "GET,HEAD,POST,PUT,OPTIONS",
    "access-control-allow-headers": "content-type,x-pin,range",
    "access-control-expose-headers": "etag,content-range,content-length",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}
const json = (o, status, h) => new Response(JSON.stringify(o), { status, headers: { ...h, "content-type": "application/json; charset=utf-8" } });
const chyba = (m, status) => Object.assign(new Error(m), { status });
const cislo = (x) => { const s = String(x || ""); if (!/^\d{3,9}$/.test(s)) throw chyba("Špatné číslo zápasu", 400); return s; };
const klic = (k) => { const s = String(k || ""); if (!/^(syrove|zapasy)\/\d+\/[\w.-]+$/.test(s)) throw chyba("Špatný klíč souboru", 400); return s; };

// ---------------------------------------------------------------------------
// Upozornění do telefonu (Web Push): „výsledek je venku“, „video je venku“.
//
//   POST /push/prihlasit   {sub, tym}  – telefon se přihlásí k odběru (bez PINu)
//   POST /push/odhlasit    {endpoint}
//   cron každých 10 min    – porovná data webu s minulým stavem a pošle novinky
//
// Odběry leží v R2 pod push/subs/, stav pod push/stav.json.
// Tajný klíč VAPID_JWK (ES256) je secret workeru; veřejná část je v app.js.

const WEB = "https://palubovka.cz";
const PUSH_HOSTY = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w.-]+\.push\.apple\.com|[\w.-]+\.notify\.windows\.com|[\w.-]+\.push\.services\.mozilla\.com)$/;

async function pushApi(req, env, url) {
  const b = await req.json().catch(() => ({}));
  if (url.pathname === "/push/prihlasit") {
    const sub = b.sub || {}, k = sub.keys || {};
    let host = "";
    try { const u = new URL(sub.endpoint); host = u.protocol === "https:" ? u.hostname : ""; } catch {}
    if (!PUSH_HOSTY.test(host) || !k.p256dh || !k.auth || JSON.stringify(sub).length > 1500) throw chyba("Neplatný odběr", 400);
    const tym = String(b.tym || "");
    if (!/^\d{3,9}$/.test(tym)) throw chyba("Neplatný tým", 400);
    const rec = { sub: { endpoint: sub.endpoint, keys: { p256dh: k.p256dh, auth: k.auth } }, tym, od: new Date().toISOString() };
    await env.VIDEA.put(`push/subs/${await hash(sub.endpoint)}.json`, JSON.stringify(rec));
    // uvítací upozornění – hned je vidět, že to funguje
    const r = await poslat(env, rec.sub, { title: "Upozornění zapnutá 🏀", body: "Dáme vědět, až bude venku výsledek nebo video ze zápasu.", url: `${WEB}/#/` });
    return { ok: true, test: r.status };
  }
  if (url.pathname === "/push/odhlasit") {
    if (!b.endpoint) throw chyba("Chybí endpoint", 400);
    await env.VIDEA.delete(`push/subs/${await hash(String(b.endpoint))}.json`);
    return { ok: true };
  }
  throw chyba("Neznámá adresa", 404);
}

async function hlidat(env) {
  const t = Date.now();
  const [liga, videa] = await Promise.all([
    fetch(`${WEB}/data/liga.json?t=${t}`).then((r) => r.json()),
    fetch(`${WEB}/data/videa.json?t=${t}`).then((r) => r.json()),
  ]);
  const hotove = liga.zapasy.filter((g) => g.skore && !g.live).map((g) => g.id);
  const sVideem = Object.keys(videa).filter((id) => /^\d+$/.test(id) && (videa[id].videa || []).length);
  const o = await env.VIDEA.get("push/stav.json");
  const stav = o ? await o.json() : null;
  await env.VIDEA.put("push/stav.json", JSON.stringify({ vysledky: hotove, videa: sVideem, cas: new Date().toISOString() }));
  if (!stav) return { prvni: true };
  const noveV = hotove.filter((id) => !stav.vysledky.includes(id));
  const noveVid = sVideem.filter((id) => !stav.videa.includes(id));
  if (!noveV.length && !noveVid.length) return { nic: true };

  const zap = Object.fromEntries(liga.zapasy.map((g) => [g.id, g]));
  const kratce = (n) => String(n || "").replace(/^(TJ|BK|BC|SK|Sokol|Basketbal|Basket)\s+/i, "");
  const udalosti = [];
  for (const id of noveV) {
    const g = zap[id]; if (!g) continue;
    udalosti.push({ g, druh: "vysledek" });
  }
  for (const id of noveVid) {
    const g = zap[id]; if (!g) continue;
    udalosti.push({ g, druh: "video" });
  }
  const subs = [];
  let cursor;
  do {
    const l = await env.VIDEA.list({ prefix: "push/subs/", cursor });
    for (const x of l.objects) { const r = await env.VIDEA.get(x.key); if (r) subs.push({ key: x.key, ...(await r.json()) }); }
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);

  let poslano = 0, smazano = 0;
  for (const s of subs) {
    const moje = udalosti.filter((u) => [u.g.domaci.id, u.g.hoste.id].map(String).includes(s.tym));
    if (!moje.length) continue;
    // jedno upozornění na odběratele (víc novinek se spojí)
    const u = moje[moje.length - 1], g = u.g;
    const doma = String(g.domaci.id) === s.tym;
    const my = doma ? g.domaci : g.hoste, oni = doma ? g.hoste : g.domaci;
    const sk = g.skore ? (doma ? g.skore : [g.skore[1], g.skore[0]]) : null;
    let title, body;
    if (u.druh === "vysledek") {
      title = sk ? `${sk[0] > sk[1] ? "Výhra" : "Prohra"} ${sk[0]}:${sk[1]} 🏀` : "Výsledek je venku 🏀";
      body = `${kratce(my.nazev)} – ${kratce(oni.nazev)}. Mrkni na statistiky.`;
    } else {
      title = "Video ze zápasu je venku 🎬";
      body = `${kratce(my.nazev)} – ${kratce(oni.nazev)}${sk ? ` (${sk[0]}:${sk[1]})` : ""}. Koše a akce najdeš u zápasu.`;
    }
    if (moje.length > 1) body += ` (+${moje.length - 1} další novinka)`;
    try {
      const r = await poslat(env, s.sub, { title, body, url: `${WEB}/#/zapas/${g.id}`, tag: `${u.druh}-${g.id}` });
      if (r.status === 404 || r.status === 410) { await env.VIDEA.delete(s.key); smazano++; }
      else if (r.ok) poslano++;
    } catch {}
  }
  return { udalosti: udalosti.length, poslano, smazano };
}

// --- Web Push: šifrování (RFC 8291, aes128gcm) a podpis VAPID (RFC 8292) ---
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hash(s) { return b64u(await crypto.subtle.digest("SHA-256", enc.encode(s))).slice(0, 32); }
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
async function sifrovat(sub, data) {
  const uaPub = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const ua = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: ua }, as.privateKey, 256));
  const ikm = await hkdf(auth, ecdh, cat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(data, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return cat(salt, rs, new Uint8Array([65]), asPub, ct);
}
async function vapid(env, endpoint) {
  const jwk = JSON.parse(env.VAPID_JWK);
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://palubovka.cz" })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${claims}`));
  const pub = b64u(cat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${pub}`;
}
async function poslat(env, sub, zprava) {
  const body = await sifrovat(sub, enc.encode(JSON.stringify(zprava)));
  return fetch(sub.endpoint, {
    method: "POST",
    headers: { authorization: await vapid(env, sub.endpoint), ttl: "86400", urgency: "normal", "content-encoding": "aes128gcm", "content-type": "application/octet-stream" },
    body,
  });
}

// ---------------------------------------------------------------------------
// Ukládání z webu bez GitHubu: změna jde do R2 (zive/fronta/), na webu je vidět hned
// (akce přes GET /zive/akce) a workflow „Uložit změny z webu“ ji v pozadí zapíše do repozitáře.
async function zWebu(req, env, druh) {
  const b = await req.json();
  const zapas = cislo(b.zapas);
  const body = String(b.body || "");
  if (!body || body.length > 300000) throw chyba("Prázdný nebo příliš dlouhý zápis", 400);
  const cas = new Date().toISOString();
  await env.VIDEA.put(`zive/fronta/${cas.replace(/[:.]/g, "-")}-${druh}-${zapas}.json`, JSON.stringify({ druh, zapas, body, cas }));
  if (druh === "akce") {
    if (!Array.isArray(b.akce) || b.akce.length > 2000) throw chyba("Špatný seznam akcí", 400);
    await env.VIDEA.put(`zive/akce/${zapas}.json`, JSON.stringify({ akce: b.akce, cas }));
  }
  let hned = false;
  if (env.GH_TOKEN) {
    const r = await fetch(`https://api.github.com/repos/${env.GH_REPO}/dispatches`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.GH_TOKEN}`, accept: "application/vnd.github+json", "user-agent": "palubovka-video" },
      body: JSON.stringify({ event_type: "ulozit-web", client_payload: { druh, zapas } }),
    });
    hned = r.ok;
  }
  return { ok: true, cas, hned };
}

async function ziveAkce(env) {
  const od = new Date(Date.now() - 7 * 864e5).toISOString(), out = {};
  const l = await env.VIDEA.list({ prefix: "zive/akce/" });
  for (const o of l.objects) {
    const x = await env.VIDEA.get(o.key);
    if (!x) continue;
    const j = await x.json();
    if (j.cas >= od) out[o.key.slice(10, -5)] = j;
    else await env.VIDEA.delete(o.key);
  }
  return out;
}
