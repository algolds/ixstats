/** @jest-environment node */
/**
 * The coarse-to-fine driver on a synthetic world (see `synthetic-world.ts`): two continents, a lake, a river to the sea,
 * a river drawn uphill across the bands and an enclosed lowland. Acceptance bars of the terrain-synthesis spec.
 */
import { synthesizeTerrain, type SynthesisInput } from "~/lib/worldgen/terrain";
import { POND, RIVERS, bandsAt, centreOf, degrees, lakes } from "./synthetic-world";

const COARSE = 256;
const FINE = 512;

const INPUT: SynthesisInput = { bandsAt, rivers: RIVERS, lakes, seed: 7 };
const OPTS = { coarseWidth: COARSE, fineWidth: FINE, coarseIterations: 20, fineIterations: 4 };

describe("synthesizeTerrain", () => {
  const result = synthesizeTerrain(INPUT, OPTS);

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
    const bands = bandsAt(FINE);
    for (let i = 0; i < result.grid.metres.length; i++) {
      if (bands.zoneGrid[i] === 0) expect(result.grid.metres[i]).toBe(0);
      else expect(result.grid.metres[i]).toBeGreaterThanOrEqual(1);
    }
  });

  it("lists the uphill river as a conflict and the enclosed lowland as a basin", () => {
    expect(result.conflicts.length).toBeGreaterThan(0);
    expect(
      result.conflicts.every((c) => c.riverId === "uphill" && c.reason === "uphill_band")
    ).toBe(true);
    const inPond = result.basins.filter(
      ({ pixel }) => degrees(centreOf(pixel, FINE), POND) < POND.radius
    );
    expect(inPond).toHaveLength(1);
    expect(inPond[0]!.pixels).toBeGreaterThan(1);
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
