import * as z from "zod";
import { createTRPCRouter, standardMutationMapFeatureOwnerProcedure } from "~/server/api/trpc";
import { withMapChange, type RowRef, nationLogContext } from "~/server/modules/maps/map-change-log";
import { GEO_FEATURE_INVALIDATE_KEYS, invalidateCache } from "~/lib/cache";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import {
  validatePointContainment,
  checkPointCollision,
  checkNameUniqueness,
} from "~/lib/maps/geo-validation";

import { assertOwnSubdivision } from "~/lib/country-geo/spatial";
import { syncGeographicDemographics } from "~/lib/country-geo/sync";
import { groundHeights } from "~/lib/country-geo/base-layer-query";
import {
  normalizeFeatureWikiCreate,
  normalizeFeatureWikiUpdate,
} from "~/lib/maps/wiki-link-fields";
import { wikiSourceSchema } from "~/lib/wiki-os/wiki-source-availability";
import { assertFound, assertOwnCountry, coordinatesSchema } from "../core/shared";
import { assertOwnerMayEdit } from "~/server/shared/map-feature-lock";

export const geoFeaturesCitiesRouter = createTRPCRouter({
  /**
   * Create a city within the user's country.
   * Auto-approved if the point is inside the country's borders.
   */
  createCity: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        name: z.string().min(1).max(100),
        cityType: z.string().max(200).default("city"),
        coordinates: coordinatesSchema,
        population: z.number().int().min(0).optional(),
        isNationalCapital: z.boolean().default(false),
        isSubdivisionCapital: z.boolean().default(false),
        subdivisionId: z.string().optional(),
        wikiPageTitle: z.string().max(200).optional(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Verify ownership
      assertOwnCountry(ctx, input.countryId);
      await assertOwnSubdivision(ctx.db, input.countryId, input.subdivisionId);

      // Validate containment + collision + name uniqueness
      await validatePointContainment(
        ctx.db as any,
        input.countryId,
        input.coordinates[0],
        input.coordinates[1],
        "City"
      );
      await checkPointCollision(
        ctx.db as any,
        "city",
        input.countryId,
        input.coordinates[0],
        input.coordinates[1]
      );
      await checkNameUniqueness(ctx.db as any, input.countryId, input.name, "city");

      // A new national capital clears the current one(s): those cities are logged too
      const { realmId } = await nationLogContext(ctx.db, input.countryId);
      const [elevation] = await groundHeights(ctx.db, realmId, [input.coordinates]);
      const clearedCapitals: RowRef[] = input.isNationalCapital
        ? (
            await ctx.db.city.findMany({
              where: { countryId: input.countryId, isNationalCapital: true },
              select: { id: true },
            })
          ).map((c) => ({ table: "City" as const, id: c.id }))
        : [];
      const { result: city } = await withMapChange(
        ctx.db,
        {
          realmId,
          userId: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
          countryId: input.countryId,
          kind: "city",
          summary: `Added city ${input.name}`,
        },
        clearedCapitals,
        async () => {
          // If marking as capital, clear any existing capital for this country
          if (input.isNationalCapital) {
            await ctx.db.city.updateMany({
              where: { countryId: input.countryId, isNationalCapital: true },
              data: { isNationalCapital: false },
            });
          }

          const created = await ctx.db.city.create({
            data: {
              name: input.name,
              countryId: input.countryId,
              type: input.cityType,
              coordinates: input.coordinates,
              elevation,
              population: input.population,
              isNationalCapital: input.isNationalCapital,
              isSubdivisionCapital: input.isSubdivisionCapital,
              subdivisionId: input.subdivisionId,
              ...normalizeFeatureWikiCreate(input),
              status: "approved",
              submittedBy: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
            },
          });
          return { result: created, created: [{ table: "City", id: created.id }] };
        }
      );

      // Invalidate map caches so the public map updates
      await invalidateCache(GEO_FEATURE_INVALIDATE_KEYS);
      if (input.isNationalCapital) {
        await invalidateCache(["geoCore.getCapitalCities"]);
      }
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("city", input.countryId, realmId);

      if (city.subdivisionId) {
        await syncGeographicDemographics(ctx.db, input.countryId, city.subdivisionId);
      }

      return { id: city.id, name: city.name, status: "approved" as const };
    }),

  /**
   * Update a city within the user's country.
   */
  updateCity: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        cityId: z.string(),
        name: z.string().min(1).max(100).optional(),
        cityType: z.string().max(200).optional(),
        coordinates: coordinatesSchema.optional(),
        population: z.number().int().min(0).optional(),
        isNationalCapital: z.boolean().optional(),
        isSubdivisionCapital: z.boolean().optional(),
        wikiPageTitle: z.string().max(200).nullable().optional(),
        wikiSource: wikiSourceSchema.nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      // Verify city belongs to country
      const existing = assertFound(
        await ctx.db.city.findFirst({
          where: { id: input.cityId, countryId: input.countryId },
        }),
        "City not found"
      );
      assertOwnerMayEdit(ctx, existing, "city");

      // If coordinates changed, validate containment + collision
      if (input.coordinates) {
        await validatePointContainment(
          ctx.db as any,
          input.countryId,
          input.coordinates[0],
          input.coordinates[1],
          "City"
        );
        await checkPointCollision(
          ctx.db as any,
          "city",
          input.countryId,
          input.coordinates[0],
          input.coordinates[1],
          input.cityId
        );
      }
      if (input.name) {
        await checkNameUniqueness(ctx.db as any, input.countryId, input.name, "city", input.cityId);
      }

      const { realmId } = await nationLogContext(ctx.db, input.countryId);
      const { result: updated } = await withMapChange(
        ctx.db,
        {
          realmId,
          userId: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
          countryId: input.countryId,
          kind: "city",
          summary: input.name ? `Renamed city ${input.name}` : `Edited city ${existing.name}`,
        },
        [{ table: "City", id: existing.id }],
        async () => {
          const changed = await ctx.db.city.update({
            where: { id: input.cityId },
            data: {
              ...(input.name && { name: input.name }),
              ...(input.cityType && { type: input.cityType }),
              ...(input.coordinates && { coordinates: input.coordinates }),
              ...(input.population !== undefined && { population: input.population }),
              ...(input.isNationalCapital !== undefined && {
                isNationalCapital: input.isNationalCapital,
              }),
              ...(input.isSubdivisionCapital !== undefined && {
                isSubdivisionCapital: input.isSubdivisionCapital,
              }),
              ...normalizeFeatureWikiUpdate(input, existing),
            },
          });
          return { result: changed };
        }
      );

      await invalidateCache(GEO_FEATURE_INVALIDATE_KEYS);
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("city", input.countryId, realmId);

      if (updated.subdivisionId) {
        await syncGeographicDemographics(ctx.db, input.countryId, updated.subdivisionId);
      }

      return { id: updated.id, name: updated.name };
    }),

  /**
   * Delete a city from the user's country.
   */
  deleteCity: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        cityId: z.string(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertOwnCountry(ctx, input.countryId);

      const city = assertFound(
        await ctx.db.city.findFirst({
          where: { id: input.cityId, countryId: input.countryId },
        }),
        "City not found"
      );
      assertOwnerMayEdit(ctx, city, "city");

      const wasCapital = city.isNationalCapital;
      const { realmId } = await nationLogContext(ctx.db, input.countryId);
      await withMapChange(
        ctx.db,
        {
          realmId,
          userId: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
          countryId: input.countryId,
          kind: "city",
          summary: `Deleted city ${city.name}`,
        },
        [{ table: "City", id: city.id }],
        async () => ({ result: await ctx.db.city.delete({ where: { id: input.cityId } }) })
      );
      await invalidateCache(GEO_FEATURE_INVALIDATE_KEYS);
      if (wasCapital) {
        await invalidateCache(["geoCore.getCapitalCities"]);
      }
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      broadcastMapUpdate("city", input.countryId, realmId);

      if (city.subdivisionId) {
        await syncGeographicDemographics(ctx.db, input.countryId, city.subdivisionId);
      }

      return { id: input.cityId, deleted: true };
    }),
});
