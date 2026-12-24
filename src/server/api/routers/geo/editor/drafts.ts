/**
 * Realm map drafts router: list/create named private drafts, preview & share links,
 * compare draft vs live, three-way merge conflict preview, publish (one History entry) and discard.
 */
import * as z from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput, viewerRealmId } from "~/server/api/trpc/realm-scope";
import { realmMapAccess, type RealmActor } from "~/server/modules/realms";
import { resolveSourceRealmIdForDraft } from "~/server/modules/maps/map-draft-guard";
import {
  DraftPublishPermissionError,
  compareDraftToLive,
  createDraft,
  discardDraft,
  getDraftContext,
  listDrafts,
  previewDraftMerge,
  publishDraft,
  updateDraftPreview,
} from "~/server/modules/maps/map-drafts";

const PREVIEW_SCOPES = ["off", "users", "realm"] as const;
const MERGE_CHOICES = ["draft", "live"] as const;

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

/** Resolves an editor's target realm to its live source realm when currently viewing a draft. */
async function liveEditableRealmId(ctx: EditorCtx, realm?: string): Promise<string> {
  const id = await editableMapRealmId(ctx, realm);
  return resolveSourceRealmIdForDraft(ctx.db, id);
}

export const geoEditorDraftsRouter = createTRPCRouter({
  /** Returns draft metadata when the active `?realm=` is an open draft the viewer may see; else null. */
  draftContext: publicProcedure.input(realmScopeInput).query(async ({ ctx, input }) => {
    const realmId = await viewerRealmId(ctx as EditorCtx, input.realm);
    const info = await getDraftContext(ctx.db, realmId);
    if (!info) return null;
    const actor = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
    const access = await realmMapAccess(ctx.db, actor, realmId);
    return {
      ...info,
      canEdit: access.canEdit,
      // Only realm editors see the private preview settings/token
      previewToken: access.canEdit ? info.previewToken : null,
      previewUserIds: access.canEdit ? info.previewUserIds : [],
    };
  }),

  /** Lists open drafts for the realm (realm map editors only). */
  listDrafts: protectedProcedure.input(realmScopeInput).query(async ({ ctx, input }) => {
    const c = ctx as EditorCtx;
    const sourceRealmId = await liveEditableRealmId(c, input.realm);
    const userId = c.auth?.userId ?? c.user?.clerkUserId ?? null;
    const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
    const [access, items] = await Promise.all([
      realmMapAccess(ctx.db, actor, sourceRealmId),
      listDrafts(ctx.db, sourceRealmId),
    ]);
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
    return items.map(({ createdBy, previewToken, previewUserIds, ...rest }) => {
      const canManagePreview = access.isFounder || (userId !== null && createdBy === userId);
      return {
        ...rest,
        previewToken: canManagePreview ? previewToken : null,
        previewUserIds: canManagePreview ? previewUserIds : [],
        byName: nameOf.get(createdBy) ?? "Admin",
      };
    });
  }),

  /** Creates a new named private draft copied from the live realm map. */
  createDraft: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, name: z.string().trim().min(1).max(80) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const sourceRealmId = await liveEditableRealmId(c, input.realm);
      const userId = requireClerkId(c);
      try {
        const { createdBy: _createdBy, ...draft } = await createDraft(
          ctx.db,
          sourceRealmId,
          userId,
          input.name
        );
        return draft;
      } catch (e) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not create draft",
        });
      }
    }),

  /** Computes the three-way merge plan (auto-applied changes + conflicts with GeoJSON) for a draft. */
  previewDraftMerge: protectedProcedure
    .input(z.object({ ...realmScopeInput.shape, draftId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const sourceRealmId = await liveEditableRealmId(ctx as EditorCtx, input.realm);
      const preview = await previewDraftMerge(ctx.db, input.draftId, sourceRealmId);
      if (!preview) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      return preview;
    }),

  /** Compares the active draft against its live realm (available to editors and authorized previewers). */
  compareDraftToLive: publicProcedure.input(realmScopeInput).query(async ({ ctx, input }) => {
    const realmId = await viewerRealmId(ctx as EditorCtx, input.realm);
    const compared = await compareDraftToLive(ctx.db, realmId);
    if (!compared) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
    return compared;
  }),

  /** Publishes an open draft via three-way merge as ONE revertable History entry on the live realm. */
  publishDraft: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        draftId: z.string().min(1),
        resolutions: z.record(z.string(), z.enum(MERGE_CHOICES)).default({}),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const sourceRealmId = await liveEditableRealmId(c, input.realm);
      const userId = requireClerkId(c);
      const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
      const access = await realmMapAccess(ctx.db, actor, sourceRealmId);
      const canEditCoastline = access.isFounder || Boolean(access.mapPowers?.map_coastline);
      const canDeleteShape = access.isFounder || Boolean(access.mapPowers?.map_delete_shape);
      try {
        const result = await publishDraft(
          ctx.db,
          input.draftId,
          sourceRealmId,
          userId,
          input.resolutions,
          { canEditCoastline, canDeleteShape }
        );
        if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
        return result;
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof DraftPublishPermissionError) {
          throw new TRPCError({ code: "FORBIDDEN", message: e.message });
        }
        throw new TRPCError({
          code: "CONFLICT",
          message: e instanceof Error ? e.message : "Could not publish draft",
        });
      }
    }),

  /** Discards an open draft and deletes its hidden draft realm copy (founder or draft creator only). */
  discardDraft: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, draftId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const sourceRealmId = await liveEditableRealmId(c, input.realm);
      const userId = requireClerkId(c);
      const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
      const access = await realmMapAccess(ctx.db, actor, sourceRealmId);
      if (!access.isFounder && typeof ctx.db.mapDraft?.findFirst === "function") {
        const existing = await ctx.db.mapDraft.findFirst({
          where: { id: input.draftId, sourceRealmId, status: "open" },
          select: { createdBy: true },
        });
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
        if (existing.createdBy !== userId) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only the realm founder or the editor who created this draft can discard it",
          });
        }
      }
      const ok = await discardDraft(ctx.db, input.draftId, sourceRealmId);
      if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      return { discarded: true };
    }),

  /** Updates read-only preview sharing (off, chosen players, or whole realm) and returns the preview URL path. */
  updateDraftPreview: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        draftId: z.string().min(1),
        scope: z.enum(PREVIEW_SCOPES),
        userIds: z.array(z.string().min(1).max(120)).max(200).optional(),
        regenerateToken: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const sourceRealmId = await liveEditableRealmId(c, input.realm);
      const userId = requireClerkId(c);
      const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
      const access = await realmMapAccess(ctx.db, actor, sourceRealmId);
      if (!access.isFounder && typeof ctx.db.mapDraft?.findFirst === "function") {
        const existing = await ctx.db.mapDraft.findFirst({
          where: { id: input.draftId, sourceRealmId, status: "open" },
          select: { createdBy: true },
        });
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
        if (existing.createdBy !== userId) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "Only the realm founder or the editor who created this draft can change its preview sharing",
          });
        }
      }
      const updated = await updateDraftPreview(ctx.db, input.draftId, sourceRealmId, {
        scope: input.scope,
        userIds: input.userIds,
        regenerateToken: input.regenerateToken,
      });
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
      return updated;
    }),
});
