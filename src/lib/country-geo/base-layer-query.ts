/**
 * Base Layer Query Utility
 *
 * Server-side functions for querying the altitude (topographic) base layer
 * and climate data. Used by the economic simulation, pin info tool,
 * subdivision validation, and any system needing terrain data.
 */

import type { PrismaClient } from "@prisma/client";
import type { Geometry, MultiPolygon, Polygon } from "geojson";
import { wrapGeometryLng } from "~/lib/maps/border-editor";
import { ringCrossesAntimeridian, splitCollectionAtAntimeridian } from "~/lib/maps/map-utils";
import {
  areaRowsSql,
  holdsPoint,
  pointRowsSql,
  WIDE_GEOMETRY,
  type Candidate,
} from "~/lib/maps/wide-shapes";
import { bandRange, highestBand } from "~/lib/worldgen/land-mask";

/** The ground's metres at a [lng, lat] of one realm, null where unknown (`~/server/modules/maps/ground-height`). */
export type HeightAt = (point: [number, number]) => Promise<number | null>;

interface TerrainPointResult {
  elevationZone: {
    zoneId: string;
    zoneName: string;
    /** The band's own metres, else its zone's; null for a land-only band. */
    elevationMin: number | null;
    elevationMax: number | null;
    color: string;
  } | null;
  /** A band at the point, the highest or not, says the land there lies below sea level. */
  belowSeaBand: boolean;
  climateZone: {
    climateId: string;
    climateName: string;
    color: string;
  } | null;
}

interface TerrainAreaResult {
  elevationZones: Array<{
    zoneId: string;
    zoneName: string;
    elevationMin: number;
    elevationMax: number;
    color: string;
    percentArea: number;
  }>;
  dominantElevation: string | null;
  dominantClimate: string | null;
}

/**
 * Terrain info at a specific point (elevation zone + climate zone) from the layers of `realmId` only: realms share a
 * coordinate space, so another realm's layers would answer for the same point. When several altitude bands overlap the
 * point, the highest (most specific) band wins, so the result is deterministic rather than whichever row the database
 * returns first. Rejects when the layers can't be read.
 */
export async function readTerrainAtPoint(
  db: PrismaClient,
  lng: number,
  lat: number,
  realmId: string
): Promise<TerrainPointResult> {
  const candidates = await db.$queryRawUnsafe<
    Array<
      { layerType: string; featureId?: string; properties: Record<string, unknown> } & Candidate
    >
  >(
    `${pointRowsSql(
      `SELECT "layerType", "featureId", properties, ${WIDE_GEOMETRY} FROM map_layers`,
      `"isActive" = true AND geom_postgis IS NOT NULL
       AND "layerType" IN ('altitudes', 'climate') AND "worldId" = $3`,
      1,
      2
    )}
     ORDER BY "featureId"`,
    lng,
    lat,
    realmId
  );
  const results = candidates.filter((row) => holdsPoint(row, lng, lat));

  const bands = results.filter((r) => r.layerType === "altitudes");
  const altResult = highestBand(bands);
  const climResult = results.find((r) => r.layerType === "climate");
  const range = altResult ? bandRange(altResult.properties) : null;

  return {
    elevationZone: altResult
      ? {
          zoneId: (altResult.properties.zoneId as string) ?? "",
          zoneName: (altResult.properties.zoneName as string) || (range?.zoneName ?? ""),
          elevationMin: range?.min ?? null,
          elevationMax: range?.max ?? null,
          color: (altResult.properties.fill as string) ?? "",
        }
      : null,
    belowSeaBand: bands.some((band) => (bandRange(band.properties)?.min ?? 0) < 0),
    climateZone: climResult
      ? {
          climateId: (climResult.properties.climateId as string) ?? "",
          climateName: (climResult.properties.climateName as string) ?? "",
          color: (climResult.properties.fill as string) ?? "",
        }
      : null,
  };
}

/** `readTerrainAtPoint`, with a failed read answering as a point where nothing is drawn. */
export async function getTerrainAtPoint(
  db: PrismaClient,
  lng: number,
  lat: number,
  realmId: string
): Promise<TerrainPointResult> {
  try {
    return await readTerrainAtPoint(db, lng, lat, realmId);
  } catch {
    return { elevationZone: null, climateZone: null, belowSeaBand: false };
  }
}

/**
 * A drawn area as PostGIS can read it: one written past ±180°, or as a ring that jumps from 179 to -179 (which planar
 * geometry takes the long way round the world), becomes its pieces either side of the seam. Any other area is
 * returned as it is.
 */
function splitAtSeam(geometry: Geometry): Geometry {
  if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") return geometry;
  const inRange = wrapGeometryLng(geometry);
  const rings = inRange.type === "Polygon" ? inRange.coordinates : inRange.coordinates.flat();
  if (!rings.some(ringCrossesAntimeridian)) return inRange;
  const { features } = splitCollectionAtAntimeridian({
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: inRange }],
  });
  return {
    type: "MultiPolygon",
    // A polygon comes back as one feature per piece, a multipolygon as one feature holding them all
    coordinates: features.flatMap(({ geometry: part }) => {
      const pieces = part as Polygon | MultiPolygon;
      return pieces.type === "Polygon" ? [pieces.coordinates] : pieces.coordinates;
    }),
  };
}

/**
 * Get terrain breakdown for an area (which elevation zones it spans) from the
 * layers of `realmId` only. Returns zones ordered by percentage of area covered.
 */
export async function getTerrainForArea(
  db: PrismaClient,
  geometry: Geometry,
  realmId: string
): Promise<TerrainAreaResult> {
  try {
    const geojsonStr = JSON.stringify(splitAtSeam(geometry));

    // Get altitude zones that intersect this area with approximate % coverage
    const results = await db.$queryRawUnsafe<
      Array<{
        zoneId: string;
        zoneName: string;
        elevationMin: number;
        elevationMax: number;
        color: string;
        intersectArea: number;
      }>
    >(
      `${areaRowsSql("altitudes")}
       SELECT
         properties->>'zoneId' as "zoneId",
         properties->>'zoneName' as "zoneName",
         COALESCE((properties->>'elevationMin')::int, 0) as "elevationMin",
         COALESCE((properties->>'elevationMax')::int, 0) as "elevationMax",
         properties->>'fill' as color,
         SUM(ST_Area(ST_Intersection(shape, area))) as "intersectArea"
       FROM found
       GROUP BY properties->>'zoneId', properties->>'zoneName',
                properties->>'elevationMin', properties->>'elevationMax',
                properties->>'fill'
       ORDER BY "intersectArea" DESC`,
      geojsonStr,
      realmId
    );

    if (results.length === 0) {
      return { elevationZones: [], dominantElevation: null, dominantClimate: null };
    }

    const totalArea = results.reduce((sum, r) => sum + Number(r.intersectArea), 0);

    const elevationZones = results.map((r) => ({
      zoneId: r.zoneId,
      zoneName: r.zoneName,
      elevationMin: Number(r.elevationMin),
      elevationMax: Number(r.elevationMax),
      color: r.color,
      percentArea: totalArea > 0 ? (Number(r.intersectArea) / totalArea) * 100 : 0,
    }));

    let dominantClimate: string | null = null;
    try {
      const climateResults = await db.$queryRawUnsafe<
        Array<{ climateName: string; totalArea: number }>
      >(
        `${areaRowsSql("climate")}
         SELECT
           properties->>'climateName' as "climateName",
           SUM(ST_Area(ST_Intersection(shape, area))) as "totalArea"
         FROM found
         GROUP BY properties->>'climateName'
         ORDER BY "totalArea" DESC
         LIMIT 1`,
        geojsonStr,
        realmId
      );
      dominantClimate = climateResults[0]?.climateName ?? null;
    } catch {
      // Climate data not available
    }

    return {
      elevationZones,
      dominantElevation: elevationZones[0]?.zoneName ?? null,
      dominantClimate,
    };
  } catch {
    return { elevationZones: [], dominantElevation: null, dominantClimate: null };
  }
}
