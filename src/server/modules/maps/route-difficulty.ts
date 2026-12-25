/**
 * How hard the ground under a transport route is, 0-1: 20 points evenly along the line (`groundHeightsReader`, so the
 * sea counts as 0 m, also on a realm that has bands but no elevation model), then what the harder direction climbs.
 * The one rating of a drawn route, a generated network and the re-rating of stored routes.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { GeneratedRoute } from "~/lib/economy/transport-generator";
import {
  normalizeTerrainDifficulty,
  polylineLengthKm,
  samplePolylinePoints,
} from "~/lib/maps/geo-math";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";
import { groundHeightsReader, hasAltitudeBands } from "./ground-height";

const SAMPLE_COUNT = 20;

/** A route geometry's [lng, lat] vertices; none when it has no coordinate list. */
export function linePoints(geometry: Prisma.JsonValue): [number, number][] {
  const coords = (geometry as { coordinates?: number[][] } | null)?.coordinates ?? [];
  return coords
    .filter((c) => c.length >= 2 && c[0] !== undefined && c[1] !== undefined)
    .map((c) => [c[0]!, c[1]!]);
}

/**
 * Rates lines of one realm with one terrain reader. Null when there is no line to walk, the terrain can't be read or
 * the realm draws none: the caller says what stands in.
 */
export function routeDifficultyReader(db: PrismaClient, realmId: string) {
  const heightsAlong = groundHeightsReader(db, realmId);
  let bands: Promise<boolean> | undefined;
  return async (line: readonly [number, number][]): Promise<number | null> => {
    const samples = samplePolylinePoints([...line], SAMPLE_COUNT);
    if (samples.length < 2) return null;
    try {
      const heights = await heightsAlong(samples);
      const unread = heights.every((height) => height === null);
      if (unread && !(await (bands ??= hasAltitudeBands(db, realmId)))) return null;
      return normalizeTerrainDifficulty(heights.map((height) => height ?? 0));
    } catch {
      return null;
    }
  };
}

/**
 * Land routes rated by the ground under the geometry that is saved, like a drawn route; sea and air routes keep the
 * generator's values. Route types that share a line share one rating.
 */
export async function rateByGround(
  db: PrismaClient,
  realmId: string,
  countryId: string,
  routes: GeneratedRoute[]
) {
  const rate = routeDifficultyReader(db, realmId);
  const fallback = await getFallbackDifficulty(db, countryId);
  const lines = new Map<string, number>();
  const rated: (GeneratedRoute & { terrainDifficulty: number })[] = [];
  // One line at a time: without an elevation model each is 20 band queries
  for (const route of routes) {
    const { coordinates } = route.geometry;
    const line = coordinates.join(";");
    const terrainDifficulty =
      route.terrainDifficulty ?? lines.get(line) ?? (await rate(coordinates)) ?? fallback;
    if (route.terrainDifficulty === undefined) lines.set(line, terrainDifficulty);
    rated.push({ ...route, terrainDifficulty });
  }
  return rated;
}

/**
 * Compute accurate route length and terrain difficulty from GeoJSON LineString coordinates.
 * lengthKm uses the IxEarth-calibrated polylineLengthKm haversine.
 * terrainDifficulty is `routeDifficultyReader`'s, on the route's own realm only (another realm's terrain must not set
 * it). Falls back to countryGeoProfile.terrainRoughness where the terrain can't be read or the realm draws none.
 */
export async function computeRouteLengthAndDifficulty(
  db: PrismaClient | Prisma.TransactionClient,
  coords: number[][],
  countryId?: string
): Promise<{ lengthKm: number; terrainDifficulty: number }> {
  const points = linePoints({ coordinates: coords });

  const lengthKm = Math.round(polylineLengthKm(points) * 10) / 10;

  const realmId = countryId ? await countryRealmId(db, countryId) : DEFAULT_REALM_ID;
  const terrainDifficulty =
    (await routeDifficultyReader(db as PrismaClient, realmId)(points)) ??
    (await getFallbackDifficulty(db, countryId));

  return { lengthKm, terrainDifficulty };
}

/** The realm a country's transport belongs to; Ixnay when the country can't be read. */
export async function countryRealmId(
  db: PrismaClient | Prisma.TransactionClient,
  countryId: string
): Promise<string> {
  const country = await db.country.findUnique({
    where: { id: countryId },
    select: { realmId: true },
  });
  return country?.realmId ?? DEFAULT_REALM_ID;
}

async function getFallbackDifficulty(
  db: PrismaClient | Prisma.TransactionClient,
  countryId?: string
): Promise<number> {
  if (!countryId) return 0.2;
  try {
    const geoProfile = await db.countryGeoProfile.findUnique({
      where: { countryId },
      select: { terrainRoughness: true },
    });
    return geoProfile?.terrainRoughness ?? 0.2;
  } catch {
    return 0.2;
  }
}
