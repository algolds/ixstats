/**
 * Generated hydrology: rivers and lakes read from the realm's stored drainage (worked out by the relief step), previewed
 * around a point and added in one History entry; and a rebuild of the relief that works the drainage out again.
 */
import * as z from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import {
  editableMapRealmId,
  realmScopeInput,
  requireMapPowerRealmId,
} from "~/server/api/trpc/realm-scope";
import { queueTerrainRebuild } from "~/server/modules/maps/map-building";
import {
  applyGeneratedHydrology,
  drainageLinesIn,
  hydrologyNear,
  MAX_GENERATED_LAKES,
  MAX_GENERATED_RIVERS,
} from "~/server/modules/maps/realm-drainage";

const positionSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

type Ctx = Parameters<typeof editableMapRealmId>[0] & {
  db: import("@prisma/client").PrismaClient;
  auth?: { userId?: string | null } | null;
  user?: { clerkUserId?: string | null } | null;
};

function clerkId(ctx: Ctx): string {
  const id = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? null;
  if (!id) throw new TRPCError({ code: "UNAUTHORIZED" });
  return id;
}

export const geoEditorDrainageRouter = createTRPCRouter({
  /** The generated rivers and lakes around a point that the realm does not have yet ("missing": not worked out). */
  hydrologyNear: protectedProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        center: positionSchema,
        radiusKm: z.number().min(10).max(5000),
        minAreaKm2: z.number().min(1000).max(1_000_000),
      })
    )
    .query(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx as Ctx, input.realm);
      return hydrologyNear(ctx.db, realmId, input);
    }),

  /** The stored drainage lines in a view, for a drawn river to follow. */
  drainageLines: protectedProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        bbox: z.tuple([
          z.number().min(-180).max(180),
          z.number().min(-90).max(90),
          z.number().min(-180).max(180),
          z.number().min(-90).max(90),
        ]),
        minAreaKm2: z.number().min(1000).max(1_000_000),
      })
    )
    .query(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx as Ctx, input.realm);
      return drainageLinesIn(ctx.db, realmId, input);
    }),

  /** Adds previewed rivers and lakes as realm water, one revertable History entry. */
  applyGeneratedHydrology: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        rivers: z.array(z.array(positionSchema).min(2).max(5000)).max(MAX_GENERATED_RIVERS),
        lakes: z.array(z.array(positionSchema).min(4).max(5000)).max(MAX_GENERATED_LAKES),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (input.rivers.length + input.lakes.length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Nothing to add" });
      }
      const realmId = await editableMapRealmId(ctx as Ctx, input.realm);
      return applyGeneratedHydrology(ctx.db, realmId, clerkId(ctx as Ctx), input);
    }),

  /** Rebuilds the relief in the background, which works the drainage out again; needs `map_coastline`. */
  recomputeDrainage: rateLimitedMutationProcedure
    .input(realmScopeInput)
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const realmId = await requireMapPowerRealmId(c, input.realm, "map_coastline");
      return queueTerrainRebuild(ctx.db, realmId, clerkId(c));
    }),
});
