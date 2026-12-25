/**
 * The climate zones drawn on a realm's map, on the climate grid: which rule each pixel must meet. Read from the
 * `geometry` column (never `geom_postgis`, whose planar repair of a polygon across the antimeridian is wrong), and
 * only ever read. Server only.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Feature, GeoJsonProperties, Geometry } from "geojson";
import { parseRealmMapSettings, type ClimateKey } from "~/lib/maps/realm-map-settings";
import { CLIMATE_GRID, type DrawnZones } from "~/lib/worldgen/climate-grid";
import { zoneRuleOf, type ZoneRule } from "~/lib/worldgen/climate-rules";
import { NO_VALUE, rasterizeValues } from "~/lib/worldgen/land-mask";

type ZonesDb = Pick<PrismaClient, "realm" | "mapLayer">;

const MAX_CACHED_REALMS = 8;
/** Past the database guard's 1000 rows without a `take`. */
const FEATURE_LIMIT = 50_000;
const cache = new Map<string, { key: string; zones: DrawnZones }>();

function drawZones(features: Feature<Geometry | null>[], key: ClimateKey | undefined): DrawnZones {
  const rules: (ZoneRule | null)[] = [];
  const values = new Map<string, number>();
  /** 1 + the index of the feature's rule; a zone with no rule covers what lies under it too. */
  const valueOf = ({ properties }: Feature<Geometry | null>): number => {
    const rule = zoneRuleOf(key, properties);
    if (!rule) return 0;
    const name = `${rule.system}:${rule.code}`;
    let value = values.get(name);
    if (!value) values.set(name, (value = rules.push(rule)));
    return value;
  };
  const collection = { type: "FeatureCollection" as const, features };
  const grid = rasterizeValues(collection, CLIMATE_GRID.width, valueOf).map((value) =>
    value === NO_VALUE ? 0 : value
  );
  return { grid, rules };
}

/**
 * Cached by the realm's physical map version, which every write to a climate feature moves, and by its climate key,
 * which can change without a map write. Throws past the feature limit: part of a map would read wrong without
 * saying so.
 */
export async function realmDrawnZones(db: ZonesDb, realmId: string): Promise<DrawnZones> {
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
