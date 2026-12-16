/* Huso HQ: the lock (16 Dec 2026, Matt: face or fingerprint login for Huso HQ).
   Cloudflare Access stands in front of this page and asks for a passkey, which uses the phone's own face or fingerprint check.
   Cloudflare only guards loading the page, so this file does the rest: when the sign-in has run out it covers the board and
   sends you back through Cloudflare, also when HQ was left open. data-gate="on" on this script's tag switches that on.
   The copies of this page on any other address don't run: they only say where HQ is now and help move the keys. */
(function () {
  "use strict";
  var ME = document.currentScript || document.querySelector('script[src*="gate.js"]');
  var ON = !!ME && ME.getAttribute("data-gate") === "on";
  var HOME = "app.bushbysmarthomes.co.uk", NEW = "https://" + HOME + "/app/status/";
  var LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), DEMO = /[?&]demo\b/.test(location.search);
  var AWAY_MS = 60 * 1000;          // back after this long: covered until the check has answered
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }
  function page(title, lines) {
    var d = el("div", "gate"), c = el("section", "gate-card");
    d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true"); d.setAttribute("aria-label", title);
    var i = el("img"); i.src = "../icons/hq-light-icon-192.png"; i.alt = ""; i.width = 56; i.height = 56; c.appendChild(i);
    c.appendChild(el("h1", "", title)); (lines || []).forEach(function (t) { c.appendChild(el("p", "", t)); });
    d.appendChild(c); return { box: d, card: c };
  }
  function button(text, cls, go) { var b = el("button", "btn " + (cls || ""), text); b.type = "button"; b.addEventListener("click", go); return b; }

  /* ---------- an old copy: say where HQ is now ---------- */
  if (location.hostname !== HOME && !LOCAL && !DEMO) {
    window.HQ_MOVED = true;
    var keys = []; try { keys = JSON.parse(localStorage.getItem("bushby-status:keys") || "[]") || []; } catch (e) { /* none */ }
    keys = keys.filter(function (k) { return k && typeof k.key === "string"; });
    var draw = function () {
      document.body.classList.add("gated");
      var p = page("Huso HQ has moved", ["This old copy no longer opens. HQ is at its own address now, behind your face or fingerprint."]), go = el("a", "btn primary", "Open Huso HQ");
      go.href = NEW; go.rel = "noreferrer"; go.target = "_blank";
      if (keys.length) {
        p.card.appendChild(el("p", "", "The new one needs your Healthchecks " + (keys.length > 1 ? "keys" : "key") + " once. Copy it here, then open the new HQ, tap the key icon and paste it with the same project name."));
        keys.forEach(function (k) {
          var r = el("div", "gate-row"), b = button("Copy", "", function () {
            navigator.clipboard.writeText(k.key).then(function () { b.textContent = "Copied"; setTimeout(function () { b.textContent = "Copy"; }, 2500); }, function () { b.textContent = "Couldn't copy"; });
          });
          b.setAttribute("aria-label", "Copy the key for " + (k.label || "this project")); r.appendChild(el("span", "", k.label || "Project")); r.appendChild(b); p.card.appendChild(r);
        });
      }
      p.card.appendChild(go);
      var any = []; try { for (var i = 0; i < localStorage.length; i++) if (/^bushby-status:/.test(localStorage.key(i))) any.push(localStorage.key(i)); } catch (e) { /* none */ }
      if (any.length) {
        p.card.appendChild(el("p", "gate-small", "When the new one works, clear this old copy, then remove its icon from your phone."));
        var f = button("Forget everything on this copy", "danger", function () {
          if (!f.dataset.sure) { f.dataset.sure = 1; f.textContent = "Tap again to forget the keys and sign-ins here"; return; }
          any.forEach(function (n) { try { localStorage.removeItem(n); } catch (e) { /* ignore */ } });
          keys = []; p.box.remove(); draw();
        }); p.card.appendChild(f);
      }
      document.body.appendChild(p.box);
    };
    draw(); return;
  }

  /* ---------- an odd spelling of the address, such as app%2Fstatus, gets past Cloudflare's lock: go to the real one ---------- */
  if (ON && location.hostname === HOME && location.pathname !== "/app/status/") {
    window.HQ_MOVED = true; window.HQ_LOCKED = true;
    location.replace(NEW); return;
  }
  if (!ON || DEMO) return;

  /* ---------- the lock ---------- */
  var cover = null, hiddenAt = 0, busy = false, locked = false;
  function show(title, lines, label, go) {
    if (cover) cover.remove();
    document.querySelectorAll("dialog[open]").forEach(function (d) { d.close(); });   // an open sheet would sit on top of the cover
    var p = page(title, lines); if (label) p.card.appendChild(button(label, "primary", go));
    cover = p.box; document.body.classList.add("gated"); document.body.appendChild(cover);
    var b = cover.querySelector("button"); if (b) b.focus();
  }
  function hide() { if (cover) cover.remove(); cover = null; document.body.classList.remove("gated"); }
  // Signed in: the page's own file comes back. Not signed in: Cloudflare answers 401/403, or tries to send us to its login page.
  function ask() {
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 10000);
    return fetch("/app/status/update-review.json?gate=" + Date.now(), { cache: "no-store", redirect: "manual", signal: ctl.signal, headers: { "X-Requested-With": "XMLHttpRequest" } })
      .then(function (r) { clearTimeout(t); return r.type === "opaqueredirect" || r.status === 401 || r.status === 403 ? "out" : r.ok ? "in" : "unsure"; }, function () { clearTimeout(t); return "unsure"; });
  }
  function signIn() { location.replace("/app/status/?fresh=" + Date.now()); }
  function check(covered) {
    if (busy || locked) return; busy = true;
    ask().then(function (a) {
      busy = false;
      if (a === "in") return hide();
      if (a === "out") {
        locked = true; window.HQ_LOCKED = true;
        show("HQ is locked", ["Use your face or fingerprint to open it."], "Unlock", signIn);
        if (document.visibilityState === "visible") setTimeout(signIn, 600);
        return;
      }
      if (covered) show("Can't check it's you", ["HQ stays covered until it can reach Cloudflare. Check this phone is online."], "Try again", function () { show("One moment…", []); check(true); });
    });
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") { hiddenAt = Date.now(); return; }
    if (locked) return signIn();
    if (hiddenAt && Date.now() - hiddenAt > AWAY_MS) { show("One moment…", []); check(true); } else check(false);
  });
  setInterval(function () { if (document.visibilityState === "visible") check(false); }, 60 * 1000);
  addEventListener("pageshow", function (e) { if (e.persisted) { show("One moment…", []); check(true); } });   // the back button can bring back an old page
})();
