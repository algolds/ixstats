/** @jest-environment node */
/**
 * Spherical detail inside band headroom: relief evaluated on the unit sphere (so no tile repeats and the
 * antimeridian is no seam) that never moves a pixel out of its altitude band.
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { kmPerDegree } from "~/lib/maps/planet";
import { bandBaseField, bandLimitsAt } from "~/lib/worldgen/terrain/band-field";
import {
  addSphereDetail,
  detailNoiseConfig,
  octaveFrequencies,
} from "~/lib/worldgen/terrain/sphere-detail";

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
    // One band over the whole land, so the wrap pair differs only through the detail: it must be an ordinary step.
    const zoneGrid = new Uint8Array(W * H).fill(1);
    for (let i = 0; i < 30 * W; i++) zoneGrid[i] = 0;
    const bands: BandLimits = { zoneGrid, zones: [{ min: 0, max: 10_000 }] };
    const grid: HeightGrid = { width: W, height: H, metres: new Float32Array(W * H) };
    for (let i = 30 * W; i < W * H; i++) grid.metres[i] = 5000;
    addSphereDetail(grid, bands, { seed: 7, minWavelengthKm: 3000, maxWavelengthKm: 3000 });
    const { metres } = grid;
    const interior: number[] = [];
    for (let y = 40; y < H - 40; y++) {
      for (let x = 0; x < W - 1; x++) {
        interior.push(Math.abs(metres[y * W + x + 1]! - metres[y * W + x]!));
      }
    }
    interior.sort((p, q) => p - q);
    const p99 = interior[Math.floor(interior.length * 0.99)]!;
    let rows = 0;
    let steeper = 0;
    for (let y = 40; y < H - 40; y++) {
      rows++;
      if (Math.abs(metres[y * W]! - metres[y * W + W - 1]!) > p99) steeper++;
    }
    // A seam would make the wrap pair an arbitrary pair of heights (most rows far above p99); allow 5% by chance.
    expect(steeper / rows).toBeLessThanOrEqual(0.05);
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

  describe("wavelength", () => {
    // One band 0..10000 m on a 1024 px grid, every pixel at its middle: the amplitude is the full 0.35 of the span.
    const w = 1024;
    const h = 512;
    const pixelKm = CIRCUMFERENCE_KM / w;
    const bands: BandLimits = {
      zoneGrid: new Uint8Array(w * h).fill(1),
      zones: [{ min: 0, max: 10_000 }],
    };

    /** The detail over the equatorial rows: mean period (km) between zero crossings, and the p99 step as a span share. */
    function measure(seed: number, minKm: number, maxKm: number) {
      const grid: HeightGrid = { width: w, height: h, metres: new Float32Array(w * h).fill(5000) };
      addSphereDetail(grid, bands, { seed, minWavelengthKm: minKm, maxWavelengthKm: maxKm });
      let crossings = 0;
      let rows = 0;
      const steps: number[] = [];
      for (let y = 240; y < 272; y++, rows++) {
        for (let x = 0; x < w; x++) {
          const a = grid.metres[y * w + x]! - 5000;
          const b = grid.metres[y * w + ((x + 1) % w)]! - 5000;
          if (a * b < 0) crossings++;
          steps.push(Math.abs(b - a) / 10_000);
        }
      }
      steps.sort((p, q) => p - q);
      return {
        periodKm: (2 * rows * CIRCUMFERENCE_KM) / crossings,
        p99: steps[Math.floor(steps.length * 0.99)]!,
      };
    }

    /** The steepest step in span shares: 0.35 x 2 x three crossed sines (slope sqrt(3) per phase rate 2π·pixel/λ). */
    const analytic = (wavelengthKm: number) =>
      0.35 * 2 * Math.sqrt(3) * ((2 * Math.PI * pixelKm) / wavelengthKm);

    it.each([1000, 2000, 4000])("a single %i km octave has that wavelength", (lambda) => {
      for (const seed of [3, 11]) {
        const { periodKm, p99 } = measure(seed, lambda, lambda);
        // Three crossed sines beat to a mean period of about 0.7 lambda; twice the frequency would give 0.35.
        expect(periodKm / lambda).toBeGreaterThan(0.55);
        expect(periodKm / lambda).toBeLessThan(0.9);
        expect(p99).toBeGreaterThan(0.3 * analytic(lambda));
        expect(p99).toBeLessThan(0.75 * analytic(lambda));
      }
    });

    it("adds nothing finer than min when it runs several octaves", () => {
      // 4000 down to 1000 km: two octaves (4000 and 1905 km); a third would be finer than 1000 km.
      const { p99 } = measure(3, 1000, 4000);
      expect(p99).toBeLessThan(0.75 * analytic(1000));
      expect(p99).toBeGreaterThan(measure(3, 4000, 4000).p99);
    });
  });

  describe("detailNoiseConfig", () => {
    it.each([
      [1000, 4000],
      [150, 3000],
      [2000, 2000],
    ])("%i to %i km: the config the solver uses has the octave frequencies", (min, max) => {
      const expected = octaveFrequencies(min, max);
      const { frequencies } = detailNoiseConfig(7, min, max);
      expect(frequencies).toHaveLength(expected.length);
      expected.forEach((f, k) => expect(frequencies[k]).toBeCloseTo(f, 9));
    });
  });

  describe("octaveFrequencies", () => {
    it.each([
      [1000, 4000, 2],
      [1000, 1000, 1],
      [1000, 2100, 2],
      [1000, 2099, 1],
      [150, 3000, 5],
      [1000, 500, 1],
    ])("%i to %i km gives %i octaves", (min, max, count) => {
      expect(octaveFrequencies(min, max)).toHaveLength(count);
    });

    it.each([
      [1000, 4000],
      [150, 3000],
      [2000, 2000],
    ])("%i to %i km: coarsest repeats at max, finest no finer than min", (min, max) => {
      const frequencies = octaveFrequencies(min, max);
      expect(CIRCUMFERENCE_KM / frequencies[0]!).toBeCloseTo(max, 6);
      const finest = CIRCUMFERENCE_KM / frequencies[frequencies.length - 1]!;
      expect(finest).toBeGreaterThanOrEqual(min - 1e-6);
      // One more octave would be finer than min, so the finest is within one lacunarity step of it.
      expect(finest).toBeLessThan(min * 2.1 + 1e-6);
    });
  });

  it("rejects a minimum wavelength that is not positive and finite", () => {
    const bands = stripedBands();
    for (const minWavelengthKm of [0, -5, NaN, Infinity]) {
      expect(() =>
        addSphereDetail(midBandGrid(bands), bands, {
          seed: 1,
          minWavelengthKm,
          maxWavelengthKm: 3000,
        })
      ).toThrow(RangeError);
    }
  });
});
