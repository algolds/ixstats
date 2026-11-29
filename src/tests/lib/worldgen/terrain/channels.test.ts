/** @jest-environment node */
/**
 * River channels: drawn rivers rasterized, oriented to the sea, listed as conflicts where drawn uphill across bands,
 * and carved as monotone channels that never leave their band.
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import {
  BLIP_KM,
  carveChannels,
  ringCentreline,
  traceRivers,
  type RiverLine,
} from "~/lib/worldgen/terrain/channels";
import { IXNAY_RING } from "./ixnay-ring-fixture";

const W = 128;
const H = 64;
const ZONES = [
  { min: 0, max: 200 },
  { min: 200, max: 600 },
  { min: 600, max: 1200 },
  { min: 1200, max: 2400 },
];

/** Longitude of the centre of column `x`. */
function lngOf(x: number): number {
  return -180 + ((x + 0.5) * 360) / W;
}

/** Latitude of the centre of row `y`. */
function latOf(y: number): number {
  return 90 - ((y + 0.5) * 180) / H;
}

/** A river line through the pixel centres `(x, y)`. */
function line(id: string, ...pixels: Array<[number, number]>): RiverLine {
  return { id, coordinates: pixels.map(([x, y]) => [lngOf(x), latOf(y)]) };
}

/** Fill columns `x0..x1` (x wrapping) of every row in `y0..y1` with `level`. */
function fill(zoneGrid: Uint8Array, x0: number, x1: number, y0: number, y1: number, level: number) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) zoneGrid[y * W + ((x + W) % W)] = level;
  }
}

/** Bands from `zoneGrid`. */
function bandsOf(zoneGrid: Uint8Array): BandLimits {
  return { zoneGrid, zones: ZONES };
}

/** A grid with every land pixel at the middle of its band. */
function midGrid(bands: BandLimits): HeightGrid {
  const metres = new Float32Array(W * H);
  for (let i = 0; i < metres.length; i++) {
    const level = Math.min(bands.zoneGrid[i]!, ZONES.length);
    if (level > 0) metres[i] = (ZONES[level - 1]!.min + ZONES[level - 1]!.max) / 2;
  }
  return { width: W, height: H, metres };
}

describe("traceRivers", () => {
  it("lists a river drawn uphill from band 2 into band 4 as a conflict and keeps bands intact", () => {
    // Band 2 on x 10..29, band 4 on x 30..49, sea beyond.
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 10, 29, 10, 30, 2);
    fill(zoneGrid, 30, 49, 10, 30, 4);
    const bands = bandsOf(zoneGrid);
    const channels = traceRivers([line("r1", [15, 20], [60, 20])], bands, W);

    expect(channels.conflicts).toHaveLength(1);
    const conflict = channels.conflicts[0]!;
    expect(conflict.riverId).toBe("r1");
    expect(conflict.reason).toBe("uphill_band");
    expect(conflict.segment).toHaveLength(20);
    expect(conflict.segment[0]).toEqual([lngOf(30), latOf(20)]);
    expect(conflict.segment[19]).toEqual([lngOf(49), latOf(20)]);

    for (let x = 30; x <= 49; x++) expect(channels.mask[20 * W + x]).toBe(0);
    for (let x = 15; x <= 29; x++) expect(channels.mask[20 * W + x]).toBe(1);
    // Sea is never part of a channel.
    for (let x = 50; x <= 60; x++) expect(channels.mask[20 * W + x]).toBe(0);

    // Carving leaves every pixel inside its band and the conflict segment untouched.
    const grid = midGrid(bands);
    const before = grid.metres.slice();
    carveChannels(grid, bands, channels);
    for (let i = 0; i < grid.metres.length; i++) {
      const level = Math.min(zoneGrid[i]!, ZONES.length);
      if (level === 0) {
        expect(grid.metres[i]).toBe(0);
        continue;
      }
      expect(grid.metres[i]).toBeGreaterThanOrEqual(Math.max(ZONES[level - 1]!.min, 1));
      expect(grid.metres[i]).toBeLessThanOrEqual(ZONES[level - 1]!.max);
      if (channels.mask[i] === 0) expect(grid.metres[i]).toBe(before[i]);
    }
  });

  it("orients a river so it ends at the sea", () => {
    // Land on x 20..60 stepping down to the sea at the east end; the river is drawn from the sea inland.
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 20, 39, 10, 30, 3);
    fill(zoneGrid, 40, 59, 10, 30, 2);
    fill(zoneGrid, 60, 69, 10, 30, 1);
    const bands = bandsOf(zoneGrid);
    const channels = traceRivers([line("r1", [75, 20], [25, 20])], bands, W);

    expect(channels.conflicts).toHaveLength(0);
    const order = channels.order[0]!;
    expect(order[0]).toBe(20 * W + 25);
    expect(order[order.length - 1]).toBe(20 * W + 69);
    expect(order).toHaveLength(45);
    for (let k = 1; k < order.length; k++) expect(order[k]).toBe(order[k - 1]! + 1);
  });

  it("keeps the drawn direction when both ends have the same band level", () => {
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 20, 60, 10, 30, 2);
    const channels = traceRivers([line("r1", [50, 20], [30, 20])], bandsOf(zoneGrid), W);
    expect(channels.order[0]![0]).toBe(20 * W + 50);
    expect(channels.order[0]!.at(-1)).toBe(20 * W + 30);
  });

  it("splits a river crossing ±180° without a stray line across the map", () => {
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, W - 10, W + 9, 10, 30, 2); // x wraps: W-10..W-1 and 0..9
    const bands = bandsOf(zoneGrid);
    const channels = traceRivers([line("r1", [W - 5, 20], [4, 20])], bands, W);

    const order = channels.order[0]!;
    // Five columns before the seam, then five after: ten pixels, none from the middle of the map.
    expect(Array.from(order)).toEqual([
      20 * W + 123,
      20 * W + 124,
      20 * W + 125,
      20 * W + 126,
      20 * W + 127,
      20 * W + 0,
      20 * W + 1,
      20 * W + 2,
      20 * W + 3,
      20 * W + 4,
    ]);
    let marked = 0;
    for (let i = 0; i < channels.mask.length; i++) marked += channels.mask[i]!;
    expect(marked).toBe(10);
  });

  it("rasterizes a diagonal line with no repeated pixels", () => {
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 10, 70, 5, 40, 2);
    const channels = traceRivers([line("r1", [20, 10], [40, 30], [40, 35])], bandsOf(zoneGrid), W);
    const order = Array.from(channels.order[0]!);
    expect(new Set(order).size).toBe(order.length);
    expect(order).toHaveLength(26);
  });

  it("drops a river shorter than two pixels and keeps the order list aligned", () => {
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 10, 70, 5, 40, 2);
    const channels = traceRivers(
      [line("tiny", [20, 10], [20, 10]), line("ok", [20, 12], [30, 12])],
      bandsOf(zoneGrid),
      W
    );
    expect(channels.order).toHaveLength(2);
    expect(channels.order[0]).toHaveLength(0);
    expect(channels.order[1]).toHaveLength(11);
    expect(channels.conflicts).toHaveLength(0);
  });

  it("lists a bump above the last good level as one conflict and resumes after it", () => {
    // Band 2, a band 3 ridge crossing the river, band 2 again, then band 1 at the mouth.
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 10, 19, 10, 30, 2);
    fill(zoneGrid, 20, 24, 10, 30, 3);
    fill(zoneGrid, 25, 34, 10, 30, 2);
    fill(zoneGrid, 35, 44, 10, 30, 1);
    const channels = traceRivers([line("r1", [12, 20], [42, 20])], bandsOf(zoneGrid), W);
    expect(channels.conflicts).toHaveLength(1);
    expect(channels.conflicts[0]!.segment).toHaveLength(5);
    expect(channels.mask[20 * W + 22]).toBe(0);
    expect(channels.mask[20 * W + 26]).toBe(1);
    expect(channels.mask[20 * W + 40]).toBe(1);
  });

  it("treats levels above the zone count as the top zone", () => {
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 10, 29, 10, 30, 4);
    fill(zoneGrid, 30, 49, 10, 30, 9); // counts as band 4: not uphill
    const channels = traceRivers([line("r1", [12, 20], [45, 20])], bandsOf(zoneGrid), W);
    expect(channels.conflicts).toHaveLength(0);
  });
});

describe("carveChannels", () => {
  it("carves a monotone channel within the band", () => {
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 10, 59, 10, 30, 3); // 600..1200
    fill(zoneGrid, 60, 69, 10, 30, 1); // 0..200 at the mouth end
    const bands = bandsOf(zoneGrid);
    const channels = traceRivers([line("r1", [12, 20], [65, 20])], bands, W);
    const grid = midGrid(bands);
    // Ground that rises along the river: the channel must still only go down.
    for (let x = 10; x <= 59; x++) grid.metres[20 * W + x] = 700 + x * 5;
    const before = grid.metres.slice();
    carveChannels(grid, bands, channels);

    const order = channels.order[0]!;
    let previous = Infinity;
    for (const p of order) {
      const h = grid.metres[p]!;
      expect(h).toBeLessThanOrEqual(before[p]!);
      expect(h).toBeLessThanOrEqual(previous);
      expect(h).toBeGreaterThanOrEqual(Math.max(ZONES[Math.min(zoneGrid[p]!, 4) - 1]!.min, 1));
      previous = h;
    }
    // Strictly falling by 0.5 m until the band floor is reached.
    expect(grid.metres[20 * W + 13]! - grid.metres[20 * W + 12]!).toBeCloseTo(-0.5, 5);
    // Off-channel pixels are untouched.
    for (let i = 0; i < grid.metres.length; i++) {
      if (channels.mask[i] === 0) expect(grid.metres[i]).toBe(before[i]);
    }
  });

  it("starts the profile afresh after a sea gap, even into a higher band", () => {
    // Band 2, sea, band 3 (the river rises across the gap), sea, band 1 at the mouth.
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 10, 19, 10, 30, 2);
    fill(zoneGrid, 25, 34, 10, 30, 3);
    fill(zoneGrid, 40, 49, 10, 30, 1);
    const bands = bandsOf(zoneGrid);
    const channels = traceRivers([line("r1", [12, 20], [47, 20])], bands, W);
    expect(channels.conflicts).toHaveLength(0);
    const grid = midGrid(bands);
    for (let x = 25; x <= 34; x++) grid.metres[20 * W + x] = 1000;
    carveChannels(grid, bands, channels);
    // The band 3 stretch starts at its own height and falls from there, not pinned at its 600 m floor.
    expect(grid.metres[20 * W + 25]).toBe(1000);
    expect(grid.metres[20 * W + 26]).toBe(999.5);
    expect(grid.metres[20 * W + 34]).toBe(995.5);
  });

  it("plateaus a long low-band channel at the floor without ever rising", () => {
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 10, 100, 10, 30, 1); // 0..200: floor 0, so land stops at 1 m
    const bands = bandsOf(zoneGrid);
    const channels = traceRivers([line("r1", [11, 20], [55, 20], [99, 20])], bands, W);
    const grid = midGrid(bands);
    for (let x = 10; x <= 100; x++) grid.metres[20 * W + x] = 40;
    carveChannels(grid, bands, channels);
    const heights = Array.from(channels.order[0]!, (p) => grid.metres[p]!);
    expect(heights).toHaveLength(89);
    expect(Math.min(...heights)).toBe(1);
    for (let k = 0; k < heights.length; k++) {
      expect(heights[k]).toBeGreaterThanOrEqual(1);
      if (k > 0) expect(heights[k]).toBeLessThanOrEqual(heights[k - 1]!);
    }
    expect(heights[heights.length - 1]).toBe(1);
  });

  it("never raises a pixel", () => {
    const zoneGrid = new Uint8Array(W * H);
    fill(zoneGrid, 10, 40, 10, 30, 2);
    const bands = bandsOf(zoneGrid);
    const channels = traceRivers([line("r1", [12, 20], [38, 20])], bands, W);
    const grid = midGrid(bands);
    // The river bed already lies below the channel profile in places (a dip), and at the floor elsewhere.
    for (let x = 12; x <= 38; x++) grid.metres[20 * W + x] = x % 2 === 0 ? 200 : 450;
    const before = grid.metres.slice();
    carveChannels(grid, bands, channels);
    for (let i = 0; i < grid.metres.length; i++)
      expect(grid.metres[i]).toBeLessThanOrEqual(before[i]!);
  });
});

/** A closed outline of a river along `lat` 10 from `lng0` to `lng1`: a lens 0.3° wide, up one bank and down the other. */
function lensRing(lng0: number, lng1: number, wrap: boolean): Array<[number, number]> {
  const steps = 40;
  const at = (s: number, side: 1 | -1): [number, number] => {
    const lng = lng0 + (lng1 - lng0) * s;
    return [wrap && lng > 180 ? lng - 360 : lng, 10 + side * 0.3 * Math.sin(Math.PI * s)];
  };
  const top = Array.from({ length: steps + 1 }, (_, k) => at(k / steps, 1));
  const bottom = Array.from({ length: steps + 1 }, (_, k) => at(1 - k / steps, -1));
  return [...top, ...bottom.slice(1)];
}

describe("ringCentreline", () => {
  it("gives the line a ring was drawn around, end to end", () => {
    const centre = ringCentreline(lensRing(-20, 20, false));
    for (const [, lat] of centre) expect(Math.abs(lat - 10)).toBeLessThan(0.01);
    const ends = [centre[0]![0], centre[centre.length - 1]![0]].sort((a, b) => a - b);
    expect(ends[0]).toBeCloseTo(-20, 1);
    expect(ends[1]).toBeCloseTo(20, 1);
    const lngs = centre.map(([lng]) => lng);
    const steps = lngs.slice(1).map((lng, k) => lng - lngs[k]!);
    expect(steps.every((d) => d > 0) || steps.every((d) => d < 0)).toBe(true);
  });

  it("is right across ±180°", () => {
    const ring = lensRing(160, 200, true);
    expect(ring.some(([lng]) => lng < -160)).toBe(true);
    const centre = ringCentreline(ring);
    for (const [, lat] of centre) expect(Math.abs(lat - 10)).toBeLessThan(0.01);
    for (let k = 1; k < centre.length; k++) {
      let d = Math.abs(centre[k]![0] - centre[k - 1]![0]);
      if (d > 180) d = 360 - d;
      expect(d).toBeLessThan(2);
    }
    const ends = [centre[0]![0], centre[centre.length - 1]![0]].map((lng) => (lng + 360) % 360);
    expect(ends.sort((a, b) => a - b).map(Math.round)).toEqual([160, 200]);
  });

  it("leaves an open line, and a closed part of fewer than four points, as drawn", () => {
    const open: Array<[number, number]> = [
      [0, 0],
      [1, 1],
      [2, 0],
      [3, 1],
    ];
    expect(ringCentreline(open)).toBe(open);
    const triangle: Array<[number, number]> = [
      [0, 0],
      [1, 1],
      [0, 0],
    ];
    expect(ringCentreline(triangle)).toBe(triangle);
  });
});

/** Zone grid at 8192 wide (about 4.9 km a pixel on the equator). */
const BW = 8192;
const BH = BW / 2;

describe("blips", () => {
  const ROW = BH / 2;
  /** Band 2 on x 1000..1099 with `k` pixels of band 3 from x 1050, band 1 beyond: a river drawn east to the mouth. */
  function blipWorld(k: number): { bands: BandLimits; river: RiverLine } {
    const zoneGrid = new Uint8Array(BW * BH);
    const set = (x0: number, x1: number, level: number) => {
      for (let y = ROW - 3; y <= ROW + 3; y++) zoneGrid.fill(level, y * BW + x0, y * BW + x1 + 1);
    };
    set(1000, 1099, 2);
    set(1050, 1050 + k - 1, 3);
    set(1100, 1130, 1);
    const lng = (x: number) => -180 + ((x + 0.5) * 360) / BW;
    const lat = 90 - ((ROW + 0.5) * 180) / BH;
    return {
      bands: { zoneGrid, zones: ZONES },
      river: {
        id: "blip",
        coordinates: [
          [lng(1005), lat],
          [lng(1125), lat],
        ],
      },
    };
  }

  it("keeps a blip shorter than BLIP_KM in the channel, and a longer run is a conflict", () => {
    expect(BLIP_KM).toBe(15);
    for (const [k, conflicts] of [
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 1],
    ] as const) {
      const { bands, river } = blipWorld(k);
      const channels = traceRivers([river], bands, BW);
      expect(channels.conflicts).toHaveLength(conflicts);
      for (let x = 1050; x < 1050 + k; x++) {
        expect(channels.mask[ROW * BW + x]).toBe(conflicts === 0 ? 1 : 0);
        expect(channels.flat[ROW * BW + x]).toBe(conflicts === 0 ? 1 : 0);
      }
      expect(channels.mask[ROW * BW + 1049]).toBe(1);
      expect(channels.flat[ROW * BW + 1049]).toBe(0);
      expect(channels.mask[ROW * BW + 1110]).toBe(1);
    }
  });

  it("carves a blip flat at its band's floor and never leaves a band", () => {
    const { bands, river } = blipWorld(2);
    const channels = traceRivers([river], bands, BW);
    const metres = new Float32Array(BW * BH);
    const mid = [0, 100, 400, 900, 1800];
    for (let x = 1000; x <= 1130; x++) {
      metres[ROW * BW + x] = mid[Math.min(bands.zoneGrid[ROW * BW + x]!, 4)]!;
    }
    const before = metres.slice();
    carveChannels({ width: BW, height: BH, metres }, bands, channels);
    for (let x = 1000; x <= 1130; x++) {
      const level = bands.zoneGrid[ROW * BW + x]!;
      const zone = ZONES[level - 1]!;
      const h = metres[ROW * BW + x]!;
      expect(h).toBeGreaterThanOrEqual(Math.max(zone.min, 1));
      expect(h).toBeLessThanOrEqual(zone.max);
      expect(h).toBeLessThanOrEqual(before[ROW * BW + x]!);
    }
    expect(metres[ROW * BW + 1050]).toBe(600);
    expect(metres[ROW * BW + 1051]).toBe(600);
  });
});

describe("a river drawn as a closed outline", () => {
  /** Bands in four stripes across the ring's extent, the highest at its first end, so its centreline runs downhill. */
  function stripeWorld(ring: Array<[number, number]>): { bands: BandLimits; river: RiverLine } {
    const centre = ringCentreline(ring);
    const a = centre[0]!;
    const b = centre[centre.length - 1]!;
    const lngs = ring.map(([lng]) => lng);
    const lats = ring.map(([, lat]) => lat);
    const west = Math.min(...lngs) - 2;
    const east = Math.max(...lngs) + 2;
    const south = Math.min(...lats) - 2;
    const north = Math.max(...lats) + 2;
    const [ax, ay, bx, by] = [a[0], a[1], b[0], b[1]];
    const axis = Math.hypot(bx - ax, by - ay);
    const zoneGrid = new Uint8Array(BW * BH);
    const y0 = Math.floor(((90 - north) * BH) / 180);
    const y1 = Math.ceil(((90 - south) * BH) / 180);
    const x0 = Math.floor(((west + 180) * BW) / 360);
    const x1 = Math.ceil(((east + 180) * BW) / 360);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const lng = -180 + ((x + 0.5) * 360) / BW;
        const lat = 90 - ((y + 0.5) * 180) / BH;
        const t = ((lng - ax) * (bx - ax) + (lat - ay) * (by - ay)) / (axis * axis);
        zoneGrid[y * BW + x] = 4 - Math.min(3, Math.max(0, Math.floor(t * 4)));
      }
    }
    return { bands: { zoneGrid, zones: ZONES }, river: { id: "ixnay-ring", coordinates: ring } };
  }

  it("has no long conflict for the real Ixnay ring cmm8fvxt1092lrpve0meblpa9", () => {
    expect(IXNAY_RING).toHaveLength(468);
    expect(IXNAY_RING[0]).toEqual(IXNAY_RING[IXNAY_RING.length - 1]);
    const { bands, river } = stripeWorld(IXNAY_RING);
    const channels = traceRivers([river], bands, BW);
    const longest = Math.max(0, ...channels.conflicts.map((c) => c.segment.length));
    expect(longest).toBeLessThanOrEqual(5);
    let carved = 0;
    for (const m of channels.mask) carved += m;
    expect(carved).toBeGreaterThan(300);
  });
});
