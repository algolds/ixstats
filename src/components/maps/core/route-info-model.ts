/** What the route panel knows of a route: its labels, statuses and base speed. */
import {
  Train,
  Car,
  DeliveryTruck as Ship,
  Airplane as Plane,
  Droplet as Droplets,
  Flash,
  Shield,
  Wifi,
} from "iconoir-react";
import type { RouterOutputs } from "~/trpc/react";
import type { BadgeVariant } from "~/components/ui/badge";
import {
  KMH_PER_KNOT,
  resolveRouteBaseSpeed,
  type LngLat,
  type calculateRouteTravelTime,
} from "~/lib/economy/travel-time";

export interface RouteDisplayProperties {
  speed_kmh?: number | string;
  costBillion?: number | string;
  maintenanceCost?: number | string;
  [key: string]: string | number | boolean | null | undefined;
}

export interface RouteGeometry {
  type?: string;
  coordinates?: LngLat[] | LngLat[][];
}

/** Route vertices for the sea current/wind model; null when the geometry is not a line. */
export function routeGeometryPath(geometry: RouteGeometry | null | undefined): LngLat[] | null {
  if (!geometry || !Array.isArray(geometry.coordinates)) return null;
  if (geometry.type === "LineString") return geometry.coordinates as LngLat[];
  if (geometry.type === "MultiLineString") return (geometry.coordinates as LngLat[][]).flat();
  return null;
}

export function formatSignedSpeed(kmh: number): string {
  const sign = kmh >= 0 ? "+" : "−";
  const abs = Math.abs(kmh);
  return `${sign}${abs.toFixed(1)} km/h (${sign}${(abs / KMH_PER_KNOT).toFixed(1)} kn)`;
}

export const TYPE_META: Record<string, { icon: typeof Train; label: string }> = {
  rail: { icon: Train, label: "Rail" },
  high_speed_rail: { icon: Train, label: "High-speed rail" },
  railway: { icon: Train, label: "Conventional rail" },
  freight_rail: { icon: Train, label: "Freight rail" },
  commuter_rail: { icon: Train, label: "Commuter rail" },
  metro: { icon: Train, label: "Metro" },
  light_rail: { icon: Train, label: "Light rail" },
  monorail: { icon: Train, label: "Monorail" },
  motorway: { icon: Car, label: "Motorway" },
  highway: { icon: Car, label: "Highway" },
  trunk: { icon: Car, label: "Trunk road" },
  road: { icon: Car, label: "Road" },
  secondary: { icon: Car, label: "Secondary road" },
  shipping_lane: { icon: Ship, label: "Shipping lane" },
  canal: { icon: Droplets, label: "Canal" },
  ferry: { icon: Ship, label: "Ferry" },
  air_corridor: { icon: Plane, label: "Air route" },
  pipeline: { icon: Droplets, label: "Pipeline" },
  power_grid: { icon: Flash, label: "Power grid" },
  fiber: { icon: Wifi, label: "Fiber optic" },
  military_supply: { icon: Shield, label: "Military supply" },
  military_naval: { icon: Shield, label: "Naval route" },
};

/** Route statuses with their label and the semantic tint of the outline status badge. */
export const ROUTE_STATUSES = {
  planned: { label: "Planned", badge: "default" },
  under_construction: { label: "Under construction", badge: "warning" },
  operational: { label: "Operational", badge: "success" },
  abandoned: { label: "Abandoned", badge: "destructive" },
} satisfies Record<string, { label: string; badge: BadgeVariant }>;

export type RouteStatus = keyof typeof ROUTE_STATUSES;

export const ROUTE_STATUS_OPTIONS = Object.entries(ROUTE_STATUSES).map(([value, { label }]) => ({
  value,
  label,
}));

export type RouteData = NonNullable<RouterOutputs["transport"]["getRouteById"]>;
export type TravelTime = ReturnType<typeof calculateRouteTravelTime>;

const routeSpeedKmh = (route: RouteData) => (route as { speedKmh?: number | null }).speedKmh;

export const routeBaseSpeed = (route: RouteData) =>
  resolveRouteBaseSpeed({
    speedKmh: routeSpeedKmh(route),
    properties: route.properties as RouteDisplayProperties | null,
    routeType: route.routeType,
  });

/** The speed the edit field starts at: the route's own, else its stored property, else the type default. */
export function initialEditSpeed(route: RouteData) {
  const stored = (route.properties as RouteDisplayProperties | null)?.speed_kmh;
  const fallback =
    typeof stored === "number" ? stored : stored ? Number(stored) : routeBaseSpeed(route);
  return routeSpeedKmh(route) ?? fallback;
}
