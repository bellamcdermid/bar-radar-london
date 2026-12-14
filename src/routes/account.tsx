import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { deleteAccount, getUserId, signOut } from "@/lib/backend";

export const Route = createFileRoute("/account")({
  head: () => ({ meta: [{ title: "Account — Hot Or Not Pubs" }, { name: "robots", content: "noindex" }] }),
  component: AccountPage,
});

function AccountPage() {
  const navigate = useNavigate();
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getUserId().then((uid) => {
      if (!uid) navigate({ to: "/auth", replace: true });
      else setUserId(uid);
    });
  }, [navigate]);

  async function doSignOut() {
    await signOut();
    navigate({ to: "/home", replace: true });
  }

  async function doDelete() {
    setBusy(true);
    setError(null);
    try {
      await deleteAccount();
      navigate({ to: "/home", replace: true });
    } catch {
      setError("Your account couldn't be deleted. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!userId) return null;

  return (
    <div className="flex min-h-[100dvh] flex-col gap-6 bg-background px-6 pt-[max(env(safe-area-inset-top),16px)] pb-[max(env(safe-area-inset-bottom),24px)] text-foreground">
      <Link to="/home" aria-label="Back to the map" className="flex h-11 w-11 items-center justify-center rounded-full bg-muted">
        <ArrowLeft className="h-5 w-5" aria-hidden />
      </Link>
      <h1 className="m-0 text-[32px] font-bold leading-tight text-[var(--burgundy)]">Account</h1>
      <p className="m-0 text-base text-muted-foreground">You're signed in with Apple.</p>
      <button
        type="button"
        onClick={doSignOut}
        className="h-14 w-full rounded-full border border-border bg-card text-[17px] font-semibold text-[var(--burgundy)]"
      >
        Sign out
      </button>
      <div className="mt-auto flex flex-col gap-3 rounded-[20px] border border-border bg-card p-5">
        <h2 className="m-0 text-lg font-semibold">Delete account</h2>
        <p className="m-0 text-sm text-muted-foreground">
          This permanently deletes your account and every rating you've posted. It can't be undone.
        </p>
        {error && (
          <p role="alert" className="m-0 text-sm text-[var(--burgundy)]">
            {error}
          </p>
        )}
        {confirming ? (
          <div className="flex gap-3">
            <button type="button" onClick={() => setConfirming(false)} className="h-12 flex-1 rounded-full border border-border font-semibold">
              Cancel
            </button>
            <button
              type="button"
              onClick={doDelete}
              disabled={busy}
              className="h-12 flex-1 rounded-full bg-[var(--burgundy)] font-semibold text-white disabled:opacity-60"
            >
              {busy ? "Deleting…" : "Delete for good"}
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className="h-12 rounded-full border border-[var(--burgundy)] font-semibold text-[var(--burgundy)]">
            Delete my account
          </button>
        )}
      </div>
    </div>
  );
}
