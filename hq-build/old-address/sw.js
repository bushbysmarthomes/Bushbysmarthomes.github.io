/* The old address of Huso HQ (30 Dec 2026): takes itself away. A phone that never opens the old page again still stops getting alerts here. */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) {
  e.waitUntil(self.registration.pushManager.getSubscription().then(function (s) { return s ? s.unsubscribe() : null; }).catch(function () { /* none */ })
    .then(function () { return self.registration.unregister(); }));
});
