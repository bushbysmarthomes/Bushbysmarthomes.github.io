/* Ask HQ: ask Claude about the homes on the board. Read-only.
   What leaves this page: each home's report under a code (HOME_1...), never its name, map position or phone names.
   It goes to Matt's own Worker (ask-service/worker.js), which holds the Claude key. Answers are shown as text, never HTML. */
(function () {
  "use strict";
  var URL_ASK = "https://ask.bushbysmarthomes.co.uk", STORE = "bushby-status:ask";
  var D = null, turns = [], busy = null, dlg, list, box, send, names = [], scrolled = 0;
  var ERR = {
    passcode: "That password wasn't accepted. Type it again: it's the HQ_PASSCODE you saved in Cloudflare. Your question is kept.", credits: "This month's Claude credits or spend limit are used up.",
    daily_limit: "That's today's limit of questions reached.", busy: "Claude is busy. Try again in a minute.",
    not_set_up: "Ask HQ isn't set up on Cloudflare yet.", api_key: "Claude didn't accept the key saved on Cloudflare.",
    too_big: "There's too much to send in one go. Start a new chat."
  };
  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  function learnNames() { names = D.allHomes().map(function (h) { return h.check.name || ""; }); }
  function hide(t) { // real names -> codes, longest first
    names.map(function (n, i) { return { n: n, c: "HOME_" + (i + 1) }; }).filter(function (x) { return x.n; })
      .sort(function (a, b) { return b.n.length - a.n.length; })
      .forEach(function (x) { t = t.replace(new RegExp("(^|[^\\w-])" + esc(x.n) + "(?![\\w-])", "gi"), function (m, a) { return a + x.c; }); });
    return t;
  }
  function show(t) { return t.replace(/\bHOME_(\d+)\b/g, function (m, n) { return names[n - 1] || m; }); }

  function snapshot() {
    var now = Date.now();
    return hide(JSON.stringify({
      now: new Date(now).toString().replace(/ \(.*/, ""),
      homes: D.allHomes().map(function (h, i) {
        var c = h.check, body = D.cachedBody(h), p = body ? D.parseBody(body) : null, x = D.explain(h, p, now);
        var o = { home: "HOME_" + (i + 1), test_home: D.isCanary(h), state: D.label(h.kind), last_check_in: c.last_ping ? D.ago(c.last_ping, now) : "never" };
        if (x.issue) o.board_says = x.issue;
        if (x.next) o.board_suggests = x.next;
        if (!p) { o.report = "not loaded or never sent"; return o; }
        // only lines the board understands; phone names are people's names, so they are numbered
        o.report = body.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) {
          return l && p.unknown.indexOf(l) < 0 && !/^(Alert phones|Updates waiting)/i.test(l);
        });
        if (p.phones) o.alert_phones_last_seen_days = p.phones.map(function (f) { return f.d; });
        o.updates = p.updates ? p.updates.list.map(function (t) {
          var r = D.reviewOf(t, c.name), g = D.rollout(h, { t: t, cat: r.cat, note: r.note, ai: r.ai });
          return { name: t, review: r.cat, note: r.note || undefined, allowed: g.ok, why: g.why || undefined };
        }) : "not reported";
        return o;
      })
    }));
  }

  /* ---------- getting an answer ---------- */
  function viaWorker(req, opts, path) {
    var pass = ""; try { pass = localStorage.getItem(STORE) || ""; } catch (e) { /* ignore */ }
    return fetch(URL_ASK + (path || "/ask"), { method: "POST", signal: opts.signal, referrerPolicy: "no-referrer", headers: { "content-type": "application/json", authorization: "Bearer " + pass }, body: JSON.stringify(req) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw { code: j.error }; return j; }); });
  }
  /* ---------- update reviews (15 Dec 2026, Matt: "I wanted it to review the updates") ----------
     The Worker reads the release notes for the exact version; the verdict is kept on this device by update name.
     A review on the site (update-review.json) always wins over one of these. */
  var STORE_REV = "bushby-status:ask-reviews", revs = null, WORD = { safe: "safe to install", check: "check first", wait: "wait" };
  function reviews() {
    if (!revs) { try { revs = JSON.parse(localStorage.getItem(STORE_REV)) || {}; } catch (e) { revs = {}; } }
    return revs;
  }
  function reviewFor(t) { var r = Object.prototype.hasOwnProperty.call(reviews(), t) ? reviews()[t] : null; return r && WORD[r.cat] && r.note && r.date ? r : null; }
  function keep(t, r) {
    var d = new Date(), old = Date.now() - 120 * 864e5, all = reviews();
    Object.keys(all).forEach(function (k) { if (!(Date.parse(all[k].date) > old)) delete all[k]; });
    all[t] = { cat: r.cat, note: show(r.note), url: r.url, date: d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2) };
    try { localStorage.setItem(STORE_REV, JSON.stringify(all)); } catch (e) { /* kept until the page closes */ }
  }
  function wantsReview(q) { return /\breview\b/i.test(q) && /\bupdates?\b/i.test(q); }
  function runReview(q, opts) {
    var hs = D.allHomes(), named = hs.filter(function (h) { return h.check.name && q.toLowerCase().indexOf(h.check.name.toLowerCase()) >= 0; });
    var seen = {}, jobs = [], lines = [], saved = 0, snap = JSON.parse(snapshot()).homes;
    (named.length ? named : hs).forEach(function (h) {
      var u = D.updatesOf(h), list = ((u && u.list) || []).filter(function (t) {
        var r = D.reviewOf(t, h.check.name); // not reviewed, or only by Ask HQ: read it (again)
        return (r.cat === "new" || (r.ai && named.length)) && !seen[t] && (seen[t] = 1);
      });
      var s = snap[hs.indexOf(h)]; delete s.updates;
      for (var i = 0; i < list.length; i += 3) jobs.push({ report: JSON.stringify(s).slice(0, 20000), updates: list.slice(i, i + 3) });
    });
    var total = Object.keys(seen).length, done = 0;
    if (!total) return Promise.resolve({ text: "There's nothing left to review" + (named.length ? " at " + named.map(function (h) { return h.check.name; }).join(" or ") : "") + ". Every update waiting already has a review in the Updates tab." });
    return jobs.reduce(function (p, job) {
      return p.then(function () {
        opts.onWait("Reading the release notes (" + (done + 1) + " of " + total + ")…");
        return viaWorker(job, opts, "/review").then(function (j) {
          done += job.updates.length;
          (j.reviews || []).forEach(function (r) {
            if (job.updates.indexOf(r.name) < 0) return;
            if (WORD[r.cat]) { keep(r.name, r); saved++; lines.push("- **" + r.name + ": " + WORD[r.cat] + ".** " + show(r.note)); }
            else lines.push("- **" + r.name + ": not reviewed.** " + (r.why === "no_source" ? "I don't know where its release notes are." : r.why === "no_notes" ? "I couldn't find the notes for this exact version." : "I didn't get a clear verdict. Try again."));
          });
          D.redraw();
        });
      });
    }, Promise.resolve()).then(function () {
      return { text: "I read the release notes for " + saved + " of " + total + (total === 1 ? " update" : " updates") + ".\n" + lines.join("\n") +
        (saved ? "\n\nSaved in the Updates tab on this device. Nothing has been installed." : "") };
    });
  }

  function ready() { if (window.HQ_ASK_REVIEW) return true; try { return !!localStorage.getItem(STORE); } catch (e) { return false; } }

  // After a one-tap update: the hub has already said whether things run as before; ask only for what comes next.
  function advise(j) {
    learnNames();
    var q = "I just installed updates at " + j.home + ". The hub's own check afterwards says: " + j.says.slice(0, 260) +
      (j.left.length ? "\nNot installed, still waiting: " + j.left.join(", ").slice(0, 200) : "") +
      "\nInstalled, with their review notes:\n" + j.installed.slice(0, 6).map(function (x) { return "- " + x.n.slice(0, 80) + ": " + (x.t || "no note").slice(0, 120 + Math.floor(600 / Math.min(j.installed.length, 6))); }).join("\n").slice(0, 1100) +
      (j.result === "bad" ? "\nFirst say what most likely went wrong and what to do, simplest step first." : "") +
      "\nThen give a short bullet list of only what I must check by hand for these updates, because the hub can't see it. Under 90 words. Don't repeat the hub's result.";
    return viaWorker({ snapshot: snapshot(), messages: [{ role: "user", content: hide(q).slice(0, 2000) }] }, {}).then(function (r) { return show(r.text); });
  }

  function ask(q) {
    q = q.trim();
    if (!q || busy) return;
    learnNames();
    turns.push({ role: "user", content: q });
    box.value = ""; grow();
    var ctl = new AbortController(), mine = busy = { ctl: ctl, text: "" };
    draw();
    var msgs = turns.filter(function (t) { return !t.error; }).slice(-9);
    while (msgs.length && msgs[0].role !== "user") msgs.shift();
    msgs = msgs.map(function (t) { return { role: t.role, content: hide(t.content).slice(0, t.role === "user" ? 2000 : 8000) }; });
    Promise.resolve().then(function () {
      if (wantsReview(q) && !window.HQ_ASK_REVIEW) return runReview(q, { signal: ctl.signal, onWait: function (t) { if (busy === mine) { mine.wait = t; draw(); } } });
      return (window.HQ_ASK_REVIEW || viaWorker)({ snapshot: snapshot(), messages: msgs }, { signal: ctl.signal, onText: function (t) { if (busy === mine) { mine.text = show(t); draw(); } } });
    }).then(function (r) {
      if (busy !== mine) return;
      turns.push({ role: "assistant", content: show(r.text) + (r.truncated ? "\n\n(Cut short. Ask me to carry on.)" : "") });
    }, function (e) {
      if (busy !== mine) return;
      // take the question back out of the chat and put it back in the box, so nothing is lost
      turns.pop(); box.value = q; grow();
      if (e && e.code === "passcode") { try { localStorage.removeItem(STORE); } catch (x) { /* ignore */ } }
      fail(ERR[e && e.code] || "Couldn't get an answer. Your question is still in the box.");
    }).then(function () { if (busy === mine) { busy = null; draw(); if (!matchMedia("(pointer: coarse)").matches) box.focus(); } });
  }
  function stop() {
    if (!busy) return;
    var t = busy.text; busy.ctl.abort(); busy = null;
    if (t) turns.push({ role: "assistant", content: t + "\n\n(Stopped.)" }); else { box.value = turns.pop().content; grow(); }
    draw();
  }

  /* ---------- drawing ---------- */
  function inline(node, s) {
    s.split(/(\*\*[^*]+\*\*)/).forEach(function (x) {
      if (/^\*\*[^*]+\*\*$/.test(x)) { var b = document.createElement("b"); b.textContent = x.slice(2, -2); node.appendChild(b); }
      else if (x) node.appendChild(document.createTextNode(x.replace(/`/g, "")));
    });
    return node;
  }
  function rich(t) {
    var out = D.el("div", { class: "ask-a" }), ul = null;
    t.split("\n").forEach(function (l) {
      var m = /^\s*([-*•]|\d+[.)])\s+(.*)$/.exec(l);
      if (m) {
        var tag = /\d/.test(m[1]) ? "OL" : "UL";
        if (!ul || ul.tagName !== tag) { ul = document.createElement(tag); out.appendChild(ul); }
        ul.appendChild(inline(document.createElement("li"), m[2]));
      } else if (l.trim()) { ul = null; out.appendChild(inline(document.createElement("p"), l.replace(/^#+\s*/, ""))); }
    });
    return out;
  }
  function suggestions() {
    var hs = D.allHomes(), by = function (k) { return hs.filter(function (h) { return h.kind === k; })[0]; }, out = [];
    var off = by("offline"), att = by("attention");
    if (off || att) out.push("What should I deal with first?");
    if (off) out.push("Why might " + off.check.name + " be offline, and what do I try first?");
    if (att) out.push("What's wrong at " + att.check.name + "?");
    out.push("Which updates can I install today?");
    return out;
  }
  function fail(t) { var e = document.getElementById("ask-error"); e.textContent = t || ""; e.hidden = !t; }
  function draw() {
    var set = ready(), el = D.el;
    document.getElementById("ask-setup").hidden = set;
    document.getElementById("ask-form").hidden = !set;
    document.getElementById("ask-new").hidden = !turns.length;
    list.textContent = "";
    if (set && !turns.length) {
      list.appendChild(el("div", { class: "ask-tips" }, suggestions().map(function (s) {
        return el("button", { type: "button", class: "ask-tip", text: s, onclick: function () { fail(); ask(s); } });
      })));
    }
    turns.forEach(function (t) { list.appendChild(t.role === "user" ? el("p", { class: "ask-q", text: t.content }) : rich(t.content)); });
    if (busy) { list.appendChild(busy.text ? rich(busy.text) : el("p", { class: "ask-wait", text: busy.wait || "Reading the reports…" })); }
    list.setAttribute("aria-busy", String(!!busy));
    send.textContent = busy ? "Stop" : "Ask";
    var qs = list.querySelectorAll(".ask-q"), q = qs[qs.length - 1];
    // when a question is asked, put it at the top once; after that leave the scrolling to the reader
    if (q && qs.length !== scrolled) q.scrollIntoView({ block: "start" });
    scrolled = qs.length;
  }
  function grow() { box.style.height = "auto"; box.style.height = Math.min(box.scrollHeight + 2, 140) + "px"; }
  function open(home) {
    learnNames(); fail(); draw();
    if (!dlg.open) dlg.showModal();
    if (!ready()) document.getElementById("ask-pass").focus();
    if (typeof home === "string" && ready() && !busy) ask("What's going on at " + home + ", and what should I do?");
  }
  function attach(hooks) {
    D = hooks; dlg = document.getElementById("ask"); list = document.getElementById("ask-list");
    box = document.getElementById("ask-box"); send = document.getElementById("ask-send");
    document.getElementById("ask-open").addEventListener("click", function () { open(); });
    document.getElementById("ask-close").addEventListener("click", function () { dlg.close(); });
    document.getElementById("ask-new").addEventListener("click", function () { if (busy) { busy.ctl.abort(); busy = null; } turns = []; fail(); draw(); });
    document.getElementById("ask-form").addEventListener("submit", function (e) { e.preventDefault(); fail(); if (busy) stop(); else ask(box.value); });
    document.getElementById("ask-setup").addEventListener("submit", function (e) {
      e.preventDefault(); var i = document.getElementById("ask-pass"), v = i.value.trim();
      if (v.length < 24) { fail("The password is at least 24 characters."); return; }
      try { localStorage.setItem(STORE, v); } catch (x) { /* ignore */ }
      i.value = ""; fail(); draw();
    });
    document.getElementById("ask-eye").addEventListener("click", function () {
      var i = document.getElementById("ask-pass"), on = i.type === "password";
      i.type = on ? "text" : "password"; this.setAttribute("aria-pressed", String(on)); this.setAttribute("aria-label", on ? "Hide password" : "Show password");
    });
    box.addEventListener("input", grow);
    box.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer: coarse)").matches) { e.preventDefault(); if (!busy) { fail(); ask(box.value); } } });
  }
  window.HQAsk = { attach: attach, open: open, ready: ready, rich: rich, advise: advise, reviewFor: reviewFor, ask: function (q) { if (ready()) { fail(); ask(q); } }, forget: function () { try { localStorage.removeItem(STORE); } catch (e) { /* ignore */ } turns = []; }, _snapshot: function () { learnNames(); return snapshot(); } };
})();
