/** @jest-environment node */
/**
 * The D8 flow graph on the spherical grid: steepest-descent receivers with metric distances, wrapping at the
 * antimeridian, joined across the poles, drainage area weighted by pixel area.
 */
import type { HeightGrid } from "~/lib/worldgen/relief";
import { buildFlow, neighbours, pixelSize } from "~/lib/worldgen/terrain/flow";

const W = 64;
const H = 32;

function grid(w: number, h: number, fill: (x: number, y: number) => number): HeightGrid {
  const metres = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) metres[y * w + x] = fill(x, y);
  return { width: w, height: h, metres };
}

/** Outlet mask: 1 where `pick(x, y)` holds. */
function outletWhere(w: number, h: number, pick: (x: number, y: number) => boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (pick(x, y)) out[y * w + x] = 1;
  return out;
}

/** Follow receivers from `i` to the pixel that is its own receiver. */
function rootOf(receiver: Int32Array, i: number): number {
  let at = i;
  while (receiver[at] !== at) at = receiver[at]!;
  return at;
}

/** A deterministic pseudo-random sequence in [0, 1). */
function lcg(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe("neighbours", () => {
  it("lists eight distinct neighbours of an interior pixel, wrapping x", () => {
    const out = new Int32Array(8);
    expect(neighbours(5 * W, W, H, out)).toBe(8);
    expect(new Set(out).size).toBe(8);
    expect(out).toContain(5 * W + W - 1);
    expect(out).toContain(5 * W + 1);
    expect(out).toContain(4 * W + W - 1);
    expect(out).toContain(6 * W + 1);
  });

  it("crosses the pole: row 0 column x neighbours row 0 column x + w/2", () => {
    const out = new Int32Array(8);
    const x = 5;
    expect(neighbours(x, W, H, out)).toBe(8);
    expect(new Set(out).size).toBe(8);
    const across = (x + W / 2) % W;
    expect(out).toContain(across);
    expect(out).toContain((across + 1) % W);
    expect(out).toContain((across + W - 1) % W);
    // the north-of-row-0 slots are all in row 0 and none of them is the pixel itself
    expect(out).not.toContain(x);
  });

  it("crosses the south pole the same way", () => {
    const out = new Int32Array(8);
    const x = W - 3;
    neighbours((H - 1) * W + x, W, H, out);
    const across = (H - 1) * W + ((x + W / 2) % W);
    expect(out).toContain(across);
    expect(new Set(out).size).toBe(8);
  });
});

describe("pixelSize", () => {
  it("weights area by latitude: a 70° pixel holds cos(70°)/cos(0°) of an equator pixel's area", () => {
    const w = 360;
    const h = 180;
    // row centres sit at lat 90 - (y + 0.5): y = 89 is 0.5°, y = 19 is 70.5°
    const eq = pixelSize(89, w, h);
    const hi = pixelSize(19, w, h);
    expect((hi.dx * hi.dy) / (eq.dx * eq.dy)).toBeCloseTo(
      Math.cos((70.5 * Math.PI) / 180) / Math.cos((0.5 * Math.PI) / 180),
      8
    );
    expect(hi.dy).toBeCloseTo(eq.dy, 6);
  });

  it("gives the drainage area of an undrained pixel as its own dx times dy", () => {
    const w = 360;
    const h = 180;
    const g = grid(w, h, (x) => (w - 1 - x) * 10);
    const flow = buildFlow(
      g,
      outletWhere(w, h, (x) => x === w - 1)
    );
    const eq = pixelSize(89, w, h);
    const hi = pixelSize(19, w, h);
    const aEq = flow.area[89 * w];
    const aHi = flow.area[19 * w];
    expect(aEq! / (eq.dx * eq.dy)).toBeCloseTo(1, 6);
    expect(aHi! / aEq!).toBeCloseTo(
      Math.cos((70.5 * Math.PI) / 180) / Math.cos((0.5 * Math.PI) / 180),
      5
    );
    expect(aHi! / (hi.dx * hi.dy)).toBeCloseTo(1, 6);
  });
});

describe("buildFlow", () => {
  it("drains a plane tilted east into its east edge outlet column", () => {
    const g = grid(W, H, (x) => (W - 1 - x) * 10);
    const flow = buildFlow(
      g,
      outletWhere(W, H, (x) => x === W - 1)
    );
    for (let y = 0; y < H; y++) {
      expect(flow.receiver[y * W + W - 1]).toBe(y * W + W - 1);
      expect(flow.distance[y * W + W - 1]).toBe(0);
      for (let x = 0; x < W; x++) expect(rootOf(flow.receiver, y * W + x) % W).toBe(W - 1);
    }
    // away from the poles each pixel steps straight east, the shortest way down
    const mid = 10 * W + 20;
    expect(flow.receiver[mid]).toBe(mid + 1);
    expect(flow.distance[mid]).toBeCloseTo(pixelSize(10, W, H).dx, 0);
  });

  it("crosses the antimeridian: a valley at x = 0 drains to an outlet at x = w-1", () => {
    const g = grid(W, H, (x) => (x === W - 1 ? 0 : x === 0 ? 50 : 100));
    const flow = buildFlow(
      g,
      outletWhere(W, H, (x) => x === W - 1)
    );
    const i = 12 * W;
    expect(flow.receiver[i]).toBe(12 * W + W - 1);
    expect(flow.receiver[i + 1]).toBe(i);
    expect(flow.area[12 * W + W - 1]).toBeGreaterThan(flow.area[i]!);
  });

  it("drains across the pole to a lower pixel on the far meridian", () => {
    const g = grid(W, H, (x, y) => (y === 0 && x === W / 2 ? 0 : 10 + y));
    const flow = buildFlow(
      g,
      outletWhere(W, H, (x, y) => y === 0 && x === W / 2)
    );
    expect(flow.receiver[0]).toBe(W / 2);
    expect(flow.distance[0]).toBeCloseTo(pixelSize(0, W, H).dy, 3);
  });

  it("treats a pixel with no lower neighbour as a sink, and an outlet as its own receiver", () => {
    const g = grid(W, H, (x, y) => (x === 7 && y === 7 ? 0 : 5));
    const flow = buildFlow(g, new Uint8Array(W * H));
    // the flat is all sinks except the ring around the pit, which drains into it
    expect(flow.receiver[0]).toBe(0);
    expect(flow.distance[0]).toBe(0);
    expect(flow.receiver[7 * W + 7]).toBe(7 * W + 7);
    expect(flow.receiver[7 * W + 8]).toBe(7 * W + 7);
    const withOutlet = buildFlow(
      g,
      outletWhere(W, H, (x, y) => x === 8 && y === 7)
    );
    expect(withOutlet.receiver[7 * W + 8]).toBe(7 * W + 8);
    expect(withOutlet.distance[7 * W + 8]).toBe(0);
  });

  it("orders the stack receiver-first and covers every pixel once", () => {
    const rand = lcg(7);
    const g = grid(W, H, () => rand() * 1000);
    const outlet = outletWhere(W, H, () => rand() < 0.02);
    const flow = buildFlow(g, outlet);
    expect(flow.stack.length).toBe(W * H);
    const position = new Int32Array(W * H).fill(-1);
    flow.stack.forEach((p, k) => {
      expect(position[p]).toBe(-1);
      position[p] = k;
    });
    expect(position.every((k) => k >= 0)).toBe(true);
    for (let i = 0; i < W * H; i++) {
      const r = flow.receiver[i]!;
      if (outlet[i] === 1) expect(r).toBe(i);
      if (r !== i) {
        expect(position[r]!).toBeLessThan(position[i]!);
        expect(g.metres[r]!).toBeLessThan(g.metres[i]!);
        expect(flow.distance[i]!).toBeGreaterThan(0);
      }
    }
  });

  it("conserves area: the roots hold the whole sphere's pixel area", () => {
    const rand = lcg(11);
    const g = grid(W, H, () => rand() * 1000);
    const flow = buildFlow(
      g,
      outletWhere(W, H, () => rand() < 0.02)
    );
    let roots = 0;
    let total = 0;
    for (let y = 0; y < H; y++) {
      const { dx, dy } = pixelSize(y, W, H);
      total += W * dx * dy;
    }
    for (let i = 0; i < W * H; i++) if (flow.receiver[i] === i) roots += flow.area[i]!;
    expect(roots / total).toBeCloseTo(1, 4);
  });
});
