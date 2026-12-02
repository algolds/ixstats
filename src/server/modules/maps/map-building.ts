/**
 * Server-side world-building operations for Batch 3:
 * - Draw a new nation from scratch (with neighbour/coast snapping, optional link or create)
 * - Delete a nation's shape (preview + atomic revertable delete keeping Country record intact)
 * - Recolour a nation shape
 * - Coastline editing (grow/cut land, add/remove islands; clips nations & regions; queues terrain rebuild)
 * - Move/rotate/scale a selected group of nations preserving shared borders
 * - Generate terrain bands in a drawn area blending into surrounding relief
 */
import { randomBytes } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Feature, Geometry } from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import { centroid as turfCentroid } from "@turf/centroid";
import { difference as turfDifference } from "@turf/difference";
import { featureCollection } from "@turf/helpers";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { cleanPolygonGeometry } from "~/lib/maps/map-editor-geom";
import { EARTH_RADIUS_KM, polygonalAreaSqKm } from "~/lib/maps/planet";
import {
  applyCoastlineEdit,
  clipPolygonToMask,
  generateTerrainBandsInArea,
  snapPolygonToNeighborsAndCoast,
  transformAreaPolygons,
  type AreaTransformParams,
  type CoastlineOperation,
  type LocalTerrainOptions,
  type Polygonal,
} from "~/lib/maps/editor/building-geom";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { MAP_PIPELINE_KIND } from "./realm-map-pipeline.job";
import { kickMapImports } from "./map-import.jobs";
import { snapshotRows, withMapChange, type RowRef } from "./map-change-log";

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function isPolygonal(raw: unknown): raw is Polygonal {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const g = raw as { type?: unknown };
  return g.type === "Polygon" || g.type === "MultiPolygon";
}

function geometryMetrics(geometry: Polygonal, radiusKm: number) {
  const feat: Feature<Polygonal> = { type: "Feature", properties: {}, geometry };
  const areaSqKm = Math.round(polygonalAreaSqKm(geometry, radiusKm) * 10) / 10;
  const c = turfCentroid(feat).geometry.coordinates;
  const b = turfBBox(feat);
  return {
    areaSqKm,
    centroid: [c[0] ?? 0, c[1] ?? 0] as [number, number],
    boundingBox: [b[0], b[1], b[2], b[3]] as [number, number, number, number],
  };
}

function slugifyFeatureId(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return `${base || "nation"}_${randomBytes(3).toString("hex")}`;
}

/** Queues a background relief/terrain rebuild job if none is already queued or running for this realm. */
export async function queueTerrainRebuild(
  db: PrismaClient,
  realmId: string,
  userId: string
): Promise<{ queued: boolean; jobId: string | null }> {
  const active = await db.mapImportJob.findFirst({
    where: { realmId, kind: MAP_PIPELINE_KIND, status: { in: ["queued", "running"] } },
    select: { id: true },
  });
  if (active) return { queued: true, jobId: active.id };

  const job = await db.mapImportJob.create({
    data: {
      realmId,
      kind: MAP_PIPELINE_KIND,
      dryRun: false,
      options: { steps: ["relief"], dryRun: false } as Prisma.InputJsonValue,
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

export interface CreateNationShapeInput {
  name: string;
  geometry: Polygonal;
  fillColor?: string;
  snapToleranceDeg?: number;
  countryId?: string | null;
}

/**
 * Draws a new nation shape from scratch on `realmId`, snapping vertices to nearby neighbours and coastlines,
 * and optionally linking it to an existing nation record. Logged as ONE revertable History entry.
 */
export async function createNationShape(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: CreateNationShapeInput
) {
  const cleanInput = cleanPolygonGeometry(input.geometry) as Polygonal | null;
  if (!cleanInput) throw new Error("Drawn shape is not a valid polygon");

  const snapTol = input.snapToleranceDeg ?? 0.25;
  let finalGeom: Polygonal = cleanInput;
  if (snapTol > 0) {
    const refs = await db.mapLayer.findMany({
      where: { realmId, isActive: true, layerType: { in: ["political", "background"] } },
      select: { geometry: true },
    });
    const polyRefs = refs.map((r) => r.geometry).filter(isPolygonal);
    finalGeom = snapPolygonToNeighborsAndCoast(cleanInput, polyRefs, snapTol);
  }

  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const metrics = geometryMetrics(finalGeom, radiusKm);
  const featureId = slugifyFeatureId(input.name);
  const fill = input.fillColor && HEX_COLOR.test(input.fillColor) ? input.fillColor : "#4f7cac";

  const { result: created } = await withMapChange(
    db,
    {
      realmId,
      userId,
      countryId: input.countryId ?? null,
      kind: "nation-created",
      summary: `Drew nation shape "${input.name.trim()}"`,
    },
    [],
    async () => {
      const row = await db.mapLayer.create({
        data: {
          realmId,
          layerType: "political",
          featureId,
          displayName: input.name.trim(),
          countryId: input.countryId ?? null,
          geometry: finalGeom as unknown as Prisma.InputJsonValue,
          properties: { fill, _fillColor: fill } as Prisma.InputJsonValue,
          areaSqKm: metrics.areaSqKm,
          centroid: metrics.centroid as unknown as Prisma.InputJsonValue,
          boundingBox: metrics.boundingBox as unknown as Prisma.InputJsonValue,
          isActive: true,
        },
        select: {
          id: true,
          featureId: true,
          displayName: true,
          countryId: true,
          areaSqKm: true,
          centroid: true,
        },
      });
      return { result: row, created: [{ table: "MapLayer", id: row.id }] };
    }
  );

  if (created.countryId) {
    await syncCountryGeometryFromMapLayer(db, created.countryId).catch(() => undefined);
  }
  await invalidateRealmMap(db, realmId);
  return created;
}

export interface NationDeletionPreview {
  featureId: string;
  displayName: string;
  countryId: string | null;
  countryName: string | null;
  regionCount: number;
  cities: Array<{ id: string; name: string }>;
  pois: Array<{ id: string; name: string }>;
  peaks: Array<{ id: string; name: string }>;
  storyPins: Array<{ id: string; name: string }>;
}

/** Previews what deleting a nation's shape removes/unlinks so the confirmation lists every city & place. */
export async function inspectNationShapeDeletion(
  db: PrismaClient,
  realmId: string,
  featureId: string
): Promise<NationDeletionPreview | null> {
  const shape = await db.mapLayer.findFirst({
    where: { realmId, layerType: "political", featureId, isActive: true },
    select: {
      id: true,
      featureId: true,
      displayName: true,
      countryId: true,
      country: { select: { name: true } },
    },
  });
  if (!shape) return null;

  if (!shape.countryId) {
    return {
      featureId: shape.featureId,
      displayName: shape.displayName ?? shape.featureId,
      countryId: null,
      countryName: null,
      regionCount: 0,
      cities: [],
      pois: [],
      peaks: [],
      storyPins: [],
    };
  }

  const [regionCount, cities, pois, peaks, storyPins] = await Promise.all([
    db.subdivision.count({ where: { countryId: shape.countryId } }),
    db.city.findMany({ where: { countryId: shape.countryId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.pointOfInterest.findMany({ where: { countryId: shape.countryId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.peak.findMany({ where: { countryId: shape.countryId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.storyPin.findMany({ where: { countryId: shape.countryId }, select: { id: true, title: true }, orderBy: { title: "asc" } }),
  ]);

  return {
    featureId: shape.featureId,
    displayName: shape.displayName ?? shape.featureId,
    countryId: shape.countryId,
    countryName: shape.country?.name ?? null,
    regionCount,
    cities,
    pois,
    peaks,
    storyPins: storyPins.map((p) => ({ id: p.id, name: p.title })),
  };
}

/**
 * Deletes a nation's shape and its regions while keeping the Country record intact (shapeless, listed under
 * Needs attention). Unlinks cities, POIs, peaks, and story pins from deleted regions. One revertable History entry.
 */
export async function deleteNationShape(
  db: PrismaClient,
  realmId: string,
  featureId: string,
  userId: string
) {
  const shape = await db.mapLayer.findFirst({
    where: { realmId, layerType: "political", featureId, isActive: true },
    select: { id: true, featureId: true, displayName: true, countryId: true },
  });
  if (!shape) return null;

  const countryId = shape.countryId;
  const subs = countryId
    ? await db.subdivision.findMany({ where: { countryId }, select: { id: true } })
    : [];
  const subIds = subs.map((s) => s.id);

  const [linkedCities, linkedPois, linkedPeaks, linkedPins] =
    countryId && subIds.length > 0
      ? await Promise.all([
          db.city.findMany({ where: { countryId, subdivisionId: { in: subIds } }, select: { id: true } }),
          db.pointOfInterest.findMany({ where: { countryId, subdivisionId: { in: subIds } }, select: { id: true } }),
          db.peak.findMany({ where: { countryId, subdivisionId: { in: subIds } }, select: { id: true } }),
          db.storyPin.findMany({ where: { countryId, subdivisionId: { in: subIds } }, select: { id: true } }),
        ])
      : [[], [], [], []];

  const touches: RowRef[] = [
    { table: "MapLayer", id: shape.id },
    ...subIds.map((id): RowRef => ({ table: "Subdivision", id })),
    ...linkedCities.map((c): RowRef => ({ table: "City", id: c.id })),
    ...linkedPois.map((p): RowRef => ({ table: "PointOfInterest", id: p.id })),
    ...linkedPeaks.map((p): RowRef => ({ table: "Peak", id: p.id })),
    ...linkedPins.map((p): RowRef => ({ table: "StoryPin", id: p.id })),
  ];

  const label = shape.displayName ?? shape.featureId;
  const changeId = await db.$transaction(async (tx) => {
    const before = await snapshotRows(tx, touches);

    if (subIds.length > 0) {
      await tx.city.updateMany({ where: { id: { in: linkedCities.map((c) => c.id) } }, data: { subdivisionId: null } });
      await tx.pointOfInterest.updateMany({ where: { id: { in: linkedPois.map((p) => p.id) } }, data: { subdivisionId: null } });
      await tx.peak.updateMany({ where: { id: { in: linkedPeaks.map((p) => p.id) } }, data: { subdivisionId: null } });
      await tx.storyPin.updateMany({ where: { id: { in: linkedPins.map((p) => p.id) } }, data: { subdivisionId: null } });
      await tx.subdivision.deleteMany({ where: { id: { in: subIds } } });
    }
    await tx.mapLayer.delete({ where: { id: shape.id } });

    const after = await snapshotRows(tx, touches);
    const log = await tx.mapChangeLog.create({
      select: { id: true },
      data: {
        realmId,
        userId,
        countryId,
        kind: "nation-shape-deleted",
        summary: `Deleted shape for "${label}"`,
        features: touches.map((f) => ({ table: f.table, id: f.id })),
        before,
        after,
      },
    });
    return log.id;
  });

  if (countryId) {
    // Sync clears cached geometry/centroid/bbox while keeping the Country record intact (shapeless)
    await syncCountryGeometryFromMapLayer(db, countryId).catch(() => undefined);
  }
  await invalidateRealmMap(db, realmId);

  return {
    changeId,
    deletedFeatureId: shape.featureId,
    deletedRegions: subIds.length,
    unlinkedCount: linkedCities.length + linkedPois.length + linkedPeaks.length + linkedPins.length,
    countryPreserved: !!countryId,
  };
}

/** Recolours a nation's shape in `MapLayer.properties` as ONE revertable History entry. */
export async function recolorNationShape(
  db: PrismaClient,
  realmId: string,
  featureId: string,
  fillColor: string,
  userId: string
) {
  if (!HEX_COLOR.test(fillColor)) {
    throw new Error("Colour must be a 6-digit hex code such as #3b82f6");
  }
  const shape = await db.mapLayer.findFirst({
    where: { realmId, layerType: "political", featureId, isActive: true },
    select: { id: true, displayName: true, countryId: true, properties: true },
  });
  if (!shape) return null;

  const existingProps =
    shape.properties && typeof shape.properties === "object" && !Array.isArray(shape.properties)
      ? (shape.properties as Record<string, Prisma.JsonValue>)
      : {};
  const nextProps = { ...existingProps, fill: fillColor, _fillColor: fillColor };

  await withMapChange(
    db,
    {
      realmId,
      userId,
      countryId: shape.countryId,
      kind: "shape",
      summary: `Recoloured "${shape.displayName ?? featureId}"`,
    },
    [{ table: "MapLayer", id: shape.id }],
    async () => ({
      result: await db.mapLayer.update({
        where: { id: shape.id },
        data: { properties: nextProps as Prisma.InputJsonValue },
      }),
    })
  );

  await invalidateRealmMap(db, realmId);
  return { featureId, fillColor };
}

/**
 * Edits the realm coastline (`grow`, `cut`, `add-island`, `remove-island`), clips affected nations & regions
 * against the new land mask in ONE revertable History entry, and queues a background terrain rebuild.
 */
export async function editRealmCoastline(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: { operation: CoastlineOperation; geometry: Polygonal }
) {
  const editGeom = cleanPolygonGeometry(input.geometry) as Polygonal | null;
  if (!editGeom) throw new Error("Coastline edit shape is not a valid polygon");

  const [landRows, politicalRows] = await Promise.all([
    db.mapLayer.findMany({
      where: { realmId, layerType: "background", isActive: true },
      select: { id: true, featureId: true, geometry: true },
    }),
    db.mapLayer.findMany({
      where: { realmId, layerType: "political", isActive: true },
      select: { id: true, featureId: true, countryId: true, geometry: true },
    }),
  ]);

  const landFeatures = landRows
    .filter((r) => isPolygonal(r.geometry))
    .map((r) => ({ id: r.id, geometry: r.geometry as unknown as Polygonal }));

  const coastResult = applyCoastlineEdit(landFeatures, editGeom, input.operation);
  const shouldClip = input.operation === "cut" || input.operation === "remove-island";

  const clippedPolitical: Array<{ id: string; countryId: string | null; geometry: Polygonal | null }> = [];
  const countryIdsForClip = new Set<string>();
  if (shouldClip) {
    for (const p of politicalRows) {
      if (!isPolygonal(p.geometry)) continue;
      const clipped = clipPolygonToMask(p.geometry, coastResult.landMask);
      if (JSON.stringify(clipped) !== JSON.stringify(p.geometry)) {
        clippedPolitical.push({ id: p.id, countryId: p.countryId, geometry: clipped });
        if (p.countryId) countryIdsForClip.add(p.countryId);
      }
    }
  }

  const subdivisions =
    countryIdsForClip.size > 0
      ? await db.subdivision.findMany({
          where: { countryId: { in: [...countryIdsForClip] } },
          select: { id: true, geometry: true },
        })
      : [];
  const clippedSubs: Array<{ id: string; geometry: Polygonal | null }> = [];
  for (const s of subdivisions) {
    if (!isPolygonal(s.geometry)) continue;
    const clipped = clipPolygonToMask(s.geometry, coastResult.landMask);
    if (JSON.stringify(clipped) !== JSON.stringify(s.geometry)) {
      clippedSubs.push({ id: s.id, geometry: clipped });
    }
  }

  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const existingTouches: RowRef[] = [
    ...coastResult.updated.map((u): RowRef => ({ table: "MapLayer", id: u.id })),
    ...coastResult.removedIds.map((id): RowRef => ({ table: "MapLayer", id })),
    ...clippedPolitical.map((p): RowRef => ({ table: "MapLayer", id: p.id })),
    ...clippedSubs.map((s): RowRef => ({ table: "Subdivision", id: s.id })),
  ];

  const verb = {
    grow: "Grew coastline",
    cut: "Cut coastline",
    "add-island": "Added island",
    "remove-island": "Removed island",
  }[input.operation];

  const changeId = await db.$transaction(async (tx) => {
    const before = await snapshotRows(tx, existingTouches);
    const createdRefs: RowRef[] = [];

    for (const u of coastResult.updated) {
      const m = geometryMetrics(u.geometry, radiusKm);
      await tx.mapLayer.update({
        where: { id: u.id },
        data: {
          geometry: u.geometry as unknown as Prisma.InputJsonValue,
          areaSqKm: m.areaSqKm,
          centroid: m.centroid as unknown as Prisma.InputJsonValue,
          boundingBox: m.boundingBox as unknown as Prisma.InputJsonValue,
        },
      });
    }
    for (const id of coastResult.removedIds) {
      await tx.mapLayer.delete({ where: { id } });
    }
    for (const geom of coastResult.added) {
      const m = geometryMetrics(geom, radiusKm);
      const created = await tx.mapLayer.create({
        select: { id: true },
        data: {
          realmId,
          layerType: "background",
          featureId: `island_${randomBytes(4).toString("hex")}`,
          displayName: "Island",
          geometry: geom as unknown as Prisma.InputJsonValue,
          properties: {} as Prisma.InputJsonValue,
          areaSqKm: m.areaSqKm,
          centroid: m.centroid as unknown as Prisma.InputJsonValue,
          boundingBox: m.boundingBox as unknown as Prisma.InputJsonValue,
          isActive: true,
        },
      });
      createdRefs.push({ table: "MapLayer", id: created.id });
    }

    for (const p of clippedPolitical) {
      if (!p.geometry) {
        await tx.mapLayer.delete({ where: { id: p.id } });
      } else {
        const m = geometryMetrics(p.geometry, radiusKm);
        await tx.mapLayer.update({
          where: { id: p.id },
          data: {
            geometry: p.geometry as unknown as Prisma.InputJsonValue,
            areaSqKm: m.areaSqKm,
            centroid: m.centroid as unknown as Prisma.InputJsonValue,
            boundingBox: m.boundingBox as unknown as Prisma.InputJsonValue,
          },
        });
      }
    }
    for (const s of clippedSubs) {
      if (!s.geometry) {
        await tx.subdivision.delete({ where: { id: s.id } });
      } else {
        await tx.subdivision.update({
          where: { id: s.id },
          data: { geometry: s.geometry as unknown as Prisma.InputJsonValue },
        });
      }
    }

    const allRefs = [...existingTouches, ...createdRefs];
    for (const c of createdRefs) before[`${c.table}:${c.id}`] = null;
    const after = await snapshotRows(tx, allRefs);

    const log = await tx.mapChangeLog.create({
      select: { id: true },
      data: {
        realmId,
        userId,
        countryId: null,
        kind: "coastline",
        summary: verb,
        features: allRefs.map((f) => ({ table: f.table, id: f.id })),
        before,
        after,
      },
    });
    return log.id;
  });

  for (const cid of countryIdsForClip) {
    await syncCountryGeometryFromMapLayer(db, cid).catch(() => undefined);
  }
  await invalidateRealmMap(db, realmId);
  const terrain = await queueTerrainRebuild(db, realmId, userId).catch(() => ({
    queued: false,
    jobId: null,
  }));

  return {
    changeId,
    clippedNations: clippedPolitical.length,
    clippedRegions: clippedSubs.length,
    terrainUpdating: terrain.queued,
    terrainJobId: terrain.jobId,
  };
}

/**
 * Moves, rotates, or scales a selected group of nations (and their regions) around ONE shared pivot,
 * preserving every shared border vertex identically. Logged as ONE revertable History entry.
 */
export async function transformSelectedNations(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: AreaTransformParams & { featureIds: string[] }
) {
  const political = await db.mapLayer.findMany({
    where: {
      realmId,
      layerType: "political",
      isActive: true,
      featureId: { in: input.featureIds },
    },
    select: { id: true, featureId: true, countryId: true, geometry: true },
  });
  const polyNations = political
    .filter((p) => isPolygonal(p.geometry))
    .map((p) => ({ id: p.id, kind: "layer" as const, countryId: p.countryId, geometry: p.geometry as unknown as Polygonal }));
  if (polyNations.length === 0) throw new Error("Select at least one nation shape to transform");

  const countryIds = polyNations.flatMap((p) => (p.countryId ? [p.countryId] : []));
  const subs =
    countryIds.length > 0
      ? await db.subdivision.findMany({
          where: { countryId: { in: countryIds } },
          select: { id: true, geometry: true },
        })
      : [];
  const polySubs = subs
    .filter((s) => isPolygonal(s.geometry))
    .map((s) => ({ id: s.id, kind: "sub" as const, geometry: s.geometry as unknown as Polygonal }));

  // Compute one shared pivot across the selected nations, then apply the exact same transform to nations + their regions
  const combined = [...polyNations, ...polySubs];
  const nationPivot = (() => {
    const fc = featureCollection(
      polyNations.map((n): Feature<Polygonal> => ({ type: "Feature", properties: {}, geometry: n.geometry }))
    );
    const c = turfCentroid(fc).geometry.coordinates;
    return [c[0] ?? 0, c[1] ?? 0] as [number, number];
  })();
  const transformed = transformAreaPolygons(combined, { ...input, pivot: input.pivot ?? nationPivot });
  const byId = new Map(transformed.map((t) => [t.id, t.geometry]));

  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const touches: RowRef[] = [
    ...polyNations.map((n): RowRef => ({ table: "MapLayer", id: n.id })),
    ...polySubs.map((s): RowRef => ({ table: "Subdivision", id: s.id })),
  ];

  const changeId = await db.$transaction(async (tx) => {
    const before = await snapshotRows(tx, touches);
    for (const n of polyNations) {
      const next = byId.get(n.id)!;
      const m = geometryMetrics(next, radiusKm);
      await tx.mapLayer.update({
        where: { id: n.id },
        data: {
          geometry: next as unknown as Prisma.InputJsonValue,
          areaSqKm: m.areaSqKm,
          centroid: m.centroid as unknown as Prisma.InputJsonValue,
          boundingBox: m.boundingBox as unknown as Prisma.InputJsonValue,
        },
      });
    }
    for (const s of polySubs) {
      const next = byId.get(s.id)!;
      await tx.subdivision.update({
        where: { id: s.id },
        data: { geometry: next as unknown as Prisma.InputJsonValue },
      });
    }
    const after = await snapshotRows(tx, touches);
    const log = await tx.mapChangeLog.create({
      select: { id: true },
      data: {
        realmId,
        userId,
        countryId: null,
        kind: "area-transform",
        summary: `Transformed ${polyNations.length} nation${polyNations.length === 1 ? "" : "s"}`,
        features: touches.map((f) => ({ table: f.table, id: f.id })),
        before,
        after,
      },
    });
    return log.id;
  });

  for (const cid of new Set(countryIds)) {
    await syncCountryGeometryFromMapLayer(db, cid).catch(() => undefined);
  }
  await invalidateRealmMap(db, realmId);

  return { changeId, transformedNations: polyNations.length, transformedRegions: polySubs.length };
}

/**
 * Generates altitude bands strictly inside `areaGeometry`, blending into surrounding elevation along the
 * perimeter. Clips existing overlapping altitude rows outside the area, writes new bands in ONE revertable
 * History entry, and queues a background relief rebuild.
 */
export async function generateTerrainInArea(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: LocalTerrainOptions & { areaGeometry: Polygonal }
) {
  const area = cleanPolygonGeometry(input.areaGeometry) as Polygonal | null;
  if (!area) throw new Error("Terrain area is not a valid polygon");

  const bands = generateTerrainBandsInArea(area, input);
  if (bands.length === 0) throw new Error("Drawn area is too small to generate terrain");

  const existingAltitudes = await db.mapLayer.findMany({
    where: { realmId, layerType: "altitudes", isActive: true },
    select: { id: true, geometry: true },
  });

  const areaFeat: Feature<Polygonal> = { type: "Feature", properties: {}, geometry: area };
  const clippedExisting: Array<{ id: string; geometry: Polygonal | null }> = [];
  for (const row of existingAltitudes) {
    if (!isPolygonal(row.geometry)) continue;
    try {
      const diff = turfDifference(
        featureCollection([{ type: "Feature", properties: {}, geometry: row.geometry as Geometry } as Feature<Polygonal>, areaFeat])
      ) as Feature<Polygonal> | null;
      const nextGeom = diff?.geometry ? (cleanPolygonGeometry(diff.geometry) as Polygonal | null) : null;
      if (JSON.stringify(nextGeom) !== JSON.stringify(row.geometry)) {
        clippedExisting.push({ id: row.id, geometry: nextGeom });
      }
    } catch {
      // Leave untouched if geometry cannot be differenced cleanly
    }
  }

  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const existingTouches: RowRef[] = clippedExisting.map((c) => ({ table: "MapLayer", id: c.id }));

  const changeId = await db.$transaction(async (tx) => {
    const before = await snapshotRows(tx, existingTouches);
    const createdRefs: RowRef[] = [];

    for (const c of clippedExisting) {
      if (!c.geometry) {
        await tx.mapLayer.delete({ where: { id: c.id } });
      } else {
        const m = geometryMetrics(c.geometry, radiusKm);
        await tx.mapLayer.update({
          where: { id: c.id },
          data: {
            geometry: c.geometry as unknown as Prisma.InputJsonValue,
            areaSqKm: m.areaSqKm,
            centroid: m.centroid as unknown as Prisma.InputJsonValue,
            boundingBox: m.boundingBox as unknown as Prisma.InputJsonValue,
          },
        });
      }
    }

    for (const band of bands) {
      const m = geometryMetrics(band.geometry, radiusKm);
      const created = await tx.mapLayer.create({
        select: { id: true },
        data: {
          realmId,
          layerType: "altitudes",
          featureId: `${band.featureId}_${randomBytes(2).toString("hex")}`,
          displayName: `${band.elevationMin}–${band.elevationMax} m`,
          geometry: band.geometry as unknown as Prisma.InputJsonValue,
          properties: {
            zone: band.zone,
            zoneId: band.zone,
            elevationMin: band.elevationMin,
            elevationMax: band.elevationMax,
            fill: band.fill,
          } as Prisma.InputJsonValue,
          areaSqKm: m.areaSqKm,
          centroid: m.centroid as unknown as Prisma.InputJsonValue,
          boundingBox: m.boundingBox as unknown as Prisma.InputJsonValue,
          isActive: true,
        },
      });
      createdRefs.push({ table: "MapLayer", id: created.id });
    }

    const allRefs = [...existingTouches, ...createdRefs];
    for (const c of createdRefs) before[`${c.table}:${c.id}`] = null;
    const after = await snapshotRows(tx, allRefs);

    const log = await tx.mapChangeLog.create({
      select: { id: true },
      data: {
        realmId,
        userId,
        countryId: null,
        kind: "terrain-area",
        summary: `Generated terrain (${bands.length} elevation bands)`,
        features: allRefs.map((f) => ({ table: f.table, id: f.id })),
        before,
        after,
      },
    });
    return log.id;
  });

  await invalidateRealmMap(db, realmId);
  const terrain = await queueTerrainRebuild(db, realmId, userId).catch(() => ({
    queued: false,
    jobId: null,
  }));

  return {
    changeId,
    bandCount: bands.length,
    terrainUpdating: terrain.queued,
    terrainJobId: terrain.jobId,
  };
}
