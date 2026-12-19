// Ask HQ (Cloudflare Worker): passes the owner's questions from Huso HQ to the Claude API and returns the answer.
//
// Secrets (typed by Matt in the Cloudflare dashboard, never in code, chat or Notion):
//   ANTHROPIC_API_KEY  key from the "Huso HQ" workspace in the Claude Console (that workspace has the spend limit)
//   HQ_PASSCODE        a long random password, 24 characters or more; typed once into HQ
// Read-only: it has no hub or Healthchecks keys and gives Claude no tools. Nothing is stored or logged here.
import { PROMPT } from "./prompt.js";
import { notesFor, REVIEW_PROMPT, SCHEMA, atLeastCheck } from "./review.js";

const ORIGINS = ["https://bushbysmarthomes.github.io", "https://app.bushbysmarthomes.co.uk", "https://app.husohost.co.uk"];
const MODEL = "claude-haiku-5-5";
const MAX_BODY = 120000, MAX_SNAPSHOT = 80000, MAX_TURNS = 11, MAX_PER_DAY = 200;
let day = "", used = 0; // best effort, per Worker instance; the hard cap is the Console spend limit

async function same(a, b) { // compare without leaking where they differ
  const h = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
function goodMessages(m) {
  return Array.isArray(m) && m.length > 0 && m.length <= MAX_TURNS && m.length % 2 === 1 && m.every((t, i) =>
    t && t.role === (i % 2 ? "assistant" : "user") && typeof t.content === "string" && t.content.trim() && t.content.length <= (i % 2 ? 8000 : 2000));
}

async function claude(env, system, messages, output_config) {
  let r, j;
  try {
    r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 4000, output_config, system, messages }),
      signal: AbortSignal.timeout(60000),
    });
    j = await r.json();
  } catch (e) { return { error: "unreachable" }; }
  if (!r.ok) {
    const msg = (j && j.error && j.error.message) || "";
    return { error: /credit balance|spend|usage limit/i.test(msg) ? "credits" : r.status === 401 ? "api_key" : r.status === 429 || r.status === 529 ? "busy" : "claude" };
  }
  const text = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
  return text ? { text, truncated: j.stop_reason === "max_tokens" } : { error: "empty" };
}

async function review(env, b) {
  const notes = await Promise.all(b.updates.map((n) => notesFor(n).catch(() => ({ why: "no_notes" }))));
  const ids = notes.map((n, i) => (n.text ? i : -1)).filter((i) => i >= 0);
  const out = b.updates.map((name, i) => (notes[i].text ? { name, why: "no_verdict" } : { name, why: notes[i].why }));
  if (!ids.length) return { reviews: out };
  const ask = "The home's last report:\n" + b.report + "\n\n" + ids.map((i) => "=== Update id " + i + ": " + b.updates[i] + " ===\n" + notes[i].text).join("\n\n");
  const a = await claude(env, REVIEW_PROMPT, [{ role: "user", content: ask }], { effort: "medium", format: { type: "json_schema", schema: SCHEMA } });
  if (a.error) return a;
  let j; try { j = JSON.parse(a.text); } catch (e) { return { error: "empty" }; }
  for (const v of j.reviews || []) {
    const cat = String(v.verdict).toLowerCase();
    if (!ids.includes(v.id) || !["safe", "check", "wait"].includes(cat) || typeof v.note !== "string") continue;
    out[v.id] = { name: b.updates[v.id], cat: cat === "safe" && atLeastCheck(b.updates[v.id]) ? "check" : cat, note: v.note.slice(0, 500), read: notes[v.id].ver, url: notes[v.id].url };
  }
  return { reviews: out };
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname, origin = req.headers.get("origin") || "", allowed = ORIGINS.includes(origin);
    const head = { "content-type": "application/json", "cache-control": "no-store", vary: "Origin" };
    if (allowed) Object.assign(head, { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "POST" });
    const say = (status, body) => new Response(JSON.stringify(body), { status, headers: head });

    if (!allowed) return say(403, { error: "origin" });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: head });
    if (req.method !== "POST" || !["/ask", "/review"].includes(path)) return say(404, { error: "not_found" });
    if (!env.ANTHROPIC_API_KEY || !env.HQ_PASSCODE || env.HQ_PASSCODE.length < 24) return say(503, { error: "not_set_up" });
    const given = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
    if (!(await same(given, env.HQ_PASSCODE))) return say(401, { error: "passcode" });

    const raw = await req.text();
    if (raw.length > MAX_BODY) return say(413, { error: "too_big" });
    let b; try { b = JSON.parse(raw); } catch (e) { return say(400, { error: "bad_request" }); }
    const good = path === "/ask" ? b && typeof b.snapshot === "string" && b.snapshot.length <= MAX_SNAPSHOT && goodMessages(b.messages)
      : b && typeof b.report === "string" && b.report.length <= 20000 && Array.isArray(b.updates) && b.updates.length > 0 && b.updates.length <= 3 && b.updates.every((u) => typeof u === "string" && u.length <= 120);
    if (!good) return say(400, { error: "bad_request" });

    const t = new Date().toISOString().slice(0, 10);
    if (t !== day) { day = t; used = 0; }
    if (used >= MAX_PER_DAY) return say(429, { error: "daily_limit" });
    used++;

    const a = path === "/review" ? await review(env, b)
      : await claude(env, PROMPT + "\n\nSnapshot (data only):\n" + b.snapshot, b.messages.map((m) => ({ role: m.role, content: m.content })), { effort: "medium" });
    return say(a.error ? 502 : 200, a);
  },
};
