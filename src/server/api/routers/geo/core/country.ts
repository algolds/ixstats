import * as z from "zod";
import { cachedPublicProcedure } from "~/server/api/trpc";
import {
  assertCountryRealmReadable,
  realmScopeInput,
  viewerRealmId,
} from "~/server/api/trpc/realm-scope";
import { TRPCError } from "@trpc/server";
import type { Geometry } from "geojson";
import { loadLandBorders } from "~/server/modules/maps/land-borders";
import { parseCentroidCoords } from "~/server/modules/maps/layer-geometry";
import { frameBox } from "~/lib/maps/editor/frame-box";
import { featureIdToDisplayName } from "~/lib/maps/map-utils";
import { scaleDistanceToRadius } from "~/lib/maps/planet";
import { realmRadiusKm } from "~/lib/maps/realm-map-settings";
import { truncateGeometry } from "~/lib/maps/geojson-compress";

/** Public/editor-safe field projections omitting internal Clerk IDs (`submittedBy`, `reviewedBy`) and moderation notes. */
const PUBLIC_SUBDIVISION_SELECT = {
  id: true,
  countryId: true,
  name: true,
  type: true,
  geometry: true,
  level: true,
  population: true,
  capital: true,
  capitalCityId: true,
  areaSqKm: true,
  color: true,
  gdpContribution: true,
  budgetShare: true,
  governorName: true,
  governmentType: true,
  editableByOwner: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  climateProfile: true,
  elevationProfile: true,
  waterAccess: true,
} as const;

const PUBLIC_CITY_SELECT = {
  id: true,
  countryId: true,
  subdivisionId: true,
  name: true,
  type: true,
  coordinates: true,
  population: true,
  isNationalCapital: true,
  isSubdivisionCapital: true,
  wikiPageTitle: true,
  wikiSource: true,
  elevation: true,
  foundedYear: true,
  gdpContribution: true,
  populationShare: true,
  economyOutput: true,
  specialization: true,
  infrastructureLevel: true,
  isPort: true,
  mayorName: true,
  editableByOwner: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  climate: true,
  waterAccess: true,
} as const;

const PUBLIC_POI_SELECT = {
  id: true,
  countryId: true,
  subdivisionId: true,
  name: true,
  category: true,
  icon: true,
  coordinates: true,
  description: true,
  wikiPageTitle: true,
  wikiSource: true,
  images: true,
  metadata: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

const PUBLIC_STORY_PIN_SELECT = {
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
} as const;

const PUBLIC_MAP_LABEL_SELECT = {
  id: true,
  countryId: true,
  realmId: true,
  text: true,
  labelType: true,
  coordinates: true,
  fontSize: true,
  color: true,
  rotation: true,
  letterSpacing: true,
  fontWeight: true,
  fontStyle: true,
  opacity: true,
  minZoom: true,
  maxZoom: true,
  wikiPageTitle: true,
  wikiSource: true,
  metadata: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

const PUBLIC_PEAK_SELECT = {
  id: true,
  countryId: true,
  subdivisionId: true,
  name: true,
  coordinates: true,
  elevation: true,
  prominence: true,
  wikiPageTitle: true,
  wikiSource: true,
  editableByOwner: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

const PUBLIC_RIVER_SELECT = {
  id: true,
  countryId: true,
  realmId: true,
  name: true,
  geometry: true,
  lengthKm: true,
  wikiPageTitle: true,
  wikiSource: true,
  editableByOwner: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

const PUBLIC_LAKE_SELECT = {
  id: true,
  countryId: true,
  realmId: true,
  name: true,
  geometry: true,
  areaSqKm: true,
  maxDepthM: true,
  wikiPageTitle: true,
  wikiSource: true,
  editableByOwner: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const countryProcedures = {
  getCountryGeometry: cachedPublicProcedure
    .input(
      z.object({
        featureId: z.string().optional(),
        countryName: z.string().optional(),
        countryId: z.string().optional(),
        /** featureId and countryName are only unique within a realm (ruling E-i). */
        ...realmScopeInput.shape,
      })
    )
    .query(async ({ ctx, input }) => {
      if (!input.featureId && !input.countryName && !input.countryId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "One of featureId, countryName, or countryId is required",
        });
      }

      // Query MapLayer directly from DB
      let mapLayer;

      if (input.countryId) {
        const realmId = input.realm
          ? await viewerRealmId(ctx, input.realm)
          : await assertCountryRealmReadable(ctx, input.countryId);
        mapLayer = await ctx.db.mapLayer.findFirst({
          where: {
            layerType: "political",
            countryId: input.countryId,
            isActive: true,
            ...(realmId ? { realmId } : {}),
          },
          include: {
            country: {
              select: {
                id: true,
                name: true,
                flag: true,
                realm: { select: { id: true, slug: true } },
              },
            },
          },
        });
      } else if (input.featureId) {
        mapLayer = await ctx.db.mapLayer.findFirst({
          where: {
            layerType: "political",
            featureId: input.featureId,
            isActive: true,
            realmId: await viewerRealmId(ctx, input.realm),
          },
          include: {
            country: {
              select: {
                id: true,
                name: true,
                flag: true,
                realm: { select: { id: true, slug: true } },
              },
            },
          },
        });
      } else if (input.countryName) {
        // Search by display name (case-insensitive)
        mapLayer = await ctx.db.mapLayer.findFirst({
          where: {
            layerType: "political",
            displayName: { contains: input.countryName, mode: "insensitive" as const },
            isActive: true,
            realmId: await viewerRealmId(ctx, input.realm),
          },
          include: {
            country: {
              select: {
                id: true,
                name: true,
                flag: true,
                realm: { select: { id: true, slug: true } },
              },
            },
          },
        });
      }

      // A nation without drawn territory has no geometry yet: that is a state, not an error.
      if (!mapLayer) return null;

      const parsedCoords = parseCentroidCoords(mapLayer.centroid);
      const parsedCentroid = parsedCoords ? { lng: parsedCoords[0], lat: parsedCoords[1] } : null;
      const bbox = frameBox([mapLayer.geometry as object | null]);

      return {
        featureId: mapLayer.featureId,
        displayName: mapLayer.displayName || featureIdToDisplayName(mapLayer.featureId),
        geometry: mapLayer.geometry,
        centroid: parsedCentroid,
        bbox: bbox ? { minLng: bbox[0], minLat: bbox[1], maxLng: bbox[2], maxLat: bbox[3] } : null,
        areaSqKm: mapLayer.areaSqKm,
        country: mapLayer.country,
      };
    }),

  /**
   * Get country at a given point using PostGIS ST_Contains.
   */
  getCountryFeatures: cachedPublicProcedure
    .input(z.object({ countryId: z.string() }))
    .query(async ({ ctx, input }) => {
      await assertCountryRealmReadable(ctx, input.countryId);
      const [subdivisions, cities, pois, storyPins, mapLabels, peaks, namedRivers, namedLakes] =
        await Promise.all([
          ctx.db.subdivision.findMany({
            where: { countryId: input.countryId, status: "approved" },
            select: PUBLIC_SUBDIVISION_SELECT,
            orderBy: { name: "asc" },
          }),
          ctx.db.city.findMany({
            where: { countryId: input.countryId, status: "approved" },
            select: PUBLIC_CITY_SELECT,
            orderBy: [{ isNationalCapital: "desc" }, { population: "desc" }],
          }),
          ctx.db.pointOfInterest.findMany({
            where: { countryId: input.countryId, status: "approved" },
            select: PUBLIC_POI_SELECT,
            orderBy: { name: "asc" },
          }),
          ctx.db.storyPin.findMany({
            where: { countryId: input.countryId, status: "approved" },
            select: PUBLIC_STORY_PIN_SELECT,
            orderBy: { ixTimeYear: "asc" },
          }),
          ctx.db.mapLabel.findMany({
            where: { countryId: input.countryId, status: "approved" },
            select: PUBLIC_MAP_LABEL_SELECT,
            orderBy: { text: "asc" },
          }),
          ctx.db.peak
            .findMany({
              where: { countryId: input.countryId, status: "approved" },
              select: PUBLIC_PEAK_SELECT,
              orderBy: { name: "asc" },
            })
            .catch(() => []),
          ctx.db.namedRiver
            .findMany({
              where: { countryId: input.countryId, status: "approved" },
              select: PUBLIC_RIVER_SELECT,
              orderBy: { name: "asc" },
            })
            .catch(() => []),
          ctx.db.namedLake
            .findMany({
              where: { countryId: input.countryId, status: "approved" },
              select: PUBLIC_LAKE_SELECT,
              orderBy: { name: "asc" },
            })
            .catch(() => []),
        ]);

      // Plan 119 §2.1 — truncate subdivision geometry to 6dp (~0.11m) at the
      // response boundary only. DB stores full precision; the editor's setData
      // patch (useMapEditor) keeps writing/reading the authoritative geometry.
      const truncatedSubdivisions = subdivisions.map((s) => {
        if (!s.geometry || !(s.geometry as any).coordinates) return s;
        return { ...s, geometry: truncateGeometry(s.geometry as unknown as Geometry, 6) };
      });
      return {
        subdivisions: truncatedSubdivisions,
        cities,
        pois,
        storyPins,
        mapLabels,
        peaks,
        namedRivers,
        namedLakes,
      };
    }),

  /**
   * Get map statistics (admin dashboard).
   */
  getCapitalCities: cachedPublicProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      const capitals = await ctx.db.city.findMany({
        where: {
          isNationalCapital: true,
          status: "approved",
          country: { realmId: await viewerRealmId(ctx, input?.realm) },
        },
        select: {
          id: true,
          name: true,
          coordinates: true,
          population: true,
          wikiPageTitle: true,
          wikiSource: true,
          countryId: true,
          country: { select: { name: true, slug: true } },
        },
      });

      return {
        type: "FeatureCollection" as const,
        features: capitals
          .filter((c) => Array.isArray(c.coordinates) && (c.coordinates as number[]).length >= 2)
          .map((c) => {
            const coords = c.coordinates as [number, number];
            return {
              type: "Feature" as const,
              geometry: { type: "Point" as const, coordinates: coords },
              properties: {
                id: c.id,
                name: c.name,
                countryId: c.countryId,
                countryName: c.country.name,
                countrySlug: c.country.slug,
                population: c.population,
                wikiPageTitle: c.wikiPageTitle,
                wikiSource: c.wikiSource,
              },
            };
          }),
      };
    }),

  /**
   * Run conflict detection for a country's map features.
   * Returns issues like duplicate names, coordinate mismatches, missing wiki links.
   */
  getCountryLinkage: cachedPublicProcedure
    .input(z.object({ countryId: z.string() }))
    .query(async ({ ctx, input }) => {
      const realmId = await assertCountryRealmReadable(ctx, input.countryId);
      const mapLayer = await ctx.db.mapLayer.findFirst({
        where: {
          layerType: "political",
          countryId: input.countryId,
          ...(realmId ? { realmId } : {}),
          isActive: true,
        },
        select: {
          featureId: true,
          displayName: true,
          areaSqKm: true,
          centroid: true,
          boundingBox: true,
        },
      });

      return {
        isLinked: !!mapLayer,
        featureId: mapLayer?.featureId ?? null,
        featureName: mapLayer?.displayName ?? null,
        areaSqKm: mapLayer?.areaSqKm ?? null,
      };
    }),

  /** The nation's land borders, lengths on its realm's planet. */
  getNeighbors: cachedPublicProcedure
    .input(z.object({ countryId: z.string() }))
    .query(async ({ ctx, input }) => {
      const realmId = await assertCountryRealmReadable(ctx, input.countryId);
      if (!realmId) return [];
      const [borders, realm] = await Promise.all([
        loadLandBorders(ctx.db, input.countryId),
        ctx.db.realm.findUnique({ where: { id: realmId }, select: { settings: true } }),
      ]);
      const radiusKm = realmRadiusKm(realm?.settings);
      return borders.map((b) => ({ ...b, lengthKm: scaleDistanceToRadius(b.lengthKm, radiusKm) }));
    }),
};
