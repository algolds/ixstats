/**
 * A realm's elevation model: the raster layer `dem` (kind `dem`), Terrarium-encoded heights as lossless WebP tiles
 * z0 to 5, Web Mercator and flat (src/lib/maps/dem.ts), recorded in `settings.map.rasterLayers`. The viewer reads it with a `raster-dem`
 * source for its hillshade, colour relief and 3D terrain.
 *
 * Heights come from the same sources as the relief (realm-relief.ts): a generated world's cells (ocean depths
 * kept) or the realm's stored altitude bands (interpolated between band limits, a sea floor from the distance to
 * land), on an 8192×4096 grid with the same detail. The version is a hash of the heights, so a world that has not
 * changed is never built again. Server only.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Feature, Geometry } from "geojson";
import {
  decodeTerrarium,
  DEM_GRID_WIDTH,
  DEM_LAYER_ID,
  DEM_MAX_ZOOM,
  demLevels,
  demPixelAt,
  demTile,
} from "~/lib/maps/dem";
import { RASTER_TILE_SIZE, sameRasterLayer, withRasterLayer } from "~/lib/maps/raster-tiles";
import {
  parseRealmMapSettings,
  RealmMapSettingsSchema,
  RealmRasterLayerSchema,
  withRealmMapSettings,
  type RealmRasterLayer,
} from "~/lib/maps/realm-map-settings";
import {
  addDetail,
  addSeaFloor,
  heightsFromBands,
  scalarsFromCells,
  type HeightGrid,
} from "~/lib/worldgen/relief";
import { synthesizeTerrain, type RiverLine, type SynthesisInput } from "~/lib/worldgen/terrain";
import { updateRealmSettings } from "~/server/modules/realms/realm-settings";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { pruneRasterVersions, runBounded, TILE_ENCODE_CONCURRENCY } from "./realm-rasters.build";
import {
  flatRasterTileFile,
  rasterTileFile,
  rasterVersionDir,
  rasterVersionExists,
  readRasterFile,
} from "./realm-rasters.storage";
import {
  loadAltitudeBands,
  rasterizeBands,
  rasterizeClasses,
  type BandsGrid,
} from "./realm-relief.bands";
import type { ReliefSource } from "./realm-relief";
import {
  bandsFingerprint,
  hasSynthesizedTerrain,
  loadSynthesizedTerrain,
} from "./realm-terrain-store";

/** Bump when the heights or tiles this code makes change, so every realm gets a new version on rebuild. */
const DEM_REVISION = "dem-4";
const LAYER = { id: DEM_LAYER_ID, label: "Elevation", kind: "dem" } as const;

/** Runtime Phase 3 constrained synthesis cap (keeps peak RAM well under the 1,280 MB Node heap cap). */
const RUNTIME_EROSION_COARSE_WIDTH = 1024;
const RUNTIME_EROSION_FINE_WIDTH = 2048;
const RUNTIME_EROSION_COARSE_ITERATIONS = 24;
const RUNTIME_EROSION_FINE_ITERATIONS = 4;

type DemDb = Pick<PrismaClient, "realm" | "mapLayer" | "$queryRaw">;

export interface RuntimeSynthesisMetrics {
  width: number;
  elapsedMs: number;
  bandMatch: number;
  pitsOutsideOutlets: number;
  riverInValley: number | null;
}

export interface BandHeightsOptions {
  /** Rivers to carve as valley constraints during runtime synthesis. */
  rivers?: readonly RiverLine[];
  /** Lake polygons treated as flat base-level outlets during runtime synthesis. */
  lakes?: ReadonlyArray<Feature<Geometry | null>>;
  /** Run Phase 3 constrained synthesis when no matching offline 8192px grid exists (default true). */
  runtimeSynthesis?: boolean;
  /** Optional callback receiving runtime synthesis timing & quality metrics. */
  onSynthesized?: (metrics: RuntimeSynthesisMetrics) => void;
}

export interface DemPlan {
  entry: RealmRasterLayer;
  grid: HeightGrid;
  /** The tiles of this version are on disk already. */
  built: boolean;
  /** Building or recording is needed. */
  changed: boolean;
  previous: string | undefined;
  /** Populated when runtime Phase 3 constrained synthesis built the grid. */
  synthesis?: RuntimeSynthesisMetrics;
}

export type DemEntry = RealmRasterLayer & { built: boolean; tiles: number };

/** The band ramp with its detail: heights interpolated between band limits, never past a band's headroom. */
function bandRamp(bands: BandsGrid, width: number): HeightGrid {
  const grid = heightsFromBands(bands.zoneGrid, width, width / 2, bands.zones);
  addDetail(grid, 1, bands);
  return grid;
}

/** The realm's stored synthesized grid for these bands, or null when there is none or the file is damaged. */
async function usableTerrain(
  realmId: string,
  features: readonly Feature<Geometry | null>[],
  width: number
): Promise<HeightGrid | null> {
  try {
    // The fingerprint draws every band again: only worth it when the realm has a grid at all
    if (!(await hasSynthesizedTerrain(realmId))) return null;
    const stored = await loadSynthesizedTerrain(realmId, bandsFingerprint(features));
    if (!stored) return null;
    if (stored.width === width && stored.height === width / 2) return stored;
    console.warn(
      `Synthesized terrain of realm ${realmId} is ${stored.width}×${stored.height}, the DEM grid is ${width}×${width / 2}: using the band ramp`
    );
    return null;
  } catch (error) {
    // A damaged file must not stop the realm's DEM from building: the ramp stands in until it is uploaded again
    console.error(
      `Synthesized terrain of realm ${realmId} is unusable, using the band ramp: ${error instanceof Error ? error.message : String(error)}`
    );
    return null;
  }
}

function riverLinesFromFeatures(
  features: ReadonlyArray<Feature<Geometry | null> & { id: string }>
): RiverLine[] {
  const lines: RiverLine[] = [];
  for (const { id, geometry } of features) {
    if (geometry?.type === "LineString") {
      lines.push({ id, coordinates: geometry.coordinates.map(([lng, lat]) => [lng!, lat!]) });
    } else if (geometry?.type === "MultiLineString") {
      for (const part of geometry.coordinates) {
        lines.push({ id, coordinates: part.map(([lng, lat]) => [lng!, lat!]) });
      }
    }
  }
  return lines;
}

async function lakeMaskAt(
  lakes: ReadonlyArray<Feature<Geometry | null>>,
  width: number
): Promise<Uint8Array> {
  if (lakes.length === 0) return new Uint8Array((width * width) / 2);
  return rasterizeClasses(lakes, () => 1, 1, width, width / 2);
}

async function loadHydrologyConstraints(
  db: DemDb,
  realmId: string
): Promise<{ rivers: RiverLine[]; lakes: Feature<Geometry | null>[] }> {
  if (typeof db.mapLayer?.findMany !== "function") return { rivers: [], lakes: [] };
  const [riverRows, lakeRows] = await Promise.all([
    db.mapLayer.findMany({
      where: { realmId, layerType: "rivers", isActive: true },
      select: { id: true, geometry: true },
      orderBy: { featureId: "asc" },
      take: 50_000,
    }),
    db.mapLayer.findMany({
      where: { realmId, layerType: "lakes", isActive: true },
      select: { id: true, geometry: true },
      orderBy: { featureId: "asc" },
      take: 50_000,
    }),
  ]);
  const rivers = riverLinesFromFeatures(
    riverRows.map((row) => ({
      type: "Feature" as const,
      id: row.id,
      properties: {},
      geometry: row.geometry as Geometry | null,
    }))
  );
  const lakes: Feature<Geometry | null>[] = lakeRows.map((row) => ({
    type: "Feature" as const,
    id: row.id,
    properties: {},
    geometry: row.geometry as Geometry | null,
  }));
  return { rivers, lakes };
}

/**
 * Runs Phase 3 constrained terrain synthesis at up to 2048px width (coarse 1024 / fine 2048) using the realm's
 * altitude bands, rivers, and lakes. Returns null on error or when `SKIP_RUNTIME_EROSION=true` so callers fall back
 * cleanly to the chamfer band ramp.
 */
async function synthesizeRuntimeBands(
  realmId: string,
  features: readonly Feature<Geometry | null>[],
  width: number,
  options: BandHeightsOptions
): Promise<{ grid: HeightGrid; metrics: RuntimeSynthesisMetrics } | null> {
  if (process.env.SKIP_RUNTIME_EROSION === "true" || options.runtimeSynthesis === false) {
    return null;
  }
  const fineWidth = Math.min(RUNTIME_EROSION_FINE_WIDTH, width);
  const coarseWidth = Math.min(RUNTIME_EROSION_COARSE_WIDTH, Math.max(256, fineWidth / 2));
  if (fineWidth < 256 || coarseWidth >= fineWidth) return null;

  try {
    const started = performance.now();
    const lakeFeatures = options.lakes ?? [];
    const [coarseBands, fineBands, coarseLakes, fineLakes] = await Promise.all([
      rasterizeBands(features, coarseWidth, coarseWidth / 2),
      rasterizeBands(features, fineWidth, fineWidth / 2),
      lakeMaskAt(lakeFeatures, coarseWidth),
      lakeMaskAt(lakeFeatures, fineWidth),
    ]);
    if (!coarseBands || !fineBands) return null;
    const bandsMap = new Map<number, BandsGrid>([
      [coarseWidth, coarseBands],
      [fineWidth, fineBands],
    ]);
    const lakesMap = new Map<number, Uint8Array>([
      [coarseWidth, coarseLakes],
      [fineWidth, fineLakes],
    ]);
    const input: SynthesisInput = {
      bandsAt: (w) => {
        const b = bandsMap.get(w);
        if (!b) throw new Error(`Missing rasterized bands at width ${w}`);
        return b;
      },
      lakes: (w) => lakesMap.get(w) ?? new Uint8Array((w * w) / 2),
      rivers: options.rivers ?? [],
      seed: 1,
    };
    const result = synthesizeTerrain(input, {
      coarseWidth,
      fineWidth,
      coarseIterations: RUNTIME_EROSION_COARSE_ITERATIONS,
      fineIterations: RUNTIME_EROSION_FINE_ITERATIONS,
    });
    // Keep synthesized heights strictly within each pixel's elevation band limits (eliminates tiny pit-fill epsilon overshoots).
    const { zoneGrid, zones } = fineBands;
    const { metres } = result.grid;
    for (let i = 0; i < zoneGrid.length; i++) {
      const z = zoneGrid[i]!;
      if (z === 0) continue;
      const lim = zones[z - 1];
      if (!lim) continue;
      if (metres[i]! < lim.min) metres[i] = lim.min;
      else if (metres[i]! > lim.max) metres[i] = lim.max;
    }
    addSeaFloor(result.grid, fineBands.zoneGrid);
    const metrics: RuntimeSynthesisMetrics = {
      width: fineWidth,
      elapsedMs: Math.round(performance.now() - started),
      bandMatch: result.quality.bandMatch,
      pitsOutsideOutlets: result.quality.pitsOutsideOutlets,
      riverInValley: result.quality.riverInValley,
    };
    options.onSynthesized?.(metrics);
    return { grid: result.grid, metrics };
  } catch (error) {
    console.error(
      `Runtime terrain synthesis failed for realm ${realmId}, falling back to band ramp: ${error instanceof Error ? error.message : String(error)}`
    );
    return null;
  }
}

/**
 * Heights from a realm's altitude bands: prefers a matching pre-synthesized offline grid (e.g. 8192px for canon
 * realms), then runs 2048px Phase 3 constrained synthesis, falling back to the chamfer band ramp on error or when
 * `SKIP_RUNTIME_EROSION=true`. Null when the features hold no bands.
 */
export async function bandHeights(
  realmId: string,
  features: readonly Feature<Geometry | null>[],
  width: number,
  options: BandHeightsOptions = {}
): Promise<HeightGrid | null> {
  const stored = await usableTerrain(realmId, features, width);
  if (stored) {
    const bands = await rasterizeBands(features, width, width / 2);
    if (!bands) return null;
    addSeaFloor(stored, bands.zoneGrid);
    return stored;
  }

  const synthesized = await synthesizeRuntimeBands(realmId, features, width, options);
  if (synthesized) return synthesized.grid;

  const bands = await rasterizeBands(features, width, width / 2);
  if (!bands) return null;
  const grid = bandRamp(bands, width);
  addSeaFloor(grid, bands.zoneGrid);
  return grid;
}

/** The realm's heights on the DEM grid, or null when the source holds none (no altitude bands). */
export async function demGrid(
  db: DemDb,
  realmId: string,
  source: ReliefSource,
  onSynthesized?: (metrics: RuntimeSynthesisMetrics) => void
): Promise<HeightGrid | null> {
  if ("cells" in source) {
    const grid = scalarsFromCells(source.cells, DEM_GRID_WIDTH);
    addDetail(grid, 1);
    return grid;
  }
  const features = "features" in source ? source.features : await loadAltitudeBands(db, realmId);
  if (features.length === 0) return null;
  // Prefer matching pre-synthesized offline 8192px grid BEFORE querying rivers/lakes from PostgreSQL.
  const stored = await usableTerrain(realmId, features, DEM_GRID_WIDTH);
  if (stored) {
    const bands = await rasterizeBands(features, DEM_GRID_WIDTH, DEM_GRID_WIDTH / 2);
    if (!bands) return null;
    addSeaFloor(stored, bands.zoneGrid);
    return stored;
  }
  const hydrology = await loadHydrologyConstraints(db, realmId);
  return bandHeights(realmId, features, DEM_GRID_WIDTH, {
    rivers: hydrology.rivers,
    lakes: hydrology.lakes,
    onSynthesized,
  });
}

function demVersion(grid: HeightGrid): string {
  const { metres } = grid;
  return createHash("sha256")
    .update(`${DEM_REVISION}|${grid.width}|`)
    .update(new Uint8Array(metres.buffer, metres.byteOffset, metres.byteLength))
    .digest("hex")
    .slice(0, 16);
}

async function storedLayers(db: DemDb, realmId: string): Promise<RealmRasterLayer[]> {
  const realm = await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } });
  if (!realm) throw new Error("Realm not found");
  return parseRealmMapSettings(realm.settings as Prisma.JsonValue).rasterLayers ?? [];
}

/** What a build would make, without writing: null when the realm has no heights. */
export async function planRealmDem(
  db: DemDb,
  realmId: string,
  source: ReliefSource
): Promise<DemPlan | null> {
  const stored = await storedLayers(db, realmId);
  let synthesis: RuntimeSynthesisMetrics | undefined;
  const grid = await demGrid(db, realmId, source, (m) => {
    synthesis = m;
  });
  if (!grid) return null;
  const version = demVersion(grid);
  const dir = rasterVersionDir(realmId, DEM_LAYER_ID, version);
  if (!dir) throw new Error(`Not a valid realm id: ${realmId}`);
  const entry = RealmRasterLayerSchema.parse({
    ...LAYER,
    version,
    maxZoom: DEM_MAX_ZOOM,
    // Heights from bands (ramp or synthesized) are approximate; a generated world's cells are not
    approximate: "cells" in source ? undefined : true,
  });
  const current = stored.find((l) => l.id === DEM_LAYER_ID);
  const built = await rasterVersionExists(dir);
  return {
    entry,
    grid,
    built,
    changed: !built || !sameRasterLayer(current, entry),
    previous: current?.version,
    ...(synthesis ? { synthesis } : {}),
  };
}

/** Write every tile z0..DEM_MAX_ZOOM, Web Mercator and flat, into `dir` (built beside it and moved in whole). */
async function writeDemTiles(grid: HeightGrid, dir: string): Promise<number> {
  const sharp = (await import("sharp")).default;
  const levels = demLevels(grid);
  const temporary = `${dir}.${process.pid}.tmp`;
  await rm(temporary, { recursive: true, force: true });
  const raw = { width: RASTER_TILE_SIZE, height: RASTER_TILE_SIZE, channels: 3 as const };
  let tiles = 0;
  for (let z = 0; z <= DEM_MAX_ZOOM; z++) {
    const size = 2 ** z;
    for (let ty = 0; ty < size; ty++) {
      await runBounded(size, TILE_ENCODE_CONCURRENCY, async (tx) => {
        for (const flat of [false, true]) {
          const file = (flat ? flatRasterTileFile : rasterTileFile)(temporary, z, tx, ty)!;
          const webp = await sharp(demTile(levels, z, tx, ty, flat), { raw })
            .webp({ lossless: true, effort: 2 })
            .toBuffer();
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, webp);
        }
      });
      tiles += 2 * size;
    }
  }
  await rm(dir, { recursive: true, force: true });
  await rename(temporary, dir);
  return tiles;
}

/** Build the planned DEM (an existing version's tiles are kept), record it and tell the map it changed. */
export async function applyRealmDem(db: DemDb, realmId: string, plan: DemPlan): Promise<DemEntry> {
  if (!plan.changed) return { ...plan.entry, built: false, tiles: 0 };
  const dir = rasterVersionDir(realmId, DEM_LAYER_ID, plan.entry.version)!;
  const tiles = plan.built ? 0 : await writeDemTiles(plan.grid, dir);
  await updateRealmSettings(db, realmId, (settings) => {
    const layers = withRasterLayer(parseRealmMapSettings(settings).rasterLayers ?? [], plan.entry);
    const rasterLayers = RealmMapSettingsSchema.shape.rasterLayers.parse(layers);
    return withRealmMapSettings(settings, { rasterLayers });
  });
  await pruneRasterVersions(realmId, DEM_LAYER_ID, [
    plan.entry.version,
    plan.previous ?? plan.entry.version,
  ]);
  await invalidateRealmMap(db, realmId, { physical: false });
  return { ...plan.entry, built: !plan.built, tiles };
}

/** Build a realm's DEM from `source`; null when it has no heights. */
export async function buildRealmDem(
  db: DemDb,
  realmId: string,
  source: ReliefSource
): Promise<DemEntry | null> {
  const plan = await planRealmDem(db, realmId, source);
  return plan && applyRealmDem(db, realmId, plan);
}

/** The DEM's flat zoom 2 is 1024 px round the world; tile rows 1 and 2 of its four cover pole to pole. */
const FLAT_Z2 = { zoom: 2, columns: 4, rows: [1, 2] } as const;

/** A flat tile of the DEM; a model built before `dem-2` has none, so it is composed as the tile route does it. */
async function flatDemTile(dir: string, x: number, y: number): Promise<Uint8Array | null> {
  const stored = await readRasterFile(flatRasterTileFile(dir, FLAT_Z2.zoom, x, y)!);
  if (stored) return stored;
  const { composeFlatRasterTile } = await import("./realm-rasters.serve");
  return composeFlatRasterTile(dir, FLAT_Z2.zoom, x, y, true);
}

/** The recorded DEM at 1024 × 512, from its flat tiles; null when one is missing or damaged. */
export async function readDemGrid(
  realmId: string,
  dem: RealmRasterLayer
): Promise<HeightGrid | null> {
  const dir = rasterVersionDir(realmId, dem.id, dem.version);
  if (!dir) return null;
  const sharp = (await import("sharp")).default;
  const size = RASTER_TILE_SIZE;
  const width = FLAT_Z2.columns * size;
  const metres = new Float32Array(width * FLAT_Z2.rows.length * size);
  for (const [row, ty] of FLAT_Z2.rows.entries()) {
    for (let tx = 0; tx < FLAT_Z2.columns; tx++) {
      const bytes = await flatDemTile(dir, tx, ty);
      const tile =
        bytes &&
        (await sharp(bytes)
          .raw()
          .toBuffer({ resolveWithObject: true })
          .catch(() => null));
      if (!tile || tile.info.width !== size || tile.info.height !== size) return null;
      const { data, info } = tile;
      for (let p = 0; p < size * size; p++) {
        const i = p * info.channels;
        const x = tx * size + (p % size);
        const y = row * size + Math.floor(p / size);
        metres[y * width + x] = decodeTerrarium(data[i]!, data[i + 1]!, data[i + 2]!);
      }
    }
  }
  return { width, height: width / 2, metres };
}

/** A height read from a DEM: metres (negative under the sea), rounded to 100 m when the DEM is approximate. */
export interface DemHeight {
  metres: number;
  approximate: boolean;
  /** The unrounded height is below sea level: rounding can read 0 m for a shallow sea (-30 m). */
  belowSea: boolean;
}

/** A DEM tile's pixels, or null when the file is missing. */
async function readDemTile(file: string) {
  const bytes = await readFile(file).catch(() => null);
  if (!bytes) return null;
  const sharp = (await import("sharp")).default;
  return sharp(bytes).raw().toBuffer({ resolveWithObject: true });
}

export type DemReader = (lng: number, lat: number) => Promise<DemHeight | null>;

/**
 * Heights read from the realm's DEM at its finest zoom, each tile read once however many points fall in it; a point is
 * null when the realm has no DEM or its tile is missing. A DEM made from bands is approximate: its height is rounded
 * here, to the nearest 100 m (halves toward the higher number, so -4,650 reads -4,600), so the API never carries
 * precision the bands do not hold.
 */
function demReader(layers: readonly RealmRasterLayer[] | undefined, realmId: string): DemReader {
  const dem = layers?.find((l) => l.kind === "dem");
  const dir = dem && rasterVersionDir(realmId, dem.id, dem.version);
  const tiles = new Map<string, ReturnType<typeof readDemTile>>();
  return async (lng, lat) => {
    if (!dir) return null;
    const at = demPixelAt(lng, lat, dem.maxZoom);
    const file = rasterTileFile(dir, at.z, at.x, at.y);
    if (!file) return null;
    const tile = tiles.get(file) ?? readDemTile(file);
    tiles.set(file, tile);
    const read = await tile;
    if (!read) return null;
    const { data, info } = read;
    const i = (at.row * info.width + at.col) * info.channels;
    const raw = Math.round(decodeTerrarium(data[i]!, data[i + 1]!, data[i + 2]!));
    if (!Number.isFinite(raw)) return null;
    const approximate = dem.approximate === true;
    // `+ 0` turns a -0 (a shallow sea of -30 m rounded to 100 m, or an exact -0.2 m) into 0, which would read "-0 m"
    const metres = (approximate ? Math.round(raw / 100) * 100 : raw) + 0;
    return { metres, approximate, belowSea: raw < 0 };
  };
}

/** The height at one point of a DEM (`demReader`). */
export function demElevationAt(
  layers: readonly RealmRasterLayer[] | undefined,
  realmId: string,
  lng: number,
  lat: number
): Promise<DemHeight | null> {
  return demReader(layers, realmId)(lng, lat);
}

/** A realm's `demReader`, reading its raster layers from its settings (or a pre-fetched settings JSON). */
export async function realmDemReader(
  db: Pick<PrismaClient, "realm">,
  realmId: string,
  prefetchedSettings?: Prisma.JsonValue | null
): Promise<DemReader> {
  const settings =
    prefetchedSettings !== undefined
      ? prefetchedSettings
      : (await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } }))
          ?.settings;
  return demReader(parseRealmMapSettings(settings as Prisma.JsonValue).rasterLayers, realmId);
}

/** The height at one point of a realm (`realmDemReader`). */
export async function realmDemElevation(
  db: Pick<PrismaClient, "realm">,
  realmId: string,
  lng: number,
  lat: number,
  prefetchedSettings?: Prisma.JsonValue | null
): Promise<DemHeight | null> {
  return (await realmDemReader(db, realmId, prefetchedSettings))(lng, lat);
}
