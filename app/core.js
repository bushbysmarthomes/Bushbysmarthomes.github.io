// Huso app (was Bushby Home app, renamed 14 Dec 2026; storage keys, device names and app_id stay bushby): signs in to the home's own Home Assistant and shows its 3D model.
// Each home has its own folder (e.g. /app/copenhagen/) that sets window.BUSHBY_HOME = {name, key}.
// Nothing here is home-specific or secret: the home's address and sign-in are kept only on this device.
/* Huso back 1 (18 Dec 2026, Matt: "You should be able to use your phone back button as you would with any app"). The same block is in the app,
   the host dashboard and the 3D home; whichever loads first is used by all. It looks at what is open on the page (it doesn't need to be told) and keeps
   one step in the browser's history for each open thing, so the phone's back button and an iPhone's edge swipe close the top one. Closing with the
   cross takes the step away again. Anything with role="dialog" is found by itself; pages add their own with husoBack.find(). */
(function () {
  if (window.__husoBack) return;
  const W = window, D = document, H = history, KEY = "husoBack", finders = [], watched = new WeakSet();
  let list = [], up = () => null, wall = false, mine = 0, mineT = 0, off = 0, later = 0;
  try { wall = !W.Capacitor && (/; wv\)/.test(navigator.userAgent) && Math.max(screen.width, screen.height) >= 1000 || localStorage.getItem("bzWallTest") === "1"); } catch (e) {}
  const depth = () => (H.state && +H.state[KEY]) || 0, stamp = (n) => ({ ...(H.state || {}), [KEY]: n });
  const shown = (e) => !!e && e.isConnected && !e.hidden && (e.checkVisibility ? e.checkVisibility({ visibilityProperty: true }) : e.getClientRects().length > 0);
  const settle = () => { const a = D.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) a.blur(); }; // what was typed is saved first, as it is when another button is pressed
  // a step inside a pop-up has its own way back; those count as one more thing that's open
  const INNER = ".wback[data-go=home],[aria-label='Back to Home status'],.bhs-x[aria-label='Go back'],[data-noaway]";
  const OUT = [".bt-back,.ba-back,.bq-back,.bm-back", ".ba-x,.bt-x,.bq-x,.bm-x,.bhs-x,.wx,.cx,button.x", "[data-back],[data-a=no],[data-a=close],[data-close],button.no", "[aria-label^='Close']"];
  function shut(el) {
    for (const s of OUT) { const b = [...el.querySelectorAll(s)].find((x) => !x.disabled); if (b) return b.click(); }
    const b = [...el.querySelectorAll("button")].find((x) => !x.disabled && /^(close|cancel|not now|done|back|no)$/i.test(x.textContent.trim()));
    if (b) b.click(); else el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  }
  const name = (el) => el.id || String(el.className) || el.tagName;
  function dialogs() {
    const out = [];
    D.querySelectorAll("[role=dialog],dialog").forEach((el) => {
      if (!watched.has(el)) { watched.add(el); eye.observe(el, { attributes: true, attributeFilter: ["hidden", "open"] }); }
      if (!shown(el) || el.closest("[data-no-back]")) return;
      if (!(el.id === "welcome" && D.body.classList.contains("hgno-home"))) out.push({ key: name(el), lv: 2, close: () => shut(el) }); // where guests have only the Welcome pages, the first of them is the bottom
      el.querySelectorAll(INNER).forEach((b, i) => { if (shown(b)) out.push({ key: name(el) + ">" + i, lv: 2, close: () => b.click() }); });
    });
    return out;
  }
  function scan() {
    const now = new Map();
    [dialogs, ...finders].forEach((f) => { try { (f() || []).forEach((x) => now.set(x.key, { lv: 2, ...x })); } catch (e) {} });
    const old = list.filter((x) => now.has(x.key)).map((x) => now.get(x.key)), had = new Set(old.map((x) => x.key));
    list = [...old, ...[...now.values()].filter((x) => !had.has(x.key))].sort((a, b) => a.lv - b.lv);
  }
  const bottom = () => { try { return up(); } catch (e) { return null; } };
  const want = () => list.length + (wall || bottom() ? 1 : 0);
  // history follows the page: more open, more steps at once; fewer, the spare ones go a moment later (a page that closes to open the next one keeps its step)
  function sync() {
    if (off || mine) return;
    const d = depth(), w = want();
    if (w > d) try { for (let i = d + 1; i <= w; i++) H.pushState(stamp(i), ""); } catch (e) {} // a browser may refuse a great many in a row
    else if (w < d) { mine = 1; H.go(w - d); mineT = setTimeout(() => { mine = 0; if (depth() > want()) H.replaceState(stamp(want()), ""); sync(); }, 900); }
  }
  function check() {
    if (off) return;
    scan(); if (want() > depth()) sync();
    clearTimeout(later); later = setTimeout(() => { if (off) return; scan(); sync(); }, 110);
  }
  function closeTop() {
    const x = list.pop();
    if (x) { settle(); try { x.close(); } catch (e) { console.warn("Huso back", e); } return; }
    const f = bottom(); if (f) f();
  }
  W.addEventListener("popstate", () => {
    if (off) return;
    if (mine) { mine = 0; clearTimeout(mineT); return check(); }
    scan(); for (let n = want() - depth(); n > 0 && !off; n--) { closeTop(); scan(); if (want() <= depth()) break; }
    check(); // something that wouldn't close gets its step back; a press on Forward goes back again, because it has nothing to open
  });
  // Looking again after every press is enough: nothing here runs while the page draws
  let t1 = 0, t2 = 0; const soon = () => { setTimeout(check, 0); clearTimeout(t1); clearTimeout(t2); t1 = setTimeout(check, 160); t2 = setTimeout(check, 700); };
  ["click", "pointerup", "keyup"].forEach((ev) => W.addEventListener(ev, soon, true));
  const eye = new MutationObserver(() => setTimeout(check, 0));
  const start = () => { eye.observe(D.body, { childList: true }); check(); };
  W.__husoBack = {
    v: 1, check, find: (f) => { finders.push(f); check(); }, shown,
    up: (f) => { up = f; check(); },
    pin: () => { wall = true; check(); },
    // the phone app's own back button: true = something was closed, false = this is the first screen
    press() { if (off) return true; scan(); if (!want()) return false; closeTop(); check(); return true; },
    // before the page goes somewhere else: take our steps out of the history first, so none are left behind
    leave(then) {
      if (off) return then(); off = 1; setTimeout(() => { off = 0; check(); }, 9000);
      const d = depth(); let done = 0; const go = () => { if (!done) { done = 1; then(); } };
      if (!d) return go();
      W.addEventListener("popstate", () => setTimeout(go, 0), { once: true }); setTimeout(go, 600); H.go(-d);
    },
    get list() { scan(); return list.map((x) => x.key); },
  };
  D.body ? start() : D.addEventListener("DOMContentLoaded", start);
})();
(function () {
  const HOME = window.BUSHBY_HOME || { name: "Huso", key: "home" };
  // The shared app (HOME.generic) keeps a separate sign-in for each home the person adds (9 Dec 2026), so they can
  // switch homes without signing in again. Keys: ROOT+"homes" (the list), ROOT+"active", and each home's own keys
  // under ROOT+"h:<id>:". Per-home folders (/app/copenhagen/ etc.) keep one home, as before.
  const GEN = !!HOME.generic;
  const ROOT = "bushby:" + HOME.key + ":";
  let K = ROOT;
  const rget = (k) => { try { return localStorage.getItem(ROOT + k); } catch (e) { return null; } };
  const rset = (k, v) => { try { v == null ? localStorage.removeItem(ROOT + k) : localStorage.setItem(ROOT + k, v); } catch (e) {} };
  const hidOf = (url) => { let h = String(url || ""); try { h = new URL(h).host; } catch (e) {} const m = /^(?:huso|bsh)-([a-z0-9]+)\./i.exec(h); return (m ? "bsh-" + m[1] : h.replace(/[^a-z0-9]+/gi, "-")).toLowerCase().slice(0, 60); };
  const homes = () => { try { return JSON.parse(rget("homes") || "[]"); } catch (e) { return []; } };
  const saveHomes = (l) => rset("homes", l.length ? JSON.stringify(l) : null);
  const useHome = (id) => { K = ROOT + "h:" + id + ":"; };
  const nsKeys = (prefix) => { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(prefix)) out.push(k); } } catch (e) {} return out; };
  if (GEN && !rget("homes") && rget("tokens") && rget("url")) {
    // move the one home signed in before 9 Dec 2026 into its own slot, so nobody has to sign in again
    const url = rget("url"), id = hidOf(url);
    ["url", "tokens", "alts"].forEach((k) => { const v = rget(k); if (v != null) { try { localStorage.setItem(ROOT + "h:" + id + ":" + k, v); } catch (e) {} } rset(k, null); });
    nsKeys(ROOT + "push:").forEach((k) => { try { localStorage.setItem(ROOT + "h:" + id + ":" + k.slice(ROOT.length), localStorage.getItem(k)); localStorage.removeItem(k); } catch (e) {} });
    saveHomes([{ id, url, name: "" }]); rset("active", id);
  }
  const store = {
    get(k) { try { return localStorage.getItem(K + k); } catch (e) { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(K + k) : localStorage.setItem(K + k, v); } catch (e) {} },
  };
  const saveTokens = (t) => store.set("tokens", t ? JSON.stringify(t) : null);
  const loadTokens = async () => { try { return JSON.parse(store.get("tokens") || "null"); } catch (e) { return null; } };

  // ---------- shell screens (sign-in, loading, problems) ----------
  const FONT = new URL("fonts/nunito-sans-latin-wght.woff2", document.currentScript ? document.currentScript.src : location.href).href;
  const css = `
  @font-face{font-family:"Nunito Sans";src:url("${FONT}") format("woff2");font-weight:200 1000;font-display:swap}
  :root{--bg:#0F1B2D;--card:#16263D;--fg:#F4EFE6;--muted:#B4BCC8;--teal:#F2B33D;--line:rgba(244,239,230,.12)}
  html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:16px/1.45 "Nunito Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  .bh-shell{min-height:100%;display:grid;place-items:center;padding:calc(env(safe-area-inset-top,0px) + 24px) 16px calc(env(safe-area-inset-bottom,0px) + 24px);box-sizing:border-box}
  @media (max-height:600px){.bh-shell{place-items:start center}.bh-card img{width:56px!important;height:56px!important;border-radius:13px!important}.bh-card h1{display:none}}
  .bh-card{width:100%;max-width:420px;display:grid;gap:16px;text-align:center}
  .bh-card img{width:96px;height:96px;margin:0 auto;border-radius:22px}
  .bh-card h1{margin:0;font-size:26px;letter-spacing:.01em}
  .bh-card p{margin:0;color:var(--muted)}.bh-card :is(p,small,.err){text-wrap:pretty}
  .bh-card label{text-align:left;font-weight:600;font-size:14px;display:grid;gap:6px}
  .bh-card input{font:inherit;font-size:16px;font-weight:400;line-height:22px;min-height:52px;box-sizing:border-box;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;outline:none}
  .bh-card input:focus{border-color:var(--teal)}
  .bh-card button{font:inherit;font-weight:700;line-height:22px;min-height:52px;border:0;border-radius:12px;padding:14px;background:var(--teal);color:#0F1B2D;cursor:pointer}
  .bh-card button.ghost{background:transparent;color:var(--muted);border:1px solid var(--line);font-weight:600}
  .bh-card small{color:var(--muted);font-size:13px;text-wrap:balance}
  .bh-card .err{color:#ff9a8a;font-size:14px;text-align:left}
  .bh-card pre{text-align:left;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px;font-size:12.5px;overflow:auto;margin:0}
  .bh-spin{width:34px;height:34px;border:3px solid var(--line);border-top-color:var(--teal);border-radius:50%;margin:0 auto;animation:bhs 1s linear infinite}
  @keyframes bhs{to{transform:rotate(360deg)}}
  .bh-gear{margin-right:6px}
  body:has(>.bh-lost) :is(.wl .toast,#bznote){bottom:calc(env(safe-area-inset-bottom,0px) + 140px)!important}body:has(>.bh-lost) .bq-msg:not(:empty){bottom:132px!important}
  .bh-host .mi[data-for="vAlerts"]{display:none!important}
  .bh-asg{display:none!important} /* opened from the 3D home's Menu: What guests see */
  :is(.bh-back,.bh-asg):focus-visible{outline:3px solid #F2B33D;outline-offset:2px}
  /* Guest view: the page sits in a box above our bar, so nothing guests see is covered or moved */
  .bh-gv body{transform:translateZ(0);height:calc(100dvh - 56px - env(safe-area-inset-bottom,0px))!important;overflow:hidden}
  .bh-gvb{position:fixed;left:0;right:0;bottom:0;z-index:99;height:calc(56px + env(safe-area-inset-bottom,0px));box-sizing:border-box;padding:0 12px env(safe-area-inset-bottom,0px) 16px;display:flex;align-items:center;gap:12px;background:#13294B;color:#fff;font:600 14px/1.25 "Nunito Sans",system-ui,sans-serif}
  .bh-gvb p{margin:0;flex:1}.bh-gvb b{display:block;font-size:15px;font-weight:800}
  .bh-gvb button{min-height:40px;padding:0 18px;border:0;border-radius:10px;background:#fff;color:#13294B;font:800 15px "Nunito Sans",system-ui,sans-serif;cursor:pointer}
  .bh-gvb button:focus-visible{outline:3px solid #F2B33D;outline-offset:2px}
  .bhs-out:disabled{opacity:.45;cursor:default}
  .bh-pw{position:relative;display:block}
  .bh-pw input{width:100%;box-sizing:border-box;padding-right:52px}
  .bh-card button.bh-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:44px;height:44px;padding:0;display:grid;place-items:center;background:transparent;color:var(--muted);border-radius:10px}
  .bh-card button.bh-eye[aria-pressed="true"]{color:var(--teal)}
  .bh-card button:disabled{opacity:.6;cursor:default}
  #bh-form,#bh-in-a,#bh-in-b{display:grid;gap:16px}
  .bh-card [hidden]{display:none!important}
  #bh-in-t{outline:none;font-size:18px}#bh-in-t b{color:var(--fg)}
  .bh-card .err:empty{display:none}
  .bh-card button.bh-link{background:none;color:var(--fg);font-weight:600;min-height:44px;padding:0;text-decoration:underline;text-underline-offset:3px}
  .bh-card a{color:var(--teal)}
  .bh-card :is(button,a):focus-visible{outline:3px solid var(--teal);outline-offset:3px}`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
  const ICON = new URL("icons/huso-dark-icon-192.png", document.currentScript ? document.currentScript.src : location.href).href;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let backTo = null; // the screen before this one, for the phone's back button
  function screen(html) {
    backTo = null;
    let el = document.getElementById("bh-shell");
    if (!el) { el = document.createElement("main"); el.id = "bh-shell"; el.className = "bh-shell"; document.body.appendChild(el); }
    el.innerHTML = `<div class="bh-card"><img src="${ICON}" alt=""><h1>${esc(HOME.name)}</h1>${html}</div>`;
    return el;
  }
  const loading = (msg) => screen(`<div class="bh-spin"></div><p>${esc(msg)}</p>`);

  { const st = document.createElement("style"); st.id = "bh-nosel"; st.textContent = '/* 19 Dec 2026 (Matt: pressing or dragging highlighted the words on buttons): nothing on these screens can be selected by accident, except what people type or may want to copy */html,body,body *{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}body :is(input,textarea,[contenteditable],[contenteditable] *,code,pre,a[href^=mailto],a[href^=tel],.copy,.bx-code,.bx-code *){-webkit-user-select:text;user-select:text;-webkit-touch-callout:default}img,svg{-webkit-user-drag:none}'; (document.head || document.documentElement).appendChild(st); }
  // 18 Dec 2026 (Matt: "Lets change over from bsh whilst we are at it"): home codes start with huso-. A home that had a bsh- code keeps
  // the same last four characters, so either one finds it, and both are the same home to this app (hidOf).
  const CODE = /^(?:huso|bsh)-[a-z0-9]{4,}$/i, CODE_AT = ["husohost.co.uk", "husohome.co.uk", "bushbysmarthomes.co.uk"];
  // Homes set up from 18 Dec 2026 are on a Huso address, older ones on the Bushby one. Ask each for the code; an address
  // that doesn't exist fails at once. The answer can't be read from here (no-cors), only that something answered.
  async function codeHome(code) {
    const c = code.toLowerCase(), end = c.slice(c.indexOf("-") + 1), at = [c, ...["huso-" + end, "bsh-" + end].filter((x) => x !== c)].flatMap((x) => CODE_AT.map((d) => "https://" + x + "." + d));
    const there = await Promise.all(at.map(async (b) => {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 8000);
      try { await fetch(b + "/manifest.json", { mode: "no-cors", cache: "no-store", signal: stop.signal }); return true; } catch (e) { return false; } finally { clearTimeout(t); }
    }));
    return at[there.indexOf(true)] || "";
  }

  function normalise(u) {
    u = String(u || "").trim();
    if (!u) return "";
    // A home code (e.g. huso-k7q2) is the home's own address: codeHome() finds which of our domains it's on
    if (CODE.test(u)) return "https://" + u.toLowerCase() + "." + CODE_AT[CODE_AT.length - 1];
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    try { const x = new URL(u); return x.protocol + "//" + x.host; } catch (e) { return ""; }
  }

  // Show a saved address as its home code. Always the huso- one: an older address that still starts with bsh- is found by it too.
  function codeOf(u) {
    const m = /^https:\/\/(?:huso|bsh)-([a-z0-9]+)\.(?:bushbysmarthomes|husohost|husohome)\.co\.uk$/.exec(String(u || ""));
    return m ? "huso-" + m[1] : (u || "");
  }

  // What people type for a code: only the last part finds the home, so "Huso F29D", "f29d" or a slip in the first part still works.
  // Anything with a dot, a slash or a colon is an address and is left alone.
  function asCode(t) {
    t = String(t || "").trim().toLowerCase(); if (/[.:/@]/.test(t)) return "";
    t = t.replace(/[\s_\u2010-\u2015]+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "");
    if (CODE.test(t)) return t;
    const m = /^(?:[a-z]{1,6}-)?([a-z0-9]{4})$/.exec(t) || /^(?:huso|bsh)([a-z0-9]{4})$/.exec(t);
    return m && m[1] !== "huso" ? "huso-" + m[1] : "";
  }

  function showSetup(problem, adding, typedWas) {
    const el = screen(`
      <p>Sign in to your home to see it in 3D.</p>
      ${HOME.generic ? `<label>Your home code
        <input id="bh-url" type="text" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" placeholder="huso-xxxx" value="${esc(typedWas || codeOf(adding ? "" : store.get("url")))}">
      </label>
      <small>It's on the card in your kit, and in your welcome email.</small>` : `<label>Your home's address
        <input id="bh-url" type="url" inputmode="url" autocomplete="url" placeholder="https://xxxx.ui.nabu.casa" value="${esc(store.get("url") || "")}">
      </label>`}
      ${problem ? `<div class="err">${esc(problem)}</div>` : ""}
      <button id="bh-go" type="button">Next</button>
      ${GEN && homes().length ? `<button id="bh-cancel" class="ghost" type="button">${homes().length > 1 ? "Back to your homes" : "Back to " + esc(homes()[0].name || "your home")}</button>` : ""}
      <small>Next, your own sign-in name and password. Your sign-in stays on this device.</small>`);
    const cancel = el.querySelector("#bh-cancel"); if (cancel) { backTo = () => leaveTo(homes().length > 1 ? "?view=homes" : "?home=" + encodeURIComponent(homes()[0].id)); cancel.onclick = backTo; }
    window.__husoBack.check();
    const go = async () => {
      const typed = el.querySelector("#bh-url").value.trim(), code = HOME.generic ? asCode(typed) : CODE.test(typed) ? typed : "";
      let url = normalise(typed);
      if (HOME.generic && !code && !/[.:]/.test(typed)) url = ""; // not a code and not an address: say so here, never on the sign-in page
      if (code) {
        const b = el.querySelector("#bh-go"); b.disabled = true; b.textContent = "Finding your home…";
        url = await codeHome(code);
        if (!url) return showSetup(navigator.onLine === false ? "You're offline. Connect to the internet, then try again." : "We can't find a home with that code. Check it and try again. It looks like huso-xxxx.", adding, typed);
      }
      if (!url) return showSetup(HOME.generic ? "Check your home code. It looks like huso-xxxx." : "That doesn't look like a web address.", adding, typed);
      if (url.startsWith("http://") && location.protocol === "https:")
        return showSetup("Use the secure address that starts with https:// (your Nabu Casa link).", adding);
      if (GEN) { const id = hidOf(url); useHome(id); rset("pending", id); }
      store.set("url", url);
      signIn(url, "", adding);
      if (document.getElementById("bh-form")) { backTo = () => showSetup("", adding); window.__husoBack.check(); }
    };
    el.querySelector("#bh-go").onclick = go;
    if (problem) { const i = el.querySelector("#bh-url"); i.focus(); i.select(); }
    el.querySelector("#bh-url").onkeydown = (e) => { if (e.key === "Enter") go(); };
  }

  // ---------- Huso's own sign-in (Matt, 18 Dec 2026: "Does it have to go to home assistant log in ? It takes away my branding") ----------
  // The name and password go straight to the home's own hub, with the same requests as the hub's own page. They are never kept, never
  // put in a web address, and go nowhere else. The hub answers with a one-time code, and from there it's the same as before.
  // A hub that doesn't take sign-ins from this address still gets its own page, so nobody is shut out.
  // 20 Dec 2026 (Matt, at his mum's: "it should come up with a page that says the hub is offline"): when a hub is off, Cloudflare answers for it
  // with an error page, so "something answered" isn't enough. Only a running hub can send its own picture.
  const hubOn = (url) => new Promise((ok) => {
    const i = new Image(), t = setTimeout(() => done(false), 8000), done = (v) => { clearTimeout(t); i.onload = i.onerror = null; ok(v); };
    i.referrerPolicy = "no-referrer"; i.onload = () => done(true); i.onerror = () => done(false);
    i.src = url + "/static/icons/favicon-192x192.png?t=" + Date.now();
  });
  function showHubOff(url, adding) {
    const off = navigator.onLine === false, code = GEN ? codeOf(url) : "";
    const el = screen(`<p id="bh-off" role="status" tabindex="-1"><b>${off ? "You're offline" : "Your Huso Hub is offline"}</b></p>
      <p>${off ? "Connect this device to the internet. Huso will carry on by itself." : `We found your home${code ? " (" + esc(code) + ")" : ""}, but its Huso Hub isn't answering. Check that it's switched on and plugged into your router.`}</p>
      ${off ? "" : "<p>Just switched it on? Give it about 5 minutes. This page checks by itself and opens when it's ready.</p>"}
      <button id="bh-off-go" type="button">Try again</button>
      <button id="bh-off-other" class="ghost" type="button">${GEN ? "Use a different home code" : "Change the address"}</button>
      <small>Still offline? Email <a href="mailto:support@husohome.co.uk">support@husohome.co.uk</a>.</small>`);
    const b = el.querySelector("#bh-off-go"); let busy = false, tm = 0;
    const here = () => b.isConnected;
    const look = async (pressed) => {
      if (busy || !here()) return; busy = true; clearTimeout(tm);
      if (pressed) { b.disabled = true; b.textContent = "Checking…"; }
      const on = await hubOn(url); busy = false; if (!here()) return;
      if (on) return signIn(url, "", adding);
      b.disabled = false; b.textContent = pressed ? "Still offline. Try again" : "Try again";
      tm = setTimeout(() => look(false), 15000);
    };
    b.onclick = () => look(true);
    el.querySelector("#bh-off-other").onclick = () => { clearTimeout(tm); showSetup("", adding); };
    tm = setTimeout(() => look(false), 15000);
    window.__husoBack.check(); el.querySelector("#bh-off").focus();
  }
  const hubPage = async (url, adding) => {
    if (!(await hubOn(url))) return showHubOff(url, adding); // never hand anyone an error page
    loading("Opening your home's sign-in page…");
    try { await HAWS.getAuth({ hassUrl: url, saveTokens, loadTokens: async () => null }); }
    catch (e) { showSetup("Couldn't reach that address. Check it and try again.", adding); }
  };
  const signInAgain = (msg) => { const u = store.get("url"); return u && !(u.startsWith("http://") && location.protocol === "https:") ? signIn(u, msg) : showSetup(msg); };
  function signIn(url, problem, adding) {
    const cid = location.protocol + "//" + location.host + "/", back = location.origin + location.pathname + "?auth_callback=1";
    const h = homes().find((x) => x.url === url), name = (h && h.name) || (GEN ? codeOf(url) : "");
    let flow = null, step = "init", opened = false, busy = false, wrong = 0; // wrong: tries the hub turned down on this page; without one, no answer means offline, not locked out
    // Sent as plain text, as the hub's own page does: the browser then doesn't ask first, so each try counts once.
    const ask = async (path, body) => {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 15000);
      try {
        const r = await fetch(url + "/auth/login_flow" + path, { method: "POST", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: stop.signal, body: JSON.stringify({ client_id: cid, ...body }) });
        let d = {}; try { d = await r.json(); } catch (e) {}
        return { status: r.status, ...d };
      } finally { clearTimeout(t); }
    };
    const open = async () => { const d = await ask("", { handler: ["homeassistant", null], redirect_uri: back }); if (d.status === 200 && d.flow_id && d.step_id === "init") { flow = d.flow_id; step = "init"; opened = true; } return d; };
    const reach = async () => { const stop = new AbortController(), t = setTimeout(() => stop.abort(), 8000); try { await fetch(url + "/manifest.json", { mode: "no-cors", cache: "no-store", credentials: "omit", signal: stop.signal }); return true; } catch (e) { return false; } finally { clearTimeout(t); } };
    const AWAY_MSG = "Can't reach your home. Check this device is online, and that the Huso Hub is switched on.";
    const LOCKED = "Your home isn't taking sign-ins from this connection just now. That can happen after too many wrong passwords. Wait a while or use a different connection, then try again. Still stuck? Email support@husohome.co.uk.";

    const el = screen(`
      <form id="bh-form" novalidate>
        <p id="bh-in-t" tabindex="-1">${name ? `Sign in to <b>${esc(name)}</b>` : "Sign in to your home"}</p>
        <div id="bh-in-a">
          <label>Sign-in name
            <input id="bh-user" name="username" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false">
          </label>
          ${pwBox("bh-pass", "Password", "current-password")}
        </div>
        <div id="bh-in-b" hidden>
          <label>Code from your authenticator app
            <input id="bh-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="12">
          </label>
        </div>
        <div class="err" id="bh-in-err" role="alert">${esc(problem || "")}</div>
        <button id="bh-in-go" type="submit">Sign in</button>
        <button id="bh-alt" class="ghost" type="button" hidden>Try another way</button>
        <button id="bh-forgot" class="bh-link" type="button" aria-expanded="false">Forgot your password?</button>
        <p id="bh-help" hidden>Ask whoever looks after Huso in your home. They can set you a new password in Settings. If that's you, email <a href="mailto:support@husohome.co.uk">support@husohome.co.uk</a>.</p>
        <button id="bh-other" class="ghost" type="button">${GEN ? "Use a different home code" : "Change the address"}</button>
        <small>Your password goes straight to your own Huso Hub. It isn't kept in this app.</small>
      </form>`);
    const $ = (id) => el.querySelector("#" + id), err = (m) => { $("bh-in-err").textContent = m; };
    const form = $("bh-form"), go = $("bh-in-go");
    el.querySelectorAll(".bh-eye").forEach((b) => {
      b.onclick = () => {
        const i = $(b.dataset.for), show = i.type === "password"; i.type = show ? "text" : "password"; b.innerHTML = show ? EYE_OFF : EYE;
        b.setAttribute("aria-pressed", String(show)); b.setAttribute("aria-label", show ? "Hide password" : "Show password"); i.focus();
      };
    });
    $("bh-forgot").onclick = () => { const p = $("bh-help"); p.hidden = !p.hidden; $("bh-forgot").setAttribute("aria-expanded", String(!p.hidden)); };
    $("bh-alt").onclick = () => hubPage(url, adding);
    $("bh-other").onclick = () => showSetup("", adding);
    const wait = (on) => { busy = on; go.disabled = on; go.textContent = on ? "Signing in…" : "Sign in"; };
    const show = (code) => { $("bh-in-a").hidden = code; $("bh-in-b").hidden = !code; $("bh-forgot").hidden = code; if (code) { $("bh-help").hidden = true; $("bh-code").value = ""; $("bh-code").focus(); } };
    const trouble = async () => { // no answer we may read: offline, a hub that only takes its own page, or one that has locked this connection out
      if (!wrong && !(await hubOn(url))) return showHubOff(url, adding);
      if (!(await reach())) return err(AWAY_MSG);
      if (!opened && !h) return hubPage(url, adding);
      err(LOCKED); $("bh-alt").hidden = false;
    };
    const answer = async (d) => {
      if (d.status === 200 && d.type === "create_entry" && d.result) {
        if ($("bh-pass")) $("bh-pass").value = "";
        loading("Signing you in…");
        return go2("?auth_callback=1&code=" + encodeURIComponent(d.result) + "&state=" + encodeURIComponent(btoa(JSON.stringify({ hassUrl: url, clientId: cid }))));
      }
      if (d.status === 200 && d.type === "form") {
        const bad = d.errors && d.errors.base; if (bad) wrong++;
        if (d.step_id === "init") { step = "init"; show(false); err(bad === "invalid_auth" ? "That sign-in name or password isn't right. Check both and try again." : bad ? "That didn't work. Please try again." : ""); $("bh-pass").focus(); $("bh-pass").select(); return; }
        if (d.step_id === "mfa") { step = "mfa"; show(true); err(bad ? "That code isn't right. Type the newest one." : ""); return; }
        return hubPage(url, adding); // a kind of second step we don't draw: the hub's own page knows it
      }
      if (d.status === 200 && d.type === "abort") { flow = null; step = "init"; show(false); return err(d.reason === "too_many_retry" ? "Too many wrong codes. Please sign in again." : "That took too long. Please sign in again."); }
      if (d.status === 403) { flow = null; return err(/local/i.test(d.message || "") ? "This sign-in only works on the home's own WiFi." : /block|active/i.test(d.message || "") ? "This sign-in has been switched off. Ask whoever looks after Huso in your home." : LOCKED); }
      if (d.status === 429) return err(LOCKED);
      err(d.status >= 500 ? AWAY_MSG : "That didn't work. Please try again.");
    };
    const go2 = (q) => { leaving = true; window.__husoBack.leave(() => location.replace(location.pathname + q)); };
    form.onsubmit = async (e) => {
      e.preventDefault(); if (busy) return;
      const u = $("bh-user").value.trim(), p = $("bh-pass").value, c = $("bh-code").value.replace(/\s/g, "");
      if (step === "mfa" ? !c : !u || !p) { err(step === "mfa" ? "Type the code." : !u ? "Type your sign-in name." : "Type your password."); $(step === "mfa" ? "bh-code" : !u ? "bh-user" : "bh-pass").focus(); return; }
      wait(true); err("");
      try {
        if (!flow) { const d = await open(); if (!flow) { await (d.status >= 500 ? answer(d) : d.status === 403 || d.status === 429 ? answer(d) : hubPage(url, adding)); return; } }
        const send = () => ask("/" + encodeURIComponent(flow), step === "mfa" ? { code: c } : { username: u, password: p });
        let d = await send();
        if (d.status === 404 || d.status === 400) { // the hub had forgotten this sign-in (page left open a long time, or the phone changed network): start it again
          const was = step; flow = null; await open(); if (was === "mfa") { show(false); return err("That took too long. Please sign in again."); }
          if (flow) d = await send();
        }
        await answer(d);
      } catch (x) { await trouble(); }
      finally { if (go.isConnected) wait(false); }
    };
    open().then((d) => { if (!flow && form.isConnected && !busy && d.status >= 500) return trouble(); if (!flow && form.isConnected && !busy && d.status !== 403 && d.status !== 429 && d.status < 500) hubPage(url, adding); }) // an unusual hub
      .catch(() => { if (form.isConnected && !busy) trouble(); });
    $(problem ? "bh-in-t" : "bh-user").focus();
  }

  function showProblem(title, body, extra, autoRetry) {
    const el = screen(`<p><b>${esc(title)}</b></p><p>${body}</p>${extra || ""}
      <button id="bh-retry" type="button">Try again</button>
      <button id="bh-out" class="ghost" type="button">${GEN ? "Settings" : "Change home / sign out"}</button>`);
    el.querySelector("#bh-retry").onclick = again;
    el.querySelector("#bh-out").onclick = GEN ? homeSheet : signOut;
    if (autoRetry) {
      // Try again by itself when the phone comes back online, when the app is reopened, and every 20 s (up to 15 times).
      let n = 0; try { n = +sessionStorage.getItem(K + "retries") || 0; sessionStorage.setItem(K + "retries", n + 1); } catch (e) {}
      addEventListener("online", again, { once: true });
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") again(); });
      if (n < 15) setTimeout(() => { if (document.visibilityState === "visible") again(); }, 20000);
    }
  }

  function signOut() {
    if (GEN) {
      const id = rget("active"), h = homes().find((x) => x.id === id);
      if (!confirm("Sign out of " + ((h && h.name) || window.__bushbyTitle || "this home") + " on this device? Your other homes stay signed in.")) return;
      nsKeys(ROOT + "h:" + id + ":").forEach((k) => { try { localStorage.removeItem(k); } catch (e) {} });
      try { const at = h && new URL(h.url).origin; if (at && window.caches) caches.open("huso-3d").then(async (c) => { for (const r of await c.keys()) if (r.url.startsWith(at + "/")) await c.delete(r); }).catch(() => {}); } catch (e) {}
      const rest = homes().filter((x) => x.id !== id); saveHomes(rest); rset("active", rest.length ? rest[0].id : null);
      return go(rest.length > 1 ? "?view=homes" : "");
    }
    if (!confirm("Sign out of " + HOME.name + " on this device?")) return;
    saveTokens(null);
    location.replace(location.pathname);
  }

  // ---------- several homes (shared app only) ----------
  const LIGHT = `
  .bhx{position:fixed;inset:0;z-index:60;background:rgba(11,31,51,.45);display:flex;align-items:flex-end;justify-content:center}
  .bhx-card{width:100%;max-width:520px;max-height:100%;overflow-y:auto;background:#F8F5EF;color:#0F1B2D;border-radius:18px 18px 0 0;padding:16px 16px calc(env(safe-area-inset-bottom,0px) + 16px);box-sizing:border-box;font:15px/1.4 "Nunito Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  @media (min-width:700px){.bhx{align-items:center}.bhx-card{border-radius:18px}}
  .bhx-card h2{margin:0 0 10px;font-size:20px}
  .bhx-b{display:flex;align-items:center;gap:12px;width:100%;min-height:50px;padding:0 12px;margin:0 0 6px;border:1px solid #E6DCCB;border-radius:12px;background:#fff;color:#0F1B2D;font:600 15px "Nunito Sans",system-ui,sans-serif;text-align:left;cursor:pointer;box-sizing:border-box}
  .bhx-b small{margin-left:auto;color:#5A6472;font-weight:500}
  .bhx-b.go{background:#13294B;border-color:#13294B;color:#fff}
  .bhx-b.out{color:#A3261C}
  .bhx-b:disabled{opacity:.6}
  .bhx-b small.bad{color:#A3261C;font-weight:700}
  .bhx-note{margin:-1px 4px 10px;color:#5A6472;font-size:14px}
  .bhx-b:focus-visible{outline:3px solid #13294B;outline-offset:2px}
  .bho{min-height:100%;background:#F8F5EF;color:#0F1B2D;font:16px/1.45 "Nunito Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:calc(env(safe-area-inset-top,0px) + 22px) 16px calc(env(safe-area-inset-bottom,0px) + 28px);box-sizing:border-box}
  .bho-in{max-width:680px;margin:0 auto}
  .bho-head{display:flex;align-items:center;gap:12px}
  .bho-head img{width:36px;height:36px;border-radius:9px}
  .bho-head h1{margin:0;font-size:26px;letter-spacing:-.01em}
  .bho-sum{color:#5A6472;margin:6px 0 18px;font-size:15px}
  .bho-list{border-top:1px solid #E6DCCB}
  .bho-card{display:grid;grid-template-columns:1fr auto;align-items:center;column-gap:12px;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid #E6DCCB;padding:16px 2px;cursor:pointer;font:inherit;color:inherit}
  .bho-card:active{background:#F4EFE6}
  .bho-card:focus-visible{outline:3px solid #13294B;outline-offset:-3px}
  .bho-card .chev{grid-row:1 / span 3;grid-column:2;color:#6B7684;display:grid;place-items:center;padding-right:2px}
  .bho-top{display:flex;align-items:baseline;gap:10px;grid-column:1}
  .bho-top b{font-size:19px;font-weight:650}
  .bho-top small{color:#5A6472;font-size:13px}
  .bho-line{grid-column:1;margin:3px 0 2px;display:flex;align-items:flex-start;gap:8px;font-weight:600;font-size:15px}
  .bho-line::before{content:"";width:9px;height:9px;border-radius:50%;background:#2E9E6A;flex:none;margin-top:.5em}
  .bho-line.warn::before{background:#D9A21B}.bho-line.bad::before{background:#C0392B}.bho-line.off::before{background:#A9B5BE}
  .bho-line.bad{color:#A3261C}.bho-line.warn{color:#7A5200}.bho-line.off{color:#5A6472;font-weight:500}
  .bho-chips{grid-column:1;color:#5A6472;font-size:14.5px}
  .bho-add{display:block;margin:18px auto 0;background:none;border:0;color:#13294B;font:600 15px "Nunito Sans",system-ui,sans-serif;padding:10px 14px;min-height:44px;cursor:pointer}
  .bho-foot{color:#5A6472;font-size:13px;text-align:center;margin:6px 0 0}`;
  const PAGE = `
  .bhs,.bhpw{display:block;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;background:#F8F5EF;color:#0F1B2D;font:16px/1.4 "Nunito Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  .bhs.inpage{overflow:visible;background:none}.bhs.inpage .bhs-in{max-width:none;padding:0}.bhs.inpage .bhs-h{display:none}.bhs.inpage .bhs-g h3{margin:30px 0 10px;font-size:19px;line-height:1.25}.bhs.inpage .bhs-l{background:#FBFAF5}.bhs.inpage button.bhs-r{font-size:16px}
  .bhs-in{max-width:560px;margin:0 auto;padding:0 16px calc(env(safe-area-inset-bottom,0px) + 28px)}
  .bhs-h{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:12px;background:#F8F5EF;padding:calc(env(safe-area-inset-top,0px) + 14px) 0 12px;border-bottom:1px solid #E6DCCB}
  .bhs-h h2{flex:1;min-width:0;margin:0;font-size:24px;font-weight:800;line-height:1.2;letter-spacing:-.01em}
  .bhs-x{font:inherit;flex:none;width:44px;height:44px;display:grid;place-items:center;padding:0;border:1.5px solid #E6DCCB;border-radius:12px;background:#fff;color:#0F1B2D;cursor:pointer}
  .bhs-w{list-style:none;margin:10px 0 12px;padding:0}.bhs-w li{display:flex;align-items:center;gap:12px;border-bottom:1px solid #E6DCCB}.bhs-w b{flex:1;min-width:0;overflow-wrap:anywhere;font-weight:700}.bhs-w button{flex:none;min-height:48px;padding:0 4px;border:0;background:none;color:#A3261C;font:800 15px "Nunito Sans",system-ui,sans-serif;text-decoration:underline;text-underline-offset:3px;cursor:pointer}.bhs-g h3{margin:18px 2px 8px;font-size:17px;font-weight:800;line-height:1.3}
  .bhs-l{background:#fff;border:1px solid #E6DCCB;border-radius:14px;overflow:hidden}
  .bhs-i{border-top:1px solid #EFE8DB;margin-top:-1px}
  .bhs-box{display:contents}
  .bhs-r{display:flex;align-items:center;gap:10px;width:100%;min-height:52px;padding:8px 14px;border:0;background:none;color:inherit;font:inherit;text-align:left;box-sizing:border-box}
  button.bhs-r{cursor:pointer}
  button.bhs-r:active{background:#F4EFE6}
  .bhs-r b{flex:0 1 auto;min-width:0;font-weight:700;overflow-wrap:anywhere}
  .bhs-r small{margin-left:auto;flex:0 1 auto;max-width:55%;text-align:right;font-size:14.5px;color:#5A6472;overflow-wrap:anywhere}
  .bhs-r small.bad{color:#A3261C;font-weight:700}
  .bhs-r svg{flex:none;color:#6B7684}
  .bhs-r[aria-expanded=true] svg{transform:rotate(90deg)}
  .bhs-p{padding:0 14px 12px}
  .bhs-p p{margin:0 0 10px;color:#5A6472;font-size:14.5px}
  .bhs-p .bhx-b:last-child{margin-bottom:0}
  .bhs-out{width:100%;min-height:52px;margin:22px 0 0;border:1.5px solid #E3C4BD;border-radius:14px;background:#fff;color:#A3261C;font:800 16px "Nunito Sans",system-ui,sans-serif;cursor:pointer}
  :is(.bhs,.bhpw) :is(.bhs-x,.bhs-out):focus-visible{outline:3px solid #13294B;outline-offset:2px}
  .bhs-r:focus-visible{outline:3px solid #13294B;outline-offset:-3px;border-radius:13px}`;
  if (GEN) { const s2 = document.createElement("style"); s2.textContent = LIGHT + PAGE; document.head.appendChild(s2); }
  let leaving = false; // a page that's already on its way somewhere must not be loaded again: that cancels the move
  const go = (q) => { leaving = true; setTimeout(() => { leaving = false; }, 8000); window.__husoBack.leave(() => location.replace(location.pathname + q)); };
  const leaveTo = go; // the sign-in screens have a "go" of their own
  // Loading the page again (a newer version, or a lost connection) comes back to the home that was open. With two homes a plain reload
  // landed on "Your homes" and forgot the alert that had just been tapped (Matt, 18 Dec 2026).
  let atHome = null;
  const again = () => GEN && atHome && homes().some((h) => h.id === atHome) ? go("?home=" + encodeURIComponent(atHome) + (hostPage === "3d" || hostPage === "guest" ? "&view=" + hostPage : "")) : (leaving = true, location.reload());
  // Holiday lets with Huso Host (18 Dec 2026, Matt: a host must never need Home Assistant). The hub lists the dashboard only for
  // host logins, so the guest login never gets it here. It takes over the whole page, so it and the 3D home each get their own load:
  // the dashboard opens first, and "3d" is remembered until the app is closed or the home is picked again.
  const view3d = { get mode() { try { return sessionStorage.getItem(K + "view") || ""; } catch (e) { return ""; } }, set mode(v) { try { v ? sessionStorage.setItem(K + "view", v) : sessionStorage.removeItem(K + "view"); } catch (e) {} }, get on() { return !!this.mode; } };
  let has3dHome = false;
  let hostPage = ""; // "host" while the dashboard is open, "3d" in the 3D home of a home that has one, "guest" while a host looks at what guests see
  const flip = () => go("?home=" + encodeURIComponent(rget("active")) + (hostPage === "host" || hostPage === "guest" ? "&view=3d" : ""));
  const seeAsGuest = () => { try { sessionStorage.setItem(K + "gfrom", hostPage); } catch (e) {} go("?home=" + encodeURIComponent(rget("active")) + "&view=guest"); };
  // The phone's back button (Matt, 18 Dec 2026). Pop-ups look after themselves (husoBack, above); this says where a whole page goes back to:
  // guest view to where it was opened, the 3D home to the dashboard, a home to "Your homes". Nothing above it: Huso goes to the background.
  window.__husoBack.up(() => {
    if (HOME.wall || document.getElementById("bh-over")) return null;
    if (backTo) return backTo;
    if (!GEN) return null;
    if (hostPage === "guest") { let d = "", f = ""; try { d = sessionStorage.getItem("huso-draft"); f = sessionStorage.getItem(K + "gfrom"); } catch (e) {} return d === "1" || f === "host" ? () => go("?home=" + encodeURIComponent(rget("active"))) : flip; }
    if (hostPage === "3d") return flip;
    return atHome && homes().length > 1 ? () => go("?view=homes") : null;
  });
  if (HOME.wall) window.__husoBack.pin(); // a screen on the wall never leaves its page
  (() => {
    const C = window.Capacitor, A = !HOME.wall && C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.App; if (!A || !A.addListener) return;
    let ear = null, last = 0;
    const pressed = () => { const t = performance.now(); if (t - last < 40) return; last = t; if (!window.__husoBack.press()) try { A.minimizeApp(); } catch (e) {} }; // for a moment two ears can hear one press
    // Android forgets listeners when a page starts (see watchTaps), so listen again after that. Until then it steps back in the history, which works too.
    const hear = () => { const old = ear; try { ear = A.addListener("backButton", pressed); } catch (e) { return; } Promise.resolve(old).then((h) => h && h.remove && h.remove()).catch(() => {}); };
    [200, 1200, 3000, 7000].forEach((ms) => setTimeout(hear, ms));
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") hear(); });
  })();
  const appLock = () => { const C = window.Capacitor; return !HOME.wall && C && C.isPluginAvailable && C.isPluginAvailable("HusoLock") ? C.Plugins.HusoLock : null; };
  // The phone draws its clock and icons over our page, but picks their colour from its own dark mode, so they could be white on cream.
  // Look at what is really behind them (top and bottom of the screen) and tell the phone. Only where our page runs under them.
  (() => {
    const C = window.Capacitor, P = !HOME.wall && C && C.isPluginAvailable && C.isPluginAvailable("SystemBars") ? C.Plugins.SystemBars : null; if (!P) return;
    const probe = document.createElement("div"); probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;top:0;left:0;width:0;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)";
    const shade = document.createElement("div"); shade.setAttribute("aria-hidden", "true"); // the fade behind the phone's own clock and icons, only while the 3D home is behind them
    shade.style.cssText = "position:fixed;left:0;right:0;top:0;height:calc(env(safe-area-inset-top,0px) + 14px);display:none;pointer-events:none;z-index:1;background:linear-gradient(rgba(15,27,45,.72),rgba(15,27,45,.5) 60%,rgba(15,27,45,0))";
    const was = {}; let locks = false, seen = true, over3d = false;
    // how light the screen is at a height, 0 to 1, through anything see-through
    const light = (y) => {
      let left = 1, sum = 0;
      for (const e of document.elementsFromPoint(innerWidth / 2, y)) {
        if (e.tagName === "CANVAS") { if (y < innerHeight / 2) over3d = true; return sum + left * 0.1; } // the 3D home: grass, trees or sky, it changes as it turns. White icons, on a soft dark fade at the top (Matt, 20 Dec 2026)
        const m = /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(getComputedStyle(e).backgroundColor); if (!m) continue;
        const a = (m[4] === undefined ? 1 : +m[4]) * +getComputedStyle(e).opacity; if (!a) continue;
        sum += left * a * (0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3]) / 255; left *= 1 - a; if (left < 0.02) return sum;
      }
      return sum + left;
    };
    const look = () => {
      if (!document.body || document.visibilityState !== "visible") return;
      if (!probe.isConnected) document.body.appendChild(probe);
      if (!shade.isConnected) document.body.appendChild(shade);
      over3d = false;
      const c = getComputedStyle(probe), over = { StatusBar: parseFloat(c.paddingTop), NavigationBar: parseFloat(c.paddingBottom) };
      const covered = locks && !seen && !document.hasFocus(); // the app's own lock screen is in front, and it's dark
      for (const bar in over) {
        if (!(over[bar] > 0)) continue;
        const style = covered || light(bar === "StatusBar" ? over[bar] / 2 : innerHeight - over[bar] / 2) < 0.5 ? "DARK" : "LIGHT"; // DARK means a dark page: white icons
        if (was[bar] !== style) { was[bar] = style; P.setStyle({ style, bar }).catch(() => {}); }
      }
      const want = over3d && !covered ? "block" : "none"; if (shade.style.display !== want) shade.style.display = want;
    };
    const soon = () => { [60, 350, 900].forEach((t) => setTimeout(look, t)); };
    const L = appLock(); if (L) L.status().then((st) => { locks = !!st.on; }).catch(() => {});
    ["pointerdown", "focus"].forEach((e) => addEventListener(e, () => { seen = true; }, true));
    ["pointerup", "keyup", "focus", "resize", "popstate"].forEach((e) => addEventListener(e, soon, true));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") return soon();
      seen = false; if (L) L.status().then((st) => { locks = !!st.on; }).catch(() => {});
    });
    setInterval(look, 2000); soon();
  })();
  // Android app 0.11 (17 Dec 2026): the phone's fingerprint, face or PIN before Huso opens, and not on a WiFi the person
  // calls home (Matt, 17 Dec). The app does the locking itself and asks before it gets any weaker; the page only shows the switches.
  const CHEV = `<svg width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 1l6 6-6 6"/></svg>`;
  // One line of the Settings page: what it is, what it's set to now, and a tap opens it (Matt's one-line rule).
  const setRow = (a, name, say, more = "") => `<button class="bhs-r" type="button" data-a="${a}"${more}><b>${name}</b><small>${say}</small>${CHEV}</button>`;
  const inGroup = (wrap, id, box, first) => { const g = wrap.querySelector(`[data-g=${id}]`), l = g.querySelector(".bhs-l"); box.className = "bhs-box"; if (!box.isConnected) first ? l.prepend(box) : l.append(box); g.hidden = false; };
  function lockSwitch(wrap) {
    const L = appLock(); if (!L) return;
    const box = document.createElement("div"), PIN = "Your phone's PIN works too."; let open = "";
    const list = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
    const act = async (b, f) => {
      const all = box.querySelectorAll("button"); all.forEach((x) => { x.disabled = true; });
      let n; try { n = await f(); } catch (x) { n = { ...await L.status(), problem: "That didn't work. Close Huso, open it and try again." }; }
      show(n, b);
    };
    const show = (st, focus) => {
      const at = st.homes || [], wifi = st.on && st.homes, each = st.edit && at.length > 0; if (open === "wifi" && !wifi) open = "lock";
      const tell = (own) => (st.problem ? `<p role="status">${esc(st.problem)}</p>` : `<p>${own}</p>`);
      box.innerHTML = `<div class="bhs-i">${setRow("lock", "Fingerprint or face", st.on ? "On" : "Off", ` aria-expanded="${open === "lock"}"`)}${open === "lock" ? `<div class="bhs-p">${tell(`${st.on ? "Huso asks after 5 minutes away, and whenever it's been closed." : "Huso can ask for your fingerprint or face before it opens on this phone."} ${PIN}`)}
          <button class="bhx-b${st.on ? "" : " go"}" type="button" data-a="lockset">${st.on ? "Switch off" : "Switch on"}</button></div>` : ""}</div>
        ${wifi ? `<div class="bhs-i">${setRow("wifi", "On home WiFi", at.length ? "Doesn't ask" : "Asks", ` aria-expanded="${open === "wifi"}"`)}${open === "wifi" ? `<div class="bhs-p">${tell(at.length ? `Huso doesn't ask on ${each ? "these" : esc(list(at.map((x) => x.trim())))}. Anywhere else it asks after 5 minutes away, and whenever it's been closed.` : "Huso can open without asking while this phone is on your home WiFi.")}
          ${each ? `<ul class="bhs-w">${at.map((x, i) => `<li><b>${esc(x.trim())}</b><button type="button" data-a="wifirm${i}" aria-label="Remove ${esc(x.trim())}">Remove</button></li>`).join("")}</ul>` : ""}<button class="bhx-b" type="button" data-a="wifiadd">Don't ask on this WiFi</button>${at.length ? `<button class="bhx-b" type="button" data-a="every">Ask on every WiFi</button>` : ""}</div>` : ""}</div>` : ""}`;
      const on = (a, f) => { const b = box.querySelector(`[data-a=${a}]`); if (b) b.onclick = (e) => { e.stopPropagation(); f(); }; };
      const turn = (a) => on(a, () => { open = open === a ? "" : a; show({ ...st, problem: "" }, a); });
      turn("lock"); turn("wifi");
      on("lockset", () => act("lockset", () => L.set({ on: !st.on })));
      on("wifiadd", () => act("wifiadd", async () => { const n = await L.wifi({ here: true }); return n.name && at.includes(n.name) ? { ...n, problem: `${n.name} is already on the list. Huso doesn't ask there.` } : n; }));
      on("every", () => act("wifiadd", () => L.wifi({ here: false })));
      if (each) at.forEach((x, i) => on("wifirm" + i, () => act("wifiadd", async () => ({ ...await L.wifi({ remove: x }), problem: `${x.trim()} is off the list. Huso asks there now.` }))));
      if (focus) (box.querySelector(`[data-a=${focus}]`) || box.querySelector("button")).focus();
    };
    L.status().then((s) => { show(s); inGroup(wrap, "you", box); }).catch(() => {});
  }
  // Android app 0.12 (17 Dec 2026): do alerts get through on this phone? Looks at the phone's own settings, and says when one last showed.
  function alertsCheck(wrap) {
    const C = window.Capacitor, P = !HOME.wall && C && C.isPluginAvailable && C.isPluginAvailable("HusoPhone") ? C.Plugins.HusoPhone : null; if (!P) return;
    const WHY = {
      off: "Notifications are switched off for Huso on this phone, so alerts don't show. Not even for a leak.",
      channel: "Home alerts are switched off for Huso in this phone's settings, so they don't show. Not even for a leak.",
      battery: "This phone's battery settings stop Huso in the background, so alerts may not show until you open it. Open Battery there and pick Optimised or Unrestricted.",
      quiet: "Alerts show on this phone without a sound, so you could miss one.",
      join: "This phone hasn't joined this home's alerts yet. Open your home, wait a few seconds, then look here again.",
    };
    const when = (t) => { const d = new Date(t), n = new Date(), h = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); return (d.toDateString() === n.toDateString() ? "today" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })) + " at " + h; };
    const box = document.createElement("div"); let open = false;
    const joined = () => nsKeys(ROOT + "h:" + rget("active") + ":push:").some((k) => { try { return !!JSON.parse(localStorage.getItem(k)).webhook_id; } catch (e) { return false; } });
    const look = async () => {
      let s; try { s = await P.alerts(); } catch (e) { return; }
      const bad = s.problem || (joined() ? "" : "join"), had = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.a : "";
      const word = bad === "quiet" ? "Silent" : bad === "battery" ? "May be late" : bad ? "Not working" : "On";
      box.innerHTML = `<div class="bhs-i">${setRow("reach", "Alerts on this phone", word, ` aria-expanded="${open || !!bad}"`).replace("<small>", bad ? `<small class="bad">` : "<small>")}<div class="bhs-p"${bad || open ? "" : " hidden"}>
        ${bad ? `<p>${WHY[bad] || WHY.off}</p>` : open ? `<p>Nothing on this phone is blocking them. ${s.last ? `The last one showed ${when(s.last)}.` : "None has shown here yet."} To try one, open Alerts &amp; automations and press Send a test.</p>` : ""}
        ${s.problem ? `<button class="bhx-b go" type="button" data-a="fix">Open phone settings</button>` : ""}</div></div>`; inGroup(wrap, "phone", box);
      const b = box.querySelector("[data-a=reach]"), f = box.querySelector("[data-a=fix]");
      b.onclick = (e) => { e.stopPropagation(); open = !open; look(); };
      if (f) f.onclick = (e) => { e.stopPropagation(); P.settings().catch(() => {}); };
      const again = had && box.querySelector(`[data-a="${had}"]`); if (again) again.focus();
    };
    const back = () => { if (!wrap.isConnected) return document.removeEventListener("visibilitychange", back); if (document.visibilityState === "visible") look(); };
    document.addEventListener("visibilitychange", back); // back from the phone's settings: look again
    look();
  }
  let webAlerts = null; // set when this iPhone can have alerts but hasn't got them yet
  // The Settings page (Matt's five groups, agreed 16 and 17 Dec 2026). A group with nothing in it isn't shown. Signing out is alone
  // at the end, never beside the way out of the page. It also opens from the "Can't reach your home" screen: then only what works there shows.
  const alertsPage = () => { const A = window.__bushbyAutomations, b = document.querySelector(".ba-open"); return A && A.open && b && !b.classList.contains("ba-barred") ? A : null; };
  function alertsOn(A) {
    try {
      const S = window.__bushby.hass().states, kind = (k) => (A.STD.find((t) => t.key === k) || {}).kind;
      const n = Object.keys(S).filter((i) => i.startsWith("automation.") && S[i].state === "on" && /^bushby_std_/.test(S[i].attributes.id || "") && kind(S[i].attributes.id.slice(11).split("__")[0]) === "alert").length;
      return n ? `${n} ${n === 1 ? "alert" : "alerts"} on` : "No alerts on";
    } catch (e) { return ""; }
  }
  // What this page is really showing now; "Not known" until the 3D home has loaded, never an old number.
  const peopleOrHome = () => !!rget("active");
  const homeVersion = () => { const m = window.__bzModel; return window.__bzEngine ? esc("V" + window.__bzEngine + (m && m.v ? " · " + m.v : "")) : "Not known"; };
  async function appVersion() {
    const C = window.Capacitor, d = /v=(\d{4})(\d\d)(\d\d)/.exec(MYTAG) || [], day = d[1] ? new Date(+d[1], d[2] - 1, +d[3]).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
    let v = ""; try { if (C && C.isNativePlatform && C.isNativePlatform()) v = (await C.Plugins.App.getInfo()).version || ""; } catch (e) {}
    return [v, day].filter(Boolean).join(", ");
  }
  const MYTAG = (document.currentScript && document.currentScript.src) || "";

  /* ==== Huso Home on a phone: the same Settings as the wall tablet (2 Jan 2027) ====
     Taken from the wall tablet's start page (huso.html) by build.py, so the words and the rules are the same. Everything here waits until the home's own hub
     has said it has Huso Home and answers each page for this login: a home without it, a guest and a holiday let see no difference, except Get help for hosts. */
  const H = { conn: null, std: false, bench: false, app: { css() {} } };
  const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, r) => { t = setTimeout(() => r(new Error("No answer from the Huso Hub")), ms); })]).finally(() => clearTimeout(t)); };
  const tDoc = () => document.getElementById("vMenu") ? document : null, T3 = (q) => { const d = tDoc(); return d && d.querySelector(q); };
  const t3 = { page: () => { const w = T3("#welcome"); return w && !w.hidden ? w : null; } };
  { const st = document.createElement("style"); st.textContent = `.bhx .bhs-h .bhs-bk{flex:none;box-sizing:border-box;height:44px;min-height:44px;width:auto;margin:0;padding:0 14px;border:1px solid #E6DCCB;border-radius:12px;background:#fff;color:#13294B;font:700 15px/1 "Nunito Sans",system-ui,sans-serif;white-space:nowrap;cursor:pointer;-webkit-tap-highlight-color:transparent}.bhx .bhs-h .bhs-bk[hidden]{display:none}.bhs-cog h3[hidden]{display:none}.bhs-cog [data-at]:not([data-at=""]){padding-top:18px}`; document.head.appendChild(st); }
  /* A page of the hub, shown inside the app: taken from the 3D home (home.html), plus the part after # in its address, which says which page Energy, Damp, Who is home and the rest open at */
const hubRoot=()=>{try{const u=new URL(window.__bushbyBase||"./",location.href);return /^https?:$/.test(u.protocol)?u.origin:location.origin;}catch(e){return location.origin;}};
const hubSrc=(f,path)=>{const root=hubRoot();if(root===location.origin){f.src=path;return;}
 const u=new URL(path,root),dir=u.href.split("?")[0].replace(/[^/]*$/,""),q=s=>JSON.stringify(s),NO='<!doctype html><title>404</title><p>404: Not found</p>';
 const line="<script>"+'class HubLine{constructor(){this.readyState=0;setTimeout(()=>{this.readyState=1;this.say({type:"auth_required"})},0)}say(d){if(this.readyState===1&&this.onmessage)this.onmessage({data:JSON.stringify(d)})}'+
  'send(t){const m=JSON.parse(t);if(m.type==="auth")return setTimeout(()=>this.say({type:"auth_ok"}),0);const id=m.id;if(m.type==="ping")return setTimeout(()=>this.say({id,type:"pong"}),0);delete m.id;let h=null;try{h=parent.__bushby.hass()}catch(e){}'+
  'if(!h||!h.callWS)return setTimeout(()=>this.close(),0);const t0=Date.now(),slow=setTimeout(()=>{try{parent.dispatchEvent(new Event("online"))}catch(e){}},3000),tell=w=>{clearTimeout(slow);const s=Date.now()-t0;if(s>5000)try{const p=h.callService("system_log","write",{message:"Huso page: "+m.type+" "+(m.do||"")+" "+w+" after "+(s/1000).toFixed(1)+" s",level:"warning",logger:"huso.page"});if(p&&p.catch)p.catch(()=>{})}catch(e){}};h.callWS(m).then(r=>(tell("answered"),this.say({id,type:"result",success:true,result:r===undefined?null:r})),e=>{tell("line dropped");if(e&&typeof e==="object"&&e.code!=null&&typeof e.code!=="number")this.say({id,type:"result",success:false,error:{code:e.code,message:e.message}});else this.close()})}'+
  'close(){if(this.readyState===3)return;this.readyState=3;if(this.onclose)this.onclose({})}}HubLine.OPEN=1;'+"</"+"script>";
 fetch(u.href,{cache:"no-cache"}).then(r=>r.ok?r.text():NO).then(t=>{
  t=t.replace(/,\s*location\.origin\)/g,()=>","+q(location.origin)+")").replace(/\blocation\.search\b/g,()=>q(u.search)).replace(/\blocation\.hash\b/g,()=>q(u.hash)).replace(/\blocation\.origin\b/g,()=>q(root)).replace(/\blocation\.host\b/g,()=>q(u.host)).replace(/\blocation\.protocol\b/g,()=>q(u.protocol))
   .replace(/localStorage\.getItem\("hassTokens"\)/g,()=>"'{\"access_token\":\"-\",\"refresh_token\":\"-\",\"expires\":9000000000000000}'").replace(/new WebSocket\(/g,"new HubLine(")
   .replace(/fetch\("videos\.json"/g,()=>"fetch("+q(dir+"videos.json")).replace(/(poster|src)="' \+ esc\(v\.id\)/g,(_,a)=>a+'="'+dir+"' + esc(v.id)")
   .replace(/<head>/i,()=>"<head>"+line);
  if(f.isConnected)f.srcdoc=t;}).catch(()=>{if(f.isConnected)f.srcdoc=NO;});};
  const BK = '<button class="bhs-bk" type="button" data-a="bk" data-noaway hidden></button>';
  const bkSay = (wrap, kind) => { const b = wrap.querySelector(".bhs-bk"); b.hidden = !kind; b.textContent = kind === "menu" ? "‹ Menu" : "‹ Back"; b.setAttribute("aria-label", kind === "menu" ? "Back to the Menu" : "Back"); };
  const menuWin = (any) => { const L = [window]; try { L.push(tDoc().defaultView); } catch (e) {} for (const w of L) try { if (typeof w.__husoToMenu === "function" && (any || w.__husoFromMenu === true)) return w; } catch (e) {} return null; };
  // __husoFromMenu answers for the page on screen, so it's read once this window is up. A page of the 3D home underneath (Upkeep, say) makes this an inner screen: "‹ Back" to it, and the X shuts it too
  const under3 = () => { try { return t3.page() || T3(".bzdv") || T3(".bzstat:not([hidden])") || null; } catch (e) { return null; } }; // 2.32: Devices and Home status too, so Add or reconnect a device has its Back
  let helpFrom = null; document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("[data-bzgh]")) { helpFrom = menuWin(); setTimeout(() => { helpFrom = null; }, 1500); } }, true); // Menu > Help > Get help: Help shuts itself first
  const toMenu = (w) => { try { w.__husoToMenu(); } catch (e) {} };
  // the X: this window is already shut; shut what it was opened over too, from the top down. A page with something unsaved asks first, and everything under it then stays.
  const leaveAll = (n = 0) => { const w = topSheet() || under3(); if (!w || n > 4) return; if (!w.matches(".bhx,#huso-page,#huso-pair")) { const x = [...w.querySelectorAll(".wx,[data-go=close],[data-bzhx],[aria-label^='Close']")].find((b) => b.getClientRects().length); if (x) x.click(); return; } if (w.askShut) w.askShut(); else { const x = w.querySelector(".bhs-x"); if (x) x.click(); } setTimeout(() => { if (!w.isConnected) leaveAll(n + 1); }, 80); };
  const HELP_CSS = `.bhx.bhhw{z-index:70}.bhh{padding-top:14px}.bhh p{margin:0 0 14px;color:#5A6472;font-size:15px}.bhh p.bad{margin-top:-8px;color:#A3261C;font-weight:700}.bhh label{display:block;margin:0 0 6px;font-weight:800}.bhh a{color:#13294B}.bhh p b{color:#0F1B2D;-webkit-user-select:text;user-select:text}
  .bhh textarea{display:block;width:100%;box-sizing:border-box;margin:0 0 16px;padding:12px;border:1.5px solid #8A93A0;border-radius:12px;background:#fff;color:#0F1B2D;font:16px/1.4 "Nunito Sans",system-ui,sans-serif;resize:vertical}.bhh textarea[aria-invalid]{border-color:#A3261C}
  .bhh details{margin:0 0 14px}.bhh summary{min-height:44px;display:flex;align-items:center;color:#13294B;font-weight:700;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
  .bhh dl{margin:0 0 16px;border-top:1px solid #E6DCCB;font-size:15px}.bhh dl div{display:flex;gap:12px;padding:9px 2px;border-bottom:1px solid #E6DCCB}.bhh dt{flex:none;width:38%;color:#5A6472}.bhh dd{flex:1;min-width:0;margin:0;overflow-wrap:anywhere}
  .bhh h3{margin:20px 0 8px;font-size:17px;font-weight:800}.bhh ol{margin:0 0 16px;padding-left:22px}.bhh li{margin:0 0 9px;padding-left:4px}
  .bhe-c{margin:0 0 6px}.bhh .bhe-c a{display:flex;align-items:center;gap:12px;min-height:54px;margin:0 0 8px;padding:8px 14px;box-sizing:border-box;border-radius:12px;background:#13294B;color:#fff;text-decoration:none}.bhe-c b{flex:1;min-width:0;overflow-wrap:anywhere}.bhe-c span{flex:none;font-size:15px}
  .bhew input{display:block;width:100%;height:50px;box-sizing:border-box;margin:0 0 14px;padding:0 12px;border:1.5px solid #8A93A0;border-radius:12px;background:#fff;color:#0F1B2D;font:16px "Nunito Sans",system-ui,sans-serif}.bhew input[aria-invalid]{border-color:#A3261C}.bhew input::placeholder{color:#6B7684}
  .bhew fieldset{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0;padding:0;border:0}.bhew legend{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}.bhew form p.bad{margin:0 0 12px}.bhew .bhx-b{justify-content:center;font-weight:700}
  .bh2-l{margin:0 0 16px;background:#fff;border:1px solid #E6DCCB;border-radius:14px;overflow:hidden}.bh2-r{display:flex;align-items:center;gap:12px;min-height:60px;padding:8px 14px;border-top:1px solid #EFE8DB;margin-top:-1px}.bh2-r div{flex:1;min-width:0}.bh2-r b,.bh2-r small{display:block;overflow-wrap:anywhere}.bh2-r small{color:#5A6472;font-size:15px}
  .bh2-r button{flex:none;min-height:48px;padding:0 4px;border:0;background:none;color:#A3261C;font:800 15px "Nunito Sans",system-ui,sans-serif;text-decoration:underline;text-underline-offset:3px;cursor:pointer}.bh2-r button:focus-visible{outline:3px solid #13294B;outline-offset:2px}.bhpw2 .bhx-b{justify-content:center;font-weight:700;margin-bottom:14px}
  .bhh .bhx-b{justify-content:center;text-align:center;font-weight:800;font-size:16px}.bhh :is(textarea,input,select,summary,a,button):focus-visible{outline:3px solid #13294B;outline-offset:2px}`;
  const HELP_TO = "support@husohome.co.uk", HELP_AT = "https://help.husohome.co.uk/send";
  let helpDraft = "";
  const hubNow = () => (window.__bushby && window.__bushby.hass && window.__bushby.hass()) || (peopleHome && peopleHome.hass); // the host dashboard has no 3D home to ask
  async function phoneKind() {
    const u = navigator.userAgent; let m;
    if (/iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return "iPad";
    if ((m = /iPhone OS (\d+(?:_\d+)*)/.exec(u))) return "iPhone, iOS " + m[1].replace(/_/g, ".");
    if ((m = /Android ([\d.]+)(?:; ([^;)]+))?/.exec(u))) {
      let v = m[1], k = (m[2] || "").replace(/ Build\/.*/, "").trim(); // newer browsers hide the model here ("K") and tell it when asked
      try { const h = await navigator.userAgentData.getHighEntropyValues(["model", "platformVersion"]); if (h.model) k = h.model; if (parseInt(h.platformVersion)) v = String(parseInt(h.platformVersion)); } catch (e) {}
      return [/^(K|wv)$/.test(k) ? "Android phone or tablet" : k, "Android " + v].filter(Boolean).join(", ");
    }
    return /Windows/.test(u) ? "Windows computer" : /Macintosh/.test(u) ? "Mac" : "Computer";
  }
  // Devices where nothing answers. A movement sensor in a quiet room looks the same, so it only counts after 14 days (as on Huso's own board).
  function deviceNames() {
    const h = hubNow(), by = {}, out = [];
    for (const id in h.states) {
      const e = (h.entities || {})[id], s = h.states[id]; if (!e || !e.device_id || e.hidden || e.platform === "mobile_app") continue;
      (by[e.device_id] = by[e.device_id] || []).push(s);
    }
    for (const d in by) {
      if (!by[d].every((s) => s.state === "unavailable")) continue;
      if (by[d].some((s) => /^(motion|occupancy|presence)$/.test((s.attributes || {}).device_class || "") && Date.now() - Date.parse(s.last_changed) < 14 * 864e5)) continue;
      const x = (h.devices || {})[d] || {}, n = x.name_by_user || x.name || (by[d][0].attributes || {}).friendly_name; if (n) out.push(String(n));
    }
    return out.sort((a, b) => a.localeCompare(b));
  }
  // 2.17: the bench is opened by its own address, which holds no home code, so Get help and Upgrades couldn't say which home they were from
  function benchCode() {
    if (location.protocol === "https:") return "";
    try { const c = codeOf((((hubNow() || {}).config) || {}).external_url || ""); if (/^huso-[a-z0-9]+$/.test(c)) return c; } catch (e) {} // 31 Dec 2026: a real home's hub knows its own address, so a wall tablet can say which home it is
    let n = "", b = false; try { n = ((hubNow() || {}).config || {}).location_name || ""; } catch (e) {} try { b = localStorage.getItem("husoBench") === "1"; } catch (e) {}
    return n === "Bench Home" || (b && !n) ? "huso-f2e0" : "";
  }
  async function helpFacts(o) {
    const h = homes().find((x) => x.id === rget("active")), at = o.url || (h && h.url), code = codeOf(at).startsWith("huso-") ? codeOf(at) : benchCode(), list = [];
    if (/^huso-[a-z0-9]+$/.test(code)) list.push(["Home code", code]); // never a private address
    let who = ""; try { who = (hubNow().user || {}).name || ""; } catch (e) {} if (who) list.push(["Signed in as", who]);
    list.push(["App version", await appVersion() || "not known"]);
    if (!o.url && window.__bzEngine) list.push(["Huso View version", window.__bzEngine]);
    list.push(["This device", await phoneKind()]);
    let live = false; try { const c = hubNow().connection; live = !o.url && !document.querySelector(".bh-lost") && navigator.onLine !== false && Object.keys(hubNow().states).length > 0 && (!c || c.connected !== false); } catch (e) {}
    if (!live) list.push(["Huso Hub", navigator.onLine === false || o.off ? "Not known, this device is offline" : "Not answering"]);
    else { const d = deviceNames(); list.push(["Huso Hub", "Answering"], ["Not responding", d.length ? d.slice(0, 15).join(", ") + (d.length > 15 ? " and " + (d.length - 15) + " more" : "") : "Nothing"]); }
    return list;
  }
  /* 28 Dec 2026 (Matt: one Help place): the 3D home's Help page opens this same Get help */ const getHelp = (topic) => { try { if (H.std) helpSheet({ topic: typeof topic === "string" ? topic : "" }, null); } catch (e) {} };

  /* 28 Dec 2026 (Matt: "Lets customers choose drop downs on what the issues are, along with recommendations on how to fix"). Rules from Matt:
     customers change their own batteries, guests are never asked to (Matt, 30 Dec 2026), so a guest sees no line about batteries; re-connecting: since 28 Dec 2026 the owner or host can do it
     themselves from a link on these cards (Matt: "refer to it with a link on help cards"), never offered to guests; radiator heads: press nothing (holding the middle button restarts pairing, the dial changes the room);
     sensors: one short press (two quick flashes = connected, one = not), never hold. Checked against SONOFF's manuals (TRVZB, SNZB-04P/05P, S60ZBTPG) and Lenovo's force-restart steps, 28 Dec 2026. No makes or product names. The chosen topic goes at the top of the message to Huso. */
  // [id, label, tries, who ("host" = hosts only), last line, example for the message box]. "Reconnect" only where Huso really can: radiators and sensors.
  const HELP_TOPICS = [
    ["heat", "Heating or a radiator", ["In Heating, check the room isn't set to Eco or Low, and that Away isn't on.", "Give it 15 minutes to warm up.", "If a radiator says it's not answering, don't press anything on it. Even a short press of its button changes its mode.", "If the boiler isn't firing at all, check it has power and its pressure gauge is in the green."], "", "Still not answering? Reconnect it yourself in a couple of minutes, or tell us below.", "The bedroom radiator won't warm up"],
    ["sensor", "A sensor not answering", ["A red dashed ring means a sensor hasn't checked in.", "Press its button once (don't hold it, holding it disconnects it).", "Two quick flashes means it's connected. One flash means it isn't.", "If the app shows its battery is low, please change it when you can. Not sure which battery it takes? Tell us below."], "", "One flash, or nothing? Reconnect it yourself in a couple of minutes, or tell us below.", "The hall door sensor shows a red dashed ring"],
    ["plug", "Lights or plugs", ["Make sure the wall switch or socket is on.", "Press the button on the plug once to switch it on or off by hand (don't hold it).", "A steady blue light on the plug means it's connected. A plug that's been unplugged can take a minute to come back."], "", "No blue light? Reconnect it yourself, or tell us below which one and what it does.", "The lounge lamp won't turn on from the app"],
    ["button", "A wireless button", ["Press the big button once, firmly, and give it a few seconds.", "Check the lamp or plug it works is switched on at the wall.", "Open Home status, then Devices, to see if it's working and how much battery it has.", "If you hold its small pairing button by mistake, it leaves your Huso Hub and needs reconnecting."], "", "Still nothing? Reconnect it yourself in a couple of minutes. Want it to do something else? Tell us below.", "The button by the sofa doesn't switch the lamp on"],
    ["boost", "Heating boost", ["A boost can't start while a window is open in that room. Close it, then boost again.", "\"Warm already\" means the room is set at least as warm as the boost.", "If somebody turns the radiator's dial or sets the room in the app, the boost ends in that room and their number stays.", "A radiator can take a few minutes to get the message. Huso keeps trying."], "", "Still cold? Tell us below which room.", "The boost didn't warm the lounge"],
    ["water", "Hot water", ["After 3 hours on, it rests for half an hour before you can switch it on again.", "In Holiday mode the timer waits. You can still use Boost.", "Huso only says when the water heats. The thermostat on your tank decides how hot it gets.", "If it says the hot water switch isn't answering, check it has power."], "", "Still not right? Tell us below what the Hot water page says.", "The water is cold in the morning"],
    ["scenes", "Scenes and lights", ["If a lamp didn't change, check it's switched on at the wall.", "A scene only changes the lights that are in it.", "\"Put it back\" works for 10 minutes after you tap a scene."], "", "Still not right? Tell us below which scene and which light.", "Film night doesn't dim the lounge lamp"],
    ["visitors", "Visitors", ["They sign in with the home code everybody here uses, and the sign-in name shown on their line in Visitors.", "If they hadn't chosen a password within an hour of being added, add them again.", "Access ends by itself, in your home's own time. Give access again lets them back in with the password they had."], "", "Still not right? Tell us below what they see on their phone.", "My house sitter can't sign in"],
    ["wifi", "Wi-Fi or internet", ["Turn the router off, wait 30 seconds, then turn it back on.", "Give it 5 minutes."], "", "Still down? Contact your broadband provider. Huso can't fix your internet, but it keeps your home running without it and catches up when it's back.", "", "noSend"],
    ["tablet", "The wall tablet", ["Keep it on its charger.", "If the screen is frozen, hold the tablet's power and volume-down buttons together for about 12 seconds until it turns off.", "Then press the power button to turn it back on. It opens Huso by itself."], "", "Still not working? Tell us below, or use the Huso app on your phone.", "The wall tablet screen is frozen"],
    ["tub", "The hot tub", ["The tub keeps running by itself even when Huso can't reach it.", "Check the tub's own panel shows a temperature.", "If the panel is blank, check the tub's power switch or trip."], "host", "Still not right? Tell us below what the tub's panel shows.", "The hot tub says it's not answering"],
    ["app", "The app or the 3D home", ["Close the app fully and open it again.", "Check your phone or tablet has internet."], "", "Still not right? Tell us below what you see.", "The 3D home won't load"],
    ["bins", "Bin day", ["Open Bin day and check the address.", "If the dates look old, tap Check now."], "", "Dates still wrong? Tell us below what's wrong.", "Bin day shows the wrong collection day"],
    ["energy", "Energy figures", ["Figures arrive about a day late.", "If it says your sign-in stopped working, reconnect your supplier in Settings."], "", "Still not right? Tell us below what you see.", "Yesterday's energy figures are missing"],
    ["other", "Something else", [], "", "", "Tell us what's wrong"]
  ];
  const TOPIC_NEEDS = { boost: "boost", water: "hot_water", scenes: "scenes", visitors: "visitors" }; // not offered in a home that doesn't have it
  const topicOk = (t, asked) => t[0] === asked || (!t[3] || hostPage) && (!TOPIC_NEEDS[t[0]] || pgHas[TOPIC_NEEDS[t[0]]] === true) && !(t[0] === "tub" && pgHas.tub === false) && !(t[0] === "button" && !hasButton());
  const hasButton = () => { try { const h = hubNow(); return Object.keys(h.states).some((i) => i.startsWith("event.") && (h.states[i].attributes || {}).device_class === "button"); } catch (e) { return true; } }; // only in a home that has one; if it can't tell, it's offered
  const PAIR_TOPICS = ["heat", "sensor", "plug", "button"]; // cards with a Reconnect a device link
  const pairOk = () => !(hostPage === "guest" || guestLogin);
  /* ---- huso-start 2.15 (bench, 29 Dec 2026): every finished page opens the same way, full screen over what's there, and closes itself ----
     Each page sends its own word when its X is pressed ({huso:"boost-close"} and so on), checked against the frame it came from.
     Layers on the wall tablet: over the 3D home the page sits above every sheet (75) but under the night dimming (90), so the tablet still
     dims and the first tap only wakes it; over Huso Host it sits above Quick access (1000). The battery stays on top of both. A tap inside
     the page counts as the tablet being used: without that it would dim, or load a new version, under somebody's finger. */
  const REFER_ON = false; // Recommend a friend (£25 each) stays out of sight until launch: this one word brings back its line and its page
  const PAGES = { // dir, closing word, title for screen readers, the hub's command that says it's there (none: Recommend a friend)
    hot_water: ["huso-hot-water", "hot-water-close", "Hot water", "hot_water"],
    visitors: ["huso-visitors", "visitors-close", "Visitors", "visitors"],
    pair: ["huso-pair", "pair-close", "Add or reconnect a device", "pair"],
    boost: ["huso-boost", "boost-close", "Heating boost", "boost"], scenes: ["huso-scenes", "scenes-close", "Scenes", "scenes"],
    heat: ["huso-heat", "heat-close", "Heat leaks", "heat_leaks"], refer: ["huso-refer", "refer-close", "Recommend a friend", ""], videos: ["huso-videos", "videos-close", "Help videos", ""],
    mode: ["huso-home-extras", "extras-close", "Goodnight and Away", "mode"], damp: ["huso-home-extras", "extras-close", "Damp", "damp"], boiler: ["huso-home-extras", "extras-close", "Boiler check", "boiler"],
    share: ["huso-share", "share-close", "Share Huso", ""], // 2.38 (31 Dec 2026): the website's QR code, never on a guest login
    support: ["huso-support", "support-close", "Huso support", "support"], people: ["huso-home-extras", "extras-close", "Who's home", "people"], energy_month: ["huso-home-extras", "extras-close", "Energy this month", "energy_month"], care_month: ["huso-home-extras", "extras-close", "Monthly report", "care_month"],
    notice: ["huso-host-extras", "extras-close", "Guest notice", "guest_notes"], reports: ["huso-host-extras", "extras-close", "Stay reports", "stay_report"], tub: ["huso-host-extras", "extras-close", "Hot tub care", "tub_care"]
  };
  if (0) setTimeout(() => fetch("/local/huso-videos/videos.json", { cache: "no-cache" }).then((r) => r.ok ? r.json() : null).then((d) => { H.vids = !!(d && d.sets && (d.sets.host || []).length); }).catch(() => {}), 1500); // 2.25: the host's Help videos, only when this hub has them
  const PG_HOME = ["mode", "boost", "hot_water", "scenes", "energy_month", "heat", "damp", "boiler", "people", "visitors", "support", "care_month"];
  const pgApp = () => hostPage === "host" || hostPage === "3d" ? "huso_host" : "huso_home";
  const PG_HOST = ["boost", "scenes", "notice", "tub", "support"];
  const pgHas = {}; let pgAt = 0, pgBusy = null; // which of them this hub answers for this login
  const pgAsk = () => pgBusy || (pgBusy = (async () => {
    if (!H.conn || hostPage === "guest" || guestLogin) return;
    let noRad = false;
    const cold = hostPage ? null : within(H.conn.sendMessagePromise({ type: pgApp() + "/cold", do: "view" }), 12000).then((v) => { pgHas.coldOn = (v || {}).on === true; }, () => {}); // for "3 alerts on" in Settings
    await Promise.all((hostPage ? PG_HOST : PG_HOME).map((k) => within(H.conn.sendMessagePromise({ type: pgApp() + "/" + PAGES[k][3], do: "view" }), 12000).then((v) => { if (k === "damp") pgHas.dampOn = (v || {}).on === true; if (k === "boiler") noRad = (v || {}).valves === 0; const c = Object.values((v || {}).can || {}); pgHas[k] = k === "mode" ? !c.length || (v.can.use !== false && c.some(Boolean)) : k === "tub" ? (v || {}).tub !== false : k !== "hot_water" || /^(ok|many)$/.test((v || {}).relay); }, // no hot water relay in this home: no line
      (e) => { const c = (e && (e.code || (e.error && e.error.code))) || ""; if (c === "unknown_command" || c === "unauthorized") pgHas[k] = false; }))); // a slow or lost answer changes nothing
    if (noRad) pgHas.boost = pgHas.boiler = pgHas.heat = false; // 2.39: a home with no radiator valves has no lines about heating
    await cold; pgAt = Date.now(); [window, document].forEach((t) => { try { t.dispatchEvent(new CustomEvent("huso-pages", { detail: { ...pgHas } })); } catch (e) {} });
  })().finally(() => { pgBusy = null; }));
  /* 2.19 (29 Dec 2026): for the 3D home's Menu and the hub pages. __husoHas(k): true or false once the hub has said if it answers page k for this login, undefined until then
     (event "huso-pages" on window and document each time it's known). __husoFacts(): a Promise of the same [[name, value], ...] that Get help sends. */
  window.__husoHas = (k) => hostPage ? undefined : pgHas[k]; window.__husoFacts = () => helpFacts({}).catch(() => []);
  /* 2.19: Tab stays inside the sheet or page that's on top (they all say aria-modal), round from the last button to the first. Escape reaches it too when the
     focus was lost, as when a button that was pressed is greyed out. The tour looks after its own keys. */
  const tabStops = (root) => [...root.querySelectorAll('button,a[href],input,select,textarea,summary,[tabindex]')].filter((x) => x.tabIndex >= 0 && !x.disabled && x.getClientRects().length && x.ownerDocument.defaultView.getComputedStyle(x).visibility !== "hidden" && !(x.type === "radio" && x.name && !x.checked && x.ownerDocument.querySelector(`input[name="${CSS.escape(x.name)}"]:checked`)));
  function loop(root, e) {
    const L = tabStops(root), a = root.ownerDocument.activeElement, go = (x) => { e.preventDefault(); if (x) x.focus(); }; if (!L.length) return go(null);
    if (!a || !root.contains(a) || a === root.ownerDocument.body) return go(e.shiftKey ? L[L.length - 1] : L[0]);
    if (e.shiftKey ? !L.some((x) => x !== a && a.compareDocumentPosition(x) & 2 && !x.contains(a)) : !L.some((x) => x !== a && a.compareDocumentPosition(x) & 4)) go(e.shiftKey ? L[L.length - 1] : L[0]);
  }
  /* where the focus goes when a sheet or page closes: back to what opened it; if that's hidden or gone (a line in the 3D home's Menu), to the sheet still open underneath, or to the Menu button */
  function focusBack(from) {
    if (from && from !== document.body && from.isConnected && from.getClientRects().length) return from.focus({ preventScroll: true });
    const w = topSheet(), e = w ? w.querySelector("h2[tabindex]") || w.querySelector(".bhs-x") : T3("#vMenu"); if (e && e.getClientRects().length) e.focus({ preventScroll: true });
  }
  const zOf = (x) => +getComputedStyle(x).zIndex || 0, topSheet = () => [...document.querySelectorAll('.bhx[aria-modal="true"],#huso-page,#huso-pair')].filter((x) => x.getClientRects().length).reduce((a, b) => (a && zOf(a) > zOf(b) ? a : b), null);
  document.addEventListener("keydown", (e) => {
    if (!e.isTrusted || !/^(Tab|Escape)$/.test(e.key) || document.getElementById("hstour")) return; const w = topSheet(); if (!w) return; const f = w.querySelector(":scope > iframe");
    if (e.key === "Tab") { if (!f) return loop(w, e); e.preventDefault(); f.contentWindow.focus(); return; }
    if (!f && !w.contains(document.activeElement)) { e.preventDefault(); e.stopImmediatePropagation(); w.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }
  }, true);
  function openPage(k, o) {
    const P = PAGES[k]; if (hostPage || !P || k === "refer" && !REFER_ON || !pairOk() || document.querySelector("#huso-pair,#huso-page")) return false;
    const w = document.createElement("div"), from = document.activeElement, below = topSheet() || under3(), app = pgApp(), q = new URLSearchParams({ app, v: ((window.__husoStart || {}).marks || {})[P[0]] || "2.22" }); w.id = k === "pair" ? "huso-pair" : "huso-page"; w.husoUnder = !!below; /* its first screen then says "‹ Back" */ w.setAttribute("role", "dialog"); w.setAttribute("aria-modal", "true"); w.setAttribute("aria-label", P[2]); w.setAttribute("data-no-back", ""); // the phone's Back button has its own line for it, below
    w.style.cssText = "position:fixed;inset:0;z-index:2147483100;background:#F4EFE6;box-sizing:border-box;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)";
    if (o && o.room) q.set("room", o.room); if (P[0] === "huso-host-extras") q.set("tab", k); if (o && o.device) q.set("device", o.device);
    const f = document.createElement("iframe"); f.title = P[2]; f.style.cssText = "display:block;border:0;width:100%;height:100%"; const at = `/local/${P[0]}/index.html?${q}${P[0] === "huso-home-extras" ? "#" + k : ""}`;
    const inner = (x) => { try { return f.contentDocument.getElementById(x); } catch (e) { return null; } };
    const shut = () => { if (!w.isConnected) return; w.remove(); removeEventListener("message", done); document.removeEventListener("keydown", key, true); focusBack(from); if (o && o.after) o.after(); };
    w.askShut = () => { const x = inner("x"); if (x) { x.click(); w.husoX = false; } else shut(); };
    const done = (e) => { if (e.source === f.contentWindow && e.origin === location.origin && e.data && e.data.huso === P[1]) { const all = w.husoX; shut(); if (all && below) leaveAll(); }
      else if (e.source === f.contentWindow && e.origin === location.origin && e.data && e.data.huso === "open-energy" && window.__bzEn && window.__bzEn.menu() === "ok") { shut(); window.__bzEn.open(); } }; // 2.22 (Matt: "You'd think this would take you to the connect energy supplier page")
    const key = (e) => { if (e.key !== "Escape" || document.querySelector(".bhhw")) return; e.preventDefault(); e.stopImmediatePropagation(); if (!inner("x")) return shut(); const c = f.contentWindow; if (typeof c.husoEsc === "function") c.husoEsc(); else c.document.body.dispatchEvent(new c.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); w.husoX = false; }; // the page's own Escape: one step back, then its own X, so pairing stops too and nothing typed is lost
    f.addEventListener("load", () => { if (!w.isConnected || !f.hasAttribute("srcdoc") && !f.hasAttribute("src")) return; // the empty frame, before the page is in it
      if (!inner("x")) { w.innerHTML = '<div class="bhx bhs" style="position:absolute"><div class="bhs-in"><div class="bhs-h">' + BK + '<h2></h2><button class="bhs-x" type="button" aria-label="Close"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14"/></svg></button></div><p>This page isn\'t on your Huso Hub yet.</p></div></div>'; w.querySelector("h2").textContent = P[2]; const x = w.querySelector(".bhs-x"); const mw = below ? null : menuWin(); bkSay(w, below ? "back" : mw ? "menu" : ""); w.querySelector(".bhs-bk").onclick = (e) => { e.stopPropagation(); shut(); if (!below) toMenu(mw); }; x.onclick = (e) => { e.stopPropagation(); shut(); if (below) leaveAll(); }; x.focus(); return; }
      f.contentWindow.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("button"); if (b && !b.closest("[data-foot]")) w.husoX = b.id === "x" && Date.now() - (w.escAt || 0) > 400; }, true); f.contentWindow.addEventListener("keydown", (e) => { if (e.key === "Escape") w.escAt = Date.now(); }, true); // the X shuts what's underneath too; anything else goes back to it
      ["pointerdown", "touchstart", "keydown", "wheel"].forEach((t) => f.contentWindow.addEventListener(t, () => { dispatchEvent(new Event("wheel")); }, { capture: true, passive: true })); f.contentWindow.addEventListener("keydown", (e) => { if (e.key === "Tab") loop(f.contentDocument.body, e); }, true); f.contentWindow.focus(); });
    try { H.app.css(); } catch (e) {} w.appendChild(f); document.body.appendChild(w); hubSrc(f, at); addEventListener("message", done); document.addEventListener("keydown", key, true); return true;
  }
  const openPair = () => openPage("pair");
  // A page's own "Get help" button: it posts {huso: "help", topic: "boost"} and Get help opens over the page, which stays as it was underneath
  addEventListener("message", (e) => { if (e.origin !== location.origin || !e.data || e.data.huso !== "help" || !pairOk()) return; if (![...document.querySelectorAll("iframe")].some((f) => f.contentWindow === e.source) && e.source !== window) return; helpSheet({ topic: String(e.data.topic || "") }, null); });
  window.__husoPage = openPage; // the Huso Host dashboard opens its pages through this
  window.__husoPair = (dev) => { if (pairOk()) openPage("pair", typeof dev === "string" && dev ? { device: dev } : null); }; // dev: the hub's id for a device, to open at its reconnect steps
  const HELP_TIPS_CSS = `.bhh [hidden]{display:none!important}.bhh-pick{appearance:none;-webkit-appearance:none;width:100%;min-height:48px;margin:6px 0 12px;padding:10px 40px 10px 12px;border:1.5px solid #8A93A0;border-radius:12px;background:#fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='9' fill='none' stroke='%2313294B' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1 1l6 6 6-6'/%3E%3C/svg%3E") no-repeat right 14px center;color:#0F1B2D;font:600 16px/1.3 "Nunito Sans",system-ui,sans-serif}
.bhh-tips{margin:0 0 16px;padding:14px 16px;border-radius:12px;background:#fff;border:1px solid #E6DCCB}.bhh-tips h3{margin:0 0 8px;font:800 16px/1.3 "Nunito Sans",system-ui,sans-serif;color:#0F1B2D}
.bhh-tips ol{margin:0 0 10px;padding-left:20px}.bhh-tips li{margin:4px 0;color:#0F1B2D}.bhh-tips p{margin:0;font-weight:700;color:#13294B}.bhh-pair{margin:12px 0 0;min-height:44px;padding:0 18px;border-radius:22px;border:1px solid #13294B;background:#fff;color:#13294B;font:700 15px/1 \"Nunito Sans\",system-ui,sans-serif;cursor:pointer}`;
  /* the 3D home's Help page (Menu > Help), wherever the 3D home is on this screen; Get help on its own if it isn't */
  function openHomeHelp(up) { const find = (d) => { try { const b = d.getElementById("bzHelpBtn"); if (b) return b; for (const f of d.querySelectorAll("iframe")) { const x = f.contentDocument && find(f.contentDocument); if (x) return x; } } catch (e) {} return null; }; const b = find(document); if (b) { b.click(); const w = b.ownerDocument.defaultView; if (up && typeof w.__husoBackTo === "function") w.__husoBackTo(up); } else helpSheet({}, up || null); } // 2.32: Help from Settings goes back to Settings
  function helpSheet(o, after) {
    if (document.querySelector(".bhhw")) return;
    if (!document.getElementById("bhh-css")) { const s = document.createElement("style"); s.id = "bhh-css"; s.textContent = HELP_CSS; document.head.appendChild(s); }
    const wrap = document.createElement("div"), from = document.activeElement; wrap.className = "bhx bhs bhhw"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-labelledby", "bhh-t");
    wrap.innerHTML = `<div class="bhs-in"><div class="bhs-h">${BK}<h2 id="bhh-t" tabindex="-1" style="outline:none">Get help</h2><button class="bhs-x" type="button" data-a="close" aria-label="Close Get help"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14"/></svg></button></div>
      <div class="bhh"><p>If someone could be hurt, call the emergency services first. Huso isn't an emergency service.</p>
      <label for="bhh-k">What's it about?</label><select id="bhh-k" class="bhh-pick" data-topic></select><div class="bhh-tips" id="bhh-tips" role="region" aria-live="polite" hidden></div>
      <label for="bhh-m">What's wrong?</label><textarea id="bhh-m" rows="5" maxlength="1000" placeholder="The bedroom radiator won't warm up" aria-describedby="bhh-e"></textarea><p id="bhh-e" class="bad" role="alert" hidden>Write a few words about what's wrong first.</p>
      <button class="bhx-b go" type="button" data-a="send" disabled>Send to Huso</button>
      <details data-sent><summary>What Huso gets with it</summary><dl id="bhh-d"></dl></details>
      <div data-later hidden><p role="alert"><b>Your message wasn't sent.</b> <span></span></p><button class="bhx-b" type="button" data-a="mail">Send it from my email instead</button><button class="bhx-b" type="button" data-a="copy">Copy the message</button><p>Huso's address is <a href="mailto:${HELP_TO}">${HELP_TO}</a>.</p></div></div></div>`;
    const under = document.querySelector("#huso-pair,#huso-page"); if (under) wrap.style.zIndex = String(+under.style.zIndex + 1); // over the page that asked for it
    const below = topSheet() || under3(); document.body.appendChild(wrap); const mw = below ? null : helpFrom || menuWin(); helpFrom = null; bkSay(wrap, below ? "back" : mw ? "menu" : "");
    const q = (x) => wrap.querySelector(x), m = q("#bhh-m"), dl = q("#bhh-d"), send = q("[data-a=send]"); let facts = [], busy = false;
    m.value = helpDraft;
    if (!document.getElementById("bhh-tips-css")) { const st = document.createElement("style"); st.id = "bhh-tips-css"; st.textContent = HELP_TIPS_CSS; document.head.appendChild(st); }
    const topics = () => { const k = q("#bhh-k"), was = k.value; k.innerHTML = `<option value="">Choose one</option>` + HELP_TOPICS.filter((t) => topicOk(t, was || o.topic)).map((t) => `<option value="${t[0]}">${esc(t[1])}</option>`).join(""); k.value = was; };
    topics(); const known = () => (wrap.isConnected ? topics() : removeEventListener("huso-pages", known)); addEventListener("huso-pages", known); if (Date.now() - pgAt > 6e5) pgAsk();
    const pick = q("#bhh-k"), tips = q("#bhh-tips"), topic = () => (HELP_TOPICS.find((t) => t[0] === pick.value) || [])[1] || "";
    pick.onchange = () => { const t = HELP_TOPICS.find((x) => x[0] === pick.value); m.placeholder = (t && t[5]) || "The bedroom radiator won't warm up"; const ns = !!(t && t[6] === "noSend"); [q("label[for=bhh-m]"), m, send, q("[data-sent]")].forEach((x) => { if (x) x.hidden = ns; }); if (ns) { q("#bhh-e").hidden = true; q("[data-later]").hidden = true; } if (!t || !t[2].length) { tips.hidden = true; tips.innerHTML = ""; return; }
      tips.innerHTML = `<h3>Try this first</h3><ol>${t[2].filter((x) => pairOk() || !/batter/i.test(x)).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>${t[4] ? `<p>${esc(t[4])}</p>` : ""}${PAIR_TOPICS.includes(t[0]) && pairOk() ? `<button type="button" class="bhh-pair" data-a="pair">Reconnect a device</button>` : ""}`; tips.hidden = false; };
    m.oninput = () => { helpDraft = m.value; if (m.value.trim()) { q("#bhh-e").hidden = true; m.removeAttribute("aria-invalid"); } };
    if (o.topic && HELP_TOPICS.some((t) => t[0] === o.topic)) { pick.value = o.topic; pick.onchange(); }
    helpFacts(o).catch(() => []).then((f) => { facts = f; dl.innerHTML = f.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join(""); send.disabled = false; });
    const said = () => (topic() ? "About: " + topic() + "\n\n" : "") + m.value.trim();
    const text = () => said() + (facts.length ? "\n\n---\n" + facts.map(([k, v]) => k + ": " + v).join("\n") : "");
    const ready = () => { if (m.value.trim()) return true; q("#bhh-e").hidden = false; m.setAttribute("aria-invalid", "true"); m.focus(); return false; };
    const close = () => { wrap.remove(); if (after) after(); else { focusBack(from); if (from && from.tagName === "IFRAME" && from.isConnected) from.contentWindow.focus(); } };
    wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    wrap.addEventListener("click", async (e) => {
      e.stopPropagation(); // the host dashboard listens to every button on the page
      const b = e.target.closest("button"); if (!b) return; const a = b.dataset.a;
      if (a === "close") { close(); if (below && b.classList.contains("bhs-x")) leaveAll(); }
      else if (a === "bk") { close(); if (mw) toMenu(mw); }
      else if (a === "pair") { if (!under || !under.isConnected) return void openPair(); close(); if (under.id !== "huso-pair") { under.askShut(); setTimeout(() => { if (!under.isConnected) openPair(); }, 60); } } // a page with something unsaved asks first and stays
      else if (a === "send" && !busy && ready()) {
        busy = true; send.disabled = true; send.textContent = "Sending…"; q("[data-later]").hidden = true;
        let why = "", j = {}; const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20000);
        try {
          const x = await fetch(HELP_AT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: said(), facts }), signal: stop.signal, credentials: "omit", referrerPolicy: "no-referrer" });
          j = await x.json().catch(() => ({}));
          if (!x.ok || !j.sent) why = x.status === 429 ? "Wait a minute, then try again." : "Try again, or use your own email.";
        } catch (e) { why = navigator.onLine === false ? "You're offline. Connect to the internet, then try again." : "Try again, or use your own email."; }
        clearTimeout(t); busy = false;
        if (!wrap.isConnected) { if (!why) helpDraft = ""; return; }
        send.disabled = false; send.textContent = "Send to Huso";
        if (why) { q("[data-later] span").textContent = why; q("[data-later]").hidden = false; return q("[data-later]").scrollIntoView({ block: "nearest" }); }
        helpDraft = ""; q("#bhh-t").textContent = "Message sent"; q(".bhh").innerHTML = `<p role="status">${j.ticket ? `Your ticket number is <b>${esc(j.ticket)}</b>.` : "We've got your request."}</p><p>${j.confirmed ? "We've emailed it to you too, and we'll reply there." : j.ticket ? "Keep a note of it. We'll be in touch." : "We'll be in touch."}</p><button class="bhx-b go" type="button" data-a="close">Done</button>`; q("#bhh-t").focus();
      } else if (a === "mail" && ready()) {
        const c = (facts.find((x) => x[0] === "Home code") || [])[1];
        const l = document.createElement("a"); l.href = `mailto:${HELP_TO}?subject=${encodeURIComponent("Huso help" + (c ? ", " + c : ""))}&body=${encodeURIComponent(text().replace(/\r?\n/g, "\r\n"))}`; l.hidden = true; wrap.appendChild(l); l.click(); l.remove();
      } else if (a === "copy" && ready()) {
        let ok = false; try { await navigator.clipboard.writeText(text()); ok = true; } catch (x) { const t = document.createElement("textarea"); t.value = text(); wrap.appendChild(t); t.select(); try { ok = document.execCommand("copy"); } catch (y) {} t.remove(); }
        b.textContent = ok ? "Copied" : "Couldn't copy. Take a screenshot instead"; setTimeout(() => { b.textContent = "Copy the message"; }, 4000);
      }
    });
    q("#bhh-t").focus({ preventScroll: true });
  }

  // Emergency card (23 Dec 2026, Matt: "Yeah, keep it, build it"): where the water, electricity and boiler are, and who to call. Kept in the hub's own
  // shared store, so everyone who signs in can read it, only somebody who can change the home can change it, and it's in the backups. A copy stays
  // on the phone, because a leak can take the hub or the internet with it. Homes only: in a let, a guest's login could read it.
  const EM = "huso_emergency", EM_AT = [["stopcock", "Water: main stop tap", "Under the kitchen sink, at the back"], ["fuse", "Electricity: fuse box", "In the hall cupboard"], ["boiler", "Boiler", "In the garage"]];
  const TEL = /^\+?[\d ()-]{3,20}$/;
  let em = null; // { conn, admin } once the hub has answered
  const emClean = (v) => { const o = v && typeof v === "object" ? v : {}, t = (x, n) => String(x == null ? "" : x).replace(/\s+/g, " ").trim().slice(0, n); const r = {}; EM_AT.forEach(([k]) => { r[k] = t(o[k], 200); }); r.people = (Array.isArray(o.people) ? o.people : []).map((p) => ({ who: t(p && p.who, 40), phone: t(p && p.phone, 20) })).filter((p) => p.who && TEL.test(p.phone)).slice(0, 4); return r; };
  const emCard = () => { try { return emClean(JSON.parse(store.get("emergency") || "{}")); } catch (e) { return emClean(); } };
  const emFilled = (c) => EM_AT.some(([k]) => c[k]) || c.people.length > 0;
  const emShown = () => H.std && !hostPage && !guestLogin && (!!em || emFilled(emCard()));
  async function setupEmergency(hass, conn, admin) {
    em = null; if (!H.std || hostPage) return; // the bench is a home and a let in one, so its guest switch is no reason to hide this
    try { const r = await conn.sendMessagePromise({ type: "frontend/get_system_data", key: EM }); store.set("emergency", r && r.value ? JSON.stringify(emClean(r.value)) : null); em = { conn, admin }; } catch (e) { return; } // an older hub: leave it out
    const look = () => { const sh = document.getElementById("sheet"); if (!sh || sh.hidden || !sh.classList.contains("bzwater") || sh.querySelector(".bh-em")) return; // the 3D home's own "Water detected"
      const b = document.createElement("button"); b.type = "button"; b.className = "bh-em"; b.textContent = "Where the stop tap is, and who to call"; b.style.cssText = "display:block;width:100%;min-height:50px;margin:12px 0 0;padding:0 14px;border:0;border-radius:12px;background:#13294B;color:#fff;font:700 16px 'Nunito Sans',system-ui,sans-serif;cursor:pointer"; b.onclick = () => emergencySheet(); sh.appendChild(b); };
    let sh; for (let i = 0; i < 240 && !(sh = document.getElementById("sheet")); i++) await new Promise((r) => setTimeout(r, 500)); if (sh) { new MutationObserver(look).observe(sh, { childList: true, attributes: true, attributeFilter: ["class", "hidden"] }); look(); }
  }
  const wetNow = () => { try { const h = hubNow(); return Object.keys(h.states).filter((i) => i.startsWith("binary_sensor.") && h.states[i].state === "on" && (h.states[i].attributes || {}).device_class === "moisture" && !((h.entities || {})[i] || {}).hidden).map((i) => h.states[i].attributes.friendly_name || i); } catch (e) { return []; } };
  // A leak alert was tapped: if something is still wet, this card is on top of the list of alerts. The hub's answer can come a little after the page.
  async function leakCard() { for (let i = 0; i < 40; i++) { if (em) { if (wetNow().length && emShown()) emergencySheet(); return; } await new Promise((r) => setTimeout(r, 500)); } }
  function emergencySheet(after) {
    if (document.querySelector(".bhew")) return;
    if (!document.getElementById("bhh-css")) { const s = document.createElement("style"); s.id = "bhh-css"; s.textContent = HELP_CSS; document.head.appendChild(s); }
    const wrap = document.createElement("div"), from = document.activeElement; wrap.className = "bhx bhs bhhw bhew"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-labelledby", "bhe-t");
    wrap.innerHTML = `<div class="bhs-in"><div class="bhs-h">${BK}<h2 id="bhe-t" tabindex="-1" style="outline:none"></h2><button class="bhs-x" type="button" data-a="close" aria-label="Close"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14"/></svg></button></div><div class="bhh"></div></div>`;
    const below = topSheet(); document.body.appendChild(wrap); const mw = below || !after ? null : menuWin(); // it also opens by itself, for a leak
    const q = (x) => wrap.querySelector(x), box = q(".bhh"), title = q("#bhe-t"); let editing = false, busy = false;
    const put = (t, html) => { title.textContent = t; box.innerHTML = html; bkSay(wrap, editing || below ? "back" : mw ? "menu" : ""); wrap.scrollTop = 0; title.focus({ preventScroll: true }); };
    const list = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
    const where = (v) => v ? ` <b>${esc(v)}.</b>`.replace(/([.!?])\.<\/b>/, "$1</b>") : "";
    const view = (said) => {
      editing = false; const c = emCard(), wet = wetNow(), can = !!(em && em.admin);
      // The same steps, in the same order, as the 3D home and Help (Matt, 30 Nov and 19 Dec 2026): look first, and only turn the water off for a real leak.
      put(wet.length ? "Water leak" : "Emergency card", `${said ? `<p role="status"><b>${esc(said)}</b></p>` : ""}${wet.length ? `<p class="bad" role="status">Wet now: ${esc(list(wet))}</p>` : ""}<p style="font-size:20px;font-weight:800;color:#A3261C">In danger? Get out and call 999 or 112.</p>
        ${c.people.length ? `<div class="bhe-c">${c.people.map((p) => `<a href="tel:${esc(p.phone.replace(/[^+\d]/g, ""))}"><b>Call ${esc(p.who)}</b><span>${esc(p.phone)}</span></a>`).join("")}</div>` : ""}
        <h3>If there's water</h3><ol><li>Look where the sensor is first. It may only be a splash. Don't touch wet sockets or anything electrical.</li>
        <li>If it's just a splash, or it's dry: wipe the sensor dry. Leave the water on.</li>
        <li>If there's a leak or a drip: turn off the water at the main stop tap. Turn it clockwise.${where(c.stopcock)}</li>
        <li>If water has reached anything electrical: switch the electricity off at the fuse box, but only if you can get to it without touching water.${where(c.fuse)}</li>
        <li>If you can't stop it, call a plumber.</li></ol>
        ${EM_AT.some(([k]) => c[k]) ? `<h3>Where things are</h3><dl>${EM_AT.filter(([k]) => c[k]).map(([k, l]) => `<div><dt>${l}</dt><dd>${esc(c[k])}</dd></div>`).join("")}</dl>` : ""}
        ${can ? `<button class="bhx-b${emFilled(c) ? "" : " go"}" type="button" data-a="edit">${emFilled(c) ? "Change this card" : "Add where things are and who to call"}</button>` : emFilled(c) ? "" : `<p>Ask whoever looks after Huso in your home to add where things are and who to call.</p>`}`);
    };
    const edit = () => {
      editing = true; const c = emCard(), rows = Array.from({ length: 4 }, (_, i) => c.people[i] || { who: "", phone: "" }), hint = ["Plumber", "Neighbour with a key", "Home insurance", "Someone else"];
      put("Change this card", `<p>Everyone who signs in to this home can see it. Don't write door or alarm codes here.</p><form novalidate>${EM_AT.map(([k, l, h]) => `<label for="bhe-${k}">${l}</label><input id="bhe-${k}" maxlength="200" value="${esc(c[k])}" placeholder="${h}">`).join("")}
        <h3>Who to call</h3>${rows.map((p, i) => `<fieldset><legend>${i + 1}</legend><input aria-label="Name ${i + 1}" data-who maxlength="40" value="${esc(p.who)}" placeholder="${hint[i]}"><input aria-label="Phone number ${i + 1}" data-tel type="tel" maxlength="20" value="${esc(p.phone)}" placeholder="Phone number"></fieldset>`).join("")}
        <p class="bad" role="alert" hidden></p><button class="bhx-b go" type="submit">Save</button><button class="bhx-b" type="button" data-a="back">Cancel</button></form>`);
      const f = q("form"), bad = (t, el) => { const e = q("form .bad"); e.textContent = t; e.hidden = false; if (el) { el.setAttribute("aria-invalid", "true"); el.focus(); } else e.scrollIntoView({ block: "nearest" }); };
      f.oninput = (e) => { e.target.removeAttribute("aria-invalid"); q("form .bad").hidden = true; };
      f.onsubmit = async (e) => {
        e.preventDefault(); if (busy) return; const v = { people: [] };
        EM_AT.forEach(([k]) => { v[k] = q("#bhe-" + k).value; });
        for (const r of f.querySelectorAll("fieldset")) { const w = r.querySelector("[data-who]"), t = r.querySelector("[data-tel]"), a = w.value.trim(), b = t.value.trim(); if (!a && !b) continue; if (!a) return bad("Add a name for that number.", w); if (!TEL.test(b)) return bad(`Check the phone number for ${a}.`, t); v.people.push({ who: a, phone: b }); }
        const c = emClean(v), b = q("[type=submit]"); busy = true; b.disabled = true; b.textContent = "Saving…";
        const ws = (m) => Promise.race([em.conn.sendMessagePromise(m), new Promise((_, no) => setTimeout(() => no("slow"), 15000))]);
        try { await ws({ type: "frontend/set_system_data", key: EM, value: c }); const r = await ws({ type: "frontend/get_system_data", key: EM }); if (JSON.stringify(emClean(r && r.value)) !== JSON.stringify(c)) throw 0; store.set("emergency", JSON.stringify(c)); busy = false; if (wrap.isConnected) view("Saved."); }
        catch (x) { busy = false; if (!wrap.isConnected) return; b.disabled = false; b.textContent = "Save"; bad("That wasn't saved. Check your home is online, then try again."); }
      };
    };
    const close = () => { wrap.remove(); if (after) after(); else focusBack(from); };
    const up = () => { if (busy) return; editing ? view() : close(); };
    wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); up(); } });
    wrap.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; const a = b.dataset.a; if (a === "close") { if (!busy) { close(); if (below) leaveAll(); } } else if (a === "back") up(); else if (a === "bk") { const m = !editing && !busy && mw; up(); if (m) toMenu(m); } else if (a === "edit") edit(); });
    view();
  }

  // Phones signed in (23 Dec 2026, for a lost or stolen phone). The hub knows every sign-in but not which phone it is, so each phone writes its
  // own name beside its sign-in, in that person's private store on the hub. A person can only see and end their own: the hub allows nothing else.
  // Ending a sign-in works at once. The phone's alerts are switched off too, or a stolen phone would go on showing them.
  let ph = null; // { conn, base } once a home is open
  const phKey = (id) => "huso_phone_" + id;
  const phList = async () => (await Promise.race([ph.conn.sendMessagePromise({ type: "auth/refresh_tokens" }), new Promise((_, no) => setTimeout(() => no("slow"), 15000))])).filter((t) => t.type === "normal");
  const phGet = async (id) => { try { const r = await ph.conn.sendMessagePromise({ type: "frontend/get_user_data", key: phKey(id) }); return (r && r.value) || {}; } catch (e) { return {}; } };
  async function setupPhones(hass, conn, base) {
    ph = null; if (!H.std || hostPage) return;
    ph = { conn, base };
    const write = async () => {
      try {
        const me = (await phList()).find((t) => t.is_current); if (!me || !ph || ph.conn !== conn) return;
        let p = null; for (const k of ["push:" + base]) try { p = JSON.parse(store.get(k)); } catch (e) {}
        const was = await phGet(me.id), now = { name: await phoneKind(), hook: (p && p.webhook_id) || null, dev: (p && p.device_name) || "" };
        if (was.name !== now.name || (was.hook || null) !== now.hook || (was.dev || "") !== now.dev) await conn.sendMessagePromise({ type: "frontend/set_user_data", key: phKey(me.id), value: now });
      } catch (e) {}
    };
    write(); setTimeout(write, 45000); // again once this phone's alerts are set up
  }
  const phWhen = (t) => { const d = new Date(t || NaN); if (isNaN(d)) return "Not used yet"; const m = (Date.now() - d) / 6e4, day = (x) => x.toDateString(), y = new Date(Date.now() - 864e5); return "Last used " + (m < 45 ? "just now" : (day(d) === day(new Date()) ? "today" : day(d) === day(y) ? "yesterday" : d.toLocaleDateString("en-GB", { day: "numeric", month: "long" })) + " at " + d.toTimeString().slice(0, 5)); };
  const phName = (t, x) => x.name || (/home-assistant\.io\/(android|iOS)/i.test(t.client_id || "") ? "Phone with the older app" : "A phone or computer we don't have a name for");
  async function phEnd(id) {
    const x = await phGet(id);
    await Promise.race([ph.conn.sendMessagePromise({ type: "auth/delete_refresh_token", refresh_token_id: id }), new Promise((_, no) => setTimeout(() => no("slow"), 15000))]);
    let quiet = !x.hook;
    if (x.hook && x.dev) for (let i = 0; i < 2 && !quiet; i++) try { // no address to send to any more; signing in again on that phone puts it back. Its name must stay: the hub makes the name of its alerts from it
      const r = await fetch(ph.base + "/api/webhook/" + encodeURIComponent(x.hook), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "update_registration", data: { app_data: { push_token: "signed-out", push_url: PUSH_URL }, app_version: "0", device_name: x.dev, manufacturer: "Huso", model: "Signed out", os_version: "" } }) });
      const j = r.ok ? await r.json().catch(() => null) : null; quiet = !!(j && j.device_name) || r.status === 410 || (r.ok && !j);
    } catch (e) {}
    try { await ph.conn.sendMessagePromise({ type: "frontend/set_user_data", key: phKey(id), value: null }); } catch (e) {}
    return quiet;
  }
  function phonesSheet(after) {
    if (document.querySelector(".bhpw2") || !ph) return;
    if (!document.getElementById("bhh-css")) { const s = document.createElement("style"); s.id = "bhh-css"; s.textContent = HELP_CSS; document.head.appendChild(s); }
    const wrap = document.createElement("div"), from = document.activeElement; wrap.className = "bhx bhs bhhw bhpw2"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-labelledby", "bh2-t");
    wrap.innerHTML = `<div class="bhs-in"><div class="bhs-h">${BK}<h2 id="bh2-t" tabindex="-1" style="outline:none">Phones signed in</h2><button class="bhs-x" type="button" data-a="close" aria-label="Close"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14"/></svg></button></div><div class="bhh"><p>One moment…</p></div></div>`;
    const below = topSheet(); document.body.appendChild(wrap); bkSay(wrap, below ? "back" : "");
    const box = wrap.querySelector(".bhh"); let sure = "", busy = false, tm = 0, items = [];
    const draw = (said, warn) => {
      const mine = items.filter((x) => x.t.is_current), others = items.filter((x) => !x.t.is_current);
      const row = (x) => `<div class="bh2-r"><div><b>${esc(phName(x.t, x.d))}</b><small>${x.t.is_current ? "This phone" : esc(phWhen(x.t.last_used_at || x.t.created_at))}</small></div>${x.t.is_current ? "" : `<button type="button" data-end="${esc(x.t.id)}" aria-label="${sure === x.t.id ? "Confirm: sign out" : "Sign out"} ${esc(phName(x.t, x.d))}"${busy ? " disabled" : ""}>${busy && sure === x.t.id ? "Signing out…" : sure === x.t.id ? "Tap again" : "Sign out"}</button>`}</div>`;
      box.innerHTML = `${said ? `<p role="status"${warn ? ` class="bad"` : ""}><b>${esc(said)}</b></p>` : ""}${said && !warn ? `<p>${peopleHome ? `Lost that phone? Change your password too, in case it's saved on it.</p><button class="bhx-b go" type="button" data-a="pw">Change my password</button>` : `Lost that phone? Ask whoever looks after Huso in your home for a new password too, in case it's saved on it.</p>`}` : ""}
        <p>These are your own sign-ins to this home. Lost a phone? Sign it out here. It stops working in Huso straight away.</p>
        <div class="bh2-l">${[...mine, ...others].map(row).join("")}</div>
        ${others.length > 1 ? `<button class="bhx-b out" type="button" data-a="all"${busy ? " disabled" : ""}>${sure === "all" ? (busy ? "Signing out…" : "Tap again to sign out everything else") : "Sign out everything except this one"}</button>` : ""}
        <p>Somebody else's phone? They sign in to Huso on another phone and do this there.</p>`;
    };
    const read = async () => { const l = (await phList()).sort((a, b) => Date.parse(b.last_used_at || b.created_at) - Date.parse(a.last_used_at || a.created_at)); items = await Promise.all(l.map(async (t) => ({ t, d: await phGet(t.id) }))); };
    const load = async (said, warn) => { try { await read(); } catch (e) { if (wrap.isConnected) box.innerHTML = `<div style="margin-top:18px;background:#fff;border:1px solid #E6DCCB;border-radius:16px;padding:16px"><p class="bad" role="alert" style="margin:0 0 12px">Couldn't reach your home just now.</p><button class="bhx-b go" type="button" data-a="again" style="margin:0">Try again</button></div>`; return; } if (wrap.isConnected) draw(said, warn); };
    const end = async (ids) => {
      busy = true; clearTimeout(tm); draw(); let loud = false, bad = false;
      for (const id of ids) try { if (!(await phEnd(id))) loud = true; } catch (e) { bad = true; }
      busy = false; sure = ""; await load(); const left = items.filter((x) => ids.includes(x.t.id)).length; if (!wrap.isConnected || !box.querySelector(".bh2-l")) return;
      draw(left || bad ? "That didn't work for every phone. Check the list and try again." : (ids.length > 1 ? "They're signed out." : "That phone is signed out.") + (loud ? " Its alerts couldn't be switched off, so it may still show them. Get help from Huso." : ""), !!(left || bad)); wrap.scrollTop = 0;
    };
    const close = () => { if (busy) return; clearTimeout(tm); wrap.remove(); if (after) after(); else focusBack(from); };
    wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    wrap.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b || b.disabled) return; const a = b.dataset.a, id = b.dataset.end || (a === "all" ? "all" : "");
      if (a === "bk") return close(); if (a === "close") { if (!busy) { close(); if (below) leaveAll(); } return; } if (a === "again") return load(); if (a === "pw") { close(); return peopleSheet("own", after); }
      if (!id) return;
      if (sure !== id) { sure = id; draw(); clearTimeout(tm); tm = setTimeout(() => { if (!busy) { sure = ""; if (wrap.isConnected) draw(); } }, 6000); const n = box.querySelector(id === "all" ? "[data-a=all]" : `[data-end="${CSS.escape(id)}"]`); if (n) n.focus(); return; }
      end(id === "all" ? items.filter((x) => !x.t.is_current).map((x) => x.t.id) : [id]);
    });
    wrap.querySelector("h2").focus({ preventScroll: true }); load();
  }

  async function testAlerts(b) {
    const t = b.querySelector("small"); if (b.dataset.busy || !H.conn) return;
    b.dataset.busy = "1"; t.setAttribute("role", "status"); t.classList.remove("bad"); t.textContent = "Sending…";
    try {
      const r = await H.conn.sendMessagePromise({ type: "huso_home/test_alert" }), n = Math.max(0, Math.round(+(r && r.sent) || 0));
      if (r && r.care === false) { t.textContent = "Phone alerts come with Huso Care."; return; } // nothing was sent, so nothing says it was
      t.textContent = n ? `Sent to ${n} ${n === 1 ? "phone" : "phones"}. Check yours.` : "No phones get alerts yet";
    } catch (e) {
      const c = (e && (e.code || (e.error && e.error.code))) || "";
      t.textContent = c === "unknown_command" ? "Not on this hub yet" : "Didn't send. Try again"; t.classList.add("bad");
    } finally { delete b.dataset.busy; }
  }

  window.__husoBack.find(() => { const w = document.querySelector("#huso-page,#huso-pair"); return w && w.askShut ? [{ key: "husopage", lv: 3, close: () => { const f = w.querySelector("iframe"), c = f && f.contentWindow; if (c && typeof c.husoEsc === "function") { c.husoEsc(); w.husoX = false; } else w.askShut(); } }] : []; });
  /* once a home is open and its login is known */
  let homeOn = null;
  async function homeExtras(hass, base, conn) {
    if (homeOn === conn || guestLogin || hostPage === "guest") return; homeOn = conn; H.conn = conn; H.std = false; Object.keys(pgHas).forEach((k) => { delete pgHas[k]; });
    if (hostPage) { if (hostPage === "host") { H.std = true; window.__husoGetHelp = getHelp; } return; } // a host's pages are the dashboard's own; only Get help is the app's
    await pgAsk(); if (!Object.keys(pgHas).some((k) => pgHas[k] === true) || H.conn !== conn) return;
    H.std = true; window.__husoGetHelp = getHelp; setupEmergency(hass, conn, !!peopleHome); setupPhones(hass, conn, base);
    dispatchEvent(new CustomEvent("huso-pages", { detail: { ...pgHas } }));
  }
  // A guest's Settings (18 Dec 2026, Matt: "guests can see this!!!"): the app version and Sign out, and their other homes if they have any.
  // Never the host's People, phone alerts or Alerts & automations. A host in Guest view sees the same page, without being signed out by it.
  let guestLogin = false;
  function guestSheet() {
    const look = hostPage === "guest", list = look ? [] : homes(), act = rget("active"), from = document.activeElement;
    const group = (title, rows) => rows.length ? `<section class="bhs-g"><h3>${title}</h3><div class="bhs-l">${rows.map((h) => `<div class="bhs-i">${h}</div>`).join("")}</div></section>` : "";
    const nm = (h) => esc(h.name || codeOf(h.url)), wrap = document.createElement("div"); wrap.className = "bhx bhs"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-label", "Settings");
    wrap.innerHTML = `<div class="bhs-in"><div class="bhs-h"><h2>Settings</h2><button class="bhs-x" type="button" data-a="close" aria-label="Close"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14"/></svg></button></div>
      ${group("Your homes", list.length > 1 ? list.map((h) => h.id === act ? `<div class="bhs-r"><b>${nm(h)}</b><small>This home</small></div>` : setRow("open", nm(h), "Switch", ` data-open="${esc(h.id)}"`)) : [])}
      ${group("About", [`<div class="bhs-r"><b>App version</b><small data-ver></small></div>`])}
      <button class="bhs-out" type="button" data-a="out"${look ? " disabled" : ""}>Sign out of this home</button></div>`;
    document.body.appendChild(wrap); appVersion().then((v) => { wrap.querySelector("[data-ver]").textContent = v; });
    const close = () => { wrap.remove(); document.removeEventListener("keydown", k); if (from && from.isConnected) from.focus(); }, k = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", k);
    wrap.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b || b.disabled) return; if (b.dataset.open) { rset("active", b.dataset.open); return go("?home=" + encodeURIComponent(b.dataset.open)); } if (b.dataset.a === "out") signOut(); else if (b.dataset.a === "close") close(); });
    wrap.querySelector(".bhs-x").focus({ preventScroll: true });
  }
  // Hosts have one Settings page, on the dashboard (Matt, 18 Dec 2026: "this whole settings page actually can come off the 3D model for host
  // logins and just go straight onto the dashboard"). There, what belongs to the app and this phone is put inside that page: slot.
  let inPage = null;
  document.addEventListener("huso-slot", (e) => {
    if (hostPage !== "host") return;
    rset("slot:" + rget("active"), "1");
    if (e.detail.fresh || !inPage) { inPage = null; homeSheet(e.detail.slot); } else e.detail.slot.appendChild(inPage);
  });
  document.addEventListener("huso-people", (e) => { if (hostPage !== "host" || !peopleHome) return; e.preventDefault(); peopleSheet(e.detail, (note) => document.dispatchEvent(new CustomEvent("huso-people-done", { detail: note }))); });
  // 30 Dec 2026 (Matt: "needs to be added to settings, Huso Home and Huso Host, not guest"): whether this phone shares home or out. Only in the phone app, which puts __husoPresence there a moment after it opens.
  const shareWire = (wrap) => {
    let n = 0; const find = () => { try { for (let w = window; ; w = w.parent) { const p = w.__husoPresence; if (p && typeof p.set === "function") return p; if (w === w.parent) return null; } } catch (e) { return null; } };
    const look = () => {
      const P = find(), g = wrap.querySelector('[data-g="phone"]'); if (!g || g.querySelector("[data-share]") || (n && !wrap.isConnected)) return;
      if (!P) { if (++n < 60) setTimeout(look, 500); return; }
      const at = hostPage ? "at the house" : "home", d = document.createElement("div"); d.className = "bhs-i";
      d.innerHTML = `<div style="display:flex;align-items:center;gap:14px;padding:12px 16px;min-height:56px;box-sizing:border-box"><div style="flex:1;min-width:0"><b style="display:block">Share whether I'm ${at}</b><small style="display:block;line-height:1.4;margin-top:2px;white-space:normal;text-align:left" role="status"></small></div><button type="button" role="switch" data-share data-huso-free aria-label="Share whether I'm ${at}" style="flex:none;position:relative;width:52px;height:44px;border:0;padding:0;background:none;cursor:pointer"><i style="position:absolute;left:0;top:7px;width:52px;height:30px;border-radius:15px"></i><i style="position:absolute;top:10px;width:24px;height:24px;border-radius:12px;background:#fff"></i></button></div>`;
      const b = d.querySelector("[data-share]"), say = d.querySelector("small"), [bar, knob] = b.children, WHAT = `Only "${hostPage ? "there" : "home"}", "out" or "nearly ${hostPage ? "there" : "home"}" goes to ${hostPage ? "the" : "your"} hub, never where you are.`;
      const show = (t) => { const on = !!P.on(); b.setAttribute("aria-checked", String(on)); bar.style.background = on ? "#13294B" : "#8C8577"; knob.style.left = on ? "25px" : "3px"; say.textContent = t || WHAT; };
      b.onclick = async (e) => { e.stopPropagation(); if (b.disabled) return; b.disabled = true; let r; try { r = await P.set(b.getAttribute("aria-checked") !== "true"); } catch (x) { r = "Couldn't change it. Try again."; } b.disabled = false; show(r === "ok" ? "" : String(r || "Couldn't change it. Try again.")); };
      show(); g.querySelector(".bhs-l").appendChild(d); g.hidden = false;
    };
    look();
  };
  function homeSheet(slot) {
    const inside = slot instanceof Element;
    if (!inside && document.querySelector(".bhs:not(.inpage)")) return;
    if (hostPage === "guest" || guestLogin) return guestSheet();
    const list = homes(), act = rget("active"), A = alertsPage(), from = document.activeElement;
    const item = (html) => `<div class="bhs-i">${html}</div>`, nm = (h) => esc(h.name || codeOf(h.url));
    const group = (id, title, rows) => `<section class="bhs-g" data-g="${id}"${rows.length ? "" : " hidden"}><h3>${title}</h3><div class="bhs-l">${rows.map(item).join("")}</div></section>`;
    const cog = !inside && !hostPage && H.std;
    const pgRow = (k, name, say) => pgHas[k] ? setRow("page", name, say, ` data-page="${k}"`) : "";
    const cogPages = () => ({ // the same four groups, in the same order, as the wall tablet
      heat: [pgHas.boiler === false && pgHas.boost === false ? "Energy" : "Energy and heating", [peopleHome && pgRow("boost", "Heating boost", "Temperature and rooms"), pgRow("energy_month", "Energy this month", "Use and target"), pgRow("heat", "Heat leaks", "Which rooms lose heat"), pgRow("damp", "Damp", "Rooms and alert"), pgRow("boiler", "Boiler check", "Is it warming?")]],
      alerts: ["Alerts and devices", [A && setRow("auto", "Alerts &amp; automations", alertsOn(A)), peopleHome && setRow("testme", "Test my alerts", "Send one"), peopleHome && setRow("pair", "Add or reconnect a device", "Step by step"), emShown() && setRow("emerg", "Emergency card", emFilled(emCard()) ? "" : "Not filled in")]],
      people: ["People and sign-in", [pgRow("people", "Who's home", "Who's in or out"), peopleHome && setRow("people", "People in this home", ""), pgRow("visitors", "Visitors", "Access for a few days"), peopleHome && setRow("pw", "Change your password", ""), ph && setRow("signed", "Phones signed in", "")]],
      about: ["Help and about", [setRow("help3d", "Help", "How-to and Get help"), pgRow("care_month", "Monthly report", "How your home did"), pgRow("support", "Huso support", "What we can see, on or off"), setRow("page", "Share Huso", "A code for a friend to scan", ' data-page="share"'), `<div class="bhs-r"><b>App version</b><small data-ver></small></div>`, peopleOrHome() && `<div class="bhs-r"><b>Huso View version</b><small>${homeVersion()}</small></div>`]]
    });
    const yours = () => group("homes", "Your homes", [...list.map((h) => h.id === act ? `<div class="bhs-r"><b>${nm(h)}</b><small>This home</small></div>` : setRow("open", nm(h), "Switch", ` data-open="${esc(h.id)}"`)), list.length > 1 && setRow("all", "All homes", ""), setRow("add", "Add a home", "")].filter(Boolean));
    const cogHtml = () => { const pg = cogPages(); Object.keys(pg).forEach((k) => { pg[k][1] = pg[k][1].filter(Boolean); });
      const more = (k) => pg[k][1].length ? setRow("more", pg[k][0], "", ` data-more="${k}"`) : "";
      return `<div data-at="">${group("phone", "This phone", webAlerts ? [setRow("alerts", "Alerts on this iPhone", "Off")] : [])}
        ${group("home", "This home", [more("heat"), more("alerts"), more("people"), more("about")].filter(Boolean))}${yours()}
        <button class="bhs-out" type="button" data-a="out">Sign out of this home</button></div>${Object.keys(pg).map((k) => `<div data-at="${k}" hidden>${group("in-" + k, pg[k][0], pg[k][1])}</div>`).join("")}`; };
    const wrap = document.createElement("div"); wrap.className = inside ? "bhs inpage" : "bhx bhs"; if (cog) wrap.classList.add("bhs-cog"); if (!inside) { wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-label", "Settings"); }
    wrap.innerHTML = `<div class="bhs-in"><div class="bhs-h"${inside ? " hidden" : ""}>${BK}<h2 tabindex="-1" style="outline:none">Settings</h2><button class="bhs-x" type="button" data-a="close" aria-label="Close"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14"/></svg></button></div>
      ${cog ? `<div class="bhs-cogb">${cogHtml()}</div></div>` : `${group("you", "You", peopleHome ? [setRow("pw", "Password", "Change")] : [])}
      ${group("phone", "This phone", webAlerts ? [setRow("alerts", "Alerts on this iPhone", "Off")] : [])}
      ${group("home", "This home", inside ? [] : [hostPage && hostPage !== "guest" && setRow("flip", hostPage === "host" ? "3D home" : "Host dashboard", "Open"), hostPage && hostPage !== "guest" && has3dHome && setRow("guest", "What guests see", "Open"), peopleHome && setRow("people", "People", ""), A && !hostPage && setRow("auto", "Alerts &amp; automations", alertsOn(A))].filter(Boolean))}
      ${group("homes", "Your homes", [...list.map((h) => h.id === act ? `<div class="bhs-r"><b>${nm(h)}</b><small>This home</small></div>` : setRow("open", nm(h), "Switch", ` data-open="${esc(h.id)}"`)), list.length > 1 && setRow("all", "All homes", ""), setRow("add", "Add a home", "")].filter(Boolean))}
      ${group("about", hostPage === "host" ? "Help and about" : "About", [hostPage === "host" && H.std && setRow("help", "Get help", "Message Huso"), `<div class="bhs-r"><b>App version</b><small data-ver></small></div>`, peopleOrHome() && hostPage !== "host" && `<div class="bhs-r"><b>3D home version</b><small>${homeVersion()}</small></div>`].filter(Boolean))}
      <button class="bhs-out" type="button" data-a="out">Sign out of this home</button></div>`}`;
    const mw = inside ? null : menuWin(); bkSay(wrap, mw ? "menu" : ""); let cogAt = "";
    const cogShow = (k, focus) => { cogAt = k; wrap.querySelectorAll("[data-at]").forEach((x) => { x.hidden = x.dataset.at !== k; }); const g = k && wrap.querySelector(`[data-at="${k}"] h3`); wrap.querySelector(".bhs-h h2").textContent = g ? g.textContent : "Settings"; if (g) g.hidden = true; bkSay(wrap, k ? "back" : mw ? "menu" : ""); wrap.scrollTop = 0; if (focus) ((!k && wrap.querySelector(`[data-more="${focus}"]`)) || wrap.querySelector(".bhs-h h2")).focus({ preventScroll: true }); window.__husoBack.check(); };
    const cogBack = (at) => { homeSheet(); const m = at && document.querySelector(`.bhs [data-more="${at}"]`); if (m) m.click(); };
    const cogAgain = () => { if (!cog) return; const was = JSON.stringify(pgHas); pgAsk().then(() => { if (!wrap.isConnected || JSON.stringify(pgHas) === was || wrap.querySelector(".bhs-box :focus")) return; const at = cogAt, y = wrap.scrollTop; wrap.querySelector(".bhs-cogb").innerHTML = cogHtml(); cogShow(at); dress(); wrap.scrollTop = y; }); };
    if (inside) { inPage = wrap; slot.appendChild(wrap); } else document.body.appendChild(wrap);
    const count = () => { const b = wrap.querySelector("[data-a=people] small"); if (b) peopleCount().then((n) => { b.textContent = n || ""; }).catch(() => {}); };
    const dress = () => { alertsCheck(wrap); lockSwitch(wrap); shareWire(wrap); count(); appVersion().then((v) => { wrap.querySelector("[data-ver]").textContent = v; }); };
    dress(); cogAgain();
    const close = () => { if (inside) return; wrap.remove(); document.removeEventListener("keydown", esck); if (from && from.isConnected) from.focus(); };
    const esck = (e) => { if (!wrap.isConnected) return document.removeEventListener("keydown", esck); if (e.key === "Escape" && !document.querySelector("#huso-pair,#huso-page") && ![...document.querySelectorAll(".bhx")].some((x) => x !== wrap)) { if (cogAt) cogShow("", cogAt); else close(); } };
    if (!inside) document.addEventListener("keydown", esck);
    const back = (a) => () => { if (!wrap.isConnected) return; count(); const b = wrap.querySelector(`[data-a=${a}]`); if (b) b.focus(); };
    wrap.addEventListener("click", (e) => {
      if (hostPage === "host") e.stopPropagation(); // the dashboard listens to every button on the page
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.a === "flip") return flip();
      if (b.dataset.a === "guest") return seeAsGuest();
      if (b.dataset.open) { rset("active", b.dataset.open); return go("?home=" + encodeURIComponent(b.dataset.open)); }
      const a = b.dataset.a;
      if (a === "all") go("?view=homes"); else if (a === "add") go("?view=add"); else if (a === "out") signOut();
      else if (a === "people") peopleSheet("", back("people")); else if (a === "pw") peopleSheet("own", back("pw"));
      else if (a === "more") cogShow(b.dataset.more, true); else if (a === "bk") { if (cogAt) cogShow("", cogAt); else { close(); toMenu(mw); } }
      else if (a === "page") openPage(b.dataset.page); else if (a === "pair") openPage("pair"); else if (a === "testme") testAlerts(b); else if (a === "help") helpSheet({}, back("help"));
      else if (a === "help3d") { const at = cogAt; close(); setTimeout(() => openHomeHelp(() => cogBack(at)), 60); } else if (a === "emerg") emergencySheet(back("emerg")); else if (a === "signed") phonesSheet(back("signed"));
      else if (a === "auto") { const at = cogAt; close(); if (cog) window.__bushbyBack = Object.assign(() => cogBack(at), { back: true }); A.open("alert"); }
      else if (a === "alerts") { close(); webAlerts(); } else if (a === "close") close();
    });
    if (!inside) wrap.querySelector(".bhs-x").focus({ preventScroll: true });
  }

  // The overview: one card per home with what needs attention. Each home is read once (states only) and then
  // disconnected; the page refreshes every 2 minutes while it's open, and whenever the app comes back to the front.
  const NOT_ROOM = /processor|cpu|\bpi\b|printer|nozzle|\bbed\b|spa|hot tub|outdoor|outside|fridge|freezer|chip|device temp|gateway|router|weather|ams/i;
  function summarise(states, cfg, extra) {
    const S = {}; states.forEach((x) => { S[x.entity_id] = x; });
    const dc = (x) => (x.attributes && x.attributes.device_class) || "";
    const nm = (x) => (x.attributes && x.attributes.friendly_name) || x.entity_id;
    const dom = (x) => x.entity_id.split(".")[0];
    const bs = states.filter((x) => dom(x) === "binary_sensor");
    const leaks = bs.filter((x) => dc(x) === "moisture" && x.state === "on");
    const smoke = bs.filter((x) => ["smoke", "carbon_monoxide", "gas"].includes(dc(x)) && x.state === "on");
    const openings = bs.filter((x) => ["door", "window", "opening", "garage_door"].includes(dc(x)) && !NOT_ROOM.test(nm(x) + " " + x.entity_id));
    const open = openings.filter((x) => x.state === "on");
    const clim = states.filter((x) => dom(x) === "climate" && !NOT_ROOM.test(nm(x) + " " + x.entity_id));
    let temps = clim.map((x) => +x.attributes.current_temperature).filter((v) => isFinite(v) && v > -30 && v < 60);
    if (!temps.length) temps = states.filter((x) => dom(x) === "sensor" && dc(x) === "temperature" && !NOT_ROOM.test(nm(x) + " " + x.entity_id)).map((x) => +x.state).filter((v) => isFinite(v) && v > -30 && v < 60);
    const heating = clim.filter((x) => x.attributes.hvac_action === "heating").length;
    const watch = states.filter((x) => (dom(x) === "climate" || (dom(x) === "binary_sensor" && ["door", "window", "opening", "moisture", "smoke", "carbon_monoxide", "gas"].includes(dc(x))) || (dom(x) === "sensor" && ["temperature", "humidity"].includes(dc(x)))) && !NOT_ROOM.test(nm(x) + " " + x.entity_id));
    const offline = watch.filter((x) => x.state === "unavailable");
    const low = states.filter((x) => dom(x) === "sensor" && dc(x) === "battery" && !/_battery_level$/.test(x.entity_id) && !/phone|tablet|\btb\d|\bsm-|pixel|iphone|ipad|bushby/i.test(nm(x)) && isFinite(+x.state) && +x.state < 20);
    const guests = S["input_boolean.guests_staying"];
    const cal = states.find((x) => dom(x) === "calendar" && /airbnb|booking|guest/i.test(x.entity_id + " " + nm(x)));
    const wx = states.find((x) => dom(x) === "weather");
    const tz = (cfg && cfg.time_zone) || undefined;
    const day = (t) => { try { return new Date(String(t).replace(" ", "T")).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: tz }); } catch (e) { return ""; } };
    let level = "ok", line = "All fine";
    if (leaks.length) { level = "bad"; line = "Water leak: " + leaks.map(nm).join(", "); }
    else if (smoke.length) { level = "bad"; line = "Alarm going off: " + smoke.map(nm).join(", "); }
    else if (offline.length || low.length || open.length) { level = "warn"; line = [open.length ? open.length + (open.length === 1 ? " door or window open" : " doors or windows open") : "", offline.length ? offline.length + " not responding" : "", low.length ? low.length + " low " + (low.length === 1 ? "battery" : "batteries") : ""].filter(Boolean).join(" · "); }
    const chips = [];
    if (temps.length) { const lo = Math.min(...temps), hi = Math.max(...temps); const L = Math.round(lo), H = Math.round(hi); chips.push([(L === H ? L : L + "–" + H) + "° inside", lo < 8 ? "r" : ""]); }
    if (wx && isFinite(+wx.attributes.temperature)) chips.push([(+wx.attributes.temperature).toFixed(0) + "° outside", ""]);
    if (clim.length) chips.push([heating ? heating + (heating === 1 ? " room heating" : " rooms heating") : "heating off", ""]);
    if (openings.length) if (!open.length) chips.push(["doors closed", ""]);
    if (leaks.length || states.some((x) => dom(x) === "binary_sensor" && dc(x) === "moisture")) chips.push([leaks.length ? "water leak" : "no leaks", leaks.length ? "r" : ""]);
    // Airbnb: only "Reserved" events are guests ("Airbnb (Not available)" is a blocked date, not a stay)
    const stays = (extra && extra.stays) || [];
    const now = Date.now(), cur = stays.find((e) => e.s <= now && e.e > now), next = stays.find((e) => e.s > now);
    if (cur || (guests && guests.state === "on")) chips.push([cur ? "guests in until " + day(cur.end) : "guests in", ""]);
    else if (guests || cal) chips.push([next ? "next guests " + day(next.start) : "no bookings in the next 60 days", ""]);
    return { level, line, chips };
  }
  async function readHome(h) {
    const ns = ROOT + "h:" + h.id + ":";
    const raw = localStorage.getItem(ns + "tokens");
    if (!raw) return { level: "off", line: "Signed out. Tap to sign in again.", chips: [] };
    const saveT = (t) => { try { t ? localStorage.setItem(ns + "tokens", JSON.stringify(t)) : localStorage.removeItem(ns + "tokens"); } catch (e) {} };
    let auth0;
    try { auth0 = await HAWS.getAuth({ hassUrl: h.url, saveTokens: saveT, loadTokens: async () => JSON.parse(raw) }); }
    catch (e) { return e === HAWS.ERR_INVALID_AUTH ? { level: "off", line: "Signed out. Tap to sign in again.", chips: [] } : { level: "off", line: "Can't reach this home right now. If it uses Tailscale, switch Tailscale on.", chips: [] }; }
    let altsH = []; try { altsH = JSON.parse(localStorage.getItem(ns + "alts") || "[]"); } catch (e) {}
    const urls = [auth0.data.hassUrl, h.url, ...altsH].filter((u, i, a) => u && u.startsWith("https://") && a.indexOf(u) === i);
    let conn = null, lastErr = null;
    for (const u of urls) {
      const a = u === auth0.data.hassUrl ? auth0 : new HAWS.Auth({ ...auth0.data, hassUrl: u }, saveT);
      try { conn = await Promise.race([HAWS.createConnection({ auth: a, setupRetry: 0 }), new Promise((_, r) => setTimeout(() => r("timeout"), 9000))]); break; }
      catch (e) { lastErr = e; if (e === HAWS.ERR_INVALID_AUTH) break; }
    }
    if (!conn) {
      if (lastErr === HAWS.ERR_INVALID_AUTH) return { level: "off", line: "Signed out. Tap to sign in again.", chips: [] };
      return { level: "off", line: "Can't reach this home right now. If it uses Tailscale, switch Tailscale on.", chips: [] };
    }
    try {
      if (h.id === rget("active")) notesNow(conn);
      if (!leaving && await unseen(conn, h.id) && document.getElementById("bh-over") && !leaving) { try { sessionStorage.setItem(ROOT + "tap", h.id); } catch (e) {} go("?home=" + encodeURIComponent(h.id)); }
      const [states, cfg] = await Promise.all([conn.sendMessagePromise({ type: "get_states" }), HAWS.getConfig(conn).catch(() => null)]);
      const extra = { stays: [] };
      const cal = (states || []).find((x) => x.entity_id.startsWith("calendar.") && /airbnb|booking|guest/i.test(x.entity_id + " " + ((x.attributes || {}).friendly_name || "")));
      if (cal) {
        try {
          const r = await conn.sendMessagePromise({ type: "call_service", domain: "calendar", service: "get_events", target: { entity_id: cal.entity_id }, service_data: { duration: { days: 60 } }, return_response: true });
          const ev = ((r && r.response && r.response[cal.entity_id]) || {}).events || [];
          extra.stays = ev.filter((e) => /reserved/i.test(e.summary || "")).map((e) => ({ start: e.start, end: e.end, s: Date.parse(e.start), e: Date.parse(e.end) })).filter((e) => isFinite(e.s)).sort((a, b) => a.s - b.s);
        } catch (e) {}
      }
      const sum = summarise(states || [], cfg, extra);
      if (cfg && cfg.location_name && cfg.location_name !== h.name) { const l = homes(); const x = l.find((y) => y.id === h.id); if (x) { x.name = cfg.location_name; saveHomes(l); } sum.name = cfg.location_name; }
      return sum;
    } finally { try { conn.close(); } catch (e) {} }
  }
  function showOverview() {
    document.title = "Your homes";
    const old = document.getElementById("bh-shell"); if (old) old.remove();
    let el = document.getElementById("bh-over");
    if (!el) { el = document.createElement("main"); el.id = "bh-over"; el.className = "bho"; document.body.appendChild(el); }
    const list = homes(), act = rget("active");
    el.innerHTML = `<div class="bho-in">
      <div class="bho-head"><img src="${ICON}" alt=""><h1>Your homes</h1></div>
      <p class="bho-sum" aria-live="polite">Checking ${list.length} ${list.length === 1 ? "home" : "homes"}…</p>
      <div class="bho-list">${list.map((h) => `<button type="button" class="bho-card" data-id="${esc(h.id)}"><div class="bho-top"><b>${esc(h.name || codeOf(h.url))}</b>${h.id === act ? "<small>last opened</small>" : ""}</div><div class="bho-line off">Checking…</div><div class="bho-chips"></div><span class="chev">${CHEV}</span></button>`).join("")}</div>
      <button type="button" class="bho-add" id="bho-add">+ Add a home</button>
      <p class="bho-foot">Tap a home to open it. Updates every 2 minutes.</p></div>`;
    el.querySelector("#bho-add").onclick = () => go("?view=add");
    el.querySelectorAll(".bho-card").forEach((c) => { c.onclick = () => { rset("active", c.dataset.id); go("?home=" + encodeURIComponent(c.dataset.id)); }; });
    const results = {};
    const paint = () => {
      const vals = Object.values(results);
      const bad = vals.filter((r) => r.level === "bad").length, warn = vals.filter((r) => r.level === "warn").length, off = vals.filter((r) => r.level === "off").length;
      const sum = el.querySelector(".bho-sum");
      if (sum) sum.textContent = vals.length < list.length ? `Checking ${list.length} ${list.length === 1 ? "home" : "homes"}…` : bad ? `${bad} ${bad === 1 ? "home needs" : "homes need"} attention now` : warn || off ? [warn ? `${warn} ${warn === 1 ? "home" : "homes"} to check` : "", off ? `${off}${warn ? "" : off === 1 ? " home" : " homes"} not connected` : ""].filter(Boolean).join(" · ") : list.length === 1 ? "All fine" : "All homes are fine";
    };
    list.forEach((h) => {
      readHome(h).catch(() => ({ level: "off", line: "Can't reach this home right now.", chips: [] })).then((r) => {
        results[h.id] = r;
        const c = el.querySelector(`.bho-card[data-id="${h.id.replace(/"/g, "")}"]`); if (!c) return;
        if (r.name) c.querySelector(".bho-top b").textContent = r.name;
        const ln = c.querySelector(".bho-line"); ln.textContent = r.line; ln.className = "bho-line" + (r.level === "ok" ? "" : " " + r.level);
        c.querySelector(".bho-chips").textContent = r.chips.map(([t]) => t).join(" · ");
        paint();
      });
    });
    if (!showOverview.timer) {
      showOverview.timer = setInterval(() => { if (document.visibilityState === "visible" && document.getElementById("bh-over")) showOverview(); }, 120000);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && document.getElementById("bh-over")) showOverview(); });
    }
  }

  // ---------- connection check: ping home; no answer in 4 s means the connection is dead, so open a new one ----------
  let liveConn = null, checking = false;
  async function checkConn() {
    const conn = liveConn; if (!conn || checking) return;
    checking = true;
    try { await Promise.race([conn.ping(), new Promise((_, r) => setTimeout(() => r("timeout"), 4000))]); }
    catch (e) { try { conn.reconnect(true); } catch (x) { again(); } }
    finally { checking = false; }
  }

  // ---------- a stand-in for Home Assistant's own frontend object, which the 3D model expects ----------
  async function makeHass(conn, auth, base) {
    const hass = { states: {}, entities: {}, areas: {}, devices: {}, services: {} };
    liveConn = conn;
    // A phone that has been asleep can keep a dead connection that never reports closing: then the model shows old
    // readings and button presses never reach home (27 Nov 2026, Worthing). Give up after 8 s, reconnect, and say so.
    const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error("No answer from home. Reconnecting, try again in a few seconds.")), ms))]);
    hass.callService = (d, s, data) => withTimeout(HAWS.callService(conn, d, s, data), 8000).catch((e) => { checkConn(); throw typeof e === "number" ? new Error("Can't reach your home. Try again in a few seconds.") : e; });
    hass.callWS = (msg) => conn.sendMessagePromise(msg);
    // Home Assistant's REST API, used e.g. to add or delete automations (admin logins only)
    hass.callApi = async (method, path, body) => {
      if (auth.expired) await auth.refreshAccessToken();
      const r = await fetch(base + "/api/" + path, {
        method,
        headers: { Authorization: "Bearer " + auth.accessToken, "Content-Type": "application/json" },
        body: body == null ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      if (!r.ok) { const e = new Error(r.status + " " + (text || r.statusText)); e.status_code = r.status; throw e; }
      try { return JSON.parse(text); } catch (e) { return text; }
    };
    try { hass.services = await conn.sendMessagePromise({ type: "get_services" }); } catch (e) {}
    const reg = async () => {
      try {
        const r = await conn.sendMessagePromise({ type: "config/entity_registry/list_for_display" });
        const ents = {};
        (r.entities || []).forEach((e) => { ents[e.ei] = { entity_id: e.ei, area_id: e.ai || null, device_id: e.di || null, hidden: !!e.hb, platform: e.pl || null, entity_category: e.ec != null ? ((r.entity_categories || {})[e.ec] || "config") : null /* ec is a number (0 = config, 1 = diagnostic); 0 was read as 'no category' and the model controlled the plug's LED (27 Nov 2026) */ }; });
        hass.entities = ents;
      } catch (e) {}
      try { const a = await conn.sendMessagePromise({ type: "config/area_registry/list" }); hass.areas = Object.fromEntries(a.map((x) => [x.area_id, x])); } catch (e) {}
      try { const d = await conn.sendMessagePromise({ type: "config/device_registry/list" }); hass.devices = Object.fromEntries(d.map((x) => [x.id, { id: x.id, area_id: x.area_id, name: x.name, name_by_user: x.name_by_user }])); } catch (e) {}
    };
    await reg();
    return hass;
  }

  // ---------- reaching the home ----------
  // A home can have more than one secure address (its Home Assistant Cloud link, its own web address).
  // The app remembers the ones the home reports and tries each, retrying a few times, before giving up.
  const alts = () => { try { return JSON.parse(store.get("alts") || "[]"); } catch (e) { return []; } };
  async function connectAny(auth) {
    const first = auth.data.hassUrl;
    const list = [first, store.get("url"), ...alts()].filter((u, i, a) => u && u.startsWith("https://") && a.indexOf(u) === i);
    let last = HAWS.ERR_CANNOT_CONNECT;
    for (const u of list) {
      const a = u === first ? auth : new HAWS.Auth({ ...auth.data, hassUrl: u }, saveTokens);
      try { return { conn: await HAWS.createConnection({ auth: a, setupRetry: 2 }), auth: a }; }
      catch (e) { if (e === HAWS.ERR_INVALID_AUTH) throw e; last = e; }
    }
    throw last;
  }
  async function learnAddresses(conn, base, known) {
    const found = [...(known || [])];
    try { const c = await conn.sendMessagePromise({ type: "cloud/status" }); if (c && c.remote_enabled && c.remote_domain) found.push("https://" + c.remote_domain); } catch (e) {}
    try { const cfg = await HAWS.getConfig(conn); [cfg.external_url, cfg.internal_url].forEach((u) => found.push(normalise(u))); } catch (e) {}
    const keep = [...found, ...alts()].filter((u, i, a) => u && u.startsWith("https://") && u !== base && a.indexOf(u) === i).slice(0, 4);
    store.set("alts", keep.length ? JSON.stringify(keep) : null);
  }

  // ---------- first sign-in: choose your own password (11 Dec 2026) ----------
  // At the bench Bushby sets a one-off starting password for the owner login and turns on
  // input_boolean.bushby_starting_password. On the owner's first sign-in the app asks for a new password before
  // anything else, changes it with Home Assistant's own change_password command (signed in as that person), then
  // turns the flag off. Bushby never sees the new password. Homes without the flag are not affected.
  const START_FLAG = "input_boolean.bushby_starting_password";
  async function needsNewPassword(conn) {
    try {
      const states = await conn.sendMessagePromise({ type: "get_states" });
      const f = (states || []).find((s) => s.entity_id === START_FLAG);
      if (!f || f.state !== "on") return false;
      const u = await HAWS.getUser(conn);
      return !!(u && u.is_owner);
    } catch (e) { return false; }
  }
  const EYE = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12 5c5 0 9 4.5 10 7-1 2.5-5 7-10 7S3 14.5 2 12c1-2.5 5-7 10-7zm0 2.5A4.5 4.5 0 1 0 12 16.5 4.5 4.5 0 0 0 12 7.5zm0 2a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M3.3 2.3 2 3.6l3.3 3.3C3.7 8.3 2.6 10.1 2 12c1 2.5 5 7 10 7 1.9 0 3.6-.6 5.1-1.5l3.3 3.3 1.3-1.3L3.3 2.3zM12 16.5A4.5 4.5 0 0 1 7.6 11l1.6 1.6a2.5 2.5 0 0 0 2.2 2.2l1.6 1.6c-.3.1-.7.1-1 .1zM12 5c5 0 9 4.5 10 7-.5 1.2-1.6 2.9-3.2 4.3l-2.4-2.4c.1-.3.1-.6.1-.9A4.5 4.5 0 0 0 12 7.5c-.3 0-.6 0-.9.1L9 5.5C10 5.2 11 5 12 5z"/></svg>';
  const pwBox = (id, label, ac) => `<label>${label}
          <span class="bh-pw"><input id="${id}" type="password" autocomplete="${ac}" autocapitalize="none" autocorrect="off" spellcheck="false"><button type="button" class="bh-eye" data-for="${id}" aria-label="Show password" aria-pressed="false">${EYE}</button></span>
        </label>`;
  function askNewPassword(conn) {
    return new Promise((resolve) => {
      const el = screen(`
        <p><b>Choose your own password</b></p>
        <p>You signed in with the password Huso sent you. Please choose a new one that only you know.</p>
        ${pwBox("bh-old", "Password you were sent", "current-password")}
        ${pwBox("bh-new", "New password", "new-password")}
        ${pwBox("bh-new2", "New password again", "new-password")}
        <small>At least 10 characters. A few random words together works well. Tap the eye to see what you've typed.</small>
        <div class="err" id="bh-pwerr" role="alert"></div>
        <button id="bh-save" type="button">Save my new password</button>
        <button id="bh-later" class="ghost" type="button">Not now</button>
        <small>Huso never sees your new password. Lost the one you were sent? Email <a href="mailto:support@husohome.co.uk" style="color:var(--teal)">support@husohome.co.uk</a>.</small>`);
      const v = (id) => el.querySelector(id).value;
      const showErr = (m) => { el.querySelector("#bh-pwerr").textContent = m; };
      el.querySelectorAll(".bh-eye").forEach((b) => {
        b.onclick = () => {
          const i = el.querySelector("#" + b.dataset.for), show = i.type === "password";
          i.type = show ? "text" : "password"; b.innerHTML = show ? EYE_OFF : EYE;
          b.setAttribute("aria-pressed", show ? "true" : "false"); b.setAttribute("aria-label", show ? "Hide password" : "Show password");
          i.focus();
        };
      });
      const save = async () => {
        const oldp = v("#bh-old"), p1 = v("#bh-new"), p2 = v("#bh-new2");
        let err = "";
        if (!oldp) err = "Type the password you were sent.";
        else if (p1.length < 10) err = "Your new password needs at least 10 characters.";
        else if (p1 !== p2) err = "The two new passwords don't match.";
        else if (p1 === oldp) err = "Choose a password that's different from the one you were sent.";
        if (err) return showErr(err);
        const btn = el.querySelector("#bh-save"); btn.disabled = true; btn.textContent = "Saving…"; showErr("");
        try {
          await conn.sendMessagePromise({ type: "config/auth_provider/homeassistant/change_password", current_password: oldp, new_password: p1 });
        } catch (e) {
          btn.disabled = false; btn.textContent = "Save my new password";
          const bad = e && (e.code === "invalid_current_password" || e.code === "invalid_password" || /password/i.test(e.message || ""));
          return showErr(bad ? "The password you were sent isn't right. Check it and try again." : "Couldn't save it just now. Please try again.");
        }
        try { await conn.sendMessagePromise({ type: "call_service", domain: "input_boolean", service: "turn_off", target: { entity_id: START_FLAG } }); } catch (e) {}
        loading("Password saved. Loading your 3D home…");
        resolve(true);
      };
      el.querySelector("#bh-save").onclick = save;
      // "Not now" never locks anyone out of their home: the model loads, and the screen comes back next time the app opens.
      el.querySelector("#bh-later").onclick = () => { loading("Loading your 3D home…"); resolve(true); };
      el.querySelector("#bh-new2").onkeydown = (e) => { if (e.key === "Enter") save(); };
      el.querySelector("#bh-old").focus();
    });
  }

  // ---------- people in this home: add or remove someone without leaving Huso (Matt, 16 Dec 2026) ----------
  // Shown only to a login that may manage the home, and never in a holiday let. The new person chooses their own password on
  // this phone; it goes straight to the home's own hub and is kept nowhere else. They are never given the owner's rights.
  let peopleHome = null; // { hass, base, conn, me } once such a login is signed in
  async function setupPeople(hass, base, conn) {
    peopleHome = null;
    if (!GEN || HOME.wall || hass.states["input_boolean.guests_staying"]) return;
    try { const me = await HAWS.getUser(conn); if (me && me.is_admin) peopleHome = { hass, base, conn, me }; } catch (e) {}
  }
  const PPL_CSS = `.bhp{padding-top:14px;font-size:15px}.bhp .bhx-b{justify-content:center;font-weight:700;margin-top:10px}.bhp .bhx-b+.bhx-b{margin-top:0}
  .bhp p{margin:0 0 12px}.bhp .sub{color:#5A6472;font-size:14px}
  .bhp-row{display:flex;align-items:center;gap:12px;min-height:56px;padding:8px 12px;margin:0 0 6px;border:1px solid #E6DCCB;border-radius:12px;background:#fff;box-sizing:border-box}
  .bhp-row div{flex:1;min-width:0;overflow-wrap:anywhere}.bhp-row b{display:block;font-weight:650}.bhp-row small{color:#5A6472;font-size:13.5px}
  .bhp-row button{flex:none;min-height:44px;padding:0 12px;border:1px solid #E6DCCB;border-radius:10px;background:#fff;color:#A3261C;font:600 14px "Nunito Sans",system-ui,sans-serif;cursor:pointer}
  .bhp-row button.ok{color:#13294B}
  .bhp label{display:block;margin:0 0 12px;font-weight:600}
  .bhp input{display:block;width:100%;min-height:48px;margin-top:5px;padding:0 12px;border:1px solid #CFC4B0;border-radius:10px;background:#fff;color:#0F1B2D;font:16px "Nunito Sans",system-ui,sans-serif;box-sizing:border-box}
  .bhp .bh-pw{display:block;position:relative}.bhp .bh-pw input{padding-right:52px}
  .bhp .bh-eye{position:absolute;right:2px;bottom:2px;width:44px;height:44px;margin:0;padding:0;border:0;background:none;color:#13294B;display:grid;place-items:center;cursor:pointer}
  .bhp :is(button,input):focus-visible{outline:3px solid #13294B;outline-offset:2px}
  .bhp .err{color:#A3261C;font-weight:600;margin:0 0 10px}.bhp .err:empty{display:none}
  .bhp :is(ol,ul){margin:0 0 14px;padding-left:22px}.bhp li{margin:0 0 8px;overflow-wrap:anywhere}`;
  const signInName = (n) => String(n || "").trim().split(/\s+/)[0].toLowerCase().replace(/æ/g, "ae").replace(/ø/g, "o").replace(/å/g, "a").replace(/ß/g, "ss").normalize("NFD").replace(/[^a-z0-9]/g, "") || "person";
  const isSupport = (u) => /support/i.test(u.name + " " + u.username) && /huso|bushby/i.test(u.name + " " + u.username);
  const signIns = (l) => l.filter((u) => !u.system_generated && u.username);
  const peopleCount = async () => (peopleHome ? signIns(await peopleHome.conn.sendMessagePromise({ type: "config/auth/list" })).filter((u) => !isSupport(u)).length : 0);
  function peopleSheet(at, after) {
    const { conn, base, me, letting } = peopleHome; // a holiday let has hosts, who can change everything, and guest logins, who get the guest pages
    if (!document.getElementById("bhp-css")) { const s = document.createElement("style"); s.id = "bhp-css"; s.textContent = PPL_CSS; document.head.appendChild(s); }
    const wrap = document.createElement("div"); wrap.className = "bhx bhpw"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-labelledby", "bhp-t");
    wrap.innerHTML = `<div class="bhs-in"><div class="bhs-h"><h2 id="bhp-t" tabindex="-1" style="outline:none"></h2><button class="bhs-x" type="button" data-a="close" aria-label="Back to Settings"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14"/></svg></button></div><div class="bhp"></div></div>`; document.body.appendChild(wrap);
    const card = wrap.querySelector(".bhp"), title = wrap.querySelector("h2"), X = wrap.querySelector(".bhs-x"), q = (s) => card.querySelector(s); let busy = false, users = [], persons = [];
    const close = (note) => { if (!busy) { wrap.remove(); if (after) after(typeof note === "string" ? note : ""); } };
    const listed = (note) => (letting && at !== "own" ? close(note) : list(note)); // a let's list is on the dashboard itself
    // The cross does what the step's own Cancel, Back or Done does; on the list it goes back to Settings.
    const up = () => { if (busy) return; const b = q("[data-a=back],[data-a=list],[data-a=done],[data-a=keep]"); if (b) b.click(); else close(); };
    X.onclick = up;
    wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); up(); } });
    const ws = (m) => Promise.race([conn.sendMessagePromise(m), new Promise((_, r) => setTimeout(() => r({ code: "timeout" }), 15000))]);
    const show = (html) => {
      const m = /^<h2>([^]*?)<\/h2>/.exec(html); title.innerHTML = m ? m[1] : ""; card.innerHTML = m ? html.slice(m[0].length) : html; wrap.scrollTop = 0;
      X.setAttribute("aria-label", q("[data-a=back],[data-a=list],[data-a=done],[data-a=keep]") ? "Go back" : "Back to Settings"); title.focus({ preventScroll: true });
    };
    const read = async () => {
      users = signIns(await ws({ type: "config/auth/list" }));
      persons = (await ws({ type: "person/list" })).storage || [];
    };
    const nameOf = (u) => ((persons.find((p) => p.user_id === u.id) || {}).name) || u.name || u.username;
    const isAdmin = (u) => u.is_owner || (u.group_ids || []).includes("system-admin");
    const mayGo = (u) => u.id !== me.id && (letting ? !u.is_owner : !isAdmin(u)) && !isSupport(u); // only somebody without the owner's rights can be removed here
    const maySet = (u) => !!me.is_owner && u.id !== me.id && !isSupport(u); // the hub lets only the home's owner set someone else's password

    async function list(note) {
      show(`<h2>${at === "own" ? "Change your password" : letting ? "Logins" : "People in this home"}</h2><p class="sub">One moment…</p>`);
      try { await read(); } catch (e) {
        show(`<h2>${at === "own" ? "Change your password" : letting ? "Logins" : "People in this home"}</h2><p>Couldn't reach your home just now.</p><button class="bhx-b go" type="button" data-a="again">Try again</button>`);
        q("[data-a=again]").onclick = () => list(); return;
      }
      const mine = (at === "own" || at.id === me.id) && users.find((u) => u.id === me.id); if (mine) return newPassword(mine);
      if (at.add) return form(at.add);
      if (at.id) { const u = users.find((x) => x.id === at.id); return u ? person(u) : close(); }
      const order = (u) => (u.id === me.id ? 0 : isSupport(u) ? 2 : 1);
      const rows = [...users].sort((a, b) => order(a) - order(b) || nameOf(a).localeCompare(nameOf(b)));
      show(`<h2>People in this home</h2>${note ? `<p role="status">${esc(note)}</p>` : `<p class="sub">Everyone here has their own sign-in for Huso.</p>`}
        ${rows.map((u) => `<div class="bhp-row"><div><b>${esc(isSupport(u) ? "Huso support" : nameOf(u))}${u.id === me.id ? " (you)" : ""}</b><small>${isSupport(u) ? "For help when you ask for it" : `Signs in as ${esc(u.username)}${isAdmin(u) ? ". Can change everything" : ""}`}${u.is_active === false ? ". Switched off" : ""}</small></div>${u.id === me.id ? `<button type="button" class="ok" data-own="1" aria-label="Change your password">Password</button>` : mayGo(u) || maySet(u) ? `<button type="button" class="ok" data-ch="${esc(u.id)}" aria-label="Change ${esc(nameOf(u))}">Change</button>` : ""}</div>`).join("")}
        <button class="bhx-b go" type="button" data-a="add">+ Add a person</button>`);
      q("[data-a=add]").onclick = () => form();
      card.querySelectorAll("[data-ch]").forEach((b) => (b.onclick = () => person(users.find((u) => u.id === b.dataset.ch))));
      const own = q("[data-own]"); if (own) own.onclick = () => newPassword(users.find((u) => u.id === me.id));
    }

    function form(role) {
      const guest = role === "guest", host = role === "host";
      show(`<h2>${guest ? "Add a guest login" : host ? "Add a host" : "Add a person"}</h2><p>${guest ? "For the wall tablet only. It opens the guest pages and nothing else." : host ? "They can do everything you can: bookings, heating, alerts and logins. Type their name, then hand them this phone to choose a password only they know." : "Type their name, then hand them this phone to choose a password only they know."}</p>
        <label>Name<input id="bhp-name" type="text" autocomplete="off" autocapitalize="words" maxlength="40"></label>
        <label>Sign-in name<input id="bhp-user" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="30"></label>
        ${pwBox("bhp-p1", "Password", "new-password")}${pwBox("bhp-p2", "Password again", "new-password")}
        <p class="sub">At least 10 characters. A few random words together works well. ${guest ? "Don't use your own password." : "If this phone offers to save it, say no: it's theirs."}</p>
        <div class="err" role="alert"></div>
        <button class="bhx-b go" type="button" data-a="save">${guest ? "Add login" : "Add them"}</button><button class="bhx-b" type="button" data-a="back">Cancel</button>`);
      const n = q("#bhp-name"), u = q("#bhp-user"); let typed = false;
      const free = (x) => { let y = x, i = 2; while (users.some((z) => z.username.toLowerCase() === y)) y = x + i++; return y; };
      n.oninput = () => { if (!typed) u.value = n.value.trim() ? free(signInName(n.value)) : ""; };
      u.oninput = () => { typed = !!u.value; const c = u.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""); if (c !== u.value) u.value = c; };
      eyes();
      q("[data-a=back]").onclick = () => { if (!busy) listed(); };
      if (guest) { n.value = users.some((x) => nameOf(x) === "Guest tablet") ? "" : "Guest tablet"; if (n.value) u.value = free("guest"); typed = !!n.value; }
      const save = async () => {
        if (busy) return;
        const name = n.value.trim().replace(/\s+/g, " "), user = u.value.trim(), p1 = q("#bhp-p1").value, p2 = q("#bhp-p2").value, er = (m, f) => { q(".err").textContent = m; if (f) q(f).focus(); };
        if (!name) return er(guest ? "Type a name for it, such as Guest tablet." : "Type their name.", "#bhp-name");
        if (users.some((x) => nameOf(x).toLowerCase() === name.toLowerCase())) return er(`There's already a ${name} here. Add a surname or an initial.`, "#bhp-name");
        if (!/^[a-z0-9][a-z0-9._-]+$/.test(user)) return er("The sign-in name needs at least 2 letters or numbers.", "#bhp-user");
        if (users.some((x) => x.username.toLowerCase() === user)) return er("That sign-in name is taken. Try another.", "#bhp-user");
        if (p1.length < 10) return er("The password needs at least 10 characters.", "#bhp-p1");
        if (p1.toLowerCase().includes(user) && p1.length < user.length + 6) return er("Choose a password that isn't just the name.", "#bhp-p1");
        if (p1 !== p2) return er("The two passwords don't match.", "#bhp-p2");
        const b = q("[data-a=save]"); busy = true; b.disabled = true; b.textContent = "Adding…"; er("");
        const before = new Set(users.map((x) => x.id)); let ok = false, why = null;
        try {
          const made = (await ws({ type: "config/auth/create", name, group_ids: [host ? "system-admin" : "system-users"], local_only: false })).user;
          await ws({ type: "config/auth_provider/homeassistant/create", user_id: made.id, username: user, password: p1 });
          if (!guest) { const spare = persons.find((p) => !p.user_id && p.name.toLowerCase() === name.toLowerCase()); // named here before, without a sign-in
          await ws(spare ? { type: "person/update", person_id: spare.id, user_id: made.id } : { type: "person/create", name, user_id: made.id, device_trackers: [] }); }
          await read(); const now = users.find((x) => x.id === made.id);
          ok = !!now && now.username === user && isAdmin(now) === host;
        } catch (e) { why = e; }
        if (ok) { busy = false; q("#bhp-p1").value = q("#bhp-p2").value = ""; return done(name, user, role); }
        // Never leave half a sign-in behind
        let left = false;
        try { for (const x of await ws({ type: "config/auth/list" })) if (!before.has(x.id) && x.name === name && !x.system_generated && !x.is_owner) await ws({ type: "config/auth/delete", user_id: x.id }); } catch (e) { left = true; }
        try { await read(); } catch (e) {}
        busy = false; b.disabled = false; b.textContent = guest ? "Add login" : "Add them";
        er(left ? "Lost touch with your home part-way. Close this, then look at the list before trying again." : /exist|taken/i.test(JSON.stringify(why || "")) ? "That sign-in name is taken. Try another." : "Couldn't add them just now. Nothing was changed. Please try again.");
      };
      q("[data-a=save]").onclick = save; q("#bhp-p2").onkeydown = (e) => { if (e.key === "Enter") save(); };
      (guest && n.value ? q("#bhp-p1") : n).focus();
    }

    function done(name, user, role) {
      if (role === "guest") {
        show(`<h2>${esc(name)} is added</h2><p>On the wall tablet, sign in with:</p><ul><li>Sign-in name: <b>${esc(user)}</b></li><li>The password you just chose</li></ul><p class="sub">Choose to stay signed in. The tablet then opens on the guest pages every time.</p><button class="bhx-b go" type="button" data-a="list">Done</button>`);
        q("[data-a=list]").onclick = () => listed(`${name} added`); return;
      }
      const first = name.split(" ")[0], app = location.origin + "/app/home/", code = codeOf(base);
      const steps = [`On their own phone, open ${app} in Safari (iPhone) or Chrome (Android).`, "Add it to the Home Screen: Share, then Add to Home Screen on iPhone. The ⋮ menu, then Add to Home screen on Android.", `Open Huso from the Home Screen and type the home code: ${code}`, `Sign in as ${user}, with the password they chose.`, "Say yes to alerts when Huso asks."];
      show(`<h2>${esc(first)} is added</h2><p>Now put Huso on their phone:</p><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
        <p class="sub">${role === "host" ? `${esc(first)} gets the whole dashboard, the same as you.` : `${esc(first)} can see the home, use lights and heating, and get alerts. Changing alerts and automations stays with you.`}</p>
        <button class="bhx-b go" type="button" data-a="send">Send these steps</button><button class="bhx-b" type="button" data-a="list">Done</button>`);
      const text = `Huso for ${first}\n` + steps.map((s, i) => `${i + 1}. ${s}`).join("\n");
      q("[data-a=send]").onclick = async (e) => {
        const b = e.currentTarget;
        try { if (navigator.share) await navigator.share({ title: "Huso", text }); else { await navigator.clipboard.writeText(text); b.textContent = "Copied"; } }
        catch (x) { if (!x || x.name !== "AbortError") b.textContent = "Couldn't send. Take a screenshot instead."; }
      };
      q("[data-a=list]").onclick = () => listed(`${name} added`);
    }

    function eyes() {
      card.querySelectorAll(".bh-eye").forEach((b) => (b.onclick = () => {
        const i = q("#" + b.dataset.for), on = i.type === "password"; i.type = on ? "text" : "password"; b.innerHTML = on ? EYE_OFF : EYE;
        b.setAttribute("aria-pressed", String(on)); b.setAttribute("aria-label", on ? "Hide password" : "Show password"); i.focus();
      }));
    }

    function person(u) {
      if (!u) return;
      const name = nameOf(u);
      show(`<h2>${esc(name)}</h2><p class="sub">Signs in as ${esc(u.username)}${isAdmin(u) ? ". Can change everything" : ""}.</p>
        ${maySet(u) ? `<button class="bhx-b" type="button" data-a="pw">New password</button>` : `<p class="sub">Only the home's owner can give them a new password.</p>`}
        ${mayGo(u) ? `<button class="bhx-b out" type="button" data-a="rm">Remove from this home</button>` : ""}
        <button class="bhx-b" type="button" data-a="back">Back</button>`);
      const a = q("[data-a=pw]"), b = q("[data-a=rm]"); if (a) a.onclick = () => newPassword(u); if (b) b.onclick = () => ask(u);
      q("[data-a=back]").onclick = () => listed();
    }

    // A new password (16 Dec 2026, Matt: "We need to be able to reset their login"). Your own needs the one you have now.
    // Somebody else's: only the home's owner, and that person types it here themselves.
    function newPassword(u) {
      const own = u.id === me.id, name = nameOf(u);
      if (!own && !maySet(u)) return;
      show(`<h2>${own ? "Change your password" : `New password for ${esc(name)}`}</h2>
        <p>${own ? "Type the one you use now, then the new one." : "Hand them this phone to choose one only they know. The old one stops working."}</p>
        ${own ? pwBox("bhp-p0", "Password now", "current-password") : ""}${pwBox("bhp-p1", "New password", "new-password")}${pwBox("bhp-p2", "New password again", "new-password")}
        <p class="sub">At least 10 characters. A few random words together works well. Phones already signed in stay signed in.${own ? "" : " If this phone offers to save it, say no: it's theirs."}</p>
        <div class="err" role="alert"></div>
        <button class="bhx-b go" type="button" data-a="save">Save</button><button class="bhx-b" type="button" data-a="back">Cancel</button>`);
      eyes();
      q("[data-a=back]").onclick = () => { if (!busy) (own ? (at === "own" || letting ? close() : list()) : person(u)); };
      const save = async () => {
        if (busy) return;
        const p0 = own ? q("#bhp-p0").value : "", p1 = q("#bhp-p1").value, p2 = q("#bhp-p2").value, er = (m, f) => { q(".err").textContent = m; if (f) q(f).focus(); };
        if (own && !p0) return er("Type the password you use now.", "#bhp-p0");
        if (p1.length < 10) return er("The new password needs at least 10 characters.", "#bhp-p1");
        if (p1.toLowerCase().includes(u.username.toLowerCase()) && p1.length < u.username.length + 6) return er("Choose a password that isn't just the name.", "#bhp-p1");
        if (p1 !== p2) return er("The two new passwords don't match.", "#bhp-p2");
        if (own && p0 === p1) return er("That's the password you have now. Choose a different one.", "#bhp-p1");
        const b = q("[data-a=save]"); busy = true; b.disabled = true; b.textContent = "Saving…"; er("");
        try {
          await ws(own ? { type: "config/auth_provider/homeassistant/change_password", current_password: p0, new_password: p1 }
            : { type: "config/auth_provider/homeassistant/admin_change_password", user_id: u.id, password: p1 });
        } catch (e) {
          busy = false; b.disabled = false; b.textContent = "Save"; const c = (e && e.code) || "";
          return c === "invalid_current_password" ? er("That isn't the password you use now.", "#bhp-p0") : er(c === "timeout" || !c ? "Lost touch with your home. Try signing in with the new password before trying again." : "Couldn't change it just now. Nothing was changed. Please try again.");
        }
        busy = false; card.querySelectorAll("input").forEach((i) => (i.value = ""));
        if (own && at === "own") { show(`<h2>Your password is changed</h2><p>Use the new one the next time Huso asks you to sign in.</p><button class="bhx-b go" type="button" data-a="done">Done</button>`); const d = q("[data-a=done]"); d.onclick = close; return d.focus(); }
        listed(own ? "Your password is changed." : `${name} has a new password. They sign in as ${u.username}.`);
      };
      q("[data-a=save]").onclick = save; q("#bhp-p2").onkeydown = (e) => { if (e.key === "Enter") save(); };
      card.querySelector("input").focus();
    }

    async function ask(u) {
      if (!u || !mayGo(u)) return;
      const name = nameOf(u), p = persons.find((x) => x.user_id === u.id); let uses = [];
      if (p) try {
        const ent = Object.keys(peopleHome.hass.states).find((i) => i.startsWith("person.") && (peopleHome.hass.states[i].attributes || {}).id === p.id);
        if (ent) uses = ((await ws({ type: "search/related", item_type: "entity", item_id: ent })).automation || []).map((i) => ((peopleHome.hass.states[i] || {}).attributes || {}).friendly_name || i);
      } catch (e) {}
      show(`<h2>Remove ${esc(name)}?</h2><p>${letting && !isAdmin(u) ? "A tablet signed in with this login is signed out straight away, and guests can't use it until you sign it in again. This can't be undone, but you can add a new login." : "They're signed out of this home straight away, and their phone stops getting its alerts. This can't be undone, but you can add them again."}</p>
        ${uses.length ? `<p>These use ${esc(name)} and will need changing: <b>${uses.map(esc).join(", ")}</b></p>` : ""}<div class="err" role="alert"></div>
        <button class="bhx-b" type="button" data-a="keep">Keep ${esc(name)}</button><button class="bhx-b out" type="button" data-a="go">Remove ${esc(name)}</button>`);
      q("[data-a=keep]").onclick = () => { if (!busy) listed(); }; q("[data-a=keep]").focus();
      q("[data-a=go]").onclick = async () => {
        if (busy) return; busy = true; q("[data-a=go]").textContent = "Removing…";
        try { await ws({ type: "config/auth/delete", user_id: u.id }); }
        catch (e) { busy = false; q("[data-a=go]").textContent = `Remove ${name}`; q(".err").textContent = "Couldn't remove them just now. Please try again."; return; }
        let note = `${name} is removed.`;
        if (p) try { await ws({ type: "person/delete", person_id: p.id }); } catch (e) { note += " Their name is still in Who's home."; }
        busy = false; listed(note);
      };
    }
    list();
  }

  // ---------- the app's own copies of the home's files ----------
  // The hub stamps each file with the app address that asked for it, and a phone keeps files for a month. So after the app
  // moved to a new address (18 Dec 2026) a phone found copies stamped for the old one, refused them, and drew the house white.
  // Each app address now asks for its own copy, by adding its name to the file's address. Nothing changes on the hub.
  function ownCopies(base) {
    const mark = "app=" + location.hostname.split(".").slice(0, 2).join("-");
    const own = (v) => {
      try {
        const u = new URL(v, location.href);
        if (u.origin !== base || !u.pathname.startsWith("/local/") || u.search.includes(mark)) return v;
        return u.href.split("#")[0] + (u.search ? "&" : "?") + mark;
      } catch (e) { return v; }
    };
    const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    if (d && d.set) Object.defineProperty(HTMLImageElement.prototype, "src", { ...d, set(v) { d.set.call(this, own(v)); } });
    const f = window.fetch;
    window.fetch = (r, o) => f.call(window, typeof r === "string" || r instanceof URL ? own(String(r)) : r, o);
  }

  // ---------- parts both pages use ----------
  const blocked = (what) => showProblem("One setting is missing at home",
    `Your Huso Hub needs to allow this app to show your ${what}. Send this to Huso and we'll sort it for you. Allowed app address (CORS) to add:`,
    `<pre>${location.origin}</pre>`);
  async function nameHome(conn) {
    window.__bushbyTitle = HOME.name;
    // The shared app (one app for every home) takes its title from the home's own name in Home Assistant
    if (!HOME.generic) return;
    try {
      const cfg = await HAWS.getConfig(conn);
      if (cfg && cfg.location_name) {
        window.__bushbyTitle = cfg.location_name; document.title = cfg.location_name;
        const l = homes(), x = l.find((h) => h.id === rget("active")); if (x && x.name !== cfg.location_name) { x.name = cfg.location_name; saveHomes(l); }
      }
    } catch (e) {}
  }
  function keepHonest() {
    // keep the connection honest: check it whenever the app comes back to the front, comes back online, and every 30 s
    addEventListener("online", checkConn);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkConn(); });
    setInterval(() => { if (document.visibilityState === "visible") checkConn(); }, 30000);
  }

  // ---------- the host dashboard (Huso Host), for host logins of a holiday let ----------
  const HOST_CSS = `
  .top{padding-top:calc(env(safe-area-inset-top,0px) + 12px)!important}
  body::before{content:"";position:fixed;z-index:40;top:0;left:0;right:0;height:env(safe-area-inset-top,0px);background:#FBF9F4} /* the page never slides under the phone's clock (Matt, 18 Dec 2026) */
  .top .bh-hb{display:flex;gap:8px;margin-left:auto;flex:none}
  .top .bh-hb button{font:750 15px "Nunito Sans",system-ui,sans-serif;min-height:44px;min-width:44px;padding:0 14px;display:grid;place-items:center;border:1.5px solid #E6DCCB;border-radius:12px;background:#fff;color:#13294B;cursor:pointer}
  .top .bh-hb .set{padding:0;color:#0F1B2D}
  .top .bh-hb svg{width:22px;height:22px}
  .top .bh-hb button:focus-visible{outline:3px solid #13294B;outline-offset:2px}
  @media (max-width:640px){.top .who{display:none}}
  .bhx h2{margin:0 0 10px}.bhx .bhs-h h2{margin:0}.bhs-g h3{margin:18px 2px 8px}`;
  async function openHost(conn, auth, base, url, panels, has3d) {
    notesTo(conn);
    loading("Loading your dashboard…");
    const broken = () => showProblem("Couldn't load your dashboard", "Something went wrong loading it. Try again in a minute.", has3d ? `<button id="bh-3d" class="ghost" type="button">Open the 3D home instead</button>` : "");
    const oops = () => { broken(); const b = document.getElementById("bh-3d"); if (b) b.onclick = flip; };
    try { const r = await fetch(url, { method: "HEAD", cache: "no-cache" }); if (!r.ok) return oops(); }
    catch (e) { return blocked("dashboard"); }
    const hass = await makeHass(conn, auth, base);
    try { const me = await HAWS.getUser(conn); if (me && me.is_admin) peopleHome = { hass, base, conn, me, letting: true }; } catch (e) {}
    // the dashboard finds the home's other pages from this list, so give it their full addresses
    hass.panels = Object.fromEntries(Object.entries(panels).map(([k, p]) => {
      const c = p && p.config && p.config._panel_custom; if (!c || !c.module_url) return [k, p];
      return [k, { ...p, config: { ...p.config, _panel_custom: { ...c, module_url: new URL(c.module_url, base + "/").href } } }];
    }));
    await nameHome(conn);
    try { const u = new URL(url); u.searchParams.set("t", Date.now()); await import(u.href); } catch (e) { return oops(); }
    const el = document.createElement("huso-host");
    keepHonest();
    let started = false;
    HAWS.subscribeEntities(conn, (ents) => {
      hass.states = ents; isLet = true;
      if (!started) { started = true; document.body.appendChild(el); setTimeout(() => { setupPush(hass, base, conn); setupWebPush(hass, base, conn); homeExtras(hass, base, conn).catch(() => {}); }, 4000); }
      el.hass = { ...hass };
      if (!document.querySelector(".bh-hb")) dress(has3d);
    });
    // Nothing to show until there's a calendar: take a new host straight to the box for the link
    let empty = false; try { const d = await conn.sendMessagePromise({ type: "huso_host/get" }); empty = !(d.cals || []).length; } catch (e) {}
    for (let i = 0; i < 100; i++) {
      const tab = document.querySelector("nav [data-tab=bookings]");
      if (tab) {
        const shell = document.getElementById("bh-shell"); if (shell) shell.remove();
        if (empty) { tab.click(); const f = document.querySelector("[data-site]") || document.getElementById("calf"); if (f) f.scrollIntoView({ block: "center" }); }
        recentIs(hostRecent); unseen(conn, atHome).then((y) => { if (y && !leaving) hostRecent(); });
        return;
      }
      await new Promise((ok) => setTimeout(ok, 100));
    }
    oops();
  }
  // ---------- what guests see (18 Dec 2026, Matt: "we need to show what guest log in shows as well when hosts checks") ----------
  // A host opens the 3D home exactly as the guest login gets it. Nothing on the hub changes: the page is only told "this is a guest, and
  // guests are staying". What a guest login may not ask the hub, it may not ask here either. Buttons work for real, as they do for guests.
  const NOT_GUEST = /^(homeassistant\/expose_entity|huso_host\/(?!(guest|report|cleaned|pages|photo)$)|config\/(auth|automation|script)|hassio|supervisor)/;
  function asGuest(h) {
    const no = () => Promise.reject(Object.assign(new Error("Guests can't do that"), { code: "unauthorized" }));
    const on = h.states["input_boolean.guests_staying"];
    return { ...h, user: { name: "Guest", is_admin: false, is_owner: false }, states: on ? { ...h.states, "input_boolean.guests_staying": { ...on, state: "on" } } : h.states, callApi: no,
      callWS: (m) => m && m.type === "auth/current_user" ? Promise.resolve({ id: "", name: "Guest", is_admin: false, is_owner: false }) : m && NOT_GUEST.test(m.type) ? no() : h.callWS(m) };
  }
  document.addEventListener("huso-guest", (e) => { if (hostPage !== "host") return; e.preventDefault(); seeAsGuest(); }); // "See it as a guest" on the host's Guest pages
  function guestBar() {
    document.documentElement.classList.add("bh-gv");
    const d = document.createElement("div"); d.className = "bh-gvb"; d.setAttribute("role", "region"); d.setAttribute("aria-label", "Guest view");
    let draft = false; try { draft = sessionStorage.getItem("huso-draft") === "1"; } catch (e) {}
    d.innerHTML = draft ? `<p><b>Guest pages</b>How they'll look once you publish</p><button type="button">Back</button>` : `<p><b>Guest view</b>This is what your guests see</p><button type="button">Done</button>`;
    d.querySelector("button").onclick = draft ? () => go("?home=" + encodeURIComponent(rget("active"))) : flip; // a draft goes back to where it's being written
    document.documentElement.appendChild(d);
    window.dispatchEvent(new Event("resize"));
  }
  function dress(has3d) {
    const top = document.querySelector("header.top"); if (!top) return;
    const s = document.createElement("style"); s.textContent = HOST_CSS; document.head.appendChild(s);
    const d = document.createElement("div"); d.className = "bh-hb";
    d.innerHTML = `${has3d ? `<button type="button" class="to3d">3D home</button>` : ""}${window.__husoSlot ? "" : `<button type="button" class="set" aria-label="Settings" title="Settings"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.700l-.1.1a2 2 0 1 1-2.800-2.800l.1-.1A1.700 1.700 0 0 0 3 14H3a2 2 0 1 1 0-4h.1A1.700 1.700 0 0 0 4.300 7l-.1-.1a2 2 0 1 1 2.800-2.800l.1.1A1.700 1.700 0 0 0 10 3V3a2 2 0 1 1 4 0v.1a1.700 1.700 0 0 0 2.900 1.200l.1-.1a2 2 0 1 1 2.800 2.800l-.1.1A1.700 1.700 0 0 0 21 10h0a2 2 0 1 1 0 4h-.1a1.700 1.700 0 0 0-1.500 1z"/></svg></button>`}`; // the cog is only for a dashboard from before 18 Dec, which has no place for these settings
    d.addEventListener("click", (e) => { e.stopPropagation(); const b = e.target.closest("button"); if (b) b.classList.contains("set") ? homeSheet() : flip(); });
    top.appendChild(d);
  }

  // ---------- a tapped alert opens that home's recent alerts (Matt, 18 Dec 2026: "it did not take me to anything, only the dashboard") ----------
  // The Android app says which home the alert came from (its sign-up at that hub). One listener for every page, because the app
  // hands each tap over once only: to "Your homes", the host dashboard or a 3D home, whichever happens to be open.
  // A few lines about what the phone told us, written to the home's own log, to find out why a tap on an alert went nowhere on Matt's
  // phone (18 Dec 2026). Take out again once that's settled.
  const query0 = /[?&]view=(\w+)/.test(location.search) ? RegExp.$1 : /[?&]home=/.test(location.search) ? "home" : "";
  const note = (w) => { try { const l = JSON.parse(sessionStorage.getItem(ROOT + "notes") || "[]"); l.push(new Date().toTimeString().slice(0, 8) + " " + w); sessionStorage.setItem(ROOT + "notes", JSON.stringify(l.slice(-20))); } catch (e) {} if (note.go) note.go(); };
  const notesNow = (conn) => { const C = window.Capacitor; if (!(C && C.isNativePlatform && C.isNativePlatform())) return; try { const l = JSON.parse(sessionStorage.getItem(ROOT + "notes") || "[]"); if (!l.length) return; sessionStorage.removeItem(ROOT + "notes"); conn.sendMessagePromise({ type: "call_service", domain: "system_log", service: "write", service_data: { logger: "huso.app", level: "warning", message: "Huso app: " + l.join(" | ") } }).catch(() => {}); } catch (e) {} };
  const notesTo = (conn) => { let t; note.go = () => { clearTimeout(t); t = setTimeout(() => notesNow(conn), 2500); }; note.go(); };
  // An alert that came while Huso wasn't in front is the first thing to show, however the app was opened (Matt, 18 Dec 2026: three taps in
  // a row ended on "Your homes"). His phone opened Huso without saying an alert was pressed, so this asks the home instead of the phone:
  // was anything sent since the app was last looked at, in the last quarter of an hour? Each alert does this once.
  const AWAY = ROOT + "away"; let awayAt = 0; try { awayAt = +localStorage.getItem(AWAY) || 0; } catch (e) {}
  const gone = () => { awayAt = Date.now(); try { localStorage.setItem(AWAY, awayAt); } catch (e) {} };
  let front = document.visibilityState === "visible"; // a page that loads itself again also counts as hidden for a moment: that isn't being away
  document.addEventListener("visibilitychange", () => { const was = front; front = document.visibilityState === "visible"; if (was && !front && !leaving) gone(); });
  async function unseen(conn, id) {
    if (!awayAt) return false;
    try {
      const r = await conn.sendMessagePromise({ type: "huso_host/get" }), p = (r.past || []).find((x) => (x.who || []).length); if (!p) return false;
      const at = Date.parse(p.at), off = Date.parse(r.now) - Date.now(), key = ROOT + "h:" + id + ":seen", seen = +localStorage.getItem(key) || 0;
      if (!(at > seen)) return false;
      localStorage.setItem(key, at);
      const yes = at > awayAt + off && Date.parse(r.now) - at < 15 * 6e4; if (yes) note("shows the alert that came while away"); return yes;
    } catch (e) { return false; } // a guest's login, or a home without the host dashboard
  }
  let showRecent = null; // set by the page that's open, once it can show the list
  function watchTaps() {
    const C = window.Capacitor, plug = (n) => C && C.isPluginAvailable && C.isPluginAvailable(n) ? C.Plugins[n] : null, HH = plug("HusoHome"), PN = plug("PushNotifications");
    if ((!HH && !PN) || window.__husoBanner) return;
    if (HH) window.__husoBanner = true; // the 3D home then leaves taps to us
    let last = 0; const ears = {};
    note("page opened" + (query0 ? " " + query0 : "") + ", own taps " + (HH ? "yes" : "no") + ", phone's taps " + (PN ? "yes" : "no"));
    try { plug("App").getInfo().then((i) => note("app " + i.version)).catch(() => {}); } catch (e) {}
    const opened = (o) => {
      if (Date.now() - last < 1500) return; last = Date.now(); // two ears can be up for a moment
      const from = o && o.home, has = (h) => nsKeys(ROOT + "h:" + h.id + ":push:").some((k) => { try { return JSON.parse(localStorage.getItem(k)).webhook_id === from; } catch (e) { return false; } });
      const hit = from && homes().find(has), h = hit || homes().find((x) => x.id === rget("active"));
      note("alert tapped (" + (o && o.by || "own") + "), home " + (hit ? "known" : from ? "not known" : "not given") + (h ? "" : ", nowhere to go")); if (!h) return;
      const mark = (on) => { try { on ? sessionStorage.setItem(ROOT + "tap", h.id) : sessionStorage.removeItem(ROOT + "tap"); } catch (e) {} };
      mark(true); // kept for a few seconds, in case the page is about to load itself again
      if (showRecent && h.id === atHome) { setTimeout(() => mark(false), 6000); return showRecent(); }
      go("?home=" + encodeURIComponent(h.id));
    };
    // Android's side forgets every listener when a page starts (Capacitor's Bridge.reset), which can happen after this runs. A tap
    // nobody heard is kept there until someone listens, so listen once that's over, and again whenever the app comes forward.
    // Huso shows its own alerts, but the phone shows one itself when it still has Huso down as an old version: then the tap comes
    // through the push plugin instead. Until 18 Dec 2026 nobody listened there, and such a tap only opened the app.
    const hear = () => [[HH, "alertOpened", opened], [PN, "pushNotificationActionPerformed", (a) => { const d = (a && a.notification && a.notification.data) || {}; opened({ home: d.huso_home, by: "phone" }); }]].forEach(([p, ev, f]) => {
      if (!p) return; const old = ears[ev]; try { ears[ev] = p.addListener(ev, f); } catch (e) { return; } Promise.resolve(old).then((h) => h && h.remove && h.remove()).catch(() => {});
    });
    [1200, 3000, 7000].forEach((ms) => setTimeout(hear, ms));
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { try { PN.getDeliveredNotifications().then((d) => { const l = d.notifications || []; note("alerts in the phone's list: " + l.length + ", stacks: " + l.filter((x) => x.groupSummary).length); }, () => {}); } catch (e) {} note("came to the front" + (document.getElementById("bh-over") ? " on Your homes" : "")); hear(); setTimeout(hear, 800); } });
  }
  function recentIs(fn) {
    showRecent = fn;
    try { if (sessionStorage.getItem(ROOT + "tap") !== rget("active")) return; sessionStorage.removeItem(ROOT + "tap"); } catch (e) { return; }
    fn();
  }
  const back = async () => { // back on a page that's already open: the connection may need a moment to wake up
    if (document.visibilityState !== "visible" || !showRecent || !atHome || hostPage !== "host") return;
    const since = awayAt;
    for (let i = 0; i < 12 && since === awayAt; i++) {
      const ok = await Promise.race([liveConn ? liveConn.ping().then(() => true, () => false) : false, new Promise((r) => setTimeout(() => r(false), 2500))]);
      if (ok) { if (await unseen(liveConn, atHome) && !leaving) showRecent(); return; }
      await new Promise((r) => setTimeout(r, 900));
    }
  };
  document.addEventListener("visibilitychange", () => setTimeout(back, 500));
  const hostRecent = () => {
    const bar = document.querySelector(".bhs:not(.inpage) .bhs-x"); if (bar) bar.click(); // Settings may be open on top
    if (document.dispatchEvent(new CustomEvent("huso-open", { detail: "past", cancelable: true }))) { const t = document.querySelector("nav [data-tab=alerts]"); if (t) t.click(); } // older dashboards: the Alerts tab, where the list starts
  };
  const homeRecent = async () => {
    for (let i = 0; i < 240; i++) { // the model can take a while on a slow phone
      const A = window.__bushbyAutomations;
      if (A && !document.getElementById("bh-shell")) { try { A.close(); } catch (e) {} return A.open("recent"); }
      await new Promise((ok) => setTimeout(ok, 250));
    }
  };

  // ---------- start ----------
  async function start() {
    if (GEN && !HOME.wall) watchTaps();
    const query = new URLSearchParams(location.search);
    const fromSignIn = query.has("auth_callback");
    if (GEN) {
      const view = query.get("view"); let pick = query.get("home");
      if (!pick && !view && !fromSignIn) try { const t = sessionStorage.getItem(ROOT + "tap"); if (t && homes().some((h) => h.id === t)) pick = t; } catch (e) {} // an alert was tapped, and the page was loaded again before its home could open
      if (fromSignIn) {
        // the slot this sign-in belongs to: the one being added, else the address the sign-in came back from
        let id = rget("pending");
        if (!id) { try { id = hidOf(JSON.parse(atob(query.get("state") || "")).hassUrl); } catch (e) {} }
        useHome(id || "new"); if (id) rset("pending", id);
      }
      else if (view === "add") { history.replaceState(null, "", location.pathname); useHome("new"); return showSetup("", true); }
      else if (!homes().length) { useHome("new"); return showSetup(); }
      else if (view === "homes" || (!pick && homes().length > 1)) { if (view) history.replaceState(null, "", location.pathname); return showOverview(); }
      else { const id = pick && homes().some((h) => h.id === pick) ? pick : (rget("active") || homes()[0].id); useHome(id); rset("active", id); atHome = id; if (pick) { view3d.mode = view === "3d" || view === "guest" ? view : ""; history.replaceState(null, "", location.pathname); } }
    }
    const url = store.get("url");
    if (!fromSignIn && !store.get("tokens")) {
      if (GEN) {
        const act = rget("active"), others = homes().filter((h) => h.id !== act && localStorage.getItem(ROOT + "h:" + h.id + ":tokens"));
        if (others.length && !query.has("home")) { rset("active", others[0].id); return showOverview(); }
      }
      return signInAgain("");
    }
    loading(fromSignIn ? "Signing you in…" : "Connecting to your home…");
    let auth;
    try { auth = await HAWS.getAuth({ hassUrl: url || undefined, saveTokens, loadTokens }); }
    catch (e) { saveTokens(null); return signInAgain("Sign-in didn't finish. Please try again."); }
    if (fromSignIn) {
      store.set("url", auth.data.hassUrl); history.replaceState(null, "", location.pathname);
      if (GEN) {
        const id = rget("pending") || hidOf(auth.data.hassUrl); rset("pending", null);
        const l = homes(); if (!l.some((h) => h.id === id)) { l.push({ id, url: auth.data.hassUrl, name: "" }); saveHomes(l); }
        rset("active", id); atHome = id;
      }
    }

    let conn;
    const known = [auth.data.hassUrl, store.get("url")];
    try { ({ conn, auth } = await Promise.race([connectAny(auth), new Promise((_, no) => setTimeout(() => no("slow"), 25000))])); }
    catch (e) {
      if (e === HAWS.ERR_INVALID_AUTH) { saveTokens(null); return signInAgain("You've been signed out. Please sign in again."); }
      return showProblem("Can't reach your home", "Your home didn't answer. Check this phone is online, and that the Huso Hub at home is switched on. The app will keep trying.", "", true);
    }
    try { sessionStorage.removeItem(K + "retries"); } catch (e) {}
    const base = auth.data.hassUrl;
    if (store.get("url") !== base) store.set("url", base);
    learnAddresses(conn, base, known);
    conn.addEventListener("reconnect-error", (c, err) => { if (err === HAWS.ERR_INVALID_AUTH) { saveTokens(null); location.reload(); } });
    {
      let gone = false, tm = 0, bar = null;
      const off = () => { clearTimeout(tm); tm = 0; if (bar) { bar.remove(); bar = null; } };
      const soon = () => {
        off(); if (!gone || document.hidden) return;
        tm = setTimeout(() => {
          if (!gone || document.hidden || bar) return;
          bar = document.createElement("div"); bar.className = "bh-lost"; bar.setAttribute("role", "status"); bar.textContent = "Can't reach your home. Showing the last readings.";
          bar.style.cssText = "position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 70px);transform:translateX(-50%);z-index:2147483000;width:max-content;max-width:min(400px,calc(100% - 140px));box-sizing:border-box;background:#0F1B2D;color:#fff;font:700 14px/1.35 'Nunito Sans',system-ui,sans-serif;padding:10px 16px;border-radius:20px;text-align:center;text-wrap:balance;pointer-events:none;box-shadow:0 4px 16px rgba(15,27,45,.25)";
          document.body.appendChild(bar);
        }, 10000);
      };
      conn.addEventListener("disconnected", () => { gone = true; soon(); });
      conn.addEventListener("ready", () => { gone = false; off(); });
      document.addEventListener("visibilitychange", soon);
    }

    // First sign-in: the owner must replace the starting password Bushby set at the bench (11 Dec 2026).
    if (await needsNewPassword(conn)) { const done = await askNewPassword(conn); if (!done) return; }

    // Find the 3D model. Its folder has a hard-to-guess name that only the signed-in home knows (from its 3D Home sidebar page).
    let moduleUrl = null, hostUrl = null, panels = {};
    try {
      panels = (await conn.sendMessagePromise({ type: "get_panels" })) || {};
      const at = (name) => {
        const p = Object.values(panels).find((x) => x && x.component_name === "custom" && x.config && x.config._panel_custom && x.config._panel_custom.name === name);
        return p && p.config._panel_custom.module_url ? new URL(p.config._panel_custom.module_url, base + "/").href : null;
      };
      moduleUrl = at("bushby-home");
      if (GEN && !HOME.wall) hostUrl = at("huso-host");
    } catch (e) {}
    has3dHome = !!moduleUrl;
    if (hostUrl) hostPage = view3d.on && moduleUrl ? view3d.mode : "host";
    window.__husoBack.check();
    if (hostPage === "guest") window.__husoGuestView = true; // the 3D home then hides what guests never see
    document.documentElement.classList.toggle("bh-host", hostPage === "3d"); // the 3D home makes room for our buttons
    if (hostPage === "host") return openHost(conn, auth, base, hostUrl, panels, !!moduleUrl);
    loading("Loading your 3D home…");
    const notInstalled = () => showProblem("Your 3D home isn't installed yet", "Your home is connected, but its 3D model isn't set up yet. Ask Huso to install it.");
    if (!moduleUrl) return notInstalled();
    try {
      const r = await fetch(new URL("home.html", moduleUrl).href, { method: "HEAD", cache: "no-cache" });
      if (!r.ok) return notInstalled();
    } catch (e) {
      return blocked("3D model");
    }

    const hass = await makeHass(conn, auth, base);
    await nameHome(conn);
    let admin = true; try { admin = !!(await HAWS.getUser(conn)).is_admin; } catch (e) {}
    ownCopies(base);
    try { const u = new URL(moduleUrl); u.searchParams.set("t", Date.now()); await import(u.href); }
    catch (e) { return showProblem("Couldn't load your 3D home", "Something went wrong loading the model. Try again in a minute."); }

    if (GEN && !HOME.wall && !guestLogin) recentIs(hostPage ? () => { try { sessionStorage.setItem(ROOT + "tap", rget("active")); } catch (e) {} go("?home=" + encodeURIComponent(rget("active"))); } : homeRecent);
    const el = document.createElement("bushby-home");
    window.addEventListener("bushby-ready", () => {
      const shell = document.getElementById("bh-shell"); if (shell) shell.remove();
      const bar = document.querySelector("header.bar");
      if (bar) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn bh-gear"; b.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`; b.title = GEN ? "Settings" : "Sign out or change home"; b.setAttribute("aria-label", GEN ? "Settings" : "Sign out or change home");
        b.onclick = GEN ? () => homeSheet() : signOut; if (hostPage !== "3d" || !rget("slot:" + rget("active"))) bar.insertBefore(b, bar.firstChild); // a host's Settings are on the dashboard
        if (hostPage === "3d") {
          const h = document.createElement("button"); h.type = "button"; h.className = "btn bh-back"; h.textContent = "Dashboard"; h.setAttribute("aria-label", "Back to the host dashboard");
          h.onclick = flip; bar.appendChild(h); // one of the page's own buttons, so it lines up with them on every screen
          const g = document.createElement("button"); g.type = "button"; g.className = "bh-asg"; g.textContent = "Guest view"; g.setAttribute("aria-label", "See what your guests see");
          g.onclick = seeAsGuest; bar.appendChild(g);
        }
        if (hostPage === "guest") guestBar();
      }
    }, { once: true });
    let started = false;
    keepHonest();
    HAWS.subscribeEntities(conn, (ents) => {
      hass.states = ents; isLet = "input_boolean.guests_staying" in ents; guestLogin = isLet && !admin;
      if (!started) { started = true; document.body.appendChild(el); setTimeout(() => { setupPush(hass, base, conn); setupWebPush(hass, base, conn); if (hostPage !== "guest") setupPeople(hass, base, conn).then(() => homeExtras(hass, base, conn)).catch(() => {}); }, 4000); }
      el.hass = hostPage === "guest" ? asGuest(hass) : { ...hass };
    });
  }

  // ---------- push alerts (store app only, 6 Dec 2026) ----------
  // In the Bushby store app (Capacitor), the phone signs itself in to the home's Home Assistant as a phone, the way the
  // Home Assistant app does (mobile_app). Home Assistant then has a notify.mobile_app_bushby_... action for it, and sends
  // each alert to the Bushby push service, which hands it to Firebase for delivery. In a browser this does nothing.
  const PUSH_URL = "https://push.bushbysmarthomes.co.uk/notify";
  // A home that moved to a new address (huso- in place of bsh-): the phone's sign-up is kept under the old one. Take it along, so its
  // alerts carry on and the phone isn't listed twice.
  const bringPhone = (key, base) => {
    if (store.get(key)) return; const pre = K + "push:", old = nsKeys(pre).filter((k) => hidOf(k.slice(pre.length)) === hidOf(base)); if (!old.length) return;
    try { store.set(key, localStorage.getItem(old[0])); old.forEach((k) => localStorage.removeItem(k)); } catch (e) {}
  };
  async function setupPush(hass, base, conn) {
    const C = window.Capacitor;
    const PN = C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.PushNotifications;
    if (!PN) return;
    // 0.9 (16 Dec 2026): the app shows alerts itself, with buttons, and can tell the hub "home" or "out". The page that
    // offers it is Alerts & automations > Who's home. Only the word is sent, to the home's own hub, never a position.
    const HH = C.isPluginAvailable && C.isPluginAvailable("HusoHome") ? C.Plugins.HusoHome : null;
    let VER = "0.4";
    if (HH) { VER = "0.9"; try { VER = (await C.Plugins.App.getInfo()).version || VER; } catch (e) {} }
    const key = "push:" + base;
    bringPhone(key, base);
    const known = () => { try { return JSON.parse(store.get(key) || "null"); } catch (e) { return null; } };
    const presence = async () => {
      if (!HH) return;
      const me = known(), id = me && me.webhook_id; let s = {};
      if (id) { try { s = await HH.setHome({ id, url: base + "/api/webhook/" + id }); HH.check(); } catch (e) {} }
      // 20 Dec 2026 (one hub's home spot was moved after she started sharing, and Matt: "I shouldn't have to do that"):
      // each time the app opens, a phone that is sharing checks the home's spot on the hub and quietly takes up a new one.
      try {
        const z = hass.states["zone.home"], c = hass.config || {}, at = (z && z.attributes) || {};
        const spot = { lat: at.latitude ?? c.latitude, lon: at.longitude ?? c.longitude, radius: at.radius || 150 }, sk = "spot:" + base, was = store.get(sk), now = JSON.stringify(spot);
        if (id && s.share && spot.lat != null && was !== now) { const a = await HH.share({ id, ...spot }); if (a && a.ok) store.set(sk, now); }
      } catch (e) {}
      window.__husoPresence = {
        on: () => !!s.share,
        set: async (want) => {
          if (!id) return "Allow notifications for Huso in the phone's settings first, then close and reopen the app.";
          if (!want) { await HH.stop({ id }); s = { share: false }; return "ok"; }
          const z = hass.states["zone.home"], c = hass.config || {}, at = (z && z.attributes) || {};
          const spot = { lat: at.latitude ?? c.latitude, lon: at.longitude ?? c.longitude, radius: at.radius || 150 };
          const a = await HH.share({ id, ...spot });
          if (a.ok) store.set("spot:" + base, JSON.stringify(spot));
          s = { share: !!a.ok }; return a.ok ? "ok" : a.problem || "Couldn't switch it on. Try again.";
        },
      };
    };
    try {
      let perm = await PN.checkPermissions();
      if (perm.receive === "prompt" || perm.receive === "prompt-with-rationale") perm = await PN.requestPermissions();
      if (perm.receive !== "granted") { await presence(); return; }
      try { await PN.createChannel({ id: "bushby_alerts", name: "Home alerts", description: "Leaks, doors, batteries and other alerts from your home", importance: 5, visibility: 1, vibration: true }); } catch (e) {}
      const token = await new Promise((res, rej) => {
        let done = false;
        PN.addListener("registration", (t) => { if (!done) { done = true; res(t.value); } });
        PN.addListener("registrationError", (e) => { if (!done) { done = true; rej(e); } });
        PN.register();
        setTimeout(() => { if (!done) { done = true; rej(new Error("no push token")); } }, 20000);
      });
      const saved = known();
      const ua = navigator.userAgent, m = ua.match(/Android\s+([\d.]+);\s*([^;)]+)/);
      let model = (m && m[2] ? m[2].replace(/\s*Build\/.*$/, "").trim() : "phone").slice(0, 40);
      if (/^K$/.test(model)) model = "phone"; // Chrome hides the real model ("Android 10; K")
      const osv = m ? m[1] : "";
      const app_data = { push_token: token, push_url: PUSH_URL };
      if (!saved && HH) {
        // The app moved to a new web address (18 Dec 2026): the phone still knows its sign-up at this hub. Keep using it, so
        // the alerts already set up for this phone carry on and it isn't listed twice.
        let who = ""; try { const u = await HAWS.getUser(conn); who = (u && u.name ? String(u.name).split(/\s+/)[0] : ""); } catch (e) {}
        const device_name = ("Bushby " + (who || "phone") + " " + model).replace(/\s+/g, " ").trim().slice(0, 60);
        let ids = []; try { ids = (await HH.known({ base })).ids || []; } catch (e) {} // app 0.12 and older can't say
        for (const id of ids) {
          try {
            const r = await fetch(base + "/api/webhook/" + id, { method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type: "update_registration", data: { app_data, app_version: VER, device_name, manufacturer: "Android", model, os_version: osv } }) });
            const back = r.ok ? await r.json().catch(() => null) : null; // a removed phone answers with an error or nothing
            if (back && back.device_name) { store.set(key, JSON.stringify({ webhook_id: id, token, device_name: back.device_name, v: VER })); await presence(); return; }
          } catch (e) {}
        }
      }
      if (saved && saved.webhook_id) {
        if (saved.token === token && (saved.v || "0.4") === VER) { await presence(); return; }
        const r = await fetch(base + "/api/webhook/" + saved.webhook_id, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "update_registration", data: { app_data, app_version: VER, device_name: saved.device_name, manufacturer: "Android", model, os_version: osv } }) });
        if (r.ok) { store.set(key, JSON.stringify({ ...saved, token, v: VER })); await presence(); return; }
        // registration was removed in Home Assistant: register again below
      }
      let who = "";
      try { const u = await HAWS.getUser(conn); who = (u && u.name ? String(u.name).split(/\s+/)[0] : ""); } catch (e) {}
      const device_name = ("Bushby " + (who || "phone") + " " + model).replace(/\s+/g, " ").trim().slice(0, 60);
      const reg = await hass.callApi("POST", "mobile_app/registrations", {
        device_id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
        app_id: "uk.co.bushbysmarthomes.app", app_name: "Bushby", app_version: VER,
        device_name, manufacturer: "Android", model, os_name: "Android", os_version: osv,
        supports_encryption: false, app_data,
      });
      if (reg && reg.webhook_id) store.set(key, JSON.stringify({ webhook_id: reg.webhook_id, token, device_name, v: VER }));
      await presence();
    } catch (e) { console.warn("Bushby push alerts not set up", e); }
  }

  // ---------- alerts on an iPhone, without an App Store app (16 Dec 2026) ----------
  // Huso added to an iPhone's Home Screen (iOS 16.4 or later) can get alerts by web push. The phone signs itself in to the
  // home as a phone, like the Android app, so it gets its own notify.mobile_app_bushby_..._iphone action. Its push token is
  // "webpush:" plus the address Apple gave this phone. iOS only lets us ask after a tap, hence the button.
  // Does nothing in the Android app, in an ordinary Safari tab, or on any other phone or computer.
  const WEBPUSH_KEY_URL = "https://push.bushbysmarthomes.co.uk/webpush-key";
  async function setupWebPush(hass, base, conn) {
    if (!GEN || HOME.wall || window.Capacitor || navigator.standalone !== true) return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
    const VER = "web-1", key = "push:" + base;
    bringPhone(key, base);
    const known = () => { try { return JSON.parse(store.get(key) || "null"); } catch (e) { return null; } };
    let user = null; try { user = await HAWS.getUser(conn); } catch (e) { return; }
    // Holiday lets: alerts are for the hosts, so a guest's login is never asked
    if (hass.states["input_boolean.guests_staying"] && !(user && user.is_admin)) return;

    let serverKey = null, worker = null;
    const ready = async () => {
      if (!serverKey) {
        const r = await fetch(WEBPUSH_KEY_URL); if (!r.ok) throw new Error("alerts key " + r.status);
        const k = (await r.json()).key.replace(/-/g, "+").replace(/_/g, "/");
        serverKey = Uint8Array.from(atob(k), (c) => c.charCodeAt(0));
      }
      if (!worker) { await navigator.serviceWorker.register("sw.js"); worker = await navigator.serviceWorker.ready; }
    };
    const sameKey = (sub) => { const a = sub.options && sub.options.applicationServerKey; if (!a) return true; const b = new Uint8Array(a); return b.length === serverKey.length && b.every((x, i) => x === serverKey[i]); };
    const register = async () => {
      let sub = await worker.pushManager.getSubscription();
      if (sub && !sameKey(sub)) { await sub.unsubscribe(); sub = null; }
      if (!sub) sub = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
      const j = sub.toJSON(), token = "webpush:" + JSON.stringify({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
      const app_data = { push_token: token, push_url: PUSH_URL }, saved = known();
      const osv = ((navigator.userAgent.match(/OS (\d+(?:_\d+)*) like Mac/) || [])[1] || "").replace(/_/g, ".");
      const model = /iPad/.test(navigator.userAgent) ? "iPad" : "iPhone";
      if (saved && saved.webhook_id) {
        if (saved.token === token && saved.v === VER) return;
        const r = await fetch(base + "/api/webhook/" + saved.webhook_id, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "update_registration", data: { app_data, app_version: VER, device_name: saved.device_name, manufacturer: "Apple", model, os_version: osv } }) });
        if (r.ok) { store.set(key, JSON.stringify({ ...saved, token, v: VER })); return; }
        // the phone was removed in Home Assistant: register it again below
      }
      const who = user && user.name ? String(user.name).split(/\s+/)[0] : "";
      const device_name = ("Bushby " + (who || "phone") + " " + model).slice(0, 60);
      const reg = await hass.callApi("POST", "mobile_app/registrations", {
        device_id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
        app_id: "uk.co.bushbysmarthomes.app", app_name: "Bushby", app_version: VER,
        device_name, manufacturer: "Apple", model, os_name: "iOS", os_version: osv,
        supports_encryption: false, app_data,
      });
      if (!reg || !reg.webhook_id) throw new Error("home didn't register the phone");
      store.set(key, JSON.stringify({ webhook_id: reg.webhook_id, token, device_name, v: VER }));
    };

    try { await ready(); } catch (e) { console.warn("Huso alerts not ready", e); return; } // the push service has no key yet: offer nothing
    if (Notification.permission === "granted") { try { await register(); } catch (e) { console.warn("Huso alerts not set up", e); webAlerts = ask; } return; }
    webAlerts = ask;
    if (Notification.permission === "default" && !store.get("noalerts")) ask();

    function ask() {
      if (document.getElementById("bh-alerts")) return;
      const wrap = document.createElement("div"); wrap.className = "bhx"; wrap.id = "bh-alerts"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", "Alerts from your home");
      wrap.innerHTML = `<div class="bhx-card"><h2>Get alerts from your home?</h2>
        <p class="bh-al" role="status">Huso can tell you about things like a leak or a door left open, even when it's closed.</p>
        <button class="bhx-b go" type="button" data-a="yes">Allow alerts</button>
        <button class="bhx-b" type="button" data-a="no">Not now</button></div>`;
      document.body.appendChild(wrap);
      const say = (t) => { wrap.querySelector(".bh-al").textContent = t; };
      const yes = wrap.querySelector("[data-a=yes]"), no = wrap.querySelector("[data-a=no]");
      no.onclick = () => { if (Notification.permission !== "granted") store.set("noalerts", "1"); wrap.remove(); };
      yes.onclick = async () => {
        const p = Notification.requestPermission(); // must come first, straight from the tap
        yes.disabled = true;
        try {
          if ((await p) !== "granted") { say("Alerts are off for Huso. To turn them on, open the iPhone's Settings, then Notifications, then Huso, and switch on Allow Notifications."); yes.remove(); no.textContent = "Close"; return; }
          say("Setting up alerts…");
          await register();
          webAlerts = null; store.set("noalerts", null); wrap.querySelector("h2").textContent = "Alerts are on";
          say("This iPhone is ready for alerts. " + (user && user.is_admin ? "Choose which ones it gets in Menu, then Alerts & automations." : "The person who looks after your home can now choose which ones it gets.")); yes.remove(); no.textContent = "Done";
        } catch (e) { console.warn("Huso alerts not set up", e); say("That didn't work. Check you're online, then try again."); yes.disabled = false; }
      };
    }
  }

  // ---------- a new version without closing the app (Matt, 16-17 Dec 2026) ----------
  // This page is read once, when the app starts. When somebody comes back to the app it asks Huso which version is the newest,
  // and loads itself again if there is a newer one. Never while something is being filled in: then it waits for the next time.
  // Once per version, so it can't go round in circles. Huso Home only: a holiday let's tablet and wall screens are left alone.
  let isLet = false;
  const MINE = (/core\.js\?v=([0-9a-z]+)/.exec((document.currentScript && document.currentScript.src) || "") || [])[1];
  function keepFresh() {
    if (!GEN || HOME.wall || !MINE) return;
    const filling = () => !!document.querySelector(".bhp,.ba-sheet,.bq-sheet,.bx-sheet,#bh-shell input[type=password]") ||
      [...document.querySelectorAll("input,textarea")].some((e) => !/^(checkbox|radio|button|range|hidden)$/.test(e.type) && (e === document.activeElement || e.value !== e.defaultValue));
    const ok = () => document.visibilityState === "visible" && !leaving && !isLet && !/[?&](code|auth_callback)=/.test(location.search) && !filling();
    let asking = false;
    document.addEventListener("visibilitychange", async () => {
      if (asking || !ok()) return;
      asking = true;
      try {
        const r = await fetch(location.pathname, { cache: "no-store" });
        const v = r.ok && (/core\.js\?v=([0-9a-z]+)/.exec(await r.text()) || [])[1];
        if (v && v !== MINE && ok() && sessionStorage.getItem("huso:loaded-for") !== v) { sessionStorage.setItem("huso:loaded-for", v); again(); }
      } catch (e) { /* offline, or no storage: next time */ }
      asking = false;
    });
  }
  keepFresh();

  // Wall screens: hide the phone/tablet bars and keep the screen on
  if (HOME.wall) {
    const full = () => {
      if (document.fullscreenElement || matchMedia("(display-mode: fullscreen)").matches) return;
      const el = document.documentElement;
      if (el.requestFullscreen) el.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
    };
    addEventListener("pointerdown", full, { capture: true });
    let lock = null;
    const awake = async () => { try { if (navigator.wakeLock && !lock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => (lock = null)); } } catch (e) {} };
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") awake(); });
    awake();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
