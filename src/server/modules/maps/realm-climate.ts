/**
 * A realm's climate run: twelve months of temperature and rain for its land, worked out from its heights, stored in
 * one file and recorded in `settings.map.climate`. It reads the map's layers and writes none of them. Server only.
 */
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { DEM_LAYER_ID } from "~/lib/maps/dem";
import {
  parseRealmMapSettings,
  withRealmMapSettings,
  type RealmMapSettings,
} from "~/lib/maps/realm-map-settings";
import { buildClimateGrid, type ClimateGrid } from "~/lib/worldgen/climate-grid";
import { rasterizeLandMask, sampleLandMask, type LandMask } from "~/lib/worldgen/land-mask";
import type { HeightGrid } from "~/lib/worldgen/relief";
import type { ClimateSettings } from "~/lib/worldgen/v2/climate-months";
import { updateRealmSettings } from "~/server/modules/realms/realm-settings";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { loadMeasuredLayers } from "./realm-calibration";
import { pruneClimateFiles, readClimatePixel, saveClimateFile } from "./realm-climate-store";
import { realmDrawnZones } from "./realm-climate-zones";
import { readDemGrid } from "./realm-dem";

/** Bump when the model or the file's layout changes, so every realm gets a new version. */
const CLIMATE_REVISION = "climate-1";

type ClimateDb = Pick<PrismaClient, "realm" | "mapLayer" | "$queryRaw">;

export interface ClimatePlan {
  version: string;
  settings: ClimateSettings;
  grid: ClimateGrid;
  changed: boolean;
  previous?: string;
}

/** The realm's land at 1024 × 512: its background and political shapes and every altitude band; null without any. */
async function realmLand(db: ClimateDb, realmId: string): Promise<LandMask | null> {
  const loaded = await loadMeasuredLayers(db, realmId);
  if ("reason" in loaded) {
    if (loaded.empty) return null;
    throw new Error(loaded.reason);
  }
  const { background, political, altitudes } = loaded.layers;
  const mask = rasterizeLandMask({
    background: {
      type: "FeatureCollection",
      features: [...(background?.features ?? []), ...(altitudes?.features ?? [])],
    },
    political,
  });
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
