import type { CoastlineOperation } from "~/lib/maps/editor/building-geom";
import type { ContinentPatchMode } from "~/lib/worldgen/continent-patch";
import type { SketchKind } from "~/lib/maps/editor/drawing/sketch";
import {
  INITIAL_TRANSFORM_DRAFT,
  type TransformDraft,
} from "~/lib/maps/editor/drawing/transform";

export { INITIAL_TRANSFORM_DRAFT, type TransformDraft };

export type BuildingTab =
  "nation" | "continent" | "coastline" | "transform" | "terrain" | "water" | "trace";

/** What each coastline operation is called, in the panel and in the drawing bar. */
export const COASTLINE_LABELS: Record<CoastlineOperation, string> = {
  grow: "Grow land",
  cut: "Cut land",
  "add-island": "Add island",
  "remove-island": "Remove island",
};

/** What the realm's water and routes are called, in the panel and in the drawing bar. */
export const WATER_LABELS: Record<WaterRouteDraft["kind"], string> = {
  river: "River",
  lake: "Lake",
  route: "Route",
};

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
  transform?: TransformDraft;
  water: WaterRouteDraft;
}

export const INITIAL_BUILDING_DRAFTS: BuildingFormDrafts = {
  nation: { name: "", fillColor: "#4f7cac", countryId: "", snap: true },
  continent: INITIAL_CONTINENT_DRAFT,
  terrain: { seed: "1042", strength: "65", chains: "2", blendElev: "200" },
  transform: INITIAL_TRANSFORM_DRAFT,
  water: INITIAL_WATER_ROUTE_DRAFT,
};

export interface SketchRequest {
  tab: BuildingTab;
  kind: SketchKind;
  label: string;
  operation?: CoastlineOperation;
  waterKind?: "river" | "lake" | "route";
  /** The New continent tool's mode for this area */
  mode?: ContinentPatchMode;
  /** A ready-made area around a right-click, resizable in the New continent tool */
  quick?: {
    radiusKm: number;
    /** Its starting radius, for the slider's range */
    baseKm: number;
  };
}

/** The ready-made area's starting radius on an Earth-sized planet; scaled to the realm's planet. */
export const QUICK_AREA_KM = 750;
