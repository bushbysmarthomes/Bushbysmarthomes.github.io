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

  // A full address; only https, and only a real one (v2.23, 19 Dec 2026: a bare home code such as huso-k7q2 was kept as
  // "https://huso-k7q2", which opened a dead page). Home codes go through find().
  function normalise(input) {
    var s = String(input || "").trim();
    if (!/^https:\/\//i.test(s)) s = "https://" + s.replace(/^[a-z]+:\/\//i, "");
    try { var u = new URL(s); return u.protocol === "https:" && u.hostname.indexOf(".") > 0 ? u.origin : null; } catch (e) { return null; }
  }
  // Home codes: huso-k7q2, or the older bsh-k7q2. Both mean the same home, on any of our domains. Same lookup as codeHome()
  // in app/core.js: ask each address; one that doesn't exist fails at once. The answer can't be read, only that there is one.
  var CODE = /^(?:huso|bsh)-([a-z0-9]{3,12})$/i, CODE_AT = ["husohost.co.uk", "husohome.co.uk", "bushbysmarthomes.co.uk"];
  function find(input) {
    var s = String(input || "").trim(), m = CODE.exec(s);
    if (!m) { var u = normalise(s); return u ? Promise.resolve(u) : Promise.reject(new Error("Type the home's code (huso-…) or its https address.")); }
    var c = s.toLowerCase(), end = m[1].toLowerCase(), at = [];
    [c, "huso-" + end, "bsh-" + end].filter(function (x, i, all) { return all.indexOf(x) === i; })
      .forEach(function (x) { CODE_AT.forEach(function (d) { at.push("https://" + x + "." + d); }); });
    return Promise.all(at.map(function (b) {
      var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 8000);
      return fetch(b + "/manifest.json", { mode: "no-cors", cache: "no-store", signal: ctl.signal })
        .then(function () { clearTimeout(t); return true; }, function () { clearTimeout(t); return false; });
    })).then(function (there) {
      var i = there.indexOf(true);
      if (i < 0) throw new Error("No home answers to " + c + ". Check the code, and that you're online in Denmark or the UK.");
      return at[i];
    });
  }
  // The same home, however its address is written: by the end of its code, or the whole host name
  function homeId(u) {
    var h = String(u || "").replace(/^https:\/\//i, "").replace(/[:\/].*$/, "").toLowerCase(), m = /^(?:huso|bsh)-([a-z0-9]+)\./.exec(h);
    return m ? "code:" + m[1] : h;
  }
  function address(home) { var u = get(home, "url"); return u && normalise(u) === u ? u : null; }
  // Which other home on this device already uses this hub (19 Dec 2026: Copenhagen's code was typed in for Worthing, and
  // Worthing's buttons would have changed Copenhagen)
  function usedBy(home, u) {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var m = /^bushby-status:hub:(.+):url$/.exec(localStorage.key(i) || "");
        if (m && m[1] !== home && homeId(localStorage.getItem(localStorage.key(i))) === homeId(u)) return m[1];
      }
    } catch (e) { /* ignore */ }
    return null;
  }
  function setAddress(home, input) {
    return find(input).then(function (u) {
      var other = usedBy(home, u);
      if (other) throw new Error("That's " + other + "'s hub, not " + home + "'s. Check the code.");
      if (u !== address(home)) ["tokens", "vault", "hubname"].forEach(function (w) { put(home, w, null); });
      put(home, "url", u);
      return u;
    });
  }
  // Is it the right house? The board knows roughly where each home is (the check's "loc"), and the hub knows where it is.
  var where = {};
  function expect(home, loc) { where[home] = loc || null; }
  function hubName(home) { return get(home, "hubname"); }
  function km(a, b) {
    var r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r;
    return Math.sqrt(x * x + y * y) * 6371;
  }
  function rightHub(home, j) {
    var loc = where[home], at = j.at;
    if (j.name) put(home, "hubname", j.name);
    if (loc && Array.isArray(at) && typeof at[0] === "number" && typeof at[1] === "number" && km(loc, at) > 60) {
      forget(home);
      var e = new Error("This is " + (j.name || "another home") + "'s hub, not " + home + "'s. It has been signed out. Add " + home + " again with its own code."); e.wrongHub = true; throw e;
    }
    return j;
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
  function forget(home) { ["url", "tokens", "vault", "hubname"].forEach(function (w) { put(home, w, null); }); }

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

  // 30 Dec 2026: everything HQ reads or does goes over the hub's live connection (websocket), as its charts already did. A hub takes that
  // from any address with a good sign-in, so no hub needs a new allowed address or a restart when HQ moves. Only the repair wizard still
  // uses plain web requests (Home Assistant has nothing else for it).
  function live(home, ask) {
    return auth(home).then(function (a) {
      return new Promise(function (ok, no) {
        var conn = null, over = false;
        var end = function (f, v) { if (over) return; over = true; clearTimeout(t); if (conn) try { conn.close(); } catch (e) { /* ignore */ } f(v); };
        var t = setTimeout(function () { end(no, new Error("no answer in 25 s")); }, 25000);
        window.HAWS.createConnection({ auth: a, setupRetry: 0 }).then(function (c) {
          if (over) { c.close(); return; }
          conn = c;
          ask(c, function (v) { end(ok, v); }, function (e) { end(no, new Error("the hub said: " + ((e && e.message) || "no"))); });
        }, function (e) {
          if (e === window.HAWS.ERR_INVALID_AUTH) { put(home, "tokens", null); end(no, new Error("signed out")); return; }
          end(no, new Error("no connection to " + a.data.hassUrl.replace(/^https:\/\//, "")));
        });
      });
    });
  }
  function render(home, tpl) {
    return live(home, function (c, ok, no) {
      c.subscribeMessage(function (m) {
        if (m && m.error) { if (m.level !== "WARNING") no({ message: m.error }); return; }
        var r = m && m.result; ok(typeof r === "string" ? r : JSON.stringify(r));
      }, { type: "render_template", template: tpl, report_errors: true }).then(null, no);
    });
  }
  function act(home, domain, service, data) {
    return live(home, function (c, ok, no) { c.sendMessagePromise({ type: "call_service", domain: domain, service: service, service_data: data }).then(ok, no); });
  }

  // Can the hub itself be reached from here? (16 Dec 2026) Opens its live connection, with the sign-in. An answer from
  // Home Assistant is proof; Cloudflare or Tailscale answering with their own error page is not (they do when the hub's
  // end is down), and the browser shows that as a blocked request.
  function reach(home) {
    return live(home, function (c, ok) { ok(true); }).then(function () { return { ok: true }; }, function (e) {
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
    "{{ {'name': state_attr('zone.home', 'friendly_name'), 'at': [state_attr('zone.home', 'latitude'), state_attr('zone.home', 'longitude')], 'ready': states.script.bushby_install_updates is defined and states.input_text.bushby_update_progress is defined," +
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
    act(home, "input_text", "set_value", { entity_id: "input_text.bushby_board_seen", value: "Bushby Status " + new Date().toISOString().slice(0, 16) + "Z" })
      .then(null, function () { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
  }
  function read(home) {
    return render(home, READ_TEMPLATE).then(function (t) {
      var j = rightHub(home, JSON.parse(t));
      markSeen(home);
      if (j.progress === "unknown" || j.progress === "unavailable") j.progress = "";
      return j;
    });
  }

  // The board's own "I can reach it" mark, only after read() has checked it's the right house (19 Dec 2026)
  function checkAndMark(home) {
    var last = 0; try { last = +localStorage.getItem("bushby-status:seen:" + home) || 0; } catch (e) { /* ignore */ }
    if (Date.now() - last >= 6 * 3600e3) read(home).catch(function () { /* said when its card is opened */ });
  }

  function install(home, ids) {
    return act(home, "script", "turn_on", { entity_id: SCRIPT, variables: { entities: ids } });
  }

  // 3D model engine (10 Dec 2026): only after the press-and-hold confirm in the status app.
  // step "update" needs the version and its md5 from hub-files.json; "back" swaps to the engine before it.
  function engine(home, step, version, md5) {
    var v = step === "update" ? { step: "update", version: version, md5: md5 } : { step: "back" };
    return act(home, "script", "turn_on", { entity_id: "script.bushby_update_engine", variables: v });
  }

  // Bushby files (12 Dec 2026): only after the press-and-hold confirm. "update" sends each file's version and md5
  // from hub-files.json; "back" swaps the copies before back. Home Assistant restarts at the end.
  function files(home, step, hf) {
    var v = step === "update"
      ? { step: "update", status_version: hf.status, status_md5: hf.status_md5, updates_version: hf.updates, updates_md5: hf.updates_md5 }
      : { step: "back" };
    return act(home, "script", "turn_on", { entity_id: "script.bushby_update_files", variables: v });
  }

  // App pages (16 Dec 2026): only after the press-and-hold confirm. No restart.
  function pages(home, step, hf) {
    var v = step === "update" ? { step: "update", version: hf.pages, md5: hf.pages_md5 } : { step: "back" };
    return act(home, "script", "turn_on", { entity_id: "script.bushby_update_pages", variables: v });
  }

  // Login lockout (16 Dec 2026): who is locked out after too many wrong passwords (null on a hub whose files are too old to
  // say), and letting one or all of them back in. Only after the press-and-hold confirm; Home Assistant restarts to do it.
  function lockouts(home) {
    return render(home, "{{ {'list': state_attr('sensor.huso_locked_out', 'list')} | to_json }}")
      .then(function (t) { var l = JSON.parse(t).list; return Array.isArray(l) ? l : null; });
  }
  function letBackIn(home, which) {
    return act(home, "script", "turn_on", { entity_id: "script.huso_let_back_in", variables: { which: which || "all" } });
  }

  // History (13 Dec 2026): read-only. A template call for the list of things to chart, the recorder's hourly or
  // 5-minute statistics over the websocket, and raw history (REST) for the few entities that change rarely.
  function template(home, tpl) {
    return render(home, tpl);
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
    return live(home, function (c, ok, no) {
      c.sendMessagePromise({ type: "history/history_during_period", start_time: startISO, end_time: new Date().toISOString(), entity_ids: ids, minimal_response: true, no_attributes: true }).then(ok, no);
    }).then(function (r) {
      return Object.keys(r || {}).map(function (id) {
        return r[id].map(function (x) { return { entity_id: id, state: x.s, last_changed: new Date((x.lc || x.lu) * 1000).toISOString() }; });
      });
    });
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

  // Let Zigbee devices reconnect for a few minutes (2.38). Only HQDevices calls it, for a device that is offline.
  function rejoin(home, seconds) {
    return act(home, "zha", "permit", { duration: seconds });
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
    template: template, statistics: statistics, historyOf: historyOf, reach: reach, zigbee: zigbee, rejoin: rejoin,
    normalise: normalise, address: address, find: find, setAddress: setAddress, expect: expect, hubName: hubName, signedIn: signedIn, forget: forget, adoptVault: adoptVault, seen: checkAndMark,
    signIn: signIn, finishSignIn: finishSignIn, read: read, install: install, engine: engine, files: files, pages: pages, lockouts: lockouts, letBackIn: letBackIn
  };
})();
