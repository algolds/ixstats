import { z } from "zod";
import { createTRPCRouter, standardMutationMapFeatureOwnerProcedure } from "~/server/api/trpc";
import { withMapChange, nationRealmId } from "~/server/modules/maps/map-change-log";
import { invalidateCache } from "~/lib/cache";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { upsertPeak, upsertNamedRiver, upsertNamedLake } from "~/lib/country-geo/named-features";
import { normalizeFeatureWikiUpdate } from "~/lib/maps/wiki-link-fields";
import { wikiSourceSchema } from "~/lib/wiki-os/wiki-source-availability";
import { assertFound, assertOwnCountry, coordinatesSchema } from "../core/shared";
import { assertOwnerMayEdit } from "~/server/shared/map-feature-lock";

/** A logged named feature's change: who made it, in which realm and nation, and what History says. */
function featureChange(
  realmId: string,
  userId: string,
  countryId: string,
  kind: "peak" | "river" | "lake",
  summary: string
) {
  return { realmId, userId, countryId, kind, summary };
}

export const geoFeaturesNamedFeaturesRouter = createTRPCRouter({
  // ─── Peak CRUD ───
  createPeak: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        name: z.string().min(1).max(100),
        coordinates: coordinatesSchema,
        elevation: z.number().min(-500).max(9000),
        prominence: z.number().min(0).max(9000).optional(),
        subdivisionId: z.string().nullish(),
        wikiPageTitle: z.string().max(200).optional(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await nationRealmId(ctx.db, input.countryId);
      const { result: peak } = await withMapChange(
        ctx.db,
        featureChange(realmId, userId, input.countryId, "peak", `Added peak ${input.name}`),
        [],
        async () => {
          const created = await upsertPeak(ctx.db, input.countryId, {
            ...input,
            submittedBy: userId,
          });
          return { result: created, created: [{ table: "Peak", id: created.id }] };
        }
      );

      await invalidateCache(["geoCore.getAllMapFeatures", "countryGeo.getCountryGeoBundle"]);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("peak", input.countryId, realmId);

      return peak;
    }),

  updatePeak: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        peakId: z.string(),
        name: z.string().min(1).max(100).optional(),
        coordinates: coordinatesSchema.optional(),
        elevation: z.number().min(-500).max(9000).optional(),
        prominence: z.number().min(0).max(9000).nullish(),
        subdivisionId: z.string().nullish(),
        wikiPageTitle: z.string().max(200).nullish(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const existing = assertFound(
        await ctx.db.peak.findFirst({
          where: { id: input.peakId, countryId: input.countryId },
        }),
        "Peak not found"
      );
      assertOwnerMayEdit(ctx, existing, "peak");
      const wiki = normalizeFeatureWikiUpdate(input, existing);

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await nationRealmId(ctx.db, input.countryId);
      const { result: peak } = await withMapChange(
        ctx.db,
        featureChange(
          realmId,
          userId,
          input.countryId,
          "peak",
          input.name ? `Renamed peak ${input.name}` : `Edited peak ${existing.name}`
        ),
        [{ table: "Peak", id: existing.id }],
        async () => ({
          result: await upsertPeak(ctx.db, input.countryId, {
            id: input.peakId,
            name: input.name ?? existing.name,
            coordinates: input.coordinates ?? existing.coordinates,
            elevation: input.elevation ?? existing.elevation,
            prominence: input.prominence !== undefined ? input.prominence : existing.prominence,
            subdivisionId:
              input.subdivisionId !== undefined ? input.subdivisionId : existing.subdivisionId,
            wikiPageTitle:
              wiki.wikiPageTitle !== undefined ? wiki.wikiPageTitle : existing.wikiPageTitle,
            wikiSource: wiki.wikiSource !== undefined ? wiki.wikiSource : existing.wikiSource,
          }),
        })
      );

      await invalidateCache(["geoCore.getAllMapFeatures", "countryGeo.getCountryGeoBundle"]);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("peak", input.countryId, realmId);

      return peak;
    }),

  deletePeak: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        peakId: z.string(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const existing = assertFound(
        await ctx.db.peak.findFirst({
          where: { id: input.peakId, countryId: input.countryId },
        }),
        "Peak not found"
      );
      assertOwnerMayEdit(ctx, existing, "peak");

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await nationRealmId(ctx.db, input.countryId);
      await withMapChange(
        ctx.db,
        featureChange(realmId, userId, input.countryId, "peak", `Deleted peak ${existing.name}`),
        [{ table: "Peak", id: existing.id }],
        async () => ({ result: await ctx.db.peak.delete({ where: { id: input.peakId } }) })
      );

      await invalidateCache(["geoCore.getAllMapFeatures", "countryGeo.getCountryGeoBundle"]);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("peak", input.countryId, realmId);

      return { id: input.peakId, deleted: true };
    }),

  // ─── NamedRiver CRUD ───
  createNamedRiver: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        name: z.string().min(1).max(100),
        geometry: z.record(z.string(), z.unknown()),
        wikiPageTitle: z.string().max(200).optional(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await nationRealmId(ctx.db, input.countryId);
      const { result: river } = await withMapChange(
        ctx.db,
        featureChange(realmId, userId, input.countryId, "river", `Added river ${input.name}`),
        [],
        async () => {
          const created = await upsertNamedRiver(ctx.db, input.countryId, {
            ...input,
            submittedBy: userId,
          });
          return { result: created, created: [{ table: "NamedRiver", id: created.id }] };
        }
      );

      await invalidateCache(["geoCore.getAllMapFeatures", "countryGeo.getCountryGeoBundle"]);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("river", input.countryId, realmId);

      return river;
    }),

  updateNamedRiver: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        riverId: z.string(),
        name: z.string().min(1).max(100).optional(),
        geometry: z.record(z.string(), z.unknown()).optional(),
        wikiPageTitle: z.string().max(200).nullish(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const existing = assertFound(
        await ctx.db.namedRiver.findFirst({
          where: { id: input.riverId, countryId: input.countryId },
        }),
        "NamedRiver not found"
      );
      assertOwnerMayEdit(ctx, existing, "river");
      const wiki = normalizeFeatureWikiUpdate(input, existing);

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await nationRealmId(ctx.db, input.countryId);
      const { result: river } = await withMapChange(
        ctx.db,
        featureChange(
          realmId,
          userId,
          input.countryId,
          "river",
          input.name ? `Renamed river ${input.name}` : `Edited river ${existing.name}`
        ),
        [{ table: "NamedRiver", id: existing.id }],
        async () => ({
          result: await upsertNamedRiver(ctx.db, input.countryId, {
            id: input.riverId,
            name: input.name ?? existing.name,
            geometry: input.geometry ?? existing.geometry,
            wikiPageTitle:
              wiki.wikiPageTitle !== undefined ? wiki.wikiPageTitle : existing.wikiPageTitle,
            wikiSource: wiki.wikiSource !== undefined ? wiki.wikiSource : existing.wikiSource,
          }),
        })
      );

      await invalidateCache(["geoCore.getAllMapFeatures", "countryGeo.getCountryGeoBundle"]);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("river", input.countryId, realmId);

      return river;
    }),

  deleteNamedRiver: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        riverId: z.string(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const existing = assertFound(
        await ctx.db.namedRiver.findFirst({
          where: { id: input.riverId, countryId: input.countryId },
        }),
        "NamedRiver not found"
      );
      assertOwnerMayEdit(ctx, existing, "river");

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await nationRealmId(ctx.db, input.countryId);
      await withMapChange(
        ctx.db,
        featureChange(realmId, userId, input.countryId, "river", `Deleted river ${existing.name}`),
        [{ table: "NamedRiver", id: existing.id }],
        async () => ({ result: await ctx.db.namedRiver.delete({ where: { id: input.riverId } }) })
      );

      await invalidateCache(["geoCore.getAllMapFeatures", "countryGeo.getCountryGeoBundle"]);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("river", input.countryId, realmId);

      return { id: input.riverId, deleted: true };
    }),

  // ─── NamedLake CRUD ───
  createNamedLake: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        name: z.string().min(1).max(100),
        geometry: z.record(z.string(), z.unknown()),
        maxDepthM: z.number().min(0).optional(),
        wikiPageTitle: z.string().max(200).optional(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await nationRealmId(ctx.db, input.countryId);
      const { result: lake } = await withMapChange(
        ctx.db,
        featureChange(realmId, userId, input.countryId, "lake", `Added lake ${input.name}`),
        [],
        async () => {
          const created = await upsertNamedLake(ctx.db, input.countryId, {
            ...input,
            submittedBy: userId,
          });
          return { result: created, created: [{ table: "NamedLake", id: created.id }] };
        }
      );

      await invalidateCache(["geoCore.getAllMapFeatures", "countryGeo.getCountryGeoBundle"]);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("lake", input.countryId, realmId);

      return lake;
    }),

  updateNamedLake: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        lakeId: z.string(),
        name: z.string().min(1).max(100).optional(),
        geometry: z.record(z.string(), z.unknown()).optional(),
        maxDepthM: z.number().min(0).nullish(),
        wikiPageTitle: z.string().max(200).nullish(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const existing = assertFound(
        await ctx.db.namedLake.findFirst({
          where: { id: input.lakeId, countryId: input.countryId },
        }),
        "NamedLake not found"
      );
      assertOwnerMayEdit(ctx, existing, "lake");
      const wiki = normalizeFeatureWikiUpdate(input, existing);

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await nationRealmId(ctx.db, input.countryId);
      const { result: lake } = await withMapChange(
        ctx.db,
        featureChange(
          realmId,
          userId,
          input.countryId,
          "lake",
          input.name ? `Renamed lake ${input.name}` : `Edited lake ${existing.name}`
        ),
        [{ table: "NamedLake", id: existing.id }],
        async () => ({
          result: await upsertNamedLake(ctx.db, input.countryId, {
            id: input.lakeId,
            name: input.name ?? existing.name,
            geometry: input.geometry ?? existing.geometry,
            maxDepthM: input.maxDepthM !== undefined ? input.maxDepthM : existing.maxDepthM,
            wikiPageTitle:
              wiki.wikiPageTitle !== undefined ? wiki.wikiPageTitle : existing.wikiPageTitle,
            wikiSource: wiki.wikiSource !== undefined ? wiki.wikiSource : existing.wikiSource,
          }),
        })
      );

      await invalidateCache(["geoCore.getAllMapFeatures", "countryGeo.getCountryGeoBundle"]);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("lake", input.countryId, realmId);

      return lake;
    }),

  deleteNamedLake: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        lakeId: z.string(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const existing = assertFound(
        await ctx.db.namedLake.findFirst({
          where: { id: input.lakeId, countryId: input.countryId },
        }),
        "NamedLake not found"
      );
      assertOwnerMayEdit(ctx, existing, "lake");

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await nationRealmId(ctx.db, input.countryId);
      await withMapChange(
        ctx.db,
        featureChange(realmId, userId, input.countryId, "lake", `Deleted lake ${existing.name}`),
        [{ table: "NamedLake", id: existing.id }],
        async () => ({ result: await ctx.db.namedLake.delete({ where: { id: input.lakeId } }) })
      );

      await invalidateCache(["geoCore.getAllMapFeatures", "countryGeo.getCountryGeoBundle"]);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("lake", input.countryId, realmId);

      return { id: input.lakeId, deleted: true };
    }),
});
