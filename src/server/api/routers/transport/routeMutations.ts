/**
 * routeMutations.ts — tRPC mutations for transport infrastructure.
 *
 * Provides CRUD for transport routes and hubs, plus procedural
 * route generation using terrain-aware pathfinding.
 */

import { z } from "zod/v4";
import type { PrismaClient, Prisma } from "@prisma/client";
import { createTRPCRouter, standardMutationMapFeatureOwnerProcedure } from "~/server/api/trpc";
import { assertCountryResourceWriteAccess } from "~/server/shared/country-authorization";
import { resolveTransportRouteCountryId } from "~/server/shared/country-resource-owner";
import {
  generateTransportNetwork,
  estimateCoastalCities,
  type CityNode,
  type RouteType,
} from "~/lib/economy/transport-generator";
import { calculateRouteCosts } from "~/lib/economy/transport-costs";
import { syncResourcePoolModifiers } from "~/server/shared/geo-resource-sync";
import {
  polylineLengthKm,
  normalizeTerrainDifficulty,
  samplePolylinePoints,
} from "~/lib/maps/geo-math";
import { getTerrainAtPoint } from "~/lib/country-geo";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";
import { withMapChange } from "~/server/modules/maps/map-change-log";

type JsonPrimitive = string | number | boolean | null;
type JsonObject = Record<string, JsonPrimitive | JsonPrimitive[] | Record<string, JsonPrimitive>>;

const lineStringGeometrySchema = z.object({
  type: z.string(),
  coordinates: z.array(z.array(z.number())),
});

const routePropertiesSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string()), z.array(z.number())])
);

/**
 * Routes are written by the nation's owner and site admins, and by the realm's map editors for its unclaimed nations
 * (mapFeatureOwnerProcedure grants them the nation as `ctx.country`). A route with no nation stays with site admins.
 */
async function assertRouteWriter(
  ctx: Parameters<typeof assertCountryResourceWriteAccess>[0] & { country?: { id: string } | null },
  countryId: string | null | undefined
) {
  if (countryId && ctx.country?.id === countryId) return;
  await assertCountryResourceWriteAccess(ctx, countryId, "Transport route");
}

export const transportRouteMutationsRouter = createTRPCRouter({
  // ponytail: bulk regeneration is not logged as an undoable edit.
  /**
   * Generate transport network procedurally for a country.
   * Available to country owners (generates for their own country) and admins.
   */
  generateRoutes: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        routeTypes: z
          .array(
            z.enum([
              "rail",
              "high_speed_rail",
              "freight_rail",
              "commuter_rail",
              "motorway",
              "highway",
              "trunk",
              "road",
              "secondary",
              "shipping_lane",
              "canal",
              "air_corridor",
              "ferry",
              "pipeline",
              "power_grid",
              "fiber",
              "military_supply",
              "military_naval",
            ])
          )
          .default(["rail", "highway"]),
        clearExisting: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await assertRouteWriter(ctx, input.countryId);

      // Get country + cities
      const country = await ctx.db.country.findUnique({
        where: { id: input.countryId },
        select: {
          id: true,
          name: true,
          boundingBox: true,
          coastlineKm: true,
          realmId: true,
          cities: {
            where: { status: "approved" },
            select: {
              id: true,
              name: true,
              coordinates: true,
              population: true,
              isNationalCapital: true,
            },
          },
        },
      });

      if (!country) throw new Error("Country not found");
      if (country.cities.length < 2) throw new Error("Need at least 2 cities to generate routes");

      const bbox = country.boundingBox as [number, number, number, number] | null;
      if (!bbox) throw new Error("Country has no bounding box");
      // Routes and hubs live in their owner's realm (AT-1), not Ixnay by default.
      const realmId = country.realmId ?? DEFAULT_REALM_ID;

      // Fetch airport POIs for air corridor generation
      const airportPois = input.routeTypes.includes("air_corridor")
        ? await ctx.db.pointOfInterest.findMany({
            where: { countryId: input.countryId, status: "approved", category: "airport" },
            select: { id: true, coordinates: true },
          })
        : [];

      // Build city nodes
      let cityNodes: CityNode[] = country.cities
        .filter((c) => Array.isArray(c.coordinates) && (c.coordinates as number[]).length >= 2)
        .map((c) => {
          const cityCoords = c.coordinates as [number, number];
          // Check if this city has an airport POI nearby
          const hasAirport = airportPois.some((poi) => {
            const poiCoords = poi.coordinates as [number, number] | null;
            if (!poiCoords || !Array.isArray(poiCoords)) return false;
            // Airport within ~50km of city center
            const dist = Math.sqrt(
              (poiCoords[0] - cityCoords[0]) ** 2 + (poiCoords[1] - cityCoords[1]) ** 2
            );
            return dist < 0.5; // ~50km at mid-latitudes
          });
          return {
            id: c.id,
            name: c.name,
            coordinates: cityCoords,
            population: c.population ?? 0,
            isCapital: c.isNationalCapital,
            hasAirport,
          };
        });

      // Mark coastal cities if country has coastline
      if ((country.coastlineKm ?? 0) > 0) {
        // Use country boundary points as coastline approximation
        const countryGeo = await ctx.db.country.findUnique({
          where: { id: input.countryId },
          select: { geometry: true },
        });
        if (countryGeo?.geometry) {
          const coords = extractBoundaryCoords(countryGeo.geometry);
          cityNodes = estimateCoastalCities(cityNodes, coords, 50);
        }
      }

      // Clear existing routes if requested
      if (input.clearExisting) {
        await ctx.db.transportRoute.deleteMany({ where: { countryId: input.countryId } });
        await ctx.db.transportHub.deleteMany({ where: { countryId: input.countryId } });
      }

      // Generate routes
      const generated = generateTransportNetwork(
        { cities: cityNodes, countryBbox: bbox },
        input.routeTypes as RouteType[]
      );

      // Save to database
      let created = 0;
      const hubCityIds = new Set<string>();

      for (const route of generated) {
        const { costBillion, maintenanceCost } = calculateRouteCosts({
          routeType: route.routeType,
          lengthKm: route.lengthKm,
          terrainDifficulty: route.terrainDifficulty,
        });
        await ctx.db.transportRoute.create({
          data: {
            countryId: input.countryId,
            realmId,
            routeType: route.routeType,
            name: route.name,
            geometry: route.geometry,
            stops: route.stops,
            properties: {
              ...((route.properties as JsonObject | null) || {}),
              costBillion,
              maintenanceCost,
            },
            isInternational: route.isInternational,
            status: "operational",
            terrainDifficulty: route.terrainDifficulty,
            lengthKm: route.lengthKm,
            speedKmh:
              typeof route.properties?.speed_kmh === "number" ? route.properties.speed_kmh : null,
          } as Prisma.TransportRouteCreateInput,
        });
        created++;

        // Collect hub cities
        for (const stop of route.stops) {
          hubCityIds.add(stop.cityId);
        }
      }

      // Create hubs for cities that are route stops
      for (const cityId of hubCityIds) {
        const city = cityNodes.find((c) => c.id === cityId);
        if (!city) continue;

        const routeCount = generated.filter((r) => r.stops.some((s) => s.cityId === cityId)).length;

        const hubType = city.isCapital
          ? "station"
          : city.isCoastal
            ? "port"
            : routeCount > 3
              ? "junction"
              : "station";

        await ctx.db.transportHub.create({
          data: {
            cityId,
            countryId: input.countryId,
            realmId,
            hubType,
            name: `${city.name} ${hubType === "port" ? "Port" : "Station"}`,
            coordinates: city.coordinates,
            connections: routeCount,
          },
        });
      }

      await syncResourcePoolModifiers(ctx.db, input.countryId);

      return {
        routesCreated: created,
        hubsCreated: hubCityIds.size,
        totalLengthKm: Math.round(generated.reduce((s, r) => s + r.lengthKm, 0)),
      };
    }),

  createRoute: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        countryId: z.string(),
        routeType: z.string(),
        name: z.string().optional(),
        geometry: lineStringGeometrySchema,
        properties: routePropertiesSchema.optional(),
        speedKmh: z.number().positive().max(2000).optional(),
        isInternational: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await assertRouteWriter(ctx, input.countryId);
      const coords = input.geometry.coordinates ?? [];

      const { lengthKm, terrainDifficulty } = await computeRouteLengthAndDifficulty(
        ctx.db,
        coords,
        input.countryId
      );

      const { costBillion, maintenanceCost } = calculateRouteCosts({
        routeType: input.routeType,
        lengthKm,
        terrainDifficulty,
      });

      const baseSpeed =
        input.speedKmh ??
        (typeof (input.properties as Record<string, unknown> | null)?.speed_kmh === "number"
          ? ((input.properties as Record<string, unknown>).speed_kmh as number)
          : null);

      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const realmId = await countryRealmId(ctx.db, input.countryId);
      const { result: route } = await withMapChange(
        ctx.db,
        {
          realmId,
          userId,
          countryId: input.countryId,
          kind: "route",
          summary: `Added route ${input.name ?? input.routeType}`,
        },
        [],
        async () => {
          const created = await ctx.db.transportRoute.create({
            data: {
              countryId: input.countryId,
              realmId,
              routeType: input.routeType,
              name: input.name,
              geometry: input.geometry,
              speedKmh: baseSpeed,
              properties: {
                ...((input.properties as JsonObject | null) || {}),
                ...(baseSpeed ? { speed_kmh: baseSpeed } : {}),
                costBillion,
                maintenanceCost,
              },
              isInternational: input.isInternational,
              status: "operational",
              lengthKm,
              terrainDifficulty,
            } as Prisma.TransportRouteCreateInput,
          });
          return { result: created, created: [{ table: "TransportRoute", id: created.id }] };
        }
      );

      await syncResourcePoolModifiers(ctx.db, input.countryId);

      return route;
    }),

  /**
   * Delete a transport route.
   */
  deleteRoute: standardMutationMapFeatureOwnerProcedure
    .input(z.object({ id: z.string(), countryId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await assertRouteWriter(
        ctx,
        await resolveTransportRouteCountryId(ctx.db, input.id, input.countryId)
      );
      const log = await routeLogContext(ctx.db, input.id);
      const { result: deleted } = await withMapChange(
        ctx.db,
        {
          ...log,
          userId: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
          kind: "route",
          summary: `Deleted route ${log.label}`,
        },
        [{ table: "TransportRoute", id: input.id }],
        async () => ({ result: await ctx.db.transportRoute.delete({ where: { id: input.id } }) })
      );
      await syncResourcePoolModifiers(ctx.db, input.countryId);
      return deleted;
    }),

  updateRoute: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        id: z.string(),
        countryId: z.string(),
        name: z.string().optional(),
        routeType: z.string().optional(),
        status: z.enum(["planned", "under_construction", "operational", "abandoned"]).optional(),
        isInternational: z.boolean().optional(),
        builtYear: z.number().optional(),
        capacity: z.number().optional(),
        speedKmh: z.number().positive().max(2000).optional(),
        properties: routePropertiesSchema.optional(),
        /** Ordered stop list: [{cityId, name, coordinates, order}] */
        stops: z
          .array(
            z.object({
              cityId: z.string(),
              name: z.string(),
              coordinates: z.tuple([z.number(), z.number()]),
              order: z.number(),
            })
          )
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await assertRouteWriter(
        ctx,
        await resolveTransportRouteCountryId(ctx.db, input.id, input.countryId)
      );
      const { id, countryId, ...data } = input;
      const updates: Prisma.TransportRouteUpdateInput = {};
      if (data.name !== undefined) updates.name = data.name;
      if (data.routeType !== undefined) updates.routeType = data.routeType;
      if (data.status !== undefined) updates.status = data.status;
      if (data.isInternational !== undefined) updates.isInternational = data.isInternational;
      if (data.builtYear !== undefined) updates.builtYear = data.builtYear;
      if (data.capacity !== undefined) updates.capacity = data.capacity;
      if (data.stops !== undefined) updates.stops = data.stops;
      if (data.speedKmh !== undefined) {
        (updates as Record<string, unknown>).speedKmh = data.speedKmh;
      }

      // If routeType changed or properties edited, recalculate costs
      const route = await ctx.db.transportRoute.findUnique({
        where: { id },
        select: { routeType: true, lengthKm: true, terrainDifficulty: true, properties: true },
      });
      if (route) {
        const type = (data.routeType as string) || route.routeType;
        const length = route.lengthKm ?? 0;
        const diff = route.terrainDifficulty ?? 0.2;
        const { costBillion, maintenanceCost } = calculateRouteCosts({
          routeType: type,
          lengthKm: length,
          terrainDifficulty: diff,
        });
        const currentProps = (route.properties as JsonObject | null) || {};
        const newProps = data.properties || {};
        updates.properties = {
          ...currentProps,
          ...newProps,
          ...(data.speedKmh !== undefined ? { speed_kmh: data.speedKmh } : {}),
          costBillion,
          maintenanceCost,
        };
      }

      const log = await routeLogContext(ctx.db, id);
      const { result: updated } = await withMapChange(
        ctx.db,
        {
          ...log,
          userId: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
          kind: "route",
          summary: `Edited route ${data.name ?? log.label}`,
        },
        [{ table: "TransportRoute", id }],
        async () => ({ result: await ctx.db.transportRoute.update({ where: { id }, data: updates }) })
      );

      await syncResourcePoolModifiers(ctx.db, countryId);

      return updated;
    }),

  /**
   * Update route geometry (path editing).
   */
  updateRouteGeometry: standardMutationMapFeatureOwnerProcedure
    .input(
      z.object({
        id: z.string(),
        countryId: z.string(),
        geometry: lineStringGeometrySchema,
      })
    )
    .mutation(async ({ ctx, input }) => {
      await assertRouteWriter(
        ctx,
        await resolveTransportRouteCountryId(ctx.db, input.id, input.countryId)
      );
      // Recalculate length and terrain difficulty from new geometry
      const coords = input.geometry.coordinates ?? [];

      const { lengthKm, terrainDifficulty } = await computeRouteLengthAndDifficulty(
        ctx.db,
        coords,
        input.countryId
      );

      // Fetch route to get its type and existing properties
      const route = await ctx.db.transportRoute.findUnique({
        where: { id: input.id },
        select: { routeType: true, properties: true },
      });
      const routeType = route?.routeType ?? "road";
      const existingProps = (route?.properties as JsonObject | null) || {};
      const { costBillion, maintenanceCost } = calculateRouteCosts({
        routeType,
        lengthKm,
        terrainDifficulty,
      });

      const log = await routeLogContext(ctx.db, input.id);
      const { result: updated } = await withMapChange(
        ctx.db,
        {
          ...log,
          userId: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
          kind: "route",
          summary: `Reshaped route ${log.label}`,
        },
        [{ table: "TransportRoute", id: input.id }],
        async () => ({
          result: await ctx.db.transportRoute.update({
            where: { id: input.id },
            data: {
              geometry: input.geometry,
              lengthKm,
              terrainDifficulty,
              properties: {
                ...existingProps,
                costBillion,
                maintenanceCost,
              },
            },
          }),
        })
      );

      await syncResourcePoolModifiers(ctx.db, input.countryId);

      return updated;
    }),
});

// ── Helpers ──────────────────────────────────────────────────────

/**
 * Compute accurate route length and terrain difficulty from GeoJSON LineString coordinates.
 * lengthKm uses the IxEarth-calibrated polylineLengthKm haversine.
 * terrainDifficulty samples up to 20 evenly-spaced points via PostGIS altitude data,
 * then normalizes cumulative elevation gain to 0-1.
 * Falls back to countryGeoProfile.terrainRoughness if PostGIS data is unavailable.
 */
async function computeRouteLengthAndDifficulty(
  db: PrismaClient | Prisma.TransactionClient,
  coords: number[][],
  countryId?: string
): Promise<{ lengthKm: number; terrainDifficulty: number }> {
  const points = coords
    .filter((c) => c.length >= 2 && c[0] !== undefined && c[1] !== undefined)
    .map((c) => [c[0]!, c[1]!] as [number, number]);

  const lengthKm = Math.round(polylineLengthKm(points) * 10) / 10;

  // Sample terrain at up to 20 evenly-spaced points
  const SAMPLE_COUNT = 20;
  const samplePoints = samplePolylinePoints(points, SAMPLE_COUNT);

  let terrainDifficulty: number;
  if (samplePoints.length >= 2) {
    try {
      // Sample the route's own realm only; another realm's altitude layer must not set difficulty
      const realmId = countryId ? await countryRealmId(db, countryId) : DEFAULT_REALM_ID;
      const results = await Promise.all(
        samplePoints.map(([lng, lat]) => getTerrainAtPoint(db as PrismaClient, lng, lat, realmId))
      );
      const elevations = results.map((r) => {
        if (!r.elevationZone) return 0;
        // Use midpoint of the elevation zone range as sample value
        return (r.elevationZone.elevationMin + r.elevationZone.elevationMax) / 2;
      });
      terrainDifficulty = normalizeTerrainDifficulty(elevations);
    } catch {
      // Terrain data unavailable — fall back to country profile roughness
      terrainDifficulty = await getFallbackDifficulty(db, countryId);
    }
  } else {
    terrainDifficulty = await getFallbackDifficulty(db, countryId);
  }

  return { lengthKm, terrainDifficulty };
}

/** A route's realm, nation and label for its log entry, read before the write (its own realm, not the viewer's). */
async function routeLogContext(db: PrismaClient | Prisma.TransactionClient, id: string) {
  const route = await db.transportRoute.findUnique({
    where: { id },
    select: { name: true, routeType: true, realmId: true, countryId: true },
  });
  return {
    realmId: route?.realmId ?? DEFAULT_REALM_ID,
    countryId: route?.countryId ?? null,
    label: route?.name ?? route?.routeType ?? id,
  };
}

/** The realm a country's transport belongs to (AT-1); Ixnay when the country can't be read. */
async function countryRealmId(
  db: PrismaClient | Prisma.TransactionClient,
  countryId: string
): Promise<string> {
  const country = await db.country.findUnique({
    where: { id: countryId },
    select: { realmId: true },
  });
  return country?.realmId ?? DEFAULT_REALM_ID;
}

async function getFallbackDifficulty(
  db: PrismaClient | Prisma.TransactionClient,
  countryId?: string
): Promise<number> {
  if (!countryId) return 0.2;
  try {
    const geoProfile = await db.countryGeoProfile.findUnique({
      where: { countryId },
      select: { terrainRoughness: true },
    });
    return geoProfile?.terrainRoughness ?? 0.2;
  } catch {
    return 0.2;
  }
}

function extractBoundaryCoords(geometry: Prisma.JsonValue): [number, number][] {
  const coords: [number, number][] = [];
  if (!geometry || typeof geometry !== "object" || Array.isArray(geometry)) return coords;
  if (!("coordinates" in geometry)) return coords;

  const rawCoords = geometry.coordinates;
  if (!Array.isArray(rawCoords)) return coords;

  const stack: (Prisma.JsonValue | Prisma.JsonValue[] | number[])[] = [rawCoords];
  while (stack.length > 0 && coords.length < 200) {
    const item = stack.pop();
    if (!item || !Array.isArray(item)) continue;
    if (item.length >= 2 && typeof item[0] === "number" && typeof item[1] === "number") {
      coords.push([item[0], item[1]]);
    } else {
      for (const sub of item) {
        if (Array.isArray(sub)) {
          stack.push(sub);
        }
      }
    }
  }
  return coords;
}
