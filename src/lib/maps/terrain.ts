/**
 * The world map's terrain from a realm's elevation model (src/lib/maps/dem.ts): GPU hillshade, a continuous colour
 * relief (the sea tinted by depth; land in the elevation key's colours outside the Terrain style) and 3D terrain
 * while the camera is tilted. Pure, client-safe: style values, the 3D rule and the viewer's stored choice.
 */
import type {
  ExpressionSpecification,
  HillshadeLayerSpecification,
  SkySpecification,
} from "maplibre-gl";
import { ELEVATION_ZONES } from "./elevation-config";

export type TerrainMode = "auto" | "off";
export interface TerrainPrefs {
  /** "auto": 3D terrain whenever the camera is tilted; "off": always flat (hillshade and colour relief stay). */
  mode: TerrainMode;
  /** Vertical exaggeration of the 3D terrain. */
  exaggeration: number;
}

/** 1.5×: true proportions with a slight lift, like Apple Maps. */
export const DEFAULT_TERRAIN: TerrainPrefs = { mode: "auto", exaggeration: 1.5 };
export const EXAGGERATION_RANGE = { min: 1, max: 4, step: 0.25 } as const;

/** Below this pitch (degrees) the camera counts as top-down, and the map stays 2D. */
export const TERRAIN_PITCH = 2;

/** Whether 3D terrain is on: only while the viewer has the camera tilted, never by itself. */
export const terrainOn = (mode: TerrainMode, pitch: number): boolean =>
  mode === "auto" && pitch >= TERRAIN_PITCH;

const opaque = (hex: string) => hex.slice(0, 7);

/** The sea, darkening gently with depth and clear at the coast, so the map's own sea shows through. */
const SEA_WASH = [
  -6000,
  "rgba(6, 22, 46, 0.45)",
  -2500,
  "rgba(12, 34, 64, 0.32)",
  -200,
  "rgba(24, 60, 100, 0.14)",
  -1,
  "rgba(40, 90, 130, 0.04)",
  0,
  "rgba(0, 0, 0, 0)",
] as const;

/** The Terrain style's sea: an even, opaque blue, a shade lighter along the coast than in deep water. */
const TERRAIN_SEA = [
  -6000,
  "#8bb7d9",
  -2500,
  "#94bfdf",
  -200,
  "#a6cdea",
  -1,
  "#b3d6ee",
  0,
  "rgba(0, 0, 0, 0)",
] as const;

/**
 * The colour relief. The standard style: the sea wash, then on land each elevation band's key colour at its middle
 * (the first at the coast), blended between them. The Terrain style (`terrainStyle`): its sea only, land left to
 * the Terrain base map.
 */
export function colorReliefRamp(terrainStyle = false): ExpressionSpecification {
  if (terrainStyle)
    return ["interpolate", ["linear"], ["elevation"], ...TERRAIN_SEA] as ExpressionSpecification;
  const land = ELEVATION_ZONES.flatMap((zone, i) => [
    i === 0 ? 0.5 : (zone.elevationMin + Math.min(zone.elevationMax, 7000)) / 2,
    opaque(zone.color),
  ]);
  return [
    "interpolate",
    ["linear"],
    ["elevation"],
    ...SEA_WASH,
    ...land,
  ] as ExpressionSpecification;
}

const SHADOW = (alpha: number) => `rgba(36, 44, 62, ${alpha})`;
const HIGHLIGHT = (alpha: number) => `rgba(255, 247, 232, ${alpha})`;

/**
 * Soft multi-light hillshade, Apple Maps style: a main light from the north-west and three faint fills, cool grey
 * shadows (at most 40%) and a faint warm highlight on sunlit slopes. It reads the land-only elevation tiles, so the
 * sea is never shaded.
 */
export const HILLSHADE_PAINT: HillshadeLayerSpecification["paint"] = {
  "hillshade-method": "multidirectional",
  "hillshade-illumination-direction": [315, 270, 0, 45],
  "hillshade-illumination-altitude": [35, 30, 30, 30],
  "hillshade-shadow-color": [SHADOW(0.4), SHADOW(0.16), SHADOW(0.16), SHADOW(0.1)],
  "hillshade-highlight-color": [HIGHLIGHT(0.18), HIGHLIGHT(0.06), HIGHLIGHT(0.06), HIGHLIGHT(0.04)],
  "hillshade-exaggeration": 0.7,
};

/** Haze toward the horizon while the camera is tilted; no globe atmosphere. */
export const TERRAIN_SKY: SkySpecification = {
  "sky-color": "#c4d6e8",
  "horizon-color": "#e9eff4",
  "fog-color": "#e9eff4",
  "sky-horizon-blend": 0.6,
  "horizon-fog-blend": 0.7,
  "fog-ground-blend": 0.4,
  "atmosphere-blend": 0,
};

const STORAGE_KEY = "ixmaps:terrain";

/** The viewer's stored choice, or the default (also when storage is blocked or holds something else). */
export function readTerrainPrefs(): TerrainPrefs {
  try {
    const raw = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null"
    ) as Partial<TerrainPrefs> | null;
    const mode = raw?.mode === "off" ? "off" : "auto";
    const e = Number(raw?.exaggeration);
    const exaggeration =
      e >= EXAGGERATION_RANGE.min && e <= EXAGGERATION_RANGE.max ? e : DEFAULT_TERRAIN.exaggeration;
    return { mode, exaggeration };
  } catch {
    return DEFAULT_TERRAIN;
  }
}

export function writeTerrainPrefs(prefs: TerrainPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ponytail: a blocked storage keeps the choice for this page only
  }
}
