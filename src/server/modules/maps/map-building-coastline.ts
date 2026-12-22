/**
 * Cross-layer coastline editing (Batch 3 + Plan 474):
 * - Grow / add-island automatically seeds canonical `zone_0` lowlands (`ELEVATION_ZONES[0]`).
 * - Cut / remove-island clips `altitudes`, `climate`, `rivers`, `lakes`, `icecaps`, `political`, and `Subdivision`
 *   (recomputing `Subdivision.areaSqKm`) while preserving stranded places for Needs Attention.
 */
import { randomBytes } from "crypto";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { ELEVATION_ZONES } from "~/lib/maps/elevation-config";
import { cleanPolygonGeometry } from "~/lib/maps/map-editor-geom";
import { EARTH_RADIUS_KM, polygonalAreaSqKm } from "~/lib/maps/planet";
import {
  applyCoastlineEdit,
  bboxesOverlap,
  subtractArea,
  subtractLineFromArea,
  unionPolygons,
  type CoastlineOperation,
  type LinearGeom,
  type Polygonal,
} from "~/lib/maps/editor/building-geom";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { isDraftRealm } from "./map-draft-guard";
import { LONG_TX, snapshotRows, type RowRef } from "./map-change-log";
import {
  WRITE_BATCH_SIZE,
  createMapLayersBatched,
  deleteMapLayersBatched,
  deleteSubdivisionsBatched,
  fetchMapLayersInEnvelope,
  geometryMetrics,
  isLinear,
  isPolygonal,
  lineMetrics,
  lockUnchangedRows,
  queueTerrainRebuild,
  refuseDraftWithDependents,
  runInChunks,
  toInputJson,
} from "./map-building-shared";

const PHYSICAL_CUT_LAYERS = ["altitudes", "climate", "rivers", "lakes", "icecaps"];

interface ClippedPhysicalRow {
  id: string;
  geometry: Polygonal | LinearGeom | null;
}

/**
 * Edits the realm coastline (`grow`, `cut`, `add-island`, `remove-island`), keeps physical layers & borders
 * synchronized in ONE revertable History entry, and queues a background terrain rebuild.
 */
export async function editRealmCoastline(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: { operation: CoastlineOperation; geometry: Polygonal },
  options?: { canDeleteShape?: boolean }
) {
  const editGeom = cleanPolygonGeometry(input.geometry);
  if (!isPolygonal(editGeom)) throw new Error("Coastline edit shape is not a valid polygon");

  const shouldClip = input.operation === "cut" || input.operation === "remove-island";
  const [landRows, anyLandRow, politicalRows, physicalRows] = await Promise.all([
    fetchMapLayersInEnvelope(db, realmId, ["background"], [editGeom], { limit: 10_000 }),
    shouldClip
      ? db.mapLayer.findFirst({
          where: { realmId, layerType: "background", isActive: true },
          select: { id: true },
        })
      : Promise.resolve({ id: "unused" }),
    shouldClip
      ? fetchMapLayersInEnvelope(db, realmId, ["political"], [editGeom], { limit: 5_000 })
      : Promise.resolve([]),
    shouldClip
      ? fetchMapLayersInEnvelope(db, realmId, PHYSICAL_CUT_LAYERS, [editGeom], { limit: 50_000 })
      : Promise.resolve([]),
  ]);

  const landFeatures = landRows.flatMap((r) =>
    isPolygonal(r.geometry) ? [{ id: r.id, geometry: r.geometry }] : []
  );

  if (shouldClip && landFeatures.length === 0 && !anyLandRow) {
    throw new Error("This realm has no land layer to cut from");
  }
  const coastResult = applyCoastlineEdit(landFeatures, editGeom, input.operation, {
    includeLandMask: false,
  });

  // On grow/add-island, seed canonical zone_0 lowlands for newly added land so DEM/relief/Terrain detect it.
  let seededLowlandGeom: Polygonal | null = null;
  if (!shouldClip) {
    const overlappingLand = landFeatures
      .filter((f) => bboxesOverlap(f.geometry, editGeom))
      .map((f) => f.geometry);
    const existingMask = overlappingLand.length > 0 ? unionPolygons(overlappingLand) : null;
    seededLowlandGeom = existingMask ? subtractArea(editGeom, existingMask) : editGeom;
  }

  const clippedPhysical: ClippedPhysicalRow[] = [];
  if (shouldClip) {
    for (const phys of physicalRows) {
      if (isPolygonal(phys.geometry)) {
        const clipped = subtractArea(phys.geometry, editGeom);
        if (clipped !== phys.geometry) clippedPhysical.push({ id: phys.id, geometry: clipped });
      } else if (isLinear(phys.geometry)) {
        const clipped = subtractLineFromArea(phys.geometry, editGeom);
        if (clipped !== phys.geometry) clippedPhysical.push({ id: phys.id, geometry: clipped });
      }
    }
  }

  const clippedPolitical: Array<{ id: string; countryId: string | null; geometry: Polygonal | null }> = [];
  const countryIdsForClip = new Set<string>();
  if (shouldClip) {
    for (const p of politicalRows) {
      if (!isPolygonal(p.geometry)) continue;
      const clipped = subtractArea(p.geometry, editGeom);
      if (clipped !== p.geometry) {
        clippedPolitical.push({ id: p.id, countryId: p.countryId, geometry: clipped });
        if (p.countryId) countryIdsForClip.add(p.countryId);
      }
    }
  }

  if (options?.canDeleteShape === false && clippedPolitical.some((p) => p.geometry === null)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        'You need the "Delete nation shapes" permission from the realm founder to erase an entire nation shape with a coastline cut',
    });
  }

  const inDraft = await isDraftRealm(db, realmId);
  if (inDraft) {
    await refuseDraftWithDependents(db, [...countryIdsForClip], "Cutting the coast of nations");
  }
  const subdivisions =
    !inDraft && countryIdsForClip.size > 0
      ? await db.subdivision.findMany({
          where: { countryId: { in: [...countryIdsForClip] } },
          select: { id: true, geometry: true, updatedAt: true },
        })
      : [];
  const clippedSubs: Array<{ id: string; geometry: Polygonal | null }> = [];
  for (const s of subdivisions) {
    if (!isPolygonal(s.geometry)) continue;
    const clipped = subtractArea(s.geometry, editGeom);
    if (clipped !== s.geometry) clippedSubs.push({ id: s.id, geometry: clipped });
  }

  const deletedSubIds = clippedSubs.filter((s) => !s.geometry).map((s) => s.id);
  const [coastCities, coastPois, coastPeaks, coastPins] =
    !inDraft && deletedSubIds.length > 0
      ? await Promise.all([
          db.city?.findMany
            ? db.city.findMany({ where: { subdivisionId: { in: deletedSubIds } }, select: { id: true } })
            : Promise.resolve([]),
          db.pointOfInterest?.findMany
            ? db.pointOfInterest.findMany({
                where: { subdivisionId: { in: deletedSubIds } },
                select: { id: true },
              })
            : Promise.resolve([]),
          db.peak?.findMany
            ? db.peak.findMany({ where: { subdivisionId: { in: deletedSubIds } }, select: { id: true } })
            : Promise.resolve([]),
          db.storyPin?.findMany
            ? db.storyPin.findMany({
                where: { subdivisionId: { in: deletedSubIds } },
                select: { id: true },
              })
            : Promise.resolve([]),
        ])
      : [[], [], [], []];

  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const existingTouches: RowRef[] = [
    ...coastResult.updated.map((u): RowRef => ({ table: "MapLayer", id: u.id })),
    ...coastResult.removedIds.map((id): RowRef => ({ table: "MapLayer", id })),
    ...clippedPhysical.map((p): RowRef => ({ table: "MapLayer", id: p.id })),
    ...clippedPolitical.map((p): RowRef => ({ table: "MapLayer", id: p.id })),
    ...clippedSubs.map((s): RowRef => ({ table: "Subdivision", id: s.id })),
    ...coastCities.map((c): RowRef => ({ table: "City", id: c.id })),
    ...coastPois.map((p): RowRef => ({ table: "PointOfInterest", id: p.id })),
    ...coastPeaks.map((p): RowRef => ({ table: "Peak", id: p.id })),
    ...coastPins.map((p): RowRef => ({ table: "StoryPin", id: p.id })),
  ];

  const verb = {
    grow: "Grew coastline",
    cut: "Cut coastline",
    "add-island": "Added island",
    "remove-island": "Removed island",
  }[input.operation];

  const deletedLayerIds = [
    ...coastResult.removedIds,
    ...clippedPhysical.filter((p) => !p.geometry).map((p) => p.id),
    ...clippedPolitical.filter((p) => !p.geometry).map((p) => p.id),
  ];
  const updatedPhysical = clippedPhysical.filter(
    (p): p is { id: string; geometry: Polygonal | LinearGeom } => p.geometry !== null
  );
  const updatedPolitical = clippedPolitical.filter(
    (p): p is { id: string; countryId: string | null; geometry: Polygonal } => p.geometry !== null
  );
  const updatedSubs = clippedSubs.filter(
    (s): s is { id: string; geometry: Polygonal } => s.geometry !== null
  );

  const newLayerRows: Prisma.MapLayerUncheckedCreateInput[] = coastResult.added.map((geom) => {
    const m = geometryMetrics(geom, radiusKm);
    return {
      realmId,
      layerType: "background",
      featureId: `island_${randomBytes(4).toString("hex")}`,
      displayName: "Island",
      geometry: toInputJson(geom),
      properties: {} as Prisma.InputJsonValue,
      areaSqKm: m.areaSqKm,
      centroid: toInputJson(m.centroid),
      boundingBox: toInputJson(m.boundingBox),
      isActive: true,
    };
  });
  if (seededLowlandGeom) {
    const z0 = ELEVATION_ZONES[0]!;
    const m = geometryMetrics(seededLowlandGeom, radiusKm);
    newLayerRows.push({
      realmId,
      layerType: "altitudes",
      featureId: `coast_zone_0_${randomBytes(4).toString("hex")}`,
      displayName: `${z0.elevationMin}–${z0.elevationMax} m`,
      geometry: toInputJson(seededLowlandGeom),
      properties: {
        zone: z0.zoneId,
        zoneId: z0.zoneId,
        elevationMin: z0.elevationMin,
        elevationMax: z0.elevationMax,
        fill: z0.color,
      } as Prisma.InputJsonValue,
      areaSqKm: m.areaSqKm,
      centroid: toInputJson(m.centroid),
      boundingBox: toInputJson(m.boundingBox),
      isActive: true,
    });
  }

  const changeId = await db.$transaction(async (tx) => {
    await lockUnchangedRows(tx, {
      MapLayer: [...landRows, ...politicalRows, ...physicalRows],
      Subdivision: subdivisions,
    });
    const before = await snapshotRows(tx, existingTouches);

    await deleteMapLayersBatched(tx, deletedLayerIds);
    await runInChunks(coastResult.updated, WRITE_BATCH_SIZE, async (u) => {
      const m = geometryMetrics(u.geometry, radiusKm);
      await tx.mapLayer.update({
        where: { id: u.id },
        data: {
          geometry: toInputJson(u.geometry),
          areaSqKm: m.areaSqKm,
          centroid: toInputJson(m.centroid),
          boundingBox: toInputJson(m.boundingBox),
        },
      });
    });
    await runInChunks(updatedPhysical, WRITE_BATCH_SIZE, async (p) => {
      if (isPolygonal(p.geometry)) {
        const m = geometryMetrics(p.geometry, radiusKm);
        await tx.mapLayer.update({
          where: { id: p.id },
          data: {
            geometry: toInputJson(p.geometry),
            areaSqKm: m.areaSqKm,
            centroid: toInputJson(m.centroid),
            boundingBox: toInputJson(m.boundingBox),
          },
        });
      } else {
        const m = lineMetrics(p.geometry);
        await tx.mapLayer.update({
          where: { id: p.id },
          data: {
            geometry: toInputJson(p.geometry),
            centroid: toInputJson(m.centroid),
            boundingBox: toInputJson(m.boundingBox),
          },
        });
      }
    });
    await runInChunks(updatedPolitical, WRITE_BATCH_SIZE, async (p) => {
      const m = geometryMetrics(p.geometry, radiusKm);
      await tx.mapLayer.update({
        where: { id: p.id },
        data: {
          geometry: toInputJson(p.geometry),
          areaSqKm: m.areaSqKm,
          centroid: toInputJson(m.centroid),
          boundingBox: toInputJson(m.boundingBox),
        },
      });
    });

    const createdIds = await createMapLayersBatched(tx, newLayerRows);
    const createdRefs: RowRef[] = createdIds.map((id) => ({ table: "MapLayer", id }));

    // Never silently delete player places on coastline cut; unlink deleted subdivisions so Needs Attention flags them.
    if (deletedSubIds.length > 0) {
      const unlinkTasks: Promise<unknown>[] = [];
      if (coastCities.length > 0) {
        unlinkTasks.push(
          tx.city.updateMany({
            where: { id: { in: coastCities.map((c) => c.id) } },
            data: { subdivisionId: null },
          })
        );
      }
      if (coastPois.length > 0) {
        unlinkTasks.push(
          tx.pointOfInterest.updateMany({
            where: { id: { in: coastPois.map((p) => p.id) } },
            data: { subdivisionId: null },
          })
        );
      }
      if (coastPeaks.length > 0) {
        unlinkTasks.push(
          tx.peak.updateMany({
            where: { id: { in: coastPeaks.map((p) => p.id) } },
            data: { subdivisionId: null },
          })
        );
      }
      if (coastPins.length > 0) {
        unlinkTasks.push(
          tx.storyPin.updateMany({
            where: { id: { in: coastPins.map((p) => p.id) } },
            data: { subdivisionId: null },
          })
        );
      }
      if (unlinkTasks.length > 0) await Promise.all(unlinkTasks);
    }

    await deleteSubdivisionsBatched(tx, deletedSubIds);
    await runInChunks(updatedSubs, WRITE_BATCH_SIZE, async (s) => {
      const nextArea = Math.round(polygonalAreaSqKm(s.geometry, radiusKm) * 10) / 10;
      await tx.subdivision.update({
        where: { id: s.id },
        data: { geometry: toInputJson(s.geometry), areaSqKm: nextArea },
      });
    });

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
  }, LONG_TX);

  if (!inDraft && countryIdsForClip.size > 0) {
    await runInChunks([...countryIdsForClip], 5, async (cid) => {
      await syncCountryGeometryFromMapLayer(db, cid).catch(() => undefined);
    });
  }
  await invalidateRealmMap(db, realmId);
  const terrain = inDraft
    ? { queued: false, jobId: null }
    : await queueTerrainRebuild(db, realmId, userId).catch(() => ({
        queued: false,
        jobId: null,
      }));

  return {
    changeId,
    clippedNations: clippedPolitical.length,
    clippedRegions: clippedSubs.length,
    clippedPhysical: clippedPhysical.length,
    terrainUpdating: terrain.queued,
    terrainJobId: terrain.jobId,
  };
}
