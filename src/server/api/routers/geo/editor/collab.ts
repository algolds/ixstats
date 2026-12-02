/**
 * Collaboration router (Batch 6: Working together):
 * - Live editor presence heartbeat & leave (broadcasts over /api/sse/map-updates)
 * - Soft-lock visibility while reshaping a nation
 * - Realm-admin-only pinned Map Notes (listed under Needs attention until resolved)
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput, viewerRealmId } from "~/server/api/trpc/realm-scope";
import type { RealmActor } from "~/server/modules/realms";
import {
  heartbeatEditorPresence,
  leaveEditorPresence,
  listRealmPresence,
} from "~/server/modules/maps/editor-presence";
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
    country?: { name?: string | null; realmId?: string | null } | null;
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

export const geoEditorCollabRouter = createTRPCRouter({
  /** Records this editor's active realm, selected nation, and reshaping soft-lock state. */
  editorPresenceHeartbeat: protectedProcedure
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
      const realmId = await viewerRealmId(c, input.realm);
      const userId = requireClerkId(c);
      const displayName = await resolveDisplayName(c, userId);
      const roster = heartbeatEditorPresence({
        realmId,
        userId,
        displayName,
        featureId: input.featureId ?? null,
        countryId: input.countryId ?? null,
        nationName: input.nationName ?? null,
        reshaping: input.reshaping ?? false,
      });
      return {
        realmId,
        selfUserId: userId,
        editors: roster.filter((e) => e.userId !== userId),
      };
    }),

  /** Removes this editor from the realm's live presence roster on unmount/exit. */
  editorPresenceLeave: protectedProcedure
    .input(realmScopeInput.optional())
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await viewerRealmId(c, input?.realm);
      const userId = requireClerkId(c);
      leaveEditorPresence(realmId, userId);
      return { ok: true };
    }),

  /** Lists currently active co-editors in the realm (excluding the caller). */
  listEditorPresence: protectedProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await viewerRealmId(c, input?.realm);
      const userId = requireClerkId(c);
      return {
        realmId,
        selfUserId: userId,
        editors: listRealmPresence(realmId, { excludeUserId: userId }),
      };
    }),

  /** Lists pinned Map Notes for realm map admins only. */
  listMapNotes: protectedProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        includeResolved: z.boolean().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx as EditorCtx, input.realm);
      return listMapNotes(ctx.db, realmId, { includeResolved: input.includeResolved ?? false });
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
      const userId = requireClerkId(c);
      const displayName = await resolveDisplayName(c, userId);
      try {
        return await createMapNote(ctx.db, realmId, { userId, displayName }, {
          text: input.text,
          coordinates: input.coordinates ?? null,
          featureId: input.featureId ?? null,
          countryId: input.countryId ?? null,
          nationName: input.nationName ?? null,
        });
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
      const userId = requireClerkId(c);
      const updated = await setMapNoteResolved(
        ctx.db,
        realmId,
        input.noteId,
        userId,
        input.resolved
      );
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Map note not found" });
      return updated;
    }),

  /** Deletes a Map Note permanently (realm admins only). */
  deleteMapNote: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, noteId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx as EditorCtx, input.realm);
      const removed = await deleteMapNote(ctx.db, realmId, input.noteId);
      if (!removed) throw new TRPCError({ code: "NOT_FOUND", message: "Map note not found" });
      return { deleted: true };
    }),
});
