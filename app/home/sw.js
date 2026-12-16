// Huso web app: shows alerts on an iPhone that has Huso on its Home Screen (16 Dec 2026).
// It only handles alerts. It never stores or intercepts pages, so it can't leave anyone on an old version.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json() || {}; } catch (err) {}
  // iOS withdraws permission if a message arrives and nothing is shown, so always show something
  e.waitUntil(self.registration.showNotification(d.title || "Huso", {
    body: d.body || "Open Huso to see what's happened at home.",
    tag: d.tag || undefined,
    icon: "../icons/huso-dark-icon-192.png",
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window" });
    if (open.length) return open[0].focus();
    return self.clients.openWindow(self.registration.scope);
  })());
});
