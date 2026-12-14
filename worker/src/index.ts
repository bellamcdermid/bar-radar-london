// Hot Or Not Pubs app backend: Sign in with Apple, pubs and ratings in D1.
// The iOS app talks only to this Worker; the website still uses Supabase.

export interface Env {
  DB: D1Database;
  SESSION_SECRET: string;
  APPLE_BUNDLE_ID: string;
  ALLOWED_ORIGINS: string;
}

const SESSION_DAYS = 90;
// Ratings with this many reports are hidden from everyone until reviewed.
const REPORT_HIDE_THRESHOLD = 3;
const REPORT_REASONS = new Set(["offensive", "harassment", "spam", "personal_info", "other"]);
// SQL that keeps a rating visible to user ?N: not reported by them, and under the threshold.
const VISIBLE = (userParam: string) => `
  NOT EXISTS (SELECT 1 FROM reports rp WHERE rp.rating_id = r.id AND rp.reporter_id = ${userParam})
  AND (SELECT COUNT(*) FROM reports rc WHERE rc.rating_id = r.id) < ${REPORT_HIDE_THRESHOLD}`;

// ---------- small helpers ----------

const enc = new TextEncoder();

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function bytesToB64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "Body must be JSON");
  }
}

// ---------- Apple identity token ----------

type AppleKey = JsonWebKey & { kid: string };
let appleKeys: { keys: AppleKey[]; fetchedAt: number } | null = null;

async function getAppleKey(kid: string): Promise<AppleKey> {
  const fresh = appleKeys && Date.now() - appleKeys.fetchedAt < 6 * 3600_000;
  if (!fresh || !appleKeys!.keys.some((k) => k.kid === kid)) {
    const res = await fetch("https://appleid.apple.com/auth/keys", {
      headers: { accept: "application/json", "user-agent": "hotornotpubs-api/1.0" },
    });
    if (!res.ok) {
      console.error("Apple keys fetch failed", res.status);
      throw new HttpError(502, "Could not reach Apple");
    }
    appleKeys = { keys: ((await res.json()) as { keys: AppleKey[] }).keys, fetchedAt: Date.now() };
  }
  const key = appleKeys!.keys.find((k) => k.kid === kid);
  if (!key) throw new HttpError(401, "Unknown Apple signing key");
  return key;
}

type AppleClaims = { iss: string; aud: string; exp: number; sub: string; email?: string; nonce?: string };

async function verifyAppleToken(token: string, rawNonce: string, env: Env): Promise<AppleClaims> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new HttpError(401, "Malformed identity token");
  let header: { kid: string; alg: string };
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
  } catch {
    throw new HttpError(401, "Malformed identity token");
  }
  if (header.alg !== "RS256") throw new HttpError(401, "Unexpected token algorithm");
  const jwk = await getAppleKey(header.kid);
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new HttpError(401, "Bad token signature");
  let claims: AppleClaims;
  try {
    claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
  } catch {
    throw new HttpError(401, "Malformed identity token");
  }
  if (claims.iss !== "https://appleid.apple.com") throw new HttpError(401, "Wrong issuer");
  if (claims.aud !== env.APPLE_BUNDLE_ID) throw new HttpError(401, "Token is for another app");
  if (claims.exp * 1000 < Date.now()) throw new HttpError(401, "Token expired");
  // The app sent Apple the SHA-256 of its random nonce; Apple puts that hash in the token.
  if (!claims.nonce || claims.nonce !== (await sha256Hex(rawNonce))) throw new HttpError(401, "Nonce mismatch");
  return claims;
}

// ---------- sessions (HS256 JWT) ----------

async function hmacKey(env: Env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new HttpError(500, "SESSION_SECRET not set");
  return crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function issueSession(userId: string, env: Env): Promise<string> {
  const header = bytesToB64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const now = Math.floor(Date.now() / 1000);
  const payload = bytesToB64url(enc.encode(JSON.stringify({ sub: userId, iat: now, exp: now + SESSION_DAYS * 86400 })));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(`${header}.${payload}`));
  return `${header}.${payload}.${bytesToB64url(sig)}`;
}

/** The signed-in user's ID, or null when there is no valid session. */
async function sessionUser(req: Request, env: Env): Promise<string | null> {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let sig: Uint8Array;
  try {
    sig = b64urlToBytes(parts[2]);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(env), sig, enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) return null;
  let claims: { sub: string; exp: number };
  try {
    claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
  } catch {
    return null;
  }
  if (claims.exp * 1000 < Date.now()) return null;
  // The account may have been deleted since the session was issued.
  const row = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(claims.sub).first<{ id: string }>();
  return row?.id ?? null;
}

async function requireUser(req: Request, env: Env): Promise<string> {
  const id = await sessionUser(req, env);
  if (!id) throw new HttpError(401, "Sign in required");
  return id;
}

// ---------- validation ----------

function str(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function placeIdOf(v: unknown): string {
  const id = str(v, 200);
  if (!id) throw new HttpError(400, "place_id required");
  return id;
}

// ---------- routes ----------

async function route(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method;

  if (path === "/" && method === "GET") return json({ ok: true, service: "hotornotpubs-api" });

  // Sign in with Apple. The first sign-in creates the account.
  if (path === "/auth/apple" && method === "POST") {
    const body = await readJson<{ identityToken?: string; nonce?: string; fullName?: string }>(req);
    if (!body.identityToken || !body.nonce) throw new HttpError(400, "identityToken and nonce required");
    const claims = await verifyAppleToken(body.identityToken, body.nonce, env);
    const existing = await env.DB.prepare("SELECT id FROM users WHERE apple_sub = ?").bind(claims.sub).first<{ id: string }>();
    let userId = existing?.id;
    if (!userId) {
      userId = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO users (id, apple_sub, email, full_name) VALUES (?, ?, ?, ?)")
        .bind(userId, claims.sub, claims.email ?? null, str(body.fullName, 80))
        .run();
    } else if (str(body.fullName, 80)) {
      // Apple only sends the name on the first sign-in on a device; keep the newest.
      await env.DB.prepare("UPDATE users SET full_name = ? WHERE id = ?").bind(str(body.fullName, 80), userId).run();
    }
    return json({ token: await issueSession(userId, env), user: { id: userId } });
  }

  if (path === "/me" && method === "GET") {
    const id = await sessionUser(req, env);
    if (!id) return json({ user: null });
    const ratedRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM ratings WHERE user_id = ?").bind(id).first<{ n: number }>();
    return json({ user: { id }, hasRated: (ratedRow?.n ?? 0) > 0 });
  }

  // Account deletion (required by App Store rules). Deletes the user's ratings too.
  if (path === "/me" && method === "DELETE") {
    const id = await requireUser(req, env);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM reports WHERE reporter_id = ?").bind(id),
      env.DB.prepare("DELETE FROM ratings WHERE user_id = ?").bind(id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id),
    ]);
    return json({ deleted: true });
  }

  // Pubs: anyone may read; signed-in users may save one they found.
  const pubMatch = path.match(/^\/pubs\/(.+)$/);
  if (pubMatch && method === "GET" && !path.endsWith("/ratings")) {
    const pub = await env.DB.prepare("SELECT place_id, name, address, lat, lng FROM pubs WHERE place_id = ?")
      .bind(decodeURIComponent(pubMatch[1]))
      .first();
    return pub ? json({ pub }) : json({ pub: null }, 404);
  }

  if (path === "/pubs" && method === "PUT") {
    await requireUser(req, env);
    const b = await readJson<Record<string, unknown>>(req);
    const placeId = placeIdOf(b.place_id);
    const name = str(b.name, 200);
    const lat = num(b.lat);
    const lng = num(b.lng);
    if (!name || lat === null || lng === null) throw new HttpError(400, "name, lat and lng required");
    await env.DB.prepare(
      `INSERT INTO pubs (place_id, name, address, lat, lng) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(place_id) DO UPDATE SET name = excluded.name, address = excluded.address, lat = excluded.lat, lng = excluded.lng`,
    )
      .bind(placeId, name, str(b.address, 300) ?? "", lat, lng)
      .run();
    return json({ ok: true });
  }

  // Ratings are for signed-in users only, as on the website.
  const pubRatings = path.match(/^\/pubs\/(.+)\/ratings$/);
  if (pubRatings && method === "GET") {
    const me = await requireUser(req, env);
    const { results } = await env.DB.prepare(
      `SELECT r.id, r.user_id, r.place_id, r.score, r.comment, r.visited_at, r.day_of_week, r.display_name, r.created_at
       FROM ratings r WHERE r.place_id = ?1 AND ${VISIBLE("?2")} ORDER BY r.created_at DESC LIMIT 500`,
    )
      .bind(decodeURIComponent(pubRatings[1]), me)
      .all();
    return json({ ratings: results });
  }

  // Score summaries for many pubs (Home list and pins).
  if (path === "/ratings/summary" && method === "POST") {
    const me = await requireUser(req, env);
    const b = await readJson<{ place_ids?: unknown }>(req);
    const ids = Array.isArray(b.place_ids) ? b.place_ids.filter((x): x is string => typeof x === "string").slice(0, 100) : [];
    if (!ids.length) return json({ ratings: [] });
    const { results } = await env.DB.prepare(
      `SELECT r.place_id, r.score, r.day_of_week FROM ratings r
       WHERE r.place_id IN (${ids.map((_, i) => `?${i + 2}`).join(",")}) AND ${VISIBLE("?1")}`,
    )
      .bind(me, ...ids)
      .all();
    return json({ ratings: results });
  }

  if (path === "/ratings" && method === "POST") {
    const userId = await requireUser(req, env);
    const b = await readJson<Record<string, unknown>>(req);
    const placeId = placeIdOf(b.place_id);
    const score = num(b.score);
    const dow = num(b.day_of_week);
    const visitedAt = typeof b.visited_at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.visited_at) ? b.visited_at : null;
    if (score === null || !Number.isInteger(score) || score < 1 || score > 10) throw new HttpError(400, "score must be 1-10");
    if (dow === null || !Number.isInteger(dow) || dow < 0 || dow > 6) throw new HttpError(400, "day_of_week must be 0-6");
    if (!visitedAt) throw new HttpError(400, "visited_at must be YYYY-MM-DD");
    const pub = await env.DB.prepare("SELECT 1 FROM pubs WHERE place_id = ?").bind(placeId).first();
    if (!pub) throw new HttpError(400, "Save the pub first");
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO ratings (id, user_id, place_id, score, comment, visited_at, day_of_week, display_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, userId, placeId, score, str(b.comment, 500), visitedAt, dow, str(b.display_name, 40))
      .run();
    return json({ id }, 201);
  }

  const reportMatch = path.match(/^\/ratings\/([0-9a-f-]{36})\/report$/);
  if (reportMatch && method === "POST") {
    const me = await requireUser(req, env);
    const b = await readJson<{ reason?: unknown; details?: unknown }>(req);
    const reason = typeof b.reason === "string" && REPORT_REASONS.has(b.reason) ? b.reason : null;
    if (!reason) throw new HttpError(400, "reason must be one of " + [...REPORT_REASONS].join(", "));
    const rating = await env.DB.prepare("SELECT user_id FROM ratings WHERE id = ?").bind(reportMatch[1]).first<{ user_id: string }>();
    if (!rating) throw new HttpError(404, "Rating not found");
    if (rating.user_id === me) throw new HttpError(400, "You can't report your own rating");
    // One report per person per rating; reporting again just keeps the first.
    await env.DB.prepare(
      "INSERT OR IGNORE INTO reports (id, rating_id, reporter_id, reason, details) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(crypto.randomUUID(), reportMatch[1], me, reason, str(b.details, 500))
      .run();
    return json({ reported: true }, 201);
  }

  const ratingMatch = path.match(/^\/ratings\/([0-9a-f-]{36})$/);
  if (ratingMatch && method === "DELETE") {
    const userId = await requireUser(req, env);
    const res = await env.DB.prepare("DELETE FROM ratings WHERE id = ? AND user_id = ?").bind(ratingMatch[1], userId).run();
    if (!res.meta.changes) throw new HttpError(404, "Rating not found");
    return json({ deleted: true });
  }

  throw new HttpError(404, "Not found");
}

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("origin");
  const allowed = env.ALLOWED_ORIGINS.split(",").map((s) => s.trim());
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(req, env, new URL(req.url));
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, cors);
      console.error(e);
      return json({ error: "Server error" }, 500, cors);
    }
  },
} satisfies ExportedHandler<Env>;
