import { TREWARTHA_BIOMES } from "./v2/config";

/** Trewartha climate classification codes */
export type IxWorldClimate =
  | "Ar" // Tropical Wet
  | "Aw" // Tropical Dry
  | "Bs" // Steppe
  | "Bw" // Desert
  | "Cf" // Subtropical Humid
  | "Cs" // Subtropical Dry Summer
  | "Do" // Temperate Oceanic
  | "Dc" // Temperate Continental
  | "E" // Boreal
  | "Ft" // Tundra
  | "Fi" // Ice Cap
  | "H"; // Highland

/** Canonical index-aligned Trewartha climate codes (single source of truth: `v2/config.ts`). */
export const CLIMATE_TYPES: IxWorldClimate[] = TREWARTHA_BIOMES.map(
  (b) => b.code as IxWorldClimate
);

/** Human-readable names for each Trewartha climate type (derived from `TREWARTHA_BIOMES`). */
export const CLIMATE_NAMES: Record<IxWorldClimate, string> = Object.fromEntries(
  TREWARTHA_BIOMES.map((b) => [b.code, b.name])
) as Record<IxWorldClimate, string>;

/** Canonical Trewartha color scheme (derived from `TREWARTHA_BIOMES` in `v2/config.ts`). */
export const CLIMATE_COLORS: Record<IxWorldClimate, string> = Object.fromEntries(
  TREWARTHA_BIOMES.map((b) => [b.code, b.color])
) as Record<IxWorldClimate, string>;
