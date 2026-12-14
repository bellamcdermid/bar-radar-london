// Pub search logic shared by the website's server functions and the iOS app.
// Both send the same Places API (New) requests; only the transport differs:
// the server goes through Lovable's connector gateway, the app calls Google
// directly with an iOS-restricted key (see places-client.ts).

export type NearbyPub = {
  place_id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
};

export type SearchInput = { lat: number; lng: number; radius?: number; query?: string };

export type RawPlace = {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  types?: string[];
  primaryType?: string;
};

export const SEARCH_FIELD_MASK =
  "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.primaryType";
export const DETAILS_FIELD_MASK = "id,displayName,formattedAddress,location";

export function normalizeSearchInput(data: SearchInput) {
  if (typeof data.lat !== "number" || typeof data.lng !== "number") {
    throw new Error("lat and lng required");
  }
  return {
    lat: data.lat,
    lng: data.lng,
    radius: Math.min(Math.max(data.radius ?? 1500, 200), 5000),
    query: (data.query ?? "").slice(0, 100),
  };
}

// Only match the venue NAME (never the address — "Pall Mall" or "Hotel Street"
// in an address is not a reason to drop a genuine pub). Patterns are anchored
// tightly so classic pubs like "The Spaniards Inn" survive.
const EXCLUDE_NAME_PATTERNS = [
  /\bhotel\b/i,
  /\bhostel\b/i,
  /\bresort\b/i,
  /members'? club\b/i,
  /\bprivate club\b/i,
  /soho house/i,
  /annabel'?s/i,
  /5 hertford/i,
  /mark'?s club/i,
  /oswald'?s/i,
  /loulou'?s/i,
  /home house/i,
  /the arts club/i,
  /^the ned$/i,
  /the conduit/i,
  /groucho/i,
  /blacks club/i,
  /devonshire club/i,
];

// Place types that mean "this is lodging, not a bar".
const LODGING_TYPES = new Set(["hotel", "lodging", "motel", "resort_hotel", "extended_stay_hotel", "bed_and_breakfast", "guest_house", "inn", "hostel"]);
// A venue is only kept if it actually is a drinking venue.
const DRINK_TYPES = new Set(["bar", "pub", "wine_bar", "night_club", "bar_and_grill"]);

function isExcluded(name: string, types: string[], primaryType?: string): boolean {
  if (EXCLUDE_NAME_PATTERNS.some((r) => r.test(name))) return true;
  if (primaryType && LODGING_TYPES.has(primaryType)) return true;
  // Drop lodging unless it also registers as a drinking venue (pub-with-rooms).
  const hasLodging = types.some((t) => LODGING_TYPES.has(t));
  const hasDrink = types.some((t) => DRINK_TYPES.has(t));
  if (hasLodging && !hasDrink) return true;
  return false;
}

/** The Places requests one search makes: [path under /v1, body]. */
export function searchRequests(data: ReturnType<typeof normalizeSearchInput>): [string, unknown][] {
  if (data.query) {
    return [[
      "/places:searchText",
      {
        textQuery: `${data.query} pub bar London`,
        maxResultCount: 20,
        locationBias: {
          circle: { center: { latitude: data.lat, longitude: data.lng }, radius: data.radius },
        },
      },
    ]];
  }
  // Nearby search caps at 20 results PER request, so a single call misses
  // most venues in dense areas. Run one request per type group (ranked by
  // distance) and merge, which gives far better coverage.
  const groups = [["pub"], ["bar"], ["wine_bar", "bar_and_grill"], ["night_club"]];
  return groups.map((includedTypes) => [
    "/places:searchNearby",
    {
      includedTypes,
      maxResultCount: 20,
      rankPreference: "DISTANCE",
      locationRestriction: {
        circle: { center: { latitude: data.lat, longitude: data.lng }, radius: data.radius },
      },
    },
  ]);
}

/** Dedupe, drop non-pubs and map to NearbyPub. */
export function toPubs(raw: RawPlace[]): NearbyPub[] {
  const seen = new Set<string>();
  return raw
    .filter((p) => p.id && p.location)
    .filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
    .filter((p) => !isExcluded(p.displayName?.text ?? "", p.types ?? [], p.primaryType))
    .map((p) => ({
      place_id: p.id,
      name: p.displayName?.text ?? "Unnamed",
      address: p.formattedAddress ?? "",
      lat: p.location!.latitude,
      lng: p.location!.longitude,
    }));
}

export function toPub(p: RawPlace): NearbyPub {
  if (!p.location) throw new Error("Place has no location");
  return {
    place_id: p.id,
    name: p.displayName?.text ?? "Unnamed",
    address: p.formattedAddress ?? "",
    lat: p.location.latitude,
    lng: p.location.longitude,
  };
}
