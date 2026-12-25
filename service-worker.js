const CACHE_NAME = "comfortstudy-v40-unificado";
const APP_SHELL = [
  "./", "./index.html", "./index_2.html", "./cadastro.html",
  "./recuperar-senha.html", "./auth-visual.css", "./theme-controller.js", "./theme-controller.js?v=20261224-unificado", "./comfort-aurora.css", "./comfort-aurora.css?v=20261224-unificado", "./extras.js?v=20261224-aurora", "./style_dashboard.css", "./script.js", "./support.js",
  "./auth.js", "./extras.js", "./official-upgrades.js", "./extras.css", "./firebase-config-v2.js", "./firebase-init.js", "./cloud-sync.js",
  "./auth-visual.css?v=20261130-3", "./creative-redesign.css?v=20261120-visual-2", "./extras.css?v=20261119-design-1", "./futuristic-experience.css?v=20261126-2", "./icons/brand-mark.png?v=20261130-3", "./icons/icon-192.png?v=20261130-3", "./mobile-layout-fix.css?v=20261213-1", "./official-finish.css?v=20261130-3", "./official-upgrades.js?v=20261224-aurora", "./visual-polish.css?v=20261124-1", "./visual-system-v3.css?v=20261126-1",
  "./creative-redesign.css", "./visual-polish.css", "./visual-system-v3.css", "./futuristic-experience.css", "./mobile-layout-fix.css", "./official-finish.css", "./manifest.json", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/brand-mark.png", "./icons/brand-logo.png"
];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL.map(path => new Request(path, { cache: "reload" })))).then(() => self.skipWaiting()));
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

