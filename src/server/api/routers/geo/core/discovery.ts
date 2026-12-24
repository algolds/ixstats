import * as z from "zod";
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
      const perType = Math.max(4, Math.ceil(limit / Math.max(1, types.size)));

      const [politicalHits, cityHits, subHits, poiHits, labelHits] = await Promise.all([
        types.has("political")
          ? ctx.db.mapLayer
              .findMany({
                where: {
                  layerType: "political",
                  isActive: true,
                  realmId,
                  OR: [{ displayName: contains }, { featureId: contains }],
                },
                select: { featureId: true, displayName: true, countryId: true, centroid: true },
                take: perType,
                orderBy: { displayName: "asc" },
              })
              .then((features): SearchResult[] =>
                features.map((f) => {
                  const [cLng, cLat] = centroidLngLat(f.centroid);
                  return {
                    type: "country",
                    id: f.featureId,
                    name: f.displayName || featureIdToDisplayName(f.featureId),
                    countryId: f.countryId,
                    centroidLng: cLng,
                    centroidLat: cLat,
                  };
                })
              )
          : Promise.resolve<SearchResult[]>([]),

        types.has("city")
          ? ctx.db.city
              .findMany({
                where: { name: contains, status: "approved", country: { realmId } },
                select: { id: true, name: true, countryId: true, coordinates: true },
                take: perType,
              })
              .then((cities): SearchResult[] => cities.map((c) => pointHit("city", c, c.name)))
          : Promise.resolve<SearchResult[]>([]),

        types.has("subdivision")
          ? (async (): Promise<SearchResult[]> => {
              let subRows: Array<{
                id: string;
                name: string;
                countryId: string;
                lng: number | null;
                lat: number | null;
              }> | null = null;
              if (typeof ctx.db.$queryRaw === "function") {
                try {
                  const escaped = input.query.replace(/[\\%_]/g, "\\$&");
                  const pattern = `%${escaped}%`;
                  subRows = await ctx.db.$queryRaw<
                    Array<{ id: string; name: string; countryId: string; lng: number | null; lat: number | null }>
                  >`
                    WITH matched AS (
                      SELECT s.id, s.name, s."countryId",
                        COALESCE(
                          s.geom_postgis,
                          CASE WHEN s.geometry IS NOT NULL THEN ST_SetSRID(ST_GeomFromGeoJSON(s.geometry::text), 4326) ELSE NULL END
                        ) AS geom
                      FROM subdivisions s
                      JOIN "Country" c ON c.id = s."countryId"
                      WHERE c."realmId" = ${realmId}
                        AND s.status = 'approved'
                        AND s.name ILIKE ${pattern} ESCAPE '\\'
                      ORDER BY s.name ASC
                      LIMIT ${perType}
                    ),
                    pts AS (
                      SELECT id, name, "countryId",
                        CASE WHEN geom IS NOT NULL THEN ST_PointOnSurface(geom) ELSE NULL END AS pt
                      FROM matched
                    )
                    SELECT id, name, "countryId", ST_X(pt) AS lng, ST_Y(pt) AS lat FROM pts
                  `;
                } catch {
                  subRows = null;
                }
              }
              if (subRows) {
                return subRows.map((s) => ({
                  type: "subdivision",
                  id: s.id,
                  name: s.name,
                  countryId: s.countryId,
                  centroidLng: Number.isFinite(s.lng) ? Number(s.lng) : 0,
                  centroidLat: Number.isFinite(s.lat) ? Number(s.lat) : 0,
                }));
              }
              const subs = await ctx.db.subdivision.findMany({
                where: { name: contains, status: "approved", country: { realmId } },
                select: { id: true, name: true, countryId: true, geometry: true },
                take: perType,
              });
              return subs.map((s) => {
                const [cLng, cLat] = s.geometry ? computeVisualCenter(s.geometry) : [0, 0];
                return {
                  type: "subdivision",
                  id: s.id,
                  name: s.name,
                  countryId: s.countryId,
                  centroidLng: cLng,
                  centroidLat: cLat,
                };
              });
            })()
          : Promise.resolve<SearchResult[]>([]),

        types.has("poi")
          ? ctx.db.pointOfInterest
              .findMany({
                where: { name: contains, status: "approved", country: { realmId } },
                select: { id: true, name: true, countryId: true, coordinates: true },
                take: perType,
              })
              .then((pois): SearchResult[] => pois.map((p) => pointHit("poi", p, p.name)))
          : Promise.resolve<SearchResult[]>([]),

        types.has("label")
          ? Promise.all([
              ctx.db.mapLabel.findMany({
                where: { text: contains, status: "approved", country: { realmId } },
                select: { id: true, text: true, countryId: true, coordinates: true },
                take: perType,
              }),
              ctx.db.mapLabel.findMany({
                where: { text: contains, status: "approved", realmId, countryId: null },
                select: { id: true, text: true, countryId: true, coordinates: true },
                take: perType,
              }),
            ]).then(([nationLabels, realmLabels]): SearchResult[] =>
              [...realmLabels, ...nationLabels]
                .slice(0, perType)
                .map((l) => pointHit("label", l, l.text))
            )
          : Promise.resolve<SearchResult[]>([]),
      ]);

      return [...politicalHits, ...cityHits, ...subHits, ...poiHits, ...labelHits].slice(0, limit);
    }),
};
