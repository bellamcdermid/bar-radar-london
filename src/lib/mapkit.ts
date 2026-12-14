// Loads Apple MapKit JS. Needs VITE_MAPKIT_TOKEN, a MapKit JS token made in the
// Apple Developer account (Certificates, IDs & Profiles > Keys > MapKit JS).
// Without a token this rejects, and callers fall back to Google Maps.
let mapkitPromise: Promise<any> | null = null;

export function hasMapKitToken(): boolean {
  return Boolean(import.meta.env.VITE_MAPKIT_TOKEN);
}

export function loadMapKit(): Promise<any> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("MapKit only available in browser"));
  }
  const token = import.meta.env.VITE_MAPKIT_TOKEN as string | undefined;
  if (!token) return Promise.reject(new Error("MapKit token missing"));
  if ((window as any).mapkit?.loadedLibraries?.length) {
    return Promise.resolve((window as any).mapkit);
  }
  if (mapkitPromise) return mapkitPromise;

  mapkitPromise = new Promise((resolve, reject) => {
    (window as any).__initMapKit = () => {
      const mk = (window as any).mapkit;
      mk.init({ authorizationCallback: (done: (t: string) => void) => done(token) });
      resolve(mk);
    };
    const script = document.createElement("script");
    script.src = "https://cdn.apple-mapkit.com/mk/5.x.x/mapkit.core.js";
    script.crossOrigin = "anonymous";
    script.async = true;
    script.dataset.callback = "__initMapKit";
    script.dataset.libraries = "map,annotations,user-location";
    script.dataset.initialToken = token;
    script.onerror = () => {
      mapkitPromise = null;
      reject(new Error("Failed to load MapKit JS"));
    };
    document.head.appendChild(script);
  });
  return mapkitPromise;
}
