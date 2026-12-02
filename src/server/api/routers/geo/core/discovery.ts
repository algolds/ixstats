import { z } from "zod";
import { cachedPublicProcedure } from "~/server/api/trpc";
import { realmScopeInput, viewerRealmId } from "~/server/api/trpc/realm-scope";
import type { LayerInfoItemDto } from "~/types/geo.dto";
import { featureIdToDisplayName } from "~/lib/maps/map-utils";
import { centroidLngLat, computeVisualCenter } from "~/server/modules/maps/layer-geometry";
import { getColorForFeature } from "~/server/modules/maps/layer-loader";

/** A map feature as the editor lists it, with its linked country's stats */
type CountryListItem = LayerInfoItemDto & {
  /** The linked country's current population, null for unclaimed shapes */
  population: number | null;
  /** Approved regions (subdivisions) of the linked country */
  regionCount: number;
};

export const discoveryProcedures = {
  listCountries: cachedPublicProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }): Promise<CountryListItem[]> => {
      const layers = await ctx.db.mapLayer.findMany({
        where: {
          layerType: "political",
          isActive: true,
          realmId: await viewerRealmId(ctx, input?.realm),
        },
        select: {
          featureId: true,
          displayName: true,
          properties: true,
          countryId: true,
          areaSqKm: true,
          centroid: true,
          country: { select: { currentPopulation: true } },
        },
        orderBy: { displayName: "asc" },
      });

      // One grouped count for every linked country's approved regions, not one query per nation
      const countryIds = layers.flatMap((l) => (l.countryId ? [l.countryId] : []));
      const regionCounts =
        countryIds.length === 0
          ? []
          : await ctx.db.subdivision.groupBy({
              by: ["countryId"],
              where: { status: "approved", countryId: { in: countryIds } },
              _count: { _all: true },
            });
      const regionsByCountry = new Map(regionCounts.map((r) => [r.countryId, r._count._all]));

      return layers.map((l) => {
        const [cLng, cLat] = centroidLngLat(l.centroid);
        return {
          featureId: l.featureId,
          displayName: l.displayName || featureIdToDisplayName(l.featureId),
          fillColor: getColorForFeature(l.featureId, l.properties as Record<string, unknown>),
          countryId: l.countryId,
          areaSqKm: l.areaSqKm,
          centroidLng: cLng,
          centroidLat: cLat,
          isClaimed: !!l.countryId,
          population: l.country?.currentPopulation ?? null,
          regionCount: (l.countryId && regionsByCountry.get(l.countryId)) || 0,
        };
      });
    }),

  /**
   * Search map features by name (full-text search).
   */
  searchFeatures: cachedPublicProcedure
    .input(
      z.object({
        query: z.string().min(1).max(100),
        types: z.array(z.enum(["political", "city", "poi", "subdivision"])).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        ...realmScopeInput.shape,
      })
    )
    .query(async ({ ctx, input }) => {
      const limit = input.limit ?? 20;
      const realmId = await viewerRealmId(ctx, input.realm);
      const results: Array<{
        type: string;
        id: string;
        name: string;
        countryId: string | null;
        centroidLng: number;
        centroidLat: number;
      }> = [];

      const searchTypes = input.types ?? ["political", "city", "poi", "subdivision"];

      // Search map layers (political features) — search displayName OR featureId
      if (searchTypes.includes("political")) {
        const features = await ctx.db.mapLayer.findMany({
          where: {
            layerType: "political",
            isActive: true,
            realmId,
            OR: [
              { displayName: { contains: input.query, mode: "insensitive" as const } },
              { featureId: { contains: input.query, mode: "insensitive" as const } },
            ],
          },
          select: {
            featureId: true,
            displayName: true,
            countryId: true,
            centroid: true,
          },
          take: limit,
          orderBy: { displayName: "asc" },
        });

        for (const f of features) {
          const [cLng, cLat] = centroidLngLat(f.centroid);
          results.push({
            type: "country",
            id: f.featureId,
            name: f.displayName || featureIdToDisplayName(f.featureId),
            countryId: f.countryId,
            centroidLng: cLng,
            centroidLat: cLat,
          });
        }
      }

      // Search cities
      if (searchTypes.includes("city")) {
        const cities = await ctx.db.city.findMany({
          where: {
            name: { contains: input.query, mode: "insensitive" as const },
            status: "approved",
            country: { realmId },
          },
          select: {
            id: true,
            name: true,
            countryId: true,
            coordinates: true,
          },
          take: limit,
        });

        for (const c of cities) {
          const coords = c.coordinates as [number, number] | null;
          results.push({
            type: "city",
            id: c.id,
            name: c.name,
            countryId: c.countryId,
            centroidLng: coords?.[0] ?? 0,
            centroidLat: coords?.[1] ?? 0,
          });
        }
      }

      // Search subdivisions
      if (searchTypes.includes("subdivision")) {
        const subs = await ctx.db.subdivision.findMany({
          where: {
            name: { contains: input.query, mode: "insensitive" as const },
            status: "approved",
            country: { realmId },
          },
          select: {
            id: true,
            name: true,
            countryId: true,
            geometry: true,
          },
          take: limit,
        });

        for (const s of subs) {
          const [cLng, cLat] = s.geometry ? computeVisualCenter(s.geometry) : [0, 0];
          results.push({
            type: "subdivision",
            id: s.id,
            name: s.name,
            countryId: s.countryId,
            centroidLng: cLng,
            centroidLat: cLat,
          });
        }
      }

      return results.slice(0, limit);
    }),
};
