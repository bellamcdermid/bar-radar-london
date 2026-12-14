import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Flame, Loader2, Lock, LocateFixed, Search, Wine } from "lucide-react";
import { HomeMap, type HomeMapHandle, type MapPin } from "@/components/HomeMap";
import { Capacitor } from "@capacitor/core";
import { NativeMap } from "@/lib/native-map";
import { searchPubs, type NearbyPub } from "@/lib/places-client";
import { supabase } from "@/integrations/supabase/client";
import { FREE_VIEW_LIMIT, isOverFreeLimit, viewedCount } from "@/lib/access-gate";

export const Route = createFileRoute("/home")({
  head: () => ({
    meta: [
      { title: "Home — Hot Or Not Pubs" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Home,
});

// In the app the page already starts below the status bar (Capacitor's
// content inset), so the search bar sits right at the top; the website adds
// the safe area itself.
const NATIVE = typeof window !== "undefined" && Capacitor.isNativePlatform();
const TOP = NATIVE ? "top-2" : "top-[max(env(safe-area-inset-top),12px)]";
const CONTROLS_TOP = NATIVE ? "top-[120px]" : "top-[calc(max(env(safe-area-inset-top),12px)+112px)]";

const LONDON = { lat: 51.5074, lng: -0.1278 };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type Rating = { place_id: string; score: number; day_of_week: number };

function distanceMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 3958.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function Home() {
  const navigate = useNavigate();
  const mapRef = useRef<HomeMapHandle>(null);
  // Several searches can overlap (London first, then your location); only the
  // newest one may update the list and the spinner.
  const searchSeq = useRef(0);
  const today = new Date().getDay();

  const [day, setDay] = useState<number>(today);
  const [query, setQuery] = useState("");
  const [pubs, setPubs] = useState<NearbyPub[]>([]);
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [origin, setOrigin] = useState(LONDON);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [hasRated, setHasRated] = useState(false);
  const [freeLeft, setFreeLeft] = useState(FREE_VIEW_LIMIT);

  useEffect(() => {
    setFreeLeft(Math.max(0, FREE_VIEW_LIMIT - viewedCount()));
    supabase.auth.getUser().then(async ({ data }) => {
      const uid = data.user?.id;
      setSignedIn(Boolean(uid));
      if (!uid) return;
      const { count } = await supabase
        .from("ratings")
        .select("id", { count: "exact", head: true })
        .eq("user_id", uid);
      setHasRated((count ?? 0) > 0);
    });
  }, []);

  const load = useCallback(
    async (center: { lat: number; lng: number }, q?: string) => {
      const seq = ++searchSeq.current;
      const current = () => seq === searchSeq.current;
      setLoading(true);
      setSearchError(false);
      try {
        const found = await searchPubs({ lat: center.lat, lng: center.lng, radius: 1500, query: q || undefined });
        if (!current()) return;
        setPubs(found ?? []);
        setOrigin(center);
        // Ratings are readable by signed-in users only (RLS); guests see no scores.
        if (found?.length) {
          const { data } = await supabase
            .from("ratings")
            .select("place_id, score, day_of_week")
            .in("place_id", found.map((p) => p.place_id));
          if (!current()) return;
          setRatings((data ?? []) as Rating[]);
        } else {
          setRatings([]);
        }
      } catch (e) {
        console.error(e);
        if (current()) setSearchError(true);
      } finally {
        if (current()) setLoading(false);
      }
    },
    [],
  );

  // Recentre on the user when we get a location. The geolocation timeout only
  // starts after the permission prompt is answered, so never wait on it.
  const locate = useCallback(() => {
    if (Capacitor.isNativePlatform()) {
      NativeMap.locate()
        .then((c) => {
          mapRef.current?.centerOn(c.lat, c.lng);
          load(c);
        })
        .catch(() => {});
      return;
    }
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        mapRef.current?.centerOn(c.lat, c.lng);
        load(c);
      },
      () => {},
      { timeout: 8000, maximumAge: 60000 },
    );
  }, [load]);

  const onMapReady = useCallback(() => {
    load(LONDON);
    locate();
  }, [load, locate]);

  // Average score per pub for the chosen day. null when nobody rated that day.
  const scored = useMemo(() => {
    const byPub: Record<string, { total: number; count: number }> = {};
    for (const r of ratings) {
      if (r.day_of_week !== day) continue;
      const s = (byPub[r.place_id] ??= { total: 0, count: 0 });
      s.total += r.score;
      s.count += 1;
    }
    return pubs
      .map((p) => {
        const s = byPub[p.place_id];
        return {
          ...p,
          avg: s ? s.total / s.count : null,
          miles: distanceMiles(origin, p),
          locked: !hasRated && isOverFreeLimit(p.place_id),
        };
      })
      .sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || a.miles - b.miles);
  }, [pubs, ratings, day, origin, hasRated]);

  const pins: MapPin[] = useMemo(
    () =>
      scored.map((p) => ({
        id: p.place_id,
        name: p.name,
        lat: p.lat,
        lng: p.lng,
        label: p.locked ? "locked" : p.avg === null ? null : p.avg.toFixed(1),
      })),
    [scored],
  );

  const openPub = useCallback(
    (id: string) => navigate({ to: "/pubs/$placeId", params: { placeId: id } }),
    [navigate],
  );

  const dayOrder = Array.from({ length: 7 }, (_, i) => (today + i) % 7);

  return (
    <div className={`fixed inset-0 overflow-hidden text-foreground ${Capacitor.isNativePlatform() ? "pointer-events-none" : "bg-[#F2EFE9]"}`}>
      <HomeMap ref={mapRef} center={LONDON} pins={pins} onSelect={openPub} onReady={onMapReady} />

      <div data-map-overlay className={`pointer-events-auto absolute inset-x-4 flex flex-col gap-2.5 ${TOP}`}>
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            mapRef.current?.getCenter().then((c) => load(c ?? origin, query.trim()));
          }}
          className="flex h-[50px] items-center gap-2.5 rounded-2xl bg-white/95 pl-4 pr-2 shadow-[0_4px_16px_rgba(0,0,0,0.12)]"
        >
          {loading ? (
            <Loader2 className="h-[18px] w-[18px] animate-spin text-[#6E6E73]" aria-hidden />
          ) : (
            <Search className="h-[18px] w-[18px] text-[#6E6E73]" aria-hidden />
          )}
          <label htmlFor="home-search" className="sr-only">Search pubs and bars</label>
          <input
            id="home-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search pubs and bars"
            enterKeyHint="search"
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-[#6E6E73]"
          />
          <Link
            to={signedIn ? "/home" : "/auth"}
            aria-label={signedIn ? "Signed in" : "Sign in"}
            className="h-9 w-9 flex-none rounded-full bg-accent"
          />
        </form>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
          {dayOrder.map((d) => {
            const on = d === day;
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() => setDay(d)}
                className={`min-h-9 flex-none rounded-full px-3.5 text-sm font-semibold shadow-[0_2px_8px_rgba(0,0,0,0.1)] ${
                  on ? "bg-[var(--burgundy)] text-white" : "bg-white/95 text-foreground"
                }`}
              >
                {d === today ? `Tonight · ${DAYS[d]}` : DAYS[d]}
              </button>
            );
          })}
        </div>
      </div>

      <div data-map-overlay className={`pointer-events-auto absolute right-3 ${CONTROLS_TOP} flex flex-col overflow-hidden rounded-xl bg-white/95 shadow-[0_3px_10px_rgba(0,0,0,0.12)]`}>
        <button
          type="button"
          aria-label="Search this area"
          onClick={() => {
            mapRef.current?.getCenter().then((c) => c && load(c, query.trim()));
          }}
          className="flex h-11 w-11 items-center justify-center text-[#0A84FF]"
        >
          <Search className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label="Show my location"
          onClick={locate}
          className="flex h-11 w-11 items-center justify-center border-t border-[#E5E5EA] text-[#0A84FF]"
        >
          <LocateFixed className="h-5 w-5" />
        </button>
      </div>

      <section
        aria-label="Hot tonight near you"
        data-map-overlay
        data-map-sheet
        className="pointer-events-auto absolute inset-x-0 bottom-0 flex max-h-[44dvh] flex-col gap-3 rounded-t-[28px] bg-background px-5 pt-2.5 shadow-[0_-4px_24px_rgba(0,0,0,0.12)] pb-[max(env(safe-area-inset-bottom),16px)]"
      >
        <span aria-hidden className="h-[5px] w-9 self-center rounded-full bg-[#D6C6BA]" />
        <div className="flex items-center justify-between gap-2">
          <h1 className="m-0 text-[22px] font-bold text-[var(--burgundy)]">
            {day === today ? "Hot tonight near you" : `Hot on ${DAYS[day]} near you`}
          </h1>
          {!hasRated && (
            <Link to="/plus" className="flex-none rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-[var(--burgundy)]">
              {freeLeft} of {FREE_VIEW_LIMIT} free left
            </Link>
          )}
        </div>
        <div className="-mx-5 flex flex-col gap-3 overflow-y-auto px-5 pb-1">
          {!loading && searchError && (
            <p role="alert" className="m-0 py-4 text-sm text-muted-foreground">Pub search isn't working right now. Try again in a moment.</p>
          )}
          {!loading && !searchError && scored.length === 0 && (
            <p className="m-0 py-4 text-sm text-muted-foreground">No pubs found here yet. Move the map and search this area.</p>
          )}
          {scored.map((p) => (
            <Link
              key={p.place_id}
              to="/pubs/$placeId"
              params={{ placeId: p.place_id }}
              className="flex items-center gap-3 rounded-[18px] border border-border bg-card px-3.5 py-3"
            >
              <span aria-hidden className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-muted">
                <Wine className="h-[22px] w-[22px] text-[var(--burgundy)]" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-base font-semibold">{p.name}</span>
                <span className="truncate text-[13px] text-muted-foreground">
                  {p.miles.toFixed(1)} mi · {p.address}
                </span>
              </span>
              {p.locked ? (
                <span className="flex flex-none items-center gap-1 text-xs font-semibold text-[var(--burgundy)]">
                  <Lock className="h-3.5 w-3.5" aria-hidden /> Rate to unlock
                </span>
              ) : p.avg !== null ? (
                <span className="flex flex-none items-center gap-1 rounded-full bg-[var(--burgundy)] py-1 pl-2 pr-3 text-sm font-bold text-white">
                  <Flame className="h-3.5 w-3.5" aria-hidden /> {p.avg.toFixed(1)}
                </span>
              ) : (
                <span className="flex-none text-xs text-muted-foreground">{signedIn ? "No ratings" : "Sign in for scores"}</span>
              )}
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
