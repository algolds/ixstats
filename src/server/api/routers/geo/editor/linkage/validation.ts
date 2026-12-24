import * as z from "zod";
import { Prisma } from "@prisma/client";
import {
  createTRPCRouter,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput } from "~/server/api/trpc/realm-scope";
import { TRPCError } from "@trpc/server";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { normalizeFlagUrl } from "~/lib/flags/normalization";
import { findAllById } from "~/lib/system/find-all-by-id";
import { AUTO_LINK_MIN_CONFIDENCE } from "~/lib/maps/nation-name-matching";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { assertCountryInFeatureRealm } from "~/server/shared/realm-link-guard";
import { isDraftRealm } from "~/server/modules/maps/map-draft-guard";
import { withMapChange } from "~/server/modules/maps/map-change-log";
import { linkRegionMatches, realmMatchSuggestions } from "./matching";
import { isSiteAdmin, type RealmActor } from "~/server/modules/realms";

export const geoEditorLinkageValidationRouter = createTRPCRouter({
  /** Validate country ↔ map feature linkage. Returns inconsistencies. */
  validateLinkage: protectedProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      // The edited realm's political map layers and countries (ruling E-o)
      const realmId = await editableMapRealmId(ctx, input?.realm);
      // Realm staff see owners by forum name only; account ids stay with site admins
      const ownerLabel = (owner: { clerkUserId: string; forumUsername: string | null } | null) =>
        owner?.forumUsername ??
        (isSiteAdmin(ctx.user as RealmActor) ? owner?.clerkUserId : null) ??
        null;
      const [mapLayers, countries, geometryRows] = await Promise.all([
        ctx.db.mapLayer.findMany({
          where: { layerType: "political", isActive: true, realmId },
          take: 50_000,
          select: {
            id: true,
            featureId: true,
            displayName: true,
            countryId: true,
            areaSqKm: true,
          },
        }),
        ctx.db.country.findMany({
          where: { isDemo: false, realmId },
          take: 50_000,
          select: {
            id: true,
            name: true,
            slug: true,
            flag: true,
            landArea: true,
            owner: { select: { clerkUserId: true, forumUsername: true } },
          },
        }),
        ctx.db.country.findMany({
          where: { isDemo: false, realmId, geometry: { not: Prisma.AnyNull } },
          take: 50_000,
          select: { id: true },
        }),
      ]);
      const withGeometry = new Set(geometryRows.map((c) => c.id));

      const mapLayerByCountryId = new Map(
        mapLayers.filter((l) => l.countryId).map((l) => [l.countryId!, l])
      );
      const countryById = new Map(countries.map((c) => [c.id, c]));

      const issues: Array<{
        type:
          | "no_map_link"
          | "orphan_geometry"
          | "missing_geometry_sync"
          | "missing_area_sync"
          | "stale_map_link";
        countryId: string;
        countryName: string;
        featureId?: string;
        featureName?: string;
        detail: string;
      }> = [];

      // Countries with no MapLayer link
      for (const country of countries) {
        const mapLayer = mapLayerByCountryId.get(country.id);

        if (!mapLayer) {
          // Country has no linked map feature
          if (withGeometry.has(country.id) || (country.landArea && country.landArea > 0)) {
            issues.push({
              type: "orphan_geometry",
              countryId: country.id,
              countryName: country.name,
              detail: `Country has geometry/landArea but no MapLayer link`,
            });
          } else {
            issues.push({
              type: "no_map_link",
              countryId: country.id,
              countryName: country.name,
              detail: `Country has no linked map feature`,
            });
          }
        } else {
          // Country IS linked — check data sync
          if (!withGeometry.has(country.id)) {
            issues.push({
              type: "missing_geometry_sync",
              countryId: country.id,
              countryName: country.name,
              featureId: mapLayer.featureId,
              featureName: mapLayer.displayName ?? mapLayer.featureId,
              detail: `MapLayer linked but Country.geometry is null`,
            });
          }
          if (!country.landArea && mapLayer.areaSqKm) {
            issues.push({
              type: "missing_area_sync",
              countryId: country.id,
              countryName: country.name,
              featureId: mapLayer.featureId,
              featureName: mapLayer.displayName ?? mapLayer.featureId,
              detail: `MapLayer has areaSqKm=${mapLayer.areaSqKm?.toFixed(0)} but Country.landArea is null`,
            });
          }
        }
      }

      // MapLayers pointing to non-existent countries
      for (const layer of mapLayers) {
        if (layer.countryId && !countryById.has(layer.countryId)) {
          issues.push({
            type: "stale_map_link",
            countryId: layer.countryId,
            countryName: "(deleted)",
            featureId: layer.featureId,
            featureName: layer.displayName ?? layer.featureId,
            detail: `MapLayer links to non-existent country ${layer.countryId}`,
          });
        }
      }

      // Build linkage summary
      const linked = countries.filter((c) => mapLayerByCountryId.has(c.id));
      const unlinked = countries.filter((c) => !mapLayerByCountryId.has(c.id));

      return {
        totalCountries: countries.length,
        linkedCount: linked.length,
        unlinkedCount: unlinked.length,
        issueCount: issues.length,
        issues,
        linked: linked.map((c) => {
          const ml = mapLayerByCountryId.get(c.id)!;
          return {
            countryId: c.id,
            countryName: c.name,
            countryFlag: normalizeFlagUrl(c.flag),
            featureId: ml.featureId,
            featureName: ml.displayName ?? ml.featureId,
            areaSqKm: ml.areaSqKm,
            hasOwner: c.owner !== null,
            ownerName: ownerLabel(c.owner),
          };
        }),
        unlinked: unlinked.map((c) => ({
          countryId: c.id,
          countryName: c.name,
          countryFlag: normalizeFlagUrl(c.flag),
          hasGeometry: withGeometry.has(c.id),
          hasLandArea: !!(c.landArea && c.landArea > 0),
          hasOwner: c.owner !== null,
          ownerName: ownerLabel(c.owner),
        })),
      };
    }),

  /**
   * Auto-Match's review list: each unlinked region of the edited realm with the nation its name points to and
   * how sure the match is (exact, normalised, state form, or a similar spelling).
   */
  suggestLinkageMatches: protectedProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input?.realm);
      return realmMatchSuggestions(ctx.db, realmId);
    }),

  /**
   * Repair linkage: sync geometry/area from MapLayer to Country, auto-match by name (the confident matches
   * only), link the matches picked from the review list, or link one feature by hand.
   */
  repairLinkage: rateLimitedMutationProcedure
    .input(
      z.object({
        action: z.enum(["sync_all", "auto_match", "apply_matches", "link_by_name"]),
        /** For link_by_name: map featureId to countryId */
        featureId: z.string().optional(),
        countryId: z.string().optional(),
        /** For apply_matches: the reviewed region → nation pairs (several regions may share a nation). */
        matches: z
          .array(z.object({ featureId: z.string().min(1), countryId: z.string().min(1) }))
          .max(5000)
          .optional(),
        ...realmScopeInput.shape,
      })
    )
    .mutation(async ({ ctx, input }) => {
      let repaired = 0;
      // Every action works inside the edited realm (site admins anywhere; founders and map officers in theirs)
      const realmId = await editableMapRealmId(ctx, input.realm);
      const inDraft = await isDraftRealm(ctx.db, realmId).catch(() => false);
      const userId = ctx.user?.clerkUserId ?? "system";

      // Draft realms hold temporary copies of MapLayer only — never mutate live Country rows from a draft.
      if (inDraft) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Linkage repair runs on the live realm map, not inside a draft",
        });
      }

      // The actions write the map in steps (linking, then syncing each nation), so the map version moves even
      // when one fails midway
      try {
        if (input.action === "sync_all") {
          // Re-sync geometry + area from MapLayer → Country for the realm's linked countries, once per nation
          const linkedLayers = await findAllById((page) =>
            ctx.db.mapLayer.findMany({
              where: { layerType: "political", countryId: { not: null }, isActive: true, realmId },
              select: { id: true, countryId: true },
              ...page,
            })
          );
          for (const countryId of new Set(linkedLayers.map((ml) => ml.countryId))) {
            if (!countryId) continue;
            await syncCountryGeometryFromMapLayer(ctx.db, countryId);
            repaired++;
          }
        }

        if (input.action === "auto_match") {
          const { suggestions } = await realmMatchSuggestions(ctx.db, realmId);
          const confident = suggestions.filter((s) => s.confidence >= AUTO_LINK_MIN_CONFIDENCE);
          const targetLayers =
            confident.length > 0
              ? await ctx.db.mapLayer.findMany({
                  where: {
                    layerType: "political",
                    isActive: true,
                    realmId,
                    countryId: null,
                    featureId: { in: confident.map((s) => s.featureId) },
                  },
                  select: { id: true },
                })
              : [];
          if (targetLayers.length > 0) {
            const { result } = await withMapChange(
              ctx.db,
              {
                realmId,
                userId,
                kind: "linkage",
                summary: `Auto-matched ${confident.length} map shape(s) to nations`,
              },
              targetLayers.map((l) => ({ table: "MapLayer" as const, id: l.id })),
              async () => ({ result: await linkRegionMatches(ctx.db, realmId, confident) })
            );
            repaired = result;
          }
        }

        if (input.action === "apply_matches") {
          const pairs = input.matches ?? [];
          const targetLayers =
            pairs.length > 0
              ? await ctx.db.mapLayer.findMany({
                  where: {
                    layerType: "political",
                    isActive: true,
                    realmId,
                    countryId: null,
                    featureId: { in: pairs.map((m) => m.featureId) },
                  },
                  select: { id: true },
                })
              : [];
          if (targetLayers.length > 0) {
            const { result } = await withMapChange(
              ctx.db,
              {
                realmId,
                userId,
                kind: "linkage",
                summary: `Linked ${pairs.length} reviewed map shape(s) to nations`,
              },
              targetLayers.map((l) => ({ table: "MapLayer" as const, id: l.id })),
              async () => ({ result: await linkRegionMatches(ctx.db, realmId, pairs) })
            );
            repaired = result;
          }
        }

        if (input.action === "link_by_name" && input.featureId && input.countryId) {
          const ml = await ctx.db.mapLayer.findFirst({
            where: { layerType: "political", featureId: input.featureId, isActive: true, realmId },
            select: { id: true, featureId: true, displayName: true },
          });
          if (!ml) throw new TRPCError({ code: "NOT_FOUND", message: "Feature not found" });
          await assertCountryInFeatureRealm(ctx.db, input.countryId, realmId);

          await withMapChange(
            ctx.db,
            {
              realmId,
              userId,
              countryId: input.countryId,
              kind: "linkage",
              summary: `Linked "${ml.displayName ?? ml.featureId}" to a nation`,
            },
            [{ table: "MapLayer", id: ml.id }],
            async () => {
              await ctx.db.mapLayer.update({
                where: { id: ml.id },
                data: { countryId: input.countryId! },
              });
              return { result: 1 };
            }
          );
          await syncCountryGeometryFromMapLayer(ctx.db, input.countryId);
          repaired = 1;
        }
      } finally {
        await invalidateRealmMap(ctx.db, realmId, { physical: false });
      }

      return { repaired };
    }),
});
