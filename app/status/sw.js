/* Huso HQ: shows the alerts sent by hq-alerts (23 Dec 2026). It keeps no copy of the page and never touches its loading. */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("push", function (e) {
  var m = {}; try { m = e.data.json() || {}; } catch (x) { /* shown with the words below */ }
  e.waitUntil(self.registration.showNotification(m.title || "Huso HQ", { body: m.body || "Open HQ to see what changed.", tag: m.tag || "hq", renotify: true,
    icon: "../icons/hq-bold-icon-192.png", badge: "../icons/hq-bold-icon-192.png" }));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (all) {
    var c = all.filter(function (x) { return new URL(x.url).pathname === "/app/status/"; })[0];
    return c ? c.focus() : self.clients.openWindow("/app/status/");
  }));
});
