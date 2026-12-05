/**
 * Nation shape creation, inspection, deletion, and recolouring (Batch 3 + Plan 474).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { validateGeometryValid } from "~/lib/maps/geo-validation";
import { cleanPolygonGeometry } from "~/lib/maps/map-editor-geom";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";
import {
  bboxesOverlap,
  clipPolygonToMask,
  snapPolygonToNeighborsAndCoast,
  unionPolygons,
  type Polygonal,
} from "~/lib/maps/editor/building-geom";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { isDraftRealm, resolveSourceRealmIdForDraft } from "./map-draft-guard";
import { LONG_TX, snapshotRows, withMapChange, type RowRef } from "./map-change-log";
import {
  HEX_COLOR,
  belongingTo,
  buildPostGisEnvelopeClause,
  geometryMetrics,
  isPolygonal,
  nationsWithOtherShapes,
  refuseDraftWithDependents,
  regionInShapes,
  slugifyFeatureId,
  toInputJson,
} from "./map-building-shared";

export interface CreateNationShapeInput {
  name: string;
  geometry: Polygonal;
  fillColor?: string;
  snapToleranceDeg?: number;
  countryId?: string | null;
}

/** A nation stops at the coast: `shape` cut to the realm's land. A realm with no land yet keeps it as drawn. */
function clipToLand(shape: Polygonal, land: readonly Polygonal[], realmHasLand: boolean): Polygonal {
  if (!realmHasLand) return shape;
  if (land.length === 0) throw new Error("The border is all at sea: draw it over land");
  const near = land.filter((l) => bboxesOverlap(shape, l));
  const clipped = clipPolygonToMask(shape, unionPolygons(near));
  if (!clipped) throw new Error("The border is all at sea: draw it over land");
  return clipped;
}

async function fetchNearbyNationRefs(
  db: PrismaClient,
  realmId: string,
  shape: Polygonal,
  pad: number
): Promise<{ refs: Array<{ geometry: Prisma.JsonValue; layerType: string }>; realmHasLand: boolean }> {
  if (typeof db.$queryRawUnsafe === "function") {
    const { clause, params } = buildPostGisEnvelopeClause([shape], pad, 2);
    try {
      const [refs, anyLand] = await Promise.all([
        db.$queryRawUnsafe<Array<{ geometry: Prisma.JsonValue; layerType: string }>>(
          `SELECT geometry, "layerType"
             FROM map_layers
            WHERE "worldId" = $1 AND "isActive" = true
              AND "layerType" IN ('political', 'background')
              AND ${clause}
            LIMIT 5000`,
          realmId,
          ...params
        ),
        db.mapLayer.findFirst({
          where: { realmId, isActive: true, layerType: "background" },
          select: { id: true },
        }),
      ]);
      return { refs, realmHasLand: anyLand !== null };
    } catch {
      // Fall back to Prisma query when PostGIS column/index is unavailable
    }
  }
  const refs = await db.mapLayer.findMany({
    where: { realmId, isActive: true, layerType: { in: ["political", "background"] } },
    select: { geometry: true, layerType: true },
    take: 5000,
  });
  return {
    refs,
    realmHasLand: refs.some((r) => r.layerType === "background" && isPolygonal(r.geometry)),
  };
}

/**
 * Draws a new nation shape from scratch on `realmId`, snapping vertices to nearby neighbours and coastlines,
 * validating geometry, and optionally linking it to an existing nation record. Logged as ONE revertable History entry.
 */
export async function createNationShape(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: CreateNationShapeInput
) {
  const cleanInput = cleanPolygonGeometry(input.geometry);
  if (!isPolygonal(cleanInput)) throw new Error("Drawn shape is not a valid polygon");

  const snapTol = input.snapToleranceDeg ?? 0.25;
  const { refs, realmHasLand } = await fetchNearbyNationRefs(
    db,
    realmId,
    cleanInput,
    Math.max(snapTol, 0.5)
  );
  const polyRefs = refs.flatMap((r) => (isPolygonal(r.geometry) ? [r.geometry] : []));
  const land = refs.flatMap((r) =>
    r.layerType === "background" && isPolygonal(r.geometry) ? [r.geometry] : []
  );
  const snapped =
    snapTol > 0 ? snapPolygonToNeighborsAndCoast(cleanInput, polyRefs, snapTol) : cleanInput;
  const finalGeom = clipToLand(snapped, land, realmHasLand);

  if (typeof db.$queryRawUnsafe === "function") {
    await validateGeometryValid(db, finalGeom);
  }

  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const metrics = geometryMetrics(finalGeom, radiusKm);
  const featureId = slugifyFeatureId(input.name);
  const fill = input.fillColor && HEX_COLOR.test(input.fillColor) ? input.fillColor : "#4f7cac";

  const inDraft = await isDraftRealm(db, realmId);
  let verifiedCountryId: string | null = null;
  if (input.countryId) {
    const allowedRealmId = await resolveSourceRealmIdForDraft(db, realmId);
    const targetCountry = await db.country.findFirst({
      where: { id: input.countryId, realmId: allowedRealmId },
      select: { id: true },
    });
    if (!targetCountry) {
      throw new Error("That nation does not belong to this realm");
    }
    verifiedCountryId = targetCountry.id;
  }

  const { result: created } = await withMapChange(
    db,
    {
      realmId,
      userId,
      countryId: verifiedCountryId,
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
          countryId: verifiedCountryId,
          geometry: toInputJson(finalGeom),
          properties: { fill, _fillColor: fill } as Prisma.InputJsonValue,
          areaSqKm: metrics.areaSqKm,
          centroid: toInputJson(metrics.centroid),
          boundingBox: toInputJson(metrics.boundingBox),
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

  if (!inDraft && created.countryId) {
    await syncCountryGeometryFromMapLayer(db, created.countryId).catch(() => undefined);
  }
  await invalidateRealmMap(db, realmId, { physical: false });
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

  const shapeGeom = await db.mapLayer.findUnique({ where: { id: shape.id }, select: { geometry: true } });
  const shapes = isPolygonal(shapeGeom?.geometry) ? [shapeGeom.geometry] : [];
  const split = await nationsWithOtherShapes(db, realmId, [shape.countryId], [shape.id]);
  const allRegions = await db.subdivision.findMany({
    where: { countryId: shape.countryId },
    select: { id: true, countryId: true, geometry: true },
  });
  const regionIds = belongingTo(
    allRegions,
    split,
    shapes,
    (r) => isPolygonal(r.geometry) && regionInShapes(r.geometry, shapes)
  ).map((r) => r.id);
  const regionCount = regionIds.length;
  const inRegions = { countryId: shape.countryId, subdivisionId: { in: regionIds } };
  const [cities, pois, peaks, storyPins] = await Promise.all([
    db.city.findMany({ where: inRegions, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.pointOfInterest.findMany({
      where: inRegions,
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.peak.findMany({ where: inRegions, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.storyPin.findMany({
      where: inRegions,
      select: { id: true, title: true },
      orderBy: { title: "asc" },
    }),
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
    select: { id: true, featureId: true, displayName: true, countryId: true, geometry: true },
  });
  if (!shape) return null;

  const inDraft = await isDraftRealm(db, realmId);
  const countryId = shape.countryId;
  if (inDraft && countryId) {
    await refuseDraftWithDependents(db, [countryId], "Deleting a nation's shape");
  }
  const shapes = isPolygonal(shape.geometry) ? [shape.geometry] : [];
  const split = countryId
    ? await nationsWithOtherShapes(db, realmId, [countryId], [shape.id])
    : new Set<string>();
  const subs =
    !inDraft && countryId
      ? await db.subdivision.findMany({
          where: { countryId },
          select: { id: true, countryId: true, geometry: true },
        })
      : [];
  const subIds = belongingTo(
    subs,
    split,
    shapes,
    (r) => isPolygonal(r.geometry) && regionInShapes(r.geometry, shapes)
  ).map((s) => s.id);

  const [linkedCities, linkedPois, linkedPeaks, linkedPins] =
    countryId && subIds.length > 0
      ? await Promise.all([
          db.city.findMany({ where: { countryId, subdivisionId: { in: subIds } }, select: { id: true } }),
          db.pointOfInterest.findMany({
            where: { countryId, subdivisionId: { in: subIds } },
            select: { id: true },
          }),
          db.peak.findMany({ where: { countryId, subdivisionId: { in: subIds } }, select: { id: true } }),
          db.storyPin.findMany({
            where: { countryId, subdivisionId: { in: subIds } },
            select: { id: true },
          }),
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
      await tx.city.updateMany({
        where: { id: { in: linkedCities.map((c) => c.id) } },
        data: { subdivisionId: null },
      });
      await tx.pointOfInterest.updateMany({
        where: { id: { in: linkedPois.map((p) => p.id) } },
        data: { subdivisionId: null },
      });
      await tx.peak.updateMany({
        where: { id: { in: linkedPeaks.map((p) => p.id) } },
        data: { subdivisionId: null },
      });
      await tx.storyPin.updateMany({
        where: { id: { in: linkedPins.map((p) => p.id) } },
        data: { subdivisionId: null },
      });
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
  }, LONG_TX);

  if (!inDraft && countryId) {
    await syncCountryGeometryFromMapLayer(db, countryId).catch(() => undefined);
  }
  await invalidateRealmMap(db, realmId, { physical: false });

  return {
    changeId,
    deletedFeatureId: shape.featureId,
    deletedRegions: subIds.length,
    unlinkedCount: linkedCities.length + linkedPois.length + linkedPeaks.length + linkedPins.length,
    countryPreserved: !!countryId,
  };
}
