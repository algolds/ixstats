/**
 * What rerate-transport-routes.ts writes and puts back. No database: the caller reads the routes and rates the ground.
 */
import type { Prisma } from "@prisma/client";
import { calculateRouteCosts } from "../../src/lib/economy/transport-costs";

/** Sea and air routes don't follow the ground; a canal does. */
const UNRATED_TYPES = new Set(["shipping_lane", "military_naval", "ferry", "air_corridor"]);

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

/** A route that was rated; `--apply` backs these up as they are. */
export interface RatedRoute {
  id: string;
  name: string | null;
  countryId: string | null;
  realmId: string;
  routeType: string;
  before: RouteValues;
  after: RouteValues;
}

const propertiesOf = (route: StoredRoute): Prisma.JsonObject =>
  route.properties && typeof route.properties === "object" && !Array.isArray(route.properties)
    ? route.properties
    : {};

const isCost = (value: Prisma.JsonValue | undefined): value is number | undefined =>
  value === undefined || typeof value === "number";

/** Null when a stored cost is something other than a number: rewriting it would change what it says. */
function valuesOf(route: StoredRoute): RouteValues | null {
  const { costBillion, maintenanceCost } = propertiesOf(route);
  if (!isCost(costBillion) || !isCost(maintenanceCost)) return null;
  return {
    terrainDifficulty: route.terrainDifficulty,
    column: route.costBillion,
    ...(costBillion === undefined ? {} : { costBillion }),
    ...(maintenanceCost === undefined ? {} : { maintenanceCost }),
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

/**
 * The routes without those of map drafts. A draft copies its realm's settings, the recorded elevation model included,
 * but not the model's tiles, so its routes can't be rated from it.
 */
export function leaveOutDrafts(all: readonly StoredRoute[], draftRealms: readonly string[]) {
  const routes = all.filter((route) => !draftRealms.includes(route.realmId));
  return { routes, inDrafts: all.length - routes.length };
}

/** Whether the script rates a route by its ground at all. */
export const isRated = (route: StoredRoute) => !UNRATED_TYPES.has(route.routeType);

/**
 * Every land route rated, those that would change, those whose terrain can't be read and those holding a cost that
 * isn't a number.
 */
export async function planRerate(
  routes: readonly StoredRoute[],
  rate: (route: StoredRoute) => Promise<number | null>
) {
  const rated: RatedRoute[] = [];
  const unread: StoredRoute[] = [];
  const badCost: StoredRoute[] = [];
  for (const route of routes.filter(isRated)) {
    const before = valuesOf(route);
    if (before === null) {
      badCost.push(route);
      continue;
    }
    const difficulty = await rate(route);
    if (difficulty === null) {
      unread.push(route);
      continue;
    }
    const { id, name, countryId, realmId, routeType } = route;
    const after = rerated(route, before, difficulty);
    rated.push({ id, name, countryId, realmId, routeType, before, after });
  }
  return { rated, changes: rated.filter((r) => !same(r.before, r.after)), unread, badCost };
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
 * the edit, and the rest are named by why there is nothing to do.
 */
export function planRestore(backup: readonly RatedRoute[], current: readonly StoredRoute[]) {
  const writes: { route: StoredRoute; values: RouteValues }[] = [];
  const deleted: RatedRoute[] = [];
  const already: RatedRoute[] = [];
  const edited: StoredRoute[] = [];
  const byId = new Map(current.map((route) => [route.id, route]));
  for (const entry of backup) {
    const route = byId.get(entry.id);
    if (!route) {
      deleted.push(entry);
      continue;
    }
    const now = valuesOf(route);
    if (now && same(now, entry.after)) writes.push({ route, values: entry.before });
    else if (now && same(now, entry.before)) already.push(entry);
    else edited.push(route);
  }
  return { writes, deleted, already, edited };
}
