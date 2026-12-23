/**
 * The Terrain base map (raster layer `terrain`, kind `base`): natural land colour from the realm's `climate` layer,
 * warmed on high ground, bare rock and snow by height and latitude, transparent over the sea
 * (src/lib/maps/terrain-landcover.ts). Built by the pipeline's `relief` step from the same heights as the elevation
 * model, at half its width (colour needs less detail than relief; the GPU hillshade on top carries the detail).
 * Server only.
 */
import type { Feature, GeoJsonProperties, Geometry } from "geojson";
import type { Prisma, PrismaClient } from "@prisma/client";
import { climateZoneOf } from "~/lib/maps/climate-zones";
import { demLevels } from "~/lib/maps/dem";
import { resolveClimateFromColor, trewarthaCodeOf } from "~/lib/maps/geo-climate-codes";
import { sameRasterLayer, TERRAIN_LAYER_ID, withRasterLayer } from "~/lib/maps/raster-tiles";
import {
  parseRealmMapSettings,
  RealmMapSettingsSchema,
  RealmRasterLayerSchema,
  withRealmMapSettings,
  type ClimateKey,
  type RealmRasterLayer,
} from "~/lib/maps/realm-map-settings";
import { LANDCOVER_CLIMATES, landcoverPixels } from "~/lib/maps/terrain-landcover";
import type { HeightGrid } from "~/lib/worldgen/relief";
import { updateRealmSettings } from "~/server/modules/realms/realm-settings";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { buildRealmRaster, planRealmRaster, pruneRasterVersions } from "./realm-rasters.build";
import { rasterizeClasses } from "./realm-relief.bands";

const LAYER = { id: TERRAIN_LAYER_ID, label: "Terrain", kind: "base" } as const;
/** Up to z5 like the relief; lossy WebP keeps a 4096 px colour map small. */
const TILES = { maxZoom: 5, lossy: { quality: 88, alphaQuality: 90 } } as const;

type TerrainDb = Pick<PrismaClient, "realm" | "mapLayer" | "$queryRaw">;

export interface TerrainBasePlan {
  entry: RealmRasterLayer;
  image: Uint8Array;
  built: boolean;
  changed: boolean;
  previous: string | undefined;
}

/** "Tropical Wet (Ar)" → "Ar". */
const codeInName = (name: string | null): string | null =>
  name?.match(/\(([A-Za-z]+)\)$/)?.[1] ?? null;

/** The Trewartha code of a climate feature: through the realm's climate key, else its own id or fill colour. */
export function climateCodeOf(
  key: ClimateKey | undefined,
  properties: GeoJsonProperties
): string | null {
  if (key) {
    const zone = climateZoneOf(key, properties);
    return zone ? trewarthaCodeOf(zone.code) : null;
  }
  const id = properties?.climateId;
  const fromId = typeof id === "string" ? trewarthaCodeOf(id) : null;
  const fill = typeof properties?.fill === "string" ? properties.fill : null;
  return fromId ?? (fill ? codeInName(resolveClimateFromColor(fill)) : null);
}

/** A climate code's value in the land-cover climate grid (index + 1), or null. */
const climateValue = (code: string | null): number | null => {
  const index = code ? (LANDCOVER_CLIMATES as readonly string[]).indexOf(code) : -1;
  return index >= 0 ? index + 1 : null;
};

async function loadClimateFeatures(
  db: TerrainDb,
  realmId: string
): Promise<Feature<Geometry | null>[]> {
  const rows = await db.mapLayer.findMany({
    where: { realmId, layerType: "climate", isActive: true },
    select: { geometry: true, properties: true },
    orderBy: { featureId: "asc" },
    take: 50_000,
  });
  return rows.map((row): Feature<Geometry | null> => ({
    type: "Feature",
    properties: row.properties as GeoJsonProperties,
    geometry: row.geometry as Geometry | null,
  }));
}

/** The land-cover image (PNG) for heights on the DEM grid. */
async function terrainImage(
  db: TerrainDb,
  realmId: string,
  key: ClimateKey | undefined,
  demGrid: HeightGrid
): Promise<Uint8Array> {
  const heights = demLevels(demGrid)[1] ?? demGrid;
  const features = await loadClimateFeatures(db, realmId);
  const climate = await rasterizeClasses(
    features,
    (feature) => climateValue(climateCodeOf(key, feature.properties)),
    LANDCOVER_CLIMATES.length,
    heights.width,
    heights.height
  );
  const rgba = landcoverPixels(heights, climate);
  const sharp = (await import("sharp")).default;
  return sharp(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), {
    raw: { width: heights.width, height: heights.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

const rasterInput = (realmId: string, image: Uint8Array) => ({
  realmId,
  layerId: TERRAIN_LAYER_ID,
  kind: LAYER.kind,
  image,
  ...TILES,
});

/** What a build of the Terrain base map would make from heights on the DEM grid, without writing. */
export async function planRealmTerrainBase(
  db: TerrainDb,
  realmId: string,
  demGrid: HeightGrid
): Promise<TerrainBasePlan> {
  const realm = await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } });
  if (!realm) throw new Error("Realm not found");
  const settings = parseRealmMapSettings(realm.settings as Prisma.JsonValue);
  const image = await terrainImage(db, realmId, settings.climateKey, demGrid);
  const plan = await planRealmRaster(rasterInput(realmId, image));
  const entry = RealmRasterLayerSchema.parse({
    ...LAYER,
    version: plan.version,
    maxZoom: plan.maxZoom,
  });
  const current = (settings.rasterLayers ?? []).find((l) => l.id === TERRAIN_LAYER_ID);
  return {
    entry,
    image,
    built: plan.built,
    changed: !plan.built || !sameRasterLayer(current, entry),
    previous: current?.version,
  };
}

/** Build the planned Terrain base map (an existing version is kept), record it and tell the map it changed. */
export async function applyRealmTerrainBase(
  db: TerrainDb,
  realmId: string,
  plan: TerrainBasePlan
): Promise<{ tiles: number }> {
  if (!plan.changed) return { tiles: 0 };
  const result = await buildRealmRaster(rasterInput(realmId, plan.image));
  await updateRealmSettings(db, realmId, (settings) => {
    const layers = withRasterLayer(parseRealmMapSettings(settings).rasterLayers ?? [], plan.entry);
    return withRealmMapSettings(settings, {
      rasterLayers: RealmMapSettingsSchema.shape.rasterLayers.parse(layers),
    });
  });
  await pruneRasterVersions(realmId, TERRAIN_LAYER_ID, [
    plan.entry.version,
    plan.previous ?? plan.entry.version,
  ]);
  await invalidateRealmMap(db, realmId, { physical: false });
  return { tiles: result.tiles };
}
