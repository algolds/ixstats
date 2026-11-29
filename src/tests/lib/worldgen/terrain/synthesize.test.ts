/** @jest-environment node */
/**
 * The coarse-to-fine driver on a synthetic world (see `synthetic-world.ts`): two continents, a lake, a river to the sea,
 * a river drawn uphill across the bands and an enclosed lowland. Acceptance bars of the terrain-synthesis spec.
 */
import {
  synthesizeTerrain,
  type SynthesisInput,
  type SynthesisResult,
} from "~/lib/worldgen/terrain";
import { LAKE, POND, RIVERS, bandsAt, centreOf, degrees, lakes } from "./synthetic-world";

const COARSE = 256;
const FINE = 512;

const INPUT: SynthesisInput = { bandsAt, rivers: RIVERS, lakes, seed: 7 };
const OPTS = { coarseWidth: COARSE, fineWidth: FINE, coarseIterations: 20, fineIterations: 4 };

/** Basins whose outlet pixel lies within `place`. */
function basinsAt(
  basins: SynthesisResult["basins"],
  place: { lng: number; lat: number; radius: number }
): SynthesisResult["basins"] {
  return basins.filter(({ pixel }) => degrees(centreOf(pixel, FINE), place) < place.radius);
}

describe("synthesizeTerrain", () => {
  let result: SynthesisResult;
  beforeAll(() => {
    result = synthesizeTerrain(INPUT, OPTS);
  });

  it("meets the acceptance bars: bandMatch >= 0.995, no pits outside outlets, riverInValley >= 0.8", () => {
    const { quality } = result;
    expect(result.grid.width).toBe(FINE);
    expect(result.grid.height).toBe(FINE / 2);
    expect(quality.scoredLandPixels).toBeGreaterThan(0);
    expect(quality.bandMatch).toBeGreaterThanOrEqual(0.995);
    expect(quality.pitsOutsideOutlets).toBe(0);
    expect(quality.scoredRiverPixels).toBeGreaterThan(0);
    expect(quality.riverInValley).not.toBeNull();
    expect(quality.riverInValley!).toBeGreaterThanOrEqual(0.8);
  });

  it("keeps the sea at 0 and land at 1 m or more", () => {
    const { zoneGrid } = bandsAt(FINE);
    let violations = 0;
    for (let i = 0; i < result.grid.metres.length; i++) {
      const m = result.grid.metres[i]!;
      if (zoneGrid[i] === 0 ? m !== 0 : m < 1) violations++;
    }
    expect(violations).toBe(0);
  });

  it("lists the uphill river as a conflict and the enclosed lowland as the only basin", () => {
    expect(result.conflicts.length).toBeGreaterThan(0);
    expect(
      result.conflicts.every((c) => c.riverId === "uphill" && c.reason === "uphill_band")
    ).toBe(true);
    expect(result.basins).toHaveLength(1);
    const inPond = basinsAt(result.basins, POND);
    expect(inPond).toHaveLength(1);
    expect(inPond[0]!.pixels).toBeGreaterThan(1);
  });

  it("drains into the lake instead of listing it as a basin, and would list it without lakes", () => {
    expect(basinsAt(result.basins, LAKE)).toHaveLength(0);
    expect(result.quality.pitsOutsideOutlets).toBe(0);
    const dry = synthesizeTerrain({ ...INPUT, lakes: (w) => new Uint8Array((w * w) / 2) }, OPTS);
    expect(basinsAt(dry.basins, LAKE)).toHaveLength(1);
  });

  it("reports a time for every stage and its progress", () => {
    const stages: string[] = [];
    const again = synthesizeTerrain(INPUT, {
      ...OPTS,
      coarseIterations: 2,
      fineIterations: 1,
      onProgress: (stage) => stages.push(stage),
    });
    for (const key of ["coarse", "fine", "finish"])
      expect(again.timings[key]).toBeGreaterThanOrEqual(0);
    expect(stages).toEqual(["coarse", "fine", "finish", "finish"]);
  });

  it("is deterministic for a seed", () => {
    const again = synthesizeTerrain(INPUT, OPTS);
    expect(again.grid.metres).toEqual(result.grid.metres);
    expect(again.basins).toEqual(result.basins);
    expect(again.conflicts).toEqual(result.conflicts);
  });
});
