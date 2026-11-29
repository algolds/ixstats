/** @jest-environment node */
/**
 * The crease-free band base field: the chamfer ramp of `heightsFromBands` with its medial creases solved away, and
 * the limits a band puts on a pixel.
 */
import { heightsFromBands } from "~/lib/worldgen/relief";
import type { BandLimits } from "~/lib/worldgen/relief";
import { bandBaseField, bandLimitsAt } from "~/lib/worldgen/terrain/band-field";

const W = 512;
const H = 256;
const ZONES = [
  { min: 0, max: 200 },
  { min: 200, max: 1000 },
];

/** Fill a rectangle (x0..x1 and y0..y1 inclusive, x wrapping) of `zoneGrid` with `level`. */
function fill(
  zoneGrid: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  level: number
): void {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) zoneGrid[y * W + ((x + W) % W)] = level;
  }
}

/** A strip continent: band 1 (0-200) outside, band 2 (200-1000) inside. */
function stripBands(): BandLimits {
  const zoneGrid = new Uint8Array(W * H);
  fill(zoneGrid, 100, 80, 400, 180, 1);
  fill(zoneGrid, 150, 110, 350, 149, 2);
  return { zoneGrid, zones: ZONES };
}

/** The largest |second difference| of column `x` over rows `y0`..`y1`. */
function maxSecondDifference(metres: Float32Array, x: number, y0: number, y1: number): number {
  let worst = 0;
  for (let y = y0; y <= y1; y++) {
    const d = metres[(y - 1) * W + x]! - 2 * metres[y * W + x]! + metres[(y + 1) * W + x]!;
    worst = Math.max(worst, Math.abs(d));
  }
  return worst;
}

describe("bandBaseField", () => {
  it("keeps every land pixel in its band", () => {
    const bands = stripBands();
    const grid = bandBaseField(bands, W);
    expect(grid.width).toBe(W);
    expect(grid.height).toBe(H);
    for (let i = 0; i < bands.zoneGrid.length; i++) {
      const limits = bandLimitsAt(bands, i);
      const m = grid.metres[i]!;
      if (limits === null) expect(m).toBe(0);
      else {
        expect(m).toBeGreaterThanOrEqual(Math.max(1, limits.floor));
        expect(m).toBeLessThanOrEqual(limits.ceiling);
      }
    }
  });

  it("removes the ramp's medial crease", () => {
    const bands = stripBands();
    const ramp = heightsFromBands(bands.zoneGrid, W, H, [...bands.zones]);
    const field = bandBaseField(bands, W);
    const rampCrease = maxSecondDifference(ramp.metres, 250, 112, 147);
    const fieldCrease = maxSecondDifference(field.metres, 250, 112, 147);
    expect(rampCrease).toBeGreaterThan(20);
    expect(fieldCrease).toBeLessThanOrEqual(0.5 * rampCrease);
  });

  it("still rises from the lower band's edge to the inner band's middle", () => {
    const field = bandBaseField(stripBands(), W);
    expect(field.metres[131 * W + 250]!).toBeGreaterThan(field.metres[115 * W + 250]!);
    expect(field.metres[115 * W + 250]!).toBeGreaterThan(field.metres[100 * W + 250]!);
  });

  it("wraps across the antimeridian", () => {
    // An asymmetric two-band block, once straddling x = 0 and once shifted half the world away from the seam: the
    // field is the same shape either way only if x wraps. A seam treated as an edge changes the first one.
    const shape = (offset: number): BandLimits => {
      const zoneGrid = new Uint8Array(W * H);
      fill(zoneGrid, offset - 60, 80, offset + 30, 180, 1);
      fill(zoneGrid, offset - 30, 110, offset, 149, 2);
      return { zoneGrid, zones: ZONES };
    };
    const atSeam = bandBaseField(shape(0), W).metres;
    const away = bandBaseField(shape(W / 2), W).metres;
    let worst = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        worst = Math.max(worst, Math.abs(atSeam[y * W + x]! - away[y * W + ((x + W / 2) % W)]!));
      }
    }
    expect(worst).toBeLessThan(0.01);
    expect(atSeam[130 * W + W - 15]!).toBeGreaterThan(200);
  });
});

describe("bandLimitsAt", () => {
  it("returns null limits for sea and the top zone for levels above the zone count", () => {
    const zoneGrid = new Uint8Array([0, 1, 2, 7]);
    const bands: BandLimits = { zoneGrid, zones: ZONES };
    expect(bandLimitsAt(bands, 0)).toBeNull();
    expect(bandLimitsAt(bands, 1)).toEqual({ floor: 0, ceiling: 200 });
    expect(bandLimitsAt(bands, 2)).toEqual({ floor: 200, ceiling: 1000 });
    expect(bandLimitsAt(bands, 3)).toEqual({ floor: 200, ceiling: 1000 });
  });
});
