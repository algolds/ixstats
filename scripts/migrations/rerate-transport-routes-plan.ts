/**
 * What rerate-transport-routes.ts writes and puts back. No database: the caller reads the routes and rates the ground.
 */
import type { Prisma } from "@prisma/client";
import { calculateRouteCosts } from "../../src/lib/economy/transport-costs";

/** Sea and air routes don't follow the ground. */
const UNRATED_TYPES = new Set([
  "shipping_lane",
  "military_naval",
  "ferry",
  "canal",
  "air_corridor",
]);

export interface StoredRoute {
  id: string;
  name: string | null;
  countryId: string | null;
  realmId: string;
  routeType: string;
  geometry: Prisma.JsonValue;
  properties: Prisma.JsonValue;
  costBillion: number | null;
  terrainDifficulty: number | null;
  lengthKm: number | null;
  updatedAt: Date;
}

/** What a re-rating touches: the difficulty, and the costs where the route holds them. */
export interface RouteValues {
  terrainDifficulty: number | null;
  column: number | null;
  costBillion?: number;
  maintenanceCost?: number;
}

export interface RatedRoute {
  id: string;
  name: string | null;
  countryId: string | null;
  routeType: string;
  updatedAt: Date;
  before: RouteValues;
  after: RouteValues;
}

const propertiesOf = (route: StoredRoute): Prisma.JsonObject =>
  route.properties && typeof route.properties === "object" && !Array.isArray(route.properties)
    ? route.properties
    : {};

function valuesOf(route: StoredRoute): RouteValues {
  const { costBillion, maintenanceCost } = propertiesOf(route);
  return {
    terrainDifficulty: route.terrainDifficulty,
    column: route.costBillion,
    ...(costBillion === undefined ? {} : { costBillion: Number(costBillion) }),
    ...(maintenanceCost === undefined ? {} : { maintenanceCost: Number(maintenanceCost) }),
  };
}

/** `before` with the new difficulty, and new costs in the places `before` has them (none without a length). */
function rerated(route: StoredRoute, before: RouteValues, terrainDifficulty: number): RouteValues {
  const { routeType, lengthKm } = route;
  if (lengthKm === null) return { ...before, terrainDifficulty };
  const cost = calculateRouteCosts({ routeType, lengthKm, terrainDifficulty });
  return {
    terrainDifficulty,
    column: before.column === null ? null : cost.costBillion,
    ...(before.costBillion === undefined ? {} : { costBillion: cost.costBillion }),
    ...(before.maintenanceCost === undefined ? {} : { maintenanceCost: cost.maintenanceCost }),
  };
}

const same = (a: RouteValues, b: RouteValues) =>
  a.terrainDifficulty === b.terrainDifficulty &&
  a.column === b.column &&
  a.costBillion === b.costBillion &&
  a.maintenanceCost === b.maintenanceCost;

/** Every land route rated, those that would change, and those whose terrain can't be read. */
export async function planRerate(
  routes: readonly StoredRoute[],
  rate: (route: StoredRoute) => Promise<number | null>
) {
  const rated: RatedRoute[] = [];
  const unread: StoredRoute[] = [];
  for (const route of routes.filter((r) => !UNRATED_TYPES.has(r.routeType))) {
    const difficulty = await rate(route);
    if (difficulty === null) {
      unread.push(route);
      continue;
    }
    const before = valuesOf(route);
    const { id, name, countryId, routeType, updatedAt } = route;
    const after = rerated(route, before, difficulty);
    rated.push({ id, name, countryId, routeType, updatedAt, before, after });
  }
  return { rated, changes: rated.filter((r) => !same(r.before, r.after)), unread };
}

/** The columns to write so `route` holds `values`; properties it doesn't name stay as they are. */
export function updateData(route: StoredRoute, values: RouteValues) {
  const { terrainDifficulty, column, costBillion, maintenanceCost } = values;
  const costs = {
    ...(costBillion === undefined ? {} : { costBillion }),
    ...(maintenanceCost === undefined ? {} : { maintenanceCost }),
  };
  return {
    terrainDifficulty,
    ...(column === null ? {} : { costBillion: column }),
    ...(Object.keys(costs).length ? { properties: { ...propertiesOf(route), ...costs } } : {}),
  };
}

/** Old and new mean difficulty, total construction cost and yearly maintenance (billions). */
export function summarise(rated: readonly RatedRoute[]) {
  const total = (of: (values: RouteValues) => number | null | undefined) =>
    (["before", "after"] as const).map(
      (side) => Math.round(rated.reduce((sum, r) => sum + (of(r[side]) ?? 0), 0) * 1000) / 1000
    );
  return {
    routes: rated.length,
    difficulty: total((v) => v.terrainDifficulty).map(
      (sum) => Math.round((sum / (rated.length || 1)) * 1000) / 1000
    ),
    costBillion: total((v) => v.costBillion ?? v.column),
    maintenance: total((v) => v.maintenanceCost),
  };
}

/**
 * Puts a backup of `--apply` back. Only a route that still holds what was written is restored: one edited since keeps
 * the edit.
 */
export function planRestore(backup: readonly RatedRoute[], current: readonly StoredRoute[]) {
  const writes: { route: StoredRoute; values: RouteValues }[] = [];
  const edited: StoredRoute[] = [];
  const byId = new Map(current.map((route) => [route.id, route]));
  for (const { id, before, after } of backup) {
    const route = byId.get(id);
    if (!route) continue;
    const now = valuesOf(route);
    if (same(now, after)) writes.push({ route, values: before });
    else if (!same(now, before)) edited.push(route);
  }
  return { writes, edited };
}
