import { planCountryRegions, writeRegionChanges } from "~/server/modules/maps/region-fit";

type Area = import("geojson").Polygon | import("geojson").MultiPolygon;
const asArea = (g: Prisma.JsonValue | null): Area | null => {
  const type = g && typeof g === "object" && !Array.isArray(g) ? g.type : null;
  return type === "Polygon" || type === "MultiPolygon" ? (g as unknown as Area) : null;
};
import { withMapChange } from "~/server/modules/maps/map-change-log";
import * as z from "zod";
import { createTRPCRouter, adminProcedure, rateLimitedMutationProcedure } from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { isDraftRealm } from "~/server/modules/maps/map-draft-guard";
import { syncMeasuredFactsToCountry } from "~/server/modules/maps/measured-facts";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { validateGeometryValid } from "~/lib/maps/geo-validation";
import { restorableBorderDraft } from "~/lib/maps/border-draft";
import { rebuildAdjacency } from "~/lib/maps/adjacency";
import { DEFAULT_REALM_ID } from "~/server/modules/realms";
import { MAP_DRAFT_REALM_STATUS } from "~/lib/realms/realm-ids";
import {
  mutationRealmId,
  realmScopeInput,
  requireMapPowerRealmId,
  viewerRealmId,
} from "~/server/api/trpc/realm-scope";
import { geoPolygonalSchema, geoPositionSchema } from "~/server/shared/map-geojson-zod";
import { mergeCountryShapes, splitCountryShape } from "~/server/modules/maps/border-mutations";
import { realmMapAccess } from "~/server/modules/realms/realms.map-access";
import type { RealmActor } from "~/server/modules/realms/realms.access";
import { playerBorderProblem } from "~/server/modules/maps/border-requests";
import { assertFound } from "../core/shared";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { scaleAreaToRadius } from "~/lib/maps/planet";

type PolygonalGeometry = import("geojson").Polygon | import("geojson").MultiPolygon;

/** The border editor's area measure on the realm's planet (`Realm.settings.map.radiusKm`, else Earth's). */
async function realmAreaOf(
  db: Parameters<typeof realmRadiusKmById>[0],
  realmId: string,
  flatArea: (geometry: PolygonalGeometry) => number
) {
  const radiusKm = await realmRadiusKmById(db, realmId);
  return (geometry: PolygonalGeometry) => scaleAreaToRadius(flatArea(geometry), radiusKm);
}

/** A neighbouring political feature: what the editor draws, and when it was last saved. */
interface NeighbourRow {
  featureId: string;
  displayName: string | null;
  geometry: Prisma.JsonValue;
  updatedAt: Date;
}

/** Degrees added around a feature's bounding box when looking for its neighbours. */
const NEIGHBOUR_PAD = 1;

/**
 * The realm's other political features whose extent overlaps the feature's bounding box padded by NEIGHBOUR_PAD.
 * The `&&` on `geom_postgis` is served by its GiST index, so the rest of the realm's outlines are never read.
 */
function findNeighbourRows(
  db: Pick<PrismaClient, "$queryRawUnsafe">,
  realmId: string,
  featureId: string,
  bbox: number[]
): Promise<NeighbourRow[]> {
  const [minLng, minLat, maxLng, maxLat] = bbox as [number, number, number, number];
  const validBbox =
    Number.isFinite(minLng) &&
    Number.isFinite(minLat) &&
    Number.isFinite(maxLng) &&
    Number.isFinite(maxLat);
  const minX = validBbox ? minLng - NEIGHBOUR_PAD : -180;
  const maxX = validBbox ? maxLng + NEIGHBOUR_PAD : 180;
  const minY = validBbox ? Math.max(-90, minLat - NEIGHBOUR_PAD) : -90;
  const maxY = validBbox ? Math.min(90, maxLat + NEIGHBOUR_PAD) : 90;
  const crossesWest = minX < -180;
  const crossesEast = maxX > 180;
  const wrapSingleSide = crossesWest !== crossesEast;
  const envelopeClause = wrapSingleSide
    ? `(geom_postgis && ST_MakeEnvelope($3, $4, $5, $6, 4326) OR geom_postgis && ST_MakeEnvelope($7, $4, $8, $6, 4326))`
    : `geom_postgis && ST_MakeEnvelope($3, $4, $5, $6, 4326)`;
  const params: (string | number)[] = [
    realmId,
    featureId,
    Math.max(-180, minX),
    minY,
    Math.min(180, maxX),
    maxY,
  ];
  if (wrapSingleSide && crossesWest) {
    params.push(Math.max(-180, minX + 360), 180);
  } else if (wrapSingleSide && crossesEast) {
    params.push(-180, Math.min(180, maxX - 360));
  }
  return db.$queryRawUnsafe<NeighbourRow[]>(
    `SELECT "featureId", "displayName", geometry, "updatedAt"
       FROM map_layers
      WHERE "layerType" = 'political' AND "isActive" = true AND "worldId" = $1
        AND "featureId" <> $2
        AND (
          geom_postgis IS NULL
          OR ST_XMax(geom_postgis) - ST_XMin(geom_postgis) > 180
          OR ${envelopeClause}
        )`,
    ...params
  );
}

/** A player's request: never direct, never a neighbour's border, never onto a neighbour (refused before it is filed). */
async function assertPlayerRequest(
  db: PrismaClient,
  realmId: string,
  input: {
    featureId: string;
    proposedGeometry: PolygonalGeometry;
    neighborUpdates?: ReadonlyArray<{ featureId: string; geometry: PolygonalGeometry }>;
    applyDirectly: boolean;
  }
) {
  const proposed = input.proposedGeometry;
  const { calculateBBox } = await import("~/lib/maps/border-editor");
  const rows = await findNeighbourRows(db, realmId, input.featureId, calculateBBox(proposed));
  const problem = playerBorderProblem({
    proposed,
    neighbours: rows.map((r) => ({
      featureId: r.featureId,
      name: r.displayName ?? r.featureId,
      geometry: r.geometry as unknown as PolygonalGeometry,
    })),
    neighbourUpdates: input.neighborUpdates?.length ?? 0,
    applyDirectly: input.applyDirectly,
  });
  if (problem) throw new TRPCError({ code: "BAD_REQUEST", message: problem });
}

type BorderCtx = Parameters<typeof viewerRealmId>[0] & {
  db: PrismaClient;
  user?: (Partial<RealmActor> & { countryId?: string | null }) | null;
};

/**
 * Who may edit this shape: the realm's map editors edit any; a nation's owner may edit only its own shape, and only
 * by filing a request (owner ruling 2026-12-01).
 */
async function borderEditAccess(ctx: BorderCtx, realm: string | undefined, featureId: string) {
  const realmId = realm ? await mutationRealmId(ctx, realm) : await viewerRealmId(ctx, undefined);
  const actor = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
  if ((await realmMapAccess(ctx.db, actor, realmId)).canEdit) return { realmId, isEditor: true };
  // Never allow players to open border sessions or file requests against archived or private draft realms.
  if (typeof ctx.db.realm?.findUnique === "function") {
    const realmRow = await ctx.db.realm.findUnique({
      where: { id: realmId },
      select: { status: true },
    });
    if (
      realmRow?.status &&
      (realmRow.status === "archived" ||
        realmRow.status === "closed" ||
        realmRow.status === MAP_DRAFT_REALM_STATUS)
    ) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Borders cannot be edited on an archived or preview-only map",
      });
    }
  }
  const own = ctx.user?.countryId
    ? await ctx.db.mapLayer.findFirst({
        where: {
          layerType: "political",
          featureId,
          isActive: true,
          realmId,
          countryId: ctx.user.countryId,
        },
        select: { id: true },
      })
    : null;
  if (!own)
    throw new TRPCError({
      code: actor ? "FORBIDDEN" : "UNAUTHORIZED",
      message: "You can change only your own nation's border",
    });
  return { realmId, isEditor: false };
}

/** A user's border editor session for one feature of one realm (feature ids repeat across realms). */
const borderSessionId = (userId: string, realmId: string, featureId: string) =>
  `${userId}_${realmId}_${featureId}`;

export const geoEditorBordersRouter = createTRPCRouter({
  /** Start a border editing session for a feature. Returns geometry + neighbor info. */
  startBorderEditSession: rateLimitedMutationProcedure
    .input(z.object({ featureId: z.string(), ...realmScopeInput.shape }))
    .mutation(async ({ ctx, input }) => {
      const { realmId } = await borderEditAccess(ctx as BorderCtx, input.realm, input.featureId);
      const feature = assertFound(
        await ctx.db.mapLayer.findFirst({
          where: { layerType: "political", featureId: input.featureId, isActive: true, realmId },
          select: {
            id: true,
            featureId: true,
            displayName: true,
            geometry: true,
            centroid: true,
            boundingBox: true,
            areaSqKm: true,
            countryId: true,
            updatedAt: true,
          },
        }),
        `Feature not found: ${input.featureId}`
      );

      // Find neighboring features whose extent overlaps the feature's bounding box
      const bbox = feature.boundingBox as number[] | null;
      const neighborRows =
        bbox && bbox.length === 4
          ? await findNeighbourRows(ctx.db, realmId, input.featureId, bbox)
          : [];

      // Create or resume session
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const userId = ctx.auth!.userId ?? "system";
      const sessionId = borderSessionId(userId, realmId, input.featureId);
      const session = await ctx.db.mapEditorSession.upsert({
        where: { id: sessionId },
        create: {
          id: sessionId,
          userId,
          featureId: input.featureId,
          sessionData: { undoStack: [], mode: "select" },
          expiresAt,
        },
        update: { expiresAt, updatedAt: new Date() },
      });

      return {
        session: { id: session.id },
        // Only this user's draft of this feature, newer than the feature's last save
        draft: restorableBorderDraft({
          sessionData: session.sessionData,
          sessionUserId: session.userId,
          sessionFeatureId: session.featureId,
          userId,
          featureId: input.featureId,
          featureUpdatedAt: feature.updatedAt,
          neighborUpdatedAt: Object.fromEntries(
            neighborRows.map((row) => [row.featureId, row.updatedAt])
          ),
        }),
        feature: {
          featureId: feature.featureId,
          displayName: feature.displayName,
          geometry: feature.geometry,
          centroid: feature.centroid,
          boundingBox: feature.boundingBox,
          areaSqKm: feature.areaSqKm,
          countryId: feature.countryId,
        },
        neighbors: neighborRows.map(({ featureId, displayName, geometry }) => ({
          featureId,
          displayName,
          geometry,
        })),
      };
    }),

  /** Save border edit draft (auto-save editor state). */
  saveBorderEditDraft: rateLimitedMutationProcedure
    .input(
      z.object({
        sessionId: z.string(),
        sessionData: z.record(z.string(), z.unknown()),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Only the session's own editor saves into it (session ids are `<userId>_<realmId>_<featureId>`).
      const { count } = await ctx.db.mapEditorSession.updateMany({
        where: { id: input.sessionId, userId: ctx.auth?.userId ?? "system" },
        data: {
          // Stamped here: a restore compares it with the feature's (server-side) updatedAt
          sessionData: { ...(input.sessionData as Prisma.InputJsonObject), savedAt: Date.now() },
          updatedAt: new Date(),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });
      if (count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Editor session not found" });
      }
      return { ok: true };
    }),

  /** Submit a border edit for review, or apply it directly (site admins, the founder, map officers). */
  submitBorderEdit: rateLimitedMutationProcedure
    .input(
      z.object({
        featureId: z.string(),
        editSubtype: z.enum(["vertex_edit", "redraw", "split", "merge"]),
        proposedGeometry: geoPolygonalSchema,
        affectedFeatures: z.array(z.string().max(200)).max(5_000).optional(),
        neighborUpdates: z
          .array(
            z.object({
              featureId: z.string(),
              geometry: geoPolygonalSchema,
            })
          )
          .max(100)
          .optional(),
        applyDirectly: z.boolean().default(false),
        reason: z.string().max(5_000).optional(),
        ...realmScopeInput.shape,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { realmId, isEditor } = await borderEditAccess(
        ctx as BorderCtx,
        input.realm,
        input.featureId
      );
      const feature = assertFound(
        await ctx.db.mapLayer.findFirst({
          where: { layerType: "political", featureId: input.featureId, isActive: true, realmId },
          select: { id: true, geometry: true, countryId: true, displayName: true, areaSqKm: true },
        }),
        `Feature not found: ${input.featureId}`
      );
      if (!isEditor) await assertPlayerRequest(ctx.db, realmId, input);

      if (input.applyDirectly) {
        // Direct apply (the realm's map editors) — update geometry immediately
        const {
          calculateArea: flatArea,
          calculateCentroid,
          calculateBBox,
        } = await import("~/lib/maps/border-editor");
        const calculateArea = await realmAreaOf(ctx.db, realmId, flatArea);
        const geom = input.proposedGeometry as unknown as
          import("geojson").Polygon | import("geojson").MultiPolygon;
        await validateGeometryValid(ctx.db, input.proposedGeometry);
        const centroid = calculateCentroid(geom);
        const bbox = calculateBBox(geom);
        const area = calculateArea(geom);

        // Look up neighbor features so we can update them and link to their countries.
        const neighborUpdates = input.neighborUpdates ?? [];
        const neighborRows =
          neighborUpdates.length > 0
            ? await ctx.db.mapLayer.findMany({
                where: {
                  layerType: "political",
                  featureId: { in: neighborUpdates.map((n) => n.featureId) },
                  isActive: true,
                  realmId,
                },
                select: {
                  id: true,
                  featureId: true,
                  countryId: true,
                  areaSqKm: true,
                  geometry: true,
                },
              })
            : [];
        const neighborByFeatureId = new Map(neighborRows.map((r) => [r.featureId, r]));

        // Wrap primary + neighbor updates in a single transaction so a partial
        // failure rolls back everything (no half-moved shared border). Each nation's regions follow its outline.
        const inDraftRealm = await isDraftRealm(ctx.db, realmId);
        let regionsResized = 0;
        // Logged with every row it may touch (the nation, its neighbours, and their regions) so History can revert it
        const touchedCountries = [
          feature.countryId,
          ...neighborRows.map((r) => r.countryId),
        ].filter((id): id is string => !!id);
        const touchedRegions = inDraftRealm
          ? []
          : await ctx.db.subdivision.findMany({
              where: { countryId: { in: touchedCountries }, status: "approved" },
              select: { id: true },
            });
        const neighbourNames =
          neighborRows.length > 0 ? ` and ${neighborRows.length} neighbours` : "";
        const { changeId } = await withMapChange(
          ctx.db,
          {
            realmId,
            userId: ctx.auth?.userId ?? "system",
            countryId: feature.countryId,
            kind: "shape",
            summary: `Saved ${feature.displayName ?? input.featureId}'s border${neighbourNames}`,
          },
          [
            { table: "MapLayer", id: feature.id },
            ...neighborRows.map((r) => ({ table: "MapLayer" as const, id: r.id })),
            ...touchedRegions.map((r) => ({ table: "Subdivision" as const, id: r.id })),
          ],
          async () => ({ result: await saveBorders() })
        );
        // The region changes each nation's new outline implies, planned before the transaction (turf is slow on
        // big nations, and a region too broken to measure is skipped rather than failing the save)
        async function planRegions() {
          const plans = new Map<string, Awaited<ReturnType<typeof planCountryRegions>>>();
          if (feature.countryId) {
            plans.set(
              feature.countryId,
              await planCountryRegions(ctx.db, feature.countryId, geom, asArea(feature.geometry))
            );
          }
          for (const n of neighborUpdates) {
            const row = neighborByFeatureId.get(n.featureId);
            if (row?.countryId) {
              plans.set(
                row.countryId,
                await planCountryRegions(
                  ctx.db,
                  row.countryId,
                  n.geometry as unknown as Area,
                  asArea(row.geometry)
                )
              );
            }
          }
          return plans;
        }
        async function saveBorders() {
          // Validate all neighbor geometries BEFORE opening the transaction so we never hold tx locks
          // while awaiting queries on the outer pool.
          for (const nUpdate of neighborUpdates) {
            if (!neighborByFeatureId.has(nUpdate.featureId)) continue;
            await validateGeometryValid(ctx.db, nUpdate.geometry);
          }
          const regionPlans = inDraftRealm ? new Map() : await planRegions();
          return ctx.db.$transaction(
            async (tx) => {
              await tx.mapLayer.update({
                where: { id: feature.id },
                data: {
                  geometry: input.proposedGeometry as unknown as Prisma.InputJsonValue,
                  centroid,
                  boundingBox: bbox,
                  areaSqKm: area,
                },
              });
              if (!inDraftRealm && feature.countryId) {
                regionsResized += await writeRegionChanges(
                  tx,
                  regionPlans.get(feature.countryId) ?? [],
                  calculateArea
                );
              }

              for (const nUpdate of neighborUpdates) {
                const neighborRow = neighborByFeatureId.get(nUpdate.featureId);
                if (!neighborRow) continue;
                const nGeom = nUpdate.geometry as unknown as
                  import("geojson").Polygon | import("geojson").MultiPolygon;
                const nCentroid = calculateCentroid(nGeom);
                const nBbox = calculateBBox(nGeom);
                const nArea = calculateArea(nGeom);

                await tx.mapLayer.update({
                  where: { id: neighborRow.id },
                  data: {
                    geometry: nUpdate.geometry as unknown as Prisma.InputJsonValue,
                    centroid: nCentroid,
                    boundingBox: nBbox,
                    areaSqKm: nArea,
                  },
                });

                if (!inDraftRealm && neighborRow.countryId) {
                  regionsResized += await writeRegionChanges(
                    tx,
                    regionPlans.get(neighborRow.countryId) ?? [],
                    calculateArea
                  );
                }
              }
            },
            { timeout: 20_000 }
          );
        }

        // The borders are committed: the map version moves even if the Country sync or history below fails
        try {
          if (!inDraftRealm && feature.countryId) {
            // Sync outside the transaction — it does its own internal commits.
            await syncCountryGeometryFromMapLayer(ctx.db, feature.countryId);
            await syncMeasuredFactsToCountry(ctx.db, feature.countryId).catch(() => undefined);

            // Log in BorderHistory
            await ctx.db.borderHistory.create({
              data: {
                countryId: feature.countryId,
                geometry: input.proposedGeometry as unknown as Prisma.InputJsonValue,
                changedBy: ctx.auth?.userId ?? "admin",
                reason: input.reason ?? "Direct map edit via World Editor",
                oldAreaSqMi: feature.areaSqKm ? feature.areaSqKm * 0.386102 : null,
                newAreaSqMi: area ? area * 0.386102 : null,
                areaDeltaSqMi:
                  feature.areaSqKm && area ? (area - feature.areaSqKm) * 0.386102 : null,
              },
            });
          }
          if (!inDraftRealm) {
            for (const nUpdate of neighborUpdates) {
              const neighborRow = neighborByFeatureId.get(nUpdate.featureId);
              if (neighborRow?.countryId) {
                await syncCountryGeometryFromMapLayer(ctx.db, neighborRow.countryId);
                await syncMeasuredFactsToCountry(ctx.db, neighborRow.countryId).catch(
                  () => undefined
                );
              }
            }
          }
        } finally {
          await invalidateRealmMap(ctx.db, realmId, { physical: false });
        }
        if (!inDraftRealm) broadcastMapUpdate("borders", feature.countryId ?? undefined, realmId);

        // Clean up session
        await ctx.db.mapEditorSession.deleteMany({
          where: { id: borderSessionId(ctx.auth!.userId ?? "system", realmId, input.featureId) },
        });

        return { applied: true, editRequestId: null, regionsResized, changeId };
      }

      // Create edit request for review: refused now, as the direct path is, if PostGIS finds the border invalid
      await validateGeometryValid(ctx.db, input.proposedGeometry);
      const editRequest = await ctx.db.mapEditRequest.create({
        data: {
          countryId: feature.countryId ?? "unknown",
          realmId,
          userId: ctx.auth!.userId ?? "system",
          editType: "border_adjust",
          editSubtype: input.editSubtype,
          operation: "update",
          targetId: feature.id,
          proposedData: { geometry: input.proposedGeometry } as object,
          currentData: feature.geometry ?? undefined,
          previousGeometry: feature.geometry ?? undefined,
          affectedFeatures:
            input.neighborUpdates?.map((n) => n.featureId) ?? input.affectedFeatures ?? [],
          status: "pending",
        },
      });

      return { applied: false, editRequestId: editRequest.id, regionsResized: 0, changeId: null };
    }),

  /** Split a country into two new features. */
  splitCountry: rateLimitedMutationProcedure
    .input(
      z.object({
        featureId: z.string(),
        splitLine: z.array(geoPositionSchema).min(2).max(5_000),
        nameA: z.string().max(200),
        nameB: z.string().max(200),
        ...realmScopeInput.shape,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const realmId = await requireMapPowerRealmId(ctx, input.realm, "map_delete_shape");
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const splitLine = input.splitLine.map(([lng, lat]): [number, number] => [lng!, lat!]);
      return splitCountryShape(ctx.db, realmId, userId, { ...input, splitLine });
    }),

  /** Merge two or more countries into one (requires `map_delete_shape`). */
  mergeCountries: rateLimitedMutationProcedure
    .input(
      z.object({
        featureIds: z.array(z.string().min(1)).min(2).max(100),
        newName: z.string().max(200),
        ...realmScopeInput.shape,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const realmId = await requireMapPowerRealmId(ctx, input.realm, "map_delete_shape");
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      return mergeCountryShapes(ctx.db, realmId, userId, input);
    }),

  /** Clean up the current editor geometry (dedupe vertices, remove spikes). */
  repairBorderGeometry: rateLimitedMutationProcedure
    .input(z.object({ geometry: geoPolygonalSchema }))
    .mutation(async ({ input }) => {
      const { sanitizeRegionShape } = await import("~/lib/maps/border-editor");
      const geom = input.geometry as PolygonalGeometry;
      const { geometry, issues } = sanitizeRegionShape(geom, geom);
      return { geometry, issues };
    }),

  /** Rebuild the province adjacency graph for all active political features of a realm (also run after an
   *  import). Requires PostGIS. Returns the number of features updated and pairs found. */
  rebuildAdjacency: adminProcedure
    .input(z.object({ realmId: z.string().default(DEFAULT_REALM_ID) }))
    .mutation(({ ctx, input }) => rebuildAdjacency(ctx.db, input.realmId)),
});
