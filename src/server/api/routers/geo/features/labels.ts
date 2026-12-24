import * as z from "zod";
import {
  createTRPCRouter,
  cachedPublicProcedure,
  standardMutationMapFeatureOwnerProcedure,
} from "~/server/api/trpc";
import { realmScopeInput, viewerRealmId } from "~/server/api/trpc/realm-scope";
import { GEO_FEATURE_INVALIDATE_KEYS_WITH_MAP_LABELS, invalidateCache } from "~/lib/cache";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { validatePointContainment } from "~/lib/maps/geo-validation";
import { realmLabelRank } from "~/lib/maps/realm-labels";
import {
  normalizeFeatureWikiCreate,
  normalizeFeatureWikiUpdate,
} from "~/lib/maps/wiki-link-fields";
import { wikiSourceSchema } from "~/lib/wiki-os/wiki-source-availability";
import { storedRealmLabelRank } from "~/server/modules/maps/realm-labels";
import { withMapChange, nationLogContext } from "~/server/modules/maps/map-change-log";
import { assertFound, assertOwnCountry, coordinatesSchema } from "../core/shared";

export const geoFeaturesLabelsRouter = createTRPCRouter({
  createMapLabel: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        text: z.string().min(1).max(100),
        labelType: z.enum([
          "mountain_range",
          "strait",
          "bay",
          "peninsula",
          "plateau",
          "valley",
          "desert",
          "sea",
          "region",
          "historical",
        ]),
        coordinates: coordinatesSchema,
        fontSize: z.number().min(8).max(48).default(14),
        color: z
          .string()
          .max(64)
          .regex(/^#[0-9a-fA-F]{6}$/)
          .default("#374151"),
        rotation: z.number().min(-180).max(180).default(0),
        letterSpacing: z.number().min(0).max(1).default(0),
        fontWeight: z.enum(["normal", "bold"]).default("normal"),
        opacity: z.number().min(0.1).max(1).default(1),
        minZoom: z.number().min(0).max(18).default(4),
        maxZoom: z.number().min(0).max(22).default(18),
        wikiPageTitle: z.string().max(200).optional(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);
      await validatePointContainment(
        ctx.db as any,
        input.countryId,
        input.coordinates[0],
        input.coordinates[1],
        "Map label"
      );

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const { realmId } = await nationLogContext(ctx.db, input.countryId);
      const { result: label } = await withMapChange(
        ctx.db,
        {
          realmId,
          userId,
          countryId: input.countryId,
          kind: "nation-label",
          summary: `Added label ${input.text}`,
        },
        [],
        async () => {
          const created = await ctx.db.mapLabel.create({
            data: {
              text: input.text,
              countryId: input.countryId,
              labelType: input.labelType,
              coordinates: input.coordinates,
              fontSize: input.fontSize,
              color: input.color,
              rotation: input.rotation,
              letterSpacing: input.letterSpacing,
              fontWeight: input.fontWeight,
              opacity: input.opacity,
              minZoom: input.minZoom,
              maxZoom: input.maxZoom,
              ...normalizeFeatureWikiCreate(input),
              status: "approved",
              submittedBy: userId,
            },
          });
          return { result: created, created: [{ table: "MapLabel", id: created.id }] };
        }
      );
      await invalidateCache(GEO_FEATURE_INVALIDATE_KEYS_WITH_MAP_LABELS);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("mapLabel", input.countryId, realmId);
      return { id: label.id, text: label.text, status: "approved" as const };
    }),

  updateMapLabel: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        labelId: z.string(),
        text: z.string().min(1).max(100).optional(),
        labelType: z
          .enum([
            "mountain_range",
            "strait",
            "bay",
            "peninsula",
            "plateau",
            "valley",
            "desert",
            "sea",
            "region",
            "historical",
          ])
          .optional(),
        coordinates: coordinatesSchema.optional(),
        fontSize: z.number().min(8).max(48).optional(),
        color: z
          .string()
          .max(64)
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
        rotation: z.number().min(-180).max(180).optional(),
        letterSpacing: z.number().min(0).max(1).optional(),
        fontWeight: z.enum(["normal", "bold"]).optional(),
        opacity: z.number().min(0.1).max(1).optional(),
        minZoom: z.number().min(0).max(18).optional(),
        maxZoom: z.number().min(0).max(22).optional(),
        wikiPageTitle: z.string().max(200).nullable().optional(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);
      const existing = assertFound(
        await ctx.db.mapLabel.findFirst({
          where: { id: input.labelId, countryId: input.countryId },
        }),
        "Map label not found"
      );

      if (input.coordinates) {
        await validatePointContainment(
          ctx.db as any,
          input.countryId,
          input.coordinates[0],
          input.coordinates[1],
          "Map label"
        );
      }

      const {
        countryId: _,
        labelId: __,
        wikiPageTitle: _wt,
        wikiSource: _ws,
        ...updateData
      } = input;
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const { realmId } = await nationLogContext(ctx.db, input.countryId);
      const { result: updated } = await withMapChange(
        ctx.db,
        {
          realmId,
          userId,
          countryId: input.countryId,
          kind: "nation-label",
          summary: `Edited label ${input.text ?? existing.text}`,
        },
        [{ table: "MapLabel", id: input.labelId }],
        async () => ({
          result: await ctx.db.mapLabel.update({
            where: { id: input.labelId },
            data: {
              ...Object.fromEntries(Object.entries(updateData).filter(([, v]) => v !== undefined)),
              ...normalizeFeatureWikiUpdate(input, existing),
            },
          }),
        })
      );
      await invalidateCache(GEO_FEATURE_INVALIDATE_KEYS_WITH_MAP_LABELS);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("mapLabel", input.countryId, realmId);
      return { id: updated.id, text: updated.text };
    }),

  deleteMapLabel: standardMutationMapFeatureOwnerProcedure
    .input(z.object({ countryId: z.string(), labelId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);
      const existing = assertFound(
        await ctx.db.mapLabel.findFirst({
          where: { id: input.labelId, countryId: input.countryId },
        }),
        "Map label not found"
      );
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const { realmId } = await nationLogContext(ctx.db, input.countryId);
      await withMapChange(
        ctx.db,
        {
          realmId,
          userId,
          countryId: input.countryId,
          kind: "nation-label",
          summary: `Deleted label ${existing.text}`,
        },
        [{ table: "MapLabel", id: input.labelId }],
        async () => ({ result: await ctx.db.mapLabel.delete({ where: { id: input.labelId } }) })
      );
      await invalidateCache(GEO_FEATURE_INVALIDATE_KEYS_WITH_MAP_LABELS);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("mapLabel", input.countryId, realmId);
      return { id: input.labelId, deleted: true };
    }),

  getAllMapLabels: cachedPublicProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      const realmId = await viewerRealmId(ctx, input?.realm);
      // The realm's nations' labels, then the realm's own labels (oceans, seas, regions, continents)
      const [nationLabels, realmLabels] = await Promise.all([
        ctx.db.mapLabel.findMany({
          where: { status: "approved", country: { realmId } },
          take: 2000,
          include: { country: { select: { name: true, slug: true } } },
        }),
        ctx.db.mapLabel.findMany({
          where: { status: "approved", realmId, countryId: null },
          take: 500,
          include: { country: { select: { name: true, slug: true } } },
        }),
      ]);
      const labels = [...realmLabels, ...nationLabels];

      return {
        type: "FeatureCollection" as const,
        features: labels
          .filter((l) => Array.isArray(l.coordinates) && (l.coordinates as number[]).length >= 2)
          .map((l) => ({
            type: "Feature" as const,
            geometry: { type: "Point" as const, coordinates: l.coordinates as [number, number] },
            properties: {
              id: l.id,
              text: l.text,
              labelType: l.labelType,
              fontSize: l.fontSize,
              color: l.color,
              rotation: l.rotation,
              letterSpacing: l.letterSpacing,
              fontWeight: l.fontWeight,
              fontStyle: l.fontStyle,
              opacity: l.opacity,
              minZoom: l.minZoom,
              maxZoom: l.maxZoom,
              wikiPageTitle: l.wikiPageTitle,
              wikiSource: l.wikiSource,
              countryId: l.countryId,
              countryName: l.country?.name ?? null,
              realmLabel: l.countryId === null,
              // A realm label's rank in the ocean-label style (its kind's unless one is stored)
              rank:
                l.countryId === null
                  ? realmLabelRank(l.labelType, storedRealmLabelRank(l.metadata))
                  : null,
            },
          })),
      };
    }),
});
