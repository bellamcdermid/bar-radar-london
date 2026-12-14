// Pub search for UI code. On the website it calls the server functions; in the
// iOS app there is no server (the web bundle is packaged into the app), so it
// calls Places API (New) directly with VITE_GOOGLE_PLACES_IOS_KEY.
//
// That key ships inside the app, so in Google Cloud it must be restricted to
// iOS apps with bundle ID uk.hotornotpubs and to the Places API (New) only.
// The bundle ID header below is what Google checks against that restriction.
import { Capacitor } from "@capacitor/core";
import {
  DETAILS_FIELD_MASK,
  SEARCH_FIELD_MASK,
  normalizeSearchInput,
  searchRequests,
  toPub,
  toPubs,
  type NearbyPub,
  type RawPlace,
  type SearchInput,
} from "./places-core";
import { fetchPlaceDetails, searchNearbyPubs } from "./places.functions";

export type { NearbyPub } from "./places-core";

const PLACES_API = "https://places.googleapis.com/v1";
const IOS_BUNDLE_ID = "uk.hotornotpubs";

function directKey(): string | null {
  if (!Capacitor.isNativePlatform()) return null;
  return (import.meta.env.VITE_GOOGLE_PLACES_IOS_KEY as string | undefined) || null;
}

function directHeaders(key: string, fieldMask: string): Record<string, string> {
  return {
    "X-Goog-Api-Key": key,
    "X-Goog-FieldMask": fieldMask,
    "X-Ios-Bundle-Identifier": IOS_BUNDLE_ID,
  };
}

export async function searchPubs(input: SearchInput): Promise<NearbyPub[]> {
  if (!Capacitor.isNativePlatform()) {
    return searchNearbyPubs({ data: input });
  }
  const key = directKey();
  if (!key) throw new Error("Pub search is not configured in this build (VITE_GOOGLE_PLACES_IOS_KEY missing)");
  const data = normalizeSearchInput(input);
  const headers = { ...directHeaders(key, SEARCH_FIELD_MASK), "Content-Type": "application/json" };
  let failures = 0;
  const reqs = searchRequests(data);
  const results = await Promise.all(
    reqs.map(async ([path, body]) => {
      const res = await fetch(`${PLACES_API}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
      if (!res.ok) {
        failures += 1;
        console.error("Places API error", path, res.status, await res.text());
        return [] as RawPlace[];
      }
      return ((await res.json()) as { places?: RawPlace[] }).places ?? [];
    }),
  );
  // Every request failing is an outage or a bad key, not "no pubs here".
  if (failures === reqs.length) throw new Error("Pub search failed");
  return toPubs(results.flat());
}

export async function getPlaceDetails(placeId: string): Promise<NearbyPub> {
  if (!Capacitor.isNativePlatform()) {
    return fetchPlaceDetails({ data: { placeId } });
  }
  const key = directKey();
  if (!key) throw new Error("Place details are not configured in this build (VITE_GOOGLE_PLACES_IOS_KEY missing)");
  const res = await fetch(`${PLACES_API}/places/${encodeURIComponent(placeId.slice(0, 200))}`, {
    headers: directHeaders(key, DETAILS_FIELD_MASK),
  });
  if (!res.ok) throw new Error(`Place details failed: ${res.status}`);
  return toPub((await res.json()) as RawPlace);
}
