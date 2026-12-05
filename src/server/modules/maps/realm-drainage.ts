/**
 * A realm's stored drainage (`~/lib/worldgen/terrain/drainage`): written by the relief step beside the elevation model
 * it was worked out from, read by the world editor's "Generate rivers here", which never touches a height grid.
 *
 * File: `<MAP_RASTER_DIR>/<realmId>/_drainage/<dem version>.json.gz`. Keyed to the elevation model's version, so a
 * rebuilt relief can never be read against stale drainage: until the new file is written there is none. The folder
 * starts with an underscore, which no raster layer id can, as `_terrain` does. Server only.
 */
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzipSync } from "node:zlib";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { LineString, MultiPolygon, Polygon } from "geojson";
import { simplify } from "@turf/simplify";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { DEM_LAYER_ID } from "~/lib/maps/dem";
import { EARTH_RADIUS_KM, polygonalAreaSqKm } from "~/lib/maps/planet";
import { parseRealmMapSettings, realmRadiusKm } from "~/lib/maps/realm-map-settings";
import type { HeightGrid } from "~/lib/worldgen/relief";
import {
  downsampleHeights,
  DRAINAGE_WIDTH,
  traceDrainage,
  type Drainage,
} from "~/lib/worldgen/terrain/drainage";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { withMapChange } from "./map-change-log";
import { notifyRealmFeatures } from "./realm-water-routes";
import { realmRasterDir } from "./realm-rasters.storage";

const gunzipAsync = promisify(gunzip);
const MAX_CACHED_REALMS = 8;

/** The most one preview offers (and one apply takes): the largest rivers and lakes first. */
export const MAX_GENERATED_RIVERS = 500;
export const MAX_GENERATED_LAKES = 200;

const DIR = "_drainage";
const SUFFIX = ".json.gz";
const VERSION = /^[a-f0-9]{16}$/;

function drainageFile(realmId: string, version: string): string | null {
  const root = realmRasterDir(realmId);
  return root && VERSION.test(version)
    ? path.join(/*turbopackIgnore: true*/ root, DIR, `${version}${SUFFIX}`)
    : null;
}

/**
 * Works out and stores the drainage of the elevation model `version` (heights `grid`) unless it is already stored.
 * Other versions' files are removed except `previous`, the version the realm still records until the new tiles are in.
 * True when it wrote one.
 */
export async function ensureRealmDrainage(
  realmId: string,
  version: string,
  grid: HeightGrid,
  previous?: string
): Promise<boolean> {
  const file = drainageFile(realmId, version);
  if (!file) throw new Error(`Not a valid realm id or elevation version: ${realmId}, ${version}`);
  if (await stat(file).then(Boolean, () => false)) return false;
  const drainage = traceDrainage(downsampleHeights(grid, Math.min(DRAINAGE_WIDTH, grid.width)));
  const dir = path.dirname(file);
  const temporary = `${file}.${process.pid}.tmp`;
  await mkdir(dir, { recursive: true });
  await writeFile(temporary, gzipSync(JSON.stringify(drainage)));
  await rename(temporary, file);
  for (const name of await readdir(dir)) {
    if (name !== path.basename(file) && name !== `${previous}${SUFFIX}`) {
      await rm(path.join(/*turbopackIgnore: true*/ dir, name), { force: true });
    }
  }
  cache.delete(realmId);
  return true;
}

const cache = new Map<string, { version: string; drainage: Drainage }>();

async function loadDrainage(realmId: string, version: string): Promise<Drainage | null> {
  const hit = cache.get(realmId);
  if (hit?.version === version) {
    // Refresh LRU order
    cache.delete(realmId);
    cache.set(realmId, hit);
    return hit.drainage;
  }
  const file = drainageFile(realmId, version);
  const bytes = file && (await readFile(file).catch(() => null));
  if (!bytes) return null;
  const raw = await gunzipAsync(bytes);
  const drainage = JSON.parse(raw.toString("utf8")) as Drainage;
  if (cache.size >= MAX_CACHED_REALMS) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(realmId, { version, drainage });
  return drainage;
}

async function realmDrainageMeta(
  db: PrismaClient,
  realmId: string
): Promise<{ version: string | null; planetKm: number }> {
  const realm = await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } });
  const settings = (realm?.settings ?? null) as Prisma.JsonValue;
  const layers = parseRealmMapSettings(settings).rasterLayers;
  return {
    version: layers?.find((l) => l.id === DEM_LAYER_ID)?.version ?? null,
    planetKm: realmRadiusKm(settings),
  };
}

type Position = [number, number];

export interface GeneratedRiver {
  coordinates: Position[];
  /** Catchment at its mouth or junction, km² on an Earth-sized planet */
  areaKm2: number;
}

export type HydrologyPreview =
  { status: "missing" } | { status: "ready"; rivers: GeneratedRiver[]; lakes: Position[][] };

const RADIUS_RAD = Math.PI / 180;

/** Great-circle distance in radians between two `[lng, lat]` points. */
function arc([lng1, lat1]: Position, [lng2, lat2]: Position): number {
  const a =
    Math.sin(((lat2 - lat1) * RADIUS_RAD) / 2) ** 2 +
    Math.cos(lat1 * RADIUS_RAD) *
      Math.cos(lat2 * RADIUS_RAD) *
      Math.sin(((lng2 - lng1) * RADIUS_RAD) / 2) ** 2;
  return 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Marks the drainage pixels under (and beside) the given lines, so generated rivers do not retrace them. */
function markLines(lines: readonly Position[][], w: number, h: number): Uint8Array {
  const marked = new Uint8Array(w * h);
  const mark = ([lng, lat]: Position) => {
    const cx = Math.floor(((lng + 180) / 360) * w);
    const cy = Math.floor(((90 - lat) / 180) * h);
    for (let dy = -1; dy <= 1; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= h) continue;
      for (let dx = -1; dx <= 1; dx++) marked[y * w + ((((cx + dx) % w) + w) % w)] = 1;
    }
  };
  const step = 180 / h / 2;
  for (const line of lines) {
    for (let k = 1; k < line.length; k++) {
      const [a, b] = [line[k - 1]!, line[k]!];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let s = 0; s <= n; s++)
        mark([a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n]);
    }
  }
  return marked;
}

/**
 * Splits a pixel path into the stretches that are not on an existing river, and wherever it crosses ±180. A stretch
 * that runs into an existing river keeps that first pixel, so it ends on it.
 */
function freeStretches(
  pixels: readonly number[],
  marked: Uint8Array | undefined,
  w: number
): number[][] {
  const out: number[][] = [];
  let run: number[] = [];
  const close = () => {
    if (run.length >= 2) out.push(run);
    run = [];
  };
  for (const p of pixels) {
    const prev = run.at(-1);
    if (prev !== undefined && Math.abs((prev % w) - (p % w)) > w / 2) close();
    if (marked?.[p] === 1) {
      if (run.length > 0) run.push(p);
      close();
    } else run.push(p);
  }
  close();
  return out;
}

/** A drainage pixel's centre as `[lng, lat]`. */
const pixelCenter = (p: number, w: number, h: number): Position => [
  -180 + ((p % w) + 0.5) * (360 / w),
  90 - (Math.floor(p / w) + 0.5) * (180 / h),
];

/** The most lines one view gets: the largest catchments first. */
const MAX_VIEW_LINES = 1500;

/**
 * The stored drainage lines that pass through `bbox` (`[west, south, east, north]`), from where their catchment reaches
 * `minAreaKm2` (on the realm's planet), split at ±180 and simplified: the paths a drawn river is drawn onto.
 * `status: "missing"` when the realm's current relief has no drainage worked out yet.
 */
export async function drainageLinesIn(
  db: PrismaClient,
  realmId: string,
  input: { bbox: [number, number, number, number]; minAreaKm2: number }
): Promise<{ status: "missing" } | { status: "ready"; lines: Position[][] }> {
  const { version, planetKm } = await realmDrainageMeta(db, realmId);
  const drainage = version ? await loadDrainage(realmId, version) : null;
  if (!drainage) return { status: "missing" };
  const { width: w, height: h } = drainage;
  const minArea = input.minAreaKm2 * (EARTH_RADIUS_KM / planetKm) ** 2;
  const [west, south, east, north] = input.bbox;
  const inside = ([lng, lat]: Position) =>
    lng >= west && lng <= east && lat >= south && lat <= north;
  const candidates: { stretch: number[]; area: number }[] = [];
  for (const line of drainage.lines) {
    const from = line.areas.findIndex((a) => a >= minArea);
    if (from === -1 || line.pixels.length - from < 2) continue;
    const kept = line.pixels.slice(from);
    if (!kept.some((p) => inside(pixelCenter(p, w, h)))) continue;
    const area = line.areas.at(-1)!;
    for (const stretch of freeStretches(kept, undefined, w)) {
      candidates.push({ stretch, area });
    }
  }
  candidates.sort((a, b) => b.area - a.area);
  const lines = candidates.slice(0, MAX_VIEW_LINES).map(({ stretch }) => {
    const simple = simplify(
      { type: "LineString", coordinates: stretch.map((p) => pixelCenter(p, w, h)) },
      { tolerance: 180 / h / 2, highQuality: false }
    ) as LineString;
    return simple.coordinates as Position[];
  });
  return { status: "ready", lines };
}

/**
 * The generated rivers and lakes within `radiusKm` of `center` that the realm does not already have: river lines cut
 * to catchments of at least `minAreaKm2` (whole lines that reach the circle) and the lakes whose middle is in it.
 * `status: "missing"` when the realm's current relief has no drainage worked out yet.
 */
export async function hydrologyNear(
  db: PrismaClient,
  realmId: string,
  input: { center: Position; radiusKm: number; minAreaKm2: number }
): Promise<HydrologyPreview> {
  const { version, planetKm } = await realmDrainageMeta(db, realmId);
  const drainage = version ? await loadDrainage(realmId, version) : null;
  if (!drainage) return { status: "missing" };
  const { width: w, height: h } = drainage;
  const reach = input.radiusKm / planetKm;
  const pixel = (p: number) => pixelCenter(p, w, h);
  const near = (pos: Position) => arc(pos, input.center) <= reach;

  const [existingRivers, existingLakes] = await Promise.all([
    db.namedRiver.findMany({ where: { realmId, status: "approved" }, select: { geometry: true } }),
    db.namedLake.findMany({ where: { realmId, status: "approved" }, select: { geometry: true } }),
  ]);
  const marked = markLines(
    existingRivers.map(
      (r) => ((r.geometry as unknown as LineString | null)?.coordinates as Position[]) ?? []
    ),
    w,
    h
  );

  // Catchments are measured on an Earth-sized planet: scale the threshold to this one
  const minArea = input.minAreaKm2 * (EARTH_RADIUS_KM / planetKm) ** 2;
  const tolerance = 180 / h / 2;
  const rivers: GeneratedRiver[] = [];
  for (const line of drainage.lines) {
    const from = line.areas.findIndex((a) => a >= minArea);
    if (from === -1 || line.pixels.length - from < 2) continue;
    const kept = line.pixels.slice(from);
    if (!kept.some((p) => near(pixel(p)))) continue;
    for (const stretch of freeStretches(kept, marked, w)) {
      const simple = simplify(
        { type: "LineString", coordinates: stretch.map(pixel) },
        { tolerance, highQuality: false }
      ) as LineString;
      rivers.push({ coordinates: simple.coordinates as Position[], areaKm2: line.areas.at(-1)! });
    }
  }

  const lakePolygons = existingLakes
    .map((l) => l.geometry as unknown as Polygon | MultiPolygon | null)
    .filter(
      (g): g is Polygon | MultiPolygon => g?.type === "Polygon" || g?.type === "MultiPolygon"
    );
  const lakes: Position[][] = [];
  for (const lake of drainage.lakes) {
    // a lake across ±180 cannot be stored as one ring in range; ponytail: left out
    if (lake.ring.some(([x]) => x > w)) continue;
    const ring = lake.ring.map(([x, y]): Position => [-180 + (x * 360) / w, 90 - (y * 180) / h]);
    const middle: Position = [
      ring.reduce((s, [lng]) => s + lng, 0) / ring.length,
      ring.reduce((s, [, lat]) => s + lat, 0) / ring.length,
    ];
    if (!near(middle)) continue;
    if (lakePolygons.some((g) => booleanPointInPolygon(middle, g))) continue;
    const closed = simplify(
      { type: "Polygon", coordinates: [[...ring, ring[0]!]] },
      { tolerance, highQuality: false }
    ) as Polygon;
    if (closed.coordinates[0]!.length >= 4) lakes.push(closed.coordinates[0] as Position[]);
  }
  rivers.sort((a, b) => b.areaKm2 - a.areaKm2);
  return {
    status: "ready",
    rivers: rivers.slice(0, MAX_GENERATED_RIVERS),
    lakes: lakes.slice(0, MAX_GENERATED_LAKES),
  };
}

/** Adds the previewed rivers and lakes as realm-owned water, in one History entry (one Revert takes them all back). */
export async function applyGeneratedHydrology(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: { rivers: Position[][]; lakes: Position[][] }
): Promise<{ rivers: number; lakes: number }> {
  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const common = {
    realmId,
    countryId: null,
    editableByOwner: false,
    status: "approved",
    submittedBy: userId,
  };
  const parts = [
    input.rivers.length > 0 &&
      `${input.rivers.length} river${input.rivers.length === 1 ? "" : "s"}`,
    input.lakes.length > 0 && `${input.lakes.length} lake${input.lakes.length === 1 ? "" : "s"}`,
  ].filter(Boolean);
  const { result } = await withMapChange(
    db,
    {
      realmId,
      userId,
      kind: "realm-river",
      summary: `Generated ${parts.join(" and ")} from the relief`,
    },
    [],
    async () => {
      const rivers = await db.namedRiver.createManyAndReturn({
        select: { id: true },
        data: input.rivers.map((coordinates) => ({
          ...common,
          name: "Unnamed river",
          geometry: { type: "LineString", coordinates } as unknown as Prisma.InputJsonValue,
          lengthKm: Math.round(lineKm(coordinates, radiusKm) * 10) / 10,
        })),
      });
      const lakes = await db.namedLake.createManyAndReturn({
        select: { id: true },
        data: input.lakes.map((ring) => {
          const geometry: Polygon = { type: "Polygon", coordinates: [ring] };
          return {
            ...common,
            name: "Unnamed lake",
            geometry: geometry as unknown as Prisma.InputJsonValue,
            areaSqKm: Math.round(polygonalAreaSqKm(geometry, radiusKm) * 10) / 10,
          };
        }),
      });
      return {
        result: { rivers: rivers.length, lakes: lakes.length },
        created: [
          ...rivers.map((r) => ({ table: "NamedRiver" as const, id: r.id })),
          ...lakes.map((l) => ({ table: "NamedLake" as const, id: l.id })),
        ],
      };
    }
  );
  if (result.rivers > 0) await notifyRealmFeatures(db, realmId, "river");
  if (result.lakes > 0) await notifyRealmFeatures(db, realmId, "lake");
  return result;
}

function lineKm(coordinates: readonly Position[], radiusKm: number): number {
  let total = 0;
  for (let k = 1; k < coordinates.length; k++) total += arc(coordinates[k - 1]!, coordinates[k]!);
  return total * radiusKm;
}
