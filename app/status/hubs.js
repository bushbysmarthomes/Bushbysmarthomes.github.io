/* Bushby Status: one-tap updates. Talks to a home's own Home Assistant.
   Matt signs in on the hub's own login page (Home Assistant's normal sign-in). The hub address and
   the sign-in tokens are kept in this browser only (localStorage), never in GitHub or Notion.
   Needs on each hub: the bushby_updates.yaml package, and this site in the hub's allowed app
   addresses (CORS), as for the Bushby app. */
(function () {
  "use strict";
  var NS = "bushby-status:hub:";
  var PENDING = "bushby-status:hub-pending";
  var SCRIPT = "script.bushby_install_updates";
  var PROGRESS = "input_text.bushby_update_progress";

  function k(home, what) { return NS + home + ":" + what; }
  function get(home, what) { try { return localStorage.getItem(k(home, what)); } catch (e) { return null; } }
  function put(home, what, v) {
    try { if (v == null) localStorage.removeItem(k(home, what)); else localStorage.setItem(k(home, what), v); } catch (e) { /* ignore */ }
  }

  // "bsh-k7q2" (any case) or a full address; only https is accepted
  function normalise(input) {
    var s = String(input || "").trim();
    if (/^bsh-[a-z0-9]{3,12}$/i.test(s)) return "https://" + s.toLowerCase() + ".bushbysmarthomes.co.uk";
    if (!/^https:\/\//i.test(s)) s = "https://" + s.replace(/^[a-z]+:\/\//i, "");
    try { var u = new URL(s); return u.protocol === "https:" && u.hostname ? u.origin : null; } catch (e) { return null; }
  }
  function address(home) { return get(home, "url"); }
  function setAddress(home, input) {
    var u = normalise(input);
    if (!u) return null;
    if (u !== address(home)) put(home, "tokens", null);
    put(home, "url", u);
    return u;
  }
  function signedIn(home) { return !!get(home, "tokens"); }
  function forget(home) { ["url", "tokens"].forEach(function (w) { put(home, w, null); }); }

  function here() { return location.origin + location.pathname + (/[?&]demo\b/.test(location.search) ? "?demo" : ""); }
  function saver(home) { return function (t) { put(home, "tokens", t ? JSON.stringify(t) : null); }; }

  function signIn(home) {
    var url = address(home);
    if (!url || !window.HAWS) return Promise.reject(new Error("no address"));
    try { localStorage.setItem(PENDING, home); } catch (e) { /* ignore */ }
    return window.HAWS.getAuth({ hassUrl: url, redirectUrl: here(), saveTokens: saver(home), loadTokens: function () { return Promise.resolve(null); } });
  }

  // Back from the hub's login page (?auth_callback=1&code=…&state=…)
  function finishSignIn() {
    if (!/[?&]auth_callback=1\b/.test(location.search) || !window.HAWS) return Promise.resolve(null);
    var home = null;
    try { home = localStorage.getItem(PENDING); localStorage.removeItem(PENDING); } catch (e) { /* ignore */ }
    var done = function () { history.replaceState(null, "", here()); };
    if (!home) { done(); return Promise.resolve(null); }
    return window.HAWS.getAuth({ hassUrl: address(home), saveTokens: saver(home), loadTokens: function () { return Promise.resolve(null); } })
      .then(function () { done(); return home; }, function () { done(); put(home, "tokens", null); return null; });
  }

  function auth(home) {
    var raw = get(home, "tokens");
    if (!raw || !window.HAWS) return Promise.reject(new Error("signed out"));
    var data; try { data = JSON.parse(raw); } catch (e) { return Promise.reject(new Error("signed out")); }
    var a = new window.HAWS.Auth(data, saver(home));
    return (a.expired ? a.refreshAccessToken() : Promise.resolve()).then(function () { return a; }, function (e) {
      if (e === window.HAWS.ERR_INVALID_AUTH) put(home, "tokens", null);
      throw new Error(e === window.HAWS.ERR_INVALID_AUTH ? "signed out" : "unreachable");
    });
  }

  function rest(home, method, path, body) {
    return auth(home).then(function (a) {
      var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 12000);
      return fetch(a.data.hassUrl + path, {
        method: method, signal: ctl.signal, cache: "no-store",
        headers: { Authorization: "Bearer " + a.accessToken, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined
      }).then(function (r) {
        clearTimeout(t);
        if (r.status === 401) { put(home, "tokens", null); throw new Error("signed out"); }
        if (r.status === 404) return null;
        if (!r.ok) throw new Error("hub said " + r.status);
        return r.json();
      }, function () { clearTimeout(t); throw new Error("unreachable"); });
    });
  }

  // The same text the status ping uses, so the review and the roll-out match it
  function labelOf(s) {
    var a = s.attributes || {};
    return (String(a.friendly_name || s.entity_id).replace(/ update$/i, "").replace(/,/g, " ") + " " + (a.latest_version || "")).trim();
  }

  // What the hub has now: waiting updates, whether the package is there, and the last progress line
  function read(home) {
    return rest(home, "GET", "/api/states").then(function (states) {
      states = states || [];
      var by = {}; states.forEach(function (s) { by[s.entity_id] = s; });
      return {
        ready: !!by[SCRIPT] && !!by[PROGRESS],
        running: !!by[SCRIPT] && by[SCRIPT].state === "on",
        progress: by[PROGRESS] ? String(by[PROGRESS].state || "") : "",
        guests: by["input_boolean.guests_staying"] ? by["input_boolean.guests_staying"].state === "on" : false,
        waiting: states.filter(function (s) { return s.entity_id.indexOf("update.") === 0 && s.state === "on"; })
          .map(function (s) { return { id: s.entity_id, label: labelOf(s) }; })
      };
    });
  }

  function install(home, ids) {
    return rest(home, "POST", "/api/services/script/turn_on", { entity_id: SCRIPT, variables: { entities: ids } });
  }

  window.BushbyHubs = {
    normalise: normalise, address: address, setAddress: setAddress, signedIn: signedIn, forget: forget,
    signIn: signIn, finishSignIn: finishSignIn, read: read, install: install
  };
})();
