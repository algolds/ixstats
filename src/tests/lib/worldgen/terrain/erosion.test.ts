/** @jest-environment node */
/**
 * Erosion: implicit stream power, thermal pass and band pull, on a cone that has to grow valleys.
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { traceRivers, type Channels } from "~/lib/worldgen/terrain/channels";
import { fillDepressions } from "~/lib/worldgen/terrain/depressions";
import { DEFAULT_EROSION, erode, type ErosionParams } from "~/lib/worldgen/terrain/erosion";
import { buildFlow } from "~/lib/worldgen/terrain/flow";
import { measureTerrain } from "~/lib/worldgen/terrain/quality";

const W = 128;
const H = 64;
const CENTRE_X = 64;
const CENTRE_Y = 32;
const RADIUS = 24;
const ZONES = [
  { min: 0, max: 200 },
  { min: 200, max: 1000 },
  { min: 1000, max: 3000 },
];

/** A deterministic pseudo-random number in [0, 1) for pixel `i`. */
function noise(i: number): number {
  const s = Math.sin(i * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

interface Cone {
  bands: BandLimits;
  grid: HeightGrid;
  outlet: Uint8Array;
}

/** A rippled cone island in a sea, drained by the depression filler, each pixel inside the band its height falls in. */
function cone(): Cone {
  const zoneGrid = new Uint8Array(W * H);
  const metres = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const r = Math.hypot(x - CENTRE_X, y - CENTRE_Y);
      if (r >= RADIUS) continue;
      const i = y * W + x;
      const raw = 2900 * (1 - r / RADIUS) + 20 + noise(i) * 40;
      const level = raw >= 1000 ? 3 : raw >= 200 ? 2 : 1;
      zoneGrid[i] = level;
      const zone = ZONES[level - 1]!;
      metres[i] = Math.min(Math.max(raw, zone.min + 1), zone.max - 1);
    }
  }
  const bands = { zoneGrid, zones: ZONES };
  const grid = { width: W, height: H, metres };
  const outlet = new Uint8Array(W * H);
  fillDepressions(grid, bands, outlet);
  return { bands, grid, outlet };
}

/** Longitude and latitude of the centre of pixel (x, y). */
function centre(x: number, y: number): [number, number] {
  return [-180 + ((x + 0.5) * 360) / W, 90 - ((y + 0.5) * 180) / H];
}

/** A river from near the summit due east to the shore. */
function riverEast(bands: BandLimits): Channels {
  const coordinates = [centre(CENTRE_X + 3, CENTRE_Y), centre(CENTRE_X + RADIUS - 2, CENTRE_Y)];
  return traceRivers([{ id: "east", coordinates }], bands, W);
}

describe("erode", () => {
  it("carves valleys into a cone: riverInValley rises to 0.6 or more after DEFAULT_EROSION", () => {
    const { bands, grid, outlet } = cone();
    const channels = riverEast(bands);
    const before = measureTerrain(grid, bands, outlet, channels);
    erode(grid, bands, outlet, channels, DEFAULT_EROSION);
    const after = measureTerrain(grid, bands, outlet, channels);
    expect(after.scoredRiverPixels).toBeGreaterThan(0);
    expect(after.riverInValley).not.toBeNull();
    expect(after.riverInValley!).toBeGreaterThanOrEqual(0.6);
    expect(after.riverInValley!).toBeGreaterThan(before.riverInValley ?? 0);
  });

  it("keeps band drift under 2% of land pixels before the final clamp", () => {
    const { bands, grid, outlet } = cone();
    erode(grid, bands, outlet, riverEast(bands), DEFAULT_EROSION);
    const after = measureTerrain(grid, bands, outlet, null);
    expect(after.landPixels).toBeGreaterThan(1000);
    expect(after.bandMatch).toBeGreaterThanOrEqual(0.98);
  });

  it("never changes sea or outlet pixels", () => {
    const { bands, grid, outlet } = cone();
    // A lake: a few land pixels at the foot of the cone held as outlets.
    const lake = [CENTRE_Y * W + CENTRE_X - 18, CENTRE_Y * W + CENTRE_X - 17];
    for (const i of lake) outlet[i] = 1;
    const before = Float32Array.from(grid.metres);
    erode(grid, bands, outlet, riverEast(bands), DEFAULT_EROSION);
    for (let i = 0; i < before.length; i++) {
      if (bands.zoneGrid[i] === 0 || outlet[i] === 1) expect(grid.metres[i]).toBe(before[i]);
    }
    expect(lake.some((i) => before[i]! > 0)).toBe(true);
  });

  it("is deterministic", () => {
    const a = cone();
    const b = cone();
    erode(a.grid, a.bands, a.outlet, riverEast(a.bands), DEFAULT_EROSION);
    erode(b.grid, b.bands, b.outlet, riverEast(b.bands), DEFAULT_EROSION);
    expect(Array.from(a.grid.metres)).toEqual(Array.from(b.grid.metres));
  });

  it("works without channels, with a single iteration (full band pull) and with none", () => {
    const params: ErosionParams = { ...DEFAULT_EROSION, iterations: 1 };
    const { bands, grid, outlet } = cone();
    // Push one land pixel far above its ceiling: a single iteration pulls it all the way back.
    const i = CENTRE_Y * W + CENTRE_X + 15;
    const zone = ZONES[bands.zoneGrid[i]! - 1]!;
    grid.metres[i] = zone.max + 500;
    erode(grid, bands, outlet, null, params);
    expect(grid.metres[i]).toBeLessThanOrEqual(zone.max + 0.5);

    const untouched = cone();
    const copy = Float32Array.from(untouched.grid.metres);
    erode(untouched.grid, untouched.bands, untouched.outlet, null, { ...params, iterations: 0 });
    expect(Array.from(untouched.grid.metres)).toEqual(Array.from(copy));
  });

  it("lowers a pixel steeper than maxSlope to its receiver's height plus maxSlope times the distance", () => {
    // A level plain of 1000 m (every flat pixel a sink, so nothing else moves) with one 1500 m spike, far from the sea.
    const w = 32;
    const h = 16;
    const zoneGrid = new Uint8Array(w * h).fill(1);
    const metres = new Float32Array(w * h).fill(1000);
    for (let y = 0; y < h; y++) {
      zoneGrid[y * w] = 0;
      metres[y * w] = 0;
    }
    const spike = 8 * w + 16;
    metres[spike] = 1500;
    const bands = { zoneGrid, zones: [{ min: 0, max: 10000 }] };
    const grid = { width: w, height: h, metres };
    const outlet = new Uint8Array(w * h);
    const flow = buildFlow(grid, outlet);
    const maxSlope = 1e-4; // pixels here are about a thousand kilometres across
    const expected = 1000 + maxSlope * flow.distance[spike]!;
    const params: ErosionParams = { ...DEFAULT_EROSION, iterations: 1, erodibility: 0, maxSlope };
    erode(grid, bands, outlet, null, params);
    expect(flow.receiver[spike]).not.toBe(spike);
    expect(grid.metres[spike]).toBeCloseTo(expected, 2);
    expect(grid.metres[spike]).toBeLessThan(1500);
    // The thermal pass never raises: the plain and a gentler spike stay as they are.
    metres.fill(1000);
    for (let y = 0; y < h; y++) metres[y * w] = 0;
    metres[spike] = 1000.5;
    erode(grid, bands, outlet, null, params);
    expect(grid.metres[spike]).toBe(1000.5);
  });
});
