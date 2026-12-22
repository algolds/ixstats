/**
 * Group move / rotate / scale for selected nations, their regions, companion places, and (optionally)
 * their underlying continent landmass & physical terrain layers (Batch 3 + Plan 474).
 */
import { randomBytes } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { EARTH_RADIUS_KM, polygonalAreaSqKm } from "~/lib/maps/planet";
import {
  bboxesOverlap,
  clipPolygonToMask,
  computeSelectionPivot,
  polygonsOverlapArea,
  splitLineByPolygon,
  subtractArea,
  transformAreaPoint,
  transformAreaPolygons,
  transformLineGeometry,
  unionPolygons,
  type AreaTransformParams,
  type LinearGeom,
  type Polygonal,
} from "~/lib/maps/editor/building-geom";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { isDraftRealm } from "./map-draft-guard";
import { LONG_TX, snapshotRows, type RowRef } from "./map-change-log";
import {
  WRITE_BATCH_SIZE,
  belongingTo,
  buildPostGisEnvelopeClause,
  createMapLayersBatched,
  geometryMetrics,
  isLinear,
  isPolygonal,
  lineMetrics,
  lockUnchangedRows,
  nationsWithOtherShapes,
  pointInShapes,
  queueTerrainRebuild,
  refuseDraftWithDependents,
  regionInShapes,
  runInChunks,
  toInputJson,
} from "./map-building-shared";

const TRANSFORM_PHYSICAL_LAYERS = ["background", "altitudes", "climate", "rivers", "lakes"];

export type TransformAreaInput = AreaTransformParams & {
  featureIds: string[];
  /** Move underlying background/altitudes/climate/rivers/lakes with the selected nations (default true). */
  includeLandAndTerrain?: boolean;
  /** Permit moving onto an unselected neighbor nation's territory (default false). */
  allowOverlap?: boolean;
};

interface PhysicalUpdateOp {
  id: string;
  geometry: Polygonal | LinearGeom;
}

interface PhysicalCreateOp {
  layerType: string;
  featureId: string;
  displayName: string | null;
  properties: Prisma.JsonValue;
  geometry: Polygonal | LinearGeom;
}

function planPhysicalTransforms(
  physicalRows: ReadonlyArray<{
    id: string;
    layerType: string;
    featureId: string;
    displayName: string | null;
    properties: Prisma.JsonValue;
    geometry: Prisma.JsonValue;
  }>,
  footprint: Polygonal,
  pivot: [number, number],
  params: AreaTransformParams
): { updates: PhysicalUpdateOp[]; creates: PhysicalCreateOp[] } {
  const updates: PhysicalUpdateOp[] = [];
  const creates: PhysicalCreateOp[] = [];

  for (const row of physicalRows) {
    if (isPolygonal(row.geometry)) {
      if (!bboxesOverlap(row.geometry, footprint)) continue;
      const piece = clipPolygonToMask(row.geometry, footprint);
      if (!piece) continue;
      const moved = transformAreaPolygons([{ id: row.id, geometry: piece }], { ...params, pivot })[0]
        ?.geometry;
      if (!moved) continue;

      const remaining = subtractArea(row.geometry, footprint);
      if (!remaining) {
        updates.push({ id: row.id, geometry: moved });
      } else if (
        row.layerType === "background" &&
        bboxesOverlap(remaining, moved)
      ) {
        const merged = unionPolygons([remaining, moved]) ?? moved;
        updates.push({ id: row.id, geometry: merged });
      } else {
        updates.push({ id: row.id, geometry: remaining });
        creates.push({
          layerType: row.layerType,
          featureId: `${row.featureId}_tx_${randomBytes(2).toString("hex")}`,
          displayName: row.displayName,
          properties: row.properties,
          geometry: moved,
        });
      }
    } else if (isLinear(row.geometry)) {
      if (!bboxesOverlap(row.geometry, footprint)) continue;
      const { inside: piece, outside: remaining } = splitLineByPolygon(row.geometry, footprint);
      if (!piece) continue;
      const moved = transformLineGeometry(piece, pivot, params);
      if (!remaining) {
        updates.push({ id: row.id, geometry: moved });
      } else {
        updates.push({ id: row.id, geometry: remaining });
        creates.push({
          layerType: row.layerType,
          featureId: `${row.featureId}_tx_${randomBytes(2).toString("hex")}`,
          displayName: row.displayName,
          properties: row.properties,
          geometry: moved,
        });
      }
    }
  }

  return { updates, creates };
}

interface NeighborRow {
  id: string;
  featureId: string;
  displayName: string | null;
  geometry: Prisma.JsonValue;
  updatedAt: Date;
}

interface PhysicalRow {
  id: string;
  layerType: string;
  featureId: string;
  displayName: string | null;
  properties: Prisma.JsonValue;
  geometry: Prisma.JsonValue;
  updatedAt: Date;
}

async function fetchCandidateNeighbors(
  db: PrismaClient,
  realmId: string,
  selectedIds: readonly string[],
  targetGeoms: readonly Polygonal[]
): Promise<NeighborRow[]> {
  if (typeof db.$queryRawUnsafe === "function" && targetGeoms.length > 0) {
    const { clause, params } = buildPostGisEnvelopeClause(targetGeoms, 0.5, 3);
    try {
      return await db.$queryRawUnsafe<NeighborRow[]>(
        `SELECT id, "featureId", "displayName", geometry, "updatedAt"
           FROM map_layers
          WHERE "worldId" = $1 AND "layerType" = 'political' AND "isActive" = true
            AND NOT ("featureId" = ANY($2::text[]))
            AND ${clause}
          LIMIT 5000`,
        realmId,
        selectedIds,
        ...params
      );
    } catch {
      // Fall back to Prisma query when PostGIS column/index is unavailable
    }
  }
  return db.mapLayer.findMany({
    where: {
      realmId,
      layerType: "political",
      isActive: true,
      featureId: { notIn: [...selectedIds] },
    },
    select: { id: true, featureId: true, displayName: true, geometry: true, updatedAt: true },
    take: 5000,
  });
}

async function fetchCandidatePhysicalRows(
  db: PrismaClient,
  realmId: string,
  sourceGeoms: readonly Polygonal[]
): Promise<PhysicalRow[]> {
  if (typeof db.$queryRawUnsafe === "function" && sourceGeoms.length > 0) {
    const { clause, params } = buildPostGisEnvelopeClause(sourceGeoms, 0.5, 3);
    try {
      return await db.$queryRawUnsafe<PhysicalRow[]>(
        `SELECT id, "layerType", "featureId", "displayName", properties, geometry, "updatedAt"
           FROM map_layers
          WHERE "worldId" = $1 AND "layerType" = ANY($2::text[]) AND "isActive" = true
            AND ${clause}
          LIMIT 50000`,
        realmId,
        TRANSFORM_PHYSICAL_LAYERS,
        ...params
      );
    } catch {
      // Fall back to Prisma query when PostGIS column/index is unavailable
    }
  }
  return db.mapLayer.findMany({
    where: {
      realmId,
      layerType: { in: TRANSFORM_PHYSICAL_LAYERS },
      isActive: true,
    },
    select: {
      id: true,
      layerType: true,
      featureId: true,
      displayName: true,
      properties: true,
      geometry: true,
      updatedAt: true,
    },
    take: 50_000,
  });
}

/**
 * Moves, rotates, or scales a selected group of nations (plus their regions, companion places, and optionally
 * their underlying continent/terrain layers) around ONE shared pivot, keeping shared borders watertight.
 */
export async function transformSelectedNations(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: TransformAreaInput
) {
  const includeLandAndTerrain = input.includeLandAndTerrain ?? true;
  const allowOverlap = input.allowOverlap ?? false;

  const political = await db.mapLayer.findMany({
    where: {
      realmId,
      layerType: "political",
      isActive: true,
      featureId: { in: input.featureIds },
    },
    select: { id: true, featureId: true, countryId: true, geometry: true, updatedAt: true },
  });

  const polyNations = political.flatMap((p) =>
    isPolygonal(p.geometry)
      ? [{ id: p.id, featureId: p.featureId, kind: "layer" as const, countryId: p.countryId, geometry: p.geometry }]
      : []
  );
  const pivot = input.pivot ?? computeSelectionPivot(polyNations);
  if (polyNations.length === 0 || !pivot) {
    throw new Error("Select at least one nation shape to transform");
  }

  const inDraft = await isDraftRealm(db, realmId);
  const countryIds = polyNations.flatMap((p) => (p.countryId ? [p.countryId] : []));
  if (inDraft) await refuseDraftWithDependents(db, countryIds, "Moving nations");
  const subs =
    !inDraft && countryIds.length > 0
      ? await db.subdivision.findMany({
          where: { countryId: { in: countryIds } },
          select: { id: true, countryId: true, geometry: true, updatedAt: true },
        })
      : [];
  const chosenShapes = polyNations.map((n) => n.geometry);
  const split = await nationsWithOtherShapes(
    db,
    realmId,
    countryIds,
    polyNations.map((n) => n.id)
  );
  const polySubs = belongingTo(
    subs,
    split,
    chosenShapes,
    (r) => isPolygonal(r.geometry) && regionInShapes(r.geometry, chosenShapes)
  ).flatMap((s) => (isPolygonal(s.geometry) ? [{ id: s.id, kind: "sub" as const, geometry: s.geometry }] : []));

  const combined = [...polyNations, ...polySubs];
  const transformed = transformAreaPolygons(combined, { ...input, pivot });
  const byId = new Map(transformed.map((t) => [t.id, t.geometry]));
  const movedNationGeoms = polyNations.flatMap((n) => {
    const moved = byId.get(n.id);
    return moved ? [moved] : [];
  });

  const [unselectedNeighbors, physicalRows] = await Promise.all([
    !allowOverlap
      ? fetchCandidateNeighbors(db, realmId, input.featureIds, movedNationGeoms)
      : Promise.resolve([]),
    includeLandAndTerrain
      ? fetchCandidatePhysicalRows(db, realmId, chosenShapes)
      : Promise.resolve([]),
  ]);

  // Reject transforms that collide with an unselected neighbor nation unless allowOverlap is explicitly set.
  if (!allowOverlap) {
    const selectedSet = new Set(input.featureIds);
    for (const neighbor of unselectedNeighbors) {
      if (selectedSet.has(neighbor.featureId) || !isPolygonal(neighbor.geometry)) continue;
      for (const n of polyNations) {
        const moved = byId.get(n.id);
        if (moved && polygonsOverlapArea(moved, neighbor.geometry)) {
          throw new Error(
            `Transform would overlap neighbor "${neighbor.displayName ?? neighbor.featureId}". Move further away or allow overlap.`
          );
        }
      }
    }
  }

  const selectedFootprint = includeLandAndTerrain ? unionPolygons(chosenShapes) : null;
  const physicalPlan =
    includeLandAndTerrain && selectedFootprint
      ? planPhysicalTransforms(physicalRows, selectedFootprint, pivot, input)
      : { updates: [], creates: [] };

  const [cities, pois, peaks, pins, labels] =
    !inDraft && countryIds.length > 0
      ? await Promise.all([
          db.city?.findMany
            ? db.city.findMany({
                where: { countryId: { in: countryIds } },
                select: { id: true, countryId: true, coordinates: true, updatedAt: true },
              })
            : Promise.resolve([]),
          db.pointOfInterest?.findMany
            ? db.pointOfInterest.findMany({
                where: { countryId: { in: countryIds } },
                select: { id: true, countryId: true, coordinates: true, updatedAt: true },
              })
            : Promise.resolve([]),
          db.peak?.findMany
            ? db.peak.findMany({
                where: { countryId: { in: countryIds } },
                select: { id: true, countryId: true, coordinates: true, updatedAt: true },
              })
            : Promise.resolve([]),
          db.storyPin?.findMany
            ? db.storyPin.findMany({
                where: { countryId: { in: countryIds } },
                select: { id: true, countryId: true, coordinates: true, updatedAt: true },
              })
            : Promise.resolve([]),
          db.mapLabel?.findMany
            ? db.mapLabel.findMany({
                where: { countryId: { in: countryIds } },
                select: { id: true, countryId: true, coordinates: true, updatedAt: true },
              })
            : Promise.resolve([]),
        ])
      : [[], [], [], [], []];

  const moveCoords = (raw: Prisma.JsonValue): [number, number] | null => {
    if (!Array.isArray(raw) || raw.length < 2) return null;
    const lng = Number(raw[0]);
    const lat = Number(raw[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    return transformAreaPoint(lng, lat, pivot, input);
  };
  const inChosen = <T extends { countryId: string | null; coordinates: Prisma.JsonValue }>(
    rows: readonly T[]
  ) => belongingTo(rows, split, chosenShapes, (r) => pointInShapes(r.coordinates, chosenShapes));

  const movedCities = inChosen(cities).flatMap((c) => {
    const coords = moveCoords(c.coordinates);
    return coords ? [{ id: c.id, coordinates: coords }] : [];
  });
  const movedPois = inChosen(pois).flatMap((p) => {
    const coords = moveCoords(p.coordinates);
    return coords ? [{ id: p.id, coordinates: coords }] : [];
  });
  const movedPeaks = inChosen(peaks).flatMap((p) => {
    const coords = moveCoords(p.coordinates);
    return coords ? [{ id: p.id, coordinates: coords }] : [];
  });
  const movedPins = inChosen(pins).flatMap((p) => {
    const coords = moveCoords(p.coordinates);
    return coords ? [{ id: p.id, coordinates: coords }] : [];
  });
  const movedLabels = inChosen(labels).flatMap((l) => {
    const coords = moveCoords(l.coordinates);
    return coords ? [{ id: l.id, coordinates: coords }] : [];
  });

  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const existingTouches: RowRef[] = [
    ...polyNations.map((n): RowRef => ({ table: "MapLayer", id: n.id })),
    ...physicalPlan.updates.map((u): RowRef => ({ table: "MapLayer", id: u.id })),
    ...polySubs.map((s): RowRef => ({ table: "Subdivision", id: s.id })),
    ...movedCities.map((c): RowRef => ({ table: "City", id: c.id })),
    ...movedPois.map((p): RowRef => ({ table: "PointOfInterest", id: p.id })),
    ...movedPeaks.map((p): RowRef => ({ table: "Peak", id: p.id })),
    ...movedPins.map((p): RowRef => ({ table: "StoryPin", id: p.id })),
    ...movedLabels.map((l): RowRef => ({ table: "MapLabel", id: l.id })),
  ];

  const newPhysicalRows: Prisma.MapLayerUncheckedCreateInput[] = physicalPlan.creates.map((c) => {
    const polyMetrics = isPolygonal(c.geometry) ? geometryMetrics(c.geometry, radiusKm) : null;
    const linMetrics = isLinear(c.geometry) ? lineMetrics(c.geometry) : null;
    return {
      realmId,
      layerType: c.layerType,
      featureId: c.featureId,
      displayName: c.displayName,
      geometry: toInputJson(c.geometry),
      properties: (c.properties ?? {}) as Prisma.InputJsonValue,
      areaSqKm: polyMetrics?.areaSqKm ?? null,
      centroid: toInputJson(polyMetrics?.centroid ?? linMetrics?.centroid ?? [0, 0]),
      boundingBox: toInputJson(polyMetrics?.boundingBox ?? linMetrics?.boundingBox ?? [0, 0, 0, 0]),
      isActive: true,
    };
  });

  const changeId = await db.$transaction(async (tx) => {
    await lockUnchangedRows(tx, {
      MapLayer: [...political, ...unselectedNeighbors, ...physicalRows],
      Subdivision: subs,
      City: cities,
      PointOfInterest: pois,
      Peak: peaks,
      StoryPin: pins,
      MapLabel: labels,
    });
    const before = await snapshotRows(tx, existingTouches);

    await runInChunks(polyNations, WRITE_BATCH_SIZE, async (n) => {
      const next = byId.get(n.id)!;
      const m = geometryMetrics(next, radiusKm);
      await tx.mapLayer.update({
        where: { id: n.id },
        data: {
          geometry: toInputJson(next),
          areaSqKm: m.areaSqKm,
          centroid: toInputJson(m.centroid),
          boundingBox: toInputJson(m.boundingBox),
        },
      });
    });

    await runInChunks(physicalPlan.updates, WRITE_BATCH_SIZE, async (u) => {
      if (isPolygonal(u.geometry)) {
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
      } else {
        const m = lineMetrics(u.geometry);
        await tx.mapLayer.update({
          where: { id: u.id },
          data: {
            geometry: toInputJson(u.geometry),
            centroid: toInputJson(m.centroid),
            boundingBox: toInputJson(m.boundingBox),
          },
        });
      }
    });

    const createdIds = await createMapLayersBatched(tx, newPhysicalRows);
    const createdRefs: RowRef[] = createdIds.map((id) => ({ table: "MapLayer", id }));

    await runInChunks(polySubs, WRITE_BATCH_SIZE, async (s) => {
      const next = byId.get(s.id)!;
      const nextArea = Math.round(polygonalAreaSqKm(next, radiusKm) * 10) / 10;
      await tx.subdivision.update({
        where: { id: s.id },
        data: { geometry: toInputJson(next), areaSqKm: nextArea },
      });
    });
    await runInChunks(movedCities, WRITE_BATCH_SIZE, async (c) => {
      await tx.city.update({ where: { id: c.id }, data: { coordinates: c.coordinates } });
    });
    await runInChunks(movedPois, WRITE_BATCH_SIZE, async (p) => {
      await tx.pointOfInterest.update({ where: { id: p.id }, data: { coordinates: p.coordinates } });
    });
    await runInChunks(movedPeaks, WRITE_BATCH_SIZE, async (p) => {
      await tx.peak.update({ where: { id: p.id }, data: { coordinates: p.coordinates } });
    });
    await runInChunks(movedPins, WRITE_BATCH_SIZE, async (p) => {
      await tx.storyPin.update({ where: { id: p.id }, data: { coordinates: p.coordinates } });
    });
    await runInChunks(movedLabels, WRITE_BATCH_SIZE, async (l) => {
      await tx.mapLabel.update({ where: { id: l.id }, data: { coordinates: l.coordinates } });
    });

    const allRefs = [...existingTouches, ...createdRefs];
    for (const cr of createdRefs) before[`${cr.table}:${cr.id}`] = null;
    const after = await snapshotRows(tx, allRefs);
    const log = await tx.mapChangeLog.create({
      select: { id: true },
      data: {
        realmId,
        userId,
        countryId: null,
        kind: "area-transform",
        summary: `Transformed ${polyNations.length} nation${polyNations.length === 1 ? "" : "s"}`,
        features: allRefs.map((f) => ({ table: f.table, id: f.id })),
        before,
        after,
      },
    });
    return log.id;
  }, LONG_TX);

  if (!inDraft && countryIds.length > 0) {
    await runInChunks([...new Set(countryIds)], 5, async (cid) => {
      await syncCountryGeometryFromMapLayer(db, cid).catch(() => undefined);
    });
  }
  await invalidateRealmMap(db, realmId);
  const movedPhysical = physicalPlan.updates.length + physicalPlan.creates.length;
  if (!inDraft && includeLandAndTerrain && movedPhysical > 0) {
    await queueTerrainRebuild(db, realmId, userId).catch(() => undefined);
  }

  return {
    changeId,
    transformedNations: polyNations.length,
    transformedRegions: polySubs.length,
    transformedPhysicalLayers: movedPhysical,
  };
}
