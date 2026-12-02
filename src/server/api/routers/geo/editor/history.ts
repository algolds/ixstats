/**
 * The realm map's History: the change log, newest first, and Revert. Realm map editors see and revert everything in
 * their realm; players see their own nation's entries and revert only their own.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, protectedProcedure, rateLimitedMutationProcedure } from "~/server/api/trpc";
import { realmScopeInput } from "~/lib/realms/realm-ids";
import { viewerRealmId } from "~/server/api/trpc/realm-scope";
import { realmMapAccess } from "~/server/modules/realms/realms.map-access";
import type { RealmActor } from "~/server/modules/realms/realms.access";
import { listMapChanges, revertMapChange, undoState } from "~/server/modules/maps/map-change-log";
import { HISTORY_KIND_GROUPS, type HistoryKindGroup } from "~/lib/maps/editor/history-kinds";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";

type Ctx = Parameters<typeof viewerRealmId>[0] & {
  db: import("@prisma/client").PrismaClient;
  user?: (Partial<RealmActor> & { countryId?: string | null }) | null;
  auth?: { userId?: string | null } | null;
};

/** Who is asking: the realm, whether they edit its map, and their own nation and Clerk id. */
async function viewer(ctx: Ctx, realm?: string) {
  const realmId = await viewerRealmId(ctx, realm);
  const actor = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
  const access = await realmMapAccess(ctx.db, actor, realmId);
  const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? null;
  if (!userId) throw new TRPCError({ code: "UNAUTHORIZED" });
  return {
    realmId,
    userId,
    isRealmEditor: access.canEdit,
    canRevertOthers: access.mapPowers ? access.mapPowers.map_revert : access.canEdit,
    countryId: ctx.user?.countryId ?? null,
  };
}

const REVERT_MESSAGES = {
  forbidden: "You can revert only your own changes",
  "already-reverted": "That change was already reverted",
  "not-found": "That change is not in this realm's history",
  "changed-outside": "Changed since outside the editor (an import or a rebuild): it can no longer be reverted safely",
} as const;

export const geoEditorHistoryRouter = createTRPCRouter({
  mapHistory: protectedProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(50),
        mine: z.boolean().optional(),
        countryId: z.string().optional(),
        kind: z.enum(Object.keys(HISTORY_KIND_GROUPS) as [HistoryKindGroup, ...HistoryKindGroup[]]).optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const v = await viewer(ctx as Ctx, input.realm);
      if (!v.isRealmEditor && !v.countryId) return { items: [], nextCursor: undefined };
      const page = await listMapChanges(
        ctx.db,
        {
          realmId: v.realmId,
          countryId: v.isRealmEditor ? input.countryId : (v.countryId ?? undefined),
          userId: input.mine ? v.userId : undefined,
          kinds: input.kind ? [...HISTORY_KIND_GROUPS[input.kind]] : undefined,
        },
        { cursor: input.cursor, limit: input.limit }
      );
      const users = await ctx.db.user.findMany({
        where: { clerkUserId: { in: [...new Set(page.items.map((i) => i.userId))] } },
        select: { clerkUserId: true, forumUsername: true, country: { select: { name: true } } },
      });
      const nameOf = new Map(users.map((u) => [u.clerkUserId, u.forumUsername ?? u.country?.name ?? "Someone"]));
      return {
        nextCursor: page.nextCursor,
        items: page.items.map((i) => ({
          ...i,
          byName: i.userId === v.userId ? "You" : (nameOf.get(i.userId) ?? "Someone"),
          canRevert: !i.revertedAt && (v.canRevertOthers || i.userId === v.userId),
        })),
      };
    }),

  /** What Undo and Redo would act on for the viewer (their own entries only). */
  mapUndoState: protectedProcedure.input(realmScopeInput).query(async ({ ctx, input }) => {
    const v = await viewer(ctx as Ctx, input.realm);
    return undoState(ctx.db, v.realmId, v.userId);
  }),

  revertMapChange: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, entryId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const v = await viewer(ctx as Ctx, input.realm);
      const result = await revertMapChange(ctx.db, input.entryId, {
        ...v,
        isRealmEditor: v.canRevertOthers,
      });
      if (result.ok) {
        await invalidateRealmMap(ctx.db, v.realmId);
        return result;
      }
      if (result.reason === "edited-since") {
        const by = await ctx.db.user.findUnique({
          where: { clerkUserId: result.byUserId },
          select: { forumUsername: true, country: { select: { name: true } } },
        });
        const name = result.byUserId === v.userId ? "you" : (by?.forumUsername ?? by?.country?.name ?? "someone");
        throw new TRPCError({ code: "CONFLICT", message: `Edited since by ${name}: revert that first`, cause: result });
      }
      throw new TRPCError({ code: result.reason === "forbidden" ? "FORBIDDEN" : "BAD_REQUEST", message: REVERT_MESSAGES[result.reason] });
    }),
});
