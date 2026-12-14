import { createServerFn } from "@tanstack/react-start";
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

export type { NearbyPub } from "./places-core";

const GATEWAY = "https://connector-gateway.lovable.dev/google_maps/places/v1";

function gatewayHeaders(fieldMask: string): Record<string, string> {
  const lovableKey = process.env.LOVABLE_API_KEY;
  const connectionKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!lovableKey || !connectionKey) {
    throw new Error("Google Maps connector not configured");
  }
  return {
    Authorization: `Bearer ${lovableKey}`,
    "X-Connection-Api-Key": connectionKey,
    "X-Goog-FieldMask": fieldMask,
  };
}

export const searchNearbyPubs = createServerFn({ method: "POST" })
  .inputValidator((data: SearchInput) => normalizeSearchInput(data))
  .handler(async ({ data }): Promise<NearbyPub[]> => {
    const headers = { ...gatewayHeaders(SEARCH_FIELD_MASK), "Content-Type": "application/json" };
    const results = await Promise.all(
      searchRequests(data).map(async ([path, body]) => {
        const res = await fetch(`${GATEWAY}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
        if (!res.ok) {
          console.error("Places API error", path, res.status, await res.text());
          return [] as RawPlace[];
        }
        return ((await res.json()) as { places?: RawPlace[] }).places ?? [];
      }),
    );
    return toPubs(results.flat());
  });

export const fetchPlaceDetails = createServerFn({ method: "POST" })
  .inputValidator((data: { placeId: string }) => {
    if (!data.placeId || typeof data.placeId !== "string") {
      throw new Error("placeId required");
    }
    return { placeId: data.placeId.slice(0, 200) };
  })
  .handler(async ({ data }): Promise<NearbyPub> => {
    const res = await fetch(`${GATEWAY}/places/${encodeURIComponent(data.placeId)}`, {
      headers: gatewayHeaders(DETAILS_FIELD_MASK),
    });
    if (!res.ok) {
      console.error("Place details error", res.status, await res.text());
      throw new Error(`Place details failed: ${res.status}`);
    }
    return toPub((await res.json()) as RawPlace);
  });
