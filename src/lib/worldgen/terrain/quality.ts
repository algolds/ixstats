/**
 * Quality metrics of a synthesized grid: the acceptance gauge for terrain synthesis.
 *
 * Band match is the share of land inside its altitude band, pits are land that drains nowhere, and river-in-valley is
 * the share of channel pixels lower than the ground around them. Pure, typed arrays only, no per-pixel allocation.
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { landFloor, levelAt } from "./band-field";
import type { Channels } from "./channels";
import { CEILING_TOLERANCE } from "./depressions";
import { neighbours } from "./flow";

export interface TerrainQuality {
  /** Land pixels of the grid: every pixel in a band, excluded ones included. */
  landPixels: number;
  /** Land pixels the band match was scored on: those not excluded. Acceptance needs this above 0. */
  scoredLandPixels: number;
  /** Share of scored land pixels within their band's limits, give or take `CEILING_TOLERANCE`; 1 when none were scored. */
  bandMatch: number;
  /**
   * Scored land pixels above their band's ceiling, however little: `bandMatch` forgives `CEILING_TOLERANCE` (0.5 m),
   * so a 100% match can still count some here.
   */
  pixelsAboveCeiling: number;
  /** The most, in metres, a scored land pixel stands above its band's ceiling; 0 when none does. */
  maxCeilingOvershoot: number;
  /** Land pixels that are not outlets and have no strictly lower neighbour. */
  pitsOutsideOutlets: number;
  /** Channel pixels with land at Chebyshev distance 3, the ones `riverInValley` was scored on; 0 without channels. */
  scoredRiverPixels: number;
  /**
   * Share of scored channel pixels lower than the mean of the land at Chebyshev distance 3. Null without channels or
   * when no channel pixel could be scored, so an empty or wiped mask cannot pass.
   */
  riverInValley: number | null;
}

/** The ring a river pixel is compared with lies this many pixels away (Chebyshev). */
const VALLEY_RADIUS = 3;

/** Whether land pixel `i` (height `m`) is inside its band, give or take the tolerance. */
function inBand(bands: BandLimits, i: number, m: number): boolean {
  const zone = bands.zones[levelAt(bands, i) - 1]!;
  return m >= landFloor(zone.min) - CEILING_TOLERANCE && m <= zone.max + CEILING_TOLERANCE;
}

/** The land pixels, the share of the non-excluded ones that are inside their bands, and how far they pass the ceiling. */
function measureBands(
  grid: HeightGrid,
  bands: BandLimits,
  excluded: Uint8Array | undefined
): Pick<
  TerrainQuality,
  "landPixels" | "scoredLandPixels" | "bandMatch" | "pixelsAboveCeiling" | "maxCeilingOvershoot"
> {
  let landPixels = 0;
  let scored = 0;
  let matching = 0;
  let above = 0;
  let overshoot = 0;
  for (let i = 0; i < grid.metres.length; i++) {
    const level = levelAt(bands, i);
    if (level === 0) continue;
    landPixels++;
    if (excluded?.[i]) continue;
    scored++;
    const m = grid.metres[i]!;
    if (inBand(bands, i, m)) matching++;
    const over = m - bands.zones[level - 1]!.max;
    if (over > 0) {
      above++;
      if (over > overshoot) overshoot = over;
    }
  }
  return {
    landPixels,
    scoredLandPixels: scored,
    bandMatch: scored === 0 ? 1 : matching / scored,
    pixelsAboveCeiling: above,
    maxCeilingOvershoot: overshoot,
  };
}

/** Land pixels that are not outlets and have no strictly lower neighbour. */
function countPits(grid: HeightGrid, bands: BandLimits, outlet: Uint8Array): number {
  const { width: w, height: h, metres } = grid;
  const nb = new Int32Array(8);
  let pits = 0;
  for (let i = 0; i < metres.length; i++) {
    if (outlet[i] || levelAt(bands, i) === 0) continue;
    const m = metres[i]!;
    const count = neighbours(i, w, h, nb);
    let drains = false;
    for (let k = 0; k < count && !drains; k++) drains = metres[nb[k]!]! < m;
    if (!drains) pits++;
  }
  return pits;
}

/** Adds the land pixels at Chebyshev distance 3 of (x, y) to `acc` (x wraps, rows past a pole are skipped). */
function ringLand(
  grid: HeightGrid,
  bands: BandLimits,
  x: number,
  y: number,
  acc: { sum: number; count: number }
): void {
  const { width: w, height: h, metres } = grid;
  for (let dy = -VALLEY_RADIUS; dy <= VALLEY_RADIUS; dy++) {
    const row = y + dy;
    if (row < 0 || row >= h) continue;
    const step = Math.abs(dy) === VALLEY_RADIUS ? 1 : 2 * VALLEY_RADIUS;
    for (let dx = -VALLEY_RADIUS; dx <= VALLEY_RADIUS; dx += step) {
      const i = row * w + ((x + dx + w) % w);
      if (levelAt(bands, i) === 0) continue;
      acc.sum += metres[i]!;
      acc.count++;
    }
  }
}

/** The channel pixels scored (those with land in the ring) and the share of them lower than the mean land around them. */
function measureValleys(
  grid: HeightGrid,
  bands: BandLimits,
  mask: Uint8Array
): { scoredRiverPixels: number; riverInValley: number | null } {
  const w = grid.width;
  const ring = { sum: 0, count: 0 };
  let scored = 0;
  let lower = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const y = Math.floor(i / w);
    ring.sum = 0;
    ring.count = 0;
    ringLand(grid, bands, i - y * w, y, ring);
    if (ring.count === 0) continue;
    scored++;
    if (grid.metres[i]! < ring.sum / ring.count) lower++;
  }
  return { scoredRiverPixels: scored, riverInValley: scored === 0 ? null : lower / scored };
}

/**
 * Measures `grid` against its `bands`. `outlet` marks pixels that may drain nowhere (lakes, listed basins); `excluded`
 * marks land pixels the band match leaves out (listed conflicts). Without `channels`, `riverInValley` is null.
 */
export function measureTerrain(
  grid: HeightGrid,
  bands: BandLimits,
  outlet: Uint8Array,
  channels: Channels | null,
  excluded?: Uint8Array
): TerrainQuality {
  return {
    ...measureBands(grid, bands, excluded),
    pitsOutsideOutlets: countPits(grid, bands, outlet),
    ...(channels
      ? measureValleys(grid, bands, channels.mask)
      : { scoredRiverPixels: 0, riverInValley: null }),
  };
}
