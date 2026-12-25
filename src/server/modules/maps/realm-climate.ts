/**
 * A realm's climate run: twelve months of temperature and rain for its land, worked out from its heights, stored in
 * one file and recorded in `settings.map.climate`. It reads the map's layers and writes none of them; a point's
 * months are read back from the file and bent to the zone drawn there. Server only.
 */
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { ClimateReading } from "~/lib/maps/climate-readout";
import { DEM_LAYER_ID } from "~/lib/maps/dem";
import {
  parseRealmMapSettings,
  withRealmMapSettings,
  type RealmMapSettings,
} from "~/lib/maps/realm-map-settings";
import { fitMonths } from "~/lib/worldgen/climate-fit";
import {
  buildClimateGrid,
  CLIMATE_SEA,
  climatePixelAt,
  nearbyPixels,
  type ClimateGrid,
} from "~/lib/worldgen/climate-grid";
import type { ZoneRule } from "~/lib/worldgen/climate-rules";
import { rasterizeLandMask, sampleLandMask, type LandMask } from "~/lib/worldgen/land-mask";
import type { HeightGrid } from "~/lib/worldgen/relief";
import type { ClimateSettings } from "~/lib/worldgen/v2/climate-months";
import { CLIMATE_CONSTANTS } from "~/lib/worldgen/v2/config";
import { updateRealmSettings } from "~/server/modules/realms/realm-settings";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { loadMeasuredLayers } from "./realm-calibration";
import { pruneClimateFiles, readClimatePixel, saveClimateFile } from "./realm-climate-store";
import { realmDrawnZones } from "./realm-climate-zones";
import { readDemGrid } from "./realm-dem";

/** Bump when the model or the file's layout changes, so every realm gets a new version. */
const CLIMATE_REVISION = "climate-1";

/** 0.09° a pixel, so that drawn islands of about 10 km are on the mask. */
const LAND_MASK_WIDTH = 4096;

type ClimateDb = Pick<PrismaClient, "realm" | "mapLayer" | "$queryRaw">;

export interface ClimatePlan {
  version: string;
  settings: ClimateSettings;
  grid: ClimateGrid;
  changed: boolean;
  previous?: string;
}

/** The realm's land at 4096 × 2048: its background and political shapes and every altitude band; null without any. */
async function realmLand(db: ClimateDb, realmId: string): Promise<LandMask | null> {
  const loaded = await loadMeasuredLayers(db, realmId);
  if ("reason" in loaded) {
    if (loaded.empty) return null;
    throw new Error(loaded.reason);
  }
  const { background, political, altitudes } = loaded.layers;
  const mask = rasterizeLandMask(
    {
      background: {
        type: "FeatureCollection",
        features: [...(background?.features ?? []), ...(altitudes?.features ?? [])],
      },
      political,
    },
    LAND_MASK_WIDTH
  );
  return mask.land.includes(1) ? mask : null;
}

/** The recorded elevation model's heights; null when the realm has none. */
async function realmHeights(
  realmId: string,
  { rasterLayers }: RealmMapSettings
): Promise<HeightGrid | null> {
  const dem = rasterLayers?.find((layer) => layer.id === DEM_LAYER_ID);
  if (!dem) return null;
  const heights = await readDemGrid(realmId, dem);
  if (!heights) throw new Error("The realm's elevation model could not be read");
  return heights;
}

/** What a run would make, without writing: null when the realm has no land. */
export async function planRealmClimate(
  db: ClimateDb,
  realmId: string
): Promise<ClimatePlan | null> {
  const realm = await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } });
  if (!realm) throw new Error("Realm not found");
  const mask = await realmLand(db, realmId);
  if (!mask) return null;
  const recorded = parseRealmMapSettings(realm.settings as Prisma.JsonValue);
  const { grid, settings } = buildClimateGrid({
    heights: await realmHeights(realmId, recorded),
    land: (lng, lat) => sampleLandMask(mask, lng, lat).land,
    zones: await realmDrawnZones(db, realmId),
  });
  const version = createHash("sha256")
    .update(CLIMATE_REVISION)
    .update(new Uint8Array(grid.buffer, grid.byteOffset, grid.byteLength))
    .digest("hex")
    .slice(0, 16);
  const previous = recorded.climate?.version;
  const changed = previous !== version || !(await readClimatePixel(realmId, version, 0, 0));
  return { version, settings, grid, changed, previous };
}

/**
 * Save the planned grid, record it, drop older versions and tell the map it changed. The caller must hold the realm's
 * `map-import:<realmId>` lease from before the plan: two runs at once could each prune the file the other recorded.
 */
export async function applyRealmClimate(
  db: ClimateDb,
  realmId: string,
  plan: ClimatePlan
): Promise<void> {
  if (!plan.changed) return;
  const { version, settings, previous = version } = plan;
  await saveClimateFile(realmId, version, plan.grid);
  await updateRealmSettings(db, realmId, (stored) =>
    withRealmMapSettings(stored, { climate: { version, ...settings } })
  );
  await pruneClimateFiles(realmId, [version, previous]);
  await invalidateRealmMap(db, realmId, { physical: false });
}

export type { ClimateReading };

/** The pixel's own values, or those of the nearest land within two of a sea pixel; null when there is neither. */
async function landPixelAt(
  realmId: string,
  version: string,
  lng: number,
  lat: number
): Promise<Int16Array | null> {
  for (const [x, y] of nearbyPixels(...climatePixelAt(lng, lat))) {
    const pixel = await readClimatePixel(realmId, version, x, y);
    if (!pixel) return null;
    if (pixel[24] !== CLIMATE_SEA) return pixel;
  }
  return null;
}

const sum = (months: Float64Array): number => months.reduce((all, value) => all + value, 0);
const toTens = (millimetres: number): number => Math.round(millimetres / 10) * 10;

/**
 * A point's year from the realm's stored months: moved to the point's height, bent to the zone drawn there, then
 * rounded. Null with no land near, without a climate run and when the file is missing or damaged.
 */
export async function realmClimateAt(
  realmId: string,
  settings: RealmMapSettings,
  lng: number,
  lat: number,
  rule: ZoneRule | null,
  heightMetres: number | null
): Promise<ClimateReading | null> {
  const version = settings.climate?.version;
  if (!version) return null;
  const pixel = await landPixelAt(realmId, version, lng, lat);
  if (!pixel) return null;
  const drop = heightMetres === null ? 0 : pixel[24]! - Math.max(0, heightMetres);
  const warmer = (drop / 1000) * CLIMATE_CONSTANTS.lapseRatePerKm;
  const { temps, rains } = fitMonths(
    rule,
    Array.from(pixel.subarray(0, 12), (tenths) => tenths / 10 + warmer),
    pixel.subarray(12, 24),
    lat < 0
  );
  return {
    temps: Array.from(temps, (value) => Math.round(value)),
    rains: Array.from(rains, toTens),
    meanTemperature: Math.round(sum(temps) / 12),
    annualRain: toTens(sum(rains)),
  };
}
