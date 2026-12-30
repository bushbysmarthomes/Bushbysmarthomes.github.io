/* The old address of Huso HQ (30 Dec 2026). HQ and the customer app shared one browser store here, so this page empties HQ's part of it:
   every "bushby-status:" entry (Healthchecks keys, hub sign-ins, the Ask HQ password, settings), the alert sign-up and HQ's service worker.
   The customer app's own sign-ins, on the same address, are left alone. */
(function () {
  "use strict";
  var NAME = /^bushby-status:/, NEW = "https://hq.husohost.co.uk/";
  function names(s) { var out = []; for (var i = 0; i < s.length; i++) if (NAME.test(s.key(i))) out.push(s.key(i)); return out; }
  function empty(get) {
    try { var s = get(); names(s).forEach(function (n) { s.removeItem(n); }); return names(s).length === 0; } catch (e) { return false; }
  }
  // Studio's code used to open ?hub=huso-xxxx: take it along
  var hub = /[?&]hub=((?:huso|bsh)-[a-z0-9]{3,12})(?:&|$)/i.exec(location.search);
  if (hub) document.getElementById("go").href = NEW + "?hub=" + hub[1].toLowerCase();

  function worker() {
    if (!("serviceWorker" in navigator)) return Promise.resolve(true);
    return navigator.serviceWorker.getRegistrations().then(function (all) {
      return Promise.all(all.filter(function (r) { return new URL(r.scope).pathname === "/app/status/"; }).map(function (r) {
        return (r.pushManager ? r.pushManager.getSubscription() : Promise.resolve(null)).then(function (s) { return s ? s.unsubscribe() : true; })
          .catch(function () { return false; }).then(function (off) { return r.unregister().then(function (gone) { return off && gone; }); });
      }));
    }).then(function (ok) { return ok.every(Boolean); }, function () { return false; });
  }
  // The phone may have the Ask HQ password in its password manager for this address: don't hand it to a page without asking
  try { if (navigator.credentials && navigator.credentials.preventSilentAccess) navigator.credentials.preventSilentAccess().catch(function () {}); } catch (e) { /* not there */ }

  function clear() {
    var a = empty(function () { return localStorage; }), b = empty(function () { return sessionStorage; });
    return worker().then(function (c) {
      document.getElementById("done").textContent = a && b && c ? "Everything HQ had saved in this browser is cleared, and its alerts here are off."
        : "Some of what HQ saved here couldn't be cleared. In the browser's settings, delete the site data for " + location.hostname + ". That signs you out of the Huso app in this browser too.";
      document.documentElement.setAttribute("data-cleared", a && b && c ? "yes" : "no");
    });
  }
  clear();
  addEventListener("pageshow", function (e) { if (e.persisted) clear(); });
  addEventListener("storage", function (e) { if (e.key && NAME.test(e.key) && e.newValue !== null) clear(); });   // an old HQ still open in another tab
})();
