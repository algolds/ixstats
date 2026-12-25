/**
 * transport-generator.ts — Procedural transport route generation.
 *
 * Generates rail, road, sea and air routes from a country's cities:
 * Prim's minimum spanning tree, larger cities first, joins them on land by straight lines.
 * The ground isn't read here: the caller rates the land routes.
 *
 * Pure functions — no database access. Takes pre-fetched data as input.
 */

import { ROUTE_CONFIGS, type RouteType } from "./transport-route-configs";

export type { RouteType };

export interface CityNode {
  id: string;
  name: string;
  coordinates: [number, number]; // [lng, lat]
  population: number;
  isCapital: boolean;
  isCoastal?: boolean;
  hasAirport?: boolean;
}

export interface GeneratedRoute {
  routeType: RouteType;
  name: string;
  geometry: { type: "LineString"; coordinates: [number, number][] };
  stops: Array<{ cityId: string; name: string; coordinates: [number, number]; order: number }>;
  /** 0-1, fixed for sea and air routes; a land route has none until it is rated by its ground. */
  terrainDifficulty?: number;
  lengthKm: number;
  isInternational: boolean;
  properties: Record<string, unknown>;
}

export interface GenerationInput {
  cities: CityNode[];
  coastlineCoords?: [number, number][]; // coastal boundary points
  neighborCities?: CityNode[]; // cities in neighboring countries (for international routes)
}

import { distanceKm as haversineKm } from "~/lib/maps/geo-math";
import { unwrapNear } from "~/lib/maps/planet";

// Route line generation

/**
 * A straight line between two cities, with intermediate points for smooth rendering. It takes the short way: across
 * ±180° its longitudes run on past it, as a drawn route's do, so the map doesn't draw it round the world.
 */
function generateDirectRoute(
  from: CityNode,
  to: CityNode,
  pointCount: number = 20
): [number, number][] {
  const coords: [number, number][] = [];
  const toLng = unwrapNear(to.coordinates[0], from.coordinates[0]);
  for (let i = 0; i <= pointCount; i++) {
    const t = i / pointCount;
    const lng = from.coordinates[0] + (toLng - from.coordinates[0]) * t;
    const lat = from.coordinates[1] + (to.coordinates[1] - from.coordinates[1]) * t;
    coords.push([lng, lat]);
  }
  return coords;
}

// Minimum Spanning Tree (Prim's)

interface Edge {
  from: number;
  to: number;
  weight: number;
}

/**
 * Build minimum spanning tree connecting all cities.
 * Weight = haversine distance × terrain cost estimate.
 */
function buildMST(cities: CityNode[]): Edge[] {
  if (cities.length <= 1) return [];

  const n = cities.length;
  const inTree = new Set<number>();
  const edges: Edge[] = [];

  // Start from capital (or largest city)
  const startIdx = cities.findIndex((c) => c.isCapital) ?? 0;
  inTree.add(startIdx);

  while (inTree.size < n) {
    let bestEdge: Edge | null = null;
    let bestWeight = Infinity;

    for (const from of inTree) {
      for (let to = 0; to < n; to++) {
        if (inTree.has(to)) continue;
        const dist = haversineKm(cities[from]!.coordinates, cities[to]!.coordinates);
        // Weight favors connecting larger cities first
        const popFactor = 1 / Math.log10(Math.max(10000, cities[to]!.population));
        const weight = dist * popFactor;
        if (weight < bestWeight) {
          bestWeight = weight;
          bestEdge = { from, to, weight };
        }
      }
    }

    if (bestEdge) {
      edges.push(bestEdge);
      inTree.add(bestEdge.to);
    } else {
      break; // disconnected graph
    }
  }

  return edges;
}

// Main generator

const ROUTE_LABELS: Partial<Record<RouteType, string>> = {
  rail: "Railway",
  high_speed_rail: "Express Shinkansen",
  freight_rail: "Freight Corridor",
  commuter_rail: "Commuter Line",
  motorway: "Autoroute",
  highway: "Highway",
  trunk: "Trunk Expressway",
  road: "Road",
  secondary: "Secondary Arterial",
  pipeline: "Pipeline",
  power_grid: "Power Grid",
  fiber: "Fiber Link",
  military_supply: "Military Supply Route",
};

const NON_LAND_TYPES: RouteType[] = ["shipping_lane", "ferry", "air_corridor", "military_naval"];
const UTILITY_TYPES: RouteType[] = ["pipeline", "power_grid", "fiber", "military_supply"];

/** Rail sub-type for a city pair, among the types requested. */
function classifyRail(requested: RouteType[], a: CityNode, b: CityNode, dist: number): RouteType {
  const pop = a.population + b.population;
  if (requested.includes("high_speed_rail") && (a.isCapital || b.isCapital || pop > 6_000_000)) {
    return "high_speed_rail";
  }
  if (requested.includes("commuter_rail") && dist < 60 && pop > 1_500_000) return "commuter_rail";
  if (requested.includes("freight_rail") && dist > 150) return "freight_rail";
  return "rail";
}

/** Road sub-type for a city pair, among the types requested. */
function classifyRoad(requested: RouteType[], a: CityNode, b: CityNode, dist: number): RouteType {
  const pop = a.population + b.population;
  if (requested.includes("motorway") && (a.isCapital || b.isCapital || pop > 4_000_000)) {
    return "motorway";
  }
  if (requested.includes("highway") && (pop > 1_000_000 || dist > 150)) return "highway";
  if (requested.includes("trunk") && pop > 300_000) return "trunk";
  if (requested.includes("secondary") && pop < 150_000) return "secondary";
  return "road";
}

/** Land route types to build between two cities: one rail, one road, and every requested utility. */
function landTypesFor(requested: RouteType[], a: CityNode, b: CityNode): Set<RouteType> {
  const dist = haversineKm(a.coordinates, b.coordinates);
  const rail = classifyRail(requested, a, b, dist);
  const road = classifyRoad(requested, a, b, dist);

  const types = new Set<RouteType>();
  if (requested.includes(rail)) types.add(rail);
  else if (requested.includes("rail")) types.add("rail");

  if (requested.includes(road)) types.add(road);
  else if (requested.includes("highway")) types.add("highway");
  else if (requested.includes("road")) types.add("road");

  for (const t of UTILITY_TYPES) if (requested.includes(t)) types.add(t);
  return types;
}

function makeRoute(
  routeType: RouteType,
  name: string,
  from: CityNode,
  to: CityNode,
  coordinates: [number, number][],
  lengthKm: number,
  properties: Record<string, unknown>,
  terrainDifficulty?: number
): GeneratedRoute {
  return {
    routeType,
    name,
    geometry: { type: "LineString", coordinates },
    stops: [
      { cityId: from.id, name: from.name, coordinates: from.coordinates, order: 0 },
      { cityId: to.id, name: to.name, coordinates: to.coordinates, order: 1 },
    ],
    terrainDifficulty,
    lengthKm,
    isInternational: false,
    properties,
  };
}

/** Sea routes chaining coastal cities in order. */
const COASTAL_CHAIN_ROUTES = [
  { type: "shipping_lane", label: "Shipping Lane", terrain: 0.1, speed: 30 },
  { type: "military_naval", label: "Naval Route", terrain: 0.1, speed: 40 },
] as const;

/** Pairs each city with its successor in the list. */
const consecutivePairs = <T>(items: T[]): Array<[T, T]> =>
  items.slice(1).map((item, i) => [items[i]!, item]);

/**
 * Generate transport routes for a country.
 *
 * Algorithm:
 * 1. Sort cities by population (capital first)
 * 2. Build MST connecting all cities
 * 3. For each MST edge, generate a straight route
 * 4. Classify routes by type based on population + distance
 * 5. Add shipping lanes between coastal cities
 */
export function generateTransportNetwork(
  input: GenerationInput,
  routeTypes: RouteType[] = ["rail", "highway", "road"]
): GeneratedRoute[] {
  const { cities } = input;
  if (cities.length < 2) return [];

  // Capital first, then by population descending
  const sorted = [...cities].sort((a, b) => {
    if (a.isCapital !== b.isCapital) return a.isCapital ? -1 : 1;
    return b.population - a.population;
  });
  const coastal = sorted.filter((c) => c.isCoastal);
  const routes: GeneratedRoute[] = [];

  if (routeTypes.some((t) => !NON_LAND_TYPES.includes(t))) {
    for (const edge of buildMST(sorted)) {
      const from = sorted[edge.from]!;
      const to = sorted[edge.to]!;
      const dist = haversineKm(from.coordinates, to.coordinates);

      for (const t of landTypesFor(routeTypes, from, to)) {
        const pointCount = Math.max(10, Math.round(dist / 20));
        routes.push(
          makeRoute(
            t,
            `${from.name}–${to.name} ${ROUTE_LABELS[t] ?? t}`,
            from,
            to,
            generateDirectRoute(from, to, pointCount),
            Math.round(dist * 1.15), // 15% longer than straight-line due to terrain
            {
              speed_kmh: ROUTE_CONFIGS[t].baseSpeed,
              combinedPopulation: from.population + to.population,
            }
          )
        );
      }
    }
  }

  // Shipping lanes and naval routes chain the coastal cities in order
  for (const { type, label, terrain, speed } of COASTAL_CHAIN_ROUTES) {
    if (!routeTypes.includes(type)) continue;
    for (const [from, to] of consecutivePairs(coastal)) {
      routes.push(
        makeRoute(
          type,
          `${from.name}–${to.name} ${label}`,
          from,
          to,
          generateDirectRoute(from, to, 15),
          Math.round(haversineKm(from.coordinates, to.coordinates)),
          { speed_kmh: speed },
          terrain
        )
      );
    }
  }

  // Ferries link nearby coastal cities (< 200 km), distinct from shipping lanes
  if (routeTypes.includes("ferry")) {
    for (let i = 0; i < coastal.length; i++) {
      for (let j = i + 1; j < coastal.length; j++) {
        const from = coastal[i]!;
        const to = coastal[j]!;
        const dist = haversineKm(from.coordinates, to.coordinates);
        if (dist > 200) continue;
        routes.push(
          makeRoute(
            "ferry",
            `${from.name}–${to.name} Ferry`,
            from,
            to,
            generateDirectRoute(from, to, 12),
            Math.round(dist),
            {
              speed_kmh: 40,
              vessel_type: "passenger",
            },
            0.05
          )
        );
      }
    }
  }

  // Air corridors: capital routes plus pairs of large cities, as great-circle arcs
  if (routeTypes.includes("air_corridor")) {
    const airports = sorted.filter((c) => c.hasAirport);
    // If no airports flagged, fall back to the top cities by population
    const candidates =
      airports.length >= 2 ? airports : sorted.filter((c) => c.population > 500_000).slice(0, 10);

    for (let i = 0; i < candidates.length; i++) {
      for (let j = i + 1; j < candidates.length; j++) {
        const from = candidates[i]!;
        const to = candidates[j]!;
        const isCapitalRoute = from.isCapital || to.isCapital;
        const bothLarge = from.population > 1_000_000 && to.population > 1_000_000;
        if (!isCapitalRoute && !bothLarge) continue;

        routes.push(
          makeRoute(
            "air_corridor",
            `${from.name}–${to.name} Air Route`,
            from,
            to,
            generateGreatCircleArc(from.coordinates, to.coordinates, 40),
            Math.round(haversineKm(from.coordinates, to.coordinates)),
            { speed_kmh: 850, flight_level: 350 },
            0
          )
        );
      }
    }
  }

  return routes;
}

/**
 * Generate a great-circle arc between two points using spherical interpolation.
 * Produces a true geodesic path (curved on Mercator projection) — essential for
 * realistic air corridors and long-distance routes.
 */
function generateGreatCircleArc(
  from: [number, number],
  to: [number, number],
  numPoints: number = 40
): [number, number][] {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;

  const lat1 = toRad(from[1]);
  const lng1 = toRad(from[0]);
  const lat2 = toRad(to[1]);
  const lng2 = toRad(to[0]);

  // Central angle via Haversine
  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const d = 2 * Math.asin(Math.sqrt(a));

  // Degenerate case: same point
  if (d < 1e-10) return [from, to];

  const coords: [number, number][] = [];
  for (let i = 0; i <= numPoints; i++) {
    const f = i / numPoints;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lng1) + B * Math.cos(lat2) * Math.cos(lng2);
    const y = A * Math.cos(lat1) * Math.sin(lng1) + B * Math.cos(lat2) * Math.sin(lng2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y));
    const lng = toDeg(Math.atan2(y, x));
    // atan2 wraps at ±180: carry on past it, as a drawn route is stored
    const previous = coords.at(-1);
    coords.push([previous ? unwrapNear(lng, previous[0]) : lng, toDeg(lat)]);
  }

  return coords;
}

/**
 * Estimate if a city is coastal by checking if it's within
 * a threshold distance from the country boundary.
 */
export function estimateCoastalCities(
  cities: CityNode[],
  coastlineCoords: [number, number][],
  thresholdKm: number = 30
): CityNode[] {
  return cities.map((city) => {
    let minDist = Infinity;
    for (const coastPt of coastlineCoords) {
      const dist = haversineKm(city.coordinates, coastPt);
      if (dist < minDist) minDist = dist;
      if (dist < thresholdKm) break; // early exit
    }
    return { ...city, isCoastal: minDist < thresholdKm };
  });
}
