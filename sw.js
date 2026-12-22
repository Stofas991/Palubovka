// Jednoduchý service worker: aplikace funguje i při slabém signálu v hale.
// Data (JSON) se berou nejdřív ze sítě, při výpadku z mezipaměti.
const CACHE = "palubovka-v46";
const SHELL = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest", "assets/icon.svg", "beta/beta.css", "beta/novy.css", "assets/logo-bilovice.png", "assets/favicon.png", "assets/palubovka.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

// Upozornění „výsledek / video je venku“ – posílá je worker palubovka-video.
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Palubovka", {
    body: d.body || "", tag: d.tag, data: { url: d.url || "./" },
    icon: "assets/icon-192.png", badge: "assets/icon-192.png", lang: "cs",
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./", self.location.href).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const w = list.find((c) => new URL(c.url).origin === self.location.origin);
    if (w) return w.navigate(url).then((c) => (c || w).focus()).catch(() => w.focus());
    return self.clients.openWindow(url);
  }));
});
