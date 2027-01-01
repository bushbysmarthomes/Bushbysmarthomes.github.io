/* Huso HQ: what Ask HQ knows about each Zigbee device, and the one fix it tries by itself (2.38, 1 Jan 2027).
   Matt: "This needs to know this" (signal and battery before a sensor dropped), "it needs to give solutions" and
   "it should try and fix it without me asking".
   Reading: the home's own hub keeps hourly signal and battery for good, and exact on/off times for about 10 days.
   Fixing: the hub lets devices reconnect for 4 minutes (Home Assistant's zha.permit), then HQ looks whether each one came back.
   Never while guests are staying, never when most devices are down (that's the radio, not the sensor), once per half hour a home.
   Nothing is removed, renamed, restarted or switched. */
(function () {
  "use strict";
  var DAY = 864e5, KEEP = 5 * 60e3, OPEN_S = 240, AGAIN = 30 * 60e3, POLL = 15e3;
  var got = {}, fixes = {}, onChange = function () {};

  var TPL = "{% set z = namespace(l=[]) %}{% for d in integration_entities('zha') | map('device_id') | reject('none') | unique %}{% set en = device_entities(d) %}" +
    "{% set q = en | select('match', 'sensor\\\\..*_lqi$') | list %}{% set b = en | select('match', 'sensor\\\\..*_battery$') | list %}" +
    "{% if (q or b) and 'status_board_ignore' not in labels(d) %}{% set st = en | map('states') | list %}" +
    "{% set z.l = z.l + [{'n': device_attr(d, 'name_by_user') or device_attr(d, 'name'), 'r': area_name(d), 'q': q[0] if q else none, 'qs': states(q[0]) if q else none," +
    " 'b': b[0] if b else none, 'bs': states(b[0]) if b else none, 'off': 'unavailable' in st and st | reject('in', ['unavailable', 'unknown']) | list | count == 0}] %}{% endif %}{% endfor %}" +
    "{{ {'z': z.l, 'guests': is_state('input_boolean.guests_staying', 'on')} | to_json }}";

  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : null; }
  function ms(x) { return typeof x === "number" ? (x < 1e12 ? x * 1000 : x) : Date.parse(x); }
  function at(t) { return new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(/,/g, ""); }
  function dur(t) { var m = Math.round(t / 60e3); return m < 60 ? m + " min" : m < 2880 ? Math.round(m / 6) / 10 + " h" : Math.round(m / 1440) + " days"; }
  function avg(a) { return a.length ? Math.round(a.reduce(function (s, x) { return s + x; }, 0) / a.length) : null; }
  function gone(s) { return s === "unavailable"; }
  function rows(stats, id) { return ((id && stats && stats[id]) || []).map(function (r) { return { t: ms(r.start), lo: r.min, hi: r.max, v: r.mean }; }).filter(function (r) { return r.v != null && !isNaN(r.t); }); }

  // times it was unavailable for 5 minutes or more (shorter ones are the hub restarting); the last may still be going
  function spells(list, now) {
    var out = [], from = null;
    list.forEach(function (x) {
      if (gone(x.s)) { if (from === null) from = x.t; }
      else if (x.s !== "unknown" && x.s !== "" && x.s != null && from !== null) { if (x.t - from >= 300e3) out.push({ a: from, b: x.t }); from = null; }
    });
    if (from !== null) out.push({ a: from, b: null, n: now - from });
    return out;
  }
  function line(d, day, hour, hist, now) {
    var q = rows(day, d.q), b = rows(day, d.b), h = rows(hour, d.q), raw = hist[d.b || d.q] || [], sp = spells(raw, now), L = [];
    var batNow = num(d.bs), batLast = b.length ? b[b.length - 1] : null, first = b.length ? b[0] : null;
    var past = sp.filter(function (x) { return x.b !== null; });
    if (!d.off) {
      var wk = q.filter(function (r) { return r.t > now - 8 * DAY; });
      L.push("online");
      if (d.q) L.push("signal " + (num(d.qs) === null ? "no reading yet" : num(d.qs) + " now") + (wk.length ? ", 7-day average " + avg(wk.map(function (r) { return r.v; })) : ""));
      if (d.b) L.push("battery " + (batNow === null ? "no reading yet" + (batLast ? ", last " + Math.round(batLast.v) + "%" : "") : Math.round(batNow) + "%") + (first && batLast && first !== batLast ? ", was " + Math.round(first.v) + "% on " + at(first.t).slice(0, -6) : ""));
    } else {
      var cur = sp.filter(function (x) { return x.b === null; })[0], start = cur ? cur.a : null, seen = raw.some(function (x) { return !gone(x.s) && x.s !== "unknown"; });
      L.push("OFFLINE " + (start && seen ? "since " + at(start) + " (" + dur(now - start) + ")" : h.length ? "since about " + at(h[h.length - 1].t + 36e5) : "for longer than the hub's history goes back"));
      if (h.length) {
        var i = h.length - 1, last = h[i]; // the hub repeats the last number until it gives up on a device, so find where it stopped changing
        while (i > 0 && h[i].lo === h[i].hi && h[i].v === last.v) i--;
        var stuck = h.length - 1 - i, end = stuck >= 2 ? h[i].t + 36e5 : last.t + 36e5;
        L.push("last signal " + Math.round(last.v));
        if (stuck >= 2) L.push("that number last changed between " + at(h[i].t) + " and " + at(h[i].t + 36e5).slice(-5) + ", so it may have gone quiet then; the hub only marks it offline hours later");
        var d1 = h.filter(function (r) { return r.t < end && r.t >= end - DAY; }), d7 = h.filter(function (r) { return r.t < end - DAY && r.t >= end - 8 * DAY; });
        if (d1.length) L.push("signal in its last 24 h: average " + avg(d1.map(function (r) { return r.v; })) + ", hourly " + d1.slice(-12).map(function (r) { return Math.round(r.v); }).join(" ") + ", lowest moment " + Math.round(Math.min.apply(null, d1.map(function (r) { return r.lo; }))));
        if (d7.length) L.push("week before that: average " + avg(d7.map(function (r) { return r.v; })));
      } else L.push(d.q ? "the hub has no signal history for it" : "signal logging is off for it");
      if (d.b) L.push(batLast ? "last battery " + Math.round(batLast.v) + "%" + (first !== batLast ? " (" + Math.round(first.v) + "% on " + at(first.t).slice(0, -6) + ")" : "") : "no battery history");
      else L.push("mains powered");
    }
    if (past.length) L.push("earlier dropouts, 10 days: " + past.length + " (" + past.slice(-4).map(function (x) { return at(x.a) + " for " + dur(x.b - x.a); }).join("; ") + ")");
    else if (raw.length) L.push(d.off ? "no earlier dropouts in 10 days" : "no dropouts in 10 days");
    return d.n + (d.r && d.n.toLowerCase().indexOf(d.r.toLowerCase()) < 0 ? " [" + d.r + "]" : "") + ": " + L.join("; ");
  }

  function read(H, home) {
    var now = Date.now(), iso = function (d) { return new Date(now - d * DAY).toISOString(); };
    return H.template(home, TPL).then(function (t) {
      var j = JSON.parse(t), off = j.z.filter(function (d) { return d.off; });
      var all = [], hr = [], hi = [];
      j.z.forEach(function (d) { if (d.q) all.push(d.q); if (d.b) { all.push(d.b); hi.push(d.b); } });
      off.slice(0, 8).forEach(function (d) { if (d.q) hr.push(d.q); if (!d.b && d.q) hi.push(d.q); });
      var none = function () { return null; };
      return Promise.all([all.length ? H.statistics(home, all, iso(30), "day").catch(none) : {}, hr.length ? H.statistics(home, hr, iso(30), "hour").catch(none) : {}, H.historyOf(home, hi, iso(10)).catch(none)]).then(function (r) {
        var hist = {};
        (r[2] || []).forEach(function (l) { if (l && l.length) hist[l[0].entity_id] = l.map(function (x) { return { t: ms(x.last_changed || x.last_updated), s: x.state }; }); });
        var mk = function (d) { return line(d, r[0], r[1], hist, now); };
        return { at: now, guests: j.guests, total: j.z.length, off: off, missing: !r[0] || !r[1] || !r[2], offline: off.map(mk), online: j.z.filter(function (d) { return !d.off; }).map(mk) };
      });
    });
  }
  function load(home, force) {
    var H = window.BushbyHubs, g = got[home];
    if (!H || !H.address(home) || !H.signedIn(home)) { got[home] = { error: "signed out" }; return Promise.resolve(got[home]); }
    if (!force && g && g.at && Date.now() - g.at < KEEP) return Promise.resolve(g);
    var timer, late = new Promise(function (ok, no) { timer = setTimeout(function () { no(new Error("no answer in 20 s")); }, 20000); });
    return Promise.race([read(H, home), late]).then(function (m) { clearTimeout(timer); return (got[home] = m); },
      function (e) { clearTimeout(timer); return (got[home] = { error: (e && e.message) || "no answer" }); });
  }

  /* ---------- the fix ---------- */
  function names(l) { return l.length < 2 ? l.join("") : l.slice(0, -1).join(", ") + " and " + l[l.length - 1]; }
  function fix(home, force) {
    var H = window.BushbyHubs, g = got[home], f = fixes[home], now = Date.now();
    if (!g || g.error || !g.off.length) return null;
    if (f && f.state === "trying") return f;
    var want = g.off.map(function (d) { return d.n; });
    var fresh = f && f.at && now - f.at < AGAIN && want.every(function (n) { return f.names.indexOf(n) >= 0; });
    if (fresh && !force) return f;
    f = fixes[home] = { home: home, names: want, battery: g.off.some(function (d) { return d.b; }), mains: g.off.some(function (d) { return !d.b; }), back: [], left: want, state: "trying" };
    if (g.guests) { f.state = "guests"; return f; }
    if (g.off.length > 3 && g.off.length > g.total / 2) { f.state = "radio"; return f; }
    f.at = now; f.until = now + OPEN_S * 1000;
    f.started = H.rejoin(home, OPEN_S).then(function () { watch(f); }, function (e) { f.state = "failed"; f.why = (e && e.message) || "no answer"; onChange(); });
    return f;
  }
  function watch(f) {
    setTimeout(function () {
      window.BushbyHubs.template(f.home, TPL).then(function (t) {
        var still = JSON.parse(t).z.filter(function (d) { return d.off; }).map(function (d) { return d.n; });
        f.back = f.names.filter(function (n) { return still.indexOf(n) < 0; }); f.left = f.names.filter(function (n) { return still.indexOf(n) >= 0; });
        f.checked = Date.now();
      }, function () { /* looked at again in 15 s */ }).then(function () {
        if (!f.left.length) { f.state = "back"; delete got[f.home]; }
        else if (Date.now() > f.until + 20e3) { f.state = f.checked && f.checked > f.until ? "left" : "unsure"; delete got[f.home]; }
        else watch(f);
        onChange();
      });
    }, POLL);
  }
  function told(f) { // what Claude is told HQ has done
    if (!f) return undefined;
    if (f.state === "trying") return "HQ has just let devices reconnect to the hub for 4 minutes, by itself, for " + names(f.left) + ". Not known yet if it worked; the card under this answer shows the result.";
    if (f.state === "back") return "HQ tried a reconnect at " + at(f.at) + " and it worked: " + names(f.back) + " came back.";
    if (f.state === "left") return "HQ let devices reconnect for 4 minutes at " + at(f.at) + ". " + (f.back.length ? names(f.back) + " came back. " : "") + names(f.left) + " didn't, so someone has to touch it at the home.";
    if (f.state === "guests") return "HQ did not try a reconnect because guests are staying.";
    if (f.state === "radio") return "HQ did not try a reconnect: most Zigbee devices are offline together, which points at the hub's Zigbee stick, not at the devices.";
    return "HQ tried to start a reconnect but couldn't confirm it" + (f.why ? ": " + f.why : "") + ".";
  }
  function says(f) { // what the card says
    var it = f.left.length === 1;
    var hand = (f.battery ? "At the home: take " + (it ? "its battery" : "each sensor's battery") + " out for 10 seconds and put it back, or fit a new one. Keep it close to the hub until it shows online." : "") +
      (f.mains ? (f.battery ? " " : "") + "For a plug, check it's in the socket and the socket is on." : "");
    if (f.state === "trying") return { t: "Trying to get " + names(f.left) + " back. The hub is letting devices reconnect until " + at(f.until).slice(-5) + "." + (f.back.length ? " Back already: " + names(f.back) + "." : ""), p: "If anyone is there, now is the best time. " + hand };
    if (f.state === "back") return { ok: true, t: names(f.back) + (f.back.length === 1 ? " is" : " are") + " back online." };
    if (f.state === "left") return { t: (f.back.length ? names(f.back) + (f.back.length === 1 ? " is" : " are") + " back. " : "") + names(f.left) + " didn't come back by " + (it ? "itself" : "themselves") + ".", p: hand, again: true };
    if (f.state === "guests") return { t: "Not tried: guests are staying, so HQ leaves the Zigbee network closed.", p: hand };
    if (f.state === "radio") return { t: "Not tried: most devices are offline together, so it's the hub's Zigbee stick, not the sensors.", p: "At the home: check the stick is pushed fully into the hub, then restart the hub." };
    if (f.state === "unsure") return { t: "Tried, but the hub stopped answering before HQ could see if it worked.", again: true };
    return { t: "Couldn't start the reconnect: " + f.why + ".", p: hand, again: true };
  }

  window.HQDevices = {
    attach: function (change) { onChange = change; }, load: load, fix: fix, says: says,
    forget: function () { got = {}; },
    tell: function (home, short) { // goes into the report Claude gets
      var g = got[home];
      if (!g) return undefined;
      if (g.error) return g.error === "signed out" ? "HQ isn't signed in to this hub on this device, so it can't read device history. The owner signs in under the key icon, One-tap updates." : "HQ couldn't read the device history just now (" + g.error + ").";
      if (Date.now() - g.at > 2 * KEEP) return undefined;
      return { read_at: at(g.at), scale: "Zigbee signal: under 25 weak, 25-49 fair, 50 and over good", incomplete: g.missing || undefined, offline: g.offline, online: short ? g.online.length + " devices, left out for length" : g.online, hq_fix: told(fixes[home]) };
    }
  };
})();
