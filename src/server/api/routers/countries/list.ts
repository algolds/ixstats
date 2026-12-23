import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { publicProcedure, cachedPublicProcedure, cachedStaticProcedure } from "~/server/api/trpc";
import { normalizeFlagUrl } from "~/lib/flags/normalization";
import { TRPCError } from "@trpc/server";
import { realmScopeInput, realmWhere, viewerRealmId } from "~/server/api/trpc/realm-scope";
import { DEFAULT_INFLATION_RATE } from "~/lib/economy/calculations";
import { clocksForRealms, pickClock } from "~/server/shared/realm-time";
import {
  LATEST_GROWTH_SELECT,
  effectiveGrowthOf,
  totalGdpGrowth,
} from "~/lib/economy/effective-growth";
import { pickForExposure } from "~/lib/countries/exposure-pick";

const MAP_SUMMARY_SELECT = {
  id: true,
  name: true,
  slug: true,
  flag: true,
  continent: true,
  region: true,
  economicTier: true,
  populationTier: true,
  currentPopulation: true,
  currentGdpPerCapita: true,
  currentTotalGdp: true,
  ...LATEST_GROWTH_SELECT,
  populationGrowthRate: true,
  landArea: true,
  leader: true,
  governmentType: true,
  ownerUserId: true,
  nationalIdentity: { select: { capitalCity: true } },
} satisfies Prisma.CountrySelect;

function mapSummary(c: Prisma.CountryGetPayload<{ select: typeof MAP_SUMMARY_SELECT }>) {
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    flagUrl: normalizeFlagUrl(c.flag),
    continent: c.continent,
    region: c.region,
    economicTier: c.economicTier,
    populationTier: c.populationTier,
    population: c.currentPopulation,
    gdpPerCapita: c.currentGdpPerCapita,
    totalGdp: c.currentTotalGdp,
    /** GDP's own growth (per capita and population compounded), as a decimal. */
    gdpGrowth: totalGdpGrowth(effectiveGrowthOf(c), c.populationGrowthRate),
    landArea: c.landArea,
    leader: c.leader,
    governmentType: c.governmentType,
    capitalCity: c.nationalIdentity?.capitalCity ?? null,
    /** Whether a player holds the nation (never the owner's id: this is a public read). */
    claimed: c.ownerUserId !== null,
  };
}

export const listProcedures = {
  // Get simple list of countries for dropdowns
  getSelectList: publicProcedure
    .input(
      z.object({
        search: z.string().optional(),
        limit: z.number().int().min(1).max(1000).optional().default(20),
        excludeDemo: z.boolean().optional(),
        ...realmScopeInput.shape,
      })
    )
    .query(async ({ ctx, input }) => {
      const countries = await ctx.db.country.findMany({
        where: {
          ...(await realmWhere(ctx, input.realm)),
          ...(input.excludeDemo ? { isDemo: false } : {}),
          name: input.search ? { contains: input.search, mode: "insensitive" } : undefined,
        },
        take: input.limit,
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          slug: true,
          flag: true,
          coatOfArms: true,
          economicTier: true,
          continent: true,
          currentPopulation: true,
          currentTotalGdp: true,
        },
      });

      return countries.map((country) => ({
        id: country.id,
        name: country.name,
        slug: country.slug ?? undefined,
        flagUrl: normalizeFlagUrl(country.flag) ?? undefined,
        flag: country.flag, // support flag as string for backward-compatibility on components
        coatOfArmsUrl: country.coatOfArms ?? undefined,
        economicTier: country.economicTier ?? undefined,
        continent: country.continent ?? undefined,
        population: country.currentPopulation ? Number(country.currentPopulation) : undefined,
        gdp: country.currentTotalGdp ? Number(country.currentTotalGdp) : undefined,
      }));
    }),

  // Get all countries with basic info + total count
  getAll: cachedPublicProcedure
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(1000).optional().default(100),
          offset: z.number().int().min(0).optional().default(0),
          search: z.string().optional(),
          continent: z.string().optional(),
          economicTier: z.string().optional(),
          ...realmScopeInput.shape,
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      const where: Record<string, unknown> = {
        isDemo: false,
        ...(await realmWhere(ctx, input?.realm)),
      };
      if (input?.search) {
        where.name = { contains: input.search, mode: "insensitive" };
      }
      if (input?.continent) {
        where.continent = input.continent;
      }
      if (input?.economicTier) {
        where.economicTier = input.economicTier;
      }

      const [rawCountries, total] = await Promise.all([
        ctx.db.country.findMany({
          where,
          take: input?.limit,
          skip: input?.offset,
          orderBy: { name: "asc" },
          select: {
            id: true,
            realmId: true,
            name: true,
            slug: true,
            flag: true,
            continent: true,
            region: true,
            governmentType: true,
            leader: true,
            religion: true,
            currentPopulation: true,
            currentGdpPerCapita: true,
            currentTotalGdp: true,
            economicTier: true,
            populationTier: true,
            landArea: true,
            areaSqMi: true,
            populationDensity: true,
            gdpDensity: true,
            ...LATEST_GROWTH_SELECT,
            populationGrowthRate: true,
            lifeExpectancy: true,
            literacyRate: true,
            unemploymentRate: true,
            inflationRate: true,
            povertyRate: true,
            totalDebtGDPRatio: true,
            realGDPGrowthRate: true,
            wikiPageTitle: true,
            wikiSource: true,
            wikiLastSynced: true,
            centroid: true,
            boundingBox: true,
            nationalIdentity: {
              select: {
                officialName: true,
                capitalCity: true,
                currency: true,
              },
            },
          },
        }),
        ctx.db.country.count({ where }),
      ]);
      const clocks = await clocksForRealms(
        ctx.db,
        rawCountries.map((c) => c.realmId)
      );

      const countries = rawCountries.map(({ historicalData, ...country }) => {
        // The realised (engine) rate, not the static input (`adjustedGdpGrowth`).
        const gdpGrowth = effectiveGrowthOf({ ...country, historicalData }) ?? 0;
        const boundingBox = country.boundingBox as
          | [number, number, number, number]
          | { minLat?: number; minLng?: number; maxLat?: number; maxLng?: number }
          | null
          | undefined;

        const bounds =
          Array.isArray(boundingBox) && boundingBox.length === 4
            ? {
                minLat: boundingBox[0],
                minLng: boundingBox[1],
                maxLat: boundingBox[2],
                maxLng: boundingBox[3],
              }
            : typeof boundingBox === "object" &&
                boundingBox !== null &&
                "minLng" in boundingBox &&
                boundingBox.minLng !== undefined
              ? {
                  minLat: boundingBox.minLat,
                  minLng: boundingBox.minLng,
                  maxLat: boundingBox.maxLat,
                  maxLng: boundingBox.maxLng,
                }
              : {};

        const centroid = country.centroid as { coordinates?: number[] } | null | undefined;

        const centerCoords =
          centroid?.coordinates &&
          Array.isArray(centroid.coordinates) &&
          centroid.coordinates.length === 2
            ? {
                centerLng: centroid.coordinates[0],
                centerLat: centroid.coordinates[1],
              }
            : {};

        return {
          ...country,
          flagUrl: normalizeFlagUrl(country.flag),
          ...bounds,
          ...centerCoords,
          calculatedStats: {
            gdpGrowth,
            populationGrowth: country.populationGrowthRate || 0,
            inflation: country.inflationRate ?? DEFAULT_INFLATION_RATE,
          },
          analytics: {
            growthTrends: {
              avgPopGrowth: country.populationGrowthRate || 0,
              avgGdpGrowth: gdpGrowth,
            },
            riskFlags: [] as string[],
            tierChangeProjection: {
              year: new Date(pickClock(clocks, country.realmId).now()).getUTCFullYear(),
              newTier: country.economicTier ?? "Unknown",
            },
          },
        };
      });

      return { countries, total };
    }),

  /**
   * Lightweight summary for map info panel (no calculator overhead)
   */
  getMapSummary: cachedStaticProcedure
    .input(z.object({ countryId: z.string() }))
    .query(async ({ ctx, input }) => {
      const c = await ctx.db.country.findUnique({
        where: { id: input.countryId },
        select: MAP_SUMMARY_SELECT,
      });
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Country not found" });
      return mapSummary(c);
    }),

  /**
   * Bulk map summaries — single DB query for all country stats.
   * Used by MapPrefetcher for upfront warming instead of staggered individual calls.
   */
  getBulkMapSummaries: cachedStaticProcedure
    .input(z.object({ countryIds: z.array(z.string()).max(200) }))
    .query(async ({ ctx, input }) => {
      const ids = input.countryIds.filter(Boolean);
      const countries =
        ids.length === 0
          ? []
          : await ctx.db.country.findMany({
              where: { id: { in: ids } },
              select: MAP_SUMMARY_SELECT,
            });
      return Object.fromEntries(countries.map((c) => [c.id, mapSummary(c)]));
    }),

  /**
   * Top countries by composite importance (population × GDP per capita).
   * Used by the world map to highlight prominent nations.
   */
  getTopCountriesByImportance: cachedStaticProcedure
    .input(z.object({ limit: z.number().min(1).max(100).default(25), ...realmScopeInput.shape }))
    .query(async ({ ctx, input }) => {
      const countries = await ctx.db.country.findMany({
        where: { isDemo: false, realmId: await viewerRealmId(ctx, input.realm) },
        orderBy: [{ currentPopulation: "desc" }, { currentGdpPerCapita: "desc" }],
        take: input.limit,
        select: { name: true, currentPopulation: true, currentGdpPerCapita: true },
      });

      // Sort by composite importance score (population × GDP per capita)
      const scored = countries.map((c) => ({
        name: c.name,
        score: (c.currentPopulation ?? 0) * (c.currentGdpPerCapita ?? 0),
      }));
      scored.sort((a, b) => b.score - a.score);

      return scored.map((c) => c.name);
    }),

  getTopCountriesByPopulation: cachedPublicProcedure
    .input(z.object({ limit: z.number().min(1).max(100).default(10), ...realmScopeInput.shape }))
    .query(async ({ ctx, input }) => {
      const countries = await ctx.db.country.findMany({
        where: { isDemo: false, realmId: await viewerRealmId(ctx, input.realm) },
        orderBy: { currentPopulation: "desc" },
        take: input.limit,
        select: {
          id: true,
          name: true,
          slug: true,
          flag: true,
          currentPopulation: true,
          populationTier: true,
        },
      });

      return countries.map((c) => ({
        ...c,
        flagUrl: normalizeFlagUrl(c.flag),
      }));
    }),

  /**
   * The dashboard's "Countries to explore": nations of the viewer's realm, weighted toward the least followed
   * so quieter nations get seen. The viewer's own nation and the ones it already follows are left out.
   */
  getCountriesToExplore: publicProcedure
    .input(
      z.object({
        limit: z.number().int().min(1).max(8).default(4),
        ...realmScopeInput.shape,
      })
    )
    .query(async ({ ctx, input }) => {
      const viewerCountryId = ctx.user?.countryId ?? null;
      const candidates = await ctx.db.country.findMany({
        where: {
          isDemo: false,
          realmId: await viewerRealmId(ctx, input.realm),
          ...(viewerCountryId
            ? {
                id: { not: viewerCountryId },
                followers: { none: { followerCountryId: viewerCountryId } },
              }
            : {}),
        },
        select: { id: true, _count: { select: { followers: true } } },
      });
      const picked = pickForExposure(
        candidates.map((c) => ({ id: c.id, followers: c._count.followers })),
        input.limit
      ).map((c) => c.id);

      const countries = await ctx.db.country.findMany({
        where: { id: { in: picked } },
        select: { id: true, name: true, slug: true, flag: true, continent: true, region: true },
      });
      // Back in the sampled order: the database returns them in its own.
      return picked.flatMap((id) => {
        const c = countries.find((row) => row.id === id);
        return c ? [{ ...c, flagUrl: normalizeFlagUrl(c.flag) }] : [];
      });
    }),
};
