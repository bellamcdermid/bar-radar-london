import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { hasMapKitToken, loadMapKit } from "@/lib/mapkit";
import { loadGoogleMaps } from "@/lib/google-maps";

export type MapPin = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  // Shown on the pin. null = no rating yet, "locked" = over the free limit.
  label: string | null | "locked";
};

export type HomeMapHandle = {
  getCenter: () => { lat: number; lng: number } | null;
  centerOn: (lat: number, lng: number) => void;
};

type Props = {
  center: { lat: number; lng: number };
  pins: MapPin[];
  onSelect: (id: string) => void;
  onReady?: () => void;
};

const BURGUNDY = "#761826";

function pinHtml(label: MapPin["label"]) {
  const flame =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>';
  if (label === "locked") {
    return `<span style="display:inline-flex;align-items:center;gap:4px;padding:5px 10px;border-radius:999px;background:#fff;border:1px solid #E8D6C9;color:#7D5A57;font:700 14px Inter,sans-serif;box-shadow:0 3px 8px rgba(0,0,0,.2)">?</span>`;
  }
  const bg = label === null ? "#C9A9A2" : BURGUNDY;
  return `<span style="display:inline-flex;align-items:center;gap:4px;padding:5px 11px 5px 9px;border-radius:999px;background:${bg};border:2px solid #fff;color:#fff;font:700 14px Inter,sans-serif;box-shadow:0 3px 8px rgba(0,0,0,.2)">${flame}${label ?? ""}</span>`;
}

/**
 * Apple Maps (MapKit JS) when VITE_MAPKIT_TOKEN is set, otherwise the existing
 * Google map, so the app still works before the Apple key exists.
 */
export const HomeMap = forwardRef<HomeMapHandle, Props>(function HomeMap(
  { center, pins, onSelect, onReady },
  ref,
) {
  const div = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const provider = useRef<"apple" | "google" | null>(null);
  const overlays = useRef<any[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    getCenter: () => {
      if (!map.current) return null;
      if (provider.current === "apple") {
        const c = map.current.center;
        return { lat: c.latitude, lng: c.longitude };
      }
      const c = map.current.getCenter();
      return c ? { lat: c.lat(), lng: c.lng() } : null;
    },
    centerOn: (lat, lng) => {
      if (!map.current) return;
      if (provider.current === "apple") {
        map.current.setCenterAnimated(new (window as any).mapkit.Coordinate(lat, lng));
      } else {
        map.current.panTo({ lat, lng });
      }
    },
  }));

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      if (hasMapKitToken()) {
        try {
          const mk = await loadMapKit();
          if (cancelled || !div.current) return;
          map.current = new mk.Map(div.current, {
            center: new mk.Coordinate(center.lat, center.lng),
            cameraDistance: 2500,
            showsUserLocation: true,
            showsCompass: mk.FeatureVisibility.Hidden,
            showsZoomControl: false,
            showsMapTypeControl: false,
            colorScheme: mk.Map.ColorSchemes.Light,
            padding: new mk.Padding(120, 0, 320, 0),
          });
          provider.current = "apple";
          setReady(true);
          onReady?.();
          return;
        } catch (e) {
          console.error(e);
        }
      }
      try {
        const google = await loadGoogleMaps();
        if (cancelled || !div.current) return;
        map.current = new google.maps.Map(div.current, {
          center,
          zoom: 15,
          disableDefaultUI: true,
          clickableIcons: false,
        });
        provider.current = "google";
        setReady(true);
        onReady?.();
      } catch (e) {
        console.error(e);
        if (!cancelled) setFailed(true);
      }
    };
    init();
    return () => {
      cancelled = true;
    };
    // Map is created once; center changes go through centerOn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready || !map.current) return;
    if (provider.current === "apple") {
      const mk = (window as any).mapkit;
      map.current.removeAnnotations(overlays.current);
      overlays.current = pins.map((p) => {
        const a = new mk.Annotation(
          new mk.Coordinate(p.lat, p.lng),
          () => {
            const el = document.createElement("button");
            el.type = "button";
            el.setAttribute("aria-label", p.name);
            el.style.cssText = "border:0;background:none;padding:0;cursor:pointer";
            el.innerHTML = pinHtml(p.label);
            el.addEventListener("click", () => onSelect(p.id));
            return el;
          },
          { title: p.name, anchorOffset: new DOMPoint(0, -14) },
        );
        return a;
      });
      map.current.addAnnotations(overlays.current);
    } else {
      const google = (window as any).google;
      overlays.current.forEach((m) => m.setMap(null));
      overlays.current = pins.map((p) => {
        const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='64' height='30'><foreignObject width='64' height='30'><div xmlns='http://www.w3.org/1999/xhtml'>${pinHtml(p.label)}</div></foreignObject></svg>`;
        const m = new google.maps.Marker({
          position: { lat: p.lat, lng: p.lng },
          map: map.current,
          title: p.name,
          icon: {
            url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
            scaledSize: new google.maps.Size(64, 30),
            anchor: new google.maps.Point(20, 15),
          },
        });
        m.addListener("click", () => onSelect(p.id));
        return m;
      });
    }
  }, [pins, ready, onSelect]);

  return (
    <div className="absolute inset-0 bg-[#F2EFE9]">
      <div ref={div} className="absolute inset-0" />
      {failed && (
        <p className="absolute inset-x-6 top-1/3 text-center text-sm text-muted-foreground">
          The map couldn't load. Check your connection and try again.
        </p>
      )}
    </div>
  );
});
