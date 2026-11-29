/** @jest-environment node */
/**
 * Priority-flood + epsilon on the sphere grid: every land pixel ends up draining to the sea, a lake or a declared
 * endorheic basin, and a band's ceiling is never exceeded to make it so.
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { CEILING_TOLERANCE, fillDepressions } from "~/lib/worldgen/terrain/depressions";
import { buildFlow, neighbours } from "~/lib/worldgen/terrain/flow";
import { measureTerrain } from "~/lib/worldgen/terrain/quality";

const W = 64;
const H = 32;
/** The sea fills columns 6-11; land wraps round the other way, across the antimeridian. */
const SEA_FROM = 6;
const SEA_TO = 12;
/** Band 1 is low (ceiling 100 m), band 2 is mid, band 3 is high. */
const ZONES = [
  { min: 1, max: 100 },
  { min: 100, max: 500 },
  { min: 500, max: 2000 },
];

interface Scene {
  grid: HeightGrid;
  bands: BandLimits;
  outlet: Uint8Array;
}

/** A world with sea in columns 6-11 and `level(x, y)` bands and `height(x, y)` metres elsewhere. */
function scene(
  zones: BandLimits["zones"],
  level: (x: number, y: number) => number,
  height: (x: number, y: number) => number
): Scene {
  const metres = new Float32Array(W * H);
  const zoneGrid = new Uint8Array(W * H);
  const outlet = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (x >= SEA_FROM && x < SEA_TO) {
        outlet[i] = 1;
        continue;
      }
      zoneGrid[i] = level(x, y);
      metres[i] = height(x, y);
    }
  }
  return { grid: { width: W, height: H, metres }, bands: { zoneGrid, zones }, outlet };
}

/** Follow receivers from `i` to the pixel that is its own receiver. */
function rootOf(receiver: Int32Array, i: number): number {
  let at = i;
  while (receiver[at] !== at) at = receiver[at]!;
  return at;
}

/** Land pixels whose flow does not end at an outlet. */
function stranded({ grid, bands, outlet }: Scene): number[] {
  const { receiver } = buildFlow(grid, outlet);
  const lost: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (bands.zoneGrid[i] !== 0 && outlet[rootOf(receiver, i)] !== 1) lost.push(i);
  }
  return lost;
}

/** Land pixels ending more than the tolerance above their band's ceiling. */
function aboveCeiling({ grid, bands }: Pick<Scene, "grid" | "bands">): number {
  let over = 0;
  for (let i = 0; i < grid.metres.length; i++) {
    const level = bands.zoneGrid[i]!;
    if (
      level !== 0 &&
      grid.metres[i]! >
        bands.zones[Math.min(level, bands.zones.length) - 1]!.max + CEILING_TOLERANCE
    )
      over++;
  }
  return over;
}

/** The shortest way between columns `a` and `b` round the world. */
function circular(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, W - d);
}

/** An enclosed lowland: columns within `halfWidth` of column `cx`, rows 14-18. */
interface Lowland {
  cx: number;
  halfWidth: number;
}
const MIDDLE: Lowland = { cx: 32, halfWidth: 2 };
const ACROSS: Lowland = { cx: 63.5, halfWidth: 1.5 };

function inLowland({ cx, halfWidth }: Lowland, x: number, y: number): boolean {
  return circular(x, cx) <= halfWidth && y >= 14 && y <= 18;
}

/** Chebyshev distance in pixels from (x, y) to the lowland (0 inside it). */
function distanceTo({ cx, halfWidth }: Lowland, x: number, y: number): number {
  return Math.max(Math.max(0, circular(x, cx) - halfWidth), Math.max(0, Math.abs(y - 16) - 2));
}

/**
 * Band 3 falling away from the lowland (1000 m beside it, 4 m lower per pixel), with a band-1 lowland dipping to 5 m
 * in its middle: only the lowland and the ring of pixels beside it drain into it.
 */
function enclosedLowland(lowland: Lowland): Scene {
  const inside = (x: number, y: number) => inLowland(lowland, x, y);
  return scene(
    ZONES,
    (x, y) => (inside(x, y) ? 1 : 3),
    (x, y) =>
      inside(x, y) ? (x === lowland.cx && y === 16 ? 5 : 20) : 1000 - 4 * distanceTo(lowland, x, y)
  );
}

describe("fillDepressions", () => {
  it("fills a small pit so every pixel drains to the sea", () => {
    const s = scene(
      [{ min: 1, max: 5000 }],
      () => 1,
      (x, y) => 100 + ((x + W - SEA_TO) % W) * 10 - (x === 30 && y === 16 ? 80 : 0)
    );
    expect(stranded(s)).not.toHaveLength(0);
    const before = Float32Array.from(s.grid.metres);
    const basins = fillDepressions(s.grid, s.bands, s.outlet);
    expect(basins).toEqual([]);
    expect(stranded(s)).toEqual([]);
    for (let i = 0; i < W * H; i++) expect(s.grid.metres[i]!).toBeGreaterThanOrEqual(before[i]!);
  });

  it("keeps an enclosed band-1 basin inside band 3 as a basin and never lifts it past band 1's ceiling", () => {
    const s = enclosedLowland(MIDDLE);
    const basins = fillDepressions(s.grid, s.bands, s.outlet);
    expect(basins).toHaveLength(1);
    const [basin] = basins;
    expect(inLowland(MIDDLE, basin!.pixel % W, Math.floor(basin!.pixel / W))).toBe(true);
    expect(s.outlet[basin!.pixel]).toBe(1);
    for (let y = 14; y <= 18; y++) {
      for (let x = 30; x <= 34; x++) expect(s.grid.metres[y * W + x]!).toBeLessThanOrEqual(100);
    }
    expect(stranded(s)).toEqual([]);
    const { receiver } = buildFlow(s.grid, s.outlet);
    for (let y = 14; y <= 18; y++) {
      for (let x = 30; x <= 34; x++) expect(rootOf(receiver, y * W + x)).toBe(basin!.pixel);
    }
    expect(aboveCeiling(s)).toBe(0);
    expect(basin!.pixels).toBeGreaterThanOrEqual(25);
    expect(basin!.pixels).toBeLessThanOrEqual(49);
  });

  it("reports the basin's bounding box in degrees from pixel centres", () => {
    const s = enclosedLowland(MIDDLE);
    const [basin] = fillDepressions(s.grid, s.bands, s.outlet);
    const lng = (x: number) => -180 + ((x + 0.5) * 360) / W;
    const lat = (y: number) => 90 - ((y + 0.5) * 180) / H;
    const { west, east, north, south } = basin!.bbox;
    expect(west).toBeLessThanOrEqual(lng(30));
    expect(west).toBeGreaterThanOrEqual(lng(28));
    expect(east).toBeGreaterThanOrEqual(lng(34));
    expect(east).toBeLessThanOrEqual(lng(36));
    expect(north).toBeGreaterThanOrEqual(lat(14));
    expect(north).toBeLessThanOrEqual(lat(12));
    expect(south).toBeLessThanOrEqual(lat(18));
    expect(south).toBeGreaterThanOrEqual(lat(20));
  });

  it("gives a basin across the antimeridian a west edge east of its east edge", () => {
    const s = enclosedLowland(ACROSS);
    const basins = fillDepressions(s.grid, s.bands, s.outlet);
    expect(basins).toHaveLength(1);
    const { bbox, pixels } = basins[0]!;
    expect(pixels).toBeGreaterThanOrEqual(20);
    expect(bbox.west).toBeLessThanOrEqual(-180 + (62.5 * 360) / W);
    expect(bbox.west).toBeGreaterThan(0);
    expect(bbox.east).toBeGreaterThanOrEqual(-180 + (1.5 * 360) / W);
    expect(bbox.east).toBeLessThan(0);
    expect(bbox.west).toBeGreaterThan(bbox.east);
  });

  it("keeps the bowl of an enclosed basin: the outlet is its deepest pixel and the interior is not flattened", () => {
    const bowl = (x: number, y: number) => 20 + 4 * Math.max(Math.abs(x - 32), Math.abs(y - 16));
    const s = scene(
      ZONES,
      (x, y) => (inLowland(MIDDLE, x, y) ? 1 : 3),
      (x, y) => (inLowland(MIDDLE, x, y) ? bowl(x, y) : 1000 - 4 * distanceTo(MIDDLE, x, y))
    );
    const basins = fillDepressions(s.grid, s.bands, s.outlet);
    expect(basins).toHaveLength(1);
    expect(basins[0]!.pixel).toBe(16 * W + 32);
    for (let y = 14; y <= 18; y++) {
      for (let x = 30; x <= 34; x++) expect(s.grid.metres[y * W + x]).toBe(bowl(x, y));
    }
    expect(stranded(s)).toEqual([]);
  });

  it("lets a 5x5 plateau at its band's ceiling on a slope drain without any basin", () => {
    const sea = (x: number) => x >= SEA_FROM && x < SEA_TO;
    const plateau = (x: number, y: number) => x >= 30 && x <= 34 && y >= 14 && y <= 18;
    const toSea = (x: number) => {
      let d = W;
      for (let c = SEA_FROM; c < SEA_TO; c++) d = Math.min(d, circular(x, c));
      return d;
    };
    const s = scene(
      [{ min: 1, max: 100 }],
      () => 1,
      (x, y) => (plateau(x, y) && !sea(x) ? 100 : 40 + toSea(x))
    );
    const basins = fillDepressions(s.grid, s.bands, s.outlet);
    expect(basins).toEqual([]);
    expect(stranded(s)).toEqual([]);
    expect(aboveCeiling(s)).toBe(0);
  });

  it("drains a land mass at exactly its ceiling next to the sea, in time proportional to its size", () => {
    const w = 256;
    const h = 128;
    const metres = new Float32Array(w * h);
    const zoneGrid = new Uint8Array(w * h);
    const outlet = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (i % w < 2 || (i % w) % 64 < 2) outlet[i] = 1;
      else {
        zoneGrid[i] = 1;
        metres[i] = 100;
      }
    }
    const grid = { width: w, height: h, metres };
    const bands = { zoneGrid, zones: [{ min: 1, max: 100 }] };
    const started = performance.now();
    const basins = fillDepressions(grid, bands, outlet);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(basins).toEqual([]);
    const { receiver } = buildFlow(grid, outlet);
    for (let i = 0; i < w * h; i++)
      if (zoneGrid[i] !== 0) expect(outlet[rootOf(receiver, i)]).toBe(1);
    expect(aboveCeiling({ grid, bands })).toBe(0);
  });

  it("throws when there is nothing to drain to", () => {
    const s = scene(
      [{ min: 1, max: 100 }],
      () => 1,
      () => 50
    );
    s.outlet.fill(0);
    s.bands.zoneGrid.fill(1);
    expect(() => fillDepressions(s.grid, s.bands, s.outlet)).toThrow(/sea or outlet/);
  });

  it("treats lake pixels as outlets", () => {
    const s = enclosedLowland(MIDDLE);
    s.outlet[16 * W + 32] = 1;
    const basins = fillDepressions(s.grid, s.bands, s.outlet);
    expect(basins).toEqual([]);
    expect(stranded(s)).toEqual([]);
    expect(s.grid.metres[16 * W + 32]).toBe(5);
  });

  it("gives flats a drainage gradient of epsilon", () => {
    const s = scene(
      [{ min: 1, max: 5000 }],
      () => 1,
      () => 200
    );
    fillDepressions(s.grid, s.bands, s.outlet, 0.01);
    const out = new Int32Array(8);
    for (let i = 0; i < W * H; i++) {
      if (s.bands.zoneGrid[i] === 0) continue;
      neighbours(i, W, H, out);
      let drop = 0;
      for (const n of out) drop = Math.max(drop, s.grid.metres[i]! - s.grid.metres[n]!);
      expect(drop).toBeGreaterThan(0.009);
    }
    expect(stranded(s)).toEqual([]);
  });

  it("keeps a flat at 8000 m strictly draining despite the float32 store", () => {
    const s = scene(
      [{ min: 1, max: 9000 }],
      () => 1,
      () => 8000
    );
    fillDepressions(s.grid, s.bands, s.outlet);
    expect(stranded(s)).toEqual([]);
    const out = new Int32Array(8);
    for (let i = 0; i < W * H; i++) {
      if (s.bands.zoneGrid[i] === 0) continue;
      neighbours(i, W, H, out);
      expect(Math.min(...Array.from(out, (n) => s.grid.metres[n]!))).toBeLessThan(
        s.grid.metres[i]!
      );
    }
  });

  it("leaves a pixel already above its neighbour's lift, and above its own ceiling, where it is", () => {
    const s = scene(
      ZONES,
      () => 1,
      (x) => (x === 20 ? 300 : 50 + x)
    );
    fillDepressions(s.grid, s.bands, s.outlet);
    expect(s.grid.metres[16 * W + 20]).toBe(300);
  });

  it("settles the pixel a lowland's outlet was chosen over: a low band pit reachable only through a higher pixel", () => {
    // Sea in columns 0-1, band 4 (700-900 m) elsewhere. A band-1 pocket (5,3) next to a band-3 ridge (6-7,3) that
    // cannot be lifted to, and a band-1 patch (8-10, 2-4) whose deepest pixel (9,3) is the lowland's outlet: the
    // pocket is a candidate popped first, a different pixel becomes the outlet, and the drain cannot reach the pocket.
    const w = 16;
    const h = 8;
    const zones = [
      { min: 0, max: 100 },
      { min: 100, max: 200 },
      { min: 400, max: 600 },
      { min: 700, max: 900 },
    ];
    const zoneGrid = new Uint8Array(w * h).fill(4);
    const metres = new Float32Array(w * h).fill(800);
    const outlet = new Uint8Array(w * h);
    const set = (x: number, y: number, level: number, m: number) => {
      zoneGrid[y * w + x] = level;
      metres[y * w + x] = m;
    };
    for (let y = 0; y < h; y++) {
      for (const x of [0, 1]) {
        set(x, y, 0, 0);
        outlet[y * w + x] = 1;
      }
    }
    set(5, 3, 1, 90);
    set(6, 3, 3, 500);
    set(7, 3, 3, 500);
    for (let y = 2; y <= 4; y++) {
      for (let x = 8; x <= 10; x++) set(x, y, 1, 95);
    }
    set(9, 3, 1, 10);
    const grid = { width: w, height: h, metres };
    const bands = { zoneGrid, zones };
    const basins = fillDepressions(grid, bands, outlet);
    expect(measureTerrain(grid, bands, outlet, null).pitsOutsideOutlets).toBe(0);
    const { receiver } = buildFlow(grid, outlet);
    const listed = new Set(basins.map((b) => b.pixel));
    for (let i = 0; i < w * h; i++) {
      if (zoneGrid[i] === 0) continue;
      let at = i;
      while (receiver[at] !== at) at = receiver[at]!;
      expect(outlet[at] === 1 || listed.has(at)).toBe(true);
    }
  });
});
