// DEBUG ONLY: build with VITE_DEBUG_SIGNED_IN=true to make the app behave as if
// someone is signed in, without a real account. Every "who is signed in?"
// check (supabase.auth.getUser) then returns a fake user.
//
// It only changes what the screens show. Supabase still treats requests as
// signed out, so data that needs a real account (scores, ratings, posting a
// rating) stays empty or fails. Never set it in a build for TestFlight or the
// App Store; the app shows a DEBUG badge while it is on.
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export const DEBUG_SIGNED_IN = import.meta.env.VITE_DEBUG_SIGNED_IN === "true";

const FAKE_USER = {
  id: "00000000-0000-0000-0000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  email: "debug@example.com",
  app_metadata: { provider: "debug" },
  user_metadata: { full_name: "Debug User" },
  created_at: "2026-01-01T00:00:00.000Z",
} as unknown as User;

let installed = false;

export function installDebugAuth() {
  if (!DEBUG_SIGNED_IN || installed || typeof window === "undefined") return;
  installed = true;
  console.warn("[debug] VITE_DEBUG_SIGNED_IN is on: the app pretends to be signed in.");
  supabase.auth.getUser = (async () => ({ data: { user: FAKE_USER }, error: null })) as typeof supabase.auth.getUser;
}
