/* Ask HQ: ask Claude about the homes on the board. Claude itself is read-only; HQ tries one fix, a reconnect, for an offline device (devices.js).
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

  function snapshot() { var s = snap(false); return s.length > 78000 ? snap(true) : s; } // the Worker takes 80,000 characters
  function snap(short) {
    var now = Date.now();
    return hide(JSON.stringify({
      now: new Date(now).toString().replace(/ \(.*/, ""),
      homes: D.allHomes().map(function (h, i) {
        var c = h.check, body = D.cachedBody(h), p = body ? D.parseBody(body) : null, x = D.explain(h, p, now);
        var o = { home: "HOME_" + (i + 1), test_home: D.isCanary(h), state: D.label(h.kind), last_check_in: c.last_ping ? D.ago(c.last_ping, now) : "never" };
        if (x.issue) o.board_says = x.issue;
        if (x.next) o.board_suggests = x.next;
        var lr = repairNote(c.name); if (lr) o.live_repairs = lr;
        var dh = window.HQDevices && window.HQDevices.tell(c.name, short); if (dh) o.device_history = dh;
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

  /* ---------- repairs: read live from the hub, fixed from here (15 Dec 2026, Matt: "So fix it") ----------
     Claude only explains. Fix runs Home Assistant's own fix steps and shows its wording before anything happens;
     both buttons act only on Matt's tap. */
  var rep = {}; // home name -> { at, list: [{ i, title, text, step, note }], error }
  function words(w, key, ph) {
    var t = w[key];
    if (typeof t !== "string") return "";
    Object.keys(ph || {}).forEach(function (k) { t = t.split("{" + k + "}").join(String(ph[k])); });
    return t.replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "").trim();
  }
  function base(i) { return "component." + i.domain + ".issues." + (i.translation_key || i.issue_id) + "."; }
  function firstStep(w, i, ph) { // hub repairs keep their wording in the fix steps, under a name that differs for each one
    var k = Object.keys(w).filter(function (x) { return x.indexOf(base(i) + "fix_flow.step.") === 0 && /\.description$/.test(x); }).sort()[0];
    return k ? words(w, k, ph) : "";
  }
  function loadRepairs(name, force) {
    var H = window.BushbyHubs, r = rep[name];
    if (!H || !H.address(name)) { rep[name] = { error: "setup" }; return Promise.resolve(); }
    if (!H.signedIn(name)) { rep[name] = { error: "signed out" }; return Promise.resolve(); }
    if (r && r.list) {
      if (r.list.some(function (x) { return x.busy || (x.step && !x.step.done); })) return Promise.resolve(); // mid-fix: leave it alone
      if (!force && Date.now() - r.at < 60000 && !r.list.some(function (x) { return x.step; })) return Promise.resolve();
    }
    var late = new Promise(function (ok, no) { setTimeout(function () { no(new Error("no answer in 12 s")); }, 12000); });
    var guests = H.template(name, "{{ is_state('input_boolean.guests_staying', 'on') }}").then(function (t) { return /true/i.test(String(t)); }, function () { return false; });
    return Promise.race([Promise.all([H.repairs(name), guests]), late]).then(function (a) {
      var d = a[0];
      rep[name] = { at: Date.now(), w: d.words, guests: a[1], list: d.list.map(function (i) {
        var ph = i.translation_placeholders, t = words(d.words, base(i) + "title", ph);
        var say = words(d.words, base(i) + "description", ph) || firstStep(d.words, i, ph);
        return { i: i, title: t || (i.domain + ": " + (i.translation_key || i.issue_id)).replace(/_/g, " ").replace(/^./, function (c) { return c.toUpperCase(); }), text: say };
      }) };
    }, function (e) { rep[name] = { error: (e && e.message) || "no answer" }; });
  }
  function repairHomes() {
    return D.allHomes().filter(function (h) {
      var b = D.cachedBody(h), p = b ? D.parseBody(b) : null;
      return h.kind !== "offline" && !(h.kind === "setup" && h.check.status === "down") && p && p.repairs && p.repairs.length;
    }).map(function (h) { return h.check.name; });
  }
  var REPAIR_NOTE = "\n\n[How HQ works now, for anything about repairs: live_repairs in the report is Home Assistant's full wording, read seconds ago. Use it, not the older Repairs line. Right under your answer HQ shows a Fix button on each repair with hq_can_fix true, and an Ignore button on every one. For each repair say in a line what it means, whether it matters, and which to press, or the exact steps if it needs doing at the device or in another app. Suggest Ignore only for information or a choice I've made, and say what I lose. Don't send me to Home Assistant to look, and don't say it can't be fixed because you are read-only: I press the buttons. If live_repairs is a sentence, tell me what it says. If my question isn't about repairs, ignore this note.]";
  /* ---------- devices: history read live from the hub, and HQ's own try at a fix (1 Jan 2027) ---------- */
  var DEVICE_NOTE = "\n\n[How HQ works now: device_history in the report was read from the hub just now: each device's signal and battery, and for an offline one the last values before it dropped. Quote those numbers. Never send me to look at history, or say it isn't there when it is. Always give a solution: one line on the most likely cause and the evidence, then numbered steps, quickest first. hq_fix is what HQ has already tried by itself: say so, and only call it fixed if it says it worked. Facts: a battery can read 100% and still be flat. Battery sensor gone: battery out 10 seconds and back in, or a new one, next to the hub; don't remove it from Home Assistant. Signal weak before it dropped: also add or move a smart plug between it and the hub. Good signal to the end: battery or the sensor itself. Several gone at once: a plug they connect through lost power, or the hub's stick. For live_repairs, say press Fix or Ignore below.]";
  function called(text, name) { // "Katharine Home" also answers to "Katharine"
    var t = text.toLowerCase(), n = name.toLowerCase(), one = n.split(/\s+/)[0];
    return !!n && (t.indexOf(n) >= 0 || (one.length > 3 && one !== "home" && new RegExp("\\b" + esc(one) + "\\b").test(t)));
  }
  function deviceHomes(q) {
    if (window.HQ_ASK_REVIEW || !window.HQDevices || (/\bupdates?\b/i.test(q) && !/offline|sensor|signal|batter/i.test(q))) return [];
    var up = D.allHomes().filter(function (h) { return h.check.name && h.kind !== "offline" && !(h.kind === "setup" && h.check.status === "down"); });
    var hit = up.filter(function (h) { return called(q, h.check.name); });
    if (!hit.length) {
      var off = up.filter(function (h) { var b = D.cachedBody(h), p = b ? D.parseBody(b) : null; return p && p.offline && p.offline.n; });
      hit = /batter|signal|weak|link|sensor|device|radiator|plug|drop|\boff/i.test(q) ? up : off;
    }
    return hit.map(function (h) { return h.check.name; });
  }
  function fixCard(f) {
    var el = D.el, s = window.HQDevices.says(f), box = [el("h4", { text: s.ok ? "Fixed" : f.state === "trying" ? "HQ is trying a fix" : "HQ's fix" }), el("p", { text: s.t })];
    if (s.p) box.push(el("p", { class: "rep-note", text: s.p }));
    if (f.state === "trying") box.push(el("p", { class: "ask-wait", text: "Checking every 15 seconds…" }));
    if (s.again) box.push(el("div", { class: "rep-acts" }, [el("button", { class: "btn", type: "button", text: "Try again", onclick: function () {
      this.disabled = true;
      window.HQDevices.load(f.home, true).then(function () { var n = window.HQDevices.fix(f.home, true); if (n) turns.forEach(function (t) { if (t.fixes) t.fixes = t.fixes.map(function (x) { return x === f ? n : x; }); }); draw(); });
    } })]));
    return el("section", { class: "rep", "aria-label": "Fix at " + f.home, "aria-live": "polite" }, [el("h3", { text: f.home }), el("div", { class: "rep-item" }, box)]);
  }
  function repairNote(name) { // what Claude is told
    var r = rep[name];
    if (!r) return undefined;
    if (r.error) return r.error === "signed out" || r.error === "setup" ? "HQ isn't signed in to this hub, so it can't read or fix repairs. The owner signs in under the key icon, One-tap updates." : "HQ couldn't read the repairs just now.";
    return r.list.slice(0, 12).map(function (x) { return { title: x.title, says: x.text.slice(0, 700), from: x.i.domain, severity: x.i.severity, hq_can_fix: !!x.i.is_fixable }; });
  }
  function stepOf(x, w, f) { // one step of Home Assistant's fix: what it says and the buttons for it
    if (!f) return { done: true, bad: true, text: "Home Assistant didn't answer. Press Check again." };
    var k = base(x.i) + "fix_flow.", ph = Object.assign({}, x.i.translation_placeholders, f.description_placeholders);
    if (f.type === "create_entry") return { done: true, text: "Fixed. Home Assistant accepted it." };
    if (f.type === "abort") return { done: true, bad: true, text: words(w, k + "abort." + f.reason, ph) || "Home Assistant stopped: " + String(f.reason).replace(/_/g, " ") + "." };
    var s = k + "step." + f.step_id + ".", say = words(w, s + "description", ph) || words(w, s + "title", ph) || x.text || x.title;
    if (f.type === "menu") {
      var o = f.menu_options || [], ids = Array.isArray(o) ? o : Object.keys(o);
      return { flow: f.flow_id, pick: true, text: say, go: ids.map(function (id) { return { label: words(w, s + "menu_options." + id, ph) || (!Array.isArray(o) && o[id]) || id.replace(/_/g, " "), data: { next_step_id: id } }; }) };
    }
    if (f.type === "form" && !(f.data_schema || []).length) {
      var er = f.errors && f.errors.base;
      return { flow: f.flow_id, text: (er ? (words(w, k + "error." + er, ph) || "That didn't work: " + er.replace(/_/g, " ") + ".") + " " : "") + say, go: [{ label: "Yes, do it", data: {} }] };
    }
    return { flow: f.flow_id, hand: true, text: "This one asks questions HQ can't show. Finish it in Home Assistant." };
  }
  function act(name, x, run, after) {
    x.busy = true; draw();
    run().then(after, function (e) { x.step = { done: true, bad: true, text: "That didn't work: " + ((e && e.message) || "no answer") + "." }; })
      .then(function () { x.busy = false; draw(); });
  }
  function repairCard(name) {
    var el = D.el, H = window.BushbyHubs, r = rep[name] || {}, kids = [el("h3", { text: "Repairs at " + name })];
    var btn = function (t, f, c) { return el("button", { class: "btn" + (c || ""), type: "button", text: t, onclick: f }); };
    var again = function () { r.busy = true; draw(); loadRepairs(name, true).then(draw); };
    if (r.error) {
      var out = r.error === "signed out" || r.error === "setup";
      kids.push(el("p", { text: out ? "HQ isn't signed in to this hub, so it can't read or fix these." : "Couldn't read them: " + r.error + "." }));
      kids.push(out ? btn("Sign in to " + name, function () { dlg.close(); D.openSettings(name); }) : btn("Check again", again));
      return el("section", { class: "rep" }, kids);
    }
    if (!r.list) return el("section", { class: "rep" }, kids.concat(el("p", { text: "Reading them from the hub…" })));
    if (r.guests && r.list.length) kids.push(el("p", { class: "rep-warn", text: "Guests are staying. A fix can restart the hub, so leave it until they've gone unless it's urgent." }));
    if (!r.list.length) kids.push(el("p", { text: "Nothing left to repair." }));
    r.list.forEach(function (x) {
      var box = [el("h4", { text: x.title })], s = x.step, acts = [];
      if (s) {
        var t = rich(s.text); if (s.bad) t.classList.add("bad"); box.push(t);
        (s.go || []).forEach(function (g) {
          acts.push(btn(g.label, function () { act(name, x, function () { return H.fixStep(name, s.flow, g.data); }, function (f) { x.step = stepOf(x, r.w, f); }); }, s.pick ? "" : " primary"));
        });
        if (s.hand) acts.push(el("a", { class: "btn", href: H.address(name) + "/config/repairs", target: "_blank", rel: "noopener", text: "Open Home Assistant" }));
        if (s.flow) acts.push(btn("Cancel", function () { H.fixCancel(name, s.flow).catch(function () {}); delete x.step; draw(); }));
      } else {
        if (x.text) box.push(el("details", null, [el("summary", { text: "What Home Assistant says" }), rich(x.text)]));
        if (x.i.is_fixable) acts.push(btn("Fix", function () { act(name, x, function () { return H.fixRepair(name, x.i); }, function (f) { x.step = stepOf(x, r.w, f); }); }, " primary"));
        if (!x.i.is_fixable) box.push(el("p", { class: "rep-note", text: "No automatic fix. Ignore hides it in Home Assistant too." }));
        acts.push(btn(x.sure ? "Tap again to ignore" : "Ignore", function () {
          if (!x.sure) { x.sure = true; draw(); setTimeout(function () { if (x.sure) { x.sure = false; draw(); } }, 5000); return; }
          act(name, x, function () { return H.ignoreRepair(name, x.i); }, function () { x.sure = false; x.step = { done: true, text: "Ignored. It's hidden in Home Assistant until a later version raises it again." }; });
        }));
      }
      if (x.busy) box.push(el("p", { class: "ask-wait", text: "Working…" }));
      else if (acts.length) box.push(el("div", { class: "rep-acts" }, acts));
      kids.push(el("div", { class: "rep-item" }, box));
    });
    if (r.list.some(function (x) { return x.step && x.step.done; })) kids.push(btn("Check again", function () { r.list.forEach(function (x) { if (x.step && x.step.done) delete x.step; }); again(); }));
    return el("section", { class: "rep", "aria-label": "Repairs at " + name }, kids);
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
    var seen = {}, jobs = [], lines = [], saved = 0, report = JSON.parse(snapshot()).homes;
    (named.length ? named : hs).forEach(function (h) {
      var u = D.updatesOf(h), list = ((u && u.list) || []).filter(function (t) {
        var r = D.reviewOf(t, h.check.name); // not reviewed, or only by Ask HQ: read it (again)
        return (r.cat === "new" || (r.ai && named.length)) && !seen[t] && (seen[t] = 1);
      });
      var s = report[hs.indexOf(h)]; delete s.updates; delete s.device_history;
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
      var rh = window.HQ_ASK_REVIEW ? [] : repairHomes(), named = rh.filter(function (n) { return q.toLowerCase().indexOf(n.toLowerCase()) >= 0; });
      mine.homes = named.length ? named : rh;
      mine.dev = deviceHomes(q);
      if (mine.dev.length) { mine.wait = "Reading the devices' history…"; draw(); }
      return Promise.all(rh.map(function (n) { return loadRepairs(n); }).concat(mine.dev.map(function (n) {
        return window.HQDevices.load(n).then(function () { if (busy === mine) { var f = window.HQDevices.fix(n); if (f) (mine.fixes = mine.fixes || []).push(f); return f && f.started && Promise.race([f.started, new Promise(function (ok) { setTimeout(ok, 5000); })]); } });
      }))).then(function () { if (busy === mine && mine.wait) { mine.wait = null; draw(); } });
    }).then(function (r) {
      if (r && r.text !== undefined) return r; // a review has already answered
      if (busy !== mine) return { text: "" };
      var addNote = function (note) { var m = msgs[msgs.length - 1]; m.content = m.content.slice(0, 2000 - note.length) + note; };
      if (mine.dev && mine.dev.length && !/\brepairs?\b/i.test(q)) addNote(DEVICE_NOTE);
      else if (mine.homes && mine.homes.length) { // goes with the question, so it holds whichever prompt the Worker has
        addNote(REPAIR_NOTE);
      }
      return (window.HQ_ASK_REVIEW || viaWorker)({ snapshot: snapshot(), messages: msgs }, { signal: ctl.signal, onText: function (t) { if (busy === mine) { mine.text = show(t); draw(); } } });
    }).then(function (r) {
      if (busy !== mine) return;
      // show the repairs themselves when that is what this is about; "fix it" counts only straight after talk of repairs
      var prev = turns.slice(-3, -1).map(function (t) { return t.content; }).join(" "), about = /\brepairs?\b/i;
      var cards = about.test(q) || about.test(r.text) || (/\b(fix|sort|do) (it|them|this|that|those)\b/i.test(q) && about.test(prev)) ? mine.homes : null;
      turns.push({ role: "assistant", fixes: mine.fixes, cards: cards && cards.length ? cards : null, content: show(r.text) + (r.truncated ? "\n\n(Cut short. Ask me to carry on.)" : "") });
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
    var top = list.scrollTop; // redrawing empties the list, which would throw the reader back to the top
    list.textContent = "";
    if (set && !turns.length) {
      list.appendChild(el("div", { class: "ask-tips" }, suggestions().map(function (s) {
        return el("button", { type: "button", class: "ask-tip", text: s, onclick: function () { fail(); ask(s); } });
      })));
    }
    var last = turns.filter(function (t) { return t.cards; }).pop(); // live buttons once only, under the newest answer about repairs
    var lastFix = turns.filter(function (t) { return t.fixes; }).pop();
    turns.forEach(function (t) {
      list.appendChild(t.role === "user" ? el("p", { class: "ask-q", text: t.content }) : rich(t.content));
      if (t === lastFix) t.fixes.forEach(function (f) { list.appendChild(fixCard(f)); });
      if (t === last) t.cards.forEach(function (n) { list.appendChild(repairCard(n)); });
    });
    if (busy) { list.appendChild(busy.text ? rich(busy.text) : el("p", { class: "ask-wait", text: busy.wait || "Reading the reports…" })); }
    list.setAttribute("aria-busy", String(!!busy));
    send.textContent = busy ? "Stop" : "Ask";
    var qs = list.querySelectorAll(".ask-q"), q = qs[qs.length - 1];
    // when a question is asked, put it at the top once; after that leave the scrolling to the reader
    if (q && qs.length !== scrolled) q.scrollIntoView({ block: "start" }); else list.scrollTop = top;
    scrolled = qs.length;
  }
  function grow() { box.style.height = "auto"; box.style.height = Math.min(box.scrollHeight + 2, 140) + "px"; }
  // 2.36: no password on this device yet: ask the phone's password manager for the one it kept
  function fromManager() {
    try {
      if (!window.PasswordCredential || !navigator.credentials) return;
      navigator.credentials.get({ password: true, mediation: "optional" }).then(function (c) {
        if (!c || typeof c.password !== "string" || c.password.length < 24 || ready()) return;
        try { localStorage.setItem(STORE, c.password); } catch (x) { /* ignore */ }
        fail(); draw();
      }).catch(function () { /* nothing kept */ });
    } catch (x) { /* not offered */ }
  }
  function open(home) {
    learnNames(); fail(); draw();
    if (!dlg.open) dlg.showModal();
    if (!ready()) { document.getElementById("ask-pass").focus(); fromManager(); }
    if (typeof home === "string" && ready() && !busy) ask("What's going on at " + home + ", and what should I do?");
  }
  function attach(hooks) {
    if (window.HQDevices) window.HQDevices.attach(function () { if (dlg && dlg.open) draw(); });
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
      // 2.36: offer to keep it in the phone's password manager, so a new phone or cleared data fills it in
      try { if (window.PasswordCredential && navigator.credentials) navigator.credentials.store(new PasswordCredential({ id: "Ask HQ", name: "Ask HQ", password: v })).catch(function () { /* declined */ }); } catch (x) { /* not offered */ }
      i.value = ""; fail(); draw();
    });
    document.getElementById("ask-eye").addEventListener("click", function () {
      var i = document.getElementById("ask-pass"), on = i.type === "password";
      i.type = on ? "text" : "password"; this.setAttribute("aria-pressed", String(on)); this.setAttribute("aria-label", on ? "Hide password" : "Show password");
    });
    box.addEventListener("input", grow);
    box.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer: coarse)").matches) { e.preventDefault(); if (!busy) { fail(); ask(box.value); } } });
  }
  window.HQAsk = { attach: attach, open: open, ready: ready, rich: rich, advise: advise, reviewFor: reviewFor, ask: function (q) { if (ready()) { fail(); ask(q); } }, forget: function () { try { localStorage.removeItem(STORE); } catch (e) { /* ignore */ } turns = []; if (window.HQDevices) window.HQDevices.forget(); }, _snapshot: function () { learnNames(); return snapshot(); } };
})();
