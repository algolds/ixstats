/**
 * The realm map's History: the change log, newest first, and Revert. Realm map editors see and revert everything in
 * their realm; players see their own nation's entries and revert only their own.
 */
import * as z from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { MAP_DRAFT_REALM_STATUS, realmScopeInput } from "~/lib/realms/realm-ids";
import { MAP_POWER_LABELS } from "~/lib/realms/realm-region";
import { viewerRealmId } from "~/server/api/trpc/realm-scope";
import { realmMapAccess } from "~/server/modules/realms/realms.map-access";
import type { RealmActor } from "~/server/modules/realms/realms.access";
import { listMapChanges, revertMapChange, undoState } from "~/server/modules/maps/map-change-log";
import { HISTORY_KIND_GROUPS, type HistoryKindGroup } from "~/lib/maps/editor/history-kinds";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";

type Ctx = Parameters<typeof viewerRealmId>[0] & {
  db: import("@prisma/client").PrismaClient;
  user?:
    | (Partial<RealmActor> & {
        countryId?: string | null;
        country?: { realmId?: string | null } | null;
      })
    | null;
  auth?: { userId?: string | null } | null;
};

/** Who is asking: the realm, whether they edit its map, whether the realm is frozen, and their own nation. */
async function viewer(ctx: Ctx, realm?: string) {
  const realmId = await viewerRealmId(ctx, realm);
  const actor = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
  const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? null;
  if (!userId) throw new TRPCError({ code: "UNAUTHORIZED" });
  const [access, realmRow, ownedCountry] = await Promise.all([
    realmMapAccess(ctx.db, actor, realmId),
    ctx.db.realm.findUnique({
      where: { id: realmId },
      select: { status: true },
    }),
    actor?.id
      ? ctx.db.country.findFirst({
          where: { realmId, ownerUserId: actor.id },
          select: { id: true },
        })
      : Promise.resolve(null),
  ]);
  let isReadOnly = realmRow?.status === "archived" || realmRow?.status === "closed";
  if (!isReadOnly && realmRow?.status === MAP_DRAFT_REALM_STATUS) {
    const draft = await ctx.db.mapDraft?.findUnique({
      where: { draftRealmId: realmId },
      select: { status: true },
    });
    if (!draft || draft.status !== "open") isReadOnly = true;
  }
  // A nation linked only through User.countryId still counts, when it is in this realm
  const linkedCountryId =
    ctx.user?.country?.realmId === realmId ? (ctx.user.countryId ?? null) : null;
  const ownedCountryId = ownedCountry?.id ?? linkedCountryId;
  return {
    realmId,
    userId,
    isRealmEditor: access.canEdit,
    isFounder: access.isFounder,
    mapPowers: access.mapPowers,
    isReadOnly,
    canRevertOthers:
      !isReadOnly && (access.mapPowers ? access.mapPowers.map_revert : access.canEdit),
    countryId: ownedCountryId,
  };
}

const COASTLINE_CHANGE_KINDS = new Set(["coastline", "continent-created", "terrain-area"]);
const DELETE_SHAPE_CHANGE_KINDS = new Set([
  "nation-shape-deleted",
  "nation-created",
  "split",
  "merge",
]);

function hasEntryRevertPower(
  kind: string,
  v: {
    isFounder: boolean;
    mapPowers: Partial<Record<keyof typeof MAP_POWER_LABELS, boolean>> | null;
  }
): boolean {
  if (v.isFounder || !v.mapPowers) return true;
  if (kind === "checkpoint-restored" && !v.mapPowers.map_restore_checkpoint) return false;
  if (COASTLINE_CHANGE_KINDS.has(kind) && !v.mapPowers.map_coastline) return false;
  if (DELETE_SHAPE_CHANGE_KINDS.has(kind) && !v.mapPowers.map_delete_shape) return false;
  return true;
}

const REVERT_MESSAGES = {
  forbidden: "You can revert only your own changes on your current nation",
  "already-reverted": "That change was already reverted",
  identity: "Renames and flags are changed back in the nation inspector",
  "not-found": "That change is not in this realm's history",
  "changed-outside":
    "Changed since outside the editor (an import or a rebuild): it can no longer be reverted safely",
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
        kind: z
          .enum(Object.keys(HISTORY_KIND_GROUPS) as [HistoryKindGroup, ...HistoryKindGroup[]])
          .optional(),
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
      const nameOf = new Map(
        users.map((u) => [u.clerkUserId, u.forumUsername ?? u.country?.name ?? "Someone"])
      );
      return {
        nextCursor: page.nextCursor,
        items: page.items.map(({ userId: entryUserId, ...rest }) => ({
          ...rest,
          byName: entryUserId === v.userId ? "You" : (nameOf.get(entryUserId) ?? "Someone"),
          canRevert:
            !v.isReadOnly &&
            !rest.revertedAt &&
            rest.kind !== "identity" &&
            hasEntryRevertPower(rest.kind, v) &&
            (v.canRevertOthers ||
              (entryUserId === v.userId &&
                (v.isRealmEditor || Boolean(v.countryId && rest.countryId === v.countryId)))),
        })),
      };
    }),

  /** What Undo and Redo would act on for the viewer (their own entries only). */
  mapUndoState: protectedProcedure.input(realmScopeInput).query(async ({ ctx, input }) => {
    const v = await viewer(ctx as Ctx, input.realm);
    if (v.isReadOnly) return { undo: null, redo: null };
    return undoState(ctx.db, v.realmId, v.userId);
  }),

  revertMapChange: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, entryId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const v = await viewer(ctx as Ctx, input.realm);
      if (v.isReadOnly) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "This realm is archived or closed and its map can't be changed",
        });
      }
      const result = await revertMapChange(ctx.db, input.entryId, {
        realmId: v.realmId,
        userId: v.userId,
        isRealmEditor: v.isRealmEditor,
        canRevertOthers: v.canRevertOthers,
        isFounder: v.isFounder,
        mapPowers: v.mapPowers,
        ownedCountryId: v.isRealmEditor ? undefined : v.countryId,
      });
      if (result.ok) {
        await invalidateRealmMap(ctx.db, v.realmId, { physical: result.physical });
        return result;
      }
      if (result.reason === "missing-power") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `You need the "${MAP_POWER_LABELS[result.power]}" permission from the realm founder to revert this change`,
        });
      }
      if (result.reason === "edited-since") {
        const by = await ctx.db.user.findUnique({
          where: { clerkUserId: result.byUserId },
          select: { forumUsername: true, country: { select: { name: true } } },
        });
        const name =
          result.byUserId === v.userId
            ? "you"
            : (by?.forumUsername ?? by?.country?.name ?? "someone");
        throw new TRPCError({
          code: "CONFLICT",
          message: `Edited since by ${name}: revert that first`,
          cause: { reason: result.reason, entryId: result.entryId },
        });
      }
      throw new TRPCError({
        code: result.reason === "forbidden" ? "FORBIDDEN" : "BAD_REQUEST",
        message: REVERT_MESSAGES[result.reason],
      });
    }),
});
