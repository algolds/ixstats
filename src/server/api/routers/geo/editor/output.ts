/**
 * Saved realm map styles router (Batch 4: Output):
 * Lists styles (merged with built-in Political / Physical / Regional presets), creates/updates custom styles,
 * deletes custom styles, and picks the realm's default view style on `/maps`.
 */
import * as z from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, publicProcedure, rateLimitedMutationProcedure } from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput, viewerRealmId } from "~/server/api/trpc/realm-scope";
import { parseRealmMapSettings, withRealmMapSettings } from "~/lib/maps/realm-map-settings";
import {
  DEFAULT_REALM_STYLES,
  RealmMapStyleSchema,
  resolveRealmStyles,
} from "~/lib/maps/realm-map-styles";
import { updateRealmSettings } from "~/server/modules/realms/realm-settings";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";

const BUILTIN_IDS: ReadonlySet<string> = new Set(DEFAULT_REALM_STYLES.map((s) => s.id));

export const geoEditorOutputRouter = createTRPCRouter({
  /** Lists all saved + built-in map styles for the realm (or a country's own realm), along with its default style id. */
  listMapStyles: publicProcedure
    .input(
      z
        .object({
          ...realmScopeInput.shape,
          countryId: z.string().min(1).optional(),
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      let realmId: string;
      if (input?.countryId && !input?.realm) {
        const country = await ctx.db.country.findUnique({
          where: { id: input.countryId },
          select: { realm: { select: { slug: true } } },
        });
        // through the realm's slug, so a hidden (draft, generating, private) realm stays hidden
        realmId = await viewerRealmId(ctx, country?.realm?.slug ?? undefined);
      } else {
        realmId = await viewerRealmId(ctx, input?.realm);
      }
      const realm = await ctx.db.realm.findUnique({
        where: { id: realmId },
        select: { slug: true, name: true, settings: true, mapVersion: true },
      });
      const settings = parseRealmMapSettings(realm?.settings);
      return {
        realmId,
        realmSlug: realm?.slug ?? realmId,
        realmName: realm?.name ?? "World map",
        mapVersion: realm?.mapVersion ?? 0,
        defaultStyleId: settings.defaultStyleId ?? null,
        savedStyleIds: (settings.savedStyles ?? []).map((s) => s.id),
        styles: resolveRealmStyles(settings.savedStyles),
      };
    }),

  /** Creates or updates a saved map style for the realm (realm map editors only). */
  saveMapStyle: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        style: RealmMapStyleSchema,
        setAsDefault: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      const updated = await updateRealmSettings(ctx.db, realmId, (current) => {
        const parsed = parseRealmMapSettings(current);
        const existing = parsed.savedStyles ?? [];
        const nextList = [...existing.filter((s) => s.id !== input.style.id), input.style];
        if (nextList.length > 20) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "A realm can save at most 20 map styles",
          });
        }
        return withRealmMapSettings(current, {
          savedStyles: nextList,
          ...(input.setAsDefault ? { defaultStyleId: input.style.id } : {}),
        });
      });
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      const next = parseRealmMapSettings(updated);
      return {
        styles: resolveRealmStyles(next.savedStyles),
        defaultStyleId: next.defaultStyleId ?? "political",
      };
    }),

  /** Deletes a custom saved style (or resets a customised built-in style back to its default). */
  deleteMapStyle: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, styleId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      const updated = await updateRealmSettings(ctx.db, realmId, (current) => {
        const parsed = parseRealmMapSettings(current);
        const remaining = (parsed.savedStyles ?? []).filter((s) => s.id !== input.styleId);
        const resetDefault =
          parsed.defaultStyleId === input.styleId && !BUILTIN_IDS.has(input.styleId)
            ? "political"
            : parsed.defaultStyleId;
        return withRealmMapSettings(current, {
          savedStyles: remaining.length > 0 ? remaining : null,
          defaultStyleId: resetDefault ?? null,
        });
      });
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      const next = parseRealmMapSettings(updated);
      return {
        styles: resolveRealmStyles(next.savedStyles),
        defaultStyleId: next.defaultStyleId ?? "political",
      };
    }),

  /** Picks which saved style is the realm's default view on `/maps`. */
  setDefaultMapStyle: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, styleId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      const updated = await updateRealmSettings(ctx.db, realmId, (current) => {
        const parsed = parseRealmMapSettings(current);
        const all = resolveRealmStyles(parsed.savedStyles);
        if (!all.some((s) => s.id === input.styleId)) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Map style not found" });
        }
        return withRealmMapSettings(current, { defaultStyleId: input.styleId });
      });
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      const next = parseRealmMapSettings(updated);
      return { defaultStyleId: next.defaultStyleId ?? "political" };
    }),
});
