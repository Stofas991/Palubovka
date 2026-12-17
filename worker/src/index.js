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
      if (!url.pathname.startsWith("/api/")) return new Response("Palubovka video", { headers: cors });
      if (!okPin(req, env)) return json({ chyba: "Špatný PIN" }, 401, cors);
      const r = await api(req, env, url);
      return json(r, 200, cors);
    } catch (e) {
      return json({ chyba: String(e.message || e) }, e.status || 500, cors);
    }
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
    // části nahrané k zápasu dřív (zůstávají 14 dní) – na webu jde k nim doplnit další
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
  const odhad = Math.min(nove * 0.6, 2.5e9) + 1e8; // výsledné video bývá menší než originál z telefonu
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
