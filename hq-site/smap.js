/* Huso HQ: signal map (v2.15, 16 Dec 2026, Matt: "I would like this on the HQ as well, live, for each home. A drop down
   though so it doesn't take up loads of room"). The weekly signal report's "who connects through whom" picture, read
   straight from the home's own hub when its fold is opened, and again with every refresh while it stays open. Read-only.
   Source: Home Assistant's zha/devices. For each device the hub keeps its neighbour table from its own network scan (every
   few hours); online/offline is current. Private to this page: never shown in customer apps or previews. */
(function () {
  "use strict";
  var STALE_MS = 50 * 1000, ROW = 34, STEP = 30, X0 = 26;
  var nets = {}, open = {}, busy = {}, hooks = null;

  function num(v) { var n = parseInt(v, 10); return n > 0 ? n : null; }
  function band(v) { return v === null ? "none" : v < 50 ? "weak" : v < 100 ? "fair" : "strong"; }

  /* zha/devices -> { roots: [...], lost: [...], counts }. Node: { n, v, off, hub, plug, kids } */
  function tree(list) {
    var by = {}, hub = null, nodes = [];
    list.forEach(function (d) {
      var isHub = d.active_coordinator || d.device_type === "Coordinator";
      if (isHub && hub) return;
      var node = { id: d.ieee, n: isHub ? "Hub" : d.user_given_name || d.name || d.ieee, v: null, off: !isHub && d.available === false,
        plug: d.device_type === "Router", hub: isHub, kids: [], up: null, d: d };
      by[d.ieee] = node;
      if (isHub) hub = node; else nodes.push(node);
    });
    if (!hub) return null;
    function rows(node) { return node.d.neighbors || []; }
    function join(node, up, v) { node.up = up; node.v = v; }
    var plugs = nodes.filter(function (x) { return x.plug; });
    var byNwk = {}; nodes.concat(hub).forEach(function (x) { byNwk[x.d.nwk] = x; });

    plugs.forEach(function (p) {
      // the plug's working route to the hub may go through another plug
      var r = (p.d.routes || []).filter(function (x) { return parseInt(x.dest_nwk, 16) === 0 && x.route_status === "Active"; })[0];
      var via = r ? byNwk[parseInt(r.next_hop, 16)] : null;
      if (!via || (!via.hub && !via.plug) || via === p) {
        var par = rows(p).filter(function (x) { return x.relationship === "Parent" && by[x.ieee]; })[0];
        via = par ? by[par.ieee] : rows(p).some(function (x) { return x.ieee === hub.id; }) ? hub : null;
      }
      if (!via) return;
      var row = rows(p).filter(function (x) { return x.ieee === via.id; })[0];
      join(p, via, (row && num(row.lqi)) || (via.hub ? num(p.d.lqi) : null));
    });
    // two plugs pointing at each other: hang the second one on the hub, so nothing drops out of the picture
    plugs.forEach(function (p) {
      for (var x = p, seen = {}; x && !x.hub; x = x.up) { if (seen[x.id]) { join(p, hub, num(p.d.lqi)); break; } seen[x.id] = true; }
    });

    nodes.filter(function (x) { return !x.plug; }).forEach(function (e) {
      var best = null;
      plugs.forEach(function (p) {
        rows(p).forEach(function (x) {
          if (x.ieee !== e.id || x.relationship !== "Child") return;
          if (!best || (num(x.lqi) || 0) > (best.v || 0)) best = { up: p, v: num(x.lqi) };
        });
      });
      if (best) { join(e, best.up, best.v); return; }
      // The hub's own list comes with its addresses shifted by two bytes and no usable link number, and it keeps old
      // entries. So it only counts for a device no plug lists, with the device's own last reading.
      var tail = e.id.slice(6);
      if (rows(hub).some(function (x) { return x.relationship === "Child" && (x.ieee === e.id || x.ieee.slice(0, 17) === tail); })) join(e, hub, num(e.d.lqi));
    });

    var lost = [];
    nodes.forEach(function (x) { if (x.up) x.up.kids.push(x); else lost.push(x); });
    var order = function (a, b) { return (a.plug - b.plug) || ((a.v === null ? 999 : a.v) - (b.v === null ? 999 : b.v)) || a.n.localeCompare(b.n); };
    nodes.concat(hub).forEach(function (x) { x.kids.sort(order); });
    return { hub: hub, lost: lost.sort(order), total: nodes.length, plugs: plugs.length,
      weak: nodes.filter(function (x) { return !x.off && x.up && x.v !== null && x.v < 50; }).length,
      off: nodes.filter(function (x) { return x.off; }).length };
  }

  function svg(tag, attrs) {
    var n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }

  function draw(t) {
    var el = hooks.el, rows = [], deepest = 0;
    (function walk(node, depth) {
      node.kids.forEach(function (k) { k.depth = depth; k.row = rows.length; rows.push(k); deepest = Math.max(deepest, depth); walk(k, depth + 1); });
    })(t.hub, 1);
    if (!rows.length) return null;
    var h = rows.length * ROW, w = X0 + deepest * STEP + 8;
    var at = function (node) { return node.hub ? [X0, h / 2] : [X0 + node.depth * STEP, node.row * ROW + ROW / 2]; };
    var pic = svg("svg", { class: "smap-lines", width: w, height: h, viewBox: "0 0 " + w + " " + h, "aria-hidden": "true" });
    // strong first, weak last, so a weak line is never hidden under a good one
    rows.slice().sort(function (a, b) { return (b.v === null ? 999 : b.v) - (a.v === null ? 999 : a.v); }).forEach(function (k) {
      var a = at(k.up), b = at(k), m = (a[0] + b[0]) / 2;
      pic.appendChild(svg("path", { class: "smap-l " + (k.off ? "gone" : band(k.v)), d: "M" + a[0] + " " + a[1] + "C" + m + " " + a[1] + " " + m + " " + b[1] + " " + b[0] + " " + b[1] }));
    });
    [t.hub].concat(rows).forEach(function (k) {
      var p = at(k);
      pic.appendChild(svg("circle", { class: "smap-d" + (k.off ? " gone" : ""), cx: p[0], cy: p[1], r: k.hub ? 6 : k.plug ? 5.5 : 4 }));
    });
    var word = { weak: "weak", fair: "fair", strong: "strong", none: "no reading" };
    var ul = el("ul", { class: "smap-rows" }, rows.map(function (k) {
      var li = el("li", { class: k.plug ? "plug" : null }, [
        el("span", { class: "smap-v " + (k.off ? "gone" : band(k.v)), text: k.off ? "off" : k.v === null ? "–" : String(k.v) }),
        el("span", { class: "smap-n" }, [k.n,
          el("span", { class: "sr-only", text: ", " + (k.off ? "offline" : word[band(k.v)]) + ", through " + (k.up.hub ? "the hub" : k.up.n) })])
      ]);
      li.style.paddingLeft = (X0 + k.depth * STEP + 13) + "px";
      return li;
    }));
    var hub = el("span", { class: "smap-hub", "aria-hidden": "true", text: "Hub" });
    hub.style.top = (h / 2 - 27) + "px";
    var box = el("div", { class: "smap-pic" }, [pic, hub, ul]);
    return box;
  }

  function words(t) {
    var n = function (x, one, many) { return x + " " + (x === 1 ? one : many); };
    return [t.weak ? n(t.weak, "weak link", "weak links") : "no weak links", t.off ? t.off + " offline" : ""].filter(Boolean).join(" · ");
  }

  function fill(name, body, note) {
    var el = hooks.el, H = window.BushbyHubs, s = nets[name];
    body.textContent = "";
    note.textContent = s && s.tree ? words(s.tree) : "";
    var say = function (t) { body.appendChild(el("p", { class: "muted-note", text: t })); };
    var btn = function (t, go) { body.appendChild(el("button", { class: "btn quiet smap-btn", type: "button", text: t, onclick: go })); };
    if (!hooks.demo() && (!H || !H.address(name) || !H.signedIn(name))) {
      say("The map is read from the hub itself, so this device has to be signed in to it.");
      btn("Sign in to " + name, function () {
        if (!H || !H.address(name)) { hooks.openSettings(name); return; }
        H.signIn(name).catch(function () { hooks.openSettings(name); });
      });
      return;
    }
    if (!s) { say("Reading " + name + "'s Zigbee network…"); wifi(name, body); return; }
    if (s.error) {
      say(s.error === "no zha" ? "This hub has no Zigbee network to show."
        : s.error === "not allowed" ? "The sign-in on this device isn't allowed to read the Zigbee network. It needs an administrator login on the hub."
        : "Couldn't read " + name + "'s hub (" + s.error + ")." + (s.tree ? " This is the map from " + hooks.clock(s.at) + "." : ""));
      if (s.error !== "no zha") btn("Try again", function () { read(name, true); });
    }
    if (!s.tree) { wifi(name, body); return; }
    var pic = draw(s.tree);
    if (pic) body.appendChild(pic); else if (!s.tree.lost.length) say("No Zigbee devices on this hub yet.");
    if (pic) body.appendChild(el("ul", { class: "smap-key", "aria-label": "Line colours" }, [["weak", "Weak, under 50"], ["fair", "Fair, 50–99"], ["strong", "Strong, 100+"]].map(function (k) {
      return el("li", null, [el("span", { class: "smap-sw " + k[0] }), k[1]]);
    })));
    var off = s.tree.lost.filter(function (x) { return x.off; }), on = s.tree.lost.filter(function (x) { return !x.off; });
    var names = function (l) { return l.map(function (x) { return x.n; }).join(", "); };
    if (off.length) say("Offline, with no link to show: " + names(off) + ".");
    if (on.length) say("Online, but the hub's last scan didn't show what it connects through: " + names(on) + ".");
    wifi(name, body);
    if (pic) say("Read from the hub at " + hooks.clock(s.at) + ". The hub re-scans who connects through whom, and the link numbers, every few hours.");
  }

  // Wi-Fi devices (v2.16, Matt: "I dont see the hot tub"): they aren't on the Zigbee network, they talk straight to the
  // home's router. From the hub's 15-minute report, with the board's own Wi-Fi bands.
  function wifi(name, body) {
    var el = hooks.el, list = hooks.wifi(name);
    if (!list.length) return;
    body.appendChild(el("div", { class: "smap-wifi" }, [
      el("p", { class: "smap-wh", text: "On Wi-Fi, straight to the router" }),
      el("ul", { class: "smap-wl" }, list.map(function (d) {
        var b = d.v === null ? "gone" : d.v < -75 ? "weak" : d.v < -67 ? "fair" : "strong";
        return el("li", null, [el("span", { class: "smap-sw " + b }), el("span", { class: "smap-wn", text: /balboa|gs5xx/i.test(d.n) ? "Hot tub (gateway)" : d.n }),
          el("span", { class: "smap-v " + b, text: d.wait ? "no reading yet" : d.v === null ? "off" : String(d.v).replace("-", "−") + " dBm" + (b === "weak" ? ", weak" : "") })]);
      }))
    ]));
  }

  // Redraw wherever this home's fold is on the page now (the board is rebuilt on every refresh).
  function redraw(name) {
    document.querySelectorAll("details.smap").forEach(function (d) {
      if (d.getAttribute("data-home") === name) fill(name, d.querySelector(".smap-body"), d.querySelector(".smap-note"));
    });
  }

  function read(name, force) {
    var H = window.BushbyHubs, s = nets[name];
    if (busy[name] || (!force && s && Date.now() - s.tried < STALE_MS)) return;
    if (!hooks.demo() && (!H || !H.address(name) || !H.signedIn(name))) return;
    busy[name] = true;
    (hooks.demo() ? Promise.resolve(demo()) : H.zigbee(name)).then(function (list) {
      var t = tree(list || []);
      nets[name] = t ? { at: Date.now(), tried: Date.now(), tree: t } : { tried: Date.now(), error: "no zha" };
    }).catch(function (e) {
      var m = (e && e.message) || "no answer", old = nets[name] || {};
      nets[name] = { at: old.at, tried: Date.now(), tree: old.tree, error: m };
    }).then(function () { busy[name] = false; redraw(name); });
  }

  function fold(h) {
    var el = hooks.el, name = h.check.name;
    var note = el("span", { class: "smap-note" }), body = el("div", { class: "smap-body" });
    var d = el("details", { class: "smap", "data-home": name }, [
      el("summary", null, [el("span", { class: "smap-t", text: "Signal map" }), note, hooks.chev()]), body]);
    if (open[name]) d.open = true;
    fill(name, body, note);
    if (open[name]) read(name);
    d.addEventListener("toggle", function () {
      if (d.open === !!open[name]) return;
      if (d.open) { open[name] = true; read(name); } else delete open[name];
    });
    return d;
  }

  // made-up network for ?demo
  function demo() {
    var id = function (i) { return "02:00:00:00:00:00:00:" + ("0" + i.toString(16)).slice(-2); };
    var out = [{ ieee: id(0), nwk: 0, device_type: "Coordinator", active_coordinator: true, available: true, neighbors: [] }];
    var i = 0;
    var plug = function (n, v, kids) {
      var p = { ieee: id(++i), nwk: i, device_type: "Router", name: n, available: true, lqi: v, neighbors: [{ ieee: id(0), relationship: "Parent", lqi: String(v) }] };
      out.push(p);
      kids.forEach(function (k) {
        out.push({ ieee: id(++i), nwk: i, device_type: "EndDevice", name: k[0], available: k[1] !== null, lqi: k[1], neighbors: [] });
        p.neighbors.push({ ieee: id(i), relationship: "Child", lqi: String(k[1] || 0) });
      });
    };
    plug("Hall plug", 112, [["Front door sensor", 148], ["Hall radiator", 96], ["Kitchen leak sensor", 38]]);
    plug("Landing plug", 64, [["Bedroom 1 radiator", 121], ["Bathroom leak sensor", null]]);
    return out;
  }

  window.HQSignalMap = { attach: function (hk) { hooks = hk; }, fold: fold, tree: tree };
})();
