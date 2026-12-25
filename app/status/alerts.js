/* Huso HQ: outage alerts on this phone (23 Dec 2026, Matt: "I should get an alert through that HQ straight away when
   there's an outage"). Key icon > Outage alerts. The hq-alerts service checks each home once a minute. It takes the
   Ask HQ password already kept on this device. */
(function () {
  "use strict";
  var URL_A = "https://hq-alerts.husohost.co.uk", PASS = "bushby-status:ask", ON = "bushby-status:alerts";
  var D = null, key = null, st = null, busy = "", err = "", okText = "", wantPass = false, drawn = 0;
  function get(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function put(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  var can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  // Opening HQ makes the phone fetch the newest alert code at once (2.34)
  if (can) navigator.serviceWorker.getRegistration("/app/status/").then(function (r) { if (r) r.update(); }).catch(function () { /* next time */ });
  function sub() { return can ? navigator.serviceWorker.getRegistration("/app/status/").then(function (r) { return r ? r.pushManager.getSubscription() : null; }) : Promise.resolve(null); }
  function call(path, body) {
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 20000);
    return fetch(URL_A + path, { method: "POST", signal: ctl.signal, referrerPolicy: "no-referrer", headers: { "content-type": "application/json", authorization: "Bearer " + get(PASS) }, body: JSON.stringify(body || {}) })
      .then(function (r) { clearTimeout(t); return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "busy"); return j; }); }, function () { clearTimeout(t); throw new Error("net"); });
  }
  var WHY = { net: "Couldn't reach the alert service. Check the connection and try again.", passcode: "That password wasn't accepted. Type the Ask HQ password.", wait: "Too many wrong passwords. Try again in 15 minutes.",
    setup: "The alert service has no password yet. Add it in Cloudflare first.", push: "The phone's alert service refused the test. Turn alerts off and on again.", full: "Ten phones already get alerts. Turn one off first.",
    blocked: "Notifications are blocked for HQ. Allow them in the phone's settings, then try again.", phone: "This browser's alert service isn't supported. Use HQ from the Home Screen." };
  function say(e) { return WHY[e.message] || "That didn't work. Try again in a minute."; }
  function known() { return D.homes().map(function (n) { return { name: n, url: D.address(n) }; }); }
  function hosted(u) { return /^https:\/\/(huso|bsh)-[a-z0-9]+\.(husohost|husohome|bushbysmarthomes)\.co\.uk$/i.test(u || ""); }
  function raw(s) { var b = atob(s.replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, function (c) { return c.charCodeAt(0); }); }
  function ids(s) { var j = s.toJSON(); return { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }; }
  function getKey() { return key ? Promise.resolve(key) : fetch(URL_A + "/key", { referrerPolicy: "no-referrer" }).then(function (r) { if (!r.ok) throw new Error("busy"); return r.json(); }, function () { throw new Error("net"); }).then(function (j) { return (key = j.key); }); }
  function subscribe() {
    return getKey().then(function () { return navigator.serviceWorker.register("sw.js", { scope: "/app/status/" }); }).then(function () { return navigator.serviceWorker.ready; })
      .then(function (r) { return r.pushManager.getSubscription().then(function (s) { return s || r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw(key) }); }); });
  }
  function run(name, job) {
    busy = name; err = okText = ""; draw();
    return job().then(function (j) { if (j && j.homes) st = j; }, function (e) {
      if (e.message === "passcode") { wantPass = true; if (!get(PASS)) return; }
      err = say(e);
    }).then(function () { busy = ""; draw(); });
  }
  function turnOn() {
    // The question must come straight from the tap: iPhones refuse it later
    var asked = Notification.requestPermission();
    run("on", function () {
      return asked.then(function (p) { if (p !== "granted") throw new Error("blocked"); return subscribe(); })
        .then(function (s) { return call("/on", ids(s)); })
        .then(function () { return call("/homes", { watch: known().filter(function (h) { return hosted(h.url); }) }); })
        .then(function () { put(ON, "1"); return sub(); }).then(function (s) { return call("/test", { endpoint: s.endpoint }); })
        .then(function (j) { okText = "On. A test alert is on its way to this phone."; return j; });
    });
  }
  function turnOff() { run("off", function () { return sub().then(function (s) { return call("/off", { endpoint: s ? s.endpoint : "" }).then(function (j) { put(ON, ""); return s ? s.unsubscribe().then(function () { return j; }) : j; }); }); }); }
  function test() { run("test", function () { return sub().then(function (s) { return call("/test", { endpoint: s ? s.endpoint : "" }); }).then(function (j) { okText = "Test sent."; return j; }); }); }
  function homes(body) { run("homes", function () { return sub().then(function (s) { body.endpoint = s ? s.endpoint : ""; return call("/homes", body); }); }); }
  // Opened settings, or opened HQ with alerts on: what does the service say? A phone that got a new alert address joins again by itself.
  function load() {
    if (!can || !get(PASS)) return Promise.resolve();
    getKey().catch(function () {});
    return sub().then(function (s) {
      return call("/status", { endpoint: s ? s.endpoint : "" }).then(function (j) {
        if (j.on || !get(ON) || Notification.permission !== "granted") return j;
        return subscribe().then(function (n) { return call("/on", ids(n)); });
      });
    }).then(function (j) { st = j; wantPass = false; err = ""; }, function (e) { st = null; if (e.message === "passcode") wantPass = true; else err = say(e); }).then(draw);
  }
  function btn(text, cls, go, off) { return D.el("button", { class: "btn " + cls, type: "button", text: text, disabled: !!busy || !!off, onclick: go }); }
  function state(h) {
    if (h.last === "up") return "Answering";
    if (h.last === "unsure") return "Can't tell: something else answered at its address";
    if (h.last) return "Not answering since " + D.clock(h.since);
    return "First check within a minute";
  }
  function draw() {
    var box = document.getElementById("alerts"), el = D.el; if (!box) return;
    box.textContent = ""; drawn++;
    box.appendChild(el("h3", { text: "Outage alerts" }));
    var hint = "HQ checks each home every minute and alerts this phone when one goes offline: after about 3 minutes if the hub can't be reached at all, or 10 if it's only restarting. You also hear when it's back. Let HQ through Do Not Disturb so a night alert isn't silent.";
    box.appendChild(el("p", { class: "hint", text: hint }));
    if (!can) { box.appendChild(el("p", { class: "hint", text: "This browser can't get alerts. On an iPhone, open HQ from its Home Screen icon." })); return; }
    if (!get(PASS) || wantPass) {
      var i = el("input", { type: "password", maxlength: "200", autocomplete: "current-password", autocapitalize: "off", spellcheck: "false" });
      var save = function () { var v = i.value.trim(); if (!v) return i.focus(); put(PASS, v); wantPass = false; run("load", function () { return call("/status", {}); }); };
      i.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); save(); } });
      box.appendChild(el("label", { class: "field" }, [el("span", { text: "Ask HQ password" }), i]));
      if (err) box.appendChild(el("p", { class: "form-error", role: "alert", text: err }));
      box.appendChild(el("div", { class: "hub-btns" }, [btn(busy ? "Checking…" : "Save", "primary", save)]));
      return;
    }
    if (st && st.on) {
      if (st.ran && Date.now() - st.ran > 5 * 60e3) box.appendChild(el("p", { class: "form-error", role: "alert", text: "The checks stopped at " + D.clock(st.ran) + ". Only the Healthchecks email is watching until they start again." }));
      var ul = el("ul", { class: "keys" }), seen = {};
      st.homes.forEach(function (h) { seen[h.name] = h;
        ul.appendChild(el("li", null, [el("div", null, [document.createTextNode(h.name), el("small", { text: state(h) })]), btn("Stop", "quiet", function () { homes({ stop: [h.name] }); })])); });
      known().forEach(function (h) { var w = seen[h.name], moved = w && hosted(h.url) && w.url !== h.url; if (w && !moved) return;
        ul.appendChild(el("li", null, [el("div", null, [document.createTextNode(h.name), el("small", { text: moved ? "Has a new address" : hosted(h.url) ? "Not watched" : "Not watched: add its home code below first" })]),
          hosted(h.url) ? btn("Watch", "quiet", function () { homes({ watch: [h] }); }) : null])); });
      box.appendChild(ul);
    }
    if (st && st.on && !st.homes.length) box.appendChild(el("p", { class: "form-error", role: "alert", text: "No home is watched yet, so you won't get any alerts. Press Watch beside a home." }));
    if (err) box.appendChild(el("p", { class: "form-error", role: "alert", text: err }));
    if (okText) box.appendChild(el("p", { class: "hint", role: "status", text: okText }));
    box.appendChild(el("div", { class: "hub-btns" }, st && st.on
      ? [btn(busy === "test" ? "Sending…" : "Send a test", "", test), btn(busy === "off" ? "Turning off…" : "Turn off on this phone", "quiet danger", turnOff)]
      : [btn(busy === "on" ? "Turning on…" : "Turn on for this phone", "primary", turnOn)]));
  }
  window.HQAlerts = { attach: function (d) { D = d; if (get(ON)) load(); }, open: function () { okText = ""; draw(); load(); } };
})();
