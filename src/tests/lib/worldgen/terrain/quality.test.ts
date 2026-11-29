/** @jest-environment node */
/**
 * Terrain quality metrics: band match, pits outside outlets, and river-in-valley.
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import type { Channels } from "~/lib/worldgen/terrain/channels";
import { measureTerrain } from "~/lib/worldgen/terrain/quality";

const W = 32;
const H = 16;
const ZONES = [
  { min: 0, max: 100 },
  { min: 100, max: 300 },
];

/** A land world of the first band, with a sea column at x = 0, and a grid of `height` metres everywhere on land. */
function world(height: number): { bands: BandLimits; grid: HeightGrid; outlet: Uint8Array } {
  const zoneGrid = new Uint8Array(W * H).fill(1);
  const metres = new Float32Array(W * H).fill(height);
  for (let y = 0; y < H; y++) {
    zoneGrid[y * W] = 0;
    metres[y * W] = 0;
  }
  return {
    bands: { zoneGrid, zones: ZONES },
    grid: { width: W, height: H, metres },
    outlet: new Uint8Array(W * H),
  };
}

/** A grid sloping up from the sea column, so that no land pixel is a pit. */
function slope(): { bands: BandLimits; grid: HeightGrid; outlet: Uint8Array } {
  const w = world(0);
  // The far side of the world drains back to the sea column across the antimeridian.
  for (let y = 0; y < H; y++) {
    for (let x = 1; x < W; x++) w.grid.metres[y * W + x] = x <= 16 ? x : 32 - x;
  }
  return w;
}

describe("measureTerrain", () => {
  it("reports bandMatch 1 for a grid inside its bands and the right share when some pixels are out", () => {
    const { bands, grid, outlet } = slope();
    const inside = measureTerrain(grid, bands, outlet, null);
    expect(inside.bandMatch).toBe(1);
    expect(inside.landPixels).toBe((W - 1) * H);
    expect(inside.riverInValley).toBeNull();

    for (let x = 1; x <= 4; x++) grid.metres[5 * W + x] = 150;
    grid.metres[6 * W + 8] = 100.4; // within the 0.5 m tolerance of the ceiling
    grid.metres[6 * W + 9] = 100.6; // beyond it
    const out = measureTerrain(grid, bands, outlet, null);
    expect(out.bandMatch).toBeCloseTo(1 - 5 / ((W - 1) * H), 10);
  });

  it("reports how far land stands above its ceiling and how many pixels do, tolerance included", () => {
    const { bands, grid, outlet } = slope();
    expect(measureTerrain(grid, bands, outlet, null)).toMatchObject({
      pixelsAboveCeiling: 0,
      maxCeilingOvershoot: 0,
    });
    grid.metres[6 * W + 8] = 100.4; // inside the tolerance, still above the ceiling
    grid.metres[6 * W + 9] = 100.6;
    grid.metres[7 * W + 9] = 130;
    const excluded = new Uint8Array(W * H);
    excluded[7 * W + 9] = 1; // a listed conflict is not scored
    const q = measureTerrain(grid, bands, outlet, null, excluded);
    expect(q.pixelsAboveCeiling).toBe(2);
    expect(q.maxCeilingOvershoot).toBeCloseTo(0.6, 4);
  });

  it("counts a single pit and ignores outlets", () => {
    const { bands, grid, outlet } = slope();
    grid.metres[8 * W + 10] = 1; // a hole in the slope, 1 m
    for (const i of [7 * W + 10, 9 * W + 10, 8 * W + 9, 8 * W + 11]) grid.metres[i] = 10;
    for (const i of [7 * W + 9, 7 * W + 11, 9 * W + 9, 9 * W + 11]) grid.metres[i] = 10;
    expect(measureTerrain(grid, bands, outlet, null).pitsOutsideOutlets).toBe(1);
    outlet[8 * W + 10] = 1;
    expect(measureTerrain(grid, bands, outlet, null).pitsOutsideOutlets).toBe(0);
  });

  it("scores a river along a valley floor near 1 and along a ridge near 0", () => {
    const { bands, grid, outlet } = world(50);
    const valley = new Uint8Array(W * H);
    const ridge = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 1; x < W; x++) {
        grid.metres[y * W + x] = 50 + Math.abs(x - 10) * 2;
      }
    }
    for (let y = 6; y <= 9; y++) valley[y * W + 10] = 1;
    // A ridge at x = 24, running north to south.
    for (let y = 0; y < H; y++) {
      for (let x = 21; x <= 27; x++) grid.metres[y * W + x] = 90 - Math.abs(x - 24) * 4;
    }
    for (let y = 6; y <= 9; y++) ridge[y * W + 24] = 1;
    const channels = (mask: Uint8Array): Channels => ({
      mask,
      order: [],
      flat: new Uint8Array(mask.length),
      conflicts: [],
    });
    expect(
      measureTerrain(grid, bands, outlet, channels(valley)).riverInValley
    ).toBeGreaterThanOrEqual(0.99);
    expect(measureTerrain(grid, bands, outlet, channels(ridge)).riverInValley).toBeLessThanOrEqual(
      0.01
    );
  });

  it("ignores excluded pixels in bandMatch", () => {
    const { bands, grid, outlet } = slope();
    const excluded = new Uint8Array(W * H);
    for (let x = 1; x <= 4; x++) {
      grid.metres[5 * W + x] = 150;
      excluded[5 * W + x] = 1;
    }
    expect(measureTerrain(grid, bands, outlet, null, excluded).bandMatch).toBe(1);
    expect(measureTerrain(grid, bands, outlet, null).bandMatch).toBeLessThan(1);
  });

  it("compares a river pixel with the ring at exactly distance 3, land only, and skips a pixel with no land there", () => {
    const { bands, grid, outlet } = world(50);
    const mask = new Uint8Array(W * H);
    const channels: Channels = {
      mask,
      order: [],
      flat: new Uint8Array(mask.length),
      conflicts: [],
    };
    mask[8 * W + 10] = 1;
    // Pixels nearer than 3 are high, the ring is level with the river: not lower than the ring mean.
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) grid.metres[(8 + dy) * W + 10 + dx] = 80;
    }
    grid.metres[8 * W + 10] = 50;
    expect(measureTerrain(grid, bands, outlet, channels).riverInValley).toBe(0);
    // With the whole ring sea, the pixel is skipped and nothing is left to score (1); then one land pixel in the ring decides.
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) === 3) bands.zoneGrid[(8 + dy) * W + 10 + dx] = 0;
      }
    }
    const unscored = measureTerrain(grid, bands, outlet, channels);
    expect(unscored.riverInValley).toBeNull();
    expect(unscored.scoredRiverPixels).toBe(0);
    bands.zoneGrid[5 * W + 10] = 1;
    grid.metres[5 * W + 10] = 60;
    const scored = measureTerrain(grid, bands, outlet, channels);
    expect(scored.riverInValley).toBe(1);
    expect(scored.scoredRiverPixels).toBe(1);
    grid.metres[5 * W + 10] = 40;
    expect(measureTerrain(grid, bands, outlet, channels).riverInValley).toBe(0);
  });

  it("reports no scored pixels when every land pixel is excluded or the mask is empty", () => {
    const { bands, grid, outlet } = slope();
    const excluded = new Uint8Array(W * H).fill(1);
    const all = measureTerrain(grid, bands, outlet, null, excluded);
    expect(all.landPixels).toBe((W - 1) * H);
    expect(all.scoredLandPixels).toBe(0);
    const empty: Channels = {
      mask: new Uint8Array(W * H),
      order: [],
      flat: new Uint8Array(W * H),
      conflicts: [],
    };
    const none = measureTerrain(grid, bands, outlet, empty);
    expect(none.riverInValley).toBeNull();
    expect(none.scoredRiverPixels).toBe(0);
    expect(none.scoredLandPixels).toBe((W - 1) * H);
  });

  it("counts every pixel of a flat of equal heights as a pit", () => {
    const { bands, grid, outlet } = world(50);
    // A field rising eastward from the sea column drains everywhere, except a 4x4 plateau sunk into it.
    for (let y = 0; y < H; y++) for (let x = 1; x < W; x++) grid.metres[y * W + x] = 60 + x;
    expect(measureTerrain(grid, bands, outlet, null).pitsOutsideOutlets).toBe(0);
    for (let y = 6; y <= 9; y++) for (let x = 6; x <= 9; x++) grid.metres[y * W + x] = 50;
    expect(measureTerrain(grid, bands, outlet, null).pitsOutsideOutlets).toBe(16);
  });

  it("clips the ring at the pole and wraps it across the seam", () => {
    const { bands, grid, outlet } = world(50);
    const mask = new Uint8Array(W * H);
    const channels: Channels = {
      mask,
      order: [],
      flat: new Uint8Array(mask.length),
      conflicts: [],
    };
    // The river pixel (1, 0) has no rows above it. Its ring is 12 land pixels: (4, 0..2) and (30, 0..2) at dx = +-3
    // (x = -2 wraps to 30), and row 3 from x = 30 to 4 (column 0 is sea). The wrapped column 30 is high, so a ring that
    // missed the wrap would average 50 and one that crossed the pole would take in extra low pixels.
    mask[1] = 1;
    grid.metres[1] = 90;
    for (let y = 0; y <= 3; y++) grid.metres[y * W + 30] = 200;
    const result = measureTerrain(grid, bands, outlet, channels);
    expect(result.scoredRiverPixels).toBe(1);
    expect(result.riverInValley).toBe(1);
  });
});
