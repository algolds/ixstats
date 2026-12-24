/**
 * Collaboration router (Batch 6: Working together):
 * - Live editor presence heartbeat & leave (broadcasts over /api/sse/map-collab)
 * - Soft-lock visibility while reshaping a nation
 * - Realm-admin-only pinned Map Notes (listed under Needs attention until resolved)
 */
import * as z from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput, viewerRealmId } from "~/server/api/trpc/realm-scope";
import { realmMapAccess, type RealmActor } from "~/server/modules/realms";
import {
  heartbeatEditorPresence,
  leaveEditorPresence,
  listRealmPresence,
  opaquePresenceId,
} from "~/server/modules/maps/editor-presence";
import { resolveSourceRealmIdForDraft } from "~/server/modules/maps/map-draft-guard";
import {
  createMapNote,
  deleteMapNote,
  listMapNotes,
  setMapNoteResolved,
} from "~/server/modules/maps/map-notes";

type EditorCtx = Parameters<typeof editableMapRealmId>[0] & {
  db: import("@prisma/client").PrismaClient;
  auth?: { userId?: string | null } | null;
  user?: (Partial<RealmActor> & {
    forumUsername?: string | null;
    country?: { id?: string | null; name?: string | null; realmId?: string | null } | null;
  }) | null;
};

function requireClerkId(ctx: EditorCtx): string {
  const id = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? null;
  if (!id) throw new TRPCError({ code: "UNAUTHORIZED" });
  return id;
}

async function resolveDisplayName(ctx: EditorCtx, userId: string): Promise<string> {
  if (ctx.user?.forumUsername) return ctx.user.forumUsername;
  if (ctx.user?.country?.name) return ctx.user.country.name;
  const user = await ctx.db.user.findUnique({
    where: { clerkUserId: userId },
    select: { forumUsername: true, country: { select: { name: true } } },
  });
  return user?.forumUsername ?? user?.country?.name ?? "Editor";
}

/**
 * Authorizes editor presence in `realmSlug`: either a realm map editor (`realmMapAccess.canEdit`),
 * or a nation owner working inside their own nation's realm. Prevents unauthorized users from
 * spoofing soft-locks or enumerating private draft editors.
 */
async function authorizePresenceRealm(
  ctx: EditorCtx,
  realmSlug: string | undefined,
  requestedCountryId?: string | null
): Promise<{ realmId: string; canEditRealm: boolean }> {
  const realmId = await viewerRealmId(ctx, realmSlug);
  const actor = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
  if (!actor) throw new TRPCError({ code: "UNAUTHORIZED" });
  const access = await realmMapAccess(ctx.db, actor, realmId);
  if (access.canEdit) return { realmId, canEditRealm: true };

  if (requestedCountryId) {
    const owned = await ctx.db.country.findFirst({
      where: { id: requestedCountryId, realmId, ownerUserId: actor.id },
      select: { id: true },
    });
    if (owned) return { realmId, canEditRealm: false };
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You can only report editor presence for nations you own",
    });
  }

  const ownsAnyInRealm =
    ctx.user?.country?.realmId === realmId ||
    Boolean(
      await ctx.db.country.findFirst({
        where: { ownerUserId: actor.id, realmId },
        select: { id: true },
      })
    );
  if (!ownsAnyInRealm) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: access.reason ?? "You don't have editor access in this realm",
    });
  }
  return { realmId, canEditRealm: false };
}

/** Resolves the canonical nation/shape label server-side so callers cannot spoof arbitrary banners. */
async function resolveNationLabel(
  db: import("@prisma/client").PrismaClient,
  realmId: string,
  featureId: string | null,
  countryId: string | null
): Promise<string | null> {
  if (featureId) {
    const layer = await db.mapLayer.findFirst({
      where: { realmId, layerType: "political", featureId, isActive: true },
      select: { displayName: true, country: { select: { name: true } } },
    });
    if (layer) return layer.country?.name ?? layer.displayName ?? null;
  }
  if (countryId) {
    const country = await db.country.findFirst({
      where: { id: countryId, realmId },
      select: { name: true },
    });
    if (country) return country.name;
  }
  return null;
}

/** Resolves map notes storage realm: draft realms share their parent source realm's admin notes. */
const notesStorageRealmId = resolveSourceRealmIdForDraft;

export const geoEditorCollabRouter = createTRPCRouter({
  /** Records this editor's active realm, selected nation, and reshaping soft-lock state. */
  editorPresenceHeartbeat: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        featureId: z.string().min(1).max(120).nullish(),
        countryId: z.string().min(1).max(120).nullish(),
        nationName: z.string().trim().max(120).nullish(),
        reshaping: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const userId = requireClerkId(c);
      const { realmId, canEditRealm } = await authorizePresenceRealm(
        c,
        input.realm,
        input.countryId ?? null
      );
      const displayName = await resolveDisplayName(c, userId);
      const nationName = await resolveNationLabel(
        ctx.db,
        realmId,
        input.featureId ?? null,
        input.countryId ?? null
      );
      const selfId = opaquePresenceId(userId);
      const roster = heartbeatEditorPresence({
        realmId,
        userId,
        displayName,
        featureId: canEditRealm ? (input.featureId ?? null) : null,
        countryId: input.countryId ?? null,
        nationName,
        reshaping: canEditRealm ? (input.reshaping ?? false) : false,
      });
      return {
        realmId,
        selfUserId: selfId,
        editors: roster.filter((e) => e.userId !== selfId),
      };
    }),

  /** Removes this editor from the realm's live presence roster on unmount/exit. */
  editorPresenceLeave: rateLimitedMutationProcedure
    .input(realmScopeInput.optional())
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const userId = requireClerkId(c);
      const { realmId } = await authorizePresenceRealm(c, input?.realm);
      leaveEditorPresence(realmId, userId);
      return { ok: true };
    }),

  /** Lists currently active co-editors in the realm (excluding the caller). */
  listEditorPresence: protectedProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const userId = requireClerkId(c);
      const { realmId } = await authorizePresenceRealm(c, input?.realm);
      const selfId = opaquePresenceId(userId);
      return {
        realmId,
        selfUserId: selfId,
        editors: listRealmPresence(realmId, { excludeUserId: userId }),
      };
    }),

  /** Lists pinned Map Notes for realm map admins only (redacts raw Clerk IDs). */
  listMapNotes: protectedProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        includeResolved: z.boolean().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx as EditorCtx, input.realm);
      const targetRealmId = await notesStorageRealmId(ctx.db, realmId);
      const notes = await listMapNotes(ctx.db, targetRealmId, {
        includeResolved: input.includeResolved ?? false,
      });
      return notes.map((n) => ({
        ...n,
        authorId: "",
        resolvedBy: n.resolvedBy ? "resolved" : null,
      }));
    }),

  /** Pins a new realm-admin-only Map Note to a spot ([lng, lat]) and/or nation. */
  createMapNote: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        text: z.string().trim().min(1).max(600),
        coordinates: z
          .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
          .nullish(),
        featureId: z.string().min(1).max(120).nullish(),
        countryId: z.string().min(1).max(120).nullish(),
        nationName: z.string().trim().max(120).nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await editableMapRealmId(c, input.realm);
      const targetRealmId = await notesStorageRealmId(ctx.db, realmId);
      const userId = requireClerkId(c);
      const displayName = await resolveDisplayName(c, userId);
      try {
        const created = await createMapNote(ctx.db, targetRealmId, { userId, displayName }, {
          text: input.text,
          coordinates: input.coordinates ?? null,
          featureId: input.featureId ?? null,
          countryId: input.countryId ?? null,
          nationName: input.nationName ?? null,
        });
        return { ...created, authorId: "", resolvedBy: null };
      } catch (err) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: err instanceof Error ? err.message : "Could not create map note",
        });
      }
    }),

  /** Marks a Map Note resolved or reopens it (realm admins only). */
  resolveMapNote: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        noteId: z.string().min(1),
        resolved: z.boolean(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await editableMapRealmId(c, input.realm);
      const targetRealmId = await notesStorageRealmId(ctx.db, realmId);
      const userId = requireClerkId(c);
      const updated = await setMapNoteResolved(
        ctx.db,
        targetRealmId,
        input.noteId,
        userId,
        input.resolved
      );
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Map note not found" });
      return { ...updated, authorId: "", resolvedBy: updated.resolvedBy ? "resolved" : null };
    }),

  /** Deletes a Map Note permanently (realm admins only). */
  deleteMapNote: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, noteId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx as EditorCtx, input.realm);
      const targetRealmId = await notesStorageRealmId(ctx.db, realmId);
      const removed = await deleteMapNote(ctx.db, targetRealmId, input.noteId);
      if (!removed) throw new TRPCError({ code: "NOT_FOUND", message: "Map note not found" });
      return { deleted: true };
    }),
});
