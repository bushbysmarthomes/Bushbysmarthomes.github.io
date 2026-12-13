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

  function rest(home, method, path, body, asText) {
    return auth(home).then(function (a) {
      var ctl = new AbortController(), timedOut = false;
      var t = setTimeout(function () { timedOut = true; ctl.abort(); }, 25000);
      return fetch(a.data.hassUrl + path, {
        method: method, signal: ctl.signal, cache: "no-store",
        headers: { Authorization: "Bearer " + a.accessToken, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined
      }).then(function (r) {
        clearTimeout(t);
        if (r.status === 401) { put(home, "tokens", null); throw new Error("signed out"); }
        if (r.status === 404) return null;
        if (!r.ok) throw new Error("the hub answered " + r.status);
        return asText ? r.text() : r.json();
      }, function () { clearTimeout(t); throw new Error(timedOut ? "no answer in 25 s" : "no connection"); });
    });
  }

  // One small answer from the hub (not every state): waiting updates with the same text the status
  // ping uses, whether the update package is there, the last progress line and the guest switch.
  var READ_TEMPLATE = "{% set ns = namespace(l=[]) %}{% for s in states.update if s.state == 'on' %}" +
    "{% set ns.l = ns.l + [{'id': s.entity_id, 'label': ((s.name | regex_replace(' update$', '', ignorecase=True) | replace(',', ' ')) ~ ' ' ~ (s.attributes.latest_version or '')) | trim}] %}{% endfor %}" +
    "{{ {'ready': states.script.bushby_install_updates is defined and states.input_text.bushby_update_progress is defined," +
    " 'running': is_state('script.bushby_install_updates', 'on'), 'progress': states('input_text.bushby_update_progress')," +
    " 'guests': is_state('input_boolean.guests_staying', 'on'), 'waiting': ns.l," +
    " 'engine': states.script.bushby_update_engine is defined, 'engine_running': is_state('script.bushby_update_engine', 'on')," +
    " 'files': states.script.bushby_update_files is defined, 'files_running': is_state('script.bushby_update_files', 'on')} | to_json }}";
  // Tell the hub Bushby Status is signed in to it (13 Dec 2026): Studio's step 7 reads input_text.bushby_board_seen.
  // At most every 6 hours per hub; a hub on older Bushby files just ignores it.
  function markSeen(home) {
    var k = "bushby-status:seen:" + home, last = 0;
    try { last = +localStorage.getItem(k) || 0; } catch (e) { /* ignore */ }
    if (Date.now() - last < 6 * 3600e3) return;
    try { localStorage.setItem(k, String(Date.now())); } catch (e) { /* ignore */ }
    rest(home, "POST", "/api/services/input_text/set_value", { entity_id: "input_text.bushby_board_seen", value: "Bushby Status " + new Date().toISOString().slice(0, 16) + "Z" })
      .then(null, function () { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
  }
  function read(home) {
    return rest(home, "POST", "/api/template", { template: READ_TEMPLATE }, true).then(function (t) {
      markSeen(home);
      var j = JSON.parse(t);
      if (j.progress === "unknown" || j.progress === "unavailable") j.progress = "";
      return j;
    });
  }

  function install(home, ids) {
    return rest(home, "POST", "/api/services/script/turn_on", { entity_id: SCRIPT, variables: { entities: ids } });
  }

  // 3D model engine (10 Dec 2026): only after the press-and-hold confirm in the status app.
  // step "update" needs the version and its md5 from hub-files.json; "back" swaps to the engine before it.
  function engine(home, step, version, md5) {
    var v = step === "update" ? { step: "update", version: version, md5: md5 } : { step: "back" };
    return rest(home, "POST", "/api/services/script/turn_on", { entity_id: "script.bushby_update_engine", variables: v });
  }

  // Bushby files (12 Dec 2026): only after the press-and-hold confirm. "update" sends each file's version and md5
  // from hub-files.json; "back" swaps the copies before back. Home Assistant restarts at the end.
  function files(home, step, hf) {
    var v = step === "update"
      ? { step: "update", status_version: hf.status, status_md5: hf.status_md5, updates_version: hf.updates, updates_md5: hf.updates_md5 }
      : { step: "back" };
    return rest(home, "POST", "/api/services/script/turn_on", { entity_id: "script.bushby_update_files", variables: v });
  }

  // History (13 Dec 2026): read-only. A template call for the list of things to chart, the recorder's hourly or
  // 5-minute statistics over the websocket, and raw history (REST) for the few entities that change rarely.
  function template(home, tpl) {
    return rest(home, "POST", "/api/template", { template: tpl }, true);
  }
  function statistics(home, ids, startISO, period) {
    return auth(home).then(function (a) {
      if (!window.HAWS.createConnection) throw new Error("no websocket");
      return window.HAWS.createConnection({ auth: a }).then(function (conn) {
        var done = function (v) { try { conn.close(); } catch (e) { /* ignore */ } return v; };
        return conn.sendMessagePromise({ type: "recorder/statistics_during_period", start_time: startISO, statistic_ids: ids, period: period, types: ["min", "max", "mean"] })
          .then(done, function (e) { done(); throw new Error((e && e.message) || "statistics failed"); });
      }, function () { throw new Error("no connection"); });
    });
  }
  function historyOf(home, ids, startISO) {
    if (!ids.length) return Promise.resolve([]);
    return rest(home, "GET", "/api/history/period/" + encodeURIComponent(startISO) + "?filter_entity_id=" + encodeURIComponent(ids.join(",")) + "&end_time=" + encodeURIComponent(new Date().toISOString()) + "&minimal_response&no_attributes");  // without end_time the hub returns only one day
  }

  window.BushbyHubs = {
    template: template, statistics: statistics, historyOf: historyOf,
    normalise: normalise, address: address, setAddress: setAddress, signedIn: signedIn, forget: forget,
    signIn: signIn, finishSignIn: finishSignIn, read: read, install: install, engine: engine, files: files
  };
})();
