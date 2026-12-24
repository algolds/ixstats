import * as z from "zod";
import { imageUrlSchema } from "~/server/shared/image-url-schema";
import {
  createTRPCRouter,
  cachedPublicProcedure,
  standardMutationCountryOwnerProcedure,
} from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";
import {
  assertCountryRealmReadable,
  realmScopeInput,
  viewerRealmId,
} from "~/server/api/trpc/realm-scope";
import { GEO_FEATURE_INVALIDATE_KEYS_WITH_STORY_PINS, invalidateCache } from "~/lib/cache";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { validatePointContainment, checkNameUniqueness } from "~/lib/maps/geo-validation";
import {
  normalizeFeatureWikiCreate,
  normalizeFeatureWikiUpdate,
} from "~/lib/maps/wiki-link-fields";
import { wikiSourceSchema } from "~/lib/wiki-os/wiki-source-availability";
import { withMapChange, nationLogContext } from "~/server/modules/maps/map-change-log";
import { assertFound, assertOwnCountry, coordinatesSchema } from "../core/shared";
import { assertStorylineInCountry } from "./storylines";

export const geoFeaturesStoryPinsRouter = createTRPCRouter({
  createStoryPin: standardMutationCountryOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        title: z.string().min(1).max(200),
        content: z.string().min(1).max(15000),
        contentFormat: z.enum(["plain", "markdown"]).default("plain"),
        category: z.enum([
          "battle",
          "founding",
          "treaty",
          "cultural",
          "religious",
          "natural",
          "trade",
          "exploration",
          "naval",
          "settlement",
          "government",
          "biography",
          "linguistic",
          "upheaval",
        ]),
        importance: z.number().int().min(0).max(2).default(0),
        coordinates: coordinatesSchema,
        ixTimeYear: z.number().int().optional(),
        eraLabel: z.string().max(100).optional(),
        wikiPageTitle: z.string().max(200).optional(),
        wikiSource: wikiSourceSchema.nullish(),
        photos: z.array(imageUrlSchema).max(10).optional(),
        thumbnailUrl: imageUrlSchema.optional(),
        icon: z.string().max(200).optional(),
        storylineId: z.string().optional(),
        storylineOrder: z.number().int().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);
      await validatePointContainment(
        ctx.db as any,
        input.countryId,
        input.coordinates[0],
        input.coordinates[1],
        "Story pin"
      );
      await checkNameUniqueness(ctx.db as any, input.countryId, input.title, "storyPin");
      // A pin may only join a storyline of its own country.
      if (input.storylineId) {
        await assertStorylineInCountry(ctx.db, input.storylineId, input.countryId);
      }

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const { realmId } = await nationLogContext(ctx.db, input.countryId);
      const { result: pin } = await withMapChange(
        ctx.db,
        {
          realmId,
          userId,
          countryId: input.countryId,
          kind: "pin",
          summary: `Added story pin ${input.title}`,
        },
        [],
        async () => {
          const created = await ctx.db.storyPin.create({
            data: {
              title: input.title,
              content: input.content,
              contentFormat: input.contentFormat,
              countryId: input.countryId,
              category: input.category,
              importance: input.importance,
              coordinates: input.coordinates,
              ixTimeYear: input.ixTimeYear,
              eraLabel: input.eraLabel,
              ...normalizeFeatureWikiCreate(input),
              photos: input.photos ?? [],
              thumbnailUrl: input.thumbnailUrl,
              icon: input.icon,
              storylineId: input.storylineId,
              storylineOrder: input.storylineOrder,
              status: "approved",
              submittedBy: userId,
            },
          });
          return { result: created, created: [{ table: "StoryPin", id: created.id }] };
        }
      );
      await invalidateCache(GEO_FEATURE_INVALIDATE_KEYS_WITH_STORY_PINS);
      broadcastMapUpdate("storyPin", input.countryId, realmId);

      // Auto-generate ThinkPages news for major/legendary story pins
      if (input.importance >= 1) {
        import("~/lib/diplomacy/news-generator")
          .then(({ generateStoryPinNews }) => {
            generateStoryPinNews(
              ctx.db,
              input.countryId,
              pin.title,
              input.category,
              input.importance,
              input.ixTimeYear
            ).catch((err: unknown) => {
              console.error("[Geo] Background op failed:", (err as Error).message);
            });
          })
          .catch((err: unknown) => {
            console.error("[Geo] Background op failed:", (err as Error).message);
          });
      }

      return { id: pin.id, title: pin.title, status: "approved" as const };
    }),

  updateStoryPin: standardMutationCountryOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        pinId: z.string(),
        title: z.string().min(1).max(200).optional(),
        content: z.string().min(1).max(15000).optional(),
        contentFormat: z.enum(["plain", "markdown"]).optional(),
        category: z
          .enum([
            "battle",
            "founding",
            "treaty",
            "cultural",
            "religious",
            "natural",
            "trade",
            "exploration",
            "naval",
            "settlement",
            "government",
            "biography",
            "linguistic",
            "upheaval",
          ])
          .optional(),
        importance: z.number().int().min(0).max(2).optional(),
        coordinates: coordinatesSchema.optional(),
        ixTimeYear: z.number().int().nullable().optional(),
        eraLabel: z.string().max(100).nullable().optional(),
        wikiPageTitle: z.string().max(200).nullable().optional(),
        wikiSource: wikiSourceSchema.nullish(),
        photos: z.array(imageUrlSchema).max(10).optional(),
        thumbnailUrl: imageUrlSchema.nullable().optional(),
        icon: z.string().max(200).nullable().optional(),
        storylineId: z.string().nullable().optional(),
        storylineOrder: z.number().int().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);
      const existing = assertFound(
        await ctx.db.storyPin.findFirst({
          where: { id: input.pinId, countryId: input.countryId },
        }),
        "Story pin not found"
      );

      if (input.coordinates) {
        await validatePointContainment(
          ctx.db as any,
          input.countryId,
          input.coordinates[0],
          input.coordinates[1],
          "Story pin"
        );
      }
      if (input.storylineId) {
        await assertStorylineInCountry(ctx.db, input.storylineId, input.countryId);
      }
      if (input.title) {
        await checkNameUniqueness(
          ctx.db as any,
          input.countryId,
          input.title,
          "storyPin",
          input.pinId
        );
      }

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const { realmId } = await nationLogContext(ctx.db, input.countryId);
      const { result: updated } = await withMapChange(
        ctx.db,
        {
          realmId,
          userId,
          countryId: input.countryId,
          kind: "pin",
          summary: `Edited story pin ${input.title ?? existing.title}`,
        },
        [{ table: "StoryPin", id: input.pinId }],
        async () => ({
          result: await ctx.db.storyPin.update({
            where: { id: input.pinId },
            data: {
              ...(input.title && { title: input.title }),
              ...(input.content && { content: input.content }),
              ...(input.contentFormat && { contentFormat: input.contentFormat }),
              ...(input.category && { category: input.category }),
              ...(input.importance !== undefined && { importance: input.importance }),
              ...(input.coordinates && { coordinates: input.coordinates }),
              ...(input.ixTimeYear !== undefined && { ixTimeYear: input.ixTimeYear }),
              ...(input.eraLabel !== undefined && { eraLabel: input.eraLabel }),
              ...normalizeFeatureWikiUpdate(input, existing),
              ...(input.photos && { photos: input.photos }),
              ...(input.thumbnailUrl !== undefined && { thumbnailUrl: input.thumbnailUrl }),
              ...(input.icon !== undefined && { icon: input.icon }),
              ...(input.storylineId !== undefined && { storylineId: input.storylineId }),
              ...(input.storylineOrder !== undefined && { storylineOrder: input.storylineOrder }),
            },
          }),
        })
      );
      await invalidateCache(GEO_FEATURE_INVALIDATE_KEYS_WITH_STORY_PINS);
      broadcastMapUpdate("storyPin", input.countryId, realmId);
      return { id: updated.id, title: updated.title };
    }),

  deleteStoryPin: standardMutationCountryOwnerProcedure
    .input(z.object({ countryId: z.string(), pinId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);
      const existing = assertFound(
        await ctx.db.storyPin.findFirst({
          where: { id: input.pinId, countryId: input.countryId },
        }),
        "Story pin not found"
      );
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const { realmId } = await nationLogContext(ctx.db, input.countryId);
      await withMapChange(
        ctx.db,
        {
          realmId,
          userId,
          countryId: input.countryId,
          kind: "pin",
          summary: `Deleted story pin ${existing.title}`,
        },
        [{ table: "StoryPin", id: input.pinId }],
        async () => ({ result: await ctx.db.storyPin.delete({ where: { id: input.pinId } }) })
      );
      await invalidateCache(GEO_FEATURE_INVALIDATE_KEYS_WITH_STORY_PINS);
      broadcastMapUpdate("storyPin", input.countryId, realmId);
      return { id: input.pinId, deleted: true };
    }),

  /** Full story pin data with wiki enrichment for the modal view. */
  getStoryPinFull: cachedPublicProcedure
    .input(z.object({ pinId: z.string() }))
    .query(async ({ ctx, input }) => {
      const pin = await ctx.db.storyPin.findUnique({
        where: { id: input.pinId },
        select: {
          id: true,
          countryId: true,
          subdivisionId: true,
          title: true,
          content: true,
          contentFormat: true,
          category: true,
          importance: true,
          ixTimeYear: true,
          eraLabel: true,
          coordinates: true,
          wikiPageTitle: true,
          wikiSource: true,
          photos: true,
          thumbnailUrl: true,
          icon: true,
          metadata: true,
          storylineId: true,
          storylineOrder: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          country: { select: { id: true, name: true, slug: true } },
          storyline: {
            select: {
              id: true,
              title: true,
              color: true,
              description: true,
              pins: {
                select: {
                  id: true,
                  title: true,
                  ixTimeYear: true,
                  eraLabel: true,
                  category: true,
                  coordinates: true,
                },
                where: { status: "approved" },
                orderBy: [{ storylineOrder: "asc" }, { ixTimeYear: "asc" }],
              },
            },
          },
        },
      });
      if (!pin || pin.status !== "approved") {
        throw new TRPCError({ code: "NOT_FOUND", message: "Story pin not found" });
      }
      await assertCountryRealmReadable(ctx, pin.countryId, "Story pin not found");

      // Fetch wiki enrichment if linked
      let wikiEnrichment = null;
      if (pin.wikiPageTitle) {
        try {
          const { enrichFromWiki } = await import("~/lib/maps/story-pin-enrichment");
          wikiEnrichment = await enrichFromWiki(pin.wikiPageTitle, pin.wikiSource);
        } catch {
          // Wiki enrichment is best-effort
        }
      }

      // Fetch related pins: nearby (same country) and same-era
      const relatedPins = await ctx.db.storyPin.findMany({
        where: {
          countryId: pin.countryId,
          status: "approved",
          id: { not: pin.id },
          ...(pin.ixTimeYear != null
            ? {
                ixTimeYear: { gte: pin.ixTimeYear - 50, lte: pin.ixTimeYear + 50 },
              }
            : {}),
        },
        select: {
          id: true,
          title: true,
          category: true,
          ixTimeYear: true,
          eraLabel: true,
          coordinates: true,
          thumbnailUrl: true,
        },
        take: 10,
        orderBy: { ixTimeYear: "asc" },
      });

      return { pin, wikiEnrichment, relatedPins };
    }),

  getAllStoryPins: cachedPublicProcedure
    .input(
      z
        .object({
          category: z.string().optional(),
          minYear: z.number().int().optional(),
          maxYear: z.number().int().optional(),
          storylineId: z.string().optional(),
          ...realmScopeInput.shape,
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      const where: Record<string, unknown> = {
        status: "approved",
        country: { realmId: await viewerRealmId(ctx, input?.realm) },
      };
      if (input?.category) where.category = input.category;
      if (input?.storylineId) where.storylineId = input.storylineId;
      if (input?.minYear !== undefined || input?.maxYear !== undefined) {
        where.ixTimeYear = {};
        if (input?.minYear !== undefined)
          (where.ixTimeYear as Record<string, unknown>).gte = input.minYear;
        if (input?.maxYear !== undefined)
          (where.ixTimeYear as Record<string, unknown>).lte = input.maxYear;
      }
      const pins = await ctx.db.storyPin.findMany({
        where,
        select: {
          id: true,
          title: true,
          category: true,
          importance: true,
          storylineId: true,
          ixTimeYear: true,
          eraLabel: true,
          coordinates: true,
          wikiPageTitle: true,
          wikiSource: true,
          thumbnailUrl: true,
          icon: true,
          countryId: true,
          country: { select: { name: true, slug: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 10_000,
      });
      return {
        type: "FeatureCollection" as const,
        features: pins
          .filter((p) => Array.isArray(p.coordinates) && (p.coordinates as number[]).length >= 2)
          .map((p) => ({
            type: "Feature" as const,
            geometry: { type: "Point" as const, coordinates: p.coordinates as [number, number] },
            properties: {
              id: p.id,
              title: p.title,
              category: p.category,
              importance: p.importance,
              storylineId: p.storylineId,
              ixTimeYear: p.ixTimeYear,
              eraLabel: p.eraLabel,
              wikiPageTitle: p.wikiPageTitle,
              wikiSource: p.wikiSource,
              icon: p.icon,
              thumbnailUrl: p.thumbnailUrl,
              countryId: p.countryId,
              countryName: p.country.name,
              countrySlug: p.country.slug,
            },
          })),
      };
    }),
});
