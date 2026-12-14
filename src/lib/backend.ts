// One data layer for the screens.
// - iOS app: the Cloudflare Worker (worker/), at VITE_API_URL. Sign in with
//   Apple, pubs and ratings live in its D1 database.
// - Website: Supabase, exactly as before.
import { Capacitor } from "@capacitor/core";
import { supabase } from "@/integrations/supabase/client";
import { DEBUG_SIGNED_IN } from "./debug-auth";

export type Pub = { place_id: string; name: string; address: string | null; lat: number; lng: number };
export type Rating = {
  id: string;
  user_id: string;
  score: number;
  comment: string | null;
  visited_at: string;
  day_of_week: number;
  display_name: string | null;
  created_at: string;
};
export type RatingSummary = { place_id: string; score: number; day_of_week: number };
export type NewRating = {
  place_id: string;
  score: number;
  comment: string | null;
  visited_at: string;
  day_of_week: number;
  display_name: string | null;
};

const native = () => typeof window !== "undefined" && Capacitor.isNativePlatform();

// ---------- Worker client (app) ----------

const TOKEN_KEY = "honp_session_v1";
const DEBUG_USER_ID = "00000000-0000-0000-0000-000000000001";
const listeners = new Set<(userId: string | null) => void>();

function apiUrl(path: string): string {
  const base = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "");
  if (!base) throw new Error("VITE_API_URL is not set for this build");
  return base + path;
}

function token(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(t: string | null) {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const t = token();
  const res = await fetch(apiUrl(path), {
    ...init,
    headers: {
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(t ? { authorization: `Bearer ${t}` } : {}),
      ...init.headers,
    },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    if (res.status === 401 && t) {
      // Session expired or account gone: treat as signed out.
      setToken(null);
      listeners.forEach((fn) => fn(null));
    }
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return body;
}

let meCache: Promise<{ user: { id: string } | null; hasRated?: boolean }> | null = null;
function me() {
  if (!token()) return Promise.resolve({ user: null });
  meCache ??= api<{ user: { id: string } | null; hasRated?: boolean }>("/me").catch(() => ({ user: null }));
  return meCache;
}
function resetMe() {
  meCache = null;
}

// ---------- public API ----------

/** The signed-in user's ID, or null. */
export async function getUserId(): Promise<string | null> {
  if (DEBUG_SIGNED_IN) return DEBUG_USER_ID;
  if (native()) return (await me()).user?.id ?? null;
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

/** Calls fn whenever the user signs in or out. Returns an unsubscribe function. */
export function onAuthChange(fn: (userId: string | null) => void): () => void {
  if (native()) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }
  const { data } = supabase.auth.onAuthStateChange((_e, s) => fn(s?.user?.id ?? null));
  return () => data.subscription.unsubscribe();
}

/** Has this user posted at least one rating (unlocks unlimited browsing)? */
export async function hasRated(): Promise<boolean> {
  if (native()) return Boolean((await me()).hasRated);
  const uid = await getUserId();
  if (!uid) return false;
  const { count } = await supabase.from("ratings").select("id", { count: "exact", head: true }).eq("user_id", uid);
  return (count ?? 0) > 0;
}

export async function getPub(placeId: string): Promise<Pub | null> {
  if (native()) {
    try {
      return (await api<{ pub: Pub | null }>(`/pubs/${encodeURIComponent(placeId)}`)).pub;
    } catch {
      return null;
    }
  }
  const { data } = await supabase.from("pubs").select("*").eq("place_id", placeId).maybeSingle();
  return (data as Pub | null) ?? null;
}

/** Save a pub so it can be rated. Signed-in users only; silently skipped otherwise. */
export async function savePub(pub: Pub): Promise<void> {
  if (!(await getUserId())) return;
  if (native()) {
    if (!token()) return;
    await api("/pubs", { method: "PUT", body: JSON.stringify(pub) });
    return;
  }
  await supabase.from("pubs").upsert(pub, { onConflict: "place_id" });
}

/** All ratings for one pub, newest first. Empty for signed-out users. */
export async function listRatings(placeId: string): Promise<Rating[]> {
  if (!(await getUserId())) return [];
  if (native()) {
    if (!token()) return []; // debug flag without a real session
    return (await api<{ ratings: Rating[] }>(`/pubs/${encodeURIComponent(placeId)}/ratings`)).ratings;
  }
  const { data } = await supabase.from("ratings").select("*").eq("place_id", placeId).order("created_at", { ascending: false });
  return (data ?? []) as Rating[];
}

/** Scores and days for many pubs (Home). Empty for signed-out users. */
export async function ratingSummaries(placeIds: string[]): Promise<RatingSummary[]> {
  if (!placeIds.length || !(await getUserId())) return [];
  if (native()) {
    if (!token()) return []; // debug flag without a real session
    return (await api<{ ratings: RatingSummary[] }>("/ratings/summary", {
      method: "POST",
      body: JSON.stringify({ place_ids: placeIds.slice(0, 100) }),
    })).ratings;
  }
  const { data } = await supabase.from("ratings").select("place_id, score, day_of_week").in("place_id", placeIds);
  return (data ?? []) as RatingSummary[];
}

export async function addRating(r: NewRating): Promise<void> {
  if (native()) {
    await api("/ratings", { method: "POST", body: JSON.stringify(r) });
    resetMe();
    return;
  }
  const uid = await getUserId();
  if (!uid) throw new Error("Sign in required");
  const { error } = await supabase.from("ratings").insert({ ...r, user_id: uid });
  if (error) throw error;
}

export async function deleteRating(id: string): Promise<void> {
  if (native()) {
    await api(`/ratings/${encodeURIComponent(id)}`, { method: "DELETE" });
    resetMe();
    return;
  }
  const { error } = await supabase.from("ratings").delete().eq("id", id);
  if (error) throw error;
}

/** App only: exchange Apple's identity token for a Worker session. */
export async function signInWithAppleToken(identityToken: string, nonce: string, fullName: string): Promise<void> {
  const { token: t } = await api<{ token: string }>("/auth/apple", {
    method: "POST",
    body: JSON.stringify({ identityToken, nonce, fullName }),
  });
  setToken(t);
  resetMe();
  const id = await getUserId();
  listeners.forEach((fn) => fn(id));
}

export async function signOut(): Promise<void> {
  if (native()) {
    setToken(null);
    resetMe();
    listeners.forEach((fn) => fn(null));
    return;
  }
  await supabase.auth.signOut();
}

/** App only: delete the account and all its ratings. */
export async function deleteAccount(): Promise<void> {
  await api("/me", { method: "DELETE" });
  setToken(null);
  resetMe();
  listeners.forEach((fn) => fn(null));
}

export type ReportReason = "offensive" | "harassment" | "spam" | "personal_info" | "other";

/** Report another user's rating. In the app it is hidden for you at once. */
export async function reportRating(ratingId: string, reason: ReportReason): Promise<void> {
  if (!native()) throw new Error("Reporting is available in the app");
  await api(`/ratings/${encodeURIComponent(ratingId)}/report`, { method: "POST", body: JSON.stringify({ reason }) });
}

/** Whether reporting is available here (the app, with the Worker backend). */
export function canReport(): boolean {
  return native();
}
