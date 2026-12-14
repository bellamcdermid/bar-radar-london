import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { hasMapKitToken, loadMapKit } from "@/lib/mapkit";
import { NativeMap } from "@/lib/native-map";

export type MapPin = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  // Shown on the pin. null = no rating yet, "locked" = over the free limit.
  label: string | null | "locked";
};

export type HomeMapHandle = {
  getCenter: () => Promise<{ lat: number; lng: number } | null>;
  centerOn: (lat: number, lng: number) => void;
};

type Props = {
  center: { lat: number; lng: number };
  pins: MapPin[];
  onSelect: (id: string) => void;
  onReady?: () => void;
};

// Elements drawn over the map carry this attribute so taps on them go to the
// page; taps anywhere else go to the native map.
export const MAP_OVERLAY_ATTR = "data-map-overlay";

/**
 * Apple Maps only. In the iOS app: the native MKMapView behind the page.
 * On the web: MapKit JS, which needs VITE_MAPKIT_TOKEN.
 */
export const HomeMap = forwardRef<HomeMapHandle, Props>(function HomeMap(props, ref) {
  return Capacitor.isNativePlatform() ? <NativeHomeMap ref={ref} {...props} /> : <WebHomeMap ref={ref} {...props} />;
});

const NativeHomeMap = forwardRef<HomeMapHandle, Props>(function NativeHomeMap(
  { center, pins, onSelect, onReady },
  ref,
) {
  const [ready, setReady] = useState(false);
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

  useImperativeHandle(ref, () => ({
    getCenter: () => NativeMap.getCenter().catch(() => null),
    centerOn: (lat, lng) => void NativeMap.setCenter({ lat, lng }),
  }));

  useEffect(() => {
    document.documentElement.classList.add("native-map");
    let cancelled = false;
    const handles: { remove: () => Promise<void> }[] = [];

    // Report where the page's controls are, so the native side knows which
    // taps belong to the page.
    const report = () => {
      const rects = Array.from(document.querySelectorAll(`[${MAP_OVERLAY_ATTR}]`)).map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      });
      void NativeMap.setInteractiveRects({ rects });
      const sheet = document.querySelector("[data-map-sheet]");
      if (sheet) void NativeMap.setBottomInset({ bottom: Math.max(0, window.innerHeight - sheet.getBoundingClientRect().top) });
    };
    const ro = new ResizeObserver(report);
    const observeAll = () => document.querySelectorAll(`[${MAP_OVERLAY_ATTR}]`).forEach((el) => ro.observe(el));
    const mo = new MutationObserver(() => {
      observeAll();
      report();
    });

    NativeMap.show({ lat: center.lat, lng: center.lng, meters: 2500 })
      .then(async () => {
        if (cancelled) return;
        handles.push(await NativeMap.addListener("pinTap", (e) => selectRef.current(e.id)));
        observeAll();
        mo.observe(document.body, { childList: true, subtree: true });
        window.addEventListener("resize", report);
        report();
        setReady(true);
        onReady?.();
      })
      .catch((e) => console.error(e));

    return () => {
      cancelled = true;
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", report);
      handles.forEach((h) => void h.remove());
      document.documentElement.classList.remove("native-map");
      void NativeMap.hide();
    };
    // Shown once; later moves go through centerOn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready) return;
    void NativeMap.setPins({
      pins: pins.map((p) => ({
        id: p.id,
        name: p.name,
        lat: p.lat,
        lng: p.lng,
        label: p.label === "locked" ? null : p.label,
        locked: p.label === "locked",
      })),
    });
  }, [pins, ready]);

  // Nothing drawn here: the map is native, behind the transparent page.
  return null;
});

const WebHomeMap = forwardRef<HomeMapHandle, Props>(function WebHomeMap(
  { center, pins, onSelect, onReady },
  ref,
) {
  const div = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const annotations = useRef<any[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    getCenter: async () => {
      const c = map.current?.center;
      return c ? { lat: c.latitude, lng: c.longitude } : null;
    },
    centerOn: (lat, lng) => {
      const mk = (window as any).mapkit;
      map.current?.setCenterAnimated(new mk.Coordinate(lat, lng));
    },
  }));

  useEffect(() => {
    let cancelled = false;
    if (!hasMapKitToken()) {
      setFailed(true);
      onReady?.();
      return;
    }
    loadMapKit()
      .then((mk) => {
        if (cancelled || !div.current) return;
        map.current = new mk.Map(div.current, {
          center: new mk.Coordinate(center.lat, center.lng),
          cameraDistance: 2500,
          showsUserLocation: true,
          showsCompass: mk.FeatureVisibility.Hidden,
          showsZoomControl: false,
          showsMapTypeControl: false,
          colorScheme: mk.Map.ColorSchemes.Light,
        });
        setReady(true);
        onReady?.();
      })
      .catch((e) => {
        console.error(e);
        if (!cancelled) {
          setFailed(true);
          onReady?.();
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready || !map.current) return;
    const mk = (window as any).mapkit;
    map.current.removeAnnotations(annotations.current);
    annotations.current = pins.map(
      (p) =>
        new mk.MarkerAnnotation(new mk.Coordinate(p.lat, p.lng), {
          title: p.name,
          color: p.label === "locked" ? "#FFFFFF" : p.label === null ? "#C9A9A2" : "#761826",
          glyphText: p.label === "locked" ? "?" : (p.label ?? ""),
          data: { id: p.id },
        }),
    );
    annotations.current.forEach((a) => a.addEventListener("select", () => onSelect(a.data.id)));
    map.current.addAnnotations(annotations.current);
  }, [pins, ready, onSelect]);

  return (
    <div className="absolute inset-0 bg-[#F2EFE9]">
      <div ref={div} className="absolute inset-0" />
      {failed && (
        <p className="absolute inset-x-6 top-1/3 text-center text-sm text-muted-foreground">
          The map isn't available here. Open the app to see it.
        </p>
      )}
    </div>
  );
});
