// Huso HQ alerts (Cloudflare Worker): hq-alerts.husohost.co.uk
// 23 Dec 2026, Matt: "Huso HQ, I should get an alert through that HQ straight away when there's an outage."
//
// Once a minute it asks every watched home's own address for a small public file. Nothing is installed on the hub.
//   - The hub can't be reached at all (power, broadband or the hub itself): alert after 3 minutes.
//   - The hub's link is up but Home Assistant isn't answering: alert after 10 minutes, so restarts and updates stay quiet.
// The Healthchecks email stays as the backup: it doesn't use Cloudflare.
//
// Secret, typed by Matt in Cloudflare, never in code, Notion or chat:
//   HQ_PASS   the Ask HQ password (HQ sends the one already kept on the phone)
// The signing key for the phone alerts is made here on first use and never leaves. Home names, addresses and phones
// are kept only in this Worker's own database.

const ORIGIN = "https://app.husohost.co.uk";
const GONE_MS = 3 * 60e3, SOFT_MS = 10 * 60e3, SLACK = 20e3;   // the clock ticks a few seconds early or late
const TIMEOUT = 10e3, MAX_HOMES = 40, MAX_PHONES = 10;
const HOME_AT = /^huso-[a-z0-9]{3,12}\.(husohost|husohome)\.co\.uk$|^(huso|bsh)-[a-z0-9]{3,12}\.bushbysmarthomes\.co\.uk$/;
const PUSH_AT = /(^|\.)push\.apple\.com$|^fcm\.googleapis\.com$|(^|\.)push\.services\.mozilla\.com$|(^|\.)notify\.windows\.com$/;

const enc = (s) => new TextEncoder().encode(s);
const unb64 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const b64url = (b) => btoa(String.fromCharCode(...(typeof b === "string" ? enc(b) : new Uint8Array(b)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const join = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const EC = { name: "ECDH", namedCurve: "P-256" };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": ORIGIN, "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "GET,POST", vary: "origin" } });
const clock = (t) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const span = (ms) => { const m = Math.max(1, Math.round(ms / 60e3)); if (m < 60) return m + (m === 1 ? " minute" : " minutes"); const h = Math.floor(m / 60), r = m % 60; return h + (h === 1 ? " hour" : " hours") + (r ? " " + r + " min" : ""); };

async function samePass(a, b) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc(s)))), p = new Uint8Array(x), q = new Uint8Array(y);
  let d = 0; for (let i = 0; i < p.length; i++) d |= p[i] ^ q[i];
  return d === 0;
}
export function homeUrl(s) { try { const u = new URL(s); return u.protocol === "https:" && !u.port && !u.username && HOME_AT.test(u.hostname) ? u.origin : null; } catch (e) { return null; } }
export function phone(s) {
  try {
    const u = new URL(s.endpoint), p256dh = unb64(s.p256dh), auth = unb64(s.auth);
    if (u.protocol !== "https:" || u.port || u.username || !PUSH_AT.test(u.hostname) || p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) return null;
    return { url: u, p256dh, auth };
  } catch (e) { return null; }
}

// up: Home Assistant answered. soft: the home's link is up, Home Assistant isn't. gone: nothing there. unsure: something else answered.
export async function probe(url) {
  try {
    const r = await fetch(url + "/manifest.json?hq=" + Date.now(), { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "user-agent": "Huso-HQ-alerts" }, cf: { cacheTtl: 0 } });
    if (r.status === 200) { const j = await r.json().catch(() => null); return j && (j.name || j.short_name) ? "up" : "unsure"; }
    try { await r.body?.cancel(); } catch (e) { /* ignore */ }
    if (r.status === 502 || r.status === 503 || r.status === 504) return "soft";
    return r.status >= 500 ? "gone" : "unsure";
  } catch (e) { return "gone"; }
}

/* ---------- web push, RFC 8291 (same as push-service) ---------- */
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
async function encryptFor(sub, text) {
  const pair = await crypto.subtle.generateKey(EC, true, ["deriveBits"]), mine = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const theirs = await crypto.subtle.importKey("raw", sub.p256dh, EC, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, pair.privateKey, 256));
  const ikm = await hkdf(sub.auth, shared, join(enc("WebPush: info\0"), sub.p256dh, mine), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, enc("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(salt, ikm, enc("Content-Encoding: nonce\0"), 12);
  return join(salt, Uint8Array.of(0, 0, 16, 0, mine.length), mine, new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(enc(text), Uint8Array.of(2)))));
}
async function vapidHeader(k, url) {
  const t = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" })) + "." + b64url(JSON.stringify({ aud: url.origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:hello@husohome.co.uk" }));
  const key = await crypto.subtle.importKey("jwk", k.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return `vapid t=${t}.${b64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc(t)))}, k=${k.pub}`;
}

/* ---------- what it remembers: a small Cloudflare database (D1), bound as DB ---------- */
let ready = false;
class Store {
  constructor(db) { this.db = db; }
  async open() {
    if (ready) return;
    await this.db.batch([this.db.prepare("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)"), this.db.prepare("CREATE TABLE IF NOT EXISTS bad (ip TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)")]);
    ready = true;
  }
  raw(k) { return this.db.prepare("SELECT v FROM kv WHERE k = ?").bind(k).first("v"); }
  async get(k) { const v = await this.raw(k); return v == null ? undefined : JSON.parse(v); }
  put(k, v) { return this.db.prepare("INSERT INTO kv (k, v) VALUES (?1, ?2) ON CONFLICT (k) DO UPDATE SET v = ?2").bind(k, JSON.stringify(v)).run(); }
  first(k, v) { return this.db.prepare("INSERT OR IGNORE INTO kv (k, v) VALUES (?, ?)").bind(k, JSON.stringify(v)).run(); }
  // Reads, changes and saves. If somebody else saved in between, it starts again from theirs, so nothing is lost.
  async change(k, fn) {
    await this.first(k, {});
    for (let i = 0; i < 8; i++) {
      const old = await this.raw(k), v = JSON.parse(old), out = fn(v), now = JSON.stringify(v);
      if (now === old || (await this.db.prepare("UPDATE kv SET v = ? WHERE k = ? AND v = ?").bind(now, k, old).run()).meta.changes) return out;
    }
    throw new Error("busy");
  }
  // Only one check at a time. A check that died lets go by itself after 3 minutes.
  async lock() { const t = Date.now(); return !!(await this.db.prepare("INSERT INTO kv (k, v) VALUES ('lock', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1 WHERE CAST(v AS INTEGER) < ?2").bind(String(t), t - 180e3).run()).meta.changes; }
  unlock() { return this.db.prepare("UPDATE kv SET v = '0' WHERE k = 'lock'").run(); }
}

/* ---------- the watcher ---------- */
export class Watch {
  constructor(env) { this.s = new Store(env.DB); this.env = env; }
  async key() {
    let k = await this.s.get("vapid");
    if (!k) {
      const p = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]), j = await crypto.subtle.exportKey("jwk", p.privateKey);
      k = { jwk: { kty: "EC", crv: "P-256", d: j.d, x: j.x, y: j.y }, pub: b64url(join(Uint8Array.of(4), unb64(j.x), unb64(j.y))) };
      await this.s.first("vapid", k); k = await this.s.get("vapid");   // two at once: the first one made is kept by both
    }
    return k;
  }
  // Sends to every phone (or one). True when at least one took it.
  async tell(msg, only) {
    const k = await this.key(), phones = (await this.s.get("phones")) || {}; let took = 0; const gone = [];
    await Promise.all(Object.entries(phones).map(async ([id, p]) => {
      if (only && id !== only) return;
      const sub = phone(p); if (!sub) return;
      try {
        const r = await fetch(sub.url.href, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT),
          headers: { authorization: await vapidHeader(k, sub.url), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "high" }, body: await encryptFor(sub, JSON.stringify(msg)) });
        if (r.ok) took++; else if (r.status === 404 || r.status === 410) gone.push(id);
      } catch (e) { /* tried again next minute */ }
    }));
    if (gone.length) await this.s.change("phones", (now) => gone.forEach((id) => { delete now[id]; }));
    return took > 0;
  }
  async check() {
    if (!(await this.s.lock())) return;
    try {
      const before = (await this.s.get("homes")) || {}, names = Object.keys(before); if (!names.length) return this.s.put("ran", Date.now());
      const got = await Promise.all(names.map((n) => probe(before[n].url))), now = Date.now();
      let down, back;
      const homes = await this.s.change("homes", (homes) => { down = []; back = [];   // from the newest list: HQ may have changed it meanwhile
      names.forEach((n, i) => {
        const h = homes[n], r = got[i]; if (!h || h.url !== before[n].url) return;
        h.last = r; if (r === "unsure") return;   // proves nothing either way
        if (r === "up") { h.seen = now; if (h.told) back.push(n); else { delete h.since; delete h.gone; } return; }
        if (!h.since) h.since = now;
        if (r === "gone") h.gone = h.gone || now; else delete h.gone;
        if (!h.told && ((h.gone && now - h.gone >= GONE_MS - SLACK) || now - h.since >= SOFT_MS - SLACK)) down.push(n);
      }); return homes; });
      const done = [];
      const watched = Object.keys(homes);
      if (down.length > 1 && down.length === watched.length) {
        if (await this.tell({ title: "No home is answering", body: `All ${down.length} homes went quiet at about ${clock(homes[down[0]].since)}. That is more likely Cloudflare than every hub at once.`, tag: "hq-all" })) done.push(...down.map((n) => [n, 1]));
      } else for (const n of down) {
        const h = homes[n], why = h.gone ? "Its hub, power or broadband is off." : "Its broadband is on, but the hub isn't answering.";
        if (await this.tell({ title: n + " is offline", body: `No answer since ${clock(h.since)}. ${why}`, tag: "hq-" + n })) done.push([n, 1]);
      }
      for (const n of back) if (await this.tell({ title: n + " is back", body: `Back at ${clock(now)}, after about ${span(now - homes[n].since)}.`, tag: "hq-" + n })) done.push([n, 0]);
      if (done.length) await this.s.change("homes", (h2) => {
        for (const [n, d] of done) if (h2[n]) { if (d) h2[n].told = now; else { delete h2[n].told; delete h2[n].since; delete h2[n].gone; } }
      });
      await this.s.put("ran", now);
    } finally { await this.s.unlock(); }
  }
  async status(id) {
    const homes = (await this.s.get("homes")) || {}, phones = (await this.s.get("phones")) || {};
    return { on: !!phones[id], phones: Object.keys(phones).length, ran: (await this.s.get("ran")) || null,
      homes: Object.keys(homes).sort().map((n) => ({ name: n, url: homes[n].url, last: homes[n].last || null, since: homes[n].since || null })) };
  }
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/key") return json(200, { key: (await this.key()).pub });
    const ip = req.headers.get("cf-connecting-ip") || "?", t = Date.now(), b = await this.env.DB.prepare("SELECT n, at FROM bad WHERE ip = ?").bind(ip).first();
    if (b && b.n >= 8 && t - b.at < 15 * 60e3) return json(429, { error: "wait" });
    const m = /^Bearer (.{1,200})$/.exec(req.headers.get("authorization") || "");
    if (!this.env.HQ_PASS) return json(503, { error: "setup" });
    if (!m || !(await samePass(m[1], this.env.HQ_PASS))) {
      await this.env.DB.batch([this.env.DB.prepare("DELETE FROM bad WHERE at < ?").bind(t - 15 * 60e3),
        this.env.DB.prepare("INSERT INTO bad (ip, n, at) VALUES (?1, 1, ?2) ON CONFLICT (ip) DO UPDATE SET n = n + 1, at = ?2").bind(ip, t)]);
      return json(401, { error: "passcode" });
    }
    if (b) await this.env.DB.prepare("DELETE FROM bad WHERE ip = ?").bind(ip).run();
    let q; try { const s = await req.text(); if (s.length > 20000) throw 0; q = JSON.parse(s); } catch (e) { return json(400, { error: "bad" }); }
    if (!q || typeof q !== "object") return json(400, { error: "bad" });
    const id = typeof q.endpoint === "string" ? q.endpoint : "";
    if (path === "/on") {
      if (!phone(q)) return json(400, { error: "phone" });
      if (!(await this.s.change("phones", (phones) => {
        if (!phones[id] && Object.keys(phones).length >= MAX_PHONES) return false;
        phones[id] = { endpoint: id, p256dh: q.p256dh, auth: q.auth }; return true;
      }))) return json(409, { error: "full" });
    } else if (path === "/off") {
      await this.s.change("phones", (phones) => { delete phones[id]; });
    } else if (path === "/homes") {
      await this.s.change("homes", (homes) => {
      for (const n of Array.isArray(q.stop) ? q.stop : []) delete homes[n];
      for (const h of Array.isArray(q.watch) ? q.watch.slice(0, MAX_HOMES) : []) {
        const url = h && homeUrl(h.url), n = h && typeof h.name === "string" ? h.name.trim().slice(0, 60) : ""; if (!url || !n) continue;
        if (homes[n] ? homes[n].url !== url : Object.keys(homes).length < MAX_HOMES) homes[n] = { url };
      }
      });
    } else if (path === "/test") {
      if (!(await this.tell({ title: "Huso HQ alerts are on", body: "This is a test. A real one says which home is offline and since when.", tag: "hq-test" }, id))) return json(502, { error: "push" });
    } else if (path !== "/status") return json(404, { error: "path" });
    return json(200, await this.status(id));
  }
}

async function watcher(env) { const w = new Watch(env); await w.s.open(); return w; }
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (req.method === "OPTIONS") return json(200, {});
    if (req.method === "GET" && u.pathname === "/") return json(200, { service: "Huso HQ alerts", ok: true });
    if (!(req.method === "GET" ? u.pathname === "/key" : req.method === "POST" && /^\/(on|off|homes|test|status)$/.test(u.pathname))) return json(404, { error: "path" });
    try { return await (await watcher(env)).fetch(req); } catch (e) { console.log("failed: " + (e && e.message)); return json(500, { error: "busy" }); }
  },
  async scheduled(ev, env, ctx) { ctx.waitUntil(watcher(env).then((w) => w.check())); },
};
