/**
 * A realm's climate run: twelve months of temperature and rain for its land, worked out from its heights, stored in
 * one file and recorded in `settings.map.climate`. It reads the map's layers and writes none of them; the months of a
 * point or a country are read back from the file and bent to the zones drawn there, and the places where that
 * bend is large are listed for the map editor. Server only.
 */
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Geometry, Position } from "geojson";
import type { ClimateReading } from "~/lib/maps/climate-readout";
import { DEM_LAYER_ID } from "~/lib/maps/dem";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";
import {
  parseRealmMapSettings,
  withRealmMapSettings,
  type RealmMapSettings,
} from "~/lib/maps/realm-map-settings";
import { fitMonths } from "~/lib/worldgen/climate-fit";
import {
  buildClimateGrid,
  CLIMATE_GRID,
  CLIMATE_SEA,
  climatePixelAt,
  nearbyPixels,
  type ClimateGrid,
} from "~/lib/worldgen/climate-grid";
import { findMisfits, type ClimateMisfit } from "~/lib/worldgen/climate-misfits";
import type { ZoneRule } from "~/lib/worldgen/climate-rules";
import {
  filledPolygons,
  markPolygons,
  rasterizeLandMask,
  rasterizeValues,
  sampleLandMask,
  type LandMask,
} from "~/lib/worldgen/land-mask";
import type { HeightGrid } from "~/lib/worldgen/relief";
import type { ClimateSettings } from "~/lib/worldgen/v2/climate-months";
import { CLIMATE_CONSTANTS } from "~/lib/worldgen/v2/config";
import { updateRealmSettings } from "~/server/modules/realms/realm-settings";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { loadMeasuredLayers } from "./realm-calibration";
import {
  pruneClimateFiles,
  readClimateFile,
  readClimatePixel,
  saveClimateFile,
} from "./realm-climate-store";
import { landRule, realmDrawnZones } from "./realm-climate-zones";
import { readDemGrid } from "./realm-dem";

/** Bump when the model or the file's layout changes, so every realm gets a new version. */
const CLIMATE_REVISION = "climate-1";

/** 0.09° a pixel, so that the mask follows the outline of an island about 10 km across. */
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
  const drawn = [background, political, altitudes].flatMap((layer) => layer?.features ?? []);
  const land = { type: "FeatureCollection" as const, features: drawn };
  const mask = rasterizeLandMask({ background: land }, LAND_MASK_WIDTH);
  markPolygons(mask, land);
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
    stored: recorded.climate,
  });
  const version = createHash("sha256")
    .update(CLIMATE_REVISION)
    .update(new Uint8Array(grid.buffer, grid.byteOffset, grid.byteLength))
    .digest("hex")
    .slice(0, 16);
  const previous = recorded.climate?.version;
  // A file that can't be read just now is written again, as a lost one is
  const changed =
    previous !== version || !(await readClimatePixel(realmId, version, 0, 0).catch(() => null));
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

/** Where a pixel's values start in the grid. */
const valuesAt = (pixel: number): number => pixel * CLIMATE_GRID.values;
const isLand = (grid: ClimateGrid, pixel: number): boolean =>
  grid[valuesAt(pixel) + 24] !== CLIMATE_SEA;

/**
 * The land pixels a country is read from: those whose centre lies in its shape, else one: the nearest land within two
 * pixels of its centroid, or, for a centroid at sea, of a point of its parts, the largest first. None without any.
 */
function countryPixels(grid: ClimateGrid, geometry: Geometry, centroid: Position): number[] {
  const { width } = CLIMATE_GRID;
  const shape = { type: "Feature" as const, properties: {}, geometry };
  const inside = rasterizeValues({ type: "FeatureCollection", features: [shape] }, width, () => 1);
  const own: number[] = [];
  inside.forEach((value, pixel) => {
    if (value === 1 && isLand(grid, pixel)) own.push(pixel);
  });
  if (own.length > 0) return own;
  const parts = filledPolygons(geometry).sort((a, b) => b.area - a.area);
  for (const [lng, lat] of [centroid, ...parts.map((part) => part.point)]) {
    const near = nearbyPixels(...climatePixelAt(lng!, lat!))
      .map(([x, y]) => y * width + x)
      .find((pixel) => isLand(grid, pixel));
    if (near !== undefined) return [near];
  }
  return [];
}

/** The climate files already reported as unreadable, one warning each. */
const lostFiles = new Set<string>();

/**
 * A country's mean temperature and yearly rain from the realm's stored months, each land pixel bent to the zone drawn
 * there (`landRule`) and weighted by its area (the cosine of its latitude). No height correction: a pixel's months are
 * at the height of its centre, which is 0 m for a steep islet whose pixel has its centre at sea. Null without a climate
 * run, without land to read, and while the recorded file is missing or damaged (it stays so until a climate run, which
 * clears the caches). Throws when the database or the file cannot be read, so that the caller does not keep an answer
 * without a climate.
 */
export async function countryClimate(
  db: Pick<PrismaClient, "realm" | "mapLayer">,
  realmId: string,
  settings: RealmMapSettings,
  geometry: Geometry,
  centroid: [number, number]
): Promise<{ meanTemperature: number; annualRain: number } | null> {
  const version = settings.climate?.version;
  if (!version) return null;
  const grid = await readClimateFile(realmId, version);
  if (!grid) {
    const file = `${realmId}/${version}`;
    if (!lostFiles.has(file))
      console.warn(`[realm-climate] missing or damaged climate file ${file}`);
    lostFiles.add(file);
    return null;
  }
  const pixels = countryPixels(grid, geometry, centroid);
  if (pixels.length === 0) return null;
  const zones = await realmDrawnZones(db, realmId);
  const { width, height } = CLIMATE_GRID;
  let weights = 0;
  let temperature = 0;
  let rain = 0;
  for (const pixel of pixels) {
    const lat = 90 - ((Math.floor(pixel / width) + 0.5) * 180) / height;
    const from = valuesAt(pixel);
    const fitted = fitMonths(
      landRule(zones, pixel),
      Array.from(grid.subarray(from, from + 12), (tenths) => tenths / 10),
      grid.subarray(from + 12, from + 24),
      lat < 0
    );
    const weight = Math.cos((lat * Math.PI) / 180);
    weights += weight;
    temperature += (weight * sum(fitted.temps)) / 12;
    rain += weight * sum(fitted.rains);
  }
  // + 0: a mean just below zero rounds to -0, which the card would print
  return {
    meanTemperature: Math.round(temperature / weights) + 0,
    annualRain: toTens(rain / weights),
  };
}

/** The most places the editor's list shows. */
const MISFIT_LIMIT = 50;
const MISFIT_REALMS = 8;

interface ClimateMisfits {
  /** Every place found, not only those listed */
  total: number;
  places: ClimateMisfit[];
}

const misfitCache = new Map<string, { key: string; found: ClimateMisfits }>();

/**
 * Where the realm's drawn zones look unlikely beside its stored months, the largest places first. Worked out when
 * asked for, and kept until the climate version, the physical map's version, the climate key or the planet's radius
 * moves: a new climate run or an edited zone. Empty without a climate run, and whenever a read fails.
 */
export async function climateMisfits(db: ClimateDb, realmId: string): Promise<ClimateMisfits> {
  const none = { total: 0, places: [] };
  try {
    const realm = await db.realm.findUnique({
      where: { id: realmId },
      select: { settings: true, physicalVersion: true },
    });
    const settings = parseRealmMapSettings(realm?.settings as Prisma.JsonValue);
    const version = settings.climate?.version;
    if (!version) return none;
    const radiusKm = settings.radiusKm ?? EARTH_RADIUS_KM;
    const key = JSON.stringify([version, realm?.physicalVersion, settings.climateKey, radiusKm]);
    const hit = misfitCache.get(realmId);
    if (hit?.key === key) return hit.found;

    const grid = await readClimateFile(realmId, version);
    if (!grid) return none;
    const all = findMisfits(grid, await realmDrawnZones(db, realmId), radiusKm);
    const found = { total: all.length, places: all.slice(0, MISFIT_LIMIT) };
    misfitCache.delete(realmId);
    if (misfitCache.size >= MISFIT_REALMS) misfitCache.delete(misfitCache.keys().next().value!);
    misfitCache.set(realmId, { key, found });
    return found;
  } catch (error) {
    console.warn(`[realm-climate] no climate check for realm ${realmId}:`, error);
    return none;
  }
}
