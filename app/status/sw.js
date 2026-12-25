/* Huso HQ: shows the alerts sent by hq-alerts (23 Dec 2026). It keeps no copy of the page and never touches its loading. */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("push", function (e) {
  var m = {}; try { m = e.data.json() || {}; } catch (x) { /* shown with the words below */ }
  /* 25 Dec 2026: "offline" and "back" came with the same tag, so "back" replaced "offline" and Matt never saw it.
     Each kind now has its own tag, and an offline alert stays on screen until it's tapped. */
  var title = String(m.title || "Huso HQ"), kind = m.kind || (/ is back$/.test(title) ? "back" : / is offline$|^No home is answering/.test(title) ? "down" : "");
  e.waitUntil(self.registration.showNotification(title, { body: m.body || "Open HQ to see what changed.", tag: (m.tag || "hq") + (kind ? "-" + kind : ""), renotify: true,
    requireInteraction: kind === "down", icon: "../icons/hq-bold-icon-192.png", badge: "../icons/hq-bold-icon-192.png" }));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (all) {
    var c = all.filter(function (x) { return new URL(x.url).pathname === "/app/status/"; })[0];
    return c ? c.focus() : self.clients.openWindow("/app/status/");
  }));
});
