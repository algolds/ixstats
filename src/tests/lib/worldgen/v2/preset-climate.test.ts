/**
 * The Ixnay and Eurth presets against the realms they are named after: the climate mix of the worlds they make, as
 * `measureWorld` reads it from the finished layers, is close to the mix of the realm's own stored map. One world varies
 * too much to tell, so it is the mean of six.
 */

import { measureWorld, TREWARTHA_GROUPS, type TrewarthaGroup } from "~/lib/worldgen/measure-world";
import { WORLD_PRESETS } from "~/lib/worldgen/v2/config";
import { generateWorld } from "~/lib/worldgen/v2/index";

const SEEDS = [17, 34, 51, 68, 85, 102];
/**
 * Fewer cells than the default 100,000, to run faster. Measured on 2026-12-24 the limits below are met from 20,000 to
 * 100,000 cells; at 60,000 with the most to spare (Ixnay 14.3, Eurth 42.9).
 */
const CELLS = 60_000;

/** Percent of the classified land in each group, measured on the stored realms on 2026-12-24. */
const STORED: Record<"ixnay" | "eurth", Record<TrewarthaGroup, number>> = {
  ixnay: { A: 25.3, B: 18.8, C: 30.1, D: 21.0, E: 2.0, F: 0.2, H: 2.7 },
  eurth: { A: 25.2, B: 17.2, C: 13.7, D: 30.7, E: 12.9, F: 0.3, H: 0.0 },
};

/** Sum over the groups of the gap between the preset's mean mix and the realm's, in points. */
function distance(preset: keyof typeof STORED): number {
  const mixes = SEEDS.map((seed) => {
    const world = generateWorld({ ...WORLD_PRESETS[preset], seed, cellCount: CELLS });
    return measureWorld(world.layers).climate;
  });
  return TREWARTHA_GROUPS.reduce((total, group) => {
    const mean = mixes.reduce((sum, mix) => sum + 100 * mix[group], 0) / SEEDS.length;
    return total + Math.abs(mean - STORED[preset][group]);
  }, 0);
}

describe("the presets' climate mix", () => {
  // What the presets scored with the yearly climate model before the monthly one
  it("is no further from Ixnay than it was", () => {
    expect(distance("ixnay")).toBeLessThanOrEqual(30.1);
  });

  it("is no further from Eurth than it was", () => {
    expect(distance("eurth")).toBeLessThanOrEqual(53.5);
  });
});
