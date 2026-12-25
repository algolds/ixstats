import * as z from "zod";
import type { PrismaClient } from "@prisma/client";
import type { Geometry } from "geojson";
import { cachedStaticProcedure } from "~/server/api/trpc";
import { assertCountryRealmReadable } from "~/server/api/trpc/realm-scope";
import { TRPCError } from "@trpc/server";
import {
  buildGeoProfile,
  computeEconomicGeoModifiers,
  computeNPCGeoModifiers,
  computeCrisisRiskFactors,
} from "~/lib/maps/geo-analytics";
import { kmPerDegree, kmPerDegreeLng, scaleDistanceToRadius } from "~/lib/maps/planet";
import { parseRealmMapSettings, realmRadiusKm } from "~/lib/maps/realm-map-settings";
import { unwrappedGeom } from "~/lib/maps/wide-shapes";
import { loadLandBorders } from "~/server/modules/maps/land-borders";
import { parseCentroidCoords } from "~/server/modules/maps/layer-geometry";
import { countryClimate } from "~/server/modules/maps/realm-climate";
import { buildClimateZones, buildElevationZones, countryZoneFills } from "./profile-zones";

/**
 * $1 country: how many of the realm's rivers or lakes touch the country and their summed length/area inside it.
 * The country is cut into pieces of at most 256 vertices (ST_Subdivide) so each overlay is a small one; the
 * bounding-box test (`&&`) lets the GiST index on `geom_postgis` prune the layer first, and a feature that lies
 * inside a piece counts whole. The pieces partition the country, so their lengths and areas add up.
 */
function clippedLayerSql(layerType: "rivers" | "lakes") {
  const [measure, perUnit] = layerType === "rivers" ? ["ST_Length", "1000"] : ["ST_Area", "1e6"];
  return `
    WITH c AS MATERIALIZED (
      SELECT "realmId", (${unwrappedGeom("co")}) AS geom FROM "Country" co
      WHERE id = $1 AND geom_postgis IS NOT NULL
    ),
    parts AS MATERIALIZED (SELECT ST_Subdivide(c.geom, 256) AS g FROM c WHERE c.geom IS NOT NULL),
    cand AS MATERIALIZED (
      SELECT ml.id, ml.geom_postgis AS g
        FROM c JOIN map_layers ml ON ml."layerType" = '${layerType}' AND ml."isActive" = true
         AND ml."worldId" = c."realmId" AND ml.geom_postgis && c.geom
    )
    SELECT COUNT(DISTINCT cand.id)::int AS count,
      COALESCE(SUM(${measure}((CASE WHEN ST_CoveredBy(cand.g, parts.g) THEN cand.g
                                    ELSE ST_Intersection(cand.g, parts.g) END)::geography)), 0) / ${perUnit} AS total
      FROM cand JOIN parts ON cand.g && parts.g AND ST_Intersects(cand.g, parts.g)`;
}

/** Count and summed length/area of the realm's rivers or lakes clipped to the country, via PostGIS. */
async function clippedLayerStats(
  db: PrismaClient,
  countryId: string,
  layerType: "rivers" | "lakes"
) {
  const rows = await db.$queryRawUnsafe<Array<{ count: number; total: number }>>(
    clippedLayerSql(layerType),
    countryId
  );
  return { count: Number(rows[0]?.count ?? 0), total: Number(rows[0]?.total ?? 0) };
}

/**
 * Rivers and lakes inside the country. A failing query rejects (nothing is estimated in its place): the profile is
 * cached for an hour, so a degraded answer would be served to everyone for that long.
 */
async function loadHydrography(db: PrismaClient, countryId: string) {
  const [rivers, lakes] = await Promise.all([
    clippedLayerStats(db, countryId, "rivers"),
    clippedLayerStats(db, countryId, "lakes"),
  ]);
  return {
    riverCount: rivers.count,
    totalRiverLengthKm: rivers.total,
    lakeCount: lakes.count,
    totalLakeAreaSqKm: lakes.total,
  };
}

const PERIMETER_SQL = `
  SELECT ST_Perimeter((${unwrappedGeom("co")})::geography) / 1000 AS perimeter_km
    FROM "Country" co WHERE id = $1 AND geom_postgis IS NOT NULL`;

/**
 * Land borders (the realm's one list) and coastline, the perimeter less those borders. A failing query rejects,
 * like the hydrography's; so does a country with no `geom_postgis` (the trigger left it NULL for an invalid
 * outline), which cannot be measured.
 */
async function loadNeighbours(db: PrismaClient, countryId: string) {
  const [borders, [perimeter]] = await Promise.all([
    loadLandBorders(db, countryId),
    db.$queryRawUnsafe<Array<{ perimeter_km: number }>>(PERIMETER_SQL, countryId),
  ]);
  if (!perimeter) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Country has no usable map outline. Re-save its map features to rebuild it.",
    });
  }
  const neighbors = borders.map((b) => ({
    featureId: b.featureId,
    id: b.countryId,
    name: b.displayName,
    slug: b.slug,
    sharedBorderKm: Math.round(b.lengthKm),
  }));

  const perimeterKm = Math.round(Number(perimeter.perimeter_km ?? 0));
  const sharedBorderKm = neighbors.reduce((sum, n) => sum + n.sharedBorderKm, 0);
  return { neighbors, perimeterKm, coastlineKm: Math.max(0, perimeterKm - sharedBorderKm) };
}

async function loadSuperlatives(db: PrismaClient, countryId: string) {
  const where = { countryId, status: "approved" } as const;
  const [peak, river, lake] = await Promise.all([
    db.peak.findFirst({ where, orderBy: { elevation: "desc" } }),
    db.namedRiver.findFirst({ where, orderBy: { lengthKm: "desc" } }),
    db.namedLake.findFirst({ where, orderBy: { areaSqKm: "desc" } }),
  ]);

  let tallestPeak = null;
  if (peak) {
    tallestPeak = {
      name: peak.name,
      elevation: peak.elevation,
      prominence: peak.prominence,
      type: "peak" as const,
    };
  } else {
    // Fallback: highest city elevation
    const highestCity = await db.city.findFirst({
      where,
      orderBy: { elevation: "desc" },
      select: { name: true, elevation: true },
    });
    if (highestCity && highestCity.elevation !== null) {
      tallestPeak = {
        name: highestCity.name,
        elevation: highestCity.elevation,
        prominence: null,
        type: "city" as const,
      };
    }
  }

  return {
    tallestPeak,
    longestRiver: river ? { name: river.name, lengthKm: river.lengthKm } : null,
    largestLake: lake
      ? { name: lake.name, areaSqKm: lake.areaSqKm, maxDepthM: lake.maxDepthM }
      : null,
  };
}

export const geoProfileProcedures = {
  getCountryGeoProfile: cachedStaticProcedure
    .input(z.object({ countryId: z.string() }))
    .query(async ({ ctx, input }) => {
      await assertCountryRealmReadable(ctx, input.countryId);
      const country = await ctx.db.country.findUnique({
        where: { id: input.countryId },
        select: {
          id: true,
          name: true,
          geometry: true,
          centroid: true,
          boundingBox: true,
          landArea: true,
          areaSqMi: true,
          realmId: true,
        },
      });

      if (!country) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Country not found" });
      }

      const centroid = parseCentroidCoords(country.centroid);
      const bbox = country.boundingBox as [number, number, number, number] | null;

      if (!country.geometry || !centroid) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Country has no map geometry. Link it to a map feature first.",
        });
      }

      const realmId = country.realmId;
      const realm = await ctx.db.realm.findUnique({
        where: { id: realmId },
        select: { settings: true },
      });
      const settings = parseRealmMapSettings(realm?.settings);
      // Distances measured on Earth's radius (PostGIS geography) scale to the realm's planet
      const radiusKm = realmRadiusKm(realm?.settings);
      const onPlanet = (km: number) => scaleDistanceToRadius(km, radiusKm);
      // Everything below is independent: climate and altitude layers of the country's own realm (its zones named
      // by its climate key), hydrography, neighbours and perimeter, the superlatives, and the year on its climate map
      // A climate that can't be read leaves the rest of the profile, which is then not cached (`failedLoads`)
      let climateFailed = false;
      const [climateFills, altitudeFills, hydro, measured, superlatives, applied, yearly] =
        await Promise.all([
          countryZoneFills(ctx.db, country, "climate", bbox),
          countryZoneFills(ctx.db, country, "altitudes", bbox),
          loadHydrography(ctx.db, input.countryId),
          loadNeighbours(ctx.db, input.countryId),
          loadSuperlatives(ctx.db, input.countryId),
          // The stored modifiers, for display only: no economy code reads them
          ctx.db.countryGeoProfile.findUnique({
            where: { countryId: input.countryId },
            select: { gdpModifier: true, tradeModifier: true, infraCostModifier: true },
          }),
          countryClimate(
            ctx.db,
            realmId,
            settings,
            country.geometry as object as Geometry,
            centroid
          ).catch((error: Error) => {
            climateFailed = true;
            console.warn(`[geo-profile] no climate for ${country.id}:`, error);
            return null;
          }),
        ]);
      const climateKey = settings.climateKey ?? null;

      const areaKm2 = country.landArea ?? (country.areaSqMi ? country.areaSqMi / 0.386102 : 0);
      const climateDistribution = buildClimateZones(climateFills, true, climateKey).sort(
        (a, b) => b.areaSqKm - a.areaSqKm
      );
      const elevationProfile = buildElevationZones(altitudeFills).sort(
        (a, b) => a.minElev - b.minElev
      );
      const neighbors = measured.neighbors.map((n) => ({
        ...n,
        sharedBorderKm: Math.round(onPlanet(n.sharedBorderKm)),
      }));
      const perimeterKm = onPlanet(measured.perimeterKm);
      const coastlineKm = Math.round(onPlanet(measured.coastlineKm));

      const profile = buildGeoProfile({
        climateDistribution,
        elevationProfile,
        coastlineKm,
        neighborCount: neighbors.length,
        totalRiverLengthKm: hydro.totalRiverLengthKm,
        totalLakeAreaSqKm: hydro.totalLakeAreaSqKm,
        areaKm2,
      });

      const centroidLat = centroid[1] ?? 0;
      const nsSpanKm = bbox ? Math.abs(bbox[3] - bbox[1]) * kmPerDegree(radiusKm) : 0;
      const rawEwDeg = bbox ? Math.abs(bbox[2] - bbox[0]) : 0;
      const ewDeg = rawEwDeg > 180 ? 360 - rawEwDeg : rawEwDeg;
      const ewSpanKm = bbox ? ewDeg * kmPerDegreeLng(centroidLat, radiusKm) : 0;

      return {
        failedLoads: climateFailed ? ["climate"] : undefined,
        countryId: country.id,
        countryName: country.name,
        area: {
          areaKm2: Math.round(areaKm2),
          perimeterKm: Math.round(perimeterKm),
          nsSpanKm: Math.round(nsSpanKm),
          ewSpanKm: Math.round(ewSpanKm),
          centroid,
        },
        climate: {
          zones: climateDistribution,
          dominant: profile.dominantClimate,
          diversityIndex: profile.climateDiversity,
          meanTemperature: yearly?.meanTemperature ?? null,
          annualRain: yearly?.annualRain ?? null,
        },
        elevation: {
          zones: elevationProfile,
          dominant: profile.dominantElevation,
          meanElev: profile.meanElevation,
          terrainRoughness: profile.terrainRoughness,
        },
        hydro: {
          riverCount: hydro.riverCount,
          totalRiverLengthKm: Math.round(hydro.totalRiverLengthKm),
          lakeCount: hydro.lakeCount,
          totalLakeAreaSqKm: Math.round(hydro.totalLakeAreaSqKm),
          drainageDensity: profile.drainageDensity,
        },
        derived: {
          arableLandPercent: profile.arableLandPercent,
          isLandlocked: profile.isLandlocked,
          isIsland: profile.isIsland,
          coastlineKm: profile.coastlineKm,
          neighborCount: profile.neighborCount,
        },
        neighbors,
        superlatives,
        economic: computeEconomicGeoModifiers(profile),
        applied,
        npcModifiers: computeNPCGeoModifiers(profile),
        crisisRisk: computeCrisisRiskFactors(profile),
      };
    }),
};
