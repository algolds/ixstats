/**
 * Region-scoped Continent Creator server mutation (Plan 474):
 * Expands an active realm (including realms with existing player claims) or a map draft with a new
 * UPG v2 fractal continent or regenerates canonical physical terrain strictly inside a drawn area.
 * Protects all existing claimed nations and lands as ONE revertable MapChangeLog entry.
 */
import { randomBytes } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { cleanPolygonGeometry } from "~/lib/maps/map-editor-geom";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";
import {
  bboxesOverlap,
  polygonsOverlapArea,
  subtractArea,
  subtractLineFromArea,
  unionPolygons,
  type LinearGeom,
  type Polygonal,
} from "~/lib/maps/editor/building-geom-ops";
import {
  generateContinentPatch,
  type ContinentPatchMode,
  type ContinentPatchParams,
} from "~/lib/worldgen/continent-patch";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { isDraftRealm } from "./map-draft-guard";
import { LONG_TX, snapshotRows, type RowRef } from "./map-change-log";
import {
  WRITE_BATCH_SIZE,
  createMapLayersBatched,
  deleteMapLayersBatched,
  geometryMetrics,
  isLinear,
  isPolygonal,
  lineMetrics,
  queueTerrainRebuild,
  runInChunks,
  slugifyFeatureId,
  toInputJson,
} from "./map-building-shared";

export interface ApplyContinentPatchInput extends ContinentPatchParams {
  areaGeometry: Polygonal;
  sketchedCoastline?: Polygonal | null;
  mode: ContinentPatchMode;
  continentName?: string;
}

/**
 * Generates and applies a region-scoped continent or terrain patch onto `realmId` in ONE revertable
 * MapChangeLog entry, refusing any overlap with existing claimed nations in `"new-continent"` mode.
 */
export async function applyContinentPatch(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: ApplyContinentPatchInput
) {
  const area = cleanPolygonGeometry(input.areaGeometry);
  if (!isPolygonal(area)) throw new Error("Drawn continent area is not a valid polygon");

  const sketched = input.sketchedCoastline ? cleanPolygonGeometry(input.sketchedCoastline) : null;
  const sketchedPoly = isPolygonal(sketched) ? sketched : null;

  const targetClipTypes: string[] = ["altitudes"];
  if (input.includeClimate ?? input.mode === "new-continent") targetClipTypes.push("climate");
  if (input.includeRivers ?? input.mode === "new-continent") targetClipTypes.push("rivers");
  if (input.includeLakes ?? input.mode === "new-continent") targetClipTypes.push("lakes");

  const [landRows, politicalRows, existingPhysical] = await Promise.all([
    db.mapLayer.findMany({
      where: { realmId, layerType: "background", isActive: true },
      select: { id: true, geometry: true },
      take: 10_000,
    }),
    db.mapLayer.findMany({
      where: { realmId, layerType: "political", isActive: true },
      select: { id: true, featureId: true, displayName: true, countryId: true, geometry: true },
      take: 5000,
    }),
    db.mapLayer.findMany({
      where: { realmId, layerType: { in: targetClipTypes }, isActive: true },
      select: { id: true, layerType: true, geometry: true },
      take: 50_000,
    }),
  ]);

  // Claimed-nation non-overlap guard for new-continent mode: never overwrite or overlap an active player nation.
  if (input.mode === "new-continent") {
    const checkGeom = sketchedPoly ?? area;
    for (const pol of politicalRows) {
      if (!pol.countryId || !isPolygonal(pol.geometry)) continue;
      if (polygonsOverlapArea(checkGeom, pol.geometry)) {
        throw new Error(
          `Drawn continent area overlaps existing claimed nation "${pol.displayName ?? pol.featureId}". Draw in open ocean or unclaimed space.`
        );
      }
    }
  }

  const existingLandGeoms = landRows.flatMap((r) =>
    isPolygonal(r.geometry) && bboxesOverlap(r.geometry, area) ? [r.geometry] : []
  );
  const existingLandPolygon = existingLandGeoms.length > 0 ? unionPolygons(existingLandGeoms) : null;
  const claimedGeoms = politicalRows.flatMap((p) =>
    p.countryId && isPolygonal(p.geometry) ? [p.geometry] : []
  );

  const patch = generateContinentPatch({
    areaPolygon: area,
    sketchedCoastline: sketchedPoly,
    mode: input.mode,
    existingLandPolygon: input.mode === "terrain-only" ? existingLandPolygon : null,
    excludePolygons: input.mode === "new-continent" ? claimedGeoms : [],
    params: {
      seed: input.seed,
      reliefStrength: input.reliefStrength,
      mountainChains: input.mountainChains,
      surroundingElevationM: input.surroundingElevationM,
      islandShare: input.islandShare,
      coastlineComplexity: input.coastlineComplexity,
      includeClimate: input.includeClimate,
      includeRivers: input.includeRivers,
      includeLakes: input.includeLakes,
      includeNations: input.includeNations,
      nationCount: input.nationCount,
      cellCount: input.cellCount,
    },
  });

  if (input.mode === "new-continent" && patch.layers.background.features.length === 0) {
    throw new Error("Could not generate landmass inside the drawn area");
  }
  if (patch.layers.altitudes.features.length === 0) {
    throw new Error("Drawn area produced no terrain bands (check that it covers land)");
  }

  // Re-verify generated political & background shapes have zero overlap with any claimed nation.
  if (input.mode === "new-continent" && claimedGeoms.length > 0) {
    for (const feat of [...patch.layers.background.features, ...patch.layers.political.features]) {
      if (!isPolygonal(feat.geometry)) continue;
      for (const pol of politicalRows) {
        if (!pol.countryId || !isPolygonal(pol.geometry)) continue;
        if (polygonsOverlapArea(feat.geometry, pol.geometry)) {
          throw new Error(
            `Generated continent overlaps claimed nation "${pol.displayName ?? pol.featureId}". Shrink the drawn area.`
          );
        }
      }
    }
  }

  // Clip overlapping existing physical rows inside the patch mask so altitude/climate/hydrology never stack.
  const clipMask =
    input.mode === "new-continent"
      ? unionPolygons(
          patch.layers.background.features.flatMap((f) => (isPolygonal(f.geometry) ? [f.geometry] : []))
        ) ?? area
      : area;

  const clippedExisting: Array<{ id: string; geometry: Polygonal | LinearGeom | null }> = [];
  for (const row of existingPhysical) {
    if (isPolygonal(row.geometry)) {
      const next = subtractArea(row.geometry, clipMask);
      if (next !== row.geometry) clippedExisting.push({ id: row.id, geometry: next });
    } else if (isLinear(row.geometry)) {
      const next = subtractLineFromArea(row.geometry, clipMask);
      if (next !== row.geometry) clippedExisting.push({ id: row.id, geometry: next });
    }
  }

  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const existingTouches: RowRef[] = clippedExisting.map((c) => ({ table: "MapLayer", id: c.id }));
  const runTag = randomBytes(3).toString("hex");
  const label = input.continentName?.trim() || "New Continent";

  const deletedExistingIds = clippedExisting.filter((c) => !c.geometry).map((c) => c.id);
  const updatedExisting = clippedExisting.filter(
    (c): c is { id: string; geometry: Polygonal | LinearGeom } => c.geometry !== null
  );

  const rowsToCreate: Prisma.MapLayerUncheckedCreateInput[] = [];
  const collectLayerFeatures = (
    layerType: string,
    features: ReadonlyArray<{ geometry: object | null; properties?: Record<string, Prisma.JsonValue> | null }>
  ) => {
    for (let idx = 0; idx < features.length; idx++) {
      const feat = features[idx]!;
      const props = (feat.properties ?? {}) as Record<string, Prisma.JsonValue>;
      const rawName =
        typeof props._displayName === "string"
          ? props._displayName
          : typeof props.name === "string"
            ? props.name
            : layerType === "background"
              ? label
              : layerType === "altitudes" && typeof props.elevationMin === "number"
                ? `${props.elevationMin}–${String(props.elevationMax ?? "")} m`
                : null;
      const featureId =
        layerType === "political"
          ? slugifyFeatureId(rawName ?? `nation_${idx + 1}`)
          : `cont_${layerType}_${runTag}_${idx}`;

      if (isPolygonal(feat.geometry)) {
        const m = geometryMetrics(feat.geometry, radiusKm);
        rowsToCreate.push({
          realmId,
          layerType,
          featureId,
          displayName: rawName,
          countryId: null,
          geometry: toInputJson(feat.geometry),
          properties: toInputJson(props),
          areaSqKm: m.areaSqKm,
          centroid: toInputJson(m.centroid),
          boundingBox: toInputJson(m.boundingBox),
          isActive: true,
        });
      } else if (isLinear(feat.geometry)) {
        const m = lineMetrics(feat.geometry);
        rowsToCreate.push({
          realmId,
          layerType,
          featureId,
          displayName: rawName,
          countryId: null,
          geometry: toInputJson(feat.geometry),
          properties: toInputJson(props),
          areaSqKm: null,
          centroid: toInputJson(m.centroid),
          boundingBox: toInputJson(m.boundingBox),
          isActive: true,
        });
      }
    }
  };

  collectLayerFeatures("background", patch.layers.background.features);
  collectLayerFeatures("altitudes", patch.layers.altitudes.features);
  collectLayerFeatures("climate", patch.layers.climate.features);
  collectLayerFeatures("rivers", patch.layers.rivers.features);
  collectLayerFeatures("lakes", patch.layers.lakes.features);
  collectLayerFeatures("political", patch.layers.political.features);

  const changeId = await db.$transaction(async (tx) => {
    const before = await snapshotRows(tx, existingTouches);

    await deleteMapLayersBatched(tx, deletedExistingIds);
    await runInChunks(updatedExisting, WRITE_BATCH_SIZE, async (c) => {
      if (isPolygonal(c.geometry)) {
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
      } else {
        const m = lineMetrics(c.geometry);
        await tx.mapLayer.update({
          where: { id: c.id },
          data: {
            geometry: toInputJson(c.geometry),
            centroid: toInputJson(m.centroid),
            boundingBox: toInputJson(m.boundingBox),
          },
        });
      }
    });

    const createdIds = await createMapLayersBatched(tx, rowsToCreate);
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
        kind: input.mode === "new-continent" ? "continent-created" : "terrain-area",
        summary:
          input.mode === "new-continent"
            ? `Created continent "${label}" (${patch.stats.altitudeBands} bands, ${patch.stats.nations} nations)`
            : `Regenerated terrain (${patch.stats.altitudeBands} canonical bands)`,
        features: allRefs.map((f) => ({ table: f.table, id: f.id })),
        before,
        after,
      },
    });
    return log.id;
  }, LONG_TX);

  const inDraft = await isDraftRealm(db, realmId).catch(() => false);
  await invalidateRealmMap(db, realmId);
  if (!inDraft) broadcastMapUpdate("bulk", undefined, realmId);
  const terrain = await queueTerrainRebuild(db, realmId, userId).catch(() => ({
    queued: false,
    jobId: null,
  }));

  return {
    changeId,
    mode: input.mode,
    stats: patch.stats,
    terrainUpdating: terrain.queued,
    terrainJobId: terrain.jobId,
  };
}
