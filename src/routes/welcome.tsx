import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Flame, MapPin } from "lucide-react";
import { isNativeApp, markOnboarded } from "@/lib/native-app";
import { NativeMap } from "@/lib/native-map";

export const Route = createFileRoute("/welcome")({
  head: () => ({
    meta: [
      { title: "Welcome — Hot Or Not Pubs" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Welcome,
});

const STEPS = 4;

function Welcome() {
  const [step, setStep] = useState(0);
  const navigate = useNavigate();

  const finish = () => {
    markOnboarded();
    navigate({ to: "/plus", search: { from: "onboarding" } });
  };
  const next = () => (step < STEPS - 1 ? setStep(step + 1) : finish());

  const askLocation = () => {
    // Triggers the iOS permission prompt; we continue whatever the answer.
    if (isNativeApp()) {
      NativeMap.locate().finally(finish);
    } else if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        () => finish(),
        () => finish(),
        { timeout: 15000 },
      );
    } else {
      finish();
    }
  };

  const screens = [
    {
      art: <WelcomeArt />,
      chip: "London's flirtiest map",
      title: "Find the hottest crowd in London tonight.",
      body: "Honest, anonymous ratings of pubs and bars based on how attractive the men usually are.",
      primary: { label: "Get started", onClick: next },
      secondary: { label: "I already have an account", onClick: () => { markOnboarded(); navigate({ to: "/auth" }); } },
    },
    {
      art: <MapArt />,
      title: "Every pub and bar, mapped.",
      body: "Explore pubs and cocktail bars around you on an interactive London map.",
      primary: { label: "Next", onClick: next },
      secondary: { label: "Skip", onClick: finish },
    },
    {
      art: <DayArt />,
      title: "Filter by day.",
      body: "Ratings are split by day of the week because we know Thursdays hit different.",
      primary: { label: "Next", onClick: next },
      secondary: { label: "Skip", onClick: finish },
    },
    {
      art: <LocationArt />,
      title: "See what's hot near you.",
      body: "Allow location so the map opens where you are. We only use it while you're using the app, and we never show it to anyone.",
      primary: { label: "Allow location", onClick: askLocation },
      secondary: { label: "Not now", onClick: finish },
    },
  ];
  const s = screens[step];

  return (
    <div className="flex min-h-[100dvh] flex-col bg-background text-foreground pt-[env(safe-area-inset-top)] pb-[max(env(safe-area-inset-bottom),16px)]">
      <div className="flex flex-1 flex-col">
        <div className="relative h-[46dvh] min-h-[300px]">{s.art}</div>
        <div className="flex flex-col gap-3.5 px-6 pt-4">
          {s.chip && (
            <span className="self-start rounded-full bg-muted px-3 py-1.5 text-[13px] font-medium text-[var(--burgundy)]">
              {s.chip}
            </span>
          )}
          <h1 className="m-0 text-[32px] font-bold leading-[1.08] tracking-tight text-[var(--burgundy)]">
            {s.title}
          </h1>
          <p className="m-0 text-base leading-relaxed text-muted-foreground">{s.body}</p>
        </div>
      </div>
      <div className="flex flex-col items-center gap-4 px-6 pt-6">
        <div className="flex gap-1.5" aria-label={`Step ${step + 1} of ${STEPS}`}>
          {Array.from({ length: STEPS }).map((_, i) => (
            <span
              key={i}
              className={`h-2 rounded-full ${i === step ? "w-6 bg-[var(--burgundy)]" : "w-2 bg-border"}`}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={s.primary.onClick}
          className="h-14 w-full rounded-full bg-[var(--burgundy)] text-[17px] font-semibold text-white active:opacity-90"
        >
          {s.primary.label}
        </button>
        <button
          type="button"
          onClick={s.secondary.onClick}
          className="min-h-11 px-4 text-[15px] font-medium text-muted-foreground"
        >
          {s.secondary.label}
        </button>
      </div>
    </div>
  );
}

function Card({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div
      className={`absolute flex w-[230px] flex-col gap-2 rounded-[20px] border border-border bg-card px-[18px] py-4 shadow-[0_8px_24px_rgba(118,24,38,0.08)] ${className}`}
    >
      {children}
    </div>
  );
}

function RatingLine({ score, when }: { score: string; when: string }) {
  return (
    <div className="flex items-center gap-2">
      <Flame className="h-[18px] w-[18px] text-[var(--burgundy)]" aria-hidden />
      <span className="text-[17px] font-bold text-[var(--burgundy)]">{score}</span>
      <span className="text-sm text-muted-foreground">{when}</span>
    </div>
  );
}

// Illustrations: example venues and scores, drawn as art, not live data.
function WelcomeArt() {
  return (
    <div className="absolute inset-0 overflow-hidden bg-accent" aria-hidden>
      <Card className="left-[9%] top-[22%] rotate-6">
        <div className="font-display text-xl font-semibold">The Sun Inn</div>
        <RatingLine score="8.6" when="Thu nights" />
      </Card>
      <Card className="left-[30%] top-[52%] -rotate-[5deg]">
        <div className="font-display text-xl font-semibold">Gordon's Wine Bar</div>
        <RatingLine score="9.1" when="Fri nights" />
      </Card>
    </div>
  );
}

function ArtPin({ className, score }: { className: string; score: string }) {
  return (
    <span
      className={`absolute inline-flex items-center gap-1 rounded-full border-2 border-white bg-[var(--burgundy)] py-1 pl-2 pr-3 text-sm font-bold text-white shadow-md ${className}`}
    >
      <Flame className="h-3.5 w-3.5" />
      {score}
    </span>
  );
}

function MapArt() {
  return (
    <div className="absolute inset-x-6 bottom-2 top-6 overflow-hidden rounded-[28px] border border-border bg-[#F3EEE6]" aria-hidden>
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 342 360" preserveAspectRatio="xMidYMid slice">
        <path d="M-10 250 C 60 220, 110 280, 180 250 S 300 200, 360 230 L360 275 C 300 250, 250 300, 180 292 S 60 265, -10 292Z" fill="#A9CFEA" />
        <rect x="222" y="40" width="96" height="70" rx="14" fill="#C9E3B4" />
        <rect x="24" y="300" width="80" height="50" rx="12" fill="#C9E3B4" />
        <path d="M0 120 L342 90" stroke="#fff" strokeWidth="12" />
        <path d="M90 0 L140 360" stroke="#fff" strokeWidth="10" />
        <path d="M0 190 L342 170" stroke="#fff" strokeWidth="7" />
        <path d="M245 0 L205 360" stroke="#FFD78A" strokeWidth="9" />
      </svg>
      <ArtPin className="left-[44%] top-[17%]" score="9.1" />
      <ArtPin className="left-[10%] top-[42%]" score="7.4" />
      <ArtPin className="left-[60%] top-[55%]" score="8.6" />
      <ArtPin className="left-[32%] top-[80%]" score="6.2" />
    </div>
  );
}

function DayArt() {
  const days: [string, number][] = [["Mon", 3], ["Tue", 4], ["Wed", 5], ["Thu", 9], ["Fri", 8], ["Sat", 7], ["Sun", 4]];
  return (
    <div className="absolute inset-x-6 top-8 flex flex-col gap-1.5 rounded-[22px] border border-border bg-card p-5 shadow-[0_8px_24px_rgba(118,24,38,0.08)]" aria-hidden>
      <div className="font-display text-2xl font-semibold">The Sun Inn</div>
      <div className="text-sm text-muted-foreground">Clapham · Pub</div>
      <div className="flex items-end justify-between pt-3.5">
        {days.map(([d, v]) => (
          <div key={d} className="flex flex-col items-center gap-2">
            <div
              className={`w-8 rounded-lg ${d === "Thu" ? "bg-[var(--burgundy)]" : "bg-accent"}`}
              style={{ height: v * 15 }}
            />
            <span className={`text-[13px] ${d === "Thu" ? "font-bold text-[var(--burgundy)]" : "font-medium text-muted-foreground"}`}>{d}</span>
          </div>
        ))}
      </div>
      <span className="mt-3 self-start rounded-full bg-[var(--burgundy)] px-3 py-1.5 text-[13px] font-semibold text-white">
        Thursdays hit different
      </span>
    </div>
  );
}

function LocationArt() {
  return (
    <div className="absolute inset-0 flex items-center justify-center" aria-hidden>
      <div className="flex h-[220px] w-[220px] items-center justify-center rounded-full bg-accent/60">
        <div className="flex h-[140px] w-[140px] items-center justify-center rounded-full bg-accent">
          <MapPin className="h-[60px] w-[60px] text-[var(--burgundy)]" strokeWidth={2} />
        </div>
      </div>
    </div>
  );
}
