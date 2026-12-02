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

type SearchResult = {
  type: string;
  id: string;
  name: string;
  countryId: string | null;
  centroidLng: number;
  centroidLat: number;
};

const ALL_SEARCH_TYPES = ["political", "city", "poi", "subdivision", "label"] as const;

function pointHit(
  type: string,
  row: { id: string; countryId: string | null; coordinates: unknown },
  name: string
): SearchResult {
  const coords = Array.isArray(row.coordinates) ? (row.coordinates as [number, number]) : null;
  return {
    type,
    id: row.id,
    name,
    countryId: row.countryId,
    centroidLng: coords?.[0] ?? 0,
    centroidLat: coords?.[1] ?? 0,
  };
}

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
   * Search map features by name (nations, regions, cities, places, labels).
   */
  searchFeatures: cachedPublicProcedure
    .input(
      z.object({
        query: z.string().min(1).max(100),
        types: z.array(z.enum(ALL_SEARCH_TYPES)).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        ...realmScopeInput.shape,
      })
    )
    .query(async ({ ctx, input }) => {
      const limit = input.limit ?? 20;
      const realmId = await viewerRealmId(ctx, input.realm);
      const contains = { contains: input.query, mode: "insensitive" as const };
      const types = new Set(input.types ?? ALL_SEARCH_TYPES);
      const results: SearchResult[] = [];

      if (types.has("political")) {
        const features = await ctx.db.mapLayer.findMany({
          where: {
            layerType: "political",
            isActive: true,
            realmId,
            OR: [{ displayName: contains }, { featureId: contains }],
          },
          select: { featureId: true, displayName: true, countryId: true, centroid: true },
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

      if (types.has("city")) {
        const cities = await ctx.db.city.findMany({
          where: { name: contains, status: "approved", country: { realmId } },
          select: { id: true, name: true, countryId: true, coordinates: true },
          take: limit,
        });
        for (const c of cities) results.push(pointHit("city", c, c.name));
      }

      if (types.has("subdivision")) {
        const subs = await ctx.db.subdivision.findMany({
          where: { name: contains, status: "approved", country: { realmId } },
          select: { id: true, name: true, countryId: true, geometry: true },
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

      if (types.has("poi")) {
        const pois = await ctx.db.pointOfInterest.findMany({
          where: { name: contains, status: "approved", country: { realmId } },
          select: { id: true, name: true, countryId: true, coordinates: true },
          take: limit,
        });
        for (const p of pois) results.push(pointHit("poi", p, p.name));
      }

      if (types.has("label")) {
        const [nationLabels, realmLabels] = await Promise.all([
          ctx.db.mapLabel.findMany({
            where: { text: contains, status: "approved", country: { realmId } },
            select: { id: true, text: true, countryId: true, coordinates: true },
            take: limit,
          }),
          ctx.db.mapLabel.findMany({
            where: { text: contains, status: "approved", realmId, countryId: null },
            select: { id: true, text: true, countryId: true, coordinates: true },
            take: limit,
          }),
        ]);
        for (const l of [...realmLabels, ...nationLabels]) {
          results.push(pointHit("label", l, l.text));
        }
      }

      return results.slice(0, limit);
    }),
};
