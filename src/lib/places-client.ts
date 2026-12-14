// Pub search for UI code.
// - Website: the server functions (Google Places via Lovable's connector).
// - iOS app: Apple's place search through the native plugin. No Google at all.
import { Capacitor } from "@capacitor/core";
import type { NearbyPub, SearchInput } from "./places-core";
import { NativeMap } from "./native-map";
import { fetchPlaceDetails, searchNearbyPubs } from "./places.functions";

export type { NearbyPub } from "./places-core";

// Apple has no "look up a place by ID" before iOS 18, so the app remembers
// every pub it has found and pub pages read it from here.
const CACHE_KEY = "honp_apple_pubs_v1";

function readCache(): Record<string, NearbyPub> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}") as Record<string, NearbyPub>;
  } catch {
    return {};
  }
}

function remember(pubs: NearbyPub[]) {
  try {
    const cache = readCache();
    for (const p of pubs) cache[p.place_id] = p;
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* storage full or unavailable: pub pages fall back to the database */
  }
}

export async function searchPubs(input: SearchInput): Promise<NearbyPub[]> {
  if (!Capacitor.isNativePlatform()) {
    return searchNearbyPubs({ data: input });
  }
  const { pubs } = await NativeMap.searchPubs({
    lat: input.lat,
    lng: input.lng,
    radius: input.radius,
    query: input.query?.slice(0, 100),
  });
  remember(pubs);
  return pubs;
}

export async function getPlaceDetails(placeId: string): Promise<NearbyPub> {
  if (!Capacitor.isNativePlatform()) {
    return fetchPlaceDetails({ data: { placeId } });
  }
  const hit = readCache()[placeId];
  if (!hit) throw new Error("Pub not found. Find it on the map first.");
  return hit;
}
