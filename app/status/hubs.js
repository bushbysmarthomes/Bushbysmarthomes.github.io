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

  // 13 Dec 2026 (Matt: "this should be completely automatic, my bushby status should be linked"): when Studio makes a
  // home's Bushby support login it also makes a long-lived key for this page, locks it with the check's unique key and
  // puts the locked line in the check's description. Here it is unlocked and saved on this device, so the hub signs in
  // by itself. Lock: SHA-256("bushby-vault-v1|" + unique key) -> HMAC keys "enc"/"mac"; HMAC-SHA256 counter stream; 16-byte tag.
  var VAULT = /^bushby-vault:v1:([A-Za-z0-9+\/=]+)$/m;
  function hmac(k, d) {
    return crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
      .then(function (ck) { return crypto.subtle.sign("HMAC", ck, d); }).then(function (b) { return new Uint8Array(b); });
  }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""); }
  function uniqueKey(check) {
    if (check.unique_key) return Promise.resolve(check.unique_key);
    if (!check.uuid) return Promise.resolve(null);
    return crypto.subtle.digest("SHA-1", new TextEncoder().encode(check.uuid.replace(/-/g, "").slice(0, 16))).then(hex);
  }
  function unlock(secret, b64) {
    var enc = new TextEncoder(), raw;
    try { raw = Uint8Array.from(atob(b64), function (ch) { return ch.charCodeAt(0); }); } catch (e) { return Promise.resolve(null); }
    if (raw.length < 33) return Promise.resolve(null);
    var nonce = raw.slice(0, 16), ct = raw.slice(16, raw.length - 16), tag = raw.slice(raw.length - 16), kenc, kmac;
    return crypto.subtle.digest("SHA-256", enc.encode("bushby-vault-v1|" + secret)).then(function (K) {
      K = new Uint8Array(K);
      return Promise.all([hmac(K, enc.encode("enc")), hmac(K, enc.encode("mac"))]);
    }).then(function (ks) {
      kenc = ks[0]; kmac = ks[1];
      var nc = new Uint8Array(16 + ct.length); nc.set(nonce); nc.set(ct, 16);
      return hmac(kmac, nc);
    }).then(function (t2) {
      var diff = 0; for (var i = 0; i < 16; i++) diff |= t2[i] ^ tag[i];
      if (diff) return null;
      var blocks = [];
      for (var b = 0; b * 32 < ct.length; b++) {
        var ib = new Uint8Array(20); ib.set(nonce); new DataView(ib.buffer).setUint32(16, b);
        blocks.push(hmac(kenc, ib));
      }
      return Promise.all(blocks).then(function (ks) {
        var pt = new Uint8Array(ct.length);
        for (var i = 0; i < ct.length; i++) pt[i] = ct[i] ^ ks[i >> 5][i & 31];
        try { return JSON.parse(new TextDecoder().decode(pt)); } catch (e) { return null; }
      });
    });
  }
  // Returns true when this home was linked (or relinked with a newer key) on this device.
  function adoptVault(home, check) {
    var m = VAULT.exec(String((check && check.desc) || ""));
    if (!m || !window.crypto || !crypto.subtle) return Promise.resolve(false);
    if (get(home, "vault") === m[1] && signedIn(home)) return Promise.resolve(false);
    return uniqueKey(check).then(function (uk) { return uk ? unlock(uk, m[1]) : null; }).then(function (v) {
      if (!v || !v.u || !v.t || normalise(v.u) !== v.u) return false;
      put(home, "url", v.u);
      put(home, "tokens", JSON.stringify({ hassUrl: v.u, clientId: null, access_token: v.t, refresh_token: "", token_type: "Bearer",
        expires_in: 315360000, expires: Date.now() + 315360000000, linked: "studio" }));
      put(home, "vault", m[1]);
      return true;
    }).catch(function () { return false; });
  }
  function forget(home) { ["url", "tokens", "vault"].forEach(function (w) { put(home, w, null); }); }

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
      }, function () {
        clearTimeout(t);
        if (timedOut) throw new Error("no answer in 25 s");
        // 13 Dec 2026: say why. A plain request that gets through means the hub answered but didn't allow this page.
        return fetch(a.data.hassUrl + "/manifest.json", { mode: "no-cors", cache: "no-store" }).then(function () {
          throw new Error("the hub answered but blocked this page (" + location.origin + ")");
        }, function () { throw new Error("no connection to " + a.data.hassUrl.replace(/^https:\/\//, "")); });
      });
    });
  }

  // Can the hub itself be reached from here? (16 Dec 2026) Asks Home Assistant's own API, with the sign-in. An answer from
  // Home Assistant is proof; Cloudflare or Tailscale answering with their own error page is not (they do when the hub's
  // end is down), and the browser shows that as a blocked request.
  function reach(home) {
    return rest(home, "GET", "/api/").then(function () { return { ok: true }; }, function (e) {
      var m = (e && e.message) || "";
      if (m === "signed out") return { ok: true, out: true };             // the hub answered, the sign-in is old
      if (/^the hub answered but blocked/.test(m)) return { ok: false, why: "its address answers, but not the hub behind it" };
      if (/^the hub answered \d/.test(m)) return { ok: false, why: "its address answers with an error (" + m.replace(/\D+/g, "") + ")" };
      return { ok: false, why: /^no answer/.test(m) ? "no answer in 25 seconds" : "no connection" };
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
    " 'files': states.script.bushby_update_files is defined, 'files_running': is_state('script.bushby_update_files', 'on')," +
    " 'pages': states.script.bushby_update_pages is defined, 'pages_running': is_state('script.bushby_update_pages', 'on'), 'pages_version': states('input_text.bushby_pages_version')} | to_json }}";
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

  // App pages (16 Dec 2026): only after the press-and-hold confirm. No restart.
  function pages(home, step, hf) {
    var v = step === "update" ? { step: "update", version: hf.pages, md5: hf.pages_md5 } : { step: "back" };
    return rest(home, "POST", "/api/services/script/turn_on", { entity_id: "script.bushby_update_pages", variables: v });
  }

  // Login lockout (16 Dec 2026): who is locked out after too many wrong passwords (null on a hub whose files are too old to
  // say), and letting one or all of them back in. Only after the press-and-hold confirm; Home Assistant restarts to do it.
  function lockouts(home) {
    return rest(home, "POST", "/api/template", { template: "{{ {'list': state_attr('sensor.huso_locked_out', 'list')} | to_json }}" }, true)
      .then(function (t) { var l = JSON.parse(t).list; return Array.isArray(l) ? l : null; });
  }
  function letBackIn(home, which) {
    return rest(home, "POST", "/api/services/script/turn_on", { entity_id: "script.huso_let_back_in", variables: { which: which || "all" } });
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

  // Signal map (16 Dec 2026): read-only. Every Zigbee device with its neighbour table, from Home Assistant's ZHA.
  function zigbee(home) {
    return auth(home).then(function (a) {
      return window.HAWS.createConnection({ auth: a, setupRetry: 0 }).then(function (conn) {
        var close = function () { try { conn.close(); } catch (e) { /* ignore */ } }, timer;
        return Promise.race([conn.sendMessagePromise({ type: "zha/devices" }),
          new Promise(function (ok, no) { timer = setTimeout(function () { no(new Error("no answer in 25 s")); }, 25000); })
        ]).then(function (r) { clearTimeout(timer); close(); return r; }, function (e) {
          clearTimeout(timer); close();
          var c = e && e.code;
          throw new Error(c === "unknown_command" ? "no zha" : c === "unauthorized" ? "not allowed" : (e && e.message) || "no answer");
        });
      }, function () { throw new Error("no connection"); });
    });
  }

  // Repairs (15 Dec 2026, Matt: "So fix it"): Home Assistant's own Repairs list with its full wording, and its own fix
  // steps. Reading changes nothing; fixing and ignoring only happen from a button Matt presses in Ask HQ.
  function repairs(home) {
    return auth(home).then(function (a) {
      return window.HAWS.createConnection({ auth: a, setupRetry: 0 }).then(function (conn) {
        var close = function (v) { try { conn.close(); } catch (e) { /* ignore */ } return v; };
        return conn.sendMessagePromise({ type: "repairs/list_issues" }).then(function (r) {
          var list = ((r && r.issues) || []).filter(function (i) { return !i.ignored; });
          var doms = list.map(function (i) { return i.issue_domain || i.domain; }).concat(list.map(function (i) { return i.domain; })).filter(function (d, n, all) { return all.indexOf(d) === n; });
          if (!doms.length) return { list: [], words: {} };
          return conn.sendMessagePromise({ type: "frontend/get_translations", language: "en", category: "issues", integration: doms })
            .then(function (t) { return { list: list, words: (t && t.resources) || {} }; });
        }).then(close, function (e) { close(); throw new Error((e && e.message) || "no answer"); });
      }, function () { throw new Error("no connection"); });
    });
  }
  function ignoreRepair(home, i) {
    return auth(home).then(function (a) {
      return window.HAWS.createConnection({ auth: a, setupRetry: 0 }).then(function (conn) {
        var close = function () { try { conn.close(); } catch (e) { /* ignore */ } };
        return conn.sendMessagePromise({ type: "repairs/ignore_issue", domain: i.domain, issue_id: i.issue_id, ignore: true })
          .then(close, function (e) { close(); throw new Error((e && e.message) || "no answer"); });
      });
    });
  }
  function fixRepair(home, i) { return rest(home, "POST", "/api/repairs/issues/fix", { handler: i.domain, issue_id: i.issue_id }); }
  function fixStep(home, flow, data) { return rest(home, "POST", "/api/repairs/issues/fix/" + encodeURIComponent(flow), data || {}); }
  function fixCancel(home, flow) { return rest(home, "DELETE", "/api/repairs/issues/fix/" + encodeURIComponent(flow)); }

  window.BushbyHubs = {
    repairs: repairs, ignoreRepair: ignoreRepair, fixRepair: fixRepair, fixStep: fixStep, fixCancel: fixCancel,
    template: template, statistics: statistics, historyOf: historyOf, reach: reach, zigbee: zigbee,
    normalise: normalise, address: address, setAddress: setAddress, signedIn: signedIn, forget: forget, adoptVault: adoptVault, seen: markSeen,
    signIn: signIn, finishSignIn: finishSignIn, read: read, install: install, engine: engine, files: files, pages: pages, lockouts: lockouts, letBackIn: letBackIn
  };
})();
