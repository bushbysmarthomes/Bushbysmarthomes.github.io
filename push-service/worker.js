// Bushby push service (Cloudflare Worker) — push.bushbysmarthomes.co.uk
//
// Home Assistant's mobile_app integration POSTs each notification for a Bushby app phone here
// (the app registers push_url = https://push.bushbysmarthomes.co.uk/notify and its FCM token as push_token).
// This passes it on to Firebase Cloud Messaging (HTTP v1), which delivers it to the phone.
//
// Secret (set by Matt in the Cloudflare dashboard, never in code or Notion):
//   FCM_SERVICE_ACCOUNT  the Firebase service account JSON (Project settings > Service accounts > Generate new private key)
//   VAPID_KEY            the web push signing key (a private P-256 key as JSON), for iPhones using Huso from the Home Screen
// iPhones (16 Dec 2026): their push_token is "webpush:" plus the address Apple gave the phone. Those alerts are encrypted
// for that phone and go straight to Apple, not through Firebase. GET /webpush-key gives the app the public half of the key.
// Nothing about the home is stored here. Messages are passed straight through.

const APP_ID = "uk.co.bushbysmarthomes.app";
const MAX_PER_DAY = 300;         // per phone, per Worker instance (best effort; HA spec asks the push server to report limits)
const counts = new Map();        // token -> { day, ok, err }
let cachedToken = null;          // { value, exp }

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const newer = (v, a, b) => { const [x, y] = String(v || "0").split(".").map((n) => parseInt(n, 10) || 0); return x > a || (x === a && (y || 0) >= b); };
function today() { return new Date().toISOString().slice(0, 10); }
function limits(c) {
  const t = new Date(); t.setUTCHours(24, 0, 0, 0);
  return { successful: c.ok, errors: c.err, maximum: MAX_PER_DAY, resetsAt: t.toISOString() };
}
function b64url(buf) {
  const bytes = typeof buf === "string" ? new TextEncoder().encode(buf) : new Uint8Array(buf);
  let s = ""; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function pemToDer(pem) {
  const b = atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""));
  const out = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out.buffer;
}

// Google OAuth access token from the service account (JWT bearer flow), cached until 5 min before expiry.
async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp - 300 > now) return cachedToken.value;
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  }));
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(sa.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(header + "." + claims));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + header + "." + claims + "." + b64url(sig),
  });
  if (!r.ok) throw new Error("oauth " + r.status);
  const j = await r.json();
  cachedToken = { value: j.access_token, exp: now + (j.expires_in || 3600) };
  return cachedToken.value;
}

// ---------- web push (iPhone Home Screen app) ----------
const enc = (s) => new TextEncoder().encode(s);
const unb64 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
const EC = { name: "ECDH", namedCurve: "P-256" };

// The phone's address, or null. Only Apple's own push servers are allowed, so nobody can make this service call elsewhere.
function webSub(token) {
  try {
    const s = JSON.parse(token.slice(8)), u = new URL(s.endpoint);
    if (u.protocol !== "https:" || u.port || u.username || !u.hostname.endsWith(".push.apple.com")) return null;
    const p256dh = unb64(s.p256dh), auth = unb64(s.auth);
    return p256dh.length === 65 && p256dh[0] === 4 && auth.length === 16 ? { url: u, p256dh, auth } : null;
  } catch (e) { return null; }
}
function vapid(env) {
  const k = JSON.parse(env.VAPID_KEY);
  if (!k.d || !k.x || !k.y) throw new Error("bad key");
  return { jwk: { kty: "EC", crv: "P-256", d: k.d, x: k.x, y: k.y }, pub: b64url(join(Uint8Array.of(4), unb64(k.x), unb64(k.y))) };
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
// RFC 8291 (aes128gcm): only the phone can read the result
async function encryptFor(sub, text) {
  const pair = await crypto.subtle.generateKey(EC, true, ["deriveBits"]);
  const mine = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const theirs = await crypto.subtle.importKey("raw", sub.p256dh, EC, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, pair.privateKey, 256));
  const ikm = await hkdf(sub.auth, shared, join(enc("WebPush: info\0"), sub.p256dh, mine), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(enc(text), Uint8Array.of(2))));
  return join(salt, Uint8Array.of(0, 0, 16, 0, mine.length), mine, body); // record size 4096
}
async function vapidHeader(v, url) {
  const t = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" })) + "." +
    b64url(JSON.stringify({ aud: url.origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:hello@husohome.co.uk" }));
  const key = await crypto.subtle.importKey("jwk", v.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc(t));
  return `vapid t=${t}.${b64url(sig)}, k=${v.pub}`;
}
async function sendWeb(v, sub, title, message, tag) {
  // Apple takes 4 KB at most, so shorten by size, not by letters (an emoji is 4 bytes)
  let body = message.slice(0, 2000), text;
  while (enc(text = JSON.stringify({ title, body, tag })).length > 3500) body = Array.from(body).slice(0, -100).join("");
  return fetch(sub.url.href, {
    method: "POST", redirect: "manual",
    headers: { authorization: await vapidHeader(v, sub.url), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "high" },
    body: await encryptFor(sub, text),
  });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/") return json(200, { service: "Bushby push", ok: true });
    if (req.method === "GET" && url.pathname === "/webpush-key") {
      let r; try { r = json(200, { key: vapid(env).pub }); } catch (e) { r = json(503, { message: "iPhone alerts not set up" }); }
      r.headers.set("access-control-allow-origin", "*"); return r; // the public half only, safe for anyone to see
    }
    if (req.method !== "POST" || url.pathname !== "/notify") return json(404, { message: "Not found" });

    let body;
    try { body = await req.json(); } catch (e) { return json(400, { message: "Bad JSON" }); }
    const token = body && body.push_token;
    const info = (body && body.registration_info) || {};
    if (!token || typeof token !== "string" || token.length > 4096) return json(400, { message: "No push token" });
    if (info.app_id !== APP_ID) return json(403, { message: "Not a Bushby app registration" });

    const day = today();
    let c = counts.get(token);
    if (!c || c.day !== day) { c = { day, ok: 0, err: 0 }; counts.set(token, c); }
    if (c.ok >= MAX_PER_DAY) return json(429, { message: "Daily limit reached", rateLimits: limits(c) });

    // Home Assistant's special commands for other apps (clear_notification, request_location_update…) are ignored.
    const message = String(body.message ?? "");
    if (/^(clear_notification|remove_channel|request_location_update|command_)/.test(message)) return json(201, { rateLimits: limits(c) });

    if (token.startsWith("webpush:")) {
      const sub = webSub(token); if (!sub) return json(400, { message: "Bad push token" });
      let v; try { v = vapid(env); } catch (e) { return json(500, { message: "iPhone alerts not set up" }); }
      try {
        const tag = body.data && typeof body.data.tag === "string" ? body.data.tag.slice(0, 100) : undefined;
        const r = await sendWeb(v, sub, body.title ? String(body.title).slice(0, 200) : "Huso", message, tag);
        if (r.ok) { c.ok++; return json(201, { rateLimits: limits(c) }); }
        c.err++;
        return json(500, { message: r.status === 410 || r.status === 404 ? "This iPhone has turned alerts off or removed Huso" : "Apple refused the message", errorMessage: "status " + r.status, rateLimits: limits(c) });
      } catch (e) { c.err++; return json(500, { message: "Push failed", rateLimits: limits(c) }); }
    }

    let sa;
    try { sa = JSON.parse(env.FCM_SERVICE_ACCOUNT); } catch (e) { return json(500, { message: "Push service not set up" }); }

    // Data values must be strings for FCM.
    const data = {};
    for (const [k, v] of Object.entries(body.data || {})) data[k] = typeof v === "string" ? v : JSON.stringify(v);
    const title = body.title ? String(body.title).slice(0, 200) : "Bushby";
    // Huso app 0.9 and newer shows the alert itself (with its buttons, and while the app is open), so it gets the words as
    // data only. Older apps can't, and keep getting an ordinary notification. huso_home says which home it's from.
    const own = newer(info.app_version, 0, 9);
    if (own) { data.huso_title = title; data.huso_body = message.slice(0, 2000); if (info.webhook_id) data.huso_home = String(info.webhook_id); }
    const msg = own ? { message: { token, data, android: { priority: "HIGH" } } } : {
      message: {
        token,
        notification: { title, body: message.slice(0, 2000) },
        data,
        android: {
          priority: "HIGH",
          notification: { channel_id: data.channel || "bushby_alerts", tag: data.tag || undefined },
        },
        apns: { payload: { aps: { sound: "default" } } },
      },
    };
    try {
      const at = await accessToken(sa);
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST", headers: { authorization: "Bearer " + at, "content-type": "application/json" }, body: JSON.stringify(msg),
      });
      if (r.ok) { c.ok++; return json(201, { rateLimits: limits(c) }); }
      c.err++;
      const t = await r.text();
      return json(500, { message: "FCM refused the message", errorMessage: t.slice(0, 500), rateLimits: limits(c) });
    } catch (e) {
      c.err++;
      return json(500, { message: "Push failed", errorMessage: String(e).slice(0, 300), rateLimits: limits(c) });
    }
  },
};
