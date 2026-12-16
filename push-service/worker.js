// Bushby push service (Cloudflare Worker) — push.bushbysmarthomes.co.uk
//
// Home Assistant's mobile_app integration POSTs each notification for a Bushby app phone here
// (the app registers push_url = https://push.bushbysmarthomes.co.uk/notify and its FCM token as push_token).
// This passes it on to Firebase Cloud Messaging (HTTP v1), which delivers it to the phone.
//
// Secret (set by Matt in the Cloudflare dashboard, never in code or Notion):
//   FCM_SERVICE_ACCOUNT  the Firebase service account JSON (Project settings > Service accounts > Generate new private key)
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

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/") return json(200, { service: "Bushby push", ok: true });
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
