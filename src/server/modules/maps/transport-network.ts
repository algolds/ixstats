/**
 * Saving a generated transport network: the new routes and hubs, after the old ones when they are replaced, in one
 * transaction, so a failure leaves the nation with the network it had. A nation's saves take turns.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { CityNode, GeneratedRoute } from "~/lib/economy/transport-generator";
import { calculateRouteCosts } from "~/lib/economy/transport-costs";

/** A large nation's network is some thousand writes, one at a time. */
const TRANSACTION_LIMITS = { maxWait: 10_000, timeout: 120_000 };

interface Network {
  countryId: string;
  realmId: string;
  routes: (GeneratedRoute & { terrainDifficulty: number })[];
  cities: CityNode[];
  clearExisting: boolean;
}

async function createRoutes(tx: Prisma.TransactionClient, network: Network) {
  const { countryId, realmId, routes } = network;
  for (const route of routes) {
    const { costBillion, maintenanceCost } = calculateRouteCosts(route);
    await tx.transportRoute.create({
      data: {
        countryId,
        realmId,
        routeType: route.routeType,
        name: route.name,
        geometry: route.geometry,
        stops: route.stops,
        properties: {
          ...(route.properties as Prisma.JsonObject),
          costBillion,
          maintenanceCost,
        },
        isInternational: route.isInternational,
        status: "operational",
        terrainDifficulty: route.terrainDifficulty,
        lengthKm: route.lengthKm,
        speedKmh:
          typeof route.properties.speed_kmh === "number" ? route.properties.speed_kmh : null,
      },
    });
  }
}

function hubType(city: CityNode, routeCount: number): string {
  if (city.isCapital) return "station";
  if (city.isCoastal) return "port";
  return routeCount > 3 ? "junction" : "station";
}

/** How many of the nation's saved routes stop at each city, the old network's included. */
async function routesPerCity(tx: Prisma.TransactionClient, countryId: string) {
  const routes = await tx.transportRoute.findMany({
    where: { countryId },
    select: { stops: true },
    take: 50_000,
  });
  const counts = new Map<string, number>();
  for (const { stops } of routes) {
    const cities = new Set(((stops as { cityId: string }[] | null) ?? []).map((s) => s.cityId));
    for (const cityId of cities) counts.set(cityId, (counts.get(cityId) ?? 0) + 1);
  }
  return counts;
}

/**
 * A hub for every city a route stops at, unless the city has one of that type already (routes added to the old
 * network): that one gets the new count of routes. Returns how many were added.
 */
async function createHubs(tx: Prisma.TransactionClient, network: Network): Promise<number> {
  const { countryId, realmId, routes, cities } = network;
  const stopCities = new Set(routes.flatMap((r) => r.stops.map((s) => s.cityId)));
  const existing = await tx.transportHub.findMany({
    where: { countryId, cityId: { in: [...stopCities] } },
    select: { cityId: true, hubType: true },
  });
  const taken = new Set(existing.map((hub) => `${hub.cityId}:${hub.hubType}`));
  const counts = await routesPerCity(tx, countryId);
  let created = 0;
  for (const cityId of stopCities) {
    const city = cities.find((c) => c.id === cityId);
    if (!city) continue;
    const connections = counts.get(cityId) ?? 0;
    await tx.transportHub.updateMany({ where: { countryId, cityId }, data: { connections } });
    const added = routes.filter((r) => r.stops.some((s) => s.cityId === cityId)).length;
    const type = hubType(city, added);
    if (taken.has(`${cityId}:${type}`)) continue;
    await tx.transportHub.create({
      data: {
        cityId,
        countryId,
        realmId,
        hubType: type,
        name: `${city.name} ${type === "port" ? "Port" : "Station"}`,
        coordinates: city.coordinates,
        connections,
      },
    });
    created++;
  }
  return created;
}

export function replaceNetwork(db: PrismaClient, network: Network): Promise<number> {
  return db.$transaction(async (tx) => {
    // Two overlapping saves of one nation would each miss what the other writes, and leave both networks
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`transport-network:${network.countryId}`}))`;
    if (network.clearExisting) {
      await tx.transportRoute.deleteMany({ where: { countryId: network.countryId } });
      await tx.transportHub.deleteMany({ where: { countryId: network.countryId } });
    }
    await createRoutes(tx, network);
    return createHubs(tx, network);
  }, TRANSACTION_LIMITS);
}
