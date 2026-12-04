/** @jest-environment node */
import { downsampleHeights, outline, traceDrainage } from "~/lib/worldgen/terrain/drainage";

const W = 32;
const H = 16;

/** Sea west of x = 8; land rising 10 m a column to the east, with a 3×3 pit at (20..22, 7..9). */
function valley() {
  const metres = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const pit = x >= 20 && x <= 22 && y >= 7 && y <= 9;
      metres[y * W + x] = x < 8 ? -100 : x * 10 - (pit ? 60 : 0);
    }
  }
  return { width: W, height: H, metres };
}

describe("a realm's drainage", () => {
  const grid = valley();
  const before = grid.metres.slice();
  // one pixel here is ~1.5 million km², so a 2-pixel catchment is a river
  const drainage = traceDrainage(grid, 2_000_000);

  it("leaves the heights alone", () => {
    expect(grid.metres).toEqual(before);
  });

  it("runs every line downhill in catchment, ending at the sea or on another line", () => {
    expect(drainage.lines.length).toBeGreaterThan(0);
    const onLines = new Set(drainage.lines.flatMap((l) => l.pixels.slice(0, -1)));
    for (const { pixels, areas } of drainage.lines) {
      expect(pixels).toHaveLength(areas.length);
      for (let k = 1; k < areas.length; k++) expect(areas[k]).toBeGreaterThanOrEqual(areas[k - 1]!);
      const end = pixels.at(-1)!;
      expect(grid.metres[end]! <= 0 || onLines.has(end)).toBe(true);
    }
  });

  it("puts each river pixel on exactly one line (a junction ends the tributary)", () => {
    const counts = new Map<number, number>();
    for (const l of drainage.lines)
      for (const p of l.pixels.slice(0, -1)) counts.set(p, (counts.get(p) ?? 0) + 1);
    expect([...counts.values()].every((c) => c === 1)).toBe(true);
  });

  it("pools the pit into a lake, outlined on its pixel corners", () => {
    expect(drainage.lakes).toHaveLength(1);
    const [lake] = drainage.lakes;
    expect(lake!.pixels).toBe(9);
    expect(lake!.depthM).toBe(50);
    const xs = lake!.ring.map(([x]) => x);
    const ys = lake!.ring.map(([, y]) => y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([
      20, 23, 7, 10,
    ]);
  });

  it("gives a world with no sea nothing", () => {
    const land = { width: W, height: H, metres: new Float32Array(W * H).fill(100) };
    expect(traceDrainage(land)).toEqual({ width: W, height: H, lines: [], lakes: [] });
  });
});

describe("drainage helpers", () => {
  it("averages a grid down by a whole factor", () => {
    const g = { width: 4, height: 2, metres: Float32Array.from([1, 3, 5, 7, 1, 3, 5, 7]) };
    expect(Array.from(downsampleHeights(g, 2).metres)).toEqual([2, 6]);
    expect(() => downsampleHeights(g, 3)).toThrow();
  });

  it("keeps a lake across ±180 as one ring", () => {
    // pixels (0,0) and (7,0) on an 8-wide grid touch across the antimeridian
    const ring = outline([0, 7], 8);
    expect(Math.min(...ring.map(([x]) => x))).toBe(7);
    expect(Math.max(...ring.map(([x]) => x))).toBe(9);
  });
});
