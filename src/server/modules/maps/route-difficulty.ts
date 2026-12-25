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
import { parseRealmMapSettings } from "~/lib/maps/realm-map-settings";
import { groundHeightsReader, hasAltitudeBands } from "./ground-height";
import { realmDemReader, type DemReader } from "./realm-dem";
import { mapRasterDir, rasterVersionDir, rasterVersionExists } from "./realm-rasters.storage";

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
 * the realm draws none: the caller says what stands in. With a `required` model (`recordedHeightSource`) a line it
 * can't answer for is null too, never rated by the bands.
 */
export function routeDifficultyReader(db: PrismaClient, realmId: string, required?: DemReader) {
  const heightsAlong = groundHeightsReader(db, realmId, required);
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
 * Where a realm's heights come from, for a run that rewrites stored routes: the elevation model its settings record,
 * else the altitude bands. Throws when the settings can't be read or the model's files aren't there, so that a wrong
 * `MAP_RASTER_DIR` never rates a realm from the wrong source.
 */
export async function recordedHeightSource(
  db: PrismaClient,
  realmId: string
): Promise<{ label: string; model?: DemReader }> {
  const realm = await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } });
  if (!realm) throw new Error(`Realm ${realmId} not found: its settings can't be read`);
  const recorded = (realm.settings as { map?: { rasterLayers?: Prisma.JsonValue } } | null)?.map
    ?.rasterLayers;
  const layers = parseRealmMapSettings(realm.settings).rasterLayers;
  if (recorded !== undefined && !layers) {
    throw new Error(`Realm ${realmId}: the raster layers in its settings can't be read`);
  }
  const dem = layers?.find((l) => l.kind === "dem");
  if (!dem) return { label: "altitude bands" };
  const dir = rasterVersionDir(realmId, dem.id, dem.version);
  if (!dir || !(await rasterVersionExists(dir))) {
    throw new Error(
      `Realm ${realmId} records elevation model ${dem.version}, but it is not under MAP_RASTER_DIR ` +
        `(${mapRasterDir()}). Set MAP_RASTER_DIR to the folder the web process uses.`
    );
  }
  return {
    label: `elevation model ${dem.version}`,
    model: await realmDemReader(db, realmId, realm.settings),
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
