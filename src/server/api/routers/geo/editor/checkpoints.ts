/**
 * Realm map checkpoints & comparison router:
 * - Full snapshots capped at 10 per realm (oldest dropped)
 * - Restore as one guarded, revertable History entry
 * - What changed since / Compare against a checkpoint or a past date
 */
import * as z from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput, requireMapPowerRealmId } from "~/server/api/trpc/realm-scope";
import { realmMapAccess, type RealmActor } from "~/server/modules/realms";
import { resolveSourceRealmIdForDraft } from "~/server/modules/maps/map-draft-guard";
import {
  MAX_CHECKPOINTS_PER_REALM,
  compareWithCheckpoint,
  compareWithDate,
  createCheckpoint,
  deleteCheckpoint,
  listCheckpoints,
  restoreCheckpoint,
} from "~/server/modules/maps/map-checkpoints";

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

/** The founder, or an officer with `map_restore_checkpoint`, may delete checkpoints other people saved. */
async function mayDeleteAnyCheckpoint(ctx: EditorCtx, realmId: string): Promise<boolean> {
  const actor = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
  const access = await realmMapAccess(ctx.db, actor, realmId);
  return access.isFounder || Boolean(access.mapPowers?.map_restore_checkpoint);
}

async function liveEditableRealmId(ctx: EditorCtx, realm?: string): Promise<string> {
  const id = await editableMapRealmId(ctx, realm);
  return resolveSourceRealmIdForDraft(ctx.db, id);
}

export const geoEditorCheckpointsRouter = createTRPCRouter({
  /** Lists the realm's checkpoints (max 10), newest first. */
  listCheckpoints: protectedProcedure.input(realmScopeInput).query(async ({ ctx, input }) => {
    const realmId = await liveEditableRealmId(ctx as EditorCtx, input.realm);
    const items = await listCheckpoints(ctx.db, realmId);
    const users =
      items.length === 0
        ? []
        : await ctx.db.user.findMany({
            where: { clerkUserId: { in: [...new Set(items.map((i) => i.createdBy))] } },
            select: { clerkUserId: true, forumUsername: true, country: { select: { name: true } } },
          });
    const nameOf = new Map(
      users.map((u) => [u.clerkUserId, u.forumUsername ?? u.country?.name ?? "Admin"])
    );
    return {
      maxCount: MAX_CHECKPOINTS_PER_REALM,
      items: items.map(({ createdBy, ...rest }) => ({
        ...rest,
        byName: nameOf.get(createdBy) ?? "Admin",
      })),
    };
  }),

  /** Saves a named checkpoint of the live realm map (oldest dropped when exceeding 10). */
  createCheckpoint: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, name: z.string().trim().min(1).max(80) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await liveEditableRealmId(c, input.realm);
      const userId = requireClerkId(c);
      const { checkpoint, prunedCount } = await createCheckpoint(
        ctx.db,
        realmId,
        userId,
        input.name,
        await mayDeleteAnyCheckpoint(c, realmId)
      );
      const { createdBy: _createdBy, ...safeCheckpoint } = checkpoint;
      return { checkpoint: safeCheckpoint, prunedCount };
    }),

  /** Deletes a checkpoint (requires founder, `map_restore_checkpoint`, or being the checkpoint's creator). */
  deleteCheckpoint: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, checkpointId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await liveEditableRealmId(c, input.realm);
      const userId = requireClerkId(c);
      const canDeleteAny = await mayDeleteAnyCheckpoint(c, realmId);
      if (!canDeleteAny && typeof ctx.db.mapCheckpoint?.findFirst === "function") {
        const cp = await ctx.db.mapCheckpoint.findFirst({
          where: { id: input.checkpointId, realmId },
          select: { createdBy: true },
        });
        if (!cp) throw new TRPCError({ code: "NOT_FOUND", message: "Checkpoint not found" });
        if (cp.createdBy !== userId) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: 'You need the "Restore checkpoints" permission from the realm founder to delete someone else\'s checkpoint',
          });
        }
      }
      const ok = await deleteCheckpoint(ctx.db, realmId, input.checkpointId);
      if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "Checkpoint not found" });
      return { deleted: true };
    }),

  /** Restores a checkpoint onto the live realm map; requires `map_restore_checkpoint` (founder-only by default). */
  restoreCheckpoint: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, checkpointId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const id = await requireMapPowerRealmId(c, input.realm, "map_restore_checkpoint");
      const realmId = await resolveSourceRealmIdForDraft(ctx.db, id);
      const userId = requireClerkId(c);
      const result = await restoreCheckpoint(ctx.db, realmId, input.checkpointId, userId);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Checkpoint not found" });
      return result;
    }),

  /** Compares the live realm map against a saved checkpoint or a past date (dashed overlay + diff list). */
  compareMapState: protectedProcedure
    .input(
      z
        .object({
          ...realmScopeInput.shape,
          checkpointId: z.string().min(1).optional(),
          sinceDate: z.string().min(1).optional(),
        })
        .refine((v) => Boolean(v.checkpointId) !== Boolean(v.sinceDate), {
          message: "Provide either checkpointId or sinceDate",
        })
    )
    .query(async ({ ctx, input }) => {
      const realmId = await liveEditableRealmId(ctx as EditorCtx, input.realm);
      if (input.checkpointId) {
        const res = await compareWithCheckpoint(ctx.db, realmId, input.checkpointId);
        if (!res) throw new TRPCError({ code: "NOT_FOUND", message: "Checkpoint not found" });
        return res;
      }
      const parsed = new Date(input.sinceDate!);
      if (Number.isNaN(parsed.getTime())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid comparison date" });
      }
      return compareWithDate(ctx.db, realmId, parsed);
    }),
});
