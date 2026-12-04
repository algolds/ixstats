/**
 * Sovereign polygon split & merge mutations extracted from `borders.ts`:
 * Validates generated geometries, prevents featureId collisions, records revertable History entries via
 * `withMapChange`, and defers live Country geometry syncs / public SSE broadcasts inside `map_draft` realms.
 */
import { TRPCError } from "@trpc/server";
import type { PrismaClient } from "@prisma/client";
import type { MultiPolygon, Polygon } from "geojson";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { validateGeometryValid } from "~/lib/maps/geo-validation";
import { scaleAreaToRadius } from "~/lib/maps/planet";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { isDraftRealm } from "./map-draft-guard";
import { withMapChange } from "./map-change-log";

type PolygonalGeometry = Polygon | MultiPolygon;

function normalizeFeatureId(name: string): string {
  const cleaned = name
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^\p{L}\p{N}_-]/gu, "");
  if (!cleaned) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Each resulting nation must have a valid non-empty name",
    });
  }
  return cleaned;
}

async function assertUniqueFeatureIds(
  db: PrismaClient,
  realmId: string,
  candidateIds: readonly string[],
  excludeIds: readonly string[]
) {
  const unique = new Set(candidateIds);
  if (unique.size !== candidateIds.length) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Resulting nation names must be distinct",
    });
  }
  const existing = await db.mapLayer.findMany({
    where: {
      realmId,
      layerType: "political",
      featureId: { in: [...unique] },
      id: { notIn: [...excludeIds] },
    },
    select: { featureId: true },
    take: candidateIds.length,
  });
  if (existing.length > 0) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `A political shape already uses the name "${existing[0]!.featureId}"`,
    });
  }
}

export async function splitCountryShape(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: {
    featureId: string;
    splitLine: [number, number][];
    nameA: string;
    nameB: string;
  }
) {
  const feature = await db.mapLayer.findFirst({
    where: { layerType: "political", featureId: input.featureId, isActive: true, realmId },
  });
  if (!feature) {
    throw new TRPCError({ code: "NOT_FOUND", message: `Feature not found: ${input.featureId}` });
  }

  const featureIdA = normalizeFeatureId(input.nameA);
  const featureIdB = normalizeFeatureId(input.nameB);
  await assertUniqueFeatureIds(db, realmId, [featureIdA, featureIdB], [feature.id]);

  const {
    splitPolygon,
    calculateArea: flatArea,
    calculateCentroid,
    calculateBBox,
  } = await import("~/lib/maps/border-editor");
  const radiusKm = await realmRadiusKmById(db, realmId);
  const calculateArea = (g: PolygonalGeometry) => scaleAreaToRadius(flatArea(g), radiusKm);

  const geometry = feature.geometry as unknown as PolygonalGeometry;
  const result = splitPolygon(geometry, input.splitLine);
  if (!result) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Split line does not properly intersect the feature",
    });
  }

  const [geomA, geomB] = result;
  await Promise.all([
    validateGeometryValid(db, geomA as unknown as Record<string, unknown>),
    validateGeometryValid(db, geomB as unknown as Record<string, unknown>),
  ]);

  const areaA = calculateArea(geomA);
  const areaB = calculateArea(geomB);
  const originalCountryId = feature.countryId;
  const aKeepsNation = areaA >= areaB;
  const inDraft = await isDraftRealm(db, realmId);

  await withMapChange(
    db,
    {
      realmId,
      userId,
      countryId: originalCountryId,
      kind: "split",
      summary: `Split ${feature.displayName ?? input.featureId} into ${input.nameA.trim()} and ${input.nameB.trim()}`,
    },
    [{ table: "MapLayer", id: feature.id }],
    async () => {
      const created = await db.$transaction(async (tx) => {
        await tx.mapLayer.update({
          where: { id: feature.id },
          data: {
            isActive: false,
            featureId: `${feature.featureId}_deactivated_${Date.now()}`,
            countryId: null,
          },
        });
        const rowA = await tx.mapLayer.create({
          data: {
            realmId,
            layerType: "political",
            featureId: featureIdA,
            displayName: input.nameA.trim(),
            geometry: geomA as object,
            properties: { id: featureIdA, name: input.nameA.trim() },
            centroid: calculateCentroid(geomA),
            boundingBox: calculateBBox(geomA),
            areaSqKm: areaA,
            countryId: aKeepsNation ? originalCountryId : null,
            isActive: true,
          },
          select: { id: true },
        });
        const rowB = await tx.mapLayer.create({
          data: {
            realmId,
            layerType: "political",
            featureId: featureIdB,
            displayName: input.nameB.trim(),
            geometry: geomB as object,
            properties: { id: featureIdB, name: input.nameB.trim() },
            centroid: calculateCentroid(geomB),
            boundingBox: calculateBBox(geomB),
            areaSqKm: areaB,
            countryId: aKeepsNation ? null : originalCountryId,
            isActive: true,
          },
          select: { id: true },
        });
        return [rowA.id, rowB.id];
      });
      return {
        result: created,
        created: created.map((id) => ({ table: "MapLayer" as const, id })),
      };
    }
  );

  try {
    if (!inDraft && originalCountryId) {
      await syncCountryGeometryFromMapLayer(db, originalCountryId);
    }
  } finally {
    await invalidateRealmMap(db, realmId, { physical: false });
  }
  if (!inDraft) broadcastMapUpdate("borders", undefined, realmId);

  return {
    originalFeatureId: input.featureId,
    newFeatures: [
      { featureId: featureIdA, name: input.nameA.trim() },
      { featureId: featureIdB, name: input.nameB.trim() },
    ],
  };
}

export async function mergeCountryShapes(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: {
    featureIds: string[];
    newName: string;
  }
) {
  const features = await db.mapLayer.findMany({
    where: {
      layerType: "political",
      featureId: { in: input.featureIds },
      isActive: true,
      realmId,
    },
    take: input.featureIds.length,
  });

  if (features.length !== input.featureIds.length) {
    const found = new Set(features.map((f) => f.featureId));
    const missing = input.featureIds.filter((id) => !found.has(id));
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `Features not found: ${missing.join(", ")}`,
    });
  }

  const newFeatureId = normalizeFeatureId(input.newName);
  await assertUniqueFeatureIds(
    db,
    realmId,
    [newFeatureId],
    features.map((f) => f.id)
  );

  const {
    mergeGeometries,
    calculateArea: flatArea,
    calculateCentroid,
    calculateBBox,
  } = await import("~/lib/maps/border-editor");
  const radiusKm = await realmRadiusKmById(db, realmId);
  const calculateArea = (g: PolygonalGeometry) => scaleAreaToRadius(flatArea(g), radiusKm);

  let merged = features[0]!.geometry as unknown as PolygonalGeometry;
  for (let i = 1; i < features.length; i++) {
    merged = mergeGeometries(merged, features[i]!.geometry as unknown as PolygonalGeometry);
  }
  await validateGeometryValid(db, merged as unknown as Record<string, unknown>);

  const countryIds = Array.from(
    new Set(features.map((f) => f.countryId).filter(Boolean))
  ) as string[];
  const keptCountryId =
    features.filter((f) => f.countryId).sort((a, b) => (b.areaSqKm ?? 0) - (a.areaSqKm ?? 0))[0]
      ?.countryId ?? null;
  const inDraft = await isDraftRealm(db, realmId);

  await withMapChange(
    db,
    {
      realmId,
      userId,
      countryId: keptCountryId,
      kind: "merge",
      summary: `Merged ${features.length} shapes into ${input.newName.trim()}`,
    },
    features.map((f) => ({ table: "MapLayer" as const, id: f.id })),
    async () => {
      const createdId = await db.$transaction(async (tx) => {
        const now = Date.now();
        for (let i = 0; i < features.length; i++) {
          const f = features[i]!;
          await tx.mapLayer.update({
            where: { id: f.id },
            data: {
              isActive: false,
              featureId: `${f.featureId}_deactivated_${now}_${i}`,
              countryId: null,
            },
          });
        }
        const row = await tx.mapLayer.create({
          data: {
            realmId,
            layerType: "political",
            featureId: newFeatureId,
            displayName: input.newName.trim(),
            geometry: merged as object,
            properties: { id: newFeatureId, name: input.newName.trim() },
            centroid: calculateCentroid(merged),
            boundingBox: calculateBBox(merged),
            areaSqKm: calculateArea(merged),
            countryId: keptCountryId,
            isActive: true,
          },
          select: { id: true },
        });
        return row.id;
      });
      return {
        result: createdId,
        created: [{ table: "MapLayer" as const, id: createdId }],
      };
    }
  );

  try {
    if (!inDraft) {
      for (const countryId of countryIds) {
        await syncCountryGeometryFromMapLayer(db, countryId);
      }
    }
  } finally {
    await invalidateRealmMap(db, realmId, { physical: false });
  }
  if (!inDraft) broadcastMapUpdate("borders", undefined, realmId);

  return {
    mergedFeatures: input.featureIds,
    newFeature: { featureId: newFeatureId, name: input.newName.trim() },
  };
}
