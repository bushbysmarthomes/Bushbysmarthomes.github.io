/* Bushby Status: reads every home's check from Healthchecks.io and shows it as one board.
   Keys are typed into this page and kept in this browser only (localStorage). Nothing else is stored.
   No third-party scripts. All text from the API is shown with textContent, never as HTML. */
(function () {
  "use strict";

  var API = "https://healthchecks.io/api/v3";
  var STORE_KEYS = "bushby-status:keys";
  var REFRESH_MS = 60 * 1000;
  var DEMO = /[?&]demo\b/.test(location.search);
  // Version shown on screen (13 Dec 2026, Matt: "start adding a version number"). Raise it with every change
  // that goes live; the rules and the list are in app/status/VERSIONS.md.
  var APP_VERSION = "2.40";
  if (/[?&]fresh=\d+/.test(location.search)) history.replaceState(null, "", location.pathname + location.search.replace(/[?&]fresh=\d+/, "").replace(/^&/, "?") + location.hash);
  var PAGE_LOADED = Date.now();

  var ORDER = { offline: 0, attention: 1, late: 2, idle: 3, setup: 4, ok: 5 };
  var STATE_LABEL = { offline: "Hub offline", attention: "Needs attention", late: "Late", ok: "All good", idle: "Not reporting", setup: "Being set up" };
  var ICON = {
    offline: "M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 12.86a10 10 0 0 1 5.17-2.69M19 12.86a10 10 0 0 0-2.01-1.55M2 8.82a15 15 0 0 1 4.17-2.65M22 8.82a15 15 0 0 0-11.29-3.76M12 20h.01",
    attention: "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01",
    late: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
    idle: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 12h8"
  };

  var state = { openRows: {}, keys: [], homes: [], loadedAt: null, failedAt: null, loading: false, errors: [], project: "all", mapView: null };
  var mapHomes = [];
  var bodies = {};          // uuid -> { n, text }  (full keys only)
  var bodyRequests = {};    // uuid -> promise
  var lastHeadline = "";

  /* ---------- storage (wrapped: it can be missing or full) ---------- */
  function load(name, fallback) {
    try { var v = localStorage.getItem(name); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function save(name, value) {
    try { localStorage.setItem(name, JSON.stringify(value)); return true; } catch (e) { return false; }
  }
  function forget(name) { try { localStorage.removeItem(name); } catch (e) { /* ignore */ } }

  /* ---------- small DOM helpers ---------- */
  // Huso HQ (14 Dec 2026, Huso rebrand): on-screen words say Huso. Only what is drawn on screen changes;
  // what the hubs send and store (e.g. "Bushby files: status ...", bushby_ entity names) is read as before.
  function brandText(v) { return typeof v === "string" ? v.replace(/\bBushby\b/g, "Huso") : v; }
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "aria-label" || k === "title" || k === "placeholder") v = brandText(v);
      if (k === "text") n.textContent = brandText(v);
      else if (k === "class") n.className = v;
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(brandText(c)) : c); });
    return n;
  }
  function icon(d) {
    var ns = "http://www.w3.org/2000/svg";
    var s = document.createElementNS(ns, "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    var p = document.createElementNS(ns, "path"); p.setAttribute("d", d); s.appendChild(p);
    return s;
  }
  function $(id) { return document.getElementById(id); }

  /* ---------- time ---------- */
  function ago(iso, now) {
    if (!iso) return "never";
    var s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
    if (s < 60) return "just now";
    var m = Math.floor(s / 60);
    if (m < 60) return m + " min ago";
    var h = Math.floor(m / 60), rm = m % 60;
    if (h < 24) return h + " h" + (rm ? " " + rm + " min" : "") + " ago";
    var d = Math.floor(h / 24);
    return d + (d === 1 ? " day ago" : " days ago");
  }
  function clock(t) { return new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); }
  function stamp(t) {
    if (!t) return "";
    var d = new Date(t), today = new Date();
    var same = d.toDateString() === today.toDateString();
    return (same ? "today" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })) + " at " + clock(d);
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  /* ---------- status of one home ---------- */
  function period(c) { return Number(c.timeout) || 900; }
  function grace(c) { return Number(c.grace) || 2700; }
  function classify(c, now) {
    if (c.status === "up") return "ok";
    if (c.status === "grace") return "late";
    if (c.status === "new" || c.status === "paused") return "idle";
    if (c.status === "down") {
      var age = c.last_ping ? (now - Date.parse(c.last_ping)) / 1000 : Infinity;
      return age <= period(c) + grace(c) ? "attention" : "offline";
    }
    return "idle";
  }

  /* ---------- the hub's message: "Devices offline (2): a, b" etc. ---------- */
  function parseBody(text) {
    var out = { version: "", offline: null, batteries: null, backup: "", heating: null, updates: null, unknown: [] };
    String(text || "").split(/\r?\n/).forEach(function (line) {
      var t = line.trim(), m;
      if (!t) return;
      if ((m = /^Home Assistant\s*(.*)$/i.exec(t))) { out.version = m[1]; return; }
      if ((m = /^Devices offline \((\d+)\):\s*(.*)$/i.exec(t))) { out.offline = { n: +m[1], list: listOf(m[2]) }; return; }
      if ((m = /^Batteries under [^(]*\((\d+)\):\s*(.*)$/i.exec(t))) { out.batteries = { n: +m[1], list: listOf(m[2]) }; return; }
      if ((m = /^Backup:\s*(.*)$/i.exec(t))) { out.backup = m[1]; return; }
      if ((m = /^Heating \((\d+)\):\s*(.*)$/i.exec(t))) { out.heating = { n: +m[1], list: m[1] === "0" ? [] : listOf(m[2]) }; return; }
      if ((m = /^Updates waiting \((\d+)\):\s*(.*)$/i.exec(t))) { out.updates = { n: +m[1], list: listOf(m[2]) }; return; }
      if ((m = /^After update \(([^)]*)\):\s*(.*)$/i.exec(t))) {
        var ok = /^ok$/i.test(m[2].trim()), mm = /\((\d+)\):\s*(.*)$/.exec(m[2]);
        out.afterUpdate = { at: m[1], ok: ok, list: ok || !mm ? [] : listOf(mm[2]) };
        return;
      }
      if ((m = /^Storage:\s*(.*)$/i.exec(t))) { out.storage = m[1]; return; }
      if ((m = /^Hub temperature:\s*(.*)$/i.exec(t))) {  /* 10 Dec 2026: every ping carries the hub's temperature */
        var hc = /^(-?\d+)\s*°?C/i.exec(m[1].trim());
        out.hubTemp = { text: m[1].trim(), c: hc ? +hc[1] : null, hot: /\bover\b/i.test(m[1]) };
        return;
      }
      if ((m = /^Devices watched \((\d+)\)$/i.exec(t))) { out.devicesTotal = +m[1]; return; }
      if ((m = /^Lowest battery:\s*(.*)$/i.exec(t))) { out.lowest = /^none$/i.test(m[1].trim()) ? "" : m[1].trim(); return; }
      if ((m = /^Backup times:\s*hub\s+(\S+),\s*Google Drive\s+(.+)$/i.exec(t))) { out.backupAt = { hub: m[1], drive: m[2].trim() }; return; }
      if ((m = /^Integrations running \((\d+) of (\d+)\)$/i.exec(t))) { out.intRunning = { n: +m[1], of: +m[2] }; return; }
      if ((m = /^Integrations failed \((\d+)\):\s*(.*)$/i.exec(t))) { out.intFailed = listOf(m[2]); return; }
      if ((m = /^Integrations retrying \((\d+)\):\s*(.*)$/i.exec(t))) { out.intRetry = listOf(m[2]); return; }
      if ((m = /^Bushby files:\s*status\s+(\S+),\s*updates\s+(\S+)$/i.exec(t))) { out.files = { status: m[1], updates: m[2] }; return; }
      if ((m = /^3D model:\s*(.*)$/i.exec(t))) { var ev = /engine\s+(\d+(?:\.\d+)+)/i.exec(m[1]); out.model = { text: m[1].trim(), engine: ev ? ev[1] : null }; return; }  /* 10 Dec 2026: Engine 3.0 version */
      if ((m = /^(Zigbee|Wi-Fi) signal \((\d+)\):\s*(.*)$/i.exec(t))) {  /* 12 Dec 2026: each device's signal, weakest first */
        var sig = listOf(m[3]).map(function (x) {
          var d = /^(.*) (-?\d+|offline|no reading)$/.exec(x);
          return d ? (d[2] === "no reading" ? { n: d[1], v: null, wait: true } : { n: d[1], v: d[2] === "offline" ? null : +d[2] }) : null;
        }).filter(Boolean);
        out[/^zigbee/i.test(m[1]) ? "zigbee" : "wifi"] = { n: +m[2], list: sig };
        return;
      }
      // 13 Dec 2026: safety sensors, unplanned restarts, alert phones, remote access Apps, Home Assistant's Repairs
      if ((m = /^Safety sensors offline \((\d+) of (\d+)\):\s*(.*)$/i.exec(t))) { out.safety = { off: listOf(m[3]), total: +m[2] }; return; }
      if ((m = /^Restarts not from an update, 7 days \((\d+)\):\s*(.*)$/i.exec(t))) { out.restarts = listOf(m[2]); return; }
      if ((m = /^Alert phones \((\d+)\):\s*(.*)$/i.exec(t))) {
        out.phones = listOf(m[2]).map(function (x) { var d = /^(.*) (\d+(?:\.\d+)?) days$/.exec(x); return d ? { n: d[1], d: +d[2] } : null; }).filter(Boolean);
        return;
      }
      if ((m = /^Remote address:\s*(.*)$/i.exec(t))) {  /* v2.17: the hub's own test of its outside address */
        out.address = { text: m[1], ok: /^answering/i.test(m[1]) ? true : /^not answering/i.test(m[1]) ? false : null };
        return;
      }
      if ((m = /^Remote access apps:\s*(.*)$/i.exec(t))) {
        out.remote = /^not reported$/i.test(m[1]) ? null : listOf(m[1]).map(function (x) { var d = /^(.*) (running|stopped)$/.exec(x); return d ? { n: d[1], up: d[2] === "running" } : null; }).filter(Boolean);
        out.remoteKnown = !/^not reported$/i.test(m[1]);
        return;
      }
      if ((m = /^Repairs \(([^)]*)\):\s*(.*)$/i.exec(t))) {
        out.repairs = /not reported/i.test(m[1]) ? null : listOf(m[2]).map(function (x) { var d = /^(.*?)(?: \[(error|critical)\])?$/.exec(x); return { t: d[1], sev: d[2] || "warning" }; });
        return;
      }
      if ((m = /^Installed recently \((\d+)\):\s*(.*)$/i.exec(t))) {
        out.installed = listOf(m[2]).map(function (x) {
          var d = /^(.*) \((\d{4}-\d{2}-\d{2})\)$/.exec(x);
          return d ? { t: d[1], date: d[2] } : null;
        }).filter(Boolean);
        return;
      }
      out.unknown.push(t);
    });
    out.known = out.offline !== null || out.batteries !== null || out.backup !== "" || !!out.afterUpdate;
    out.backupOk = !out.backup || out.backup.toUpperCase() === "OK";
    out.storageOk = !out.storage || /^(ok\b|not reported)/i.test(out.storage);
    return out;
  }
  function listOf(s) {
    s = (s || "").trim();
    return !s || s.toLowerCase() === "none" ? [] : s.split(/,\s*/);
  }

  /* What is wrong (one line) and what to do (one line) for a home. */
  function reachWhy(h) { var r = remoteOk[h.check.name]; return r && r.why ? " (" + r.why + ", since " + clock(r.since) + ")" : ""; }
  function explain(h, p, now) {
    var c = h.check, k = h.kind;
    if (k === "offline") return {
      issue: "Not heard from since " + stamp(c.last_ping) + ".",
      next: "Usually power or the internet at the home. Ask someone there to check the hub is plugged in and the router is on."
    };
    if (k === "late") return {
      issue: "Check-in overdue.",
      next: "Usually a slow connection and it clears itself. It turns red at " + clock(Date.parse(c.last_ping) + (period(c) + grace(c)) * 1000) + " if nothing arrives."
    };
    if (k === "idle") return {
      issue: c.status === "paused" ? "Paused in Healthchecks.io." : "Waiting for the first check-in.",
      next: ""
    };
    if (k === "ok") return { issue: "", next: "" };
    if (k === "setup") return { issue: "Being set up, not live yet. Being switched off or unfinished is expected and is not a fault.", next: "" };
    // attention
    var REACH_NEXT = "The customer's app and remote support can't get in either. Ask someone there to switch the hub off and on; if that doesn't do it, check the Cloudflared or Tailscale App on the hub.";
    if (h.unreach && h.base === "ok") return { issue: "The hub is reporting in, but nobody can reach it from outside" + reachWhy(h) + ".", next: REACH_NEXT };
    if (h.readOnly) return { issue: "The hub reported a problem.", next: "Add this project's full key in Settings to see what it is." };
    if (!p) return { issue: "The hub reported a problem.", next: "Loading its report…" };
    if (!p.known) return { issue: "The hub reported a problem.", next: "Its report is shown below." };
    var bits = [], todo = [];
    if (h.unreach) { bits.push("can't be reached from outside"); todo.push("get remote access back (switch the hub off and on, or check the Cloudflared or Tailscale App)"); }
    else if (p.address && p.address.ok === false) { bits.push("its remote address isn't answering"); todo.push("check the Cloudflared or Tailscale App on the hub, or switch the hub off and on"); }
    if (p.safety && p.safety.off.length) {
      bits.push(plural(p.safety.off.length, "leak/smoke sensor offline", "leak/smoke sensors offline") + " (" + p.safety.off.join(", ") + ")");
      todo.push("get " + (p.safety.off.length === 1 ? "it" : "them") + " back online first: a leak there would go unnoticed");
    }
    if (p.remote && p.remote.some(function (x) { return !x.up; })) {
      bits.push("remote access down (" + p.remote.filter(function (x) { return !x.up; }).map(function (x) { return x.n; }).join(", ") + " stopped)");
      todo.push("start the App again in Settings > Apps on the hub");
    }
    if (p.heating && p.heating.n) {
      bits.push("heating not working");
      todo.push("check the boiler and its thermostat (someone may need to go in)");
    }
    if (p.offline && p.offline.n) {
      bits.push(plural(p.offline.n, "device offline", "devices offline"));
      todo.push("check the offline " + (p.offline.n === 1 ? "device's" : "devices'") + " battery and that " + (p.offline.n === 1 ? "it is" : "they are") + " in range of the hub");
    }
    if (p.batteries && p.batteries.n) {
      bits.push(plural(p.batteries.n, "low battery", "low batteries"));
      todo.push("ask for " + (p.batteries.n === 1 ? "the battery" : "the batteries") + " to be replaced");
    }
    if (p.afterUpdate && !p.afterUpdate.ok) {
      bits.push(plural(p.afterUpdate.list.length || 1, "thing not working", "things not working") + " since the update");
      todo.push("check " + (p.afterUpdate.list.length === 1 ? "it" : "them") + " in Home Assistant; restore the backup from before the update if needed");
    }
    if (!p.backupOk) {
      bits.push(/google drive/i.test(p.backup) && !/last backup|no successful/i.test(p.backup) ? "off-site backup copy missing" : "backup missed");
      todo.push(/google drive/i.test(p.backup) ? "check the Google Drive Backup app on the hub (it may need signing in again)" : "check Settings > System > Backups on the hub");
    }
    if (p.hubTemp && p.hubTemp.hot) {
      bits.push("hub running hot (" + p.hubTemp.c + " °C)");
      todo.push("check the hub has space around it and isn't covered or shut in a warm cupboard");
    }
    if (!p.storageOk) {
      bits.push(/worn/i.test(p.storage) && !/free/i.test(p.storage) ? "hub disk wearing out" : "hub disk nearly full");
      todo.push(/worn/i.test(p.storage) ? "plan a replacement disk for the hub and check the off-site backups" : "clear old backups or logs on the hub (Settings > System > Repairs / Storage)");
    }
    if (p.intFailed && p.intFailed.length) {
      bits.push(plural(p.intFailed.length, "integration failed to start", "integrations failed to start"));
      todo.push("open Settings > Devices & services on the hub, reload " + (p.intFailed.length === 1 ? "it" : "them") + " or sign in again");
    }
    return {
      issue: bits.length ? cap(bits.join(", ")) + "." : "The hub reported a problem.",
      next: todo.length ? cap(todo.join("; ")) + "." : ""
    };
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  /* ---------- Healthchecks API ---------- */
  function api(key, path, asText) {
    return fetch(API + path, { headers: { "X-Api-Key": key }, cache: "no-store", referrerPolicy: "no-referrer" })
      .then(function (r) {
        if (r.status === 401 || r.status === 403) throw new Error("key");
        if (!r.ok) throw new Error("http " + r.status);
        return asText ? r.text() : r.json();
      });
  }

  function fetchAll() {
    if (DEMO) return Promise.resolve(demoData());
    var errors = [];
    return Promise.all(state.keys.map(function (k) {
      return api(k.key, "/checks/").then(function (j) {
        var checks = (j && j.checks) || [];
        var readOnly = checks.length ? !("ping_url" in checks[0]) : !!k.readOnly;
        if (k.readOnly !== readOnly) { k.readOnly = readOnly; save(STORE_KEYS, state.keys); }
        return checks.map(function (c) { return { check: c, project: k.label, readOnly: readOnly, key: k.key }; });
      }).catch(function (e) {
        errors.push(e.message === "key"
          ? "Healthchecks didn't accept the key for “" + k.label + "”. Check it in Settings."
          : "Couldn't reach Healthchecks.io for “" + k.label + "”.");
        return null;
      });
    })).then(function (lists) { return { lists: lists, errors: errors }; });
  }

  function cachedBody(h) {
    var b = h.check.uuid && bodies[h.check.uuid];
    return b && b.n === h.check.n_pings ? b.text : null;
  }
  function loadBody(h) {
    var c = h.check;
    if (h.readOnly || !c.uuid || !c.n_pings) return Promise.resolve(null);
    var cached = cachedBody(h);
    if (cached !== null) return Promise.resolve(cached);
    if (bodyRequests[c.uuid]) return bodyRequests[c.uuid];
    var p = DEMO ? Promise.resolve(DEMO_BODIES[c.name] || "") :
      api(h.key, "/checks/" + encodeURIComponent(c.uuid) + "/pings/" + c.n_pings + "/body", true);
    bodyRequests[c.uuid] = p.then(function (t) {
      bodies[c.uuid] = { n: c.n_pings, text: t || "" };
      return t || "";
    }, function () {
      bodies[c.uuid] = { n: c.n_pings, text: "", failed: true };
      return "";
    }).then(function (t) { delete bodyRequests[c.uuid]; return t; });
    return bodyRequests[c.uuid];
  }

  /* ---------- refresh ---------- */
  function refresh() {
    if (state.loading || window.HQ_LOCKED) return;
    if (!DEMO && !state.keys.length) { render(); return; }
    state.loading = true;
    $("refresh").classList.add("spin");
    $("refresh").setAttribute("aria-busy", "true");
    var review = loadReview(); // the update review loads alongside the checks
    loadHubFiles().then(function () { if (state.loadedAt) render(); }); // redraw once the newest file versions are known
    fetchAll().then(function (res) {
      var now = Date.now();
      state.errors = res.errors;
      if (res.lists.some(function (l) { return l !== null; })) {
        var homes = [];
        res.lists.forEach(function (l) { (l || []).forEach(function (h) { homes.push(h); }); });
        homes.forEach(function (h) { h.base = h.kind = isSetup(h) ? "setup" : classify(h.check, now); });
        state.homes = homes;
        if (window.BushbyHubs && window.BushbyHubs.expect) homes.forEach(function (h) { window.BushbyHubs.expect(h.check.name, parseLoc(h.check.desc)); });
        applyReach();
        homes.forEach(checkRemote);
        state.loadedAt = now;
        state.failedAt = res.errors.length ? now : null;
      } else {
        state.failedAt = now;
        applyReach();
      }
      render(); if (DEMO) drawAfter();
      // Homes Studio has linked (a locked key in the check's description) sign in here by themselves.
      var HB = window.BushbyHubs;
      if (HB && HB.adoptVault && !DEMO) Promise.all(state.homes.map(function (h) { return HB.adoptVault(h.check.name, h.check); }))
        .then(function (r) {
          // Tell every signed-in hub this page can reach it (at most every 6 h each), even when it has no update box.
          state.homes.forEach(function (h) { if (HB.signedIn(h.check.name) && HB.seen) HB.seen(h.check.name); });
          if (r.some(Boolean)) { renderUpdates(); if (typeof renderHubs === "function" && $("settings").open) renderHubs(); }
        });
      // Problem homes first (their cards wait on the report), then the rest for the updates list.
      var todo = state.homes.filter(function (h) { return !h.readOnly && h.kind !== "idle" && h.check.n_pings; })
        .sort(function (a, b) { return (a.kind === "ok") - (b.kind === "ok"); });
      return review.then(function () {
        return runLimited(todo, 4, function (h) {
          return loadBody(h).then(function () { if (h.kind !== "ok") renderHome(h); });
        });
      }).then(function () { renderUpdates(); followJobs(); if (window.BushbyDash) window.BushbyDash.draw(); });
    }).catch(function () {
      state.failedAt = Date.now();
      state.errors = ["Something went wrong loading the board."];
      render();
    }).then(function () {
      state.loading = false;
      $("refresh").classList.remove("spin");
      $("refresh").removeAttribute("aria-busy");
    });
  }
  function runLimited(items, n, fn) {
    var i = 0;
    function next() { if (i >= items.length) return Promise.resolve(); var it = items[i++]; return fn(it).then(next, next); }
    var workers = [];
    for (var w = 0; w < Math.min(n, items.length); w++) workers.push(next());
    return Promise.all(workers);
  }

  /* ---------- rendering ---------- */
  function homeId(h) { return "home-" + (h.project + "-" + (h.check.uuid || h.check.unique_key || h.check.name)).replace(/[^A-Za-z0-9_-]/g, "_"); }
  /* Homes being set up (15 Dec 2026, Matt: "it is in setup mode"): a Setup tag on the home's check in Healthchecks.io,
     so every device sees the same. Off, late or unfinished is expected there, so it is never counted as a problem. */
  function isSetup(h) { return tagsOf(h).some(function (t) { return t.toLowerCase() === "setup"; }); }
  function setSetup(h, on) {
    function change(tags) {
      var t = String(tags || "").split(/\s+/).filter(function (x) { return x && x.toLowerCase() !== "setup"; });
      if (on) t.push("Setup");
      return t.join(" ");
    }
    if (DEMO) { h.check.tags = change(h.check.tags); h.base = h.kind = isSetup(h) ? "setup" : classify(h.check, Date.now()); applyReach(); render(); return Promise.resolve(); }
    var path = "/checks/" + encodeURIComponent(h.check.uuid);
    // read the tags fresh, so a tag added elsewhere since the last refresh isn't lost; no JSON header: their server turns it away from a web page
    return api(h.key, path).then(function (c) {
      return fetch(API + path, { method: "POST", headers: { "X-Api-Key": h.key }, body: JSON.stringify({ tags: change(c.tags) }), cache: "no-store", referrerPolicy: "no-referrer" });
    }).then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(function (c) { h.check.tags = c.tags; h.base = h.kind = isSetup(h) ? "setup" : classify(h.check, Date.now()); applyReach(); render(); });
  }
  function setupToggle(h) {
    if (h.readOnly || !h.check.uuid || isCanary(h)) return null;
    var on = isSetup(h), label = on ? "Set-up finished, it's live" : "This home is being set up";
    var note = el("p", { class: "muted-note", role: "status", hidden: "" });
    var b = el("button", { class: "btn quiet setup-btn", type: "button", text: label });
    armed(b, label, on ? "Tap again: start watching it" : "Tap again: stop flagging it", function () {
      b.disabled = true; b.textContent = "Saving…";
      setSetup(h, !on).catch(function () { b.disabled = false; b.textContent = label; note.hidden = false; note.textContent = "Couldn't save that. Check your connection and try again."; });
    });
    return el("div", { class: "setup-box" }, [b, note]);
  }
  function tagsOf(h) { return String(h.check.tags || "").split(/\s+/).filter(Boolean); }
  function byStatusThenName(a, b) {
    return (ORDER[a.kind] - ORDER[b.kind]) || String(a.check.name).localeCompare(String(b.check.name), "en", { numeric: true });
  }

  function render() {
    var hasKeys = DEMO || state.keys.length > 0;
    $("empty").hidden = hasKeys;
    $("summary").hidden = !hasKeys;
    if (!hasKeys) {
      ["filters", "map", "notice", "fine-group", "setup-group", "idle-group"].forEach(function (id) { $(id).hidden = true; });
      $("problems").textContent = "";
      return;
    }

    // Projects (only shown when there is more than one)
    var projects = [];
    state.homes.forEach(function (h) { if (projects.indexOf(h.project) < 0) projects.push(h.project); });
    if (state.project !== "all" && projects.indexOf(state.project) < 0) state.project = "all";
    var homes = state.homes.filter(function (h) { return state.project === "all" || h.project === state.project; });

    var n = { offline: 0, attention: 0, late: 0, ok: 0, idle: 0, setup: 0 };
    homes.forEach(function (h) { n[h.kind]++; });

    // Headline: what needs Matt, in plain words
    var parts = [];
    if (n.offline) parts.push(plural(n.offline, "hub offline", "hubs offline"));
    if (n.attention) parts.push(plural(n.attention, "home needs", "homes need") + " attention");
    if (n.late) parts.push(n.late + " late");
    var headline = !state.loadedAt ? "Loading…" :
      !homes.length ? "No homes on the board yet" :
      parts.length ? cap(parts.join(", ")) :
      !n.ok ? "No live homes reporting yet" :
      (n.ok === 1 ? "The home is fine" : "All " + n.ok + " homes are fine");
    if (headline !== lastHeadline) { $("headline").textContent = headline; lastHeadline = headline; }
    $("pinline-dot").className = "pl-dot " + (n.offline ? "down" : n.attention || n.late ? "warn" : n.ok ? "ok" : "idle");
    $("pinline-text").textContent = headline + (state.loadedAt ? " · " + clock(state.loadedAt) : "");

    var sub = $("subline");
    if (state.failedAt && state.loadedAt && state.failedAt > state.loadedAt) {
      sub.textContent = "Couldn't refresh at " + clock(state.failedAt) + ". Showing the board from " + clock(state.loadedAt) + ".";
      sub.className = "subline stale";
    } else {
      sub.textContent = (state.loadedAt ? "Checked at " + clock(state.loadedAt) + " · updates every minute · " : "") + "v" + APP_VERSION;
      sub.className = "subline";
    }

    // Project chips
    var filters = $("filters");
    filters.hidden = projects.length < 2;
    filters.textContent = "";
    if (projects.length > 1) {
      [["all", "All homes", state.homes.length]].concat(projects.map(function (p) {
        return [p, p, state.homes.filter(function (h) { return h.project === p; }).length];
      })).forEach(function (o) {
        filters.appendChild(el("button", {
          class: "chip", type: "button", "aria-pressed": String(state.project === o[0]),
          onclick: function () { state.project = o[0]; state.mapView = null; render(); }
        }, [o[1], el("span", { class: "n", text: String(o[2]) })]));
      });
    }

    renderView();
    renderMap(homes);

    // Notices
    var notes = state.errors.slice();
    if (DEMO) notes.unshift("Demo: these are made-up homes, to show how the board looks.");
    if (!DEMO && homes.some(function (h) { return h.readOnly && h.kind === "attention"; }))
      notes.push("Some homes use a read-only key, which shows status only. Add the project's full key to see what's wrong.");
    if (phoneTailscaleOff()) notes.push("Can't reach " + homes.filter(function (h) { return canCheck(h) && viaTailscale(h.check.name) && missed(h.check.name); }).map(function (h) { return h.check.name; }).join(" or ") + " from this phone. Both the hubs' reports and this page are fine, so this phone's Tailscale is probably off.");
    $("notice").hidden = !notes.length;
    $("notice").textContent = notes.join(" ");

    // Problem cards
    var box = $("problems");
    box.textContent = "";
    homes.filter(function (h) { return h.kind === "offline" || h.kind === "attention" || h.kind === "late"; })
      .sort(byStatusThenName).forEach(function (h) { box.appendChild(buildHome(h)); });

    // Folded groups
    fillGroup("fine", homes.filter(function (h) { return h.kind === "ok"; }), n.ok === 1 ? "1 home is fine" : n.ok + " homes are fine");
    fillGroup("setup", homes.filter(function (h) { return h.kind === "setup"; }), plural(n.setup, "home", "homes") + " being set up");
    fillGroup("idle", homes.filter(function (h) { return h.kind === "idle"; }), plural(n.idle, "home", "homes") + " not reporting yet");
    renderUpdates();
    if (window.BushbyDash) window.BushbyDash.draw();
  }

  /* ---------- pinned top (v2.13): its height changes with the text, so the page is told it ---------- */
  function watchPin() {
    var pin = $("pin"), root = document.documentElement, line = $("pinline"), stuckAt = 0;
    line.addEventListener("click", function () { window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
    function stuck() { pin.classList.toggle("stuck", stuckAt > 0 && window.scrollY >= stuckAt - 2); }
    window.addEventListener("scroll", stuck, { passive: true });
    function set() {
      var tall = pin.offsetHeight, wide = matchMedia("(min-width: 1024px)").matches;
      // v2.17 (Matt: the pinned top took a third of the phone): on a phone the top scrolls away with the page and only the
      // tabs stay, with a one-line status above them. On a wide screen it is one row already, so it all stays.
      var tabs = $("views").hidden ? tall : pin.getBoundingClientRect().bottom - $("views").getBoundingClientRect().top + (tall > window.innerHeight * 0.5 ? 8 : 36);
      var skip = wide ? 0 : Math.max(0, Math.round(tall - tabs));
      line.style.bottom = (pin.getBoundingClientRect().bottom - $("views").getBoundingClientRect().top) + "px";
      stuckAt = skip;
      root.style.setProperty("--pin-skip", -skip + "px");
      root.style.setProperty("--pin-h", tall - skip + "px");
      stuck();
    }
    set();
    if (window.ResizeObserver) new ResizeObserver(set).observe(pin);
    window.addEventListener("resize", set);
  }

  /* ---------- Board / Dashboard switch (12 Dec 2026) ---------- */
  var STORE_VIEW = "bushby-status:view";
  var STORE_FOLD = "bushby-status:folded"; // home id -> true when its card is folded up (14 Dec 2026)
  function renderView() {
    var v = state.view || "board";
    document.querySelectorAll("#views [data-view]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-view") === v)); });
    $("views").hidden = !(DEMO || state.keys.length);
    $("board").hidden = v !== "board";
    $("dash").hidden = v !== "dash";
    $("logview").hidden = v !== "log";
    if (v === "log") renderLogView();
  }
  function setView(v) {
    state.view = v; save(STORE_VIEW, v); renderView();
    window.scrollTo(0, 0); // the tabs stay pinned, so a new tab has to start at its own top
    if (v === "dash" && window.BushbyDash) window.BushbyDash.draw();
    else if (v === "board") renderMap(mapHomes);
  }

  /* ---------- updates waiting (information only: never a problem) ---------- */
  function openUpdates() {
    var g = $("updates-group");
    if (g.hidden) return;
    if (state.view !== "log") setView("log");
    g.open = true;
    g.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    g.querySelector("summary").focus({ preventScroll: true });
  }
  var CATS = [
    { key: "check", label: "Check first" },
    { key: "wait", label: "Wait" },
    { key: "safe", label: "Safe to install" },
    { key: "new", label: "Not reviewed yet" }
  ];
  // The newest Bushby hub files (hub-files.json). A hub that reports older ones, or none, gets flagged.
  function loadHubFiles() {
    return fetch("hub-files.json", { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.status && j.updates) state.hubFiles = j; })
      .catch(function () {});
  }
  // null: can't tell yet; []: up to date; otherwise what is old, in plain words. Newer than listed is fine (v2.18, 16 Dec
  // 2026): Copenhagen may run files that aren't offered to the other homes yet. Versions are dates, so they sort as text.
  function filesBehind(p) {
    var want = state.hubFiles;
    if (!want || !p || !p.known) return null;
    if (!p.files) return ["status report (older than version numbers)", "one-tap updates (not reported)"];
    var out = [];
    if (p.files.status < want.status) out.push("status report " + p.files.status + " (newest " + want.status + ")");
    if (p.files.updates === "missing") out.push("one-tap updates not installed");
    else if (p.files.updates < want.updates) out.push("one-tap updates " + p.files.updates + " (newest " + want.updates + ")");
    return out;
  }
  function loadReview() {
    return fetch("update-review.json", { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && Array.isArray(j.items)) state.review = j; })
      .catch(function () {});
  }
  function reviewOf(text, home) {
    var items = (state.review && state.review.items) || [];
    var hit = null;
    items.forEach(function (it) {
      if (it.match !== text) return;
      if (it.home && it.home !== home) return;
      if (!hit || (it.home && !hit.home)) hit = it;
    });
    // 15 Dec 2026: no review from the site, so use Ask HQ's own (kept on this device, same exact name and version)
    var ai = !hit && window.HQAsk && window.HQAsk.reviewFor(text);
    if (ai) return { cat: ai.cat, note: "Ask HQ, " + fmtDay(ai.date) + ": " + ai.note, ai: true };
    var cat = hit && CATS.some(function (c) { return c.key === hit.category; }) ? hit.category : "new";
    return { cat: cat, note: hit ? hit.note || "" : "" };
  }
  function updatesOf(h) {
    var b = cachedBody(h);
    return b === null ? undefined : parseBody(b).updates; // undefined: not loaded; null: hub doesn't report updates
  }
  function isCore(u) { return /^home assistant (core|operating system|supervisor)\b/i.test(u); }
  // 13 Dec 2026 (Matt: "The update option for 3d model and files should be here"): Bushby's own updates for a home
  // (3D model engine, Bushby files) are listed in its Updates fold-out too, with the same guarded buttons as the Homes tab.
  // 13 Dec 2026 (Matt: "It should show 'installing or updating' bar"): a moving bar with what the hub is doing,
  // shown while any one-tap update, 3D model engine or Bushby files job runs.
  function workBar(text) {
    return el("div", { class: "workbar", role: "status", "aria-live": "polite" }, [
      el("p", { class: "workbar-text", text: text }),
      el("div", { class: "workbar-track", "aria-hidden": "true" }, [el("div", { class: "workbar-fill" })])
    ]);
  }
  // The hub has just installed this engine but its next report hasn't said so yet (the report comes every few minutes).
  function engineJustDone(h, want) {
    var d = demoHub(h.check.name), i = d ? { info: d } : hubInfo[h.check.name], pr = i && i.info && i.info.progress;
    var m = pr && /Installed engine (\d+\.\d+\.\d+)/.exec(pr);
    return !!(m && want && m[1] === want);
  }
  /* 2.26 (19 Dec 2026, Matt: "this should be the latest and greatest whenever we need to update something").
     1. A holiday let runs the Huso Host engine, which has its own numbers: it is never measured against, or offered, the homeowner one.
     2. The list (hub-files.json) is written by hand, so HQ checks it: once the test home has run something newer than the list for
        SOAK_DAYS, HQ says the list is behind. */
  function isLet(p) { return !!(p && p.model && /\bletting\b/i.test(p.model.text || "")); }
  // "": the list is right, or this isn't the test home; else { due, text }
  function listBehind(h, what) {
    var hf = state.hubFiles || {}, eng = what === "engine", listed = eng ? hf.engine : hf.pages, re = eng ? /^3D model engine (\d+(?:\.\d+)+)$/ : /^App pages (\d{4}-\S+)$/;
    if (!listed || !isCanary(h)) return null;
    var log = canaryLog(), top = log.filter(function (e) { return eng ? /^3D model engine\b/.test(e.t) : /^App pages\b/.test(e.t); })[0], m = top && re.exec(top.t);
    if (!m || (eng ? vcmp(m[1], listed) : strcmp(m[1], listed)) <= 0) return null;
    // Copenhagen can get a new version every day while something is being built, so the newest never reaches two days: a week past the list counts too.
    var past = log.filter(function (e) { var x = re.exec(e.t); return x && (eng ? vcmp(x[1], listed) : strcmp(x[1], listed)) > 0; }), old = past[past.length - 1];
    var due = dayDiff(top.date) >= SOAK_DAYS || dayDiff(old.date) >= 7;
    return { due: due, text: due ? "HQ's list still says " + listed + ". " + h.check.name + " has run newer ones since " + fmtDay(old.date) + " and is on " + m[1] + " now. Ask Claude to bring the list up to date."
      : "Being tried here since " + fmtDay(top.date) + ". It can go on HQ's list for the other homes on " + fmtDay(addDays(top.date, SOAK_DAYS)) + "." };
  }
  function bushbyUpdates(h) {
    var b = h.readOnly ? null : cachedBody(h);
    if (b === null || b === undefined) return { list: [], p: null, behind: null };
    var p = parseBody(b), hf = state.hubFiles || {}, list = [];
    var have = p.model && p.model.engine;
    if (have && !isLet(p) && hf.engine && hf.engine_md5 && vcmp(have, hf.engine) < 0 && !engineJustDone(h, hf.engine)) list.push("3D model engine " + have + " → " + hf.engine);
    var behind = filesBehind(p);
    if (behind && behind.length) list.push("Bushby files" + (p.files && p.files.status && hf.status ? " " + p.files.status + " → " + [hf.status, hf.updates].sort().pop() : ": newer version ready"));
    var pg = pagesState(h);
    if (pg && pg.behind) list.push("App pages" + (pg.have ? " " + pg.have : "") + " → " + hf.pages);
    var fx = fixPending(h); if (fx) list.unshift("Fix: " + theFix().name);
    return { list: list, p: p, behind: behind, pages: !!(pg && pg.behind), fix: fx };
  }
  function renderUpdates() {
    var homes = state.homes.filter(function (h) {
      return (state.project === "all" || h.project === state.project) && h.kind !== "idle";
    });
    var withUpd = [], silent = 0, readOnly = 0, total = 0;
    homes.forEach(function (h) {
      if (h.readOnly) { readOnly++; return; }
      var u = updatesOf(h);
      if (u === undefined) return;
      var bz = bushbyUpdates(h);
      if (u === null && !bz.list.length) { silent++; return; }
      u = u || { n: 0, list: [] };
      if (u.n || bz.list.length) { withUpd.push({ h: h, u: u, bz: bz }); total += u.n + bz.list.length; }
    });
    // Healthy and idle rows carry their own short updates note, so a fine home doesn't look update-free.
    homes.forEach(function (h) {
      var row = document.getElementById(homeId(h));
      var note = row && row.querySelector(".updnote");
      if (!note) return;
      var u = h.readOnly ? undefined : updatesOf(h);
      var fnote = row.querySelector(".filesnote");
      if (fnote) {
        var b = h.readOnly ? null : cachedBody(h), behind = b === null ? null : filesBehind(parseBody(b));
        fnote.hidden = !(behind && behind.length);
        fnote.textContent = behind && behind.length ? "Hub files out of date" : "";
      }
      note.textContent = "";
      note.hidden = !(u && u.n);
      if (u && u.n) note.appendChild(el("button", {
        class: "linkish", type: "button", onclick: openUpdates,
        text: plural(u.n, "update", "updates") + " waiting" + (u.list.length < u.n ? "" : sumCats(u.list, h.check.name, true))
      }));
    });
    var group = $("updates-group");
    group.hidden = !state.loadedAt || (!withUpd.length && !silent && !readOnly);
    if (group.hidden) { $("updates-jump").hidden = true; return; }
    var jump = $("updates-jump");
    jump.hidden = !withUpd.length;
    jump.textContent = withUpd.length ? plural(total, "update", "updates") + " waiting" : "";
    $("updates-title").textContent = withUpd.length
      ? plural(total, "update", "updates") + " waiting at " + plural(withUpd.length, "home", "homes")
      : "No updates waiting";
    var notes = [];
    if (withUpd.length && state.review) {
      var all = [];
      withUpd.forEach(function (x) { x.u.list.forEach(function (t) { all.push(reviewOf(t, x.h.check.name).cat); }); });
      if (all.length) notes.push("Reviewed " + fmtDay(state.review.reviewed) + ": " + CATS.map(function (c) {
        var n = all.filter(function (k) { return k === c.key; }).length;
        return n ? n + " " + c.label.toLowerCase() : null;
      }).filter(Boolean).join(", ") + ".");
    }
    if (silent) notes.push(plural(silent, "home doesn't", "homes don't") + " report updates yet: they need the newest Huso files.");
    if (readOnly) notes.push(plural(readOnly, "home uses", "homes use") + " a read-only key, so its updates can't be seen.");
    $("updates-hint").hidden = !notes.length;
    $("updates-hint").textContent = notes.join(" ");
    var ul = $("updates-list");
    ul.textContent = "";
    withUpd.sort(function (a, b) {
      return (b.u.list.some(isCore) - a.u.list.some(isCore)) || ((b.u.n + b.bz.list.length) - (a.u.n + a.bz.list.length)) ||
        String(a.h.check.name).localeCompare(String(b.h.check.name), "en", { numeric: true });
    }).forEach(function (x) {
      var home = x.h.check.name;
      var rated = x.u.list.map(function (t) {
        var r = reviewOf(t, home), o = { t: t, cat: r.cat, note: r.note, ai: r.ai };
        var ro = rollout(x.h, o); o.ok = ro.ok; o.why = ro.why;
        return o;
      });
      var more = x.u.n - rated.length;
      var blocks = CATS.map(function (c) {
        var these = rated.filter(function (r) { return r.cat === c.key; })
          .sort(function (a, b) { return isCore(b.t) - isCore(a.t); });
        if (!these.length) return null;
        return el("div", { class: "cat cat-" + c.key }, [
          el("p", { class: "cat-head", text: c.label + " (" + these.length + ")" }),
          el("ul", { class: "upd" }, these.map(function (r) {
            return el("li", null, [
              el("span", { class: "upd-name" + (isCore(r.t) ? " core" : ""), text: r.t }),
              r.note ? el("span", { class: "upd-note", text: r.note }) : null,
              r.why ? el("span", { class: "upd-roll" + (r.ok ? " ok" : ""), text: r.why }) : null
            ].filter(Boolean));
          }))
        ]);
      }).filter(Boolean);
      if (more > 0) blocks.push(el("p", { class: "cat-more", text: "and " + more + " more (the hub sends the first 25)" }));
      // 13 Dec 2026 (Matt: "there should be separate drop downs per house"): one fold-out per home, remembered.
      var ready = rated.filter(function (r) { return r.ok; }).length;
      var bz = x.bz, bzBox = null;
      if (bz.list.length) {
        var ea = engineAction(x.h, bz.p), fa = bz.behind && bz.behind.length ? filesAction(x.h, bz.p, bz.behind) : null;
        bzBox = el("div", { class: "cat cat-bushby" }, [
          el("p", { class: "cat-head", text: "Bushby (" + bz.list.length + ")" }),
          el("ul", { class: "upd" }, bz.list.map(function (t) { return el("li", null, [el("span", { class: "upd-name", text: t })]); })),
          bz.fix ? fixAction(x.h) : null, ea, fa, bz.pages ? pagesAction(x.h) : null
        ].filter(Boolean));
      }
      var det = el("details", { class: "updhome" }, [
        el("summary", null, [
          el("span", { class: "name", text: home || "(unnamed)" }),
          el("span", { class: "ago", text: plural(x.u.n + bz.list.length, "update", "updates") + (ready ? " · " + ready + " ready" : "") })
        ]),
        el("div", { class: "updbody" }, [
          bzBox,
          window.HQAsk && rated.some(function (r) { return r.cat === "new"; }) ? el("button", { class: "btn ask-review", type: "button",
            text: "Review with Ask HQ", onclick: function () { window.HQAsk.open(); window.HQAsk.ask("Review the updates at " + home); } }) : null,
          blocks.length ? el("div", { class: "cats" }, blocks) : null,
          x.u.n ? hubAction(x.h, rated.filter(function (r) { return r.ok; }).map(function (r) { return r.t; })) : null
        ].filter(Boolean))
      ]);
      det.open = !!updOpen[home];
      det.addEventListener("toggle", function () { updOpen[home] = det.open; });
      ul.appendChild(el("li", { class: "updli" }, [det]));
    });
  }
  /* ---------- roll-out: Copenhagen first, then the rest after 2 days ---------- */
  var SOAK_DAYS = 2;
  function isCanary(h) { return tagsOf(h).indexOf("Ring0") >= 0 || h.check.name === "Copenhagen"; }
  function canaryHome() { return state.homes.filter(isCanary)[0] || null; }
  function canaryLog() {
    var c = canaryHome(), b = c && cachedBody(c);
    return b ? (parseBody(b).installed || []) : [];
  }
  function dayDiff(iso) { return Math.floor((Date.now() - Date.parse(iso + "T00:00:00")) / 86400000); }
  function addDays(iso, n) { var d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
  // May this update be installed at this home with one tap? Returns { ok, why } (why is shown under the update)
  function rollout(h, r) {
    if (r.cat === "wait") return { ok: false, why: "" };
    if (r.cat === "new") return { ok: false, why: "Not reviewed yet, so not included." };
    if (isCanary(h)) return { ok: true, why: "" };
    var c = canaryHome(), cname = c ? c.check.name : "the test home";
    var hit = canaryLog().filter(function (e) { return e.t === r.t; })[0];
    if (hit) {
      var days = dayDiff(hit.date);
      if (days < SOAK_DAYS) return { ok: false, why: cname + " has run it since " + fmtDay(hit.date) + ". Ready here on " + fmtDay(addDays(hit.date, SOAK_DAYS)) + "." };
      if (c && (c.kind === "offline" || c.kind === "late")) return { ok: false, why: cname + " isn't reporting right now, so this waits." };
      var cb = c && cachedBody(c), cau = cb ? parseBody(cb).afterUpdate : null;
      if (cau && !cau.ok) return { ok: false, why: "On hold: something stopped working at " + cname + " after its update." };
      return { ok: true, why: cname + " has run it since " + fmtDay(hit.date) + "." };
    }
    var atCanary = c && (updatesOf(c) || { list: [] }).list.indexOf(r.t) >= 0;
    if (atCanary) return { ok: false, why: "Install it at " + cname + " first." };
    if (r.ai) return { ok: false, why: cname + " doesn't use it, and only Ask HQ has reviewed it. Install it by hand." };
    if (r.cat === "safe") return { ok: true, why: cname + " doesn't use it. Included because it's reviewed safe." };
    return { ok: false, why: cname + " doesn't use it, so install it by hand (or ask Claude)." };
  }

  var updOpen = {};      // home name -> its updates fold-out is open
  var hubInfo = {};      // home name -> { at, info | error }
  var hubPolls = {};     // home name -> interval while an install runs
  function actId(h) { return "act-" + homeId(h); }
  function demoHub(name) {
    if (!DEMO || name !== "Copenhagen") return null;
    return demoHub.info || (demoHub.info = { ready: true, running: false, guests: false, engine: true, engine_running: false, files: true, files_running: false, pages: true, pages_running: false, pages_version: "", progress: "Finished 2 Dec 18:40: 3 of 3 installed",
      waiting: (parseBody(DEMO_BODIES.Copenhagen).updates.list).map(function (t, i) { return { id: "update.demo_" + i, label: t }; }) });
  }
  function hubAction(h, eligible) {
    var name = h.check.name, H = window.BushbyHubs, box = el("div", { class: "act", id: actId(h) });
    var info = hubInfo[name], demo = demoHub(name);
    if (demo) info = { at: Date.now(), info: demo };
    var line = function (text, cls) { box.appendChild(el("p", { class: "act-line" + (cls ? " " + cls : ""), text: text })); };
    var setupBtn = function (text) {
      box.appendChild(el("button", { class: "btn quiet", type: "button", text: text, onclick: function () { openSettings(name); } }));
    };
    if (!demo && (!H || !H.address(name))) {
      if (eligible.length) setupBtn("Set up one-tap updates");
      return box;
    }
    if (!demo && !H.signedIn(name)) {
      box.appendChild(el("button", { class: "btn quiet", type: "button", text: "Sign in to " + name + " to install",
        onclick: function () { H.signIn(name).catch(function () { openSettings(name); }); } }));
      return box;
    }
    if (!info || (!demo && Date.now() - info.at > 20000)) { pollHub(h); if (!info) { line("Checking " + name + "'s hub…", "muted"); return box; } }
    if (info.error) {
      line(info.error === "wrong hub" ? info.detail : info.error === "signed out" ? "Signed out of " + name + "." : "Can't reach " + name + "'s hub (" + (info.detail || "no connection") + "). If it uses Tailscale, switch Tailscale on.", "warn");
      if (info.error !== "signed out") box.appendChild(el("button", { class: "btn quiet", type: "button", text: "Try again", onclick: function () { delete hubInfo[name]; pollHub(h); } }));
      if (info.error === "signed out") box.appendChild(el("button", { class: "btn quiet", type: "button", text: "Sign in again", onclick: function () { H.signIn(name); } }));
      return box;
    }
    var hub = info.info;
    if (!hub.ready) { line("The one-tap update package (bushby_updates.yaml) isn't on this hub yet.", "muted"); return box; }
    if (hub.running) { box.appendChild(workBar(hub.progress || "Installing…")); watchHub(h); return box; }
    var ids = eligible.map(function (t) { var w = hub.waiting.filter(function (x) { return x.label === t; })[0]; return w ? w.id : null; }).filter(Boolean);
    if (hub.guests) line("Guests are staying, so updates are blocked until they leave.", "warn");
    else if (!ids.length) line(eligible.length ? "Those updates are no longer waiting on the hub. Refreshing soon." : "Nothing ready to install here yet.", "muted");
    else {
      var core = eligible.some(isCore);
      var label = "Install " + plural(ids.length, "update", "updates");
      var btn = el("button", { class: "btn primary", type: "button", text: label });
      armed(btn, label, "Tap again: back up, then install " + ids.length, function () { startInstall(h, ids); });
      box.appendChild(btn);
      line(isCanary(h)
        ? "Backs up first, then installs Safe and Check first, one at a time. Wait and Not reviewed stay." + (core ? " Core goes last and restarts Home Assistant." : "")
        : "Only updates " + ((canaryHome() || { check: { name: "the test home" } }).check.name) + " has run for " + SOAK_DAYS + " days, or reviewed safe. Backs up first.", "muted");
    }
    if (hub.progress && !/^Installing|^Backing/.test(hub.progress)) line("Last run: " + hub.progress, "muted");
    return box;
  }
  function redrawAct(h) {
    var old = document.getElementById(actId(h));
    if (!old) return;
    var u = updatesOf(h), home = h.check.name;
    var eligible = u ? u.list.filter(function (t) { return rollout(h, Object.assign({ t: t }, reviewOf(t, home))).ok; }) : [];
    old.replaceWith(hubAction(h, eligible));
  }
  function pollHub(h) {
    var name = h.check.name;
    if (pollHub.busy && pollHub.busy[name]) return;
    (pollHub.busy = pollHub.busy || {})[name] = true;
    window.BushbyHubs.read(name).then(function (info) { hubInfo[name] = { at: Date.now(), info: info }; },
      function (e) {
        var prev = hubInfo[name] && hubInfo[name].info;
        if (prev && (prev.running || prev.files_running || prev.fix_running || /^Restarting/.test(prev.progress || "")) && !(e && e.message === "signed out")) {
          // Core (or the OS) restarts Home Assistant at the end of a run: keep waiting rather than alarm
          hubInfo[name] = { at: Date.now(), info: Object.assign({}, prev, { progress: "Home Assistant is restarting to finish the update. This takes a few minutes…" }) };
        } else hubInfo[name] = { at: Date.now(), error: e && e.wrongHub ? "wrong hub" : e && e.message === "signed out" ? "signed out" : "unreachable", detail: e && e.message };
      })
      .then(function () { pollHub.busy[name] = false; followJob(h); redrawAct(h); redrawEngine(h); redrawFiles(h); redrawPages(h); followFix(h); if (theFix() && h.check) redrawFix(h); });
  }
  function watchHub(h) {
    var name = h.check.name;
    if (hubPolls[name]) return;
    hubPolls[name] = setInterval(function () {
      if (document.visibilityState !== "visible") return;
      if (DEMO) return demoStep(h);
      pollHub(h);
      var i = hubInfo[name];
      if (i && i.info && !i.info.running) { clearInterval(hubPolls[name]); delete hubPolls[name]; setTimeout(refresh, 20000); }
    }, 5000);
  }
  /* ---------- after an update (15 Dec 2026, Matt: "will ask hq check after updates that things are ok") ----------
     HQ remembers what it just installed and follows the hub's own check, which runs 10 minutes after the run finishes
     (bushby_updates.yaml). The pass or fail always comes from the hub, word for word; Ask HQ only adds what to do and what
     to check by hand. Kept on this device, so it is still there if HQ was closed in between. */
  var STORE_JOBS = "bushby-status:after-updates", jobs = null;
  function allJobs() { if (!jobs) { jobs = load(STORE_JOBS, {}) || {}; } return jobs; }
  function saveJobs() { save(STORE_JOBS, allJobs()); drawAfter(); }
  function newJob(h, ids) {
    var i = DEMO ? demoHub(h.check.name) : (hubInfo[h.check.name] || {}).info || {};
    var names = ids.map(function (id) { return ((i.waiting || []).filter(function (w) { return w.id === id; })[0] || {}).label; }).filter(Boolean);
    allJobs()[h.check.name] = { at: Date.now(), names: names, before: i.progress || "", step: "run", say: "Starting…" };
    saveJobs();
  }
  function followJob(h) {
    var name = h.check.name, j = allJobs()[name], i = DEMO ? { info: demoHub(name) } : hubInfo[name], m;
    if (!j || j.step === "done" || !i || !i.info) return;
    var pr = i.info.progress || "";
    if (i.info.running) j.say = pr || "Installing…";
    else if (pr === j.before) return; // the line from the run before this one
    else if ((m = /^Finished (\d+ \w+ \d+:\d+): (.*)$/.exec(pr))) { j.step = "wait"; j.say = m[2]; }
    else if ((m = /^Checked (\d+ \w+ \d+:\d+): (.*)$/.exec(pr))) {
      j.step = "done"; j.when = m[1]; j.say = m[2];
      j.result = /^everything is running as before/.test(m[2]) ? "ok" : /^not working since the update/.test(m[2]) ? "bad" : "unknown";
      j.left = j.names.filter(function (n) { return (i.info.waiting || []).some(function (w) { return w.label === n; }); });
      j.notes = j.names.filter(function (n) { return j.left.indexOf(n) < 0; }).map(function (n) { return { n: n, t: reviewOf(n, name).note }; });
      saveJobs(); adviseJob(name);
      return;
    } else j.say = pr || j.say;
    saveJobs();
  }
  function adviseJob(name) {
    var j = allJobs()[name];
    if (!j || j.step !== "done" || j.advice || (j.failed || 0) >= 3 || DEMO || !window.HQAsk || !window.HQAsk.ready()) return;
    if (!j.notes.length && j.result === "ok") return;
    if (adviseJob.busy) return; // one at a time; not kept in storage, so closing HQ halfway can't block it
    adviseJob.busy = name; drawAfter();
    window.HQAsk.advise({ home: name, installed: j.notes, left: j.left, says: j.say, result: j.result }).then(function (t) { j.advice = t; }, function () { j.failed = (j.failed || 0) + 1; })
      .then(function () { adviseJob.busy = null; saveJobs(); });
  }
  /* ---------- locked out (16 Dec 2026) ----------
     Matt: "We need to be able to reset their login tho if they do get locked out". 15 wrong passwords lock an internet
     address out of a hub until somebody takes it off the list. Every signed-in home is asked with the 5-minute check. */
  var locked = {};  // home name -> { list, busy, said, at }
  var LOCK_WHERE = { home: "on the home's own internet, so probably someone who lives there", away: "from somewhere else", support: "over Huso's own support connection", unknown: "can't tell from where" };
  function askLocked(h, quick) {
    var name = h.check.name, H = window.BushbyHubs, l = locked[name] || {};
    if (DEMO || !H || !H.lockouts || !H.signedIn(name) || l.asking) return;
    locked[name] = Object.assign({}, l, { asking: true });
    H.lockouts(name).then(function (list) {
      var x = locked[name], was = x.busy; x.asking = false; x.list = list || [];
      if (was && (!x.which || !x.list.some(function (y) { return y.id === x.which; }) && (x.which !== "all" || !x.list.length))) { x.busy = 0; x.said = "Done at " + clock(Date.now()) + ". They can sign in again now, with the right password."; }
      else if (was && Date.now() - was > 5 * 60e3) { x.busy = 0; x.said = "The hub is back but they are still locked out. Please try again."; }
      drawAfter();
      if (x.busy) setTimeout(function () { askLocked(h); }, 8000);
    }, function () {
      var x = locked[name]; x.asking = false;
      if (x.busy && Date.now() - x.busy > 5 * 60e3) { x.busy = 0; x.said = "The hub hasn't come back after 5 minutes. Check it is online below."; }
      drawAfter();
      if (x.busy) setTimeout(function () { askLocked(h); }, 8000);
    });
  }
  function startLetIn(h, which) {
    var name = h.check.name, x = locked[name];
    x.busy = Date.now(); x.which = which; x.said = ""; drawAfter();
    if (DEMO) { setTimeout(function () { x.list = which === "all" ? [] : x.list.filter(function (y) { return y.id !== which; }); x.busy = 0; x.said = "Done at " + clock(Date.now()) + ". They can sign in again now, with the right password."; drawAfter(); }, 4000); return; }
    window.BushbyHubs.letBackIn(name, which).then(function () { setTimeout(function () { askLocked(h); }, 15000); },
      function (e) {
        // the restart can cut the answer off: only an answer that says no is a no
        if (e && /^the hub answered \d|signed out/.test(e.message || "")) { x.busy = 0; x.said = "The hub didn't accept that (" + e.message + "). Nothing changed."; drawAfter(); }
        else setTimeout(function () { askLocked(h); }, 15000);
      });
  }
  function openLetIn(h, y) {
    var name = h.check.name, all = y === "all";
    openHoldSheet(all ? "Let everyone back in at " + name + "?" : "Let them back in at " + name + "?", [
      all ? null : "Locked out " + ago(y.at, Date.now()) + ", " + (LOCK_WHERE[y.where] || LOCK_WHERE.unknown) + " (" + y.short + ").",
      "Check with the customer that it was them. If nobody there typed a wrong password, leave it locked.",
      "Home Assistant restarts to do it: the app, automations and alerts pause for about a minute. Heating and lights stay as they are.",
      "Their password doesn't change. If they've forgotten it, the home's owner can set a new one in the Huso app: gear > People in this home."
    ], "Press and hold to let them in", function () { startLetIn(h, all ? "all" : y.id); });
  }
  function drawLocked(box) {
    var n = 0;
    state.homes.forEach(function (h) {
      var name = h.check.name, x = locked[name];
      if (!x || !(x.busy || x.said || (x.list && x.list.length))) return;
      n++;
      var l = x.list || [], kids = [], p = function (t, c) { kids.push(el("p", { class: c || "", text: t })); };
      if (x.busy) p("Home Assistant is restarting. This takes about a minute.");
      else {
        if (x.said) p(x.said);
        if (l.length) {
          p("Too many wrong passwords (15). The hub keeps them out until you let them back in.");
          kids.push(el("ul", { class: "lock-list" }, l.map(function (y) {
            return el("li", null, [el("span", { text: cap(ago(y.at, Date.now())) + ", " + (LOCK_WHERE[y.where] || LOCK_WHERE.unknown) + " (" + y.short + ")" }),
              el("button", { class: "btn", type: "button", text: "Let back in…", onclick: function () { openLetIn(h, y); } })]);
          })));
        }
      }
      var title = x.busy ? name + ": letting them back in" : l.length ? name + ": " + plural(l.length, "address is", "addresses are") + " locked out" : name + ": nobody is locked out";
      box.appendChild(el("article", { class: "after-card lock-card " + (x.busy ? "busy" : l.length ? "unknown" : "ok") }, [
        el("h3", { text: title, role: "status" }), el("div", { class: "after-body" }, kids),
        x.busy ? null : el("div", { class: "after-acts" }, [
          l.length > 1 ? el("button", { class: "btn", type: "button", text: "Let everyone back in…", onclick: function () { openLetIn(h, "all"); } }) : null,
          x.said ? el("button", { class: "btn", type: "button", text: "Clear", onclick: function () { x.said = ""; drawAfter(); } }) : null
        ].filter(Boolean))
      ].filter(Boolean)));
    });
    return n;
  }
  function drawAfter() {
    var box = $("after"), all = allJobs(), names = Object.keys(all);
    box.textContent = "";
    var n = drawLocked(box);
    box.hidden = !names.length && !n;
    names.forEach(function (name) {
      var j = all[name], old = j.step !== "done" && Date.now() - j.at > 2 * 3600e3, kids = [];
      var p = function (t, c) { kids.push(el("p", { class: c || "", text: t })); };
      var title = j.step === "run" ? "Updating " + name : j.step === "wait" ? name + ": waiting for the hub's check"
        : j.result === "ok" ? name + " is running as before" : j.result === "bad" ? name + ": something stopped working" : name + ": the hub couldn't check";
      if (old) title = name + ": no check result yet";
      if (old) p("It's over 2 hours since the updates started. Look at " + name + " below, and check the hub is online.");
      else if (j.step === "run") p(j.say);
      else if (j.step === "wait") { p(cap(j.say) + (/[.!]$/.test(j.say) ? "" : ".")); p("The hub checks everything about 10 minutes after it finishes. You can close HQ; the result will be here when you come back.", "muted"); }
      else {
        p(j.result === "ok" ? "The hub checked at " + j.when + " (its own time): nothing that worked before has gone offline." : cap(j.say));
        if (j.result === "bad") p("The backup from just before the updates is on the hub if you need it.", "muted");
        if (j.left && j.left.length) p("Not installed, still waiting: " + j.left.join(", ") + ".", "warn");
        if (adviseJob.busy === name) p("Ask HQ is working out what to check by hand…", "muted");
        else if (j.advice) kids.push(window.HQAsk.rich(j.advice));
        else if (j.notes && j.notes.some(function (x) { return x.t; })) {
          p("From the reviews, to check by hand:");
          kids.push(el("ul", null, j.notes.filter(function (x) { return x.t; }).map(function (x) { return el("li", { text: x.n + ": " + x.t.replace(/^Ask HQ, [^:]*: /, "") }); })));
        }
      }
      var done = j.step === "done" || old;
      box.appendChild(el("article", { class: "after-card " + (old ? "unknown" : j.step === "done" ? j.result : "busy") }, [
        el("h3", { text: title, role: "status" }), el("div", { class: "after-body" }, kids),
        done ? el("div", { class: "after-acts" }, [
          el("button", { class: "btn", type: "button", text: "Clear", onclick: function () { delete allJobs()[name]; saveJobs(); } }),
          j.result === "bad" && window.HQAsk ? el("button", { class: "btn", type: "button", text: "Ask about this home", onclick: function () { window.HQAsk.open(name); } }) : null
        ].filter(Boolean)) : null
      ].filter(Boolean)));
    });
  }
  function followJobs() { // with every refresh, also after HQ was closed
    Object.keys(allJobs()).forEach(function (name) {
      var h = state.homes.filter(function (x) { return x.check.name === name; })[0], H = window.BushbyHubs;
      if (!h) return;
      if (allJobs()[name].step === "done") adviseJob(name);
      else if (DEMO) followJob(h);
      else if (H && H.signedIn(name)) pollHub(h);
    });
  }

  function startInstall(h, ids) {
    var name = h.check.name;
    newJob(h, ids);
    if (DEMO) { var d = demoHub(name); d.running = true; d.step = 0; d.ids = ids; d.progress = "Backing up before " + plural(ids.length, "update", "updates"); redrawAct(h); return; }
    hubInfo[name] = { at: Date.now(), info: Object.assign({}, (hubInfo[name] || {}).info, { running: true, progress: "Starting…" }) };
    redrawAct(h);
    window.BushbyHubs.install(name, ids).then(function () { setTimeout(function () { pollHub(h); }, 1500); },
      function (e) { delete allJobs()[name]; saveJobs(); hubInfo[name] = { at: Date.now(), error: e && e.message === "signed out" ? "signed out" : "unreachable" }; redrawAct(h); });
  }
  function demoStep(h) {
    var d = demoHub(h.check.name);
    if (!d.running) return;
    d.step++;
    if (d.step > d.ids.length) {
      d.running = false; d.progress = "Finished " + clock(Date.now()) + ": " + d.ids.length + " of " + d.ids.length + " installed";
      d.waiting = d.waiting.filter(function (w) { return d.ids.indexOf(w.id) < 0; });
      setTimeout(function () { d.progress = "Checked 15 Dec 10:51: everything is running as before the update."; followJob(h); redrawAct(h); }, 6000);
    } else {
      var w = d.waiting.filter(function (x) { return x.id === d.ids[d.step - 1]; })[0];
      d.progress = "Installing " + d.step + " of " + d.ids.length + ": " + (w ? w.label : "");
    }
    followJob(h); redrawAct(h);
  }

  /* ---------- signal strength (12 Dec 2026) ----------
     Zigbee: ZHA link quality (LQI) as the hub's own stick hears each device. Every Huso stick is a TI Z-Stack (CC2652P), where
     LQI is a straight radio scale: dBm is about LQI x 0.33 - 90 (2.35, 27 Dec 2026: under 50 was wrongly called weak;
     47 is about -74 dBm, a good link). Weak under 25 (about -82 dBm), fair 25-49, strong 50 and over. Wi-Fi: dBm, closer to 0 is stronger;
     ESPHome needs better than about -75 to stay reliably connected, and drops out below about -85. */
  function lqiBand(v) { return v === null ? "off" : v < 25 ? "weak" : v < 50 ? "fair" : "strong"; }
  function lqiDbm(v) { return Math.round(v * 0.33 - 90); }
  function dbmBand(v) { return v === null ? "off" : v < -85 ? "weak" : v < -75 ? "low" : v < -67 ? "fair" : "strong"; }
  function signalSummary(p) {
    var z = (p.zigbee && p.zigbee.list) || [], w = (p.wifi && p.wifi.list) || [], more = [], bits = [], s = "ok";
    var zOn = z.filter(function (d) { return d.v !== null; }), wOn = w.filter(function (d) { return d.v !== null; });
    var zWeak = zOn.filter(function (d) { return d.v < 25; }), wWeak = wOn.filter(function (d) { return d.v < -75; });
    if (z.length) bits.push("Zigbee: " + (zWeak.length ? plural(zWeak.length, "weak link", "weak links") : "all " + zOn.length + " fine") + (zOn.length ? " (weakest " + zOn[0].v + ", about " + String(lqiDbm(zOn[0].v)).replace("-", "−") + " dBm)" : ""));
    if (w.length) bits.push("Wi-Fi: " + (wOn.length ? "weakest " + wOn[0].v + " dBm" : "offline"));
    zWeak.forEach(function (d) { more.push(d.n + ": link quality " + d.v + " (about " + String(lqiDbm(d.v)).replace("-", "−") + " dBm, weak)"); });
    wWeak.forEach(function (d) { more.push(d.n + ": " + d.v + " dBm (" + (d.v < -85 ? "very weak, drops out" : "weak") + ")"); });
    w.filter(function (d) { return d.v === null && !d.wait; }).forEach(function (d) { more.push(d.n + ": not connected right now"); });
    var zWait = z.filter(function (d) { return d.wait; });
    if (zWait.length) more.push(plural(zWait.length, "Zigbee device has", "Zigbee devices have") + " no signal reading yet (they report it next time they check in): " + zWait.map(function (d) { return d.n; }).join(", "));
    if (zWeak.length || wWeak.length || w.some(function (d) { return d.v === null && !d.wait; })) s = "warn";
    return { s: s, value: bits.join(" · ") || "Nothing reported", more: more.length ? more : null };
  }

  /* ---------- Bushby files updates (12 Dec 2026) ----------
     Matt: "anything that needs updates there should be an option". Same guard as the 3D model: a quiet link opens a
     sheet, Cancel has the focus, then a 2-second press and hold. The hub checks the downloads and runs Home Assistant's
     configuration check before it restarts; if the check fails the old files go straight back. Copenhagen first: another
     home only once Copenhagen reports the same versions (and SOAK_DAYS after Copenhagen installed them from here). */
  var filePolls = {};
  function filesId(h) { return "files-" + homeId(h); }
  function filesLog(h) {
    var b = cachedBody(h);
    return (b ? (parseBody(b).installed || []) : []).filter(function (e) { return /^Bushby files\b/.test(e.t); });
  }
  function filesGate(h, hf) {
    if (isCanary(h)) return { ok: true };
    var c = canaryHome(), cname = c ? c.check.name : "the test home";
    var cb = c && cachedBody(c), cp = cb ? parseBody(cb) : null;
    if (!cp || !cp.files || cp.files.status < hf.status || cp.files.updates === "missing" || cp.files.updates < hf.updates) return { ok: false, why: "Update " + cname + " to these Bushby files first." };
    if (c.kind === "offline" || c.kind === "late") return { ok: false, why: cname + " isn't reporting right now, so this waits." };
    if (cp.afterUpdate && !cp.afterUpdate.ok) return { ok: false, why: "On hold: something stopped working at " + cname + " after its last update." };
    // each file counts from when it first went on there, and the newer of the two decides (one file can be updated alone)
    var hit = [hf.status, hf.updates].map(function (v) {
      return canaryLog().filter(function (e) { return /^Bushby files /.test(e.t) && e.t.slice(13).split("/").indexOf(v) >= 0; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; })[0];
    }).filter(Boolean).sort(function (a, b) { return a.date < b.date ? 1 : -1; })[0];
    if (hit && dayDiff(hit.date) < SOAK_DAYS) return { ok: false, why: cname + " has run them since " + fmtDay(hit.date) + ". Ready here on " + fmtDay(addDays(hit.date, SOAK_DAYS)) + "." };
    return { ok: true };
  }
  /* Can this home be reached from outside? (v2.17, 16 Dec 2026, Matt: "Make it happen")
     A hub can go on reporting in while nobody can get to it (its Cloudflare or Tailscale connection is down), and the home
     looked fine. Every signed-in home is now asked every 5 minutes while HQ is open. Two misses in a row, 20 seconds apart,
     turn the home amber. Tailscale homes depend on this phone's own Tailscale too: if none of them answer it is most likely
     the phone, so that is said once at the top instead of blaming each home. */
  var REACH_MS = 5 * 60e3, RETRY_MS = 20e3;
  var remoteOk = {};   // home name -> { at, ok, fails, why, since, busy }
  function viaTailscale(name) { var u = window.BushbyHubs && window.BushbyHubs.address(name); return /\.ts\.net$/i.test(String(u || "").replace(/^https:\/\//, "").replace(/[:\/].*$/, "")); }
  function canCheck(h) { var H = window.BushbyHubs; return !DEMO && !!H && !!H.reach && !!H.address(h.check.name) && H.signedIn(h.check.name); }
  function missed(name) { var r = remoteOk[name]; return !!r && r.fails >= 2; }
  // true when every Tailscale home is missing, so this phone's own Tailscale is the likely cause
  function phoneTailscaleOff() {
    var ts = state.homes.filter(function (h) { return canCheck(h) && viaTailscale(h.check.name) && h.base !== "offline" && h.base !== "idle" && h.base !== "setup"; });
    return ts.length > 0 && ts.every(function (h) { return missed(h.check.name); });
  }
  function unreachable(h) {
    if (DEMO) return h.check.name === "bsh-demo4";
    if (state.failedAt && state.failedAt >= state.loadedAt) return false; // Healthchecks didn't answer either: it's this phone's connection
    return canCheck(h) && missed(h.check.name) && !(viaTailscale(h.check.name) && phoneTailscaleOff());
  }
  function applyReach() {
    state.homes.forEach(function (h) {
      h.unreach = (h.base === "ok" || h.base === "attention") && unreachable(h);
      h.kind = h.unreach ? "attention" : h.base;
    });
  }
  function checkRemote(h) {
    var name = h.check.name, r = remoteOk[name] || { fails: 0 };
    if (!canCheck(h) || r.busy || h.base === "offline" || h.base === "idle" || h.base === "setup") return;
    if (r.at && Date.now() - r.at < (r.fails ? RETRY_MS - 1000 : REACH_MS)) return;
    remoteOk[name] = Object.assign({}, r, { busy: true });
    window.BushbyHubs.reach(name).then(function (a) {
      if (a.ok) return a;
      // a miss only counts if this phone is online: ask Healthchecks (no key, only "did it answer")
      return fetch("https://healthchecks.io/api/v3/status/", { mode: "no-cors", cache: "no-store", referrerPolicy: "no-referrer" }).then(function () { return a; }, function () { return null; });
    }).then(function (a) {
      if (!a) { remoteOk[name] = Object.assign({}, r, { busy: false }); return; }
      h = state.homes.filter(function (x) { return x.check.name === name; })[0] || h; // the list may have refreshed meanwhile
      if (!a.ok && document.visibilityState !== "visible") { remoteOk[name] = Object.assign({}, r, { busy: false }); return; } // a sleeping phone proves nothing
      var before = state.homes.map(function (x) { return x.kind; }).join() + phoneTailscaleOff();
      remoteOk[name] = a.ok ? { at: Date.now(), ok: true, fails: 0 } : { at: Date.now(), ok: false, fails: r.fails + 1, why: a.why, since: r.since || Date.now() };
      if (!a.ok && r.fails === 0) setTimeout(function () { if (document.visibilityState === "visible") checkRemote(h); }, RETRY_MS);
      applyReach();
      var after = state.homes.map(function (x) { return x.kind; }).join() + phoneTailscaleOff();
      if (before !== after) render(); else renderHome(h);
      if (a.ok && !a.out) askLocked(h);
    });
  }

  // What changed between the version a hub has and the newest (13 Dec 2026, Matt: "When there is a model update I want
  // a short explanation of what the update includes"). log is hub-files.json's engine_log or files_log.
  function whatsNew(log, have, want, cmp, max) {
    if (!log) return [];
    var vs = Object.keys(log).filter(function (v) { return (!have || cmp(v, have) > 0) && (!want || cmp(v, want) <= 0); })
      .sort(function (a, b) { return cmp(b, a); });
    var out = vs.slice(0, max || 4).map(function (v) { return v + ": " + log[v]; });
    if (vs.length > (max || 4)) out.push("…and " + plural(vs.length - (max || 4), "earlier change", "earlier changes"));
    return out;
  }
  function strcmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function filesAction(h, p, behind) {
    var name = h.check.name, H = window.BushbyHubs, hf = state.hubFiles || {};
    if (!hf.status_md5 || !hf.updates_md5) return null;
    var flog = filesLog(h), recent = !behind.length && flog.length && dayDiff(flog[0].date) <= 14 && !/went back/.test(flog[0].t);
    if (!behind.length && !recent) return null;
    var box = el("div", { class: "eng-act", id: filesId(h) });
    var line = function (text, cls) { box.appendChild(el("p", { class: "act-line" + (cls ? " " + cls : ""), text: text })); };
    var link = function (text, fn) { box.appendChild(el("button", { class: "btn quiet eng-link", type: "button", text: text, onclick: fn })); };
    var demo = demoHub(name), info = demo ? { at: Date.now(), info: demo } : hubInfo[name];
    if (!demo && (!H || !H.address(name))) { if (behind.length) line("To update them from here, add " + name + "'s hub under Settings, One-tap updates.", "muted"); return box; }
    if (!demo && !H.signedIn(name)) { link("Sign in to " + name + " to update its Bushby files", function () { H.signIn(name).catch(function () { openSettings(name); }); }); return box; }
    if (!info || (!demo && Date.now() - info.at > 20000)) { pollHub(h); if (!info) { line("Checking " + name + "'s hub…", "muted"); return box; } }
    if (info.error) { line(info.error === "wrong hub" ? info.detail : info.error === "signed out" ? "Signed out of " + name + "." : "Can't reach " + name + "'s hub right now.", "warn"); return box; }
    var hub = info.info;
    if (hub.files_running) { box.appendChild(workBar(hub.progress || "Updating the Bushby files…")); watchFiles(h); return box; }
    if (!hub.files) { line("This hub's one-tap updates file is too old to update itself. Ask Claude to put the new Bushby files on by hand, once; after that this link does it.", "muted"); return box; }
    if (hub.guests) { line("Guests are staying, so the Bushby files can't be changed until they leave.", "warn"); return box; }
    if (behind.length) {
      var g = filesGate(h, hf);
      if (g.ok) link("Update the Bushby files…", function () { openFilesSheet(h, "update", p, hf); });
      else line(g.why, "muted");
    }
    if (recent) link("Go back to the previous Bushby files…", function () { openFilesSheet(h, "back", p, hf); });
    if (hub.progress && /Bushby files/i.test(hub.progress)) line("Last: " + hub.progress, "muted");
    return box;
  }
  function redrawFiles(h) {
    var olds = [].slice.call(document.querySelectorAll('[id="' + filesId(h) + '"]'));
    if (olds.length > 1) { olds.slice(1).forEach(function (o) { var b2 = cachedBody(h), p2 = b2 === null ? null : parseBody(b2), bh2 = p2 ? filesBehind(p2) : null, n2 = bh2 ? filesAction(h, p2, bh2) : null; if (n2) o.replaceWith(n2); else o.remove(); }); }
    var old = olds[0];
    if (!old) return;
    var b = cachedBody(h), pp = b === null ? null : parseBody(b), bh = pp ? filesBehind(pp) : null;
    var nu = bh ? filesAction(h, pp, bh) : null;
    if (nu) old.replaceWith(nu); else old.remove();
  }
  function watchFiles(h) {
    var name = h.check.name;
    if (filePolls[name]) return;
    filePolls[name] = setInterval(function () {
      if (document.visibilityState !== "visible") return;
      if (DEMO) { var d = demoHub(name); if (d && d.files_running && Date.now() > d.filesDone) { d.files_running = false; d.progress = "Finished " + clock(Date.now()) + ": Home Assistant restarted to load the new Bushby files"; } redrawFiles(h); }
      else pollHub(h);
      var i = DEMO ? { info: demoHub(name) } : hubInfo[name];
      if (i && i.info && !i.info.files_running && !/^Restarting|^Checking/.test(i.info.progress || "")) { clearInterval(filePolls[name]); delete filePolls[name]; if (!DEMO) setTimeout(refresh, 20000); }
    }, 4000);
  }
  function startFiles(h, step, hf) {
    var name = h.check.name, said = step === "update" ? "Updating the Bushby files" : "Putting back the earlier Bushby files";
    if (DEMO) { var d = demoHub(name); d.files_running = true; d.progress = said; d.filesDone = Date.now() + 6000; redrawFiles(h); watchFiles(h); return; }
    hubInfo[name] = { at: Date.now(), info: Object.assign({}, (hubInfo[name] || {}).info, { files_running: true, progress: said }) };
    redrawFiles(h);
    window.BushbyHubs.files(name, step, hf).then(function () { setTimeout(function () { pollHub(h); watchFiles(h); }, 1500); },
      function (e) { hubInfo[name] = { at: Date.now(), error: e && e.message === "signed out" ? "signed out" : "unreachable" }; redrawFiles(h); });
  }
  function openFilesSheet(h, step, p, hf) {
    var name = h.check.name, up = step === "update", have = p.files || {};
    var facts = up ? [
      "Status report " + (have.status || "?") + " → " + hf.status + "; one-tap updates " + (have.updates || "?") + " → " + hf.updates + ".",
      (function () { var o = [have.status, have.updates].filter(Boolean).sort()[0], w = whatsNew(hf.files_log, o, [hf.status, hf.updates].sort().pop(), strcmp, 6); return w.length ? "What changes: " + w.join(" ") : hf.files_notes ? "What's new: " + hf.files_notes.replace(/^\S+:\s*/, "") : null; })(),
      "The hub checks each download, then runs Home Assistant's configuration check. If that fails, the old files go straight back and nothing restarts.",
      "If it passes, Home Assistant restarts to load them (a few minutes). The old files are kept, so you can go back."
    ] : [
      "Puts back the Bushby files the hub had before.",
      "Home Assistant restarts to load them (a few minutes)."
    ];
    openHoldSheet(up ? "Update " + name + "'s Bushby files?" : "Go back to " + name + "'s previous Bushby files?", facts,
      up ? "Press and hold to update" : "Press and hold to go back", function () { startFiles(h, step, hf); });
  }
  /* ---------- A fix to the hub part (2.40, 1 Jan 2027) ----------
     Matt was away from the laptop when a home needed a tested fix, and HQ couldn't send it. hub-files.json's "fix" names one fix.
     It shows on homes that run that part of Huso and don't have it. One press does all of it: if the hub's updater is too old to take a
     fix, that goes on first (one restart), then the fix (another). The job is kept on this device, so closing HQ half-way loses nothing:
     it carries on when HQ is open again. An urgent fix doesn't wait 2 days on the test home: it goes on the bench first, and Matt decides. */
  var fixPolls = {}, fixSeen = {}, partsSeen = {}, FIX_MAX = 20 * 60e3;
  function fixId(h) { return "fix-" + homeId(h); }
  function fixKey(name) { return "huso-hq:fix:" + name; }
  function fixJob(name, set) {
    try {
      if (set === null) { localStorage.removeItem(fixKey(name)); return null; }
      if (set) { localStorage.setItem(fixKey(name), JSON.stringify(set)); return set; }
      return JSON.parse(localStorage.getItem(fixKey(name)) || "null");
    } catch (e) { return null; }
  }
  function theFix() { var f = (state.hubFiles || {}).fix; return f && f.version && f.md5 && /^huso_(home|host)$/.test(f.part || "") ? f : null; }
  // null: no fix for this home, or can't tell yet
  function fixState(h) {
    var f = theFix(), name = h.check && h.check.name, H = window.BushbyHubs;
    if (!f || DEMO || h.readOnly || !H || !H.address(name) || !H.signedIn(name)) return null;
    var i = hubInfo[name], job = fixJob(name);
    if (!i) { pollHub(h); return null; }
    if (!i.info) return job && !job.end ? { f: f, job: job, info: {}, waiting: true } : null;
    var ps = partsSeen[name];
    if (!ps || Date.now() - ps.at > 600e3) {
      partsSeen[name] = { at: Date.now(), list: ps ? ps.list : null };
      H.parts(name).then(function (l) { partsSeen[name] = { at: Date.now(), list: l }; redrawFix(h); }, function () { delete partsSeen[name]; });
    }
    if (!job && (!ps || !ps.list || ps.list.indexOf(f.part) < 0)) return null;
    return { f: f, job: job, info: i.info, have: i.info.fix_have === f.part + " " + f.version || !!(job && job.end === "ok" && job.v === f.version) };
  }
  function fixPending(h) { var s = fixState(h); return !!(s && (!s.have || (s.job && !s.job.end))); }
  function fixAction(h) {
    var s = fixState(h); if (!s) return null;
    var name = h.check.name, f = s.f, hub = s.info, job = s.job, box = el("div", { class: "eng-act", id: fixId(h) });
    var line = function (text, cls) { box.appendChild(el("p", { class: "act-line" + (cls ? " " + cls : ""), text: text })); };
    var link = function (text, fn) { box.appendChild(el("button", { class: "btn quiet eng-link", type: "button", text: text, onclick: fn })); };
    if (job && !job.end) {
      box.appendChild(workBar((job.two ? "Step " + job.stage + " of 2. " : "") + (s.waiting ? "Waiting for the hub to come back…" : hub.progress || "Starting…")));
      line("You can close HQ. It carries on from here when you open it again.", "muted");
      watchFix(h); return box;
    }
    if (job && job.say) line(job.say, job.end === "ok" ? "" : "warn");
    if (hub.guests) { if (!s.have) line("Guests are staying, so this can't go on until they leave.", "warn"); return box; }
    if (!s.have) {
      if (hub.fixer || (f.updater_from || []).indexOf(hub.updater) >= 0) link("Put the fix on…", function () { openFixSheet(h, "update", f, !hub.fixer); });
      else line("This hub's updater is " + (hub.updater || "not known") + ", which this fix wasn't made for. Ask Claude.", "muted");
    } else if (hub.fixer && !/ earlier$/.test(hub.fix_have || "") && hub.fix_have === f.part + " " + f.version) link("Go back to before the fix…", function () { openFixSheet(h, "back", f, false); });
    return box.childNodes.length ? box : null;
  }
  function redrawFix(h) {
    var s = fixState(h), name = h.check.name, k = s ? [s.have, s.job && s.job.end, s.job && s.job.stage].join("|") : "";
    if (fixSeen[name] !== k) { fixSeen[name] = k; renderHome(h); renderUpdates(); return; }
    [].slice.call(document.querySelectorAll('[id="' + fixId(h) + '"]')).forEach(function (o) { var n = fixAction(h); if (n) o.replaceWith(n); else o.remove(); });
  }
  function watchFix(h) {
    var name = h.check.name;
    if (fixPolls[name]) return;
    fixPolls[name] = setInterval(function () {
      var j = fixJob(name);
      if (!j || j.end) { clearInterval(fixPolls[name]); delete fixPolls[name]; setTimeout(refresh, 5000); return; }
      if (document.visibilityState === "visible") pollHub(h);
    }, 4000);
  }
  function fixEnd(h, job, ok, say) { job.end = ok ? "ok" : "stopped"; job.say = say; fixJob(h.check.name, job); redrawFix(h); fixSay(h, ok, say); }
  // the Updates tab empties once the fix is on, so say how it ended
  function fixSay(h, ok, say) {
    var close = el("button", { class: "btn primary", type: "button", text: "OK" });
    var d = el("dialog", { class: "eng-sheet", "aria-labelledby": "fix-title" }, [el("div", { class: "sheet" }, [
      el("div", { class: "sheet-head" }, [el("h2", { id: "fix-title", text: h.check.name + (ok ? ": done" : ": not finished") })]),
      el("p", { text: say }), el("div", { class: "sheet-actions" }, [close])
    ])]);
    close.addEventListener("click", function () { d.close(); });
    d.addEventListener("close", function () { d.remove(); });
    document.body.appendChild(d); d.showModal(); close.focus();
  }
  function fixCall(h, job) {
    var name = h.check.name, H = window.BushbyHubs, hf = state.hubFiles || {}, f = theFix(), i = (hubInfo[name] || {}).info || {};
    job.before = i.progress || ""; job.called = Date.now(); fixJob(name, job);
    var go = job.stage === 1 && job.two
      // both versions always go: her hub's old updater reads them by position, so a blank one would shift the rest (tested 1 Jan 2027)
      ? H.files(name, "update", { status: hf.status, status_md5: hf.status_md5, updates: f.updater, updates_md5: f.updater_md5 })
      : H.fix(name, job.step, f);
    hubInfo[name] = { at: Date.now(), info: Object.assign({}, i, { progress: job.stage === 1 && job.two ? "Getting the hub ready" : "Putting the fix on", files_running: true }) };
    redrawFix(h); watchFix(h);
    go.then(function () { setTimeout(function () { pollHub(h); }, 1500); }, function (e) {
      fixEnd(h, job, false, e && e.message === "signed out" ? "Signed out of " + name + ". Sign in and try again. Nothing was changed by this step." : "The hub didn't take the request. Wait a minute, then look at what it says here before trying again.");
    });
  }
  // after every look at the hub: has this step finished, and what's next?
  function followFix(h) {
    var name = h.check && h.check.name, job = name && fixJob(name), f = theFix(), i = name && hubInfo[name];
    if (!job || job.end || !f) return;
    if (job.v !== f.version) { fixJob(name, null); return; }
    if (Date.now() - job.called > FIX_MAX) { fixEnd(h, job, false, "No result after 20 minutes. Check the home is online before doing anything else."); return; }
    if (!i || !i.info || i.info.files_running || i.info.fix_running || Date.now() - job.called < 2500) return;
    var hub = i.info, p = hub.progress || "", first = job.stage === 1 && job.two;
    if (p === job.before || /^(Restarting|Checking|Trying|Updating|Putting|Getting|Home Assistant is restarting)/.test(p)) return;
    if (/the hub already has this fix/.test(p)) { fixEnd(h, job, true, "This hub already has the fix."); return; }
    if (/not (changed|put on)/i.test(p)) { fixEnd(h, job, false, p); return; }
    if (!/^Finished/.test(p)) return;
    if (first) {
      if (hub.updater !== f.updater || !hub.fixer) { fixEnd(h, job, false, "The hub restarted but is still on updater " + hub.updater + ". The fix is not on."); return; }
      job.stage = 2; fixCall(h, job); return;
    }
    if (hub.fix_have !== (job.step === "update" ? f.part + " " + f.version : f.part + " earlier")) { fixEnd(h, job, false, "The hub restarted but doesn't say the change is on."); return; }
    if (job.looking) return;
    job.looking = true;
    window.BushbyHubs.parts(name).then(function (l) {
      delete job.looking; partsSeen[name] = { at: Date.now(), list: l };
      if (l.indexOf(f.part) < 0) fixEnd(h, job, false, "The hub is back, but that part of Huso didn't start. " + (job.step === "update" ? "Press Go back to before the fix." : "Ask Claude."));
      else fixEnd(h, job, true, (job.step === "update" ? "The fix is on and running, " : "Back to before the fix, ") + clock(Date.now()) + ".");
    }, function () { delete job.looking; });
  }
  function startFix(h, step, f, two) { fixCall(h, { v: f.version, step: step, two: !!two, stage: 1, called: Date.now() }); }
  function openFixSheet(h, step, f, two) {
    var name = h.check.name, up = step === "update";
    openHoldSheet(up ? "Put the " + f.name + " fix on " + name + "?" : "Take the " + f.name + " fix off " + name + "?", up ? [
      f.says,
      two ? "The hub restarts twice, about 5 minutes in all: first to learn how to take a fix, then to load it." : "The hub restarts once, about 3 minutes in all.",
      "The app and the heating controls stop for about a minute at each restart. A boiler that is on stays on.",
      "The hub checks the fix and tries it before restarting. If anything is wrong, the old file goes straight back."
    ] : ["Puts back the file from before the fix, with its old fault.", "The hub restarts once."],
      up ? "Press and hold to fix" : "Press and hold to go back", function () { startFix(h, step, f, two); });
  }
  /* ---------- App pages (16 Dec 2026) ----------
     Alerts & automations, Menu, Quick access and Alexa, updated from here instead of through the hub's drive. Same guard as
     the files above; the hub keeps the pages before, and nothing restarts. Copenhagen first, others after SOAK_DAYS. */
  var pagePolls = {}, pagesSeen = {};
  function pagesId(h) { return "pages-" + homeId(h); }
  function pagesHub(h) {
    var name = h.check.name, H = window.BushbyHubs, d = demoHub(name);
    if (d) return { at: Date.now(), info: d };
    if (!H || !H.address(name) || !H.signedIn(name)) return null;
    return hubInfo[name] || { at: 0 };
  }
  // null: can't tell (not signed in, or a hub whose files are too old for this); else { have, behind }
  function pagesState(h) {
    var hf = state.hubFiles || {}, i = pagesHub(h);
    if (!hf.pages || !hf.pages_md5 || !i) return null;
    if (!i.info) { if (!i.error) pollHub(h); return null; }
    if (!i.info.pages) return null;
    var v = i.info.pages_version, have = /^\d{4}-/.test(v || "") ? v : "";
    // 2.25 (19 Dec 2026): no version written down isn't the same as out of date. Findon's pages came with Huso Host, so HQ
    // called them old and offered a homeowner version over the top. Unknown is shown as unknown, with no button.
    if (!have) return { have: "", behind: false, unknown: true };
    return { have: have, behind: have < hf.pages };
  }
  function pagesGate(h, want) {
    if (isCanary(h)) return { ok: true };
    var c = canaryHome(), cname = c ? c.check.name : "the test home", log = canaryLog().filter(function (e) { return /^App pages\b/.test(e.t); });
    var hit = log.filter(function (e) { return e.t === "App pages " + want; })[0];
    if (!hit) return { ok: false, why: "Update " + cname + " to these app pages first." };
    if (/went back/.test(log[0].t)) return { ok: false, why: "On hold: " + cname + " went back to its earlier app pages." };
    if (c.kind === "offline" || c.kind === "late") return { ok: false, why: cname + " isn't reporting right now, so this waits." };
    if (dayDiff(hit.date) < SOAK_DAYS) return { ok: false, why: cname + " has run them since " + fmtDay(hit.date) + ". Ready here on " + fmtDay(addDays(hit.date, SOAK_DAYS)) + "." };
    return { ok: true };
  }
  function pagesAction(h) {
    var st = pagesState(h), i = pagesHub(h), hf = state.hubFiles || {};
    if (!st) return null;
    if (!DEMO && Date.now() - i.at > 20000) pollHub(h);
    var hub = i.info, box = el("div", { class: "eng-act", id: pagesId(h) });
    var line = function (text, cls) { box.appendChild(el("p", { class: "act-line" + (cls ? " " + cls : ""), text: text })); };
    var link = function (text, fn) { box.appendChild(el("button", { class: "btn quiet eng-link", type: "button", text: text, onclick: fn })); };
    if (hub.pages_running) { box.appendChild(workBar(hub.progress || "Updating the app pages…")); watchPages(h); return box; }
    if (hub.guests) { if (st.behind) line("Guests are staying, so the app pages can't be changed until they leave.", "warn"); return box; }
    if (st.behind) {
      var g = pagesGate(h, hf.pages);
      if (g.ok) link("Update the app pages…", function () { openPagesSheet(h, "update", st, hf); });
      else line(g.why, "muted");
    }
    var b = cachedBody(h), log = b ? (parseBody(b).installed || []).filter(function (e) { return /^App pages\b/.test(e.t); }) : [];
    if (!st.behind && log.length && dayDiff(log[0].date) <= 14 && !/went back/.test(log[0].t)) link("Go back to the previous app pages…", function () { openPagesSheet(h, "back", st, hf); });
    if (hub.progress && /app pages/i.test(hub.progress)) line("Last: " + hub.progress, "muted");
    return box;
  }
  function redrawPages(h) {
    var i = pagesHub(h), k = i && i.info ? [i.info.pages, i.info.pages_version].join("|") : "", name = h.check.name;
    if (pagesSeen[name] !== k) { pagesSeen[name] = k; renderHome(h); renderUpdates(); return; } // the light and the list change too
    [].slice.call(document.querySelectorAll('[id="' + pagesId(h) + '"]')).forEach(function (o) { var n = pagesAction(h); if (n) o.replaceWith(n); else o.remove(); });
  }
  function watchPages(h) {
    var name = h.check.name;
    if (pagePolls[name]) return;
    pagePolls[name] = setInterval(function () {
      if (document.visibilityState !== "visible") return;
      if (DEMO) { var d = demoHub(name); if (d.pages_running && Date.now() > d.pagesDone) { d.pages_running = false; d.pages_version = d.pagesNext; d.progress = "Finished " + clock(Date.now()) + ": " + d.pagesSaid + " Close and reopen the app to see them."; } redrawPages(h); }
      else pollHub(h);
      var i = pagesHub(h);
      if (!i || (i.info && !i.info.pages_running)) { clearInterval(pagePolls[name]); delete pagePolls[name]; if (!DEMO) setTimeout(refresh, 20000); }
    }, 3000);
  }
  function startPages(h, step, hf) {
    var name = h.check.name, up = step === "update", said = up ? "Updating the app pages to " + hf.pages : "Going back to the previous app pages";
    if (DEMO) { var d = demoHub(name); d.pages_running = true; d.progress = said; d.pagesDone = Date.now() + 5000; d.pagesNext = up ? hf.pages : ""; d.pagesSaid = up ? "Installed app pages " + hf.pages + " (1 page changed)." : "Back on app pages (earlier) (1 page changed)."; redrawPages(h); watchPages(h); return; }
    hubInfo[name] = { at: Date.now(), info: Object.assign({}, (hubInfo[name] || {}).info, { pages_running: true, progress: said }) };
    redrawPages(h);
    window.BushbyHubs.pages(name, step, hf).then(function () { setTimeout(function () { pollHub(h); watchPages(h); }, 1500); },
      function (e) { hubInfo[name] = { at: Date.now(), error: e && e.message === "signed out" ? "signed out" : "unreachable" }; redrawPages(h); });
  }
  function openPagesSheet(h, step, st, hf) {
    var name = h.check.name, up = step === "update", w = whatsNew(hf.pages_log, st.have, hf.pages, strcmp, 6);
    openHoldSheet(up ? "Update " + name + "'s app pages?" : "Go back to " + name + "'s previous app pages?", up ? [
      "App pages " + (st.have ? st.have + " → " : "") + hf.pages + ": Alerts & automations, Menu, Quick access and Alexa.",
      w.length ? "What changes: " + w.join(" ") : null,
      "The hub checks the download before using it and keeps the old pages, so you can go back.",
      "Nothing restarts. Close and reopen the app to see the new pages."
    ] : ["Puts back the app pages the hub had before.", "Nothing restarts. Automations already set up keep running."],
      up ? "Press and hold to update" : "Press and hold to go back", function () { startPages(h, step, hf); });
  }
  // The same guarded sheet as the 3D model engine: Cancel has the focus, the action needs a 2-second press and hold.
  function openHoldSheet(title, facts, label, go) {
    var close = el("button", { class: "btn quiet", type: "button", text: "Cancel" });
    var fill = el("span", { class: "hold-fill", "aria-hidden": "true" });
    var txt = el("span", { class: "hold-txt", text: label });
    var hold = el("button", { class: "btn primary hold", type: "button", "aria-describedby": "hold-hint" }, [fill, txt]);
    var d = el("dialog", { class: "eng-sheet", "aria-labelledby": "hold-title" }, [el("div", { class: "sheet" }, [
      el("div", { class: "sheet-head" }, [el("h2", { id: "hold-title", text: title })]),
      el("ul", { class: "eng-facts" }, facts.filter(Boolean).map(function (t) { return el("li", { text: t }); })),
      el("p", { class: "hint", id: "hold-hint", text: "To stop a slip of the finger, keep pressing the button for 2 seconds. Let go early and nothing happens." }),
      el("div", { class: "sheet-actions eng-btns" }, [close, hold])
    ])]);
    var t0 = 0, raf = 0, fired = false;
    function reset() { t0 = 0; cancelAnimationFrame(raf); fill.style.width = "0%"; if (!fired) txt.textContent = label; }
    function tick() {
      if (!t0) return;
      var k = Math.min(1, (Date.now() - t0) / HOLD_MS);
      fill.style.width = (k * 100).toFixed(1) + "%";
      if (k >= 1) { fired = true; t0 = 0; d.close(); go(); return; }
      raf = requestAnimationFrame(tick);
    }
    function begin(e) { if (fired || t0) return; if (e && e.preventDefault) e.preventDefault(); t0 = Date.now(); txt.textContent = "Keep holding…"; raf = requestAnimationFrame(tick); }
    hold.addEventListener("pointerdown", function (e) { try { hold.setPointerCapture(e.pointerId); } catch (x) {} begin(e); });
    ["pointerup", "pointercancel", "lostpointercapture", "blur"].forEach(function (ev) { hold.addEventListener(ev, reset); });
    hold.addEventListener("keydown", function (e) { if ((e.key === " " || e.key === "Enter") && !e.repeat) begin(e); else if (e.key === " " || e.key === "Enter") e.preventDefault(); });
    hold.addEventListener("keyup", function (e) { if (e.key === " " || e.key === "Enter") reset(); });
    hold.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    close.addEventListener("click", function () { d.close(); });
    d.addEventListener("close", function () { reset(); d.remove(); });
    document.body.appendChild(d);
    d.showModal();
    close.focus();
  }

  /* ---------- 3D model engine updates (10 Dec 2026) ----------
     Matt: engine updates for live homes run from this page; Studio only sets homes up, so it always uses the newest.
     "Make it safe so I don't accidentally press it": a quiet link under the 3D model light opens a sheet, Cancel has
     the focus, and the hub is only asked after a 2-second press and hold. Copenhagen first; another home only once
     Copenhagen has run the new engine for 2 days, its model reports it, and nothing broke there. */
  function vcmp(a, b) {
    a = String(a).split(".").map(Number); b = String(b).split(".").map(Number);
    for (var i = 0; i < Math.max(a.length, b.length); i++) { var d = (a[i] || 0) - (b[i] || 0); if (d) return d; }
    return 0;
  }
  var HOLD_MS = 2000;
  var engPolls = {};
  function engId(h) { return "eng-" + homeId(h); }
  function engineLog(h) {
    var b = cachedBody(h);
    return (b ? (parseBody(b).installed || []) : []).filter(function (e) { return /^3D model engine\b/.test(e.t); });
  }
  function engineGate(h, want) {
    if (isCanary(h)) return { ok: true };
    // 10 Dec 2026 (Matt): each customer needs an offline test version first. Studio builds this home's model with the
    // new engine on the laptop; "Looks OK" there tags this home's check engine-ok-<version>. Locked until then.
    if (tagsOf(h).indexOf("engine-ok-" + want) < 0) return { ok: false, why: "Locked until engine " + want + " is tested for " + h.check.name + " on the laptop: Studio, Engine tests, then Looks OK." };
    var c = canaryHome(), cname = c ? c.check.name : "the test home";
    var hit = canaryLog().filter(function (e) { return e.t === "3D model engine " + want; })[0];
    if (!hit) return { ok: false, why: "Update " + cname + " to engine " + want + " first." };
    if (dayDiff(hit.date) < SOAK_DAYS) return { ok: false, why: cname + " has run engine " + want + " since " + fmtDay(hit.date) + ". Ready here on " + fmtDay(addDays(hit.date, SOAK_DAYS)) + "." };
    if (c && (c.kind === "offline" || c.kind === "late")) return { ok: false, why: cname + " isn't reporting right now, so this waits." };
    var cb = c && cachedBody(c), cp = cb ? parseBody(cb) : null;
    if (!cp || !cp.model || !cp.model.engine || vcmp(cp.model.engine, want) < 0) return { ok: false, why: cname + "'s model hasn't reported engine " + want + " yet, so this waits." };
    if (cp.afterUpdate && !cp.afterUpdate.ok) return { ok: false, why: "On hold: something stopped working at " + cname + " after its last update." };
    return { ok: true, why: cname + " has run it since " + fmtDay(hit.date) + "." };
  }
  function engineAction(h, p) {
    var name = h.check.name, H = window.BushbyHubs, hf = state.hubFiles || {};
    var want = hf.engine, md5 = hf.engine_md5, have = p && p.model && p.model.engine;
    var behind = !!(want && md5 && have && !isLet(p) && vcmp(have, want) < 0);
    // "Go back" only once the hub has an earlier engine to go back to (its second engine install onwards)
    var elog = engineLog(h), recent = elog.length >= 2 && dayDiff(elog[0].date) <= 14;
    if (!behind && !recent) return null;
    var box = el("div", { class: "eng-act", id: engId(h) });
    var line = function (text, cls) { box.appendChild(el("p", { class: "act-line" + (cls ? " " + cls : ""), text: text })); };
    var link = function (text, fn) { box.appendChild(el("button", { class: "btn quiet eng-link", type: "button", text: text, onclick: fn })); };
    var demo = demoHub(name), info = demo ? { at: Date.now(), info: demo } : hubInfo[name];
    if (!demo && (!H || !H.address(name))) { if (behind) line("To update it from here, add " + name + "'s hub under Settings, One-tap updates.", "muted"); return box; }
    if (!demo && !H.signedIn(name)) { link("Sign in to " + name + " to update its 3D model", function () { H.signIn(name).catch(function () { openSettings(name); }); }); return box; }
    if (!info || (!demo && Date.now() - info.at > 20000)) { pollHub(h); if (!info) { line("Checking " + name + "'s hub…", "muted"); return box; } }
    if (info.error) { line(info.error === "wrong hub" ? info.detail : info.error === "signed out" ? "Signed out of " + name + "." : "Can't reach " + name + "'s hub right now.", "warn"); return box; }
    var hub = info.info;
    if (!hub.engine) { line("This hub hasn't got the 3D model update package yet (bushby_updates.yaml " + (hf.updates || "") + ").", "muted"); return box; }
    if (hub.engine_running) { box.appendChild(workBar(hub.progress || "Updating the 3D model…")); watchEngine(h); return box; }
    if (behind && engineJustDone(h, want)) { line("✓ Installed engine " + want + ". Open screens reload by themselves; the board shows the new version after the hub's next report.", "done"); return box; }
    if (hub.guests) { line("Guests are staying, so the 3D model can't be changed until they leave.", "warn"); return box; }
    if (behind) {
      var g = engineGate(h, want);
      if (g.ok) link("Update the 3D model to engine " + want + "…", function () { openEngineSheet(h, "update", have, want, md5); });
      else line(g.why, "muted");
    }
    if (recent && !behind) link("Go back to the previous engine…", function () { openEngineSheet(h, "back", have, want, md5); });
    if (hub.progress && /3D model|engine/i.test(hub.progress)) line("Last: " + hub.progress, "muted");
    return box;
  }
  function redrawEngine(h) {
    var olds = [].slice.call(document.querySelectorAll('[id="' + engId(h) + '"]'));
    if (olds.length > 1) { olds.slice(1).forEach(function (o) { var b2 = cachedBody(h), n2 = b2 === null ? null : engineAction(h, parseBody(b2)); if (n2) o.replaceWith(n2); else o.remove(); }); }
    var old = olds[0];
    if (!old) return;
    var b = cachedBody(h), nu = b === null ? null : engineAction(h, parseBody(b));
    if (nu) old.replaceWith(nu); else old.remove();
  }
  function watchEngine(h) {
    var name = h.check.name;
    if (engPolls[name]) return;
    engPolls[name] = setInterval(function () {
      if (document.visibilityState !== "visible") return;
      if (DEMO) { var d = demoHub(name); if (d && d.engine_running && Date.now() > d.engDone) { d.engine_running = false; d.progress = "Finished " + clock(Date.now()) + ": " + d.engSaid + " Screens reload by themselves within a minute."; } redrawEngine(h); }
      else pollHub(h);
      var i = DEMO ? { info: demoHub(name) } : hubInfo[name];
      if (i && i.info && !i.info.engine_running) { clearInterval(engPolls[name]); delete engPolls[name]; if (!DEMO) setTimeout(refresh, 20000); }
    }, 4000);
  }
  function startEngine(h, step, want, md5) {
    var name = h.check.name, said = step === "update" ? "Updating the 3D model engine to " + want : "Going back to the previous 3D model engine";
    if (DEMO) {
      var d = demoHub(name); d.engine_running = true; d.progress = said; d.engDone = Date.now() + 6000;
      d.engSaid = step === "update" ? "Installed engine " + want + " on 1 model page." : "Back on the earlier engine on 1 model page.";
      redrawEngine(h); watchEngine(h); return;
    }
    hubInfo[name] = { at: Date.now(), info: Object.assign({}, (hubInfo[name] || {}).info, { engine_running: true, progress: said }) };
    redrawEngine(h);
    window.BushbyHubs.engine(name, step, want, md5).then(function () { setTimeout(function () { pollHub(h); watchEngine(h); }, 1500); },
      function (e) { hubInfo[name] = { at: Date.now(), error: e && e.message === "signed out" ? "signed out" : "unreachable" }; redrawEngine(h); });
  }
  function openEngineSheet(h, step, have, want, md5) {
    var name = h.check.name, up = step === "update", hf = state.hubFiles || {};
    var facts = up ? [
      "Engine " + have + " → " + want + ".",
      (function () { var w = whatsNew(hf.engine_log, have, want, vcmp, 6); return w.length ? "What changes: " + w.join(" ") : hf.engine_notes ? "What's new: " + hf.engine_notes : null; })(),
      "The hub checks the download before using it and keeps engine " + have + ", so you can go back.",
      "Open screens reload by themselves within a minute."
    ] : [
      "Puts back the engine the hub had before " + have + ".",
      "Open screens reload by themselves within a minute."
    ];
    var close = el("button", { class: "btn quiet", type: "button", text: "Cancel" });
    var label = up ? "Press and hold to update" : "Press and hold to go back";
    var fill = el("span", { class: "hold-fill", "aria-hidden": "true" });
    var txt = el("span", { class: "hold-txt", text: label });
    var hold = el("button", { class: "btn primary hold", type: "button", "aria-describedby": "eng-hold-hint" }, [fill, txt]);
    var d = el("dialog", { class: "eng-sheet", "aria-labelledby": "eng-title" }, [el("div", { class: "sheet" }, [
      el("div", { class: "sheet-head" }, [el("h2", { id: "eng-title", text: up ? "Update " + name + "'s 3D model?" : "Go back to " + name + "'s previous 3D model?" })]),
      el("ul", { class: "eng-facts" }, facts.filter(Boolean).map(function (t) { return el("li", { text: t }); })),
      el("p", { class: "hint", id: "eng-hold-hint", text: "To stop a slip of the finger, keep pressing the button for 2 seconds. Let go early and nothing happens." }),
      el("div", { class: "sheet-actions eng-btns" }, [close, hold])
    ])]);
    var t0 = 0, raf = 0, fired = false;
    function reset() { t0 = 0; cancelAnimationFrame(raf); fill.style.width = "0%"; if (!fired) txt.textContent = label; }
    function tick() {
      if (!t0) return;
      var k = Math.min(1, (Date.now() - t0) / HOLD_MS);
      fill.style.width = (k * 100).toFixed(1) + "%";
      if (k >= 1) { fired = true; t0 = 0; d.close(); startEngine(h, step, want, md5); return; }
      raf = requestAnimationFrame(tick);
    }
    function begin(e) { if (fired || t0) return; if (e && e.preventDefault) e.preventDefault(); t0 = Date.now(); txt.textContent = "Keep holding…"; raf = requestAnimationFrame(tick); }
    hold.addEventListener("pointerdown", function (e) { try { hold.setPointerCapture(e.pointerId); } catch (x) {} begin(e); });
    ["pointerup", "pointercancel", "lostpointercapture", "blur"].forEach(function (ev) { hold.addEventListener(ev, reset); });
    hold.addEventListener("keydown", function (e) { if ((e.key === " " || e.key === "Enter") && !e.repeat) begin(e); else if (e.key === " " || e.key === "Enter") e.preventDefault(); });
    hold.addEventListener("keyup", function (e) { if (e.key === " " || e.key === "Enter") reset(); });
    hold.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    close.addEventListener("click", function () { d.close(); });
    d.addEventListener("close", function () { reset(); d.remove(); });
    document.body.appendChild(d);
    d.showModal();
    close.focus();
  }

  function sumCats(list, home, lead) {
    if (!state.review) return "";
    var check = list.filter(function (t) { return reviewOf(t, home).cat === "check"; }).length;
    var fresh = list.filter(function (t) { return reviewOf(t, home).cat === "new"; }).length;
    var bits = [];
    if (check) bits.push(check + " to check");
    if (fresh) bits.push(fresh + " not reviewed");
    return bits.length ? (lead ? " · " : "") + bits.join(", ") : "";
  }
  function fmtDay(iso) {
    var d = new Date(iso + "T12:00:00Z");
    return isNaN(d) ? String(iso) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }

  function fillGroup(name, list, title) {
    var group = $(name + "-group");
    group.hidden = !list.length;
    $(name + "-title").textContent = title;
    var ul = $(name + "-list");
    ul.textContent = "";
    var now = Date.now();
    list.sort(byStatusThenName).forEach(function (h) {
      var c = h.check;
      var panel = el("div", { class: "row-health", hidden: "" });
      var toggle = el("button", { class: "name rowbtn", type: "button", "aria-expanded": "false", text: c.name || "(unnamed)",
        onclick: function () {
          var open = toggle.getAttribute("aria-expanded") !== "true";
          toggle.setAttribute("aria-expanded", String(open));
          panel.hidden = !open;
          if (open) state.openRows[homeId(h)] = true; else delete state.openRows[homeId(h)];
          if (open) fillRowHealth(h, panel);
        } });
      ul.appendChild(el("li", { id: homeId(h), tabindex: "-1" }, [
        toggle,
        el("span", { class: "ago", text: c.last_ping ? ago(c.last_ping, now) : (c.status === "paused" ? "paused" : "no check-ins") }),
        el("span", { class: "sub" }, metaBits(h, false).concat([el("span", { class: "updnote", hidden: "" }), el("span", { class: "filesnote", hidden: "" })])),
        panel
      ]));
      if (state.openRows[homeId(h)]) { toggle.setAttribute("aria-expanded", "true"); panel.hidden = false; fillRowHealth(h, panel); }
    });
  }

  function fillRowHealth(h, panel) {
    panel.textContent = "";
    if (h.kind === "setup") {
      panel.appendChild(el("p", { class: "muted-note", text: "Not live yet, so being switched off or unfinished isn't flagged here." }));
      var st = setupToggle(h); if (st) panel.appendChild(st);
    }
    var body = cachedBody(h);
    if (h.readOnly) { panel.appendChild(el("p", { class: "muted-note", text: "This key can't read the hub's report. Add the project's full API key in Settings to see the checks." })); return; }
    if (!h.check.n_pings) { panel.appendChild(el("p", { class: "muted-note", text: "No reports from this hub yet." })); return; }
    if (body === null) {
      panel.appendChild(el("p", { class: "muted-note", text: "Loading the hub's report…" }));
      Promise.resolve(loadBody(h)).then(function () { if (!panel.hidden) fillRowHealth(h, panel); });
      return;
    }
    var p = parseBody(body);
    if (!p.known) { panel.appendChild(el("p", { class: "muted-note", text: String(body).trim() ? "This hub sends an older report: " + String(body).trim().slice(0, 200) : "That check-in had no report attached." })); return; }
    panel.appendChild(buildLeds(h, p));
    if (window.HQSignalMap) panel.appendChild(window.HQSignalMap.fold(h));
    var foot = metaBits(h, true).filter(function (n) { return n.tagName === "A"; });
    if (foot.length) panel.appendChild(el("div", { class: "home-foot" }, foot));
  }

  function metaBits(h, withLink) {
    var bits = [];
    var tags = tagsOf(h).filter(function (t) { return !/^(engine-ok-.*|setup)$/i.test(t); }); // engine sign-off tags stay out of sight
    if (state.keys.length > 1 || DEMO) { if (!sameWord(tags, h.project)) tags.unshift(h.project); }
    if (tags.length) bits.push(el("span", { class: "tags" }, tags.map(function (t) { return el("span", { class: "tag", text: t }); })));
    if (withLink && h.check.uuid && !DEMO) bits.push(el("a", {
      class: "out", href: "https://healthchecks.io/checks/" + encodeURIComponent(h.check.uuid) + "/details/",
      target: "_blank", rel: "noopener noreferrer", text: "Open in Healthchecks.io"
    }));
    return bits;
  }
  function sameWord(list, word) {
    var w = String(word).toLowerCase().replace(/s$/, "");
    return list.some(function (t) { return t.toLowerCase().replace(/s$/, "") === w; });
  }

  function renderHome(h) {
    var old = document.getElementById(homeId(h));
    // A home in the "fine" or "not reporting" list is a row with its own open/close button (14 Dec 2026 fix:
    // a refresh used to swap the row for a full card, which could then not be closed). Refresh its panel only.
    if (old && old.tagName === "LI") {
      var panel = old.querySelector(".row-health");
      if (panel && !panel.hidden) fillRowHealth(h, panel);
      return;
    }
    if (old) old.replaceWith(buildHome(h));
    else if (h.kind !== "ok" && h.kind !== "idle" && h.kind !== "setup") render();
  }

  function buildHome(h) {
    var c = h.check, now = Date.now();
    var body = cachedBody(h);
    var p = body !== null ? parseBody(body) : null;
    var x = explain(h, p, now);

    var whenText = h.kind === "offline" ? " · last seen " + ago(c.last_ping, now) : " · " + ago(c.last_ping, now);
    var head = el("div", { class: "home-head" }, [
      el("div", { class: "badge " + h.kind }, [icon(ICON[h.kind])]),
      el("div", null, [
        el("h3", { text: c.name || "(unnamed)" }),
        el("p", { class: "state " + h.kind }, [STATE_LABEL[h.kind], el("span", { class: "when", text: whenText })])
      ])
    ]);

    var kids = [];
    if (x.issue) kids.push(el("p", { class: "issue", text: x.issue }));
    if (x.next) kids.push(el("p", { class: "next", text: x.next }));
    if (window.HQAsk) kids.push(el("button", { class: "btn ask-home", type: "button", text: "Ask about this home", onclick: function () { window.HQAsk.open(c.name); } }));
    var rep = buildReport(h, p, body);
    if (rep) kids.push(rep);
    if (window.HQSignalMap) kids.push(window.HQSignalMap.fold(h));
    var tog = setupToggle(h); if (tog) kids.push(tog);
    var foot = metaBits(h, true);
    if (foot.length) kids.push(el("div", { class: "home-foot" }, foot));

    // 14 Dec 2026 (Matt: "I want to be able to hide each home with a drop down"): each home card folds up to its
    // name and state line. The choice is kept in this browser per home, so it stays folded after a refresh.
    var id = homeId(h), folded = !!load(STORE_FOLD, {})[id];
    var bodyEl = el("div", { class: "home-body", id: id + "-body" }, kids);
    bodyEl.hidden = folded;
    var fold = el("button", { class: "foldbtn", type: "button", "aria-expanded": String(!folded), "aria-controls": id + "-body",
      "aria-label": (folded ? "Show " : "Hide ") + (c.name || "this home") });
    function setFold(f) {
      var all = load(STORE_FOLD, {});
      if (f) all[id] = true; else delete all[id];
      save(STORE_FOLD, all);
      bodyEl.hidden = f; card.classList.toggle("folded", f);
      fold.setAttribute("aria-expanded", String(!f));
      fold.setAttribute("aria-label", (f ? "Show " : "Hide ") + brandText(c.name || "this home"));
    }
    fold.addEventListener("click", function (e) { e.stopPropagation(); setFold(!bodyEl.hidden); });
    head.appendChild(fold);
    head.classList.add("foldable");
    head.addEventListener("click", function (e) { if (!e.target.closest("a,button,input")) setFold(!bodyEl.hidden); });
    var card = el("article", { class: "home " + h.kind + (folded ? " folded" : ""), id: id }, [head, bodyEl]);
    return card;
  }

  /* ---------- health panel: one LED per check ---------- */
  // ok = green, warn = amber (needs attention), bad = red (urgent), info = blue, off = grey (not reported)
  var LED_WORD = { ok: "OK", warn: "Needs attention", bad: "Urgent", info: "For information (nothing wrong)", off: "Not reported" };
  function sinceText(iso, now) {
    var t = Date.parse(iso);
    if (isNaN(t)) return null;
    var h = (now - t) / 3600000;
    return { h: h, text: h < 1 ? Math.max(1, Math.round(h * 60)) + " min ago" : h < 48 ? Math.round(h) + " h ago" : Math.round(h / 24) + " days ago",
             at: new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) };
  }
  function healthItems(h, p) {
    var now = Date.now(), c = h.check, items = [];
    function add(s, label, value, more, act) { items.push({ s: s, label: label, value: value, more: more || null, act: act || null }); }
    // 1. the hub itself
    var seen = c.last_ping ? sinceText(c.last_ping, now) : null;
    add(h.kind === "offline" ? "bad" : h.kind === "late" ? "warn" : h.kind === "idle" || (h.kind === "setup" && c.status === "down") ? "off" : "ok", "Hub online",
      h.kind === "offline" ? "No report since " + (seen ? seen.at : "it was set up") : h.kind === "late" ? "Report is late (last " + (seen ? seen.text : "?") + ")" : seen ? "Reported " + seen.text + " · every 15 min" : "No reports yet");
    // 2. devices
    if (p.offline) add(p.offline.n ? "warn" : "ok", "Devices", p.offline.n ? plural(p.offline.n, "device offline", "devices offline") : (p.devicesTotal ? "All " + p.devicesTotal + " online" : "All online"), p.offline.n ? p.offline.list : null);
    // 3. batteries
    if (p.batteries) add(p.batteries.n ? "warn" : "ok", "Batteries", p.batteries.n ? plural(p.batteries.n, "battery", "batteries") + " under 20%" : (p.lowest ? "All above 20% · lowest " + p.lowest : "All above 20%"), p.batteries.n ? p.batteries.list : null);
    // 4. heating
    if (p.heating) add(p.heating.n ? "bad" : "ok", "Heating", p.heating.n ? "Not working" : "Working", p.heating.n ? p.heating.list : null);
    // 5. backups: on the hub, then the off-site copy
    var hubB = p.backupAt && p.backupAt.hub !== "none" ? sinceText(p.backupAt.hub, now) : null;
    var hubBad = /last backup|no successful/i.test(p.backup || "");
    add(hubBad ? "warn" : (p.backup ? "ok" : "off"), "Backup on hub", hubBad ? p.backup.split(";")[0] : hubB ? "Last backup " + hubB.text + " (" + hubB.at + ")" : (p.backup ? "Within the last 48 h" : "Not reported"));
    var drive = p.backupAt ? p.backupAt.drive : null;
    if (drive && drive !== "not used") {
      var dB = drive !== "none" ? sinceText(drive, now) : null, dBad = /google drive/i.test(p.backup || "");
      add(dBad ? "warn" : "ok", "Off-site copy", dBad ? (p.backup.split(";").filter(function (x) { return /google drive/i.test(x); })[0] || "Google Drive copy missing").trim() : dB ? "Google Drive, " + dB.text + " (" + dB.at + ")" : "Google Drive");
    } else if (p.backupAt) add(hubBad ? "warn" : "ok", "Off-site copy", "With each backup, to Home Assistant's backup locations", ["A failed upload counts as a missed backup."]);
    // 6. storage
    if (p.storage) add(p.storage === "not reported" ? "off" : p.storageOk ? "ok" : "warn", "Hub storage",
      p.storage === "not reported" ? "Not reported: turn on the hub's Disk free and Disk total sensors" : p.storageOk ? p.storage.replace(/^ok\s*\(?/i, "").replace(/\)$/, "") : cap(p.storage));
    // 6b. hub temperature (10 Dec 2026, Matt: "I want to see HUB temperatures on the status page all the time")
    if (p.hubTemp) add(p.hubTemp.c === null ? "off" : p.hubTemp.hot ? "warn" : "ok", "Hub temperature",
      p.hubTemp.c === null ? "Not reported: the hub needs the System Monitor integration's processor temperature" : p.hubTemp.hot ? cap(p.hubTemp.text) : p.hubTemp.c + " °C (alert over 75 °C)");
    // 7. integrations
    if (p.intFailed || p.intRetry) {
      var f = p.intFailed || [], r = p.intRetry || [], run = p.intRunning;
      add(f.length ? "warn" : "ok", "Integrations", f.length ? plural(f.length, "failed to start", "failed to start") : run ? (r.length ? run.n + " of " + run.of + " running" : "All " + run.of + " running") : "All running",
        (f.length ? f.map(function (x) { return "Failed: " + x; }) : []).concat(r.map(function (x) { return "Retrying (often switched off): " + x; })));
    }
    // 8. after the last update
    if (p.afterUpdate) add(p.afterUpdate.ok ? "ok" : "bad", "After update", p.afterUpdate.ok ? "Everything ran as before (checked " + fmtDay(p.afterUpdate.at.slice(0, 10)) + " " + p.afterUpdate.at.slice(11) + ")" : "Not working since the update", p.afterUpdate.ok ? null : p.afterUpdate.list);
    // 8b. (13 Dec 2026, Matt "Yes to 1-6") safety sensors: a leak or smoke sensor offline is urgent
    if (p.safety) add(p.safety.off.length ? "bad" : p.safety.total ? "ok" : "off", "Safety sensors",
      p.safety.off.length ? plural(p.safety.off.length, "leak/smoke sensor", "leak/smoke sensors") + " offline: a leak or smoke there would go unnoticed" : p.safety.total ? "All " + p.safety.total + " online" : "None at this home",
      p.safety.off.length ? p.safety.off : null);
    // 8c. remote access: the Apps on the hub, and whether this device can reach the hub's address right now
    if (p.remoteKnown !== undefined || p.address || remoteOk[c.name] !== undefined) {
      var ra = p.remote || [], down = ra.filter(function (x) { return !x.up; }), reach = remoteOk[c.name];
      var rv = down.length ? down.map(function (x) { return x.n; }).join(" and ") + " stopped" : ra.length ? ra.map(function (x) { return x.n; }).join(" and ") + " running" : p.remoteKnown ? "No remote-access App on the hub" : "Apps not reported";
      var selfBad = !!p.address && p.address.ok === false, mine = !!reach && missed(c.name) && !h.unreach, more = [];
      if (reach && reach.at) rv += reach.ok ? " · reached from here at " + clock(reach.at) : mine ? " · not reached from this phone" : " · couldn't be reached from here at " + clock(reach.at);
      if (p.address && p.address.ok === true) rv += " · the hub's own test is fine";
      if (selfBad) more.push("The hub tested its own outside address and got no answer.");
      if (down.length || h.unreach || selfBad) more.push("The Bushby app and remote support can't reach this home until this is fixed.");
      if (mine) more.push("No Tailscale home answered, so this phone's Tailscale is probably off.");
      add(down.length || h.unreach || selfBad ? "bad" : ra.length || (reach && reach.ok) ? "ok" : "off", "Remote access", rv, more.length ? more : null);
    }
    // 8d. phones that get the alerts
    if (p.phones) {
      var stale = p.phones.filter(function (x) { return x.d > 7; });
      add(!p.phones.length ? "off" : stale.length ? "warn" : "ok", "Alert phones", !p.phones.length ? "No phone set up for alerts"
        : stale.length ? plural(stale.length, "phone hasn't", "phones haven't") + " reported for over 7 days" : "All " + p.phones.length + " reporting (newest " + Math.min.apply(null, p.phones.map(function (x) { return x.d; })) + " days)",
        stale.length ? stale.map(function (x) { return x.n + ": last reported " + Math.round(x.d) + " days ago. Its alerts may not arrive (new phone, app removed or signed out)."; }) : null);
    }
    // 8e. restarts nobody planned (power cut, crash or by hand)
    if (p.restarts) add(p.restarts.length >= 2 ? "warn" : p.restarts.length ? "info" : "ok", "Restarts",
      p.restarts.length ? plural(p.restarts.length, "restart", "restarts") + " in 7 days with no update around it" + (p.restarts.length > 1 ? "" : "") : "None unplanned in 7 days",
      p.restarts.length ? p.restarts.map(function (x) { return fmtDay(x.slice(0, 10)) + " " + x.slice(11); }).concat(["Power cut, crash or a restart by hand. Several in a week usually means the hub's power supply."]) : null);
    // 8f. Home Assistant's own Repairs list
    if (p.repairs !== undefined) add(p.repairs === null ? "off" : p.repairs.some(function (x) { return x.sev !== "warning"; }) ? "bad" : p.repairs.length ? "warn" : "ok", "Repairs",
      p.repairs === null ? "Not reported" : p.repairs.length ? plural(p.repairs.length, "warning", "warnings") + " in Home Assistant's Repairs" : "Nothing in Home Assistant's Repairs",
      p.repairs && p.repairs.length ? p.repairs.map(function (x) { return x.t + (x.sev !== "warning" ? " (" + x.sev + ")" : ""); }) : null);
    // 9. updates (information)
    if (p.updates) add(p.updates.n ? "info" : "ok", "Updates", p.updates.n ? p.updates.n + " waiting" + (sumCats(p.updates.list, c.name, true) || "") : "Up to date", null);
    // 9b. signal (12 Dec 2026): weakest Zigbee link and weakest Wi-Fi device. Information: the dashboard has the detail.
    if (p.zigbee || p.wifi) {
      var sg = signalSummary(p);
      add(sg.s, "Signal", sg.value, sg.more);
    }
    // 10. Bushby files (12 Dec 2026: with an update button, same press-and-hold as the 3D model)
    var behind = filesBehind(p);
    var fa = behind && h.check && !h.readOnly ? filesAction(h, p, behind) : null;
    if (behind) {
      var hfw = state.hubFiles || {}, pf = p.files || {}, oldest = [pf.status, pf.updates].filter(function (v) { return v && /^\d{4}-/.test(v); }).sort()[0], newest = [hfw.status, hfw.updates].filter(Boolean).sort().pop();
      var fn = behind.length ? whatsNew(hfw.files_log, oldest, newest, strcmp) : [];
      add(behind.length ? "warn" : "ok", "Bushby files", behind.length ? "Out of date" : "Up to date (" + pf.status + ")", behind.length ? behind.concat(fn.length ? ["What the update changes:"].concat(fn) : []) : null, fa);
    }
    else if (!p.files) add("off", "Bushby files", "Not reported");
    // 10-. a fix for this home (2.40)
    var fs = h.check && !h.readOnly ? fixState(h) : null;
    if (fs) { var fj = fs.job && !fs.job.end; add(fj ? "info" : fs.have ? "ok" : "warn", fs.f.name + " fix", fj ? "Going on now" : fs.have ? "On this hub" : "Ready to put on", fs.have || fj ? null : [fs.f.says], fixAction(h)); }
    // 10a. app pages (16 Dec 2026): read from the hub itself, so only once this device is signed in to it
    var pg = h.check && !h.readOnly ? pagesState(h) : null;
    if (pg) {
      var pn = pg.behind ? whatsNew(state.hubFiles.pages_log, pg.have, state.hubFiles.pages, strcmp) : [];
      if (pg.unknown) add("off", "App pages", "This hub hasn't recorded which version it has");
      else {
        var lp = pg.behind ? null : listBehind(h, "pages");
        add(pg.behind || (lp && lp.due) ? "warn" : "ok", "App pages", pg.behind ? "Newer version ready" : pg.have > state.hubFiles.pages ? pg.have + " (newer than HQ's list)" : "Up to date (" + pg.have + ")", pn.length ? ["What the update changes:"].concat(pn) : lp ? [lp.text] : null, pagesAction(h));
      }
    }
    // 10b. 3D model engine (10 Dec 2026): which engine the home's 3D model runs, against the newest in hub-files.json.
    // Updating it is a guarded action under this light (engineAction): never one tap.
    if (p.model) {
      var wantE = state.hubFiles && state.hubFiles.engine, haveE = p.model.engine;
      var ea = h.check && !h.readOnly ? engineAction(h, p) : null;
      if (!haveE) add("off", "3D model", /not reported/i.test(p.model.text) ? "Not reported yet (opens the model once to report)" : cap(p.model.text), null, ea);
      else if (isLet(p)) add("ok", "3D model", "Huso Host engine " + haveE, null, ea);
      else if (wantE && vcmp(haveE, wantE) < 0) {
        var en = whatsNew(state.hubFiles.engine_log, haveE, wantE, vcmp);
        add("warn", "3D model", "Engine " + haveE + " (newest " + wantE + ")", en.length ? ["What the update changes:"].concat(en) : null, ea);
      }
      else {
        var lb = listBehind(h, "engine");
        add(lb && lb.due ? "warn" : "ok", "3D model", "Engine " + haveE + (!wantE ? "" : vcmp(haveE, wantE) > 0 ? " (newer than HQ's list)" : " (up to date)"), lb ? [lb.text] : null, ea);
      }
    }
    // 11. Home Assistant version (information)
    if (p.version) {
      var core = p.updates ? p.updates.list.filter(function (t) { return /^home assistant core\b/i.test(t); })[0] : null;
      add(core ? "info" : "ok", "Home Assistant", core ? p.version + " · " + core.replace(/^home assistant core\s*/i, "") + " available" : p.version + (p.updates ? " (latest)" : ""));
    }
    return items;
  }
  function buildLeds(h, p) {
    var items = healthItems(h, p);
    var counts = { ok: 0, warn: 0, bad: 0 };
    items.forEach(function (it) { if (counts[it.s] !== undefined) counts[it.s]++; });
    var sum = counts.bad + counts.warn ? [counts.bad ? counts.bad + " urgent" : "", counts.warn ? counts.warn + " to look at" : ""].filter(Boolean).join(", ") + " · " + counts.ok + " OK" : "All " + counts.ok + " checks OK";
    var ul = el("ul", { class: "leds" }, items.map(function (it) {
      var val = it.label === "Updates" && h.check && it.s === "info"
        ? el("button", { class: "linkish", type: "button", text: it.value + " · see list", onclick: openUpdates })
        : el("span", { class: "led-val", text: it.value });
      return el("li", { class: "led-row " + it.s }, [
        el("span", { class: "led " + it.s, "aria-hidden": "true" }),
        el("span", { class: "sr-only", text: LED_WORD[it.s] + ": " }),
        el("span", { class: "led-label", text: it.label }),
        val,
        it.more && it.more.length ? el("ul", { class: "led-more" }, it.more.map(function (t) { return el("li", { class: /:$/.test(t) ? "lm-h" : null, text: t }); })) : null,
        it.act || null
      ]);
    }));
    return el("div", { class: "health" }, [el("p", { class: "led-sum " + (counts.bad ? "bad" : counts.warn ? "warn" : "ok"), text: sum }), ul]);
  }

  function buildReport(h, p, body) {
    if (h.readOnly) return null;
    var c = h.check;
    var title = h.kind === "offline" ? "Its last report, " + stamp(c.last_ping) : "What the hub reported";
    var rows = [el("p", { class: "report-title", text: title })];
    function row(label, value, cls) { rows.push(el("dl", { class: "row" }, [el("dt", { text: label }), el("dd", { class: cls || null }, [value])])); }
    function list(items) { return el("ul", null, items.map(function (t) { return el("li", { text: t }); })); }

    if (body === null) {
      if (!c.n_pings) return null;
      rows.push(el("p", { class: "muted-note", text: "Loading…" }));
    } else if (p && p.known) {
      rows.push(buildLeds(h, p));
      if (p.unknown.length) rows.push(el("pre", { class: "raw", text: p.unknown.join("\n") }));
    } else if (String(body).trim()) {
      rows.push(el("pre", { class: "raw", text: String(body) }));
    } else {
      var b = bodies[c.uuid];
      if (h.kind !== "attention" && !(b && b.failed)) return null;
      rows.push(el("p", { class: "muted-note", text: b && b.failed ? "Couldn't load the report. It will try again on the next refresh." : "That check-in had no report attached." }));
      if (b && b.failed) delete bodies[c.uuid];
    }
    return el("div", { class: "report" }, rows);
  }

  /* ---------- update log (13 Dec 2026, Matt: "Is there a log of each home and their updates?") ----------
     Read from the hub itself (sensor.bushby_updates_installed keeps the last 80 entries: every update, however it was
     installed, each restart, 3D model engine and Bushby files changes), with the one-line "what changed" note for
     engine and Bushby files versions. Without a hub sign-in on this device it falls back to the report's last 14 days. */
  var ulog = {}, ulogOpen = {};
  var ULOG_TPL = "{{ (state_attr('sensor.bushby_updates_installed', 'log') or []) | to_json }}";
  function noteFor(item) {
    var hf = state.hubFiles || {}, m;
    if ((m = /^3D model engine (\d+\.\d+\.\d+)$/.exec(item)) && hf.engine_log && hf.engine_log[m[1]]) return hf.engine_log[m[1]];
    if ((m = /^App pages (\S+)$/.exec(item)) && hf.pages_log) return hf.pages_log[m[1]] || null;
    if ((m = /^Bushby files (\S+?)(?:\/(\S+))?$/.exec(item)) && hf.files_log) {
      return [m[1], m[2]].filter(function (v, i, a) { return v && a.indexOf(v) === i && hf.files_log[v]; }).map(function (v) { return hf.files_log[v]; }).join(" ") || null;
    }
    return null;
  }
  function loadLog(h) {
    var name = h.check.name, cur = ulog[name];
    if (cur && (cur.loading || Date.now() - cur.at < 5 * 60e3)) return;
    if (DEMO) {
      var d = function (n) { return new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10); };
      ulog[name] = { at: Date.now(), list: [
        { item: "Bushby files 2026-12-13b/2026-12-12a", date: d(0), time: "00:42" }, { item: "Home Assistant restarted", date: d(0), time: "00:41", kind: "restart" },
        { item: "3D model engine 3.8.2", date: d(1) }, { item: "Tailscale 0.31.1", date: d(2), time: "09:14" },
        { item: "Home Assistant Core 2026.12.2", date: d(4), time: "09:20" }, { item: "Home Assistant restarted", date: d(4), time: "09:21", kind: "restart" },
        { item: "Kitchen leak sensor Firmware 0x00001007", date: d(6), time: "03:10" }] };
      return;
    }
    ulog[name] = { loading: true, at: Date.now(), list: cur && cur.list };
    window.BushbyHubs.template(name, ULOG_TPL).then(function (t) {
      var list = JSON.parse(t); ulog[name] = { at: Date.now(), list: Array.isArray(list) ? list : [] };
    }, function (e) { ulog[name] = { at: Date.now(), error: e && e.message === "signed out" ? "signed out" : "unreachable", list: cur && cur.list }; })
      .then(function () { if (state.view === "log") renderLogView(); });
  }
  /* The Update log tab (13 Dec 2026, Matt: "should be another tab please with a selection of a home") */
  var STORE_LOGHOME = "bushby-status:log-home";
  function renderLogView() {
    var box = $("ulog-host");
    if (!box) return;
    box.textContent = "";
    var homes = state.homes.filter(function (h) { return !h.readOnly && h.check && (state.project === "all" || h.project === state.project); })
      .slice().sort(function (a, b) { return a.check.name.localeCompare(b.check.name, "en", { numeric: true }); });
    var card = el("section", { class: "dcard ulog-card" }, [el("div", { class: "dhead" }, [el("h3", { text: "Update log" }),
      el("p", { class: "dsub", text: "What changed at each home, newest first: updates, restarts, 3D model engine and Bushby files" })])]);
    box.appendChild(card);
    if (!homes.length) { card.appendChild(el("p", { class: "dnote", text: state.loadedAt ? "No homes on the board yet." : "Loading…" })); return; }
    var pick = load(STORE_LOGHOME, ""), h = homes.filter(function (x) { return x.check.name === pick; })[0] || homes[0];
    card.appendChild(el("div", { class: "seg", role: "group", "aria-label": "Home" }, homes.map(function (x) {
      return el("button", { type: "button", text: x.check.name, "aria-pressed": String(x === h), onclick: function () { save(STORE_LOGHOME, x.check.name); renderLogView(); } });
    })));
    var b = cachedBody(h), p = b ? parseBody(b) : null;
    card.appendChild(updateLog(h, p || {}));
  }
  function updateLog(h, p) {
    var name = h.check.name, H = window.BushbyHubs;
    var can = DEMO || (H && H.address(name) && H.signedIn(name));
    var d = el("div", { class: "ulog" });
    var body = el("div", { class: "ulog-body" });
    d.appendChild(body);
    function fill() {
      body.textContent = "";
      var L = ulog[name], list;
      if (can && L && L.list) list = L.list;
      else if (can && (!L || L.loading)) { body.appendChild(el("p", { class: "muted-note", text: "Reading the log from the hub…" })); return; }
      if (!list) {
        list = (p.installed || []).map(function (x) { return { item: x.t, date: x.date }; });
        body.appendChild(el("p", { class: "muted-note", text: (L && L.error === "unreachable" ? "Couldn't reach the hub. " : "") +
          (H && H.address(name) ? "Sign in to the hub on this device for the full log (updates, restarts, with times). Showing the last 14 days from its report." : "Add this hub for the full log: key icon, One-tap updates. Showing the last 14 days from its report.") }));
      }
      if (!list.length) { body.appendChild(el("p", { class: "muted-note", text: "Nothing logged yet." })); return; }
      var byDay = {}, days = [];
      list.forEach(function (e) { if (!byDay[e.date]) { byDay[e.date] = []; days.push(e.date); } byDay[e.date].push(e); });
      days.forEach(function (dd) {
        body.appendChild(el("h5", { class: "ulog-day", text: fmtDay(dd) }));
        body.appendChild(el("ul", { class: "ulog-list" }, byDay[dd].map(function (e) {
          var note = noteFor(e.item);
          return el("li", { class: e.kind === "restart" ? "restart" : null }, [
            el("span", { class: "ulog-t", text: e.time || "" }),   // always there, so the text keeps its column (older entries have no time)
            el("span", { class: "ulog-i" }, [el("span", { text: e.item }), note ? el("span", { class: "ulog-n", text: note }) : null])
          ]);
        })));
      });
      if (L && L.at && L.list && can) body.appendChild(el("p", { class: "muted-note", text: "Read from the hub at " + clock(L.at) + ". The hub keeps the last 80 entries; updates and restarts before 13 Dec 2026 were only partly logged." }));
    }
    if (can) loadLog(h);
    fill();
    return d;
  }

  /* ---------- map ---------- */
  var MAP_DEFAULT = { x: -1900, y: -1750, w: 3700, h: 3300 }; // most of Europe, in projected km
  var MAP_WORST = { down: 0, warn: 1, idle: 2, setup: 3, ok: 4 };
  var MAP_WORD = { down: "hub offline", warn: "needs attention or late", idle: "not reporting", setup: "being set up", ok: "all good" };
  var measureCtx = null;
  function textWidth(t) {
    try {
      measureCtx = measureCtx || document.createElement("canvas").getContext("2d");
      measureCtx.font = "800 13px \"Nunito Sans\", system-ui, sans-serif";
      return measureCtx.measureText(t).width;
    } catch (e) { return t.length * 7.6; }
  }

  function parseLoc(desc) {
    var m = /\bloc\s*[:=]?\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i.exec(String(desc || ""));
    if (!m) return null;
    var lat = +m[1], lon = +m[2];
    return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? [lat, lon] : null;
  }
  function project(lat, lon) { // Lambert azimuthal equal-area, same as europe.js
    var c = window.BUSHBY_EUROPE.center, R = 6371, rad = Math.PI / 180;
    var l = lon * rad, p = lat * rad, l0 = c[0] * rad, p0 = c[1] * rad;
    var k = Math.sqrt(2 / (1 + Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l - l0)));
    return [R * k * Math.cos(p) * Math.sin(l - l0), -R * k * (Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l - l0))];
  }
  function mapStatus(kind) { return kind === "offline" ? "down" : kind === "attention" || kind === "late" ? "warn" : kind === "idle" || kind === "setup" ? kind : "ok"; }
  function fitBox(b, W, H) {
    var cx = b.x + b.w / 2, cy = b.y + b.h / 2, w = b.w, h = b.h;
    if (w / h < W / H) w = h * W / H; else h = w * H / W;
    return { x: cx - w / 2, y: cy - h / 2, w: w, h: h };
  }
  function boxAround(points, pad, minSpan) {
    var xs = points.map(function (p) { return p.x; }), ys = points.map(function (p) { return p.y; });
    var x0 = Math.min.apply(null, xs) - pad, x1 = Math.max.apply(null, xs) + pad;
    var y0 = Math.min.apply(null, ys) - pad, y1 = Math.max.apply(null, ys) + pad;
    if (x1 - x0 < minSpan) { var cx = (x0 + x1) / 2; x0 = cx - minSpan / 2; x1 = cx + minSpan / 2; }
    if (y1 - y0 < minSpan) { var cy = (y0 + y1) / 2; y0 = cy - minSpan / 2; y1 = cy + minSpan / 2; }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function renderMap(homes) {
    var section = $("map");
    mapHomes = homes;
    if (!window.BUSHBY_EUROPE || !homes.length) { section.hidden = true; return; }
    section.hidden = false;
    var land = $("map-land");
    if (!land.getAttribute("d")) land.setAttribute("d", window.BUSHBY_EUROPE.path);

    var frame = $("map-frame"), W = frame.clientWidth || 360, H = frame.clientHeight || W * 0.75;
    var pts = [], missing = 0;
    homes.forEach(function (h) {
      var loc = parseLoc(h.check.desc);
      if (!loc) { missing++; return; }
      var xy = project(loc[0], loc[1]);
      pts.push({ h: h, x: xy[0], y: xy[1], s: mapStatus(h.kind) });
    });

    var view = fitBox(state.mapView || (pts.length ? boxAround(pts, 320, 1100) : MAP_DEFAULT), W, H);
    $("map-svg").setAttribute("viewBox", [view.x, view.y, view.w, view.h].map(Math.round).join(" "));
    var reset = $("map-reset");
    reset.hidden = !state.mapView;
    if (state.mapView) {
      var away = pts.filter(function (p) {
        return p.s !== "ok" && p.s !== "setup" && (p.x < view.x || p.x > view.x + view.w || p.y < view.y || p.y > view.y + view.h);
      });
      var awayDown = away.filter(function (p) { return p.s === "down"; }).length;
      reset.textContent = !away.length ? "Show all homes" :
        "Show all \u00b7 " + (awayDown ? awayDown + " offline" : away.length + " need you") + " elsewhere";
    }

    // 2.36 (Matt, 23 Dec: the two Worthing-area dots swapped places when a home's status changed): homes always go
    // west to east, then by name, whatever their state, so a group starts from the same home and dots keep their places.
    function nameOf(p) { return String(p.h.check.name || ""); }
    function westFirst(a, b) { return a.x - b.x || (nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0); }
    pts.sort(westFirst);
    // Group dots that would overlap on screen; the group takes its worst status.
    var groups = [];
    pts.forEach(function (p) {
      p.px = (p.x - view.x) / view.w * W; p.py = (p.y - view.y) / view.h * H;
      if (p.px < -10 || p.px > W + 10 || p.py < -10 || p.py > H + 10) return;
      var g = null;
      for (var i = 0; i < groups.length && !g; i++) {
        var q = groups[i];
        if (Math.abs(q.px - p.px) < 26 && Math.abs(q.py - p.py) < 26) g = q;
      }
      if (g) { g.items.push(p); if (MAP_WORST[p.s] < MAP_WORST[g.s]) g.s = p.s; }
      else groups.push({ px: p.px, py: p.py, s: p.s, items: [p] });
    });
    // Homes in different states never share one colour (15 Dec 2026: a fine home looked faulty beside an offline one).
    // Two or three sit side by side, each in its own colour; more, or no room, show a ring split by state.
    var split = [];
    groups.forEach(function (g) {
      var n = g.items.length;
      g.mixed = g.items.some(function (p) { return p.s !== g.s; });
      var half = (n - 1) * 14, room = g.px - half > 14 && g.px + half < W - 14 && !groups.some(function (q) { return q !== g && Math.abs(q.px - g.px) < half + 34 && Math.abs(q.py - g.py) < 30; });
      if (!g.mixed || n > 3 || !room) { split.push(g); return; }
      g.items.slice().sort(westFirst).forEach(function (p, i) {
        split.push({ px: g.px - half + i * 28, py: g.py, s: p.s, items: [p], beside: true });
      });
    });
    groups = split;
    groups.sort(function (a, b) { return MAP_WORST[a.s] - MAP_WORST[b.s]; }); // worst first in tab order; z-index puts it on top

    // Place name labels beside problem dots without covering another dot or label.
    var placed = [];
    function hits(r) {
      if (r.x0 < 2 || r.x1 > W - 2 || r.y0 < 2 || r.y1 > H - 2) return true;
      if (state.mapView && r.x1 > W - 270 && r.y1 > H - 64) return true; // keep clear of the "Show all" button
      return groups.some(function (q) { return q.px + 13 > r.x0 && q.px - 13 < r.x1 && q.py + 13 > r.y0 && q.py - 13 < r.y1 && q !== r.g; }) ||
        placed.some(function (o) { return o.x0 < r.x1 && o.x1 > r.x0 && o.y0 < r.y1 && o.y1 > r.y0; });
    }
    groups.slice().sort(function (a, b) { return MAP_WORST[a.s] - MAP_WORST[b.s]; }).forEach(function (g) {
      if (g.s === "ok" || g.s === "setup") return;
      var names = g.items.filter(function (p) { return p.s !== "ok" && p.s !== "setup"; }).map(function (p) { return p.h.check.name || "Home"; }); // only the ones with something wrong
      g.text = names.length === 1 ? names[0] : names.length === 2 && (names[0] + ", " + names[1]).length <= 26 ? names[0] + ", " + names[1] : names.length + " homes";
      var w = textWidth(g.text) + 20, half = 12, gap = g.items.length === 1 ? (g.s === "down" ? 15 : 12) : 17;
      var right = { g: g, x0: g.px + gap, x1: g.px + gap + w, y0: g.py - half, y1: g.py + half };
      var left = { g: g, x0: g.px - gap - w, x1: g.px - gap, y0: g.py - half, y1: g.py + half };
      if (!hits(right)) { g.side = "right"; placed.push(right); }
      else if (!hits(left)) { g.side = "left"; placed.push(left); }
    });

    var box = $("markers");
    box.textContent = "";
    groups.forEach(function (g, idx) {
      var single = g.items.length === 1, h = g.items[0].h;
      var counts = {};
      g.items.forEach(function (p) { counts[p.s] = (counts[p.s] || 0) + 1; });
      var label = single
        ? (h.check.name || "Home") + ": " + STATE_LABEL[h.kind] + ". Show this home."
        : g.items.length + " homes here: " + ["down", "warn", "idle", "setup", "ok"].filter(function (k) { return counts[k]; })
            .map(function (k) { return counts[k] + " " + MAP_WORD[k]; }).join(", ") + ". Zoom in.";
      var kids = [el("span", { class: "dot " + g.s, text: single ? "" : String(g.items.length) })];
      if (g.mixed && !single) {
        var at = 0, cut = ["down", "warn", "idle", "setup", "ok"].filter(function (k) { return counts[k]; }).map(function (k) {
          var from = at; at += counts[k] / g.items.length * 100; return "var(--dot-" + k + ") " + from + "% " + at + "%";
        });
        kids[0].className = "dot mixed"; kids[0].style.setProperty("--split", "conic-gradient(" + cut.join(", ") + ")");
      }
      if (g.side) kids.push(el("span", { class: "label", "aria-hidden": "true", text: g.text }));
      var b = el("button", {
        class: "marker" + (single ? "" : " cluster") + (single && g.s === "down" ? " single-down" : "") + (g.beside ? " beside" : "") + (g.side === "left" ? " flip" : ""),
        type: "button", "aria-label": label,
        onclick: function () {
          if (single) { focusHome(h); return; }
          state.mapView = boxAround(g.items, 150, 500);
          renderMap(mapHomes);
          $("map-live").textContent = "Zoomed in to " + g.items.length + " homes.";
          $("map-reset").focus();
        }
      }, kids);
      b.style.zIndex = String(groups.length - idx);
      b.style.left = (g.px / W * 100) + "%";
      b.style.top = (g.py / H * 100) + "%";
      box.appendChild(b);
    });

    var hint = $("map-hint");
    hint.hidden = !missing;
    hint.textContent = "";
    if (missing) {
      hint.appendChild(document.createTextNode((missing === 1 ? "1 home isn't" : missing + " homes aren't") + " on the map yet. In Healthchecks.io, add its town's position to the check's description, like "));
      hint.appendChild(el("code", { text: "loc 55.7,12.5" }));
      hint.appendChild(document.createTextNode(" (latitude, longitude, one decimal)."));
    }
  }

  function focusHome(h) {
    var target = document.getElementById(homeId(h));
    if (!target) return;
    var group = target.closest("details");
    if (group) group.open = true;
    target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
    target.classList.remove("flash"); void target.offsetWidth; target.classList.add("flash");
  }

  /* ---------- settings ---------- */
  function armed(btn, label, armedLabel, action) {
    // Two-tap confirm: first tap arms the button for 4 seconds, second tap acts.
    var timer = null;
    btn.addEventListener("click", function () {
      if (btn.classList.contains("armed")) { clearTimeout(timer); btn.classList.remove("armed"); btn.textContent = label; action(); return; }
      btn.classList.add("armed"); btn.textContent = armedLabel;
      timer = setTimeout(function () { btn.classList.remove("armed"); btn.textContent = label; }, 4000);
    });
  }

  function renderKeys() {
    var ul = $("keys");
    ul.textContent = "";
    if (!state.keys.length) { ul.appendChild(el("li", null, [el("span", { class: "muted-note", text: "No keys yet." })])); return; }
    state.keys.forEach(function (k, i) {
      var rm = el("button", { class: "btn quiet danger", type: "button", text: "Remove", "aria-label": "Remove the key for " + k.label });
      armed(rm, "Remove", "Tap to remove", function () {
        state.keys.splice(i, 1); save(STORE_KEYS, state.keys);
        state.homes = state.homes.filter(function (h) { return h.key !== k.key; });
        if (!state.keys.length) { state.loadedAt = null; lastHeadline = ""; }
        renderKeys(); render(); refresh();
      });
      ul.appendChild(el("li", null, [
        el("div", null, [document.createTextNode(k.label), el("small", { text: (k.readOnly ? "Read-only key" : "Full key") + " ending …" + k.key.slice(-4) })]),
        rm
      ]));
    });
  }

  function addKey(ev) {
    ev.preventDefault();
    var label = $("key-label").value.trim() || "Project " + (state.keys.length + 1);
    var key = $("key-value").value.trim();
    var err = $("key-error"), btn = $("key-add");
    err.hidden = true;
    if (!/^[A-Za-z0-9_-]{8,200}$/.test(key)) { err.textContent = "That doesn't look like a Healthchecks API key. Copy it again from API Access."; err.hidden = false; return; }
    if (state.keys.some(function (k) { return k.key === key; })) { err.textContent = "That key is already added."; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = "Checking with Healthchecks…";
    api(key, "/checks/").then(function (j) {
      var checks = (j && j.checks) || [];
      state.keys.push({ label: label, key: key, readOnly: checks.length ? !("ping_url" in checks[0]) : false });
      if (!save(STORE_KEYS, state.keys)) { err.textContent = "Added for now, but this browser won't keep it after you close the page."; err.hidden = false; }
      $("key-label").value = ""; $("key-value").value = "";
      renderKeys(); render(); refresh();
    }).catch(function (e) {
      err.textContent = e.message === "key" ? "Healthchecks didn't accept that key. Check you copied all of it." : "Couldn't reach Healthchecks.io. Check the connection and try again.";
      err.hidden = false;
    }).then(function () { btn.disabled = false; btn.textContent = "Check and add"; });
  }

  function renderHubs(focusHome) {
    var ul = $("hubs"), H = window.BushbyHubs;
    ul.textContent = "";
    var homes = state.homes.filter(function (h) { return !h.readOnly; });
    $("hubs-section").hidden = !homes.length || !H;
    if (!H) return;
    homes.forEach(function (h) {
      var name = h.check.name, addr = H.address(name);
      // 13 Dec 2026 (Matt: "Why can't you add this into studio to do automatically?"): a home whose check is named
      // with its home code (bsh-…) comes up already filled in, so it's only Save and sign in.
      var guess = /^(?:huso|bsh)-[a-z0-9]{3,12}$/i.test(name) ? name.toLowerCase() : "";
      var input = el("input", { type: "url", inputmode: "url", value: addr || guess, placeholder: "huso-k7q2 or https://…", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Hub address for " + name });
      var msg = el("p", { class: "form-error", role: "alert", hidden: true });
      var status = addr ? (H.signedIn(name) ? "Signed in" + (H.hubName(name) ? " to " + H.hubName(name) : "") : "Not signed in") : "Not set up";
      var go = el("button", { class: "btn quiet", type: "button", text: H.signedIn(name) ? "Sign in again" : "Save and sign in", onclick: function () {
        var was = go.textContent;
        go.disabled = true; go.textContent = "Finding the home…"; msg.hidden = true;
        H.setAddress(name, input.value).then(function () {
          return H.signIn(name).catch(function () { throw new Error("Couldn't open the sign-in page."); });
        }).catch(function (e) { msg.textContent = e.message; msg.hidden = false; })
          .then(function () { go.disabled = false; go.textContent = was; });
      } });
      var rm = addr ? el("button", { class: "btn quiet danger", type: "button", text: "Forget" }) : null;
      if (rm) armed(rm, "Forget", "Tap to forget", function () { H.forget(name); delete hubInfo[name]; renderHubs(); renderUpdates(); });
      ul.appendChild(el("li", { class: "hub-row" }, [
        el("div", null, [document.createTextNode(name), el("small", { text: status })]),
        input, msg, el("div", { class: "hub-btns" }, [go, rm])
      ]));
      if (focusHome === name) setTimeout(function () { input.focus(); input.scrollIntoView({ block: "center" }); }, 50);
    });
  }
  function openSettings(focusHome) {
    renderKeys(); renderHubs(typeof focusHome === "string" ? focusHome : null);
    $("key-error").hidden = true; $("settings").showModal();
    if (window.HQAlerts && !DEMO) window.HQAlerts.open();
  }

  /* ---------- demo data (only with ?demo) ---------- */
  var DEMO_BODIES = {
    "bsh-demo1": "Home Assistant 2026.11.1\nDevices offline (2): Outdoor temp, Bedroom 3 Temp\nBatteries under 20% (0): none\nBackup: OK\nHeating (0): OK\nUpdates waiting (2): Home Assistant Core 2026.12.0, Tailscale 0.31.1",
    "bsh-demo2": "Home Assistant 2026.11.1\nDevices offline (0): none\nBatteries under 20% (1): Kitchen leak sensor battery (12%)\nBackup: Last backup 61 hours ago; Google Drive copy 70 hours old\nHeating (0): OK\nStorage: only 9% free (2.6 of 29 GB)\nHub temperature: 78 °C (over 75 °C)\nDevices watched (18)\nLowest battery: Kitchen leak sensor (12%)\nBackup times: hub " + new Date(Date.now() - 61 * 3600e3).toISOString() + ", Google Drive " + new Date(Date.now() - 70 * 3600e3).toISOString() + "\nIntegrations running (20 of 22)\nIntegrations failed (1): Hive (setup error)\nIntegrations retrying (1): Living room TV\nBushby files: status 2026-12-09d, updates missing\nZigbee signal (16): Garage door sensor 31, Garden leak sensor 44, Bedroom radiator 66, Hall radiator 69, Kitchen plug 72, Landing plug 72, Office radiator 75, Porch plug 75, Annex plug 78, Loft sensor 78, Utility plug 78, Lounge radiator 78, Bed 2 radiator 81, Lounge radiator 2 104, Bathroom sensor 120, Kitchen leak sensor no reading\nWi-Fi signal (1): Hot tub gateway -88\nSafety sensors offline (1 of 4): Kitchen leak sensor\nRestarts not from an update, 7 days (2): 2026-12-10 03:12, 2026-12-12 21:40\nAlert phones (2): Owner phone 11.2 days, Host tablet 0.1 days\nRemote access apps: Tailscale running, Cloudflared stopped\nRepairs (2): Update Home Assistant Core to address orjson vulnerabilities, hacs: restart required",
    "bsh-demo3": "Home Assistant 2026.11.0\nDevices offline (0): none\nBatteries under 20% (0): none\nBackup: OK",
    "bsh-demo4": "Home Assistant 2026.12.0\nDevices offline (0): none\nBatteries under 20% (0): none\nBackup: OK\nHeating (0): OK\nUpdates waiting (0): none\nStorage: OK (64% free)\nHub temperature: 44 °C\nLowest battery: Front door (61%)\nBackup times: hub " + new Date(Date.now() - 5 * 3600e3).toISOString() + ", Google Drive not used\nBushby files: status 2026-12-12a, updates 2026-12-12a\nZigbee signal (5): Back door 88, Kitchen radiator 112, Plug 1 130, Plug 2 141, Lounge radiator 150\nWi-Fi signal (0): none",
    "bsh-demo6": "Home Assistant 2026.11.3\nDevices offline (0): none\nBatteries under 20% (0): none\nBackup: OK\nHeating (0): OK\nUpdates waiting (3): ESPHome Device Builder 2026.11.2, Kitchen temperature sensor Firmware 0x00001007, Home Assistant Core 2026.12.0",
    "Copenhagen": "Home Assistant 2026.11.3\nDevices offline (0): none\nBatteries under 20% (0): none\nBackup: OK\nHeating (0): OK\nStorage: OK (92% free, 0% worn)\nHub temperature: 51 °C\nDevices watched (15)\nLowest battery: Bathroom temp / humidity (92%)\nBackup times: hub " + new Date(Date.now() - 11 * 3600e3).toISOString() + ", Google Drive " + new Date(Date.now() - 3 * 3600e3).toISOString() + "\nIntegrations running (29 of 30)\nIntegrations failed (0): none\nIntegrations retrying (1): 2020/2021 UHD Android TV\nBushby files: status 2026-12-09f, updates 2026-12-09d\n3D model: engine 3.0.15 · live private\nUpdates waiting (7): Alexa Media Player v5.24.1, Bambu Lab v2.4.1, File editor 6.3.1, HA-MCP — Manage Home Assistant with AI v9.4.0, Home Assistant Core 2026.12.1, OpenThread Border Router 3.5.0, Tailscale 0.31.1\nInstalled recently (2): ESPHome Device Builder 2026.11.2 (2026-12-05), File editor 6.3.0 (2026-11-20)\nZigbee signal (6): Bathroom temp / humidity 58, Hall motion 81, Bedroom radiator 96, Kitchen plug 140, Lounge plug 152, Desk plug 168\nWi-Fi signal (2): Wall tablet -61, Printer -54"
  };
  var DEMO_LOC = {
    "bsh-demo1": "loc 53.5,-2.2", "bsh-demo2": "loc 51.5,-2.6", "bsh-demo3": "loc 45.8,4.8",
    "bsh-demo4": "loc 53.6,10.0", "bsh-demo5": "loc 39.5,-0.4", "bsh-demo6": "loc 59.9,10.7",
    "Copenhagen": "loc 55.7,12.5", "Worthing": "loc 50.8,-0.4"
  };
  function demoData() {
    var now = Date.now(), iso = function (minAgo) { return new Date(now - minAgo * 60000).toISOString(); };
    var mk = function (name, status, lastMin, tags, n) {
      return { check: { name: name, tags: tags, desc: DEMO_LOC[name] || "", status: status, last_ping: lastMin === null ? null : iso(lastMin), timeout: 900, grace: 2700, n_pings: n, uuid: "demo-" + name },
        project: tags.indexOf("Own") >= 0 ? "Own" : "Customers", readOnly: false, key: "demo" };
    };
    return { errors: [], lists: [[
      mk("bsh-demo1", "down", 4, "Customer Ring1", 210),
      mk("bsh-demo2", "down", 9, "Customer Ring2", 95),
      mk("bsh-demo3", "down", 190, "Customer Ring2", 400),
      mk("bsh-demo4", "up", 6, "Customer Ring1", 77),
      mk("bsh-demo5", "grace", 22, "Customer Ring2", 50),
      mk("bsh-demo7", "down", 1500, "Customer Setup", 40),
      mk("bsh-demo6", "up", 11, "Customer Ring2", 64),
      mk("Copenhagen", "up", 2, "Own", 30),
      mk("Worthing", "new", null, "Own", 0)
    ]] };
  }

  /* ---------- start ---------- */
  function start() {
    state.keys = (load(STORE_KEYS, []) || []).filter(function (k) { return k && typeof k.key === "string"; });
    state.view = ["dash", "log"].indexOf(load(STORE_VIEW, "board")) >= 0 ? load(STORE_VIEW, "board") : "board";
    document.querySelectorAll("#views [data-view]").forEach(function (b) { b.addEventListener("click", function () { setView(b.getAttribute("data-view")); }); });
    var dashHooks = {
      unreachable: function (h) { return !!h.unreach; },
      el: el, homes: function () { return state.homes.filter(function (h) { return state.project === "all" || h.project === state.project; }); },
      cachedBody: cachedBody, parseBody: parseBody, filesBehind: filesBehind, vcmp: vcmp, api: api,
      hubFiles: function () { return state.hubFiles; }, demo: function () { return DEMO; }, loaded: function () { return !!state.loadedAt; }
    };
    if (window.BushbyDash) window.BushbyDash.attach(dashHooks);
    if (window.BushbyHistory) window.BushbyHistory.attach(dashHooks);
    if (window.HQSignalMap) window.HQSignalMap.attach({ el: el, clock: clock, demo: function () { return DEMO; }, openSettings: openSettings,
      wifi: function (name) {
        var h = state.homes.filter(function (x) { return x.check.name === name; })[0], b = h ? cachedBody(h) : null, p = b ? parseBody(b) : null;
        return (p && p.wifi && p.wifi.list) || [];
      },
      chev: function () { var s = icon("m6 9 6 6 6-6"); s.setAttribute("class", "chev"); return s; } });
    if (window.HQAsk) window.HQAsk.attach({ el: el, allHomes: function () { return state.homes; }, cachedBody: cachedBody, parseBody: parseBody,
      explain: explain, ago: ago, label: function (k) { return STATE_LABEL[k]; }, isCanary: isCanary, reviewOf: reviewOf, rollout: rollout, updatesOf: updatesOf, openSettings: openSettings, redraw: function () { renderUpdates(); } });
    if (window.HQAlerts && !DEMO) window.HQAlerts.attach({ el: el, clock: clock, homes: function () { return state.homes.filter(function (h) { return !h.readOnly; }).map(function (h) { return h.check.name; }); },
      address: function (n) { return window.BushbyHubs ? window.BushbyHubs.address(n) : null; } });
    if (DEMO) { jobs = {}; locked.Copenhagen = { list: [{ id: "a", short: "87.52.x.x", at: new Date(Date.now() - 12 * 60e3).toISOString(), where: "home" }, { id: "b", short: "185.20.x.x", at: new Date(Date.now() - 5 * 3600e3).toISOString(), where: "away" }] }; }
    else drawAfter();
    forget("bushby-status:filter"); // older versions remembered a filter; it could hide homes
    $("refresh").addEventListener("click", refresh);
    $("updates-jump").addEventListener("click", openUpdates);
    $("open-settings").addEventListener("click", openSettings);
    $("empty-add").addEventListener("click", openSettings);
    $("close-settings").addEventListener("click", function () { $("settings").close(); });
    $("settings-form").addEventListener("submit", addKey);
    $("map-reset").addEventListener("click", function () {
      state.mapView = null; renderMap(mapHomes);
      $("map-live").textContent = "Showing all homes.";
      var first = document.querySelector(".marker");
      (first || $("map-frame")).focus();
    });
    if (window.ResizeObserver) {
      var lastW = 0;
      new ResizeObserver(function () {
        var w = $("map-frame").clientWidth;
        if (w && w !== lastW) { lastW = w; renderMap(mapHomes); }
      }).observe($("map-frame"));
    }
    armed($("forget-all"), "Forget all keys on this device", "Tap again to forget every key", function () {
      state.keys = []; state.homes = []; state.loadedAt = null; bodies = {}; lastHeadline = ""; forget(STORE_KEYS); if (window.HQAsk) window.HQAsk.forget();
      renderKeys(); render();
    });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - PAGE_LOADED > 30 * 60 * 1000) { location.reload(); return; }
      if (state.mapView) { state.mapView = null; renderMap(mapHomes); }
      if (!state.loadedAt || Date.now() - state.loadedAt > 30000) refresh();
    });
    setInterval(function () { if (document.visibilityState === "visible") { refresh(); checkNewPage(); } }, REFRESH_MS);
    // 13 Dec 2026 (Matt's phone showed an old copy of the page after a fix went live): reload by itself when the site has
    // a newer version, unless a sheet is open or someone is typing.
    var MY_V = ((document.querySelector('script[src*="status.js"]') || {}).getAttribute ? document.querySelector('script[src*="status.js"]').getAttribute("src") : "").replace(/^.*\?v=/, "");
    function checkNewPage() {
      if (DEMO || !MY_V) return;
      fetch(location.pathname + "?pv=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.text() : ""; }).then(function (t) {
        var m = /status\.js\?v=([0-9a-z]+)/.exec(t || "");
        if (!m || m[1] === MY_V) return;
        var busy = document.querySelector("dialog[open]") || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
        // A plain reload can come back from the browser's 10-minute cache of this page (the old version again),
        // so open it at a fresh address; the ?fresh= part is taken off again on load.
        if (!busy) location.replace(location.pathname + "?fresh=" + Date.now());
      }).catch(function () {});
    }
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") checkNewPage(); });
    setTimeout(checkNewPage, 5000);
    render();
    var H = window.BushbyHubs;
    // 13 Dec 2026: Studio's QR code opens ?hub=bsh-xxxx. Save that hub and go straight to its sign-in page.
    var qh = /[?&]hub=((?:huso|bsh)-[a-z0-9]{3,12})\b/i.exec(location.search);
    if (H && !DEMO && qh && !/[?&]auth_callback=1\b/.test(location.search)) {
      var code = qh[1].toLowerCase();
      history.replaceState(null, "", location.origin + location.pathname);
      H.setAddress(code, code).then(function () { return H.signedIn(code) ? refresh() : H.signIn(code); }).catch(function () { refresh(); openSettings(code); });
      return;
    }
    (H && !DEMO ? H.finishSignIn() : Promise.resolve(null)).then(function (home) {
      refresh();
      if (home) setTimeout(openUpdates, 1500);
    });
  }
  if (window.HQ_MOVED) return;   // an old copy of this page (gate.js)
  watchPin();
  start();
})();
