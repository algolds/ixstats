/**
 * The climate zones drawn on a realm's map, on the climate grid: which rule each pixel must meet. Read from the
 * `geometry` column (never `geom_postgis`, whose planar repair of a polygon across the antimeridian is wrong), and
 * only ever read. Server only.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Feature, GeoJsonProperties, Geometry } from "geojson";
import { wrapLng } from "~/lib/maps/border-editor";
import { parseRealmMapSettings, type ClimateKey } from "~/lib/maps/realm-map-settings";
import {
  CLIMATE_GRID,
  climatePixelAt,
  nearbyPixels,
  type DrawnZones,
} from "~/lib/worldgen/climate-grid";
import { zoneRuleOf, type ZoneRule } from "~/lib/worldgen/climate-rules";
import { NO_VALUE, outlinePoints, rasterizeValues } from "~/lib/worldgen/land-mask";

type ZonesDb = Pick<PrismaClient, "realm" | "mapLayer">;

const MAX_CACHED_REALMS = 8;
/** Past the database guard's 1000 rows without a `take`. */
const FEATURE_LIMIT = 50_000;
const cache = new Map<string, { key: string; zones: RealmZones }>();

export interface RealmZones extends DrawnZones {
  /**
   * Where no zone covers a pixel's centre but an outline runs through it (a coast, an islet), that zone, as in
   * `grid`. Apart from the grid, so that the climate run and the climate check read only what is drawn at a centre.
   */
  edges: ReadonlyMap<number, number>;
}

function drawZones(features: Feature<Geometry | null>[], key: ClimateKey | undefined): RealmZones {
  const rules: (ZoneRule | null)[] = [];
  const values = new Map<string, number>();
  /** 1 + the index of the feature's rule: null for a zone without one (highland), which is still drawn. */
  const valueOf = ({ properties }: Feature<Geometry | null>): number => {
    const rule = zoneRuleOf(key, properties);
    const name = rule ? `${rule.system}:${rule.code}` : "";
    let value = values.get(name);
    if (!value) values.set(name, (value = rules.push(rule)));
    return value;
  };
  const collection = { type: "FeatureCollection" as const, features };
  const grid = rasterizeValues(collection, CLIMATE_GRID.width, valueOf).map((value) =>
    value === NO_VALUE ? 0 : value
  );
  const edges = new Map<number, number>();
  for (const feature of features) {
    for (const [lng, lat] of outlinePoints(feature.geometry)) {
      const [x, y] = climatePixelAt(wrapLng(lng!), lat!);
      const pixel = y * CLIMATE_GRID.width + x;
      if (grid[pixel] === 0) edges.set(pixel, valueOf(feature));
    }
  }
  return { grid, rules, edges };
}

/**
 * The rule for a pixel known to hold land: the zone at its centre, else one drawn elsewhere in it, else the nearest
 * within two pixels. Null for a zone that has no rule, and with none near.
 */
export function landRule({ grid, rules, edges }: RealmZones, pixel: number): ZoneRule | null {
  const { width } = CLIMATE_GRID;
  for (const [x, y] of nearbyPixels(pixel % width, Math.floor(pixel / width))) {
    const at = y * width + x;
    const value = grid[at] || edges.get(at);
    if (value) return rules[value - 1]!;
  }
  return null;
}

/**
 * Cached by the realm's physical map version, which every write to a climate feature moves, and by its climate key,
 * which can change without a map write. Throws past the feature limit: part of a map would read wrong without
 * saying so.
 */
export async function realmDrawnZones(db: ZonesDb, realmId: string): Promise<RealmZones> {
  const realm = await db.realm.findUnique({
    where: { id: realmId },
    select: { settings: true, physicalVersion: true },
  });
  const { climateKey } = parseRealmMapSettings(realm?.settings as Prisma.JsonValue);
  const key = JSON.stringify([realm?.physicalVersion, climateKey]);
  const hit = cache.get(realmId);
  if (hit?.key === key) return hit.zones;

  const rows = await db.mapLayer.findMany({
    where: { realmId, layerType: "climate", isActive: true },
    select: { geometry: true, properties: true },
    // The order decides which feature paints a pixel two of them cover
    orderBy: { featureId: "asc" },
    take: FEATURE_LIMIT + 1,
  });
  if (rows.length > FEATURE_LIMIT) {
    throw new Error(`This realm's map has more than ${FEATURE_LIMIT} climate features.`);
  }
  const zones = drawZones(
    rows.map((row) => ({
      type: "Feature" as const,
      properties: row.properties as GeoJsonProperties,
      geometry: row.geometry as Geometry | null,
    })),
    climateKey
  );
  cache.delete(realmId);
  if (cache.size >= MAX_CACHED_REALMS) cache.delete(cache.keys().next().value!);
  cache.set(realmId, { key, zones });
  return zones;
}
