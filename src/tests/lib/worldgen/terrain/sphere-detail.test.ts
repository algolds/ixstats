/** @jest-environment node */
/**
 * Spherical detail inside band headroom: relief evaluated on the unit sphere (so no tile repeats and the
 * antimeridian is no seam) that never moves a pixel out of its altitude band.
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { kmPerDegree } from "~/lib/maps/planet";
import { bandBaseField, bandLimitsAt } from "~/lib/worldgen/terrain/band-field";
import { addSphereDetail } from "~/lib/worldgen/terrain/sphere-detail";

const W = 512;
const H = 256;
const ZONES = [
  { min: 0, max: 200 },
  { min: 200, max: 1000 },
  { min: 1000, max: 4000 },
];
const CIRCUMFERENCE_KM = kmPerDegree() * 360;

/** Land everywhere but a sea strip, banded 1 / 2 / 3 in vertical stripes so floors differ across the grid. */
function stripedBands(): BandLimits {
  const zoneGrid = new Uint8Array(W * H);
  for (let y = 20; y < H - 20; y++) {
    for (let x = 0; x < W; x++) {
      if (y > 120 && y < 130 && x < 100) continue;
      zoneGrid[y * W + x] = 1 + (Math.floor(x / 64) % 3);
    }
  }
  return { zoneGrid, zones: ZONES };
}

/** A grid with every land pixel at the middle of its band (the most headroom either way). */
function midBandGrid(bands: BandLimits): HeightGrid {
  const metres = new Float32Array(W * H);
  for (let i = 0; i < metres.length; i++) {
    const limits = bandLimitsAt(bands, i);
    if (limits) metres[i] = (limits.floor + limits.ceiling) / 2;
  }
  return { width: W, height: H, metres };
}

const OPTS = { seed: 7, minWavelengthKm: 150, maxWavelengthKm: 3000 };

describe("addSphereDetail", () => {
  it("keeps every land pixel in its band and leaves the sea alone", () => {
    const bands = stripedBands();
    const grid = bandBaseField(bands, W);
    const before = Float32Array.from(grid.metres);
    addSphereDetail(grid, bands, OPTS);
    let moved = 0;
    for (let i = 0; i < before.length; i++) {
      const limits = bandLimitsAt(bands, i);
      const m = grid.metres[i]!;
      if (limits === null) expect(m).toBe(before[i]);
      else {
        expect(m).toBeGreaterThanOrEqual(Math.max(1, limits.floor));
        expect(m).toBeLessThanOrEqual(limits.ceiling);
        if (m !== before[i]) moved++;
      }
    }
    expect(moved).toBeGreaterThan(1000);
  });

  it("is seamless at the antimeridian", () => {
    const bands = stripedBands();
    const grid = midBandGrid(bands);
    addSphereDetail(grid, bands, OPTS);
    const { metres } = grid;
    for (let y = 40; y < H - 40; y += 7) {
      if (bands.zoneGrid[y * W]! === 0 || bands.zoneGrid[y * W + W - 1]! === 0) continue;
      let steepest = 0;
      for (let x = 0; x < W - 1; x++) {
        const a = y * W + x;
        steepest = Math.max(steepest, Math.abs(metres[a + 1]! - metres[a]!));
      }
      // The wrap pair is the same step as any other neighbouring pair (bands equal on both sides here).
      expect(Math.abs(metres[y * W]! - metres[y * W + W - 1]!)).toBeLessThanOrEqual(steepest);
    }
  });

  it("is the same for the same seed and different for another", () => {
    const bands = stripedBands();
    const a = midBandGrid(bands);
    const b = midBandGrid(bands);
    const c = midBandGrid(bands);
    addSphereDetail(a, bands, OPTS);
    addSphereDetail(b, bands, OPTS);
    addSphereDetail(c, bands, { ...OPTS, seed: 8 });
    expect(Array.from(b.metres)).toEqual(Array.from(a.metres));
    expect(Array.from(c.metres)).not.toEqual(Array.from(a.metres));
  });

  it("adds no detail finer than minWavelengthKm", () => {
    // One band 0..10000 m on a 1024 px grid, every pixel at its middle: the amplitude is the full 0.35 of the span.
    const w = 1024;
    const h = 512;
    const bands: BandLimits = {
      zoneGrid: new Uint8Array(w * h).fill(1),
      zones: [{ min: 0, max: 10_000 }],
    };
    /** The largest step between horizontal neighbours near the equator, as a share of the band span. */
    const stepShare = (wavelengthKm: number): number => {
      const grid: HeightGrid = { width: w, height: h, metres: new Float32Array(w * h).fill(5000) };
      addSphereDetail(grid, bands, {
        seed: 3,
        minWavelengthKm: wavelengthKm,
        maxWavelengthKm: wavelengthKm,
      });
      let worst = 0;
      for (let y = 240; y < 272; y++) {
        for (let x = 0; x < w - 1; x++) {
          const i = y * w + x;
          worst = Math.max(worst, Math.abs(grid.metres[i + 1]! - grid.metres[i]!));
        }
      }
      return worst / 10_000;
    };
    const pixelKm = CIRCUMFERENCE_KM / w;
    // The detail is 2 x three crossed sines (steepest slope 2 sqrt(3) x phase rate, 2π·pixel/λ per pixel) bent by a
    // warp that stretches it by under 1.5 here, at 0.35 of the span.
    const bound = (wavelengthKm: number) =>
      0.35 * 2 * Math.sqrt(3) * 1.5 * ((2 * Math.PI * pixelKm) / wavelengthKm);
    const coarse = stepShare(4000);
    const fine = stepShare(1000);
    expect(coarse).toBeLessThanOrEqual(bound(4000));
    expect(fine).toBeLessThanOrEqual(bound(1000));
    // Real wavelengths: four times longer changes about four times more slowly.
    expect(fine).toBeGreaterThan(2.5 * coarse);
  });
});
