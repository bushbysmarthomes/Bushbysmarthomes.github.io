/* Bushby Status: fleet dashboard (12 Dec 2026).
   Matt: "a dashboard on this status page showing statistics and analysing all hubs with visuals: how many with issues,
   signal strengths. This needs to be a great dashboard, live for everything."
   It reads only what the board already has (each home's check and its latest report), plus each check's up/down flips
   for the last 7 days from Healthchecks.io. It redraws with the board (every minute while open).
   No libraries: plain SVG and HTML. All text from hubs goes in with textContent. */
(function () {
  "use strict";

  var S = null;              // hooks from status.js (window.__bzStatus)
  var flips = {};            // check uuid -> { at, list }
  var flipReq = {};
  var FLIP_MS = 5 * 60 * 1000;
  var WEEK = 7 * 24 * 3600 * 1000;
  var tip = null;

  // Inline style attributes are blocked by the page's security policy, so positions and widths are set through
  // the element's style object instead ({ css: { width: "40%" } }).
  function el(tag, attrs, kids) {
    var css = attrs && attrs.css;
    if (css) { attrs = Object.assign({}, attrs); delete attrs.css; }
    var n = S.el(tag, attrs, kids);
    if (css) Object.keys(css).forEach(function (k) { n.style[k] = css[k]; });
    return n;
  }
  var SVGNS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, kids) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function round(v) { return Math.round(v); }
  function hoursSince(iso, now) { var t = Date.parse(iso); return isNaN(t) ? null : (now - t) / 3600000; }

  /* ---------- tooltip: hover on desktop, tap on phones; also keyboard focus ---------- */
  function ensureTip() {
    if (tip) return tip;
    tip = el("div", { class: "dtip", role: "status", "aria-live": "polite", hidden: "" });
    document.body.appendChild(tip);
    document.addEventListener("pointerdown", function (e) { if (!e.target.closest || !e.target.closest("[data-tip]")) hideTip(); }, true);
    window.addEventListener("scroll", hideTip, { passive: true });
    return tip;
  }
  function showTip(target, text) {
    var t = ensureTip();
    t.textContent = text;
    t.hidden = false;
    var r = target.getBoundingClientRect(), tw = t.offsetWidth, th = t.offsetHeight;
    var x = Math.min(window.innerWidth - tw - 8, Math.max(8, r.left + r.width / 2 - tw / 2));
    var y = r.top - th - 8;
    if (y < 64) y = r.bottom + 8;
    t.style.left = x + "px"; t.style.top = y + "px";
  }
  function hideTip() { if (tip) tip.hidden = true; }
  function tipOn(node, text) {
    node.setAttribute("data-tip", "1");
    node.setAttribute("tabindex", "0");
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", text);
    node.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") showTip(node, text); });
    node.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") hideTip(); });
    node.addEventListener("click", function () { showTip(node, text); });
    node.addEventListener("focus", function () { showTip(node, text); });
    node.addEventListener("blur", hideTip);
    return node;
  }

  /* ---------- card + "show as a table" ---------- */
  function card(title, sub, body, table, opts) {
    var kids = [el("div", { class: "dhead" }, [el("h3", { text: title }), sub ? el("p", { class: "dsub", text: sub }) : null])];
    kids = kids.concat(body);
    if (table && table.rows.length) {
      var t = el("table", { class: "dtable" }, [
        el("thead", null, [el("tr", null, table.head.map(function (h) { return el("th", { scope: "col", text: h }); }))]),
        el("tbody", null, table.rows.map(function (r) { return el("tr", null, r.map(function (c) { return el("td", { text: String(c) }); })); }))
      ]);
      kids.push(el("details", { class: "dtab" }, [el("summary", { text: "Show as a table" }), t]));
    }
    if (!opts || !opts.fold) return el("section", { class: "dcard" + (opts && opts.wide ? " wide" : "") }, kids);
    return foldCard(opts.fold, title, opts.note, opts.tone, el("div", { class: "dfold-in" }, [sub ? el("p", { class: "dsub", text: sub }) : null].concat(kids.slice(1))), opts.wide);
  }
  /* v2.17 (Matt: "make it make sense"): the page answers one question first, what needs doing. Everything else is one line
     with its answer on it, and opens for the detail. What is open is remembered on this device; a wide screen starts open. */
  var FOLDS = "bushby-status:dash-open";
  function foldState() { try { return JSON.parse(localStorage.getItem(FOLDS) || "{}") || {}; } catch (e) { return {}; } }
  function isOpen(key) { var f = foldState(); return key in f ? !!f[key] : window.matchMedia("(min-width: 1024px)").matches; }
  function foldCard(key, title, note, tone, inside, wide) {
    var chev = svg("svg", { viewBox: "0 0 24 24", class: "chev", "aria-hidden": "true" }, [svg("path", { d: "m6 9 6 6 6-6" })]);
    var d = el("details", { class: "dcard dfold" + (wide ? " wide" : ""), "data-fold": key }, [
      el("summary", null, [el("span", { class: "dfold-t" }, [el("h3", { text: title }), note ? el("span", { class: "dfold-n" + (tone ? " " + tone : ""), text: note }) : null]), chev]),
      inside
    ]);
    d.open = isOpen(key);
    d.addEventListener("toggle", function () {
      if (d.open === isOpen(key)) return;
      var f = foldState(); f[key] = d.open;
      try { localStorage.setItem(FOLDS, JSON.stringify(f)); } catch (e) { /* ignore */ }
      if (key === "history" && d.open) draw();
    });
    return d;
  }

  /* ---------- the data: one row per home ---------- */
  function rows() {
    var homes = S.homes();
    return homes.map(function (h) {
      var b = h.readOnly || h.kind === "setup" ? null : S.cachedBody(h); // a home being set up stays out of the figures
      var p = b ? S.parseBody(b) : null;
      return { h: h, name: h.check.name || "(unnamed)", kind: h.kind, p: p && p.known ? p : null };
    }).sort(function (a, b) { return a.name.localeCompare(b.name, "en", { numeric: true }); });
  }

  /* ---------- 1. fleet: status mix + headline numbers ---------- */
  var KINDS = [
    { k: "ok", label: "All good", cls: "ok" },
    { k: "attention", label: "Needs attention", cls: "warn" },
    { k: "late", label: "Late", cls: "warn" },
    { k: "offline", label: "Hub offline", cls: "down" },
    { k: "idle", label: "Not reporting", cls: "idle" },
    { k: "setup", label: "Being set up", cls: "setup" }
  ];
  function fleetCard(R) {
    var n = {}; KINDS.forEach(function (x) { n[x.k] = 0; });
    R.forEach(function (r) { n[r.kind] = (n[r.kind] || 0) + 1; });
    var devices = 0, offline = 0, upd = 0, reported = 0;
    R.forEach(function (r) {
      if (!r.p) return;
      reported++;
      devices += r.p.devicesTotal || 0;
      offline += r.p.offline ? r.p.offline.n : 0;
      upd += r.p.updates ? r.p.updates.n : 0;
    });
    var need = n.attention + n.late + n.offline;
    var facts = el("p", { class: "facts" }, [
      el("b", { text: plural(R.length, "home", "homes") }), need ? " · " : "", need ? el("b", { class: n.offline ? "t-down" : "t-warn", text: need + " need you" }) : null,
      " · " + plural(devices, "device", "devices") + " watched" + (reported < R.length ? " (from " + reported + " reports)" : ""),
      offline ? " · " : "", offline ? el("b", { class: "t-warn", text: offline + " offline" }) : null,
      " · " + plural(upd, "update", "updates") + " waiting"
    ]);
    // one stacked bar: every home, coloured by its state (2px gaps), with a legend that names and counts each state
    var total = R.length || 1, x = 0, W = 1000, segs = [];
    KINDS.forEach(function (s) {
      if (!n[s.k]) return;
      var w = n[s.k] / total * W;
      var r = svg("rect", { x: (x + 1).toFixed(1), y: 0, width: Math.max(1, w - 2).toFixed(1), height: 18, class: "fill-" + s.cls });
      segs.push(tipOn(r, s.label + ": " + plural(n[s.k], "home", "homes")));
      x += w;
    });
    var bar = svg("svg", { viewBox: "0 0 1000 18", preserveAspectRatio: "none", class: "stackbar", "aria-hidden": "false" }, segs);
    var legend = el("ul", { class: "dlegend" }, KINDS.filter(function (s) { return n[s.k]; }).map(function (s) {
      return el("li", null, [el("span", { class: "sw fill-" + s.cls }), s.label + " ", el("b", { text: String(n[s.k]) })]);
    }));
    return card("All homes", null, [facts, bar, legend],
      { head: ["State", "Homes"], rows: KINDS.filter(function (s) { return n[s.k]; }).map(function (s) { return [s.label, n[s.k]]; }) }, { wide: true });
  }
  function kpi(label, value, tone, note) {
    return el("div", { class: "kpi" + (tone ? " t-" + tone : "") }, [
      el("span", { class: "kpi-v", text: String(value) }),
      el("span", { class: "kpi-l", text: label }),
      note ? el("span", { class: "kpi-n", text: note }) : null
    ]);
  }

  /* ---------- 2. issues: how many homes have each problem ---------- */
  function issueList(r) {
    var p = r.p, out = [];
    if (r.kind === "offline") out.push("offline");
    if (r.kind === "late") out.push("late");
    if (!p) return out;
    if (p.offline && p.offline.n) out.push("devices");
    if (p.batteries && p.batteries.n) out.push("batteries");
    if (p.heating && p.heating.n) out.push("heating");
    if (!p.backupOk) out.push("backup");
    if (!p.storageOk) out.push("storage");
    if (p.hubTemp && p.hubTemp.hot) out.push("hot");
    if (p.intFailed && p.intFailed.length) out.push("integrations");
    if (p.afterUpdate && !p.afterUpdate.ok) out.push("afterupdate");
    var fb = S.filesBehind(p); if (fb && fb.length) out.push("files");
    var hf = S.hubFiles();
    if (p.model && p.model.engine && hf && hf.engine && S.vcmp(p.model.engine, hf.engine) < 0) out.push("engine");
    var sg = signalOf(p); if (sg.zWeak.length || sg.wWeak.length || sg.wOff.length) out.push("signal");
    if (p.updates && p.updates.n) out.push("updates");
    if (p.safety && p.safety.off.length) out.push("safety");
    if (S.unreachable(r.h) || (p.address && p.address.ok === false) || (p.remote && p.remote.some(function (x) { return !x.up; }))) out.push("remote");
    if (p.phones && p.phones.some(function (x) { return x.d > 7; })) out.push("phones");
    if (p.restarts && p.restarts.length >= 2) out.push("restarts");
    if (p.repairs && p.repairs.length) out.push("repairs");
    return out;
  }
  var ISSUES = [
    { k: "offline", label: "Hub offline", tone: "down" },
    { k: "safety", label: "Leak or smoke sensor offline", tone: "down" },
    { k: "remote", label: "Can't be reached from outside", tone: "down" },
    { k: "late", label: "Report late", tone: "warn" },
    { k: "heating", label: "Heating not working", tone: "down" },
    { k: "afterupdate", label: "Broken since an update", tone: "down" },
    { k: "devices", label: "Devices offline", tone: "warn" },
    { k: "batteries", label: "Batteries under 20%", tone: "warn" },
    { k: "backup", label: "Backup missed", tone: "warn" },
    { k: "storage", label: "Hub disk", tone: "warn" },
    { k: "hot", label: "Hub running hot", tone: "warn" },
    { k: "integrations", label: "Integration failed", tone: "warn" },
    { k: "signal", label: "Weak signal", tone: "warn" },
    { k: "phones", label: "Alert phone not reporting", tone: "warn" },
    { k: "restarts", label: "Unplanned restarts", tone: "warn" },
    { k: "repairs", label: "Home Assistant Repairs", tone: "warn" },
    { k: "files", label: "Bushby files old", tone: "info" },
    { k: "engine", label: "3D model engine old", tone: "info" },
    { k: "updates", label: "Updates waiting", tone: "info" }
  ];
  function issuesCard(R) {
    var by = {}; ISSUES.forEach(function (i) { by[i.k] = []; });
    R.forEach(function (r) { issueList(r).forEach(function (k) { if (by[k]) by[k].push(r.name); }); });
    var TONE = { down: 0, warn: 1, info: 2 };
    var hit = ISSUES.filter(function (i) { return by[i.k].length; }).sort(function (a, b) { return TONE[a.tone] - TONE[b.tone] || by[b.k].length - by[a.k].length; });
    var none = ISSUES.filter(function (i) { return !by[i.k].length; });
    // v2.17: one compact row per problem (the bars said little with a handful of homes); things that aren't faults sit apart
    var rowsOf = function (tones) {
      return el("ul", { class: "plist" }, hit.filter(function (i) { return tones.indexOf(i.tone) >= 0; }).map(function (i) {
        var names = by[i.k];
        return el("li", null, [
          el("span", { class: "pl-dot " + (i.tone === "info" ? "info" : i.tone), "aria-hidden": "true" }),
          el("span", { class: "p-l", text: i.label }),
          el("span", { class: "p-w", text: names.length > 1 && names.length === R.length ? "Every home" : names.join(", ") })
        ]);
      }));
    };
    var faults = hit.some(function (i) { return i.tone !== "info"; }), infos = hit.some(function (i) { return i.tone === "info"; });
    var body = [faults ? rowsOf(["down", "warn"]) : el("p", { class: "dgood", text: "No problems at any home." })];
    if (infos) body.push(el("h4", { class: "dh4", text: "Nothing wrong, just to know" }), rowsOf(["info"]));
    if (none.length && hit.length) body.push(el("p", { class: "dnote", text: "No home has: " + none.map(function (i) { return i.label.toLowerCase(); }).join(", ") + "." }));
    if (R.some(function (r) { return !r.p && r.kind !== "offline" && r.kind !== "late" && r.kind !== "setup"; })) body.push(el("p", { class: "dnote", text: "Homes without a full report (read-only key or not reporting yet) only count for offline and late." }));
    return card("Problems now", hit.length ? "Most urgent first" : null, body,
      { head: ["Issue", "Homes", "Which"], rows: hit.map(function (i) { return [i.label, by[i.k].length, by[i.k].join(", ")]; }) });
  }

  /* ---------- 3. signal ---------- */
  function signalOf(p) {
    var z = (p && p.zigbee && p.zigbee.list) || [], w = (p && p.wifi && p.wifi.list) || [];
    return {
      z: z, w: w,
      zWeak: z.filter(function (d) { return d.v !== null && d.v < 50; }),
      zOff: z.filter(function (d) { return d.v === null && !d.wait; }),
      zWait: z.filter(function (d) { return d.wait; }),
      wWeak: w.filter(function (d) { return d.v !== null && d.v < -75; }),
      wOff: w.filter(function (d) { return d.v === null && !d.wait; })
    };
  }
  var ZB = [
    { k: "weak", label: "Weak (under 50)", from: 0, to: 50 },
    { k: "fair", label: "Fair (50–99)", from: 50, to: 100 },
    { k: "strong", label: "Strong (100+)", from: 100, to: 256 }
  ];
  var WB = [
    { k: "weak", label: "Drops out (under −85)", from: -100, to: -85 },
    { k: "low", label: "Weak (−85 to −76)", from: -85, to: -75 },
    { k: "fair", label: "OK (−75 to −68)", from: -75, to: -67 },
    { k: "strong", label: "Good (−67 or better)", from: -67, to: -20 }
  ];
  function band(list, v) { for (var i = 0; i < list.length; i++) if (v >= list[i].from && v < list[i].to) return list[i].k; return list[list.length - 1].k; }

  // one strip per home: every device as a dot on the scale, shaded bands behind, weak ones named
  function stripChart(R, kind) {
    var isZ = kind === "z", B = isZ ? ZB : WB, lo = isZ ? 0 : -100, hi = isZ ? 255 : -30;
    var W = 1000, rowH = 34, padL = 0;
    var homes = R.filter(function (r) { var s = signalOf(r.p); return (isZ ? s.z : s.w).length; });
    if (!homes.length) return null;
    var X = function (v) { return padL + (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * (W - padL); };
    var wrap = el("div", { class: "strips" });
    homes.forEach(function (r) {
      var s = signalOf(r.p), list = isZ ? s.z : s.w, off = isZ ? s.zOff : s.wOff;
      var pc = function (v) { return (X(v) / W * 100).toFixed(2) + "%"; };
      // one row per device (13 Dec 2026, Matt: "the dots are all bunched up, make it tidy and spread out"):
      // name on the left, its dot on the shared scale on the right, weakest first; the 6 weakest show, the rest fold away
      var track = function () {
        var t = el("span", { class: "dp-track" });
        B.forEach(function (b) {
          var a0 = Math.max(lo, b.from), a1 = Math.min(hi, b.to);
          if (a1 > a0) t.appendChild(el("span", { class: "zone zone-" + b.k, css: { left: pc(a0), width: ((X(a1) - X(a0)) / W * 100).toFixed(2) + "%" } }));
        });
        return t;
      };
      var row = function (d) {
        var t = track(), txt = d.n + ": " + (d.wait ? "no signal reading yet (it reports one the next time it checks in)" : d.v === null ? "not connected" : (isZ ? "link quality " + d.v : d.v + " dBm") + " (" + bandLabel(B, d.v) + ")");
        if (d.v !== null) t.appendChild(el("span", { class: "dotm sig-" + band(B, d.v), css: { left: pc(d.v) } }));
        else if (d.wait) t.appendChild(el("span", { class: "dp-off wait", text: "no reading yet" }));
        else t.appendChild(el("span", { class: "dp-off", text: "not connected" }));
        tipOn(t, txt);
        return el("li", { class: "dp-row" }, [
          el("span", { class: "dp-name", text: d.n }),
          t,
          el("span", { class: "dp-val" + ((d.v === null && !d.wait) || (d.v !== null && (isZ ? d.v < 50 : d.v < -75)) ? " warn" : ""), text: d.wait ? "–" : d.v === null ? "off" : String(d.v).replace("-", "−") })
        ]);
      };
      var sorted = list.filter(function (d) { return d.v !== null; }).concat(off);
      var wait = list.filter(function (d) { return d.wait; });
      sorted = off.concat(list.filter(function (d) { return d.v !== null; }), wait);
      var SHOW = 6, ul = el("ul", { class: "dp" }, sorted.slice(0, SHOW).map(row));
      var mid = list.filter(function (d) { return d.v !== null; });
      var kids = [
        el("div", { class: "strip-head" }, [
          el("span", { class: "strip-name", text: r.name }),
          el("span", { class: "strip-meta", text: plural(list.length, "device", "devices") + (off.length ? " · " + off.length + " not connected" : "") + (wait.length ? " · " + wait.length + " no reading yet" : "") + (mid.length ? " · weakest " + String(mid[0].v).replace("-", "−") : "") })
        ]),
        ul
      ];
      if (sorted.length > SHOW) kids.push(el("details", { class: "dp-more" }, [
        el("summary", { text: "Show the other " + (sorted.length - SHOW) }),
        el("ul", { class: "dp" }, sorted.slice(SHOW).map(row))
      ]));
      wrap.appendChild(el("div", { class: "strip-row" }, kids));
    });
    // axis under the strips
    var ticks = isZ ? [0, 50, 100, 255] : [-100, -75, -30];
    var ax = el("div", { class: "strip-axis" }, ticks.map(function (t) {
      return el("span", { css: { left: ((X(t) / W) * 100).toFixed(2) + "%" }, text: String(t).replace("-", "−") });
    }));
    wrap.appendChild(ax);
    return wrap;
  }
  function bandLabel(B, v) { var k = band(B, v); return B.filter(function (b) { return b.k === k; })[0].label.replace(/ \(.*$/, "").toLowerCase(); }

  function bandBar(R, kind) {
    var isZ = kind === "z", B = isZ ? ZB : WB, c = {}, total = 0, off = 0;
    B.forEach(function (b) { c[b.k] = 0; });
    R.forEach(function (r) {
      var s = signalOf(r.p);
      (isZ ? s.z : s.w).forEach(function (d) { if (d.wait) return; if (d.v === null) off++; else { c[band(B, d.v)]++; total++; } });
    });
    if (!total && !off) return null;
    var x = 0, W = 1000, segs = [], all = total + off;
    B.forEach(function (b) {
      if (!c[b.k]) return;
      var w = c[b.k] / all * W;
      segs.push(tipOn(svg("rect", { x: (x + 1).toFixed(1), y: 0, width: Math.max(1, w - 2).toFixed(1), height: 14, rx: 4, class: "sig-" + b.k }), b.label + ": " + plural(c[b.k], "device", "devices")));
      x += w;
    });
    if (off) segs.push(tipOn(svg("rect", { x: (x + 1).toFixed(1), y: 0, width: Math.max(1, off / all * W - 2).toFixed(1), height: 14, rx: 4, class: "sig-off" }), "Not connected: " + plural(off, "device", "devices")));
    var legend = el("ul", { class: "dlegend" }, B.filter(function (b) { return c[b.k]; }).map(function (b) {
      return el("li", null, [el("span", { class: "sw sig-" + b.k }), b.label + " ", el("b", { text: String(c[b.k]) })]);
    }).concat(off ? [el("li", null, [el("span", { class: "sw sig-off" }), "Not connected ", el("b", { text: String(off) })])] : []));
    return [svg("svg", { viewBox: "0 0 1000 14", preserveAspectRatio: "none", class: "stackbar thin" }, segs), legend];
  }

  function signalCard(R) {
    var all = [];
    R.forEach(function (r) {
      var s = signalOf(r.p);
      s.z.forEach(function (d) { if (!d.wait) all.push({ home: r.name, n: d.n, v: d.v, z: true }); });
      s.w.forEach(function (d) { all.push({ home: r.name, n: d.n, v: d.v, z: false }); });
    });
    if (!all.length) {
      return card("Signal strength", null, [el("p", { class: "dnote", text: "No hub reports signal yet. It comes with the Bushby files from 12 Dec (status report 2026-12-12a): update a hub's Bushby files and its devices appear here within 15 minutes." })]);
    }
    var body = [];
    var zb = bandBar(R, "z"), zs = stripChart(R, "z");
    if (zb || zs) {
      body.push(el("h4", { class: "dh4", text: "Zigbee link quality (0–255, higher is better)" }));
      if (zb) body = body.concat(zb);
      if (zs) body.push(zs);
    }
    var wb = bandBar(R, "w"), ws = stripChart(R, "w");
    if (wb || ws) {
      body.push(el("h4", { class: "dh4", text: "Wi-Fi signal (dBm, closer to 0 is better)" }));
      if (wb) body = body.concat(wb);
      if (ws) body.push(ws);
    }
    var missing = R.filter(function (r) { return r.p && !r.p.zigbee && !r.p.wifi; }).map(function (r) { return r.name; });
    if (missing.length) body.push(el("p", { class: "dnote", text: "Not reporting signal yet (older Bushby files): " + missing.join(", ") + "." }));
    var nw = 0, nf = 0, no = 0;
    R.forEach(function (r) { var s = signalOf(r.p); nw += s.zWeak.length + s.wWeak.length; no += s.zOff.length + s.wOff.length; });
    var note = [nw ? plural(nw, "weak device", "weak devices") : "", no ? no + " not connected" : ""].filter(Boolean).join(" · ") || "All " + all.length + " devices fine";
    return card("Signal", "Every device at every home, weakest first", body,
      { head: ["Home", "Device", "Radio", "Signal"], rows: all.slice().sort(function (a, b) { return (a.home.localeCompare(b.home)) || ((a.v === null ? -999 : a.v) - (b.v === null ? -999 : b.v)); })
        .map(function (d) { return [d.home, d.n, d.z ? "Zigbee" : "Wi-Fi", d.v === null ? "offline" : d.z ? d.v : d.v + " dBm"]; }) }, { fold: "signal", note: note, tone: nw || no ? "warn" : "" });
  }

  /* ---------- 4. hubs: one small bar chart per measure, each with its own limit ---------- */
  function measureCard(R, now) {
    var M = [
      { title: "Hub temperature", unit: "°C", max: 90, limit: 75, limitText: "alert 75 °C", worse: "above",
        get: function (p) { return p.hubTemp && p.hubTemp.c !== null ? p.hubTemp.c : null; } },
      { title: "Disk free", unit: "%", max: 100, limit: 15, limitText: "low under 15%", worse: "below",
        get: function (p) { var m = /(\d+)% free/.exec(p.storage || ""); return m ? +m[1] : null; } },
      { title: "Last backup", unit: "h ago", max: 72, limit: 48, limitText: "missed after 48 h", worse: "above",
        get: function (p) { return p.backupAt && p.backupAt.hub !== "none" ? hoursSince(p.backupAt.hub, now) : null; } },
      { title: "Off-site copy", unit: "h ago", max: 72, limit: 48, limitText: "late after 48 h", worse: "above",
        get: function (p) { var d = p.backupAt && p.backupAt.drive; return d && d !== "none" && d !== "not used" ? hoursSince(d, now) : null; } },
      { title: "Lowest battery", unit: "%", max: 100, limit: 20, limitText: "low under 20%", worse: "below",
        get: function (p) { var m = /\((\d+)%\)\s*$/.exec(p.lowest || ""); return m ? +m[1] : null; } }
    ];
    var withP = R.filter(function (r) { return r.p; });
    if (!withP.length) return null;
    var body = [], table = [], over = [];
    M.forEach(function (m) {
      var vals = withP.map(function (r) { return { r: r, v: m.get(r.p) }; }).filter(function (x) { return x.v !== null && !isNaN(x.v); });
      if (!vals.length) return;
      var ul = el("ul", { class: "mbars" }, vals.map(function (x) {
        var v = x.v, bad = m.worse === "above" ? v > m.limit : v < m.limit;
        var shown = m.unit === "h ago" ? (v < 1 ? "<1" : round(v)) : round(v);
        var w = Math.max(1.5, Math.min(100, v / m.max * 100));
        var track = el("span", { class: "mbar-track" }, [
          el("span", { class: "mbar " + (bad ? "fill-warn" : "fill-seq"), css: { width: w.toFixed(1) + "%" } }),
          el("span", { class: "mlimit", css: { left: (m.limit / m.max * 100).toFixed(1) + "%" }, "aria-hidden": "true" })
        ]);
        tipOn(track, x.r.name + ": " + shown + " " + m.unit + (bad ? " (" + m.limitText + ")" : ""));
        table.push([m.title, x.r.name, shown + " " + m.unit]);
        if (bad) over.push(x.r.name);
        return el("li", { class: bad ? "bad" : null }, [
          el("span", { class: "mbar-l", text: x.r.name }),
          track,
          el("span", { class: "mbar-v", text: shown + " " + m.unit.replace(" ago", "") })
        ]);
      }));
      body.push(el("div", { class: "mblock" }, [
        el("div", { class: "mhead" }, [el("h4", { class: "dh4", text: m.title }), el("span", { class: "mlimit-key", text: "┊ " + m.limitText })]),
        ul
      ]));
    });
    if (!body.length) return null;
    return card("Hub health", "Each hub now, against its limit (dashed line)", body, { head: ["Measure", "Home", "Value"], rows: table },
      { fold: "hubs", note: over.length ? plural(over.length, "thing", "things") + " past the limit: " + over.filter(function (x, i) { return over.indexOf(x) === i; }).join(", ") : "Temperature, disk, backups and batteries all fine", tone: over.length ? "warn" : "" });
  }

  /* ---------- 5. health over 7 days, from Healthchecks.io ----------
     13 Dec 2026, Matt: "Hub stopped reporting?" A Healthchecks check goes "down" both when the hub goes quiet AND when
     the hub's report says something needs attention (a /fail ping), and the 7-day flip list can't tell them apart. So each
     not-good stretch is checked against the check's recent pings: fail pings in it = the hub reported a problem (amber,
     with what it reported), no pings at all = the hub went quiet (red). Older than the ping log: shown amber, "not known". */
  var pings = {}, pingReq = {}, bodies = {}, bodyReq = {};
  function cid(c) { return c.uuid || c.unique_key; }
  function loadFlips(R) {
    if (S.demo()) return;
    R.forEach(function (r) {
      var c = r.h.check, id = cid(c);
      if (!id) return;
      if (!flipReq[id] && !(flips[id] && Date.now() - flips[id].at < FLIP_MS)) {
        flipReq[id] = true;
        S.api(r.h.key, "/checks/" + encodeURIComponent(id) + "/flips/?seconds=604800").then(function (j) {
          flips[id] = { at: Date.now(), list: Array.isArray(j) ? j : (j && j.flips) || [] };
        }, function () { flips[id] = { at: Date.now(), list: null }; }).then(function () { delete flipReq[id]; draw(); });
      }
      if (!r.h.readOnly && !pingReq[id] && !(pings[id] && Date.now() - pings[id].at < FLIP_MS)) {
        pingReq[id] = true;
        S.api(r.h.key, "/checks/" + encodeURIComponent(id) + "/pings/").then(function (j) {
          pings[id] = { at: Date.now(), list: ((j && j.pings) || []).map(function (p) { return { n: p.n, type: p.type, t: Date.parse(p.date) }; }).filter(function (p) { return !isNaN(p.t); }) };
        }, function () { pings[id] = { at: Date.now(), list: null }; }).then(function () { delete pingReq[id]; draw(); });
      }
    });
  }
  // what a fail ping said: only the lines that are problems
  function problemLines(text) {
    return String(text || "").split(/\n/).filter(function (l) {
      return /\((?!0\))\d+\):/.test(l) && /offline|under 20%|Heating|failed|not working/i.test(l) ||
        /^Backup: (?!OK)/.test(l) || /^Storage: (?!OK)/.test(l) || /over 75/.test(l);
    }).map(function (l) { return l.length > 90 ? l.slice(0, 88) + "…" : l; });
  }
  function bodyOf(r, n) {
    var id = cid(r.h.check), k = id + "/" + n;
    if (bodies[k] !== undefined) return bodies[k];
    if (!bodyReq[k]) {
      bodyReq[k] = true;
      S.api(r.h.key, "/checks/" + encodeURIComponent(id) + "/pings/" + n + "/body", true)
        .then(function (t) { bodies[k] = problemLines(t); }, function () { bodies[k] = null; }).then(draw);
    }
    return undefined;
  }
  function demoFlips(r, now) {
    var h = r.name.length;
    if (r.kind === "offline") return [{ timestamp: new Date(now - 3.2 * 3600e3).toISOString(), up: 0 }];
    if (h % 3 === 0) return [{ timestamp: new Date(now - 4.1 * 86400e3).toISOString(), up: 0 }, { timestamp: new Date(now - 4.0 * 86400e3).toISOString(), up: 1 }];
    return [];
  }
  function spans(r, now) {
    var c = r.h.check, id = cid(c), f = S.demo() ? { list: demoFlips(r, now) } : flips[id];
    if (!f || !f.list) return null;
    var start = now - WEEK;
    var list = f.list.map(function (x) { return { t: Date.parse(x.timestamp), up: !!x.up }; }).filter(function (x) { return !isNaN(x.t); }).sort(function (a, b) { return a.t - b.t; });
    var upNow = c.status === "up" || c.status === "grace";
    var first = list.length ? !list[0].up : upNow;    // the state before the first flip is the opposite of it
    var born = c.created ? Date.parse(c.created) : start;
    var out = [], cur = first, t0 = Math.max(start, isNaN(born) ? start : born);
    if (t0 > start) out.push({ a: start, b: t0, s: "none" });
    list.forEach(function (x) { if (x.t > t0) { out.push({ a: t0, b: x.t, s: cur ? "up" : "down" }); t0 = x.t; } cur = x.up; });
    out.push({ a: t0, b: now, s: c.status === "paused" || c.status === "new" ? "none" : cur ? "up" : "down" });
    // sort each "down" stretch into: problem reported / went quiet / not known (older than the ping log)
    var P = S.demo() ? null : pings[id], pl = P && P.list;
    out.forEach(function (sp) {
      if (sp.s !== "down") return;
      if (S.demo()) { sp.why = r.kind === "offline" ? "quiet" : "problem"; return; }
      if (!pl || !pl.length) { sp.why = "unknown"; return; }
      var oldest = Math.min.apply(null, pl.map(function (p) { return p.t; }));
      var inside = pl.filter(function (p) { return p.t >= sp.a - 60e3 && p.t <= sp.b; });
      var fails = inside.filter(function (p) { return p.type === "fail"; });
      if (fails.length) { sp.why = "problem"; sp.failN = fails[fails.length - 1].n; }
      else if (sp.a >= oldest) sp.why = "quiet";   // no fail ping in it: it went down because a report was late
      else sp.why = "unknown";
    });
    return out;
  }
  var WHY = { problem: "the hub reported something needing attention", quiet: "the hub went quiet (no reports)", unknown: "needed attention or went quiet (older than the ping log)" };
  function uptimeCard(R, now) {
    loadFlips(R);
    var items = R.map(function (r) { return { r: r, sp: spans(r, now) }; });
    var ready = items.filter(function (x) { return x.sp; });
    var body = [];
    if (!ready.length) body.push(el("p", { class: "dnote", text: "Loading the last 7 days from Healthchecks.io…" }));
    var W = 1000, start = now - WEEK, table = [], quietHomes = [], badHomes = [];
    ready.forEach(function (x) {
      var good = 0, known = 0, quiet = 0;
      var g = svg("svg", { viewBox: "0 0 " + W + " 16", preserveAspectRatio: "none", class: "upbar" });
      x.sp.forEach(function (s) {
        var a = (s.a - start) / WEEK * W, b = (s.b - start) / WEEK * W;
        if (s.s !== "none") { known += s.b - s.a; if (s.s === "up") good += s.b - s.a; }
        if (s.why === "quiet") quiet += s.b - s.a;
        var cls = s.s === "up" ? "fill-ok" : s.s === "none" ? "fill-none" : s.why === "quiet" ? "fill-down" : "fill-warn";
        var rect = svg("rect", { x: a.toFixed(1), y: 0, width: Math.max(0.8, b - a).toFixed(1), height: 16, class: cls });
        if (s.s !== "up") {
          var lines = s.failN ? bodyOf(x.r, s.failN) : null;
          var txt = x.r.name + ", " + fmt(s.a) + " to " + fmt(s.b) + " (" + dur(s.b - s.a) + "): " +
            (s.s === "none" ? "not set up yet" : WHY[s.why]) +
            (lines && lines.length ? ". It said: " + lines.join("; ") : lines === undefined && s.failN ? ". Loading what it said…" : "");
          tipOn(rect, txt);
          if (s.s === "down") table.push([x.r.name, fmt(s.a), dur(s.b - s.a), WHY[s.why] + (lines && lines.length ? ": " + lines.join("; ") : "")]);
        }
        g.appendChild(rect);
      });
      var pct = known ? good / known * 100 : null;
      if (quiet) quietHomes.push(x.r.name); else if (pct !== null && pct < 99.95) badHomes.push(x.r.name);
      body.push(el("div", { class: "uprow" }, [
        el("div", { class: "strip-head" }, [
          el("span", { class: "strip-name", text: x.r.name }),
          el("span", { class: "strip-meta" + (pct !== null && pct < 99 ? " warn" : ""), text: pct === null ? "no data" : (pct >= 99.95 ? "100" : pct.toFixed(0)) + "% all good" + (known ? " · " + (quiet ? dur(quiet) + " quiet" : "never went quiet") : "") })
        ]),
        g
      ]));
    });
    if (ready.length) {
      body.push(el("div", { class: "up-axis" }, ["7 days ago", "today"].map(function (t) { return el("span", { text: t }); })));
      body.push(el("ul", { class: "dlegend" }, [
        el("li", null, [el("span", { class: "sw fill-ok" }), "All good"]),
        el("li", null, [el("span", { class: "sw fill-warn" }), "Reported a problem"]),
        el("li", null, [el("span", { class: "sw fill-down" }), "Went quiet"])
      ]));
      body.push(el("p", { class: "dnote", text: "Tap a stretch to see what the hub reported." }));
    }
    return card("Last 7 days", "Each hub's reports: green all good, amber it reported a problem, red it went quiet", body,
      { head: ["Home", "From", "For", "What"], rows: table },
      { fold: "week", tone: quietHomes.length ? "warn" : "", note: !ready.length ? "Loading…" : quietHomes.length ? "Went quiet: " + quietHomes.join(", ") : badHomes.length ? "Never went quiet · problems at " + badHomes.join(", ") : "No problems, never went quiet" });
  }
  function fmt(t) { return new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); }
  function dur(ms) { var m = Math.round(ms / 60000); return m < 60 ? m + " min" : m < 2880 ? Math.round(m / 60) + " h" : Math.round(m / 1440) + " days"; }

  /* ---------- 6. versions ---------- */
  function versionsCard(R) {
    var groups = [
      { title: "Home Assistant", get: function (p) { return p.version || null; } },
      { title: "3D model engine", get: function (p) { return p.model && p.model.engine ? p.model.engine : null; } },
      { title: "Bushby files", get: function (p) { return p.files ? (p.files.status === p.files.updates ? p.files.status : p.files.status + " / " + p.files.updates) : null; } }
    ];
    var hf = S.hubFiles() || {};
    var newest = { "3D model engine": hf.engine, "Bushby files": hf.status ? (hf.status === hf.updates ? hf.status : hf.status + " / " + hf.updates) : null };
    var body = [], table = [], oldHomes = {};
    groups.forEach(function (g) {
      var m = {};
      R.forEach(function (r) { if (!r.p) return; var v = g.get(r.p); if (v) (m[v] = m[v] || []).push(r.name); });
      var vs = Object.keys(m).sort(function (a, b) { return S.vcmp(b.replace(/[^0-9.]/g, ""), a.replace(/[^0-9.]/g, "")) || (a < b ? 1 : -1); });
      if (!vs.length) return;
      body.push(el("div", { class: "vgroup" }, [
        el("h4", { class: "dh4", text: g.title + (newest[g.title] ? " · newest " + newest[g.title] : "") }),
        el("ul", { class: "vchips" }, vs.map(function (v) {
          table.push([g.title, v, m[v].join(", ")]);
          var old = newest[g.title] && v !== newest[g.title];
          if (old) m[v].forEach(function (n) { oldHomes[n] = true; });
          return el("li", { class: old ? "old" : null }, [old ? el("span", { class: "vdot", title: "Older than the newest" }) : null, el("b", { text: v }), " " + m[v].join(", "), old ? el("span", { class: "vold", text: " · update ready" }) : null]);
        }))
      ]));
    });
    if (!body.length) return null;
    return card("Versions", "What each hub runs", body, { head: ["Software", "Version", "Homes"], rows: table },
      { fold: "versions", note: Object.keys(oldHomes).length ? "Update ready: " + Object.keys(oldHomes).join(", ") : "Every home is on the newest" });
  }

  /* ---------- dot strips: a tidy stacked layout (13 Dec 2026, Matt: "the dots are all bunched up") ---------- */
  var DOT = 12, GAP = 3, STEP = DOT + GAP;
  function layoutStrips() {
    document.querySelectorAll("#dash .strip").forEach(function (g) {
      var w = g.clientWidth;
      if (!w) return;
      var dots = Array.prototype.slice.call(g.querySelectorAll(".dotm"));
      dots.sort(function (a, b) { return +a.getAttribute("data-x") - +b.getAttribute("data-x"); });
      // place left to right: each dot takes the lowest free row where it doesn't touch a dot already placed
      var placed = [], rows = 1;
      dots.forEach(function (d) {
        var x = Math.min(w - DOT / 2, Math.max(DOT / 2, +d.getAttribute("data-x") * w)), row = 0;
        while (placed.some(function (p) { return p.row === row && Math.abs(p.x - x) < STEP; })) row++;
        placed.push({ x: x, row: row });
        rows = Math.max(rows, row + 1);
        d.style.left = x + "px";
        d.dataset.row = row;
      });
      var h = Math.max(30, rows * STEP + 12);
      g.style.height = h + "px";
      dots.forEach(function (d) { d.style.top = (h - 6 - DOT / 2 - (+d.dataset.row) * STEP) + "px"; });
    });
  }
  var resizeT = null;
  window.addEventListener("resize", function () { clearTimeout(resizeT); resizeT = setTimeout(layoutStrips, 120); });

  /* ---------- draw ---------- */
  function draw() {
    var box = document.getElementById("dash");
    if (!box || box.hidden || !S) return;
    var R = rows(), now = Date.now();
    var keep = {};
    box.querySelectorAll("details.dtab").forEach(function (d, i) { if (d.open) keep[i] = true; });
    box.textContent = "";
    if (!R.length) { box.appendChild(el("p", { class: "dnote", text: S.loaded() ? "No homes on the board yet." : "Loading…" })); return; }
    [fleetCard(R), issuesCard(R), signalCard(R), measureCard(R, now), uptimeCard(R, now), versionsCard(R)].forEach(function (c) { if (c) box.appendChild(c); });
    if (window.BushbyHistory) { // only read from the hubs once it is open
      var hOpen = isOpen("history"), hc = hOpen ? window.BushbyHistory.card() : null;
      if (hc) { hc.classList.remove("dcard", "wide"); }
      if (hc || !hOpen) box.appendChild(foldCard("history", "History", "Signal, batteries, temperature and backups over time", "", hc || el("div", { class: "dfold-in" }), true));
    }
    box.querySelectorAll("details.dtab").forEach(function (d, i) { if (keep[i]) d.open = true; });
    box.appendChild(el("p", { class: "dnote dfoot", text: "Live: redraws with the board every minute while open. Each hub reports every 15 minutes." }));
  }

  window.BushbyDash = {
    attach: function (hooks) { S = hooks; },
    draw: draw
  };
})();
