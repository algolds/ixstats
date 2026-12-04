import type { CoastlineOperation } from "~/lib/maps/editor/building-geom";
import type { ContinentPatchMode } from "~/lib/worldgen/continent-patch";
import type { SketchKind } from "../hooks/useWorldSketchOverlay";

export type BuildingTab =
  | "nation"
  | "continent"
  | "coastline"
  | "transform"
  | "terrain"
  | "water"
  | "trace";

export interface NationShapeDraft {
  name: string;
  fillColor: string;
  countryId: string;
  snap: boolean;
}

export interface ContinentCreatorDraft {
  mode: ContinentPatchMode;
  continentName: string;
  seed: string;
  reliefStrength: number;
  mountainChains: number;
  islandShare: number;
  includeClimate: boolean;
  includeRivers: boolean;
  includeLakes: boolean;
  includeNations: boolean;
  nationCount: number;
}

export const INITIAL_CONTINENT_DRAFT: ContinentCreatorDraft = {
  mode: "new-continent",
  continentName: "",
  seed: "2048",
  reliefStrength: 65,
  mountainChains: 2,
  islandShare: 15,
  includeClimate: true,
  includeRivers: true,
  includeLakes: true,
  includeNations: false,
  nationCount: 4,
};

export interface WaterRouteDraft {
  kind: "river" | "lake" | "route";
  name: string;
  routeType: string;
}

export const INITIAL_WATER_ROUTE_DRAFT: WaterRouteDraft = {
  kind: "river",
  name: "",
  routeType: "highway",
};

export interface TerrainAreaDraft {
  seed: string;
  strength: string;
  chains: string;
  blendElev: string;
}

export interface BuildingFormDrafts {
  nation: NationShapeDraft;
  continent?: ContinentCreatorDraft;
  terrain: TerrainAreaDraft;
  water: WaterRouteDraft;
}

export const INITIAL_BUILDING_DRAFTS: BuildingFormDrafts = {
  nation: { name: "", fillColor: "#4f7cac", countryId: "", snap: true },
  continent: INITIAL_CONTINENT_DRAFT,
  terrain: { seed: "1042", strength: "65", chains: "2", blendElev: "200" },
  water: INITIAL_WATER_ROUTE_DRAFT,
};

export interface SketchRequest {
  tab: BuildingTab;
  kind: SketchKind;
  label: string;
  operation?: CoastlineOperation;
  waterKind?: "river" | "lake" | "route";
  /** The Continent creator's mode for this area */
  mode?: ContinentPatchMode;
  /** A ready-made area around a right-click, resizable in the Continent creator */
  quick?: {
    center: [number, number];
    radiusKm: number;
    /** Its starting radius, for the slider's range */
    baseKm: number;
  };
}

/** The ready-made area's starting radius on an Earth-sized planet; scaled to the realm's planet. */
export const QUICK_AREA_KM = 750;

/**
 * A round area of `radiusKm` around `center` on a planet of `planetRadiusKm`, as 32 open-ring `[lng, lat]` points
 * (the continent generator roughens its coast). Latitudes clamp short of the poles.
 */
export function quickAreaRing(
  [lng, lat]: [number, number],
  radiusKm: number,
  planetRadiusKm: number
): Array<[number, number]> {
  const deg = (radiusKm / planetRadiusKm) * (180 / Math.PI);
  const squeeze = Math.max(Math.cos((lat * Math.PI) / 180), 0.05);
  return Array.from({ length: 32 }, (_, i) => {
    const t = (i / 32) * 2 * Math.PI;
    return [
      lng + (deg * Math.cos(t)) / squeeze,
      Math.max(-85, Math.min(85, lat + deg * Math.sin(t))),
    ];
  });
}

export function closedPolygon(
  points: ReadonlyArray<[number, number]>
): { type: "Polygon"; coordinates: [number, number][][] } | null {
  if (points.length < 3) return null;
  return { type: "Polygon", coordinates: [[...points, points[0]!]] };
}
