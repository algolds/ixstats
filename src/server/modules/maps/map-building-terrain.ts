/**
 * Local terrain generation inside a drawn area (Batch 3 + Plan 474).
 */
import { randomBytes } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { cleanPolygonGeometry } from "~/lib/maps/map-editor-geom";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";
import {
  bboxesOverlap,
  generateTerrainBandsInArea,
  subtractArea,
  unionPolygons,
  type LocalTerrainOptions,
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
  fetchMapLayersInEnvelope,
  geometryMetrics,
  isPolygonal,
  lockUnchangedRows,
  queueTerrainRebuild,
  runInChunks,
  toInputJson,
} from "./map-building-shared";

/**
 * Generates canonical altitude bands strictly inside `areaGeometry`, blending into surrounding elevation along the
 * perimeter. Clips existing overlapping altitude rows outside the area, writes new bands in ONE revertable
 * History entry, and queues a background relief rebuild.
 */
export async function generateTerrainInArea(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: LocalTerrainOptions & { areaGeometry: Polygonal }
) {
  const area = cleanPolygonGeometry(input.areaGeometry);
  if (!isPolygonal(area)) throw new Error("Terrain area is not a valid polygon");

  const [landRows, existingAltitudes] = await Promise.all([
    fetchMapLayersInEnvelope(db, realmId, ["background"], [area], { limit: 10_000 }),
    fetchMapLayersInEnvelope(db, realmId, ["altitudes"], [area], { limit: 50_000 }),
  ]);
  const landGeoms = landRows.flatMap((r) =>
    isPolygonal(r.geometry) && bboxesOverlap(r.geometry, area) ? [r.geometry] : []
  );
  const landMask = landGeoms.length > 0 ? unionPolygons(landGeoms) : null;

  const bands = generateTerrainBandsInArea(area, { ...input, landMask });
  if (bands.length === 0) throw new Error("Drawn area has no land inside it to generate terrain");

  const clippedExisting: Array<{ id: string; geometry: Polygonal | null }> = [];
  for (const row of existingAltitudes) {
    if (!isPolygonal(row.geometry)) continue;
    const nextGeom = subtractArea(row.geometry, area);
    if (nextGeom !== row.geometry) {
      clippedExisting.push({ id: row.id, geometry: nextGeom });
    }
  }

  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const existingTouches: RowRef[] = clippedExisting.map((c) => ({ table: "MapLayer", id: c.id }));

  const deletedIds = clippedExisting.filter((c) => !c.geometry).map((c) => c.id);
  const updatedRows = clippedExisting.filter(
    (c): c is { id: string; geometry: Polygonal } => c.geometry !== null
  );
  const newBandRows: Prisma.MapLayerUncheckedCreateInput[] = bands.map((band) => {
    const m = geometryMetrics(band.geometry, radiusKm);
    return {
      realmId,
      layerType: "altitudes",
      featureId: `${band.featureId}_${randomBytes(2).toString("hex")}`,
      displayName: `${band.elevationMin}–${band.elevationMax} m`,
      geometry: toInputJson(band.geometry),
      properties: {
        zone: band.zone,
        zoneId: band.zone,
        elevationMin: band.elevationMin,
        elevationMax: band.elevationMax,
        fill: band.fill,
      } as Prisma.InputJsonValue,
      areaSqKm: m.areaSqKm,
      centroid: toInputJson(m.centroid),
      boundingBox: toInputJson(m.boundingBox),
      isActive: true,
    };
  });

  const changeId = await db.$transaction(async (tx) => {
    await lockUnchangedRows(tx, { MapLayer: [...landRows, ...existingAltitudes] });
    const before = await snapshotRows(tx, existingTouches);

    await deleteMapLayersBatched(tx, deletedIds);
    await runInChunks(updatedRows, WRITE_BATCH_SIZE, async (c) => {
      const m = geometryMetrics(c.geometry, radiusKm);
      await tx.mapLayer.update({
        where: { id: c.id },
        data: {
          geometry: toInputJson(c.geometry),
          areaSqKm: m.areaSqKm,
          centroid: toInputJson(m.centroid),
          boundingBox: toInputJson(m.boundingBox),
        },
      });
    });

    const createdIds = await createMapLayersBatched(tx, newBandRows);
    const createdRefs: RowRef[] = createdIds.map((id) => ({ table: "MapLayer", id }));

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
  }, LONG_TX);

  const inDraft = await isDraftRealm(db, realmId).catch(() => false);
  await invalidateRealmMap(db, realmId);
  const terrain = inDraft
    ? { queued: false, jobId: null }
    : await queueTerrainRebuild(db, realmId, userId).catch(() => ({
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
