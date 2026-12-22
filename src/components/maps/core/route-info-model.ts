/** What the route panel knows of a route: its labels, statuses, base speed and freight note. */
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
  rail: { icon: Train, label: "Railway" },
  high_speed_rail: { icon: Train, label: "High-Speed Rail" },
  railway: { icon: Train, label: "Conventional rail" },
  metro: { icon: Train, label: "Metro system" },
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
  military_supply: { icon: Shield, label: "Mil. Supply" },
  military_naval: { icon: Shield, label: "Mil. Naval" },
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

const INTERMODAL_NOTES = {
  maritime: {
    title: "Deepwater Transshipment Corridor",
    detail: "Connects maritime sea lanes to on-dock rail & drayage trucking terminals.",
  },
  freightRail: {
    title: "Intermodal Freight Rail Spine",
    detail: "Heavy-haul container rail linked to seaport terminals & classification yards.",
  },
  air: {
    title: "Air Freight Express Corridor",
    detail: "High-speed cargo link for courier dispatch & perishable airfreight.",
  },
  road: {
    title: "Arterial Highway Freight Route",
    detail: "Regional drayage corridor connecting production centers to logistics hubs.",
  },
};

export function intermodalNote(route: RouteData, family: string) {
  if (family === "maritime") return INTERMODAL_NOTES.maritime;
  if (route.routeType === "freight_rail") return INTERMODAL_NOTES.freightRail;
  if (family === "air") return INTERMODAL_NOTES.air;
  const arterial = route.routeType === "motorway" || route.routeType === "trunk";
  if (family === "road" && (arterial || route.isInternational)) return INTERMODAL_NOTES.road;
  return null;
}
