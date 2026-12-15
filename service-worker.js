const CACHE_NAME = "comfortstudy-v38";
const APP_SHELL = [
  "./", "./index.html", "./index_2.html", "./cadastro.html",
  "./recuperar-senha.html", "./style_dashboard.css", "./script.js", "./support.js",
  "./auth.js", "./extras.js", "./official-upgrades.js", "./extras.css", "./firebase-config-v2.js", "./firebase-init.js", "./cloud-sync.js",
  "./creative-redesign.css", "./visual-polish.css", "./visual-system-v3.css", "./futuristic-experience.css", "./mobile-layout-fix.css", "./official-finish.css", "./dark-total-black.css", "./manifest.json", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/brand-mark.png", "./icons/brand-logo.png"
];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("comfortstudy-") && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // NavegaÃ§Ãµes tentam a versÃ£o publicada primeiro para evitar HTML antigo preso no cache.
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then(response => {
      const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {}); return response;
    }).catch(() => caches.match(request).then(cached => cached || caches.match("./index.html"))));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {}); }
    return response;
  })));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const client of list) if ("focus" in client) return client.focus();
    return clients.openWindow("./index.html");
  }));
});

