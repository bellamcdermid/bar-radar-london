import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Flame } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { Capacitor } from "@capacitor/core";
import { NativeMap } from "@/lib/native-map";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — Hot Or Not Pubs" },
      { name: "description", content: "Sign in to rate London pubs by how attractive the men are." },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<"google" | "apple" | null>(null);

  // The OAuth broker redirects back to window.location.origin, which inside the
  // native shell is capacitor://localhost — a custom scheme no web OAuth client
  // will accept. Until the flow goes through a native auth session, email and
  // password is the only sign-in that works on device.
  const nativeShell = Capacitor.isNativePlatform();

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) navigate({ to: "/map" });
    });
  }, [navigate]);

  async function signInWith(provider: "google" | "apple") {
    setOauthLoading(provider);
    try {
      const result = await lovable.auth.signInWithOAuth(provider, {
        redirect_uri: window.location.origin,
      });
      if (result.error) throw new Error(result.error.message ?? "Sign-in failed");
      if (result.redirected) return;
      navigate({ to: "/map" });
    } catch (err: any) {
      toast.error(err.message ?? "Something went wrong");
    } finally {
      setOauthLoading(null);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === "signup") {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        toast.success("Check your inbox to confirm your email.");
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        toast.success("Welcome back.");
        navigate({ to: "/map" });
      }
    } catch (err: any) {
      toast.error(err.message ?? "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  // In the iOS app the only way in is Sign in with Apple (it signs you up the
  // first time).
  if (nativeShell) return <AppleOnlySignIn />;

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-[var(--gradient-sunset)]">
      <Toaster />
      <div className="w-full max-w-md bg-card rounded-3xl shadow-[var(--shadow-warm)] p-8 border border-border/50">
        <Link to="/" className="flex items-center gap-2 mb-6">
          <span className="h-10 w-10 rounded-full bg-[var(--gradient-warm)] flex items-center justify-center">
            <Flame className="h-5 w-5 text-cream" strokeWidth={2.5} />
          </span>
          <span className="font-display text-2xl font-semibold text-[var(--burgundy)]">Hot Or Not Pubs</span>
        </Link>
        <h1 className="font-display text-3xl font-semibold text-foreground">
          {mode === "signin" ? "Welcome back" : "Join the map"}
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {mode === "signin"
            ? "Sign in to rate London's pubs."
            : "Create an account to start scoring tonight's crowd."}
        </p>
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div>
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} maxLength={255} className="mt-1.5 h-11 rounded-xl" />
          </div>
          <div>
            <Label htmlFor="password">Password</Label>
            <Input id="password" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} maxLength={72} className="mt-1.5 h-11 rounded-xl" />
          </div>
          <Button type="submit" disabled={loading} className="w-full h-11 rounded-xl bg-[var(--burgundy)] hover:bg-[var(--burgundy)]/90 text-primary-foreground font-medium">
            {loading ? "Just a moment…" : mode === "signin" ? "Sign in" : "Create account"}
          </Button>
        </form>
        {!nativeShell && (
          <>
            <div className="mt-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-border" />
              <span className="text-xs uppercase tracking-wide text-muted-foreground">or</span>
              <div className="h-px flex-1 bg-border" />
            </div>
            <div className="mt-4 space-y-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => signInWith("google")}
                disabled={oauthLoading !== null}
                className="w-full h-11 rounded-xl"
              >
                {oauthLoading === "google" ? "Redirecting…" : "Continue with Google"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => signInWith("apple")}
                disabled={oauthLoading !== null}
                className="w-full h-11 rounded-xl"
              >
                {oauthLoading === "apple" ? "Redirecting…" : "Continue with Apple"}
              </Button>
            </div>
          </>
        )}
        <button
          type="button"
          onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
          className="mt-5 w-full text-sm text-muted-foreground hover:text-foreground"
        >
          {mode === "signin" ? "New here? Create an account" : "Already have an account? Sign in"}
        </button>
      </div>
    </div>
  );
}
function randomNonce(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function AppleOnlySignIn() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      const nonce = randomNonce();
      const { identityToken, fullName } = await NativeMap.signInWithApple({ nonce });
      const { error: authError } = await supabase.auth.signInWithIdToken({
        provider: "apple",
        token: identityToken,
        nonce,
      });
      if (authError) throw authError;
      // Apple only shares the name on the first sign-in; keep it if we got it.
      if (fullName) await supabase.auth.updateUser({ data: { full_name: fullName } });
      navigate({ to: "/home", replace: true });
    } catch (err: any) {
      if (err?.code === "CANCELED" || err?.message === "canceled") return;
      setError("Sign in with Apple didn't work. Please try again.");
      console.error(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-background px-6 pt-[max(env(safe-area-inset-top),16px)] pb-[max(env(safe-area-inset-bottom),24px)]">
      <div className="flex flex-1 flex-col justify-center gap-4">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-accent">
          <Flame className="h-7 w-7 text-[var(--burgundy)]" strokeWidth={2.2} aria-hidden />
        </span>
        <h1 className="m-0 text-[32px] font-bold leading-[1.08] tracking-tight text-[var(--burgundy)]">
          Rate the crowd, see every score.
        </h1>
        <p className="m-0 text-base leading-relaxed text-muted-foreground">
          Sign in to rate pubs you've been to and see what everyone else thinks.
        </p>
      </div>
      <div className="flex flex-col gap-3">
        {error && (
          <p role="alert" className="m-0 text-center text-sm text-[var(--burgundy)]">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={signIn}
          disabled={busy}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-full bg-black text-[17px] font-semibold text-white disabled:opacity-60"
        >
          <svg width="18" height="22" viewBox="0 0 17 20" fill="currentColor" aria-hidden="true">
            <path d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8 1.6 0 2 .8 3.4.8 1.4 0 2.3-1.3 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9 0 0-2.7-1-2.7-4.1ZM11.6 3c.7-.9 1.2-2 1-3.2-1 0-2.3.7-3 1.6-.7.8-1.2 2-1.1 3.1 1.2.1 2.3-.6 3.1-1.5Z" />
          </svg>
          {busy ? "Signing in…" : "Sign in with Apple"}
        </button>
        <button
          type="button"
          onClick={() => navigate({ to: "/home" })}
          className="min-h-11 text-[15px] font-medium text-muted-foreground"
        >
          Not now
        </button>
        <p className="m-0 text-center text-[11px] text-muted-foreground">18+ only</p>
      </div>
    </div>
  );
}
