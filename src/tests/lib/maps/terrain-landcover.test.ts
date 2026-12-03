import {
  climateColor,
  LANDCOVER_CLIMATES,
  landcoverPixels,
  snowlineAt,
} from "~/lib/maps/terrain-landcover";

const W = 64;
const H = 32;
const at = (out: Uint8ClampedArray, x: number, y: number) =>
  Array.from(out.slice((y * W + x) * 4, (y * W + x) * 4 + 4));
const grid = (fill: (x: number, y: number) => number) => {
  const metres = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) metres[y * W + x] = fill(x, y);
  return { width: W, height: H, metres };
};

describe("the snow line", () => {
  it("is highest in the tropics and falls toward the poles", () => {
    expect(snowlineAt(0)).toBe(4800);
    expect(snowlineAt(-45)).toBe(3500);
    expect(snowlineAt(52.5)).toBeCloseTo((3500 + 2200) / 2);
    expect(snowlineAt(90)).toBe(0);
  });
});

describe("the climate colours", () => {
  it("give every zone its own shade, so the climate map stays readable", () => {
    const colours = LANDCOVER_CLIMATES.map((_, i) => climateColor(i + 1));
    colours.forEach((a, i) =>
      colours.slice(i + 1).forEach((b) => expect(Math.hypot(...a.map((v, k) => v - b[k]!))).toBeGreaterThanOrEqual(20))
    );
  });
});

describe("the Terrain base map's pixels", () => {
  it("leaves the sea transparent and paints land opaque in its climate's colour", () => {
    const heights = grid((x) => (x < W / 2 ? -500 : 50));
    const climate = new Uint8Array(W * H).fill(3); // Bw desert everywhere
    const out = landcoverPixels(heights, climate);
    expect(at(out, 4, 16)[3]).toBe(0);
    expect(at(out, 48, 16)).toEqual([...climateColor(3), 255]);
  });

  it("softens a climate border instead of a hard edge", () => {
    const heights = grid(() => 50);
    const climate = new Uint8Array(W * H);
    for (let i = 0; i < climate.length; i++) climate[i] = i % W < W / 2 ? 1 : 3; // rainforest | desert
    const out = landcoverPixels(heights, climate);
    const [rainforest, desert] = [climateColor(1), climateColor(3)];
    const edge = at(out, W / 2, 16)[0]!;
    expect(edge).toBeGreaterThan(rainforest[0]);
    expect(edge).toBeLessThan(desert[0]);
    expect(at(out, 8, 16).slice(0, 3)).toEqual([...rainforest]);
  });

  it("puts snow on a tropical peak above the snow line and rock just below it, but not on the lowland", () => {
    const peak = grid((x) => (x === 40 ? 5400 : x === 20 ? 4000 : 100));
    const out = landcoverPixels(peak, new Uint8Array(W * H).fill(1));
    const equator = H / 2;
    const [snowR, snowG, snowB] = at(out, 40, equator);
    expect(Math.min(snowR!, snowG!, snowB!)).toBeGreaterThan(235);
    const rock = at(out, 20, equator);
    expect(rock.slice(0, 3)).not.toEqual([...climateColor(1)]);
    expect(Math.min(rock[0]!, rock[1]!, rock[2]!)).toBeLessThan(235);
    expect(at(out, 8, equator).slice(0, 3)).toEqual([...climateColor(1)]);
  });

  it("snows lower near the poles than at the equator", () => {
    const heights = grid(() => 2500);
    const out = landcoverPixels(heights, new Uint8Array(W * H).fill(7));
    const polar = at(out, 10, 1);
    const tropical = at(out, 10, H / 2);
    expect(Math.min(polar[0]!, polar[1]!, polar[2]!)).toBeGreaterThan(235);
    expect(Math.min(tropical[0]!, tropical[1]!, tropical[2]!)).toBeLessThan(235);
  });

  it("greens and darkens a valley floor against the flat ground around it", () => {
    const heights = grid((x) => (x === 32 ? 100 : 600));
    const out = landcoverPixels(heights, new Uint8Array(W * H).fill(3));
    const [vr, vg, vb] = at(out, 32, 16);
    const flat = at(out, 10, 16);
    expect(flat.slice(0, 3)).toEqual([...climateColor(3)]);
    expect(vr! + vg! + vb!).toBeLessThan(flat[0]! + flat[1]! + flat[2]!);
    expect(vg! - vr!).toBeGreaterThan(flat[1]! - flat[0]!);
  });

  it("refuses a climate grid of another size", () => {
    expect(() =>
      landcoverPixels(
        grid(() => 1),
        new Uint8Array(10)
      )
    ).toThrow(/size/);
  });
});
