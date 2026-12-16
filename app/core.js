// Huso app (was Bushby Home app, renamed 14 Dec 2026; storage keys, device names and app_id stay bushby): signs in to the home's own Home Assistant and shows its 3D model.
// Each home has its own folder (e.g. /app/copenhagen/) that sets window.BUSHBY_HOME = {name, key}.
// Nothing here is home-specific or secret: the home's address and sign-in are kept only on this device.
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
  const hidOf = (url) => { let h = String(url || ""); try { h = new URL(h).host; } catch (e) {} const m = /^(bsh-[a-z0-9]+)\./i.exec(h); return (m ? m[1] : h.replace(/[^a-z0-9]+/gi, "-")).toLowerCase().slice(0, 60); };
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
  const css = `
  :root{--bg:#0F1B2D;--card:#16263D;--fg:#F4EFE6;--muted:#B4BCC8;--teal:#F2B33D;--line:rgba(244,239,230,.12)}
  html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  .bh-shell{min-height:100%;display:grid;place-items:center;padding:24px 16px;box-sizing:border-box}
  .bh-card{width:100%;max-width:420px;display:grid;gap:16px;text-align:center}
  .bh-card img{width:96px;height:96px;margin:0 auto;border-radius:22px}
  .bh-card h1{margin:0;font-size:26px;letter-spacing:.01em}
  .bh-card p{margin:0;color:var(--muted)}
  .bh-card label{text-align:left;font-weight:600;font-size:14px;display:grid;gap:6px}
  .bh-card input{font:inherit;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;outline:none}
  .bh-card input:focus{border-color:var(--teal)}
  .bh-card button{font:inherit;font-weight:700;border:0;border-radius:12px;padding:14px;background:var(--teal);color:#0F1B2D;cursor:pointer}
  .bh-card button.ghost{background:transparent;color:var(--muted);border:1px solid var(--line);font-weight:600}
  .bh-card small{color:var(--muted);font-size:13px}
  .bh-card .err{color:#ff9a8a;font-size:14px;text-align:left}
  .bh-card pre{text-align:left;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px;font-size:12.5px;overflow:auto;margin:0}
  .bh-spin{width:34px;height:34px;border:3px solid var(--line);border-top-color:var(--teal);border-radius:50%;margin:0 auto;animation:bhs 1s linear infinite}
  @keyframes bhs{to{transform:rotate(360deg)}}
  .bh-gear{margin-right:6px}
  .bh-pw{position:relative;display:block}
  .bh-pw input{width:100%;box-sizing:border-box;padding-right:52px}
  .bh-card button.bh-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:44px;height:44px;padding:0;display:grid;place-items:center;background:transparent;color:var(--muted);border-radius:10px}
  .bh-card button.bh-eye[aria-pressed="true"]{color:var(--teal)}
  .bh-card button:disabled{opacity:.6;cursor:default}`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
  const ICON = new URL("icons/huso-dark-icon-192.png", document.currentScript ? document.currentScript.src : location.href).href;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function screen(html) {
    let el = document.getElementById("bh-shell");
    if (!el) { el = document.createElement("main"); el.id = "bh-shell"; el.className = "bh-shell"; document.body.appendChild(el); }
    el.innerHTML = `<div class="bh-card"><img src="${ICON}" alt=""><h1>${esc(HOME.name)}</h1>${html}</div>`;
    return el;
  }
  const loading = (msg) => screen(`<div class="bh-spin"></div><p>${esc(msg)}</p>`);

  function normalise(u) {
    u = String(u || "").trim();
    if (!u) return "";
    // A Bushby home code (e.g. bsh-k7q2) is the home's own address on the Bushby domain
    if (/^bsh-[a-z0-9]{4,}$/i.test(u)) return "https://" + u.toLowerCase() + ".bushbysmarthomes.co.uk";
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    try { const x = new URL(u); return x.protocol + "//" + x.host; } catch (e) { return ""; }
  }

  // Show a saved Bushby address back as its home code
  function codeOf(u) {
    const m = /^https:\/\/(bsh-[a-z0-9]+)\.bushbysmarthomes\.co\.uk$/.exec(String(u || ""));
    return m ? m[1] : (u || "");
  }

  function showSetup(problem, adding) {
    const el = screen(`
      <p>Sign in to your home to see it in 3D.</p>
      ${HOME.generic ? `<label>Your home code
        <input id="bh-url" type="text" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" placeholder="bsh-xxxx" value="${esc(codeOf(adding ? "" : store.get("url")))}">
      </label>
      <small>It's on the card in your kit, and in your welcome email.</small>` : `<label>Your home's address
        <input id="bh-url" type="url" inputmode="url" autocomplete="url" placeholder="https://xxxx.ui.nabu.casa" value="${esc(store.get("url") || "")}">
      </label>`}
      ${problem ? `<div class="err">${esc(problem)}</div>` : ""}
      <button id="bh-go" type="button">Sign in</button>
      ${GEN && homes().length ? `<button id="bh-cancel" class="ghost" type="button">Back to your homes</button>` : ""}
      <small>You'll sign in with your own Home Assistant account. Your sign-in stays on this device.</small>`);
    const cancel = el.querySelector("#bh-cancel"); if (cancel) cancel.onclick = () => location.replace(location.pathname + "?view=homes");
    const go = async () => {
      const url = normalise(el.querySelector("#bh-url").value);
      if (!url) return showSetup(HOME.generic ? "Check your home code. It looks like bsh-xxxx." : "That doesn't look like a web address.", adding);
      if (url.startsWith("http://") && location.protocol === "https:")
        return showSetup("Use the secure address that starts with https:// (your Nabu Casa link).", adding);
      if (GEN) { const id = hidOf(url); useHome(id); rset("pending", id); }
      store.set("url", url);
      loading("Opening your home's sign-in page…");
      try { await HAWS.getAuth({ hassUrl: url, saveTokens, loadTokens: async () => null }); }
      catch (e) { showSetup("Couldn't reach that address. Check it and try again."); }
    };
    el.querySelector("#bh-go").onclick = go;
    el.querySelector("#bh-url").onkeydown = (e) => { if (e.key === "Enter") go(); };
  }

  function showProblem(title, body, extra, autoRetry) {
    const el = screen(`<p><b>${esc(title)}</b></p><p>${body}</p>${extra || ""}
      <button id="bh-retry" type="button">Try again</button>
      <button id="bh-out" class="ghost" type="button">${GEN ? "Your homes / sign out" : "Change home / sign out"}</button>`);
    el.querySelector("#bh-retry").onclick = () => location.reload();
    el.querySelector("#bh-out").onclick = GEN ? homeSheet : signOut;
    if (autoRetry) {
      // Try again by itself when the phone comes back online, when the app is reopened, and every 20 s (up to 15 times).
      let n = 0; try { n = +sessionStorage.getItem(K + "retries") || 0; sessionStorage.setItem(K + "retries", n + 1); } catch (e) {}
      addEventListener("online", () => location.reload(), { once: true });
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") location.reload(); });
      if (n < 15) setTimeout(() => { if (document.visibilityState === "visible") location.reload(); }, 20000);
    }
  }

  function signOut() {
    if (GEN) {
      const id = rget("active"), h = homes().find((x) => x.id === id);
      if (!confirm("Sign out of " + ((h && h.name) || window.__bushbyTitle || "this home") + " on this device? Your other homes stay signed in.")) return;
      nsKeys(ROOT + "h:" + id + ":").forEach((k) => { try { localStorage.removeItem(k); } catch (e) {} });
      const rest = homes().filter((x) => x.id !== id); saveHomes(rest); rset("active", rest.length ? rest[0].id : null);
      return location.replace(location.pathname + (rest.length > 1 ? "?view=homes" : ""));
    }
    if (!confirm("Sign out of " + HOME.name + " on this device?")) return;
    saveTokens(null);
    location.replace(location.pathname);
  }

  // ---------- several homes (shared app only) ----------
  const LIGHT = `
  .bhx{position:fixed;inset:0;z-index:60;background:rgba(11,31,51,.45);display:flex;align-items:flex-end;justify-content:center}
  .bhx-card{width:100%;max-width:520px;background:#F8F5EF;color:#0F1B2D;border-radius:18px 18px 0 0;padding:16px 16px calc(env(safe-area-inset-bottom,0px) + 16px);box-sizing:border-box;font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  @media (min-width:700px){.bhx{align-items:center}.bhx-card{border-radius:18px}}
  .bhx-card h2{margin:0 0 10px;font-size:20px}
  .bhx-b{display:flex;align-items:center;gap:12px;width:100%;min-height:50px;padding:0 12px;margin:0 0 6px;border:1px solid #E6DCCB;border-radius:12px;background:#fff;color:#0F1B2D;font:600 15px system-ui,sans-serif;text-align:left;cursor:pointer;box-sizing:border-box}
  .bhx-b small{margin-left:auto;color:#5A6472;font-weight:500}
  .bhx-b.go{background:#13294B;border-color:#13294B;color:#fff}
  .bhx-b.out{color:#A3261C}
  .bhx-b:focus-visible{outline:3px solid #13294B;outline-offset:2px}
  .bho{min-height:100%;background:#F8F5EF;color:#0F1B2D;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:calc(env(safe-area-inset-top,0px) + 22px) 20px calc(env(safe-area-inset-bottom,0px) + 28px);box-sizing:border-box}
  .bho-in{max-width:680px;margin:0 auto}
  .bho-head{display:flex;align-items:center;gap:12px}
  .bho-head img{width:36px;height:36px;border-radius:9px}
  .bho-head h1{margin:0;font-size:26px;letter-spacing:-.01em}
  .bho-sum{color:#5A6472;margin:6px 0 18px;font-size:15px}
  .bho-list{border-top:1px solid #E6DCCB}
  .bho-card{display:grid;grid-template-columns:1fr auto;align-items:center;column-gap:12px;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid #E6DCCB;padding:16px 2px;cursor:pointer;font:inherit;color:inherit}
  .bho-card:active{background:#F4EFE6}
  .bho-card:focus-visible{outline:3px solid #13294B;outline-offset:-3px}
  .bho-card .chev{grid-row:1 / span 3;grid-column:2;color:#8A99A6;font-size:26px;line-height:1}
  .bho-top{display:flex;align-items:baseline;gap:10px;grid-column:1}
  .bho-top b{font-size:19px;font-weight:650}
  .bho-top small{color:#8A99A6;font-size:13px}
  .bho-line{grid-column:1;margin:3px 0 2px;display:flex;align-items:flex-start;gap:8px;font-weight:600;font-size:15px}
  .bho-line::before{content:"";width:9px;height:9px;border-radius:50%;background:#2E9E6A;flex:none;margin-top:.5em}
  .bho-line.warn::before{background:#D9A21B}.bho-line.bad::before{background:#C0392B}.bho-line.off::before{background:#A9B5BE}
  .bho-line.bad{color:#A3261C}.bho-line.warn{color:#7A5200}.bho-line.off{color:#5A6472;font-weight:500}
  .bho-chips{grid-column:1;color:#5A6472;font-size:14.5px}
  .bho-add{display:block;margin:18px auto 0;background:none;border:0;color:#13294B;font:600 15px system-ui,sans-serif;padding:10px;cursor:pointer}
  .bho-foot{color:#8A99A6;font-size:13px;text-align:center;margin:6px 0 0}`;
  if (GEN) { const s2 = document.createElement("style"); s2.textContent = LIGHT; document.head.appendChild(s2); }
  const go = (q) => location.replace(location.pathname + q);
  let webAlerts = null; // set when this iPhone can have alerts but hasn't got them yet
  function homeSheet() {
    const list = homes(), act = rget("active");
    const wrap = document.createElement("div"); wrap.className = "bhx"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", "Your homes");
    wrap.innerHTML = `<div class="bhx-card"><h2>Your homes</h2>
      ${list.length > 1 ? `<button class="bhx-b go" type="button" data-a="all">All homes overview</button>` : ""}
      ${list.filter((h) => h.id !== act).map((h) => `<button class="bhx-b" type="button" data-open="${esc(h.id)}">Switch to ${esc(h.name || codeOf(h.url))}</button>`).join("")}
      <button class="bhx-b" type="button" data-a="add">+ Add a home</button>
      ${webAlerts ? `<button class="bhx-b" type="button" data-a="alerts">Allow alerts on this iPhone</button>` : ""}
      <button class="bhx-b out" type="button" data-a="out">Sign out of this home</button>
      <button class="bhx-b" type="button" data-a="close">Close</button></div>`;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) return close();
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.open) { rset("active", b.dataset.open); return go("?home=" + encodeURIComponent(b.dataset.open)); }
      const a = b.dataset.a;
      if (a === "all") go("?view=homes"); else if (a === "add") go("?view=add"); else if (a === "out") { close(); signOut(); }
      else if (a === "alerts") { close(); webAlerts(); } else close();
    });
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
    if (leaks.length || states.some((x) => dom(x) === "binary_sensor" && dc(x) === "moisture")) chips.push([leaks.length ? "wet" : "dry", leaks.length ? "r" : ""]);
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
      <div class="bho-list">${list.map((h) => `<button type="button" class="bho-card" data-id="${esc(h.id)}"><div class="bho-top"><b>${esc(h.name || codeOf(h.url))}</b>${h.id === act ? "<small>last opened</small>" : ""}</div><div class="bho-line off">Checking…</div><div class="bho-chips"></div><span class="chev" aria-hidden="true">›</span></button>`).join("")}</div>
      <button type="button" class="bho-add" id="bho-add">+ Add a home</button>
      <p class="bho-foot">Tap a home to open it in 3D. Updates every 2 minutes.</p></div>`;
    el.querySelector("#bho-add").onclick = () => go("?view=add");
    el.querySelectorAll(".bho-card").forEach((c) => { c.onclick = () => { rset("active", c.dataset.id); go("?home=" + encodeURIComponent(c.dataset.id)); }; });
    const results = {};
    const paint = () => {
      const vals = Object.values(results);
      const bad = vals.filter((r) => r.level === "bad").length, warn = vals.filter((r) => r.level === "warn").length, off = vals.filter((r) => r.level === "off").length;
      const sum = el.querySelector(".bho-sum");
      if (sum) sum.textContent = vals.length < list.length ? `Checking ${list.length} homes…` : bad ? `${bad} ${bad === 1 ? "home needs" : "homes need"} attention now` : warn || off ? [warn ? `${warn} to check` : "", off ? `${off} not connected` : ""].filter(Boolean).join(" · ") : "All homes are fine";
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
    catch (e) { try { conn.reconnect(true); } catch (x) { location.reload(); } }
    finally { checking = false; }
  }

  // ---------- a stand-in for Home Assistant's own frontend object, which the 3D model expects ----------
  async function makeHass(conn, auth, base) {
    const hass = { states: {}, entities: {}, areas: {}, devices: {}, services: {} };
    liveConn = conn;
    // A phone that has been asleep can keep a dead connection that never reports closing: then the model shows old
    // readings and button presses never reach home (27 Nov 2026, Worthing). Give up after 8 s, reconnect, and say so.
    const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error("No answer from home. Reconnecting, try again in a few seconds.")), ms))]);
    hass.callService = (d, s, data) => withTimeout(HAWS.callService(conn, d, s, data), 8000).catch((e) => { checkConn(); throw e; });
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

  // ---------- start ----------
  async function start() {
    const query = new URLSearchParams(location.search);
    const fromSignIn = query.has("auth_callback");
    if (GEN) {
      const view = query.get("view"), pick = query.get("home");
      if (fromSignIn) {
        // the slot this sign-in belongs to: the one being added, else the address the sign-in came back from
        let id = rget("pending");
        if (!id) { try { id = hidOf(JSON.parse(atob(query.get("state") || "")).hassUrl); } catch (e) {} }
        useHome(id || "new"); if (id) rset("pending", id);
      }
      else if (view === "add") { history.replaceState(null, "", location.pathname); useHome("new"); return showSetup("", true); }
      else if (!homes().length) { useHome("new"); return showSetup(); }
      else if (view === "homes" || (!pick && homes().length > 1)) { if (view) history.replaceState(null, "", location.pathname); return showOverview(); }
      else { const id = pick && homes().some((h) => h.id === pick) ? pick : (rget("active") || homes()[0].id); useHome(id); rset("active", id); if (pick) history.replaceState(null, "", location.pathname); }
    }
    const url = store.get("url");
    if (!fromSignIn && !store.get("tokens")) {
      if (GEN) {
        const act = rget("active"), others = homes().filter((h) => h.id !== act && localStorage.getItem(ROOT + "h:" + h.id + ":tokens"));
        if (others.length && !new URLSearchParams(location.search).has("home")) { rset("active", others[0].id); return showOverview(); }
      }
      return showSetup();
    }
    loading(fromSignIn ? "Signing you in…" : "Connecting to your home…");
    let auth;
    try { auth = await HAWS.getAuth({ hassUrl: url || undefined, saveTokens, loadTokens }); }
    catch (e) { saveTokens(null); return showSetup("Sign-in didn't finish. Please try again."); }
    if (fromSignIn) {
      store.set("url", auth.data.hassUrl); history.replaceState(null, "", location.pathname);
      if (GEN) {
        const id = rget("pending") || hidOf(auth.data.hassUrl); rset("pending", null);
        const l = homes(); if (!l.some((h) => h.id === id)) { l.push({ id, url: auth.data.hassUrl, name: "" }); saveHomes(l); }
        rset("active", id);
      }
    }

    let conn;
    const known = [auth.data.hassUrl, store.get("url")];
    try { ({ conn, auth } = await connectAny(auth)); }
    catch (e) {
      if (e === HAWS.ERR_INVALID_AUTH) { saveTokens(null); return showSetup("You've been signed out. Please sign in again."); }
      return showProblem("Can't reach your home", "Your home didn't answer. Check this phone is online, and that the Home Assistant box at home is switched on. The app will keep trying.", "", true);
    }
    try { sessionStorage.removeItem(K + "retries"); } catch (e) {}
    const base = auth.data.hassUrl;
    if (store.get("url") !== base) store.set("url", base);
    learnAddresses(conn, base, known);
    conn.addEventListener("reconnect-error", (c, err) => { if (err === HAWS.ERR_INVALID_AUTH) { saveTokens(null); location.reload(); } });

    // First sign-in: the owner must replace the starting password Bushby set at the bench (11 Dec 2026).
    if (await needsNewPassword(conn)) { const done = await askNewPassword(conn); if (!done) return; }

    // Find the 3D model. Its folder has a hard-to-guess name that only the signed-in home knows (from its 3D Home sidebar page).
    loading("Loading your 3D home…");
    let moduleUrl = null;
    try {
      const panels = await conn.sendMessagePromise({ type: "get_panels" });
      const p = Object.values(panels || {}).find((x) => x && x.component_name === "custom" && x.config && x.config._panel_custom && x.config._panel_custom.name === "bushby-home");
      if (p && p.config._panel_custom.module_url) moduleUrl = new URL(p.config._panel_custom.module_url, base + "/").href;
    } catch (e) {}
    const notInstalled = () => showProblem("Your 3D home isn't installed yet", "Your home is connected, but its 3D model isn't set up in Home Assistant yet. Ask Huso to install it.");
    if (!moduleUrl) return notInstalled();
    try {
      const r = await fetch(new URL("home.html", moduleUrl).href, { method: "HEAD", cache: "no-cache" });
      if (!r.ok) return notInstalled();
    } catch (e) {
      return showProblem("One setting is missing at home",
        "Home Assistant needs to allow the Huso app to load your 3D model. In Home Assistant's HTTP settings, add this to the allowed CORS origins (Huso can do this for you):",
        `<pre>${location.origin}</pre>`);
    }

    const hass = await makeHass(conn, auth, base);
    window.__bushbyTitle = HOME.name;
    // The shared app (one app for every home) takes its title from the home's own name in Home Assistant
    if (HOME.generic) {
      try {
        const cfg = await HAWS.getConfig(conn);
        if (cfg && cfg.location_name) {
          window.__bushbyTitle = cfg.location_name; document.title = cfg.location_name;
          const l = homes(), x = l.find((h) => h.id === rget("active")); if (x && x.name !== cfg.location_name) { x.name = cfg.location_name; saveHomes(l); }
        }
      } catch (e) {}
    }
    try { const u = new URL(moduleUrl); u.searchParams.set("t", Date.now()); await import(u.href); }
    catch (e) { return showProblem("Couldn't load your 3D home", "Something went wrong loading the model. Try again in a minute."); }

    const el = document.createElement("bushby-home");
    window.addEventListener("bushby-ready", () => {
      const shell = document.getElementById("bh-shell"); if (shell) shell.remove();
      const bar = document.querySelector("header.bar");
      if (bar) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn bh-gear"; b.textContent = "⚙"; b.title = GEN ? "Your homes" : "Sign out or change home"; b.setAttribute("aria-label", GEN ? "Your homes" : "Sign out or change home");
        b.onclick = GEN ? homeSheet : signOut; bar.insertBefore(b, bar.firstChild);
      }
    }, { once: true });
    let started = false;
    // keep the connection honest: check it whenever the app comes back to the front, comes back online, and every 30 s
    addEventListener("online", checkConn);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkConn(); });
    setInterval(() => { if (document.visibilityState === "visible") checkConn(); }, 30000);
    HAWS.subscribeEntities(conn, (ents) => {
      hass.states = ents;
      if (!started) { started = true; document.body.appendChild(el); setTimeout(() => { setupPush(hass, base, conn); setupWebPush(hass, base, conn); }, 4000); }
      el.hass = { ...hass };
    });
  }

  // ---------- push alerts (store app only, 6 Dec 2026) ----------
  // In the Bushby store app (Capacitor), the phone signs itself in to the home's Home Assistant as a phone, the way the
  // Home Assistant app does (mobile_app). Home Assistant then has a notify.mobile_app_bushby_... action for it, and sends
  // each alert to the Bushby push service, which hands it to Firebase for delivery. In a browser this does nothing.
  const PUSH_URL = "https://push.bushbysmarthomes.co.uk/notify";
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
    const known = () => { try { return JSON.parse(store.get(key) || "null"); } catch (e) { return null; } };
    const presence = async () => {
      if (!HH) return;
      const me = known(), id = me && me.webhook_id; let s = {};
      if (id) { try { s = await HH.setHome({ id, url: base + "/api/webhook/" + id }); HH.check(); } catch (e) {} }
      window.__husoPresence = {
        on: () => !!s.share,
        set: async (want) => {
          if (!id) return "Allow notifications for Huso in the phone's settings first, then close and reopen the app.";
          if (!want) { await HH.stop({ id }); s = { share: false }; return "ok"; }
          const z = hass.states["zone.home"], c = hass.config || {}, at = (z && z.attributes) || {};
          const a = await HH.share({ id, lat: at.latitude ?? c.latitude, lon: at.longitude ?? c.longitude, radius: at.radius || 150 });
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
