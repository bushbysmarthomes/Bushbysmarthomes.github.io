// Huso demo: this page talks to a pretend hub in the page around it. Nothing leaves the browser.
(() => {
  let w = window, as = ""; const up = [w];
  for (let i = 0; i < 6; i++) { try { as = as || w.__as || new URLSearchParams(w.location.search).get("as") || ""; if (w.__demo) break; if (w.parent === w) break; w = w.parent; up.push(w); } catch (e) { break; } }
  const D = w.__demo; window.__as = as; const app = up[Math.max(0, up.length - 2)];
  window.__top = app; window.__par = window === app ? window : window.parent; window.__L = D.base; window.__app = app; window.__fakeTime = D.fake();
  // kept in memory only, so every visit starts fresh
  for (const n of ["localStorage", "sessionStorage"]) { const m = (D.mem[n + as] = D.mem[n + as] || {});
    const s = { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; }, clear: () => { Object.keys(m).forEach((k) => delete m[k]); }, key: (i) => Object.keys(m)[i] ?? null, get length() { return Object.keys(m).length; } };
    try { Object.defineProperty(window, n, { value: s, configurable: true }); } catch (e) {} }
  const tok = { access_token: "demo", refresh_token: "demo", expires_in: 1e6, token_type: "Bearer", hassUrl: location.origin, clientId: location.origin + "/", expires: Date.now() + 1e10 };
  if (!localStorage.getItem("hassTokens")) { localStorage.setItem("hassTokens", JSON.stringify(tok)); localStorage.setItem("huso-tour:" + D.users[as].id, "x"); if ((as === "guest" || as === "wall") && innerWidth > 760) localStorage.setItem("bzWallTest", "1"); }
  if ((as === "guest" || as === "wall") && innerWidth > 760) window.fully = { getScreenBrightness: () => 178, setScreenBrightness: () => {}, getBatteryLevel: () => 96, isPlugged: () => true };
  class Sock extends EventTarget {
    constructor() { super(); this.readyState = 0; this.c = D.connect(as, (o) => setTimeout(() => this.readyState === 1 && this.fire("message", { data: JSON.stringify(o) }), 20)); setTimeout(() => { this.readyState = 1; this.fire("open"); this.c.hello(); }, 10); }
    fire(t, o) { const e = t === "message" ? new MessageEvent(t, o) : new Event(t); this.dispatchEvent(e); if (this["on" + t]) this["on" + t](e); }
    send(x) { const m = JSON.parse(x); (Array.isArray(m) ? m : [m]).forEach((q) => this.c.recv(q)); }
    close() { if (this.readyState > 1) return; this.readyState = 3; this.c.bye(); setTimeout(() => { const e = new Event("close"); e.code = 1000; e.wasClean = true; this.dispatchEvent(e); if (this.onclose) this.onclose(e); }, 5); }
  }
  Object.assign(Sock, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }); Object.assign(Sock.prototype, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }); window.WebSocket = Sock;
  const real = window.fetch.bind(window), ok = (o) => Promise.resolve(new Response(typeof o === "string" ? o : JSON.stringify(o), { headers: { "content-type": "application/json" } }));
  window.fetch = (u, o) => { let x; try { x = new URL(u instanceof Request ? u.url : String(u), document.baseURI); } catch (e) { return Promise.reject(e); }
    if (x.protocol === "blob:" || x.protocol === "data:") return real(u, o);
    if (x.pathname.startsWith("/local/")) { const p = x.pathname.slice(7); return /^huso\.html/.test(p) ? Promise.resolve(new Response("", { status: 404 })) : real(D.base + p, o); }
    if (x.pathname === "/auth/token") return ok(tok);
    if (x.pathname.startsWith("/api/")) return ok(D.api(o && o.method || "GET", x.pathname, o && o.body ? JSON.parse(o.body) : null));
    if (x.pathname.startsWith("/auth/")) return ok({});
    if (/kraken|octopus/.test(x.hostname)) return ok(/VAR-/.test(x.pathname) ? { results: [{ payment_method: "DIRECT_DEBIT", valid_to: null, value_inc_vat: D.EN.R.e }] } : D.prices());
    if (/^help\./.test(x.hostname)) { D.help(); return ok({ sent: true }); }
    if (x.origin !== new URL(D.base).origin) return Promise.reject(new TypeError("demo"));
    if (/\.glbz?$/.test(x.pathname)) return real(x.origin + x.pathname.replace(/\.(glbz?)$/, "-$1.json")).then((r) => r.ok ? r.json() : Promise.reject(new TypeError("demo"))).then((j) => { const b = atob(j.d), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return new Response(a, { headers: { "content-type": "model/gltf-binary", "content-length": String(a.length) } }); });
    return real(u, o); };
  window.open = () => null;
  // signing out has nothing to go back to here
  if (window === app) { const hide = () => document.querySelectorAll("button,a").forEach((b) => { if (/^(Sign out of this home|Sign out|Step-by-step guide ›)$/.test(b.textContent.trim()) && b.style.display !== "none") b.style.display = "none"; }); let q = 0; new MutationObserver(() => { if (!q) q = setTimeout(() => { q = 0; hide(); }, 60); }).observe(document, { childList: true, subtree: true }); }
  if (window === app) addEventListener("bushby-ready", () => D.up(as));
})();
