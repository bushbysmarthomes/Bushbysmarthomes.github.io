/* Bushby Status: history charts for one home (13 Dec 2026).
   Matt: "add history charts for everything. I want to see history of bad signals etc."
   Read straight from the home's own Home Assistant (the hub sign-in used for one-tap updates), nothing stored here:
   - the recorder's statistics (hourly, or every 5 minutes for the last 24 hours) for each device's Zigbee link quality,
     Wi-Fi signal and battery, and the hub's temperature;
   - raw history for the few things that change rarely: each battery device's battery sensor (it goes "unavailable"
     exactly when the device does, so "offline" is exact for them), disk free and the last backup time.
   A mains device (radiator, plug) reports all the time, so an hour with no reading means it was offline. A battery
   sensor (leak, door, temperature) only reports now and then, so for those "offline" comes from Home Assistant's own
   "unavailable" state, and "no reading yet" (straight after a restart) is shown as its own thing, not as offline. */
(function () {
  "use strict";

  var S = null, H = null;
  var STORE = "bushby-status:history";
  var sel = { home: null, range: "7d" };
  var data = {};          // home|range -> { at, model } or { at, error } or { loading: true }
  var root = null;        // the card, kept between board redraws so nothing is fetched again every minute
  var REFRESH = 15 * 60 * 1000;
  var RANGES = { "24h": { ms: 24 * 3600e3, bucket: 3600e3, period: "5minute", step: 300e3, label: "24 hours" },
                 "7d": { ms: 7 * 86400e3, bucket: 6 * 3600e3, period: "hour", step: 3600e3, label: "7 days" } };
  var ZB = [{ k: "weak", to: 50 }, { k: "fair", to: 100 }, { k: "strong", to: 999 }];
  var WB = [{ k: "weak", to: -85 }, { k: "low", to: -75 }, { k: "fair", to: -67 }, { k: "strong", to: 999 }];
  function band(z, v) { var B = z ? ZB : WB; for (var i = 0; i < B.length; i++) if (v < B[i].to) return B[i].k; return "strong"; }
  function bad(z, v) { return z ? v < 50 : v < -75; }

  // One template call: everything worth charting on this hub, with the names the status report uses
  var CAT = "{% set z = namespace(l=[]) %}{% set w = namespace(l=[]) %}{% set b = namespace(l=[]) %}" +
    "{% for e in integration_entities('zha') | select('match', 'sensor\\\\..*_lqi$') %}{% set d = device_id(e) %}" +
    "{% if not d or 'status_board_ignore' not in labels(d) %}" +
    "{% set bat = (device_entities(d) | select('match', 'sensor\\\\..*_battery$') | list) if d else [] %}" +
    "{% set z.l = z.l + [{'id': e, 'n': ((device_attr(d, 'name_by_user') or device_attr(d, 'name')) if d else e), 'sleepy': bat | count > 0, 'bat': bat[0] if bat else none}] %}{% endif %}{% endfor %}" +
    "{% for s in states.sensor if s.attributes.get('device_class') == 'signal_strength' and s.attributes.get('unit_of_measurement') == 'dBm'" +
    " and s.entity_id not in integration_entities('zha') and s.entity_id not in integration_entities('mobile_app') %}{% set d = device_id(s.entity_id) %}" +
    "{% set w.l = w.l + [{'id': s.entity_id, 'n': ((device_attr(d, 'name_by_user') or device_attr(d, 'name')) if d else s.name)}] %}{% endfor %}" +
    "{% for s in states.sensor if s.attributes.get('device_class') == 'battery' and s.attributes.get('unit_of_measurement') == '%' and s.entity_id not in integration_entities('mobile_app') %}" +
    "{% set d = device_id(s.entity_id) %}{% if not d or 'status_board_ignore' not in labels(d) %}" +
    "{% set b.l = b.l + [{'id': s.entity_id, 'n': ((device_attr(d, 'name_by_user') or device_attr(d, 'name')) if d else s.name)}] %}{% endif %}{% endfor %}" +
    "{% set t = integration_entities('systemmonitor') | select('search', 'processor_temperature') | list %}" +
    "{{ {'z': z.l, 'w': w.l, 'b': b.l, 't': t[0] if t else none, 'df': 'sensor.home_assistant_host_disk_free', 'dt': 'sensor.home_assistant_host_disk_total'," +
    " 'total': states('sensor.home_assistant_host_disk_total') | float(0), 'bk': 'sensor.backup_last_successful_automatic_backup'} | to_json }}";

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
    Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] != null) n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(sel)); } catch (e) { /* ignore */ } }
  function load() { try { var v = JSON.parse(localStorage.getItem(STORE) || "{}"); if (v.range in RANGES) sel.range = v.range; if (v.home) sel.home = v.home; } catch (e) { /* ignore */ } }
  function ms(x) { return typeof x === "number" ? (x < 1e12 ? x * 1000 : x) : Date.parse(x); }
  function hhmm(t) { return new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); }
  function day(t) { return new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); }
  function when(t) { return day(t) + " " + hhmm(t); }
  function plural(n, a, b) { return n + " " + (n === 1 ? a : b); }
  function dur(s) { var m = Math.round(s / 60); return m < 60 ? m + " min" : m < 2880 ? (m / 60).toFixed(m < 600 ? 1 : 0).replace(/\.0$/, "") + " h" : Math.round(m / 1440) + " days"; }

  /* ---------- the hover/tap tooltip (shared with dash.js's look) ---------- */
  var tip = null;
  function showTip(target, text) {
    if (!tip) { tip = el("div", { class: "dtip", role: "status", "aria-live": "polite", hidden: "" }); document.body.appendChild(tip); }
    tip.textContent = text; tip.hidden = false;
    var r = target.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(window.innerWidth - tw - 8, Math.max(8, r.left + r.width / 2 - tw / 2)) + "px";
    var y = r.top - th - 8; tip.style.top = (y < 64 ? r.bottom + 8 : y) + "px";
  }
  function hideTip() { if (tip) tip.hidden = true; }
  // cells are many, so they are not tab stops; the "Show as a table" below each chart carries the same numbers
  function hover(node, text) {
    node.setAttribute("data-tip", "1");
    node.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") showTip(node, typeof text === "function" ? text() : text); });
    node.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") hideTip(); });
    node.addEventListener("click", function (e) { e.stopPropagation(); showTip(node, typeof text === "function" ? text() : text); });
    return node;
  }
  document.addEventListener("pointerdown", function (e) { if (!e.target.closest || !e.target.closest("[data-tip]")) hideTip(); }, true);
  window.addEventListener("scroll", hideTip, { passive: true });

  /* ---------- fetching and shaping ---------- */
  function fetchModel(name, range) {
    var R = RANGES[range], end = Date.now(), start = end - R.ms, startISO = new Date(start).toISOString();
    return H.template(name, CAT).then(function (t) {
      var cat = JSON.parse(t);
      var ids = cat.z.map(function (d) { return d.id; }).concat(cat.w.map(function (d) { return d.id; }), cat.b.map(function (d) { return d.id; }), cat.t ? [cat.t] : []);
      // battery devices: their battery sensor changes rarely and goes "unavailable" exactly when the device does,
      // so its raw history gives exact offline times cheaply (their link quality changes hundreds of times a day)
      var rare = cat.z.filter(function (d) { return d.bat; }).map(function (d) { return d.bat; }).concat([cat.df, cat.bk]);
      return Promise.all([
        H.statistics(name, ids, startISO, R.period),
        H.historyOf(name, rare, startISO).then(null, function () { return []; })
      ]).then(function (r) { return shape(cat, r[0] || {}, r[1] || [], start, end, R); });
    });
  }
  // history rows -> { entity_id: [{t, s}] }
  function byEntity(hist) {
    var out = {};
    (hist || []).forEach(function (list) {
      if (!list || !list.length) return;
      var id = list[0].entity_id;
      out[id] = list.map(function (x) { return { t: ms(x.last_changed || x.last_updated), s: x.state }; });
    });
    return out;
  }
  // seconds a list of states spends in a given state inside [a, b)
  function secondsIn(list, a, b, test) {
    var tot = 0;
    for (var i = 0; i < list.length; i++) {
      var s0 = Math.max(a, list[i].t), s1 = Math.min(b, i + 1 < list.length ? list[i + 1].t : Date.now());
      if (s1 > s0 && test(list[i].s)) tot += s1 - s0;
    }
    return tot / 1000;
  }
  function shape(cat, stats, hist, start, end, R) {
    var nB = Math.round(R.ms / R.bucket), buckets = [];
    for (var i = 0; i < nB; i++) buckets.push(start + i * R.bucket);
    var H = byEntity(hist);
    var rows = function (id) { return (stats[id] || []).map(function (r) { return { t: ms(r.start), min: r.min, max: r.max, mean: r.mean }; }).filter(function (r) { return !isNaN(r.t); }); };
    var perBucket = Math.round(R.bucket / R.step);
    var device = function (d, z) {
      var st = rows(d.id), h = d.bat ? H[d.bat] : null;
      var cells = buckets.map(function (b0) {
        var b1 = b0 + R.bucket, inB = st.filter(function (r) { return r.t >= b0 && r.t < b1; });
        // banded on the hourly average (link quality dips for a moment many times an hour; that's normal), weakest hour wins
        var vals = inB.map(function (r) { return r.mean != null ? r.mean : r.min; }).filter(function (v) { return v != null; }).map(Math.round);
        var dips = inB.map(function (r) { return r.min; }).filter(function (v) { return v != null; });
        var v = vals.length ? Math.min.apply(null, vals) : null, off = 0;
        if (b1 > end) b1 = end;
        if (z && d.sleepy) {
          if (h) off = secondsIn(h, b0, b1, function (s) { return s === "unavailable"; });
        } else {
          // reports all the time: a step with no reading = offline
          // statistics for a period appear only after it ends, so the newest period isn't counted as missing
          var done = Math.min(b1, end - R.step - 120e3), want = Math.max(0, Math.floor((done - b0) / R.step));
          var got = inB.filter(function (r) { return r.t < done; }).length;
          off = Math.max(0, want - got) * R.step / 1000;
        }
        var span = (b1 - b0) / 1000;
        var state = off > span / 2 ? "off" : v == null ? "none" : band(z, v);
        return { t: b0, v: v, dip: dips.length ? Math.min.apply(null, dips) : null, off: off, state: state, weak: v != null && bad(z, v) };
      });
      var offS = cells.reduce(function (a, c) { return a + c.off; }, 0);
      var weakN = cells.filter(function (c) { return c.weak; }).length;
      var vs = cells.map(function (c) { return c.v; }).filter(function (v) { return v != null; });
      return { n: d.n, z: z, sleepy: !!d.sleepy, cells: cells, off: offS, weak: weakN, low: vs.length ? Math.min.apply(null, vs) : null };
    };
    var devices = cat.z.map(function (d) { return device(d, true); }).concat(cat.w.map(function (d) { return device(d, false); }));
    var series = function (id, pick) { return rows(id).map(function (r) { return { t: r.t, v: r[pick] }; }).filter(function (p) { return p.v != null; }); };
    var batteries = cat.b.map(function (d) {
      var s = series(d.id, "min");
      return { n: d.n, pts: s, now: s.length ? s[s.length - 1].v : null, first: s.length ? s[0].v : null, low: s.length ? Math.min.apply(null, s.map(function (p) { return p.v; })) : null };
    }).filter(function (b) { return b.now != null; });
    var disk = (H[cat.df] || []).map(function (x) { return { t: x.t, v: parseFloat(x.s) }; }).filter(function (p) { return !isNaN(p.v); });
    var total = cat.total || 0;
    var backups = (H[cat.bk] || []).map(function (x) { return ms(x.s); }).filter(function (t) { return !isNaN(t); });
    backups = backups.filter(function (t, i) { return backups.indexOf(t) === i; });
    return { start: start, end: end, R: R, buckets: buckets, devices: devices,
      temp: cat.t ? series(cat.t, "max") : [], batteries: batteries,
      disk: total ? disk.map(function (p) { return { t: p.t, v: 100 * p.v / total }; }) : [], backups: backups };
  }

  /* ---------- demo (made-up homes) ---------- */
  function rnd(seed) { var x = seed % 2147483647; if (x <= 0) x += 2147483646; return function () { x = x * 16807 % 2147483647; return (x - 1) / 2147483646; }; }
  function demoModel(name, range) {
    var R = RANGES[range], end = Date.now(), start = end - R.ms, r = rnd(name.length * 977 + range.length * 31);
    var nB = Math.round(R.ms / R.bucket), buckets = [];
    for (var i = 0; i < nB; i++) buckets.push(start + i * R.bucket);
    var names = ["Kitchen leak sensor", "Back door sensor", "Hall radiator", "Bedroom radiator", "Office radiator", "Lounge plug", "Landing plug", "Bathroom temp / humidity", "Front door sensor", "Kitchen radiator"];
    var devices = names.map(function (n, k) {
      var base = 40 + Math.round(r() * 110), sleepy = /sensor|temp/.test(n);
      var cells = buckets.map(function (t, j) {
        if (k === 0 && j % 4 === 1) return { t: t, v: null, off: R.bucket / 1000 * .8, state: "off", weak: false };
        if (sleepy && j === nB - 1 && k === 1) return { t: t, v: null, off: 0, state: "none", weak: false };
        var v = Math.max(20, Math.min(220, base + Math.round((r() - .5) * 30) - (k === 0 ? 20 : 0)));
        return { t: t, v: v, off: 0, state: band(true, v), weak: v < 50 };
      });
      var vs = cells.map(function (c) { return c.v; }).filter(function (v) { return v != null; });
      return { n: n, z: true, sleepy: sleepy, cells: cells, off: cells.reduce(function (a, c) { return a + c.off; }, 0), weak: cells.filter(function (c) { return c.weak; }).length, low: Math.min.apply(null, vs) };
    });
    devices.push({ n: "Hot tub gateway", z: false, sleepy: false, cells: buckets.map(function (t, j) { var v = -82 - Math.round(r() * 9); return j % 7 === 3 ? { t: t, v: null, off: 3600, state: "off", weak: false } : { t: t, v: v, off: 0, state: band(false, v), weak: v < -75 }; }), off: 3600 * 4, weak: 20, low: -91 });
    var pts = function (f) { var out = []; for (var t = start; t <= end; t += R.step * (range === "24h" ? 3 : 1)) out.push({ t: t, v: f(t) }); return out; };
    return { start: start, end: end, R: R, buckets: buckets, devices: devices,
      temp: pts(function (t) { return 42 + 8 * Math.sin(t / 3.6e6 / 4) + r() * 4; }),
      batteries: [["Kitchen leak sensor", 14, 12], ["Back door sensor", 64, 63], ["Front door sensor", 71, 71], ["Bathroom temp / humidity", 88, 87]].map(function (b) {
        return { n: b[0], now: b[2], first: b[1], low: b[2], pts: [{ t: start, v: b[1] }, { t: end, v: b[2] }] };
      }),
      disk: [{ t: start, v: 12 }, { t: start + R.ms * .5, v: 10 }, { t: end, v: 9 }],
      backups: [1, 2, 4, 5, 6].map(function (d) { return end - d * 86400e3 + 3 * 3600e3; }).filter(function (t) { return t > start; }) };
  }

  /* ---------- charts ---------- */
  // devices x time, coloured by the weakest reading in each slot; offline in red
  function heatmap(m) {
    var score = function (d) { return d.low == null ? 2 : d.z ? d.low / 255 : (d.low + 100) / 70; };
    var devs = m.devices.slice().sort(function (a, b) { return b.off - a.off || b.weak - a.weak || score(a) - score(b); });
    var SHOW = 8;
    var row = function (d) {
      var cells = el("div", { class: "hm-cells", css: { gridTemplateColumns: "repeat(" + d.cells.length + ", 1fr)" } }, d.cells.map(function (c) {
        var txt = function () {
          var span = when(c.t) + " to " + hhmm(c.t + m.R.bucket);
          if (c.state === "off") return d.n + ", " + span + ": offline for " + dur(c.off) + (c.v != null ? ", signal " + c.v + (d.z ? "" : " dBm") + " when it was on" : "");
          if (c.state === "none") return d.n + ", " + span + ": no reading (not offline: it hadn't sent one yet, e.g. after a restart)";
          return d.n + ", " + span + ": " + (d.z ? "link quality " : "") + c.v + (d.z ? "" : " dBm") + " (" + (c.state === "low" ? "weak" : c.state) + ")" + (c.dip != null && c.dip < c.v - 5 ? ", dipped to " + c.dip : "") + (c.off > 60 ? ", offline " + dur(c.off) : "");
        };
        return hover(el("span", { class: "hm-c hm-" + c.state }), txt);
      }));
      var sum = d.off > 0 ? "offline " + dur(d.off) : d.weak ? "weak " + dur(d.weak * m.R.bucket / 1000) : d.low != null ? "lowest " + d.low : "–";
      return el("div", { class: "hm-row" }, [
        el("span", { class: "hm-name", text: d.n + (d.z ? "" : " (Wi-Fi)") }),
        cells,
        el("span", { class: "hm-sum" + (d.off > 0 || d.weak ? " warn" : ""), text: sum })
      ]);
    };
    var box = el("div", { class: "hm" }, devs.slice(0, SHOW).map(row));
    var kids = [box, axis(m, true)];
    if (devs.length > SHOW) kids.push(el("details", { class: "dp-more" }, [el("summary", { text: "Show the other " + (devs.length - SHOW) }), el("div", { class: "hm" }, devs.slice(SHOW).map(row)), axis(m, true)]));
    kids.push(el("ul", { class: "dlegend" }, [["strong", "Strong"], ["fair", "Fair"], ["low", "Weak (Wi-Fi)"], ["weak", "Weak"], ["off", "Offline"], ["none", "No reading"]].map(function (x) {
      return el("li", null, [el("span", { class: "sw hm-" + x[0] }), x[1]]);
    })));
    var table = { head: ["Device", "Radio", "Offline", "Weak for", "Weakest"], rows: devs.map(function (d) { return [d.n, d.z ? "Zigbee" : "Wi-Fi", d.off ? dur(d.off) : "–", d.weak ? dur(d.weak * m.R.bucket / 1000) : "–", d.low == null ? "–" : d.low + (d.z ? "" : " dBm")]; }) };
    return { kids: kids, table: table };
  }
  function axis(m, withNames) {
    var ticks = [], R = m.R;
    if (R.ms > 86400e3) { var d0 = new Date(m.start); d0.setHours(24, 0, 0, 0); for (var t = d0.getTime(); t < m.end; t += 86400e3) ticks.push({ t: t, l: new Date(t).toLocaleDateString("en-GB", { weekday: "short" }) }); }
    else { var h0 = new Date(m.start); h0.setMinutes(0, 0, 0); h0 = h0.getTime() + 3600e3; for (var u = h0; u < m.end; u += 3600e3) if (new Date(u).getHours() % 6 === 0) ticks.push({ t: u, l: hhmm(u) }); }
    return el("div", { class: "hm-axis" + (withNames ? " named" : "") }, [el("div", { class: "hm-axis-in" }, ticks.map(function (x, i) {
      return el("span", { class: i % 2 ? "ev" : null, text: x.l, css: { left: ((x.t - m.start) / (m.end - m.start) * 100).toFixed(2) + "%" } });
    }))]);
  }
  // how many devices were weak or offline in each slot
  function countBars(m) {
    var n = m.buckets.length, cols = [];
    var maxN = 1;
    for (var i = 0; i < n; i++) {
      var off = m.devices.filter(function (d) { return d.cells[i].state === "off"; }), weak = m.devices.filter(function (d) { return d.cells[i].state !== "off" && d.cells[i].weak; });
      cols.push({ t: m.buckets[i], off: off, weak: weak });
      maxN = Math.max(maxN, off.length + weak.length);
    }
    var bars = el("div", { class: "cb", css: { gridTemplateColumns: "repeat(" + n + ", 1fr)" } }, cols.map(function (c) {
      var tot = c.off.length + c.weak.length;
      var col = el("span", { class: "cb-col" }, [
        el("span", { class: "cb-weak", css: { height: (c.weak.length / maxN * 100) + "%" } }),
        el("span", { class: "cb-off", css: { height: (c.off.length / maxN * 100) + "%" } })
      ]);
      return hover(col, when(c.t) + ": " + (tot ? (c.off.length ? plural(c.off.length, "device", "devices") + " offline (" + c.off.map(function (d) { return d.n; }).join(", ") + ")" : "") +
        (c.off.length && c.weak.length ? "; " : "") + (c.weak.length ? plural(c.weak.length, "weak device", "weak devices") + " (" + c.weak.map(function (d) { return d.n; }).join(", ") + ")" : "") : "everything fine"));
    }));
    return [el("div", { class: "cb-wrap" }, [el("span", { class: "cb-max", text: String(maxN) }), bars]), axis(m),
      el("ul", { class: "dlegend" }, [el("li", null, [el("span", { class: "sw hm-off" }), "Offline"]), el("li", null, [el("span", { class: "sw hm-weak" }), "Weak"])])];
  }
  // one line over time, with its limit as a dashed line
  function lineChart(m, pts, o) {
    if (pts.length < 2) return el("p", { class: "dnote", text: "Not enough readings in this time yet." });
    var W = 1000, Hh = 160, X = function (t) { return (t - m.start) / (m.end - m.start) * W; }, Y = function (v) { return Hh - (Math.max(o.min, Math.min(o.max, v)) - o.min) / (o.max - o.min) * Hh; };
    var d = pts.map(function (p, i) { return (i ? "L" : "M") + X(p.t).toFixed(1) + " " + Y(p.v).toFixed(1); }).join(" ");
    var s = svg("svg", { viewBox: "0 0 " + W + " " + Hh, preserveAspectRatio: "none", class: "lc-svg", "aria-hidden": "true" }, [
      svg("line", { x1: 0, x2: W, y1: Y(o.limit), y2: Y(o.limit), class: "lc-limit" }),
      svg("path", { d: d, class: "lc-line" })
    ]);
    var marker = el("span", { class: "lc-dot", hidden: "" });
    var plot = el("div", { class: "lc-plot" }, [s, marker, el("span", { class: "lc-limit-l", text: o.limitText, css: { top: (Y(o.limit) / Hh * 100).toFixed(1) + "%" } })]);
    var near = function (clientX) {
      var r = plot.getBoundingClientRect(), t = m.start + (clientX - r.left) / r.width * (m.end - m.start), best = pts[0];
      pts.forEach(function (p) { if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p; });
      marker.hidden = false; marker.style.left = (X(best.t) / W * 100) + "%"; marker.style.top = (Y(best.v) / Hh * 100) + "%";
      showTip(marker, when(best.t) + ": " + o.fmt(best.v));
    };
    plot.addEventListener("pointermove", function (e) { near(e.clientX); });
    plot.addEventListener("pointerdown", function (e) { near(e.clientX); });
    plot.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") { marker.hidden = true; hideTip(); } });
    plot.setAttribute("data-tip", "1");
    var yl = el("div", { class: "lc-y" }, [el("span", { text: o.fmt(o.max) }), el("span", { text: o.fmt(o.min) })]);
    var vs = pts.map(function (p) { return p.v; });
    return el("div", { class: "lc" }, [
      el("div", { class: "lc-body" }, [yl, plot]),
      axis(m),
      el("p", { class: "lc-note", text: "Now " + o.fmt(vs[vs.length - 1]) + " · highest " + o.fmt(Math.max.apply(null, vs)) + " · lowest " + o.fmt(Math.min.apply(null, vs)) })
    ]);
  }
  function batteryRows(m) {
    var list = m.batteries.slice().sort(function (a, b) { return a.now - b.now; }), SHOW = 6;
    var row = function (b) {
      var drop = b.first != null ? Math.round(b.first - b.now) : 0;
      return el("li", { class: "dp-row" }, [
        el("span", { class: "dp-name", text: b.n }),
        el("span", { class: "bt-track" }, [el("span", { class: "bt-bar " + (b.now < 20 ? "fill-warn" : "fill-seq"), css: { width: Math.max(2, b.now) + "%" } }), el("span", { class: "mlimit", css: { left: "20%" }, "aria-hidden": "true" })]),
        el("span", { class: "bt-val" + (b.now < 20 ? " warn" : ""), text: Math.round(b.now) + "%" + (drop >= 1 ? " ↓" + drop : "") })
      ]);
    };
    var kids = [el("ul", { class: "dp bt" }, list.slice(0, SHOW).map(row))];
    if (list.length > SHOW) kids.push(el("details", { class: "dp-more" }, [el("summary", { text: "Show the other " + (list.length - SHOW) }), el("ul", { class: "dp" }, list.slice(SHOW).map(row))]));
    kids.push(el("p", { class: "dnote", text: "↓ = points lost in the last " + m.R.label + ". Dashed line: low at 20%." }));
    return { kids: kids, table: { head: ["Device", "Now", "Start of range", "Lowest"], rows: list.map(function (b) { return [b.n, Math.round(b.now) + "%", b.first == null ? "–" : Math.round(b.first) + "%", Math.round(b.low) + "%"]; }) } };
  }
  function backupDays(m) {
    // whole days only (the first, part-covered day would look like a missed backup)
    var days = [], d0 = new Date(m.start); d0.setHours(24, 0, 0, 0);
    for (var t = d0.getTime(); t < m.end; t += 86400e3) {
      var hit = m.backups.filter(function (b) { return b >= t && b < t + 86400e3; });
      days.push({ t: t, hit: hit });
    }
    if (m.R.ms <= 86400e3) {
      var last = m.backups.length ? Math.max.apply(null, m.backups) : null;
      return [el("p", { class: "lc-note", text: last ? "Last backup " + when(last) + "." : "No backup recorded in the last 24 hours." })];
    }
    return [el("div", { class: "bk", css: { gridTemplateColumns: "repeat(" + days.length + ", 1fr)" } }, days.map(function (x) {
      var future = x.t > m.end;
      return hover(el("span", { class: "bk-day" + (x.hit.length ? " ok" : " miss") }, [el("span", { class: "bk-l", text: new Date(x.t).toLocaleDateString("en-GB", { weekday: "short" }) })]),
        day(x.t) + ": " + (x.hit.length ? "backup made at " + x.hit.map(hhmm).join(", ") : "no backup that day"));
    }))];
  }

  /* ---------- the card ---------- */
  function homes() {
    return S.homes().filter(function (h) { return !h.readOnly && h.check && (S.demo() || (H && H.address(h.check.name))); })
      .map(function (h) { return h.check.name; }).filter(function (n, i, a) { return a.indexOf(n) === i; }).sort();
  }
  var drawnKey = null;
  function card() {
    if (!S) return null;
    if (!root) root = el("section", { class: "dcard wide hist" });
    // the board redraws every minute; only rebuild when the choice changed, new data came, or a refresh is due
    var d = data[sel.home + "|" + sel.range];
    var k = sel.home + "|" + sel.range + "|" + (d ? d.at + (d.loading ? "L" : "") : "") + "|" + homes().join(",");
    if (k !== drawnKey || !root.firstChild || (d && !d.loading && Date.now() - d.at > REFRESH)) render();
    return root;
  }
  function sub(title, note, kids, table) {
    var k = [el("div", { class: "hsub-head" }, [el("h4", { class: "dh4", text: title }), note ? el("span", { class: "mlimit-key", text: note }) : null])].concat(kids);
    if (table && table.rows.length) {
      k.push(el("details", { class: "dtab" }, [el("summary", { text: "Show as a table" }), el("table", { class: "dtable" }, [
        el("thead", null, [el("tr", null, table.head.map(function (h) { return el("th", { scope: "col", text: h }); }))]),
        el("tbody", null, table.rows.map(function (r) { return el("tr", null, r.map(function (c) { return el("td", { text: String(c) }); })); }))
      ])]));
    }
    return el("div", { class: "hsub" }, k);
  }
  function render() {
    var list = homes();
    root.textContent = "";
    var head = el("div", { class: "dhead" }, [el("h3", { text: "History" }), el("p", { class: "dsub", text: "From the home's own hub: signal, offline devices, batteries, temperature, disk and backups" })]);
    root.appendChild(head);
    if (!list.length) {
      root.appendChild(el("p", { class: "dnote", text: "History comes from each home's own hub. Add a hub under Settings, One-tap updates, and sign in to it; its history shows here." }));
      return;
    }
    if (list.indexOf(sel.home) < 0) sel.home = list[0];
    var pick = el("div", { class: "hpick" }, [
      el("div", { class: "seg", role: "group", "aria-label": "Home" }, list.map(function (n) {
        return el("button", { type: "button", text: n, "aria-pressed": String(n === sel.home), onclick: function () { sel.home = n; save(); render(); } });
      })),
      el("div", { class: "seg", role: "group", "aria-label": "Time" }, Object.keys(RANGES).map(function (k) {
        return el("button", { type: "button", text: RANGES[k].label, "aria-pressed": String(k === sel.range), onclick: function () { sel.range = k; save(); render(); } });
      }))
    ]);
    root.appendChild(pick);
    var key = sel.home + "|" + sel.range, d = data[key], name = sel.home;
    if (!S.demo() && !H.signedIn(name)) {
      root.appendChild(el("div", { class: "hnote" }, [
        el("p", { class: "dnote", text: "Sign in to " + name + "'s hub on this device to see its history." }),
        el("button", { class: "btn quiet", type: "button", text: "Sign in to " + name, onclick: function () { H.signIn(name).catch(function () { /* the page shows the hub's own error */ }); } })
      ]));
      return;
    }
    if (!d || (!d.loading && Date.now() - d.at > REFRESH)) {
      data[key] = d = { loading: true, at: Date.now(), prev: d && d.model };
      (S.demo() ? Promise.resolve(demoModel(name, sel.range)) : fetchModel(name, sel.range)).then(function (mdl) {
        data[key] = { at: Date.now(), model: mdl }; if (sel.home + "|" + sel.range === key) render();
      }, function (e) {
        data[key] = { at: Date.now(), error: (e && e.message) || "failed", model: d.prev }; if (sel.home + "|" + sel.range === key) render();
      });
    }
    var m = d.model || d.prev;
    if (!m) { root.appendChild(el("div", { class: "hload" }, [el("p", { class: "dnote", text: "Reading " + name + "'s history…" })])); return; }
    if (d.error) root.appendChild(el("p", { class: "dnote warn", text: "Couldn't refresh from " + name + "'s hub (" + d.error + "). Showing the last copy." }));

    var hm = heatmap(m);
    root.appendChild(sub("Signal and offline devices", "each block: " + (m.R.bucket >= 6 * 3600e3 ? "6 hours" : "1 hour") + ", its weakest hour", hm.kids, hm.table));
    root.appendChild(sub("How many devices were weak or offline", null, countBars(m), null));
    var ht = m.temp;
    root.appendChild(sub("Hub temperature", null, [lineChart(m, ht, { min: 20, max: 90, limit: 75, limitText: "alert 75 °C", fmt: function (v) { return Math.round(v) + " °C"; } })],
      ht.length ? null : null));
    var bt = batteryRows(m);
    if (m.batteries.length) root.appendChild(sub("Batteries", null, bt.kids, bt.table));
    if (m.disk.length) root.appendChild(sub("Hub disk free", null, [lineChart(m, m.disk.concat([{ t: m.end, v: m.disk[m.disk.length - 1].v }]), { min: 0, max: 100, limit: 15, limitText: "low under 15%", fmt: function (v) { return Math.round(v) + "%"; } })], null));
    root.appendChild(sub("Backups", null, backupDays(m), null));
    root.appendChild(el("p", { class: "dnote", text: "Read from " + name + "'s hub at " + hhmm(d.at) + (S.demo() ? " (made-up demo data)" : "") + ". Refreshes every 15 minutes while open." }));
  }
  var render0 = render;
  render = function () { render0(); var d = data[sel.home + "|" + sel.range]; drawnKey = sel.home + "|" + sel.range + "|" + (d ? d.at + (d.loading ? "L" : "") : "") + "|" + homes().join(","); };

  window.BushbyHistory = {
    attach: function (hooks) { S = hooks; H = window.BushbyHubs; load(); },
    card: card
  };
})();
