/**
 * Shared primitives for world-building modules (Batch 3 + Plan 474).
 */
import { randomBytes } from "crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { Feature } from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { centroid as turfCentroid } from "@turf/centroid";
import { pointOnFeature } from "@turf/point-on-feature";
import { polygonalAreaSqKm } from "~/lib/maps/planet";
import { mapPipelineOptionsSchema, type MapPipelineStep } from "~/lib/maps/realm-map-pipeline";
import { continuousCopy, wrapLng } from "~/lib/maps/border-editor";
import {
  cachedBBox,
  splitAtSeam,
  type LinearGeom,
  type Polygonal,
} from "~/lib/maps/editor/building-geom";
import { MAP_PIPELINE_KIND } from "./realm-map-pipeline.job";
import { kickMapImports } from "./map-import.jobs";

export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Bounded parallel update batch inside interactive Prisma transactions. */
export const WRITE_BATCH_SIZE = 25;
/** Row count per `createManyAndReturn` / `deleteMany` chunk. */
export const INSERT_CHUNK_SIZE = 250;

/** Runs async side effects in bounded chunks so transactions avoid sequential round-trips without exhausting pool slots. */
export async function runInChunks<T>(
  items: readonly T[],
  chunkSize: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  for (let i = 0; i < items.length; i += chunkSize) {
    await Promise.all(items.slice(i, i + chunkSize).map(fn));
  }
}

/**
 * Inserts MapLayer rows in chunks using `createManyAndReturn` when available on the Prisma delegate,
 * falling back to bounded-parallel `create` calls for lightweight test doubles.
 */
export async function createMapLayersBatched(
  tx: Prisma.TransactionClient,
  rows: readonly Prisma.MapLayerUncheckedCreateInput[]
): Promise<string[]> {
  if (rows.length === 0) return [];
  const ids: string[] = [];
  if (typeof tx.mapLayer.createManyAndReturn === "function") {
    for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
      const chunk = rows.slice(i, i + INSERT_CHUNK_SIZE);
      const created = await tx.mapLayer.createManyAndReturn({
        data: [...chunk],
        select: { id: true },
      });
      for (const r of created) ids.push(r.id);
    }
    return ids;
  }
  for (let i = 0; i < rows.length; i += WRITE_BATCH_SIZE) {
    const chunk = rows.slice(i, i + WRITE_BATCH_SIZE);
    const created = await Promise.all(
      chunk.map((data) => tx.mapLayer.create({ data, select: { id: true } }))
    );
    for (const r of created) ids.push(r.id);
  }
  return ids;
}

/** Deletes MapLayer rows by ID in chunks using `deleteMany` when available, else bounded `delete`. */
export async function deleteMapLayersBatched(
  tx: Prisma.TransactionClient,
  ids: readonly string[]
): Promise<void> {
  if (ids.length === 0) return;
  if (typeof tx.mapLayer.deleteMany === "function") {
    for (let i = 0; i < ids.length; i += INSERT_CHUNK_SIZE) {
      await tx.mapLayer.deleteMany({ where: { id: { in: ids.slice(i, i + INSERT_CHUNK_SIZE) } } });
    }
    return;
  }
  await runInChunks(ids, WRITE_BATCH_SIZE, async (id) => {
    await tx.mapLayer.delete({ where: { id } });
  });
}

/** Deletes Subdivision rows by ID in chunks using `deleteMany` when available, else bounded `delete`. */
export async function deleteSubdivisionsBatched(
  tx: Prisma.TransactionClient,
  ids: readonly string[]
): Promise<void> {
  if (ids.length === 0) return;
  if (typeof tx.subdivision.deleteMany === "function") {
    for (let i = 0; i < ids.length; i += INSERT_CHUNK_SIZE) {
      await tx.subdivision.deleteMany({
        where: { id: { in: ids.slice(i, i + INSERT_CHUNK_SIZE) } },
      });
    }
    return;
  }
  await runInChunks(ids, WRITE_BATCH_SIZE, async (id) => {
    await tx.subdivision.delete({ where: { id } });
  });
}

const LOCKED_TABLES = {
  MapLayer: "map_layers",
  Subdivision: "subdivisions",
  City: "cities",
  PointOfInterest: "points_of_interest",
  Peak: "peaks",
  StoryPin: "story_pins",
  MapLabel: "map_labels",
} as const;

/** A row a tool computed from, with its version when it was read. */
interface ReadRow {
  id: string;
  updatedAt: Date;
}

/**
 * Locks the rows a tool computed its new shapes from until `tx` ends, and refuses when one was edited or deleted
 * since it was read: writing then would undo that edit. Call it first in the write transaction.
 * ponytail: rows added since the read are not seen; a realm-wide map version would catch those too.
 */
export async function lockUnchangedRows(
  tx: Prisma.TransactionClient,
  read: Partial<Record<keyof typeof LOCKED_TABLES, readonly ReadRow[]>>
): Promise<void> {
  for (const table of Object.keys(LOCKED_TABLES) as Array<keyof typeof LOCKED_TABLES>) {
    const rows = read[table] ?? [];
    if (rows.length === 0) continue;
    const ids = rows.map((r) => r.id);
    // In id order, so two tools locking the same rows wait for each other instead of deadlocking
    const live = await tx.$queryRaw<
      ReadRow[]
    >`SELECT id, "updatedAt" FROM ${Prisma.raw(LOCKED_TABLES[table])} WHERE id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`;
    const versions = new Map(live.map((r) => [r.id, r.updatedAt.getTime()]));
    if (rows.some((r) => versions.get(r.id) !== r.updatedAt.getTime())) {
      throw new Error("The map changed while this was running. Try again.");
    }
  }
}

export type JsonLike = Prisma.JsonValue | object | null | undefined;

export function toInputJson(value: object): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export function isPolygonal(raw: JsonLike): raw is Polygonal {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const g = raw as { type?: string };
  return g.type === "Polygon" || g.type === "MultiPolygon";
}

export function isLinear(raw: JsonLike): raw is LinearGeom {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const g = raw as { type?: string };
  return g.type === "LineString" || g.type === "MultiLineString";
}

/**
 * Nations with active shapes besides the chosen ones (an island nation has several). Their regions and places go or
 * move only where they lie inside a chosen shape; a nation's only shape takes all of them.
 */
export async function nationsWithOtherShapes(
  db: Pick<PrismaClient, "mapLayer">,
  realmId: string,
  countryIds: readonly string[],
  shapeIds: readonly string[]
): Promise<Set<string>> {
  if (countryIds.length === 0) return new Set();
  const others = await db.mapLayer.findMany({
    where: {
      realmId,
      layerType: "political",
      isActive: true,
      countryId: { in: [...countryIds] },
      id: { notIn: [...shapeIds] },
    },
    select: { countryId: true },
    distinct: ["countryId"],
  });
  return new Set(others.flatMap((o) => (o.countryId ? [o.countryId] : [])));
}

/**
 * A draft carries shapes, labels, and realm water/routes — not nation-owned regions or cities.
 * Refuse destructive/moving edits on drafted nations that have dependents.
 */
export async function refuseDraftWithDependents(
  db: Pick<PrismaClient, "subdivision" | "city">,
  countryIds: readonly string[],
  what: string
) {
  if (countryIds.length === 0) return;
  const where = { countryId: { in: [...countryIds] } };
  const [regions, cities] = await Promise.all([
    db.subdivision.count({ where }),
    db.city.count({ where }),
  ]);
  if (regions + cities > 0) {
    throw new Error(
      `${what} with regions or cities is done on the live map: a draft can't carry their regions and places yet`
    );
  }
}

export const pointInShapes = (raw: Prisma.JsonValue, shapes: readonly Polygonal[]) =>
  Array.isArray(raw) &&
  raw.length >= 2 &&
  shapes.some((g) => booleanPointInPolygon([Number(raw[0]), Number(raw[1])], splitAtSeam(g)));

export const regionInShapes = (geometry: Polygonal, shapes: readonly Polygonal[]) =>
  pointInShapes(pointOnFeature(splitAtSeam(geometry)).geometry.coordinates as [number, number], shapes);

/** Keeps the rows that belong with the chosen shapes (see nationsWithOtherShapes). */
export function belongingTo<T extends { countryId: string | null }>(
  rows: readonly T[],
  split: ReadonlySet<string>,
  shapes: readonly Polygonal[],
  inside: (row: T) => boolean
): T[] {
  return rows.filter(
    (r) => !r.countryId || !split.has(r.countryId) || (shapes.length > 0 && inside(r))
  );
}

export function geometryMetrics(geometry: Polygonal, radiusKm: number) {
  const feat: Feature<Polygonal> = { type: "Feature", properties: {}, geometry };
  const areaSqKm = Math.round(polygonalAreaSqKm(geometry, radiusKm) * 10) / 10;
  // The centroid of a shape across ±180° is taken on its continuous copy, else it lands mid-globe
  const continuous: Feature<Polygonal> = { ...feat, geometry: continuousCopy(geometry) };
  const c = turfCentroid(continuous).geometry.coordinates;
  const b = turfBBox(feat);
  return {
    areaSqKm,
    centroid: [wrapLng(c[0] ?? 0), c[1] ?? 0] as [number, number],
    boundingBox: [b[0], b[1], b[2], b[3]] as [number, number, number, number],
  };
}

export function lineMetrics(geometry: LinearGeom) {
  const feat: Feature<LinearGeom> = { type: "Feature", properties: {}, geometry };
  const c = turfCentroid(feat).geometry.coordinates;
  const b = turfBBox(feat);
  return {
    centroid: [c[0] ?? 0, c[1] ?? 0] as [number, number],
    boundingBox: [b[0], b[1], b[2], b[3]] as [number, number, number, number],
  };
}

export function slugifyFeatureId(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return `${base || "nation"}_${randomBytes(3).toString("hex")}`;
}

/**
 * Builds an antimeridian-aware PostGIS envelope predicate for `map_layers`, always preserving
 * `geom_postgis IS NULL` rows and wide (>180°) polygons.
 */
export function buildPostGisEnvelopeClause(
  geoms: readonly Polygonal[],
  pad: number,
  startParamIndex: number
): { clause: string; params: number[] } {
  let minW = Infinity;
  let minS = Infinity;
  let maxE = -Infinity;
  let maxN = -Infinity;
  for (const g of geoms) {
    const [w, s, e, n] = cachedBBox(g);
    if (w < minW) minW = w;
    if (s < minS) minS = s;
    if (e > maxE) maxE = e;
    if (n > maxN) maxN = n;
  }
  const wide = !Number.isFinite(minW) || maxE - minW > 180;
  const rawW = wide ? -180 : minW - pad;
  const rawE = wide ? 180 : maxE + pad;
  const minY = Number.isFinite(minS) ? Math.max(-90, minS - pad) : -90;
  const maxY = Number.isFinite(maxN) ? Math.min(90, maxN + pad) : 90;
  const crossesWest = rawW < -180;
  const crossesEast = rawE > 180;
  const wrapSingleSide = !wide && crossesWest !== crossesEast;
  const p = startParamIndex;
  const base = `geom_postgis && ST_MakeEnvelope($${p}, $${p + 1}, $${p + 2}, $${p + 3}, 4326)`;
  const params: number[] = [Math.max(-180, rawW), minY, Math.min(180, rawE), maxY];
  if (wrapSingleSide) {
    const wrapped = `geom_postgis && ST_MakeEnvelope($${p + 4}, $${p + 1}, $${p + 5}, $${p + 3}, 4326)`;
    if (crossesWest) params.push(Math.max(-180, rawW + 360), 180);
    else params.push(-180, Math.min(180, rawE - 360));
    return {
      clause: `(geom_postgis IS NULL OR ST_XMax(geom_postgis) - ST_XMin(geom_postgis) > 180 OR ${base} OR ${wrapped})`,
      params,
    };
  }
  return {
    clause: `(geom_postgis IS NULL OR ST_XMax(geom_postgis) - ST_XMin(geom_postgis) > 180 OR ${base})`,
    params,
  };
}

export interface EnvelopeLayerRow {
  id: string;
  layerType: string;
  featureId: string;
  displayName: string | null;
  countryId: string | null;
  geometry: Prisma.JsonValue;
  updatedAt: Date;
}

/**
 * Fetches active `MapLayer` rows matching `layerTypes` inside the padded bounding box of `geoms`
 * using PostGIS GiST pre-filtering when available, falling back to Prisma `findMany` in tests.
 */
export async function fetchMapLayersInEnvelope(
  db: PrismaClient,
  realmId: string,
  layerTypes: readonly string[],
  geoms: readonly Polygonal[],
  options: { pad?: number; limit?: number } = {}
): Promise<EnvelopeLayerRow[]> {
  const { pad = 0.25, limit = 50_000 } = options;
  if (layerTypes.length === 0) return [];
  if (typeof db.$queryRawUnsafe === "function" && geoms.length > 0) {
    const { clause, params } = buildPostGisEnvelopeClause(geoms, pad, 3);
    try {
      return await db.$queryRawUnsafe<EnvelopeLayerRow[]>(
        `SELECT id, "layerType", "featureId", "displayName", "countryId", geometry, "updatedAt"
           FROM map_layers
          WHERE "worldId" = $1 AND "layerType" = ANY($2::text[]) AND "isActive" = true
            AND ${clause}
          LIMIT ${Math.floor(limit)}`,
        realmId,
        [...layerTypes],
        ...params
      );
    } catch {
      // Fall back to Prisma query when PostGIS column/index is unavailable
    }
  }
  return db.mapLayer.findMany({
    where: { realmId, layerType: { in: [...layerTypes] }, isActive: true },
    select: {
      id: true,
      layerType: true,
      featureId: true,
      displayName: true,
      countryId: true,
      geometry: true,
      updatedAt: true,
    },
    take: limit,
  });
}

/** The pipeline steps a terrain edit needs run again. */
const TERRAIN_STEPS: readonly MapPipelineStep[] = ["relief", "climate"];

/** Whether a queued pipeline job is a real run (not a dry one) of every one of `steps`. */
function covers(options: Prisma.JsonValue, steps: readonly MapPipelineStep[]): boolean {
  const parsed = mapPipelineOptionsSchema.safeParse(options);
  return (
    parsed.success &&
    !parsed.data.dryRun &&
    steps.every((step) => parsed.data.steps.includes(step))
  );
}

/** Queues a background rebuild of the relief and climate, or of `steps`, unless a queued job of this realm covers it. */
export async function queueTerrainRebuild(
  db: PrismaClient,
  realmId: string,
  userId: string,
  steps = TERRAIN_STEPS
): Promise<{ queued: boolean; jobId: string | null }> {
  // Only dedupe against `queued` jobs: if a job is already `running`, queue a fresh pass so this edit is not missed.
  const waiting = await db.mapImportJob.findMany({
    where: { realmId, kind: MAP_PIPELINE_KIND, status: "queued", dryRun: false },
    select: { id: true, options: true },
  });
  const covering = waiting.find((job) => covers(job.options, steps));
  if (covering) return { queued: true, jobId: covering.id };

  const job = await db.mapImportJob.create({
    data: {
      realmId,
      kind: MAP_PIPELINE_KIND,
      dryRun: false,
      options: { steps: [...steps], dryRun: false } as Prisma.InputJsonValue,
      requestedBy: userId,
      stage: "Terrain updating",
    },
    select: { id: true },
  });
  kickMapImports(db);
  return { queued: true, jobId: job.id };
}

/** Returns whether a background terrain rebuild job is currently queued or running for `realmId`. */
export async function getTerrainUpdateStatus(
  db: PrismaClient,
  realmId: string
): Promise<{ updating: boolean; jobId: string | null; stage: string | null; percent: number | null }> {
  const active = await db.mapImportJob.findFirst({
    where: { realmId, kind: MAP_PIPELINE_KIND, status: { in: ["queued", "running"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, stage: true, progress: true },
  });
  if (!active) return { updating: false, jobId: null, stage: null, percent: null };
  return {
    updating: true,
    jobId: active.id,
    stage: active.stage ?? "Terrain updating",
    percent: typeof active.progress === "number" ? active.progress : null,
  };
}
