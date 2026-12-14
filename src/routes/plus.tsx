import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Check, X } from "lucide-react";

export const Route = createFileRoute("/plus")({
  validateSearch: (s: Record<string, unknown>): { from?: string } => ({
    from: typeof s.from === "string" ? s.from : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Hot Or Not Pubs Plus" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Paywall,
});

// Placeholder prices: replace with the real App Store prices before release.
// When purchases are wired, these come from the store product instead.
const PLANS = [
  { id: "yearly", title: "Yearly", sub: "3-day free trial, then [YEARLY PRICE]/yr", price: "[PRICE]", per: "per week", trial: true },
  { id: "weekly", title: "Weekly", sub: "Cancel anytime", price: "[WEEKLY PRICE]", per: "per week", trial: false },
] as const;

const FEATURES = [
  "Unlimited pubs and bars across London",
  "Every score and comment, no rating needed",
  "Filter any venue by day of the week",
  "Save favourites for your next night out",
];

function Paywall() {
  const [plan, setPlan] = useState<(typeof PLANS)[number]["id"]>("yearly");
  const navigate = useNavigate();
  const selected = PLANS.find((p) => p.id === plan)!;

  // UI only for now: no purchase is made. Continues to the map.
  const continueToHome = () => navigate({ to: "/home" });

  return (
    <div className="relative flex min-h-[100dvh] flex-col bg-background px-6 text-foreground pt-[max(env(safe-area-inset-top),16px)] pb-[max(env(safe-area-inset-bottom),16px)]">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={continueToHome}
          aria-label="Close"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground"
        >
          <X className="h-4 w-4" strokeWidth={2.6} />
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-[18px]">
        <span className="self-start rounded-full bg-[var(--burgundy)] px-3 py-1.5 text-[13px] font-semibold text-white">
          Hot Or Not Pubs Plus
        </span>
        <h1 className="m-0 text-[32px] font-bold leading-[1.08] tracking-tight text-[var(--burgundy)]">
          See every score, every night.
        </h1>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {FEATURES.map((f) => (
            <li key={f} className="flex items-center gap-3 text-[15px] font-medium">
              <span className="flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full bg-[var(--burgundy)]">
                <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} aria-hidden />
              </span>
              {f}
            </li>
          ))}
        </ul>
        <div role="radiogroup" aria-label="Plan" className="flex flex-col gap-3">
          {PLANS.map((p) => {
            const on = p.id === plan;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setPlan(p.id)}
                className={`flex w-full items-center gap-3 rounded-[18px] px-[18px] py-4 text-left ${
                  on ? "border-2 border-[var(--burgundy)] bg-card" : "border border-border bg-background"
                }`}
              >
                <span
                  className={`h-[22px] w-[22px] flex-none rounded-full ${
                    on ? "border-[6px] border-accent bg-[var(--burgundy)]" : "border-2 border-border"
                  }`}
                />
                <span className="flex flex-1 flex-col gap-0.5">
                  <span className="text-[17px] font-semibold">{p.title}</span>
                  <span className="text-[13px] text-muted-foreground">{p.sub}</span>
                </span>
                <span className="flex flex-col items-end gap-0.5">
                  <span className="text-[17px] font-bold">{p.price}</span>
                  <span className="text-xs text-muted-foreground">{p.per}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col items-center gap-2.5 pt-6">
        <button
          type="button"
          onClick={continueToHome}
          className="h-14 w-full rounded-full bg-[var(--burgundy)] text-[17px] font-semibold text-white active:opacity-90"
        >
          {selected.trial ? "Start free trial" : "Continue"}
        </button>
        <p className="m-0 text-center text-[11px] leading-snug text-muted-foreground">
          {selected.trial
            ? "3 days free, then [YEARLY PRICE] per year."
            : "[WEEKLY PRICE] per week."}{" "}
          Auto-renews unless cancelled at least 24 hours before the period ends. Manage in Settings.
        </p>
        <div className="flex gap-1.5 text-xs font-medium text-[var(--burgundy)]">
          <button type="button" className="min-h-11 px-2">Restore purchases</button>
          <Link to="/" className="flex min-h-11 items-center px-2">Terms</Link>
          <Link to="/" className="flex min-h-11 items-center px-2">Privacy</Link>
        </div>
        <span className="text-[11px] font-medium text-muted-foreground">18+ only</span>
      </div>
    </div>
  );
}
