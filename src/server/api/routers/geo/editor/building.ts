/**
 * World-building router (Batch 3):
 * - Draw new nation from scratch (snapping to neighbours & coast)
 * - Delete a nation's shape (inspect + atomic revertable delete keeping Country record)
 * - Recolour a nation in the inspector
 * - Coastline editing (grow/cut land, add/remove islands) + terrain update status
 * - Move / rotate / scale a selected area (continent or group of nations)
 * - Generate terrain in a drawn area blending into surrounding relief
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput, requireMapPowerRealmId } from "~/server/api/trpc/realm-scope";
import { realmMapAccess, type RealmActor } from "~/server/modules/realms";
import { geoBuildingPolygonalSchema } from "~/server/shared/map-geojson-zod";
import type { Polygonal } from "~/lib/maps/editor/building-geom";
import {
  applyContinentPatch,
  createNationShape,
  deleteNationShape,
  editRealmCoastline,
  generateTerrainInArea,
  getTerrainUpdateStatus,
  inspectNationShapeDeletion,
  transformSelectedNations,
} from "~/server/modules/maps/map-building";
import { syncNationIdentityFromMap } from "~/server/modules/maps/nation-sync";

const polygonalSchema = geoBuildingPolygonalSchema;

const COASTLINE_OPS = ["grow", "cut", "add-island", "remove-island"] as const;

type EditorCtx = Parameters<typeof editableMapRealmId>[0] & {
  db: import("@prisma/client").PrismaClient;
  auth?: { userId?: string | null } | null;
  user?: (Partial<RealmActor> & { country?: { realmId?: string | null } | null }) | null;
};

function requireClerkId(ctx: EditorCtx): string {
  const id = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? null;
  if (!id) throw new TRPCError({ code: "UNAUTHORIZED" });
  return id;
}

export const geoEditorBuildingRouter = createTRPCRouter({
  /** Draws a new nation shape from scratch, snapping to neighbours and coastlines. */
  createNationShape: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        name: z.string().trim().min(1).max(100),
        geometry: polygonalSchema,
        fillColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        snapToleranceDeg: z.number().min(0).max(2).optional(),
        countryId: z.string().min(1).nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await editableMapRealmId(c, input.realm);
      const userId = requireClerkId(c);
      try {
        return await createNationShape(ctx.db, realmId, userId, {
          name: input.name,
          geometry: input.geometry as Polygonal,
          fillColor: input.fillColor,
          snapToleranceDeg: input.snapToleranceDeg,
          countryId: input.countryId ?? null,
        });
      } catch (e) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not create nation shape",
        });
      }
    }),

  /** Lists regions, cities, and places affected by deleting a nation's shape before confirmation. */
  inspectDeleteNationShape: protectedProcedure
    .input(z.object({ ...realmScopeInput.shape, featureId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx as EditorCtx, input.realm);
      const preview = await inspectNationShapeDeletion(ctx.db, realmId, input.featureId);
      if (!preview) throw new TRPCError({ code: "NOT_FOUND", message: "Nation shape not found" });
      return preview;
    }),

  /** Deletes a nation's shape and regions while keeping the Country record intact; requires `map_delete_shape`. */
  deleteNationShape: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, featureId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await requireMapPowerRealmId(c, input.realm, "map_delete_shape");
      const userId = requireClerkId(c);
      const result = await deleteNationShape(ctx.db, realmId, input.featureId, userId);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Nation shape not found" });
      return result;
    }),

  /** Recolours a nation's political shape in the inspector. */
  recolorNationShape: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        featureId: z.string().min(1),
        fillColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await editableMapRealmId(c, input.realm);
      const userId = requireClerkId(c);
      const result = await syncNationIdentityFromMap(ctx.db, realmId, userId, {
        featureId: input.featureId,
        fillColor: input.fillColor,
      });
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Nation shape not found" });
      return { featureId: result.featureId, fillColor: result.fillColor ?? input.fillColor };
    }),

  /** Edits coastline (grow/cut land, add/remove island); requires `map_coastline` (founder-only by default). */
  editCoastline: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        operation: z.enum(COASTLINE_OPS),
        geometry: polygonalSchema,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await requireMapPowerRealmId(c, input.realm, "map_coastline");
      const userId = requireClerkId(c);
      const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
      const access = await realmMapAccess(ctx.db, actor, realmId);
      const canDeleteShape = access.isFounder || Boolean(access.mapPowers?.map_delete_shape);
      try {
        return await editRealmCoastline(
          ctx.db,
          realmId,
          userId,
          {
            operation: input.operation,
            geometry: input.geometry as Polygonal,
          },
          { canDeleteShape }
        );
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not apply coastline edit",
        });
      }
    }),

  /** Reports whether a background terrain rebuild job is running for the realm ("Terrain updating" note). */
  terrainUpdateStatus: protectedProcedure.input(realmScopeInput).query(async ({ ctx, input }) => {
    const realmId = await editableMapRealmId(ctx as EditorCtx, input.realm);
    return getTerrainUpdateStatus(ctx.db, realmId);
  }),

  /** Moves, rotates, or scales a selected group of nations around one shared pivot, keeping shared borders intact. */
  transformArea: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        featureIds: z.array(z.string().min(1)).min(1).max(300),
        translateLng: z.number().min(-180).max(180).default(0),
        translateLat: z.number().min(-85).max(85).default(0),
        rotateDeg: z.number().min(-360).max(360).default(0),
        scaleFactor: z.number().min(0.25).max(4).default(1),
        includeLandAndTerrain: z.boolean().default(true),
        allowOverlap: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = input.includeLandAndTerrain
        ? await requireMapPowerRealmId(c, input.realm, "map_coastline")
        : await editableMapRealmId(c, input.realm);
      const userId = requireClerkId(c);
      try {
        return await transformSelectedNations(ctx.db, realmId, userId, {
          featureIds: input.featureIds,
          translateLng: input.translateLng,
          translateLat: input.translateLat,
          rotateDeg: input.rotateDeg,
          scaleFactor: input.scaleFactor,
          includeLandAndTerrain: input.includeLandAndTerrain,
          allowOverlap: input.allowOverlap,
        });
      } catch (e) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not transform selected area",
        });
      }
    }),

  /** Generates blended altitude bands strictly inside a drawn area and queues relief rebuild. */
  generateTerrainArea: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        areaGeometry: polygonalSchema,
        seed: z.number().int().min(1).max(2_147_483_647).default(42),
        reliefStrength: z.number().min(0.15).max(1).default(0.65),
        mountainChains: z.number().int().min(1).max(6).default(2),
        surroundingElevationM: z.number().min(0).max(4000).default(200),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await requireMapPowerRealmId(c, input.realm, "map_coastline");
      const userId = requireClerkId(c);
      try {
        return await generateTerrainInArea(ctx.db, realmId, userId, {
          areaGeometry: input.areaGeometry as Polygonal,
          seed: input.seed,
          reliefStrength: input.reliefStrength,
          mountainChains: input.mountainChains,
          surroundingElevationM: input.surroundingElevationM,
        });
      } catch (e) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not generate terrain in area",
        });
      }
    }),

  /** Creates a new UPG v2 continent (or regenerates canonical terrain) inside a drawn area; requires `map_coastline`. */
  applyContinentPatch: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        mode: z.enum(["new-continent", "terrain-only"]).default("new-continent"),
        areaGeometry: polygonalSchema,
        sketchedCoastline: polygonalSchema.nullish(),
        continentName: z.string().trim().max(80).optional(),
        seed: z.number().int().min(1).max(2_147_483_647).default(42),
        reliefStrength: z.number().min(0.15).max(1).default(0.65),
        mountainChains: z.number().int().min(1).max(6).default(2),
        surroundingElevationM: z.number().min(0).max(4000).default(150),
        islandShare: z.number().min(0).max(0.5).default(0.14),
        coastlineComplexity: z.number().min(0.2).max(1).default(0.6),
        includeClimate: z.boolean().optional(),
        includeRivers: z.boolean().optional(),
        includeLakes: z.boolean().optional(),
        includeNations: z.boolean().default(false),
        nationCount: z.number().int().min(1).max(24).default(4),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await requireMapPowerRealmId(c, input.realm, "map_coastline");
      const userId = requireClerkId(c);
      try {
        return await applyContinentPatch(ctx.db, realmId, userId, {
          mode: input.mode,
          areaGeometry: input.areaGeometry as Polygonal,
          sketchedCoastline: (input.sketchedCoastline as Polygonal | null | undefined) ?? null,
          continentName: input.continentName,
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
        });
      } catch (e) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not apply continent patch",
        });
      }
    }),
});
