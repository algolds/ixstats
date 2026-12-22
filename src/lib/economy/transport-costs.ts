/**
 * transport-costs.ts — cost calculation for transport route construction
 * and maintenance. Pure function, framework-free, fully testable.
 *
 * Single source of truth for per-km construction cost and annual
 * maintenance cost by route type. Adding a new transport route type
 * means adding one entry to `BASE_COST_PER_KM` — no other file in the
 * transport subsystem needs to know about cost factors.
 */

/** Inputs are intentionally permissive: unknown `routeType` falls through to the road default (0.01). */
interface RouteCostInput {
  routeType: string;
  lengthKm: number;
  terrainDifficulty: number;
}

interface RouteCost {
  /** Construction cost in billions, rounded to 3 decimals. */
  costBillion: number;
  /** Annual maintenance cost in billions, rounded to 3 decimals (= 2% of construction). */
  maintenanceCost: number;
}

const DEFAULT_BASE_COST_PER_KM = 0.01; // road-equivalent fallback

const BASE_COST_PER_KM: Record<string, number> = {
  // Rail family
  rail: 0.04,
  high_speed_rail: 0.08,
  freight_rail: 0.035,
  commuter_rail: 0.03,

  // Road family
  motorway: 0.06,
  highway: 0.05,
  trunk: 0.025,
  road: 0.01,
  secondary: 0.007,

  // Maritime
  shipping_lane: 0.001,
  canal: 0.1,
  ferry: 0.02,

  air_corridor: 0.08,

  // Utility
  pipeline: 0.03,
  power_grid: 0.02,
  fiber: 0.005,

  military_supply: 0.02,
  military_naval: 0.005,
};

const MAINTENANCE_RATE = 0.02; // 2% of construction per year

/**
 * Compute construction cost (billions) and annual maintenance cost (billions)
 * for a transport route.
 *
 * Formula: `costBillion = lengthKm * baseCostPerKm * (1 + terrainDifficulty * 1.5)`.
 * Unknown `routeType` falls through to the road default.
 */
export function calculateRouteCosts({
  routeType,
  lengthKm,
  terrainDifficulty,
}: RouteCostInput): RouteCost {
  const baseCostPerKm = BASE_COST_PER_KM[routeType] ?? DEFAULT_BASE_COST_PER_KM;
  const costBillion = lengthKm * baseCostPerKm * (1 + terrainDifficulty * 1.5);
  const maintenanceCost = costBillion * MAINTENANCE_RATE;
  return {
    costBillion: Math.round(costBillion * 1000) / 1000,
    maintenanceCost: Math.round(maintenanceCost * 1000) / 1000,
  };
}

// Intermodal Transit & Transfer Penalties

type ModalFamily = "rail" | "road" | "maritime" | "air" | "utility" | "military";

export function getRouteFamily(routeType: string): ModalFamily {
  if (routeType.includes("rail")) return "rail";
  if (["motorway", "highway", "trunk", "road", "secondary"].includes(routeType)) return "road";
  if (["shipping_lane", "canal", "ferry"].includes(routeType)) return "maritime";
  if (routeType === "air_corridor") return "air";
  if (["pipeline", "power_grid", "fiber"].includes(routeType)) return "utility";
  return "military";
}
