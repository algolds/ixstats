/**
 * @jest-environment node
 *
 * The heights of a hand-drawn realm use its synthesized grid only while the altitude bands are the ones the grid was
 * made from: edit a band and they are the band ramp again, never the stale grid; a damaged file also gives the ramp
 * (and a logged error) instead of failing the build. Run at 512 wide: the logic does not depend on the width.
 */
jest.mock("~/env", () => ({
  env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test", CRON_ENABLED_JOBS: "" },
}));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual("~/lib/cache"),
  invalidateCache: jest.fn().mockResolvedValue(undefined),
}));

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Feature, Geometry } from "geojson";
import { bandHeights } from "~/server/modules/maps/realm-dem";
import {
  bandsFingerprint,
  saveSynthesizedTerrain,
} from "~/server/modules/maps/realm-terrain-store";

const WIDTH = 512;
const SENTINEL = 777;

const bandTo = (east: number): Feature<Geometry | null>[] => [
  {
    type: "Feature",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [east, 0],
          [east, 30],
          [0, 30],
          [0, 0],
        ],
      ],
    },
    properties: { "ixmap-subgroup": "Altitude-2", elevationMin: 200, elevationMax: 600 },
  },
];

/** The pixel at lng 20, lat 15: inside the band for either extent. */
const inside = (g: { metres: Float32Array }) => {
  const x = Math.floor(((20 + 180) / 360) * WIDTH);
  const y = Math.floor(((90 - 15) / 180) * (WIDTH / 2));
  return g.metres[y * WIDTH + x]!;
};

describe("bandHeights with a synthesized terrain grid", () => {
  let dir: string;
  const previous = process.env.MAP_RASTER_DIR;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "dem-terrain-"));
    process.env.MAP_RASTER_DIR = dir;
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (previous === undefined) delete process.env.MAP_RASTER_DIR;
    else process.env.MAP_RASTER_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });

  const store = (east: number, width = WIDTH) =>
    saveSynthesizedTerrain("r1", bandsFingerprint(bandTo(east)), {
      width,
      height: width / 2,
      metres: new Float32Array(width * (width / 2)).fill(SENTINEL),
    });

  const expectRamp = (value: number) => {
    expect(value).not.toBe(SENTINEL);
    expect(value).toBeGreaterThanOrEqual(200);
    expect(value).toBeLessThanOrEqual(600);
  };

  it("serves the stored grid while the bands are unchanged", async () => {
    await store(40);
    expect(inside((await bandHeights("r1", bandTo(40), WIDTH))!)).toBe(SENTINEL);
  });

  it("falls back to the band ramp once the bands are edited, never serving the stale grid", async () => {
    await store(40);
    expectRamp(inside((await bandHeights("r1", bandTo(50), WIDTH))!));
  });

  it("is the band ramp when no grid was ever stored", async () => {
    expectRamp(inside((await bandHeights("r1", bandTo(40), WIDTH))!));
  });

  it("ignores a stored grid of another size and says so, naming the realm and both widths", async () => {
    await store(40, 256);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    expectRamp(inside((await bandHeights("r1", bandTo(40), WIDTH))!));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/realm r1.*256×128.*512×256/);
  });

  it("uses the ramp and logs an error for a damaged file, instead of failing", async () => {
    const file = await store(40);
    writeFileSync(file, Buffer.from("not gzip at all"));
    const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
    expectRamp(inside((await bandHeights("r1", bandTo(40), WIDTH))!));
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]![0])).toMatch(/realm r1.*truncated or corrupt/);
  });

  it("uses the ramp and logs a read error other than a missing file", async () => {
    const file = await store(40);
    rmSync(file);
    mkdirSync(file);
    const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
    expectRamp(inside((await bandHeights("r1", bandTo(40), WIDTH))!));
    expect(String(log.mock.calls[0]![0])).toMatch(/realm r1.*EISDIR/);
  });

  it("has no heights when the features hold no bands", async () => {
    expect(await bandHeights("r1", [], WIDTH)).toBeNull();
  });

  it("runs Phase 3 runtime constrained synthesis when no offline grid exists, and skips cleanly when SKIP_RUNTIME_EROSION=true", async () => {
    let metrics: { width: number; bandMatch: number; pitsOutsideOutlets: number } | undefined;
    const synthesized = await bandHeights("r1", bandTo(40), WIDTH, {
      onSynthesized: (m) => {
        metrics = m;
      },
    });
    expect(synthesized).not.toBeNull();
    expect(metrics).toBeDefined();
    expect(metrics!.width).toBe(WIDTH);
    expect(metrics!.bandMatch).toBeGreaterThanOrEqual(0.99);
    expect(metrics!.pitsOutsideOutlets).toBe(0);
    expectRamp(inside(synthesized!));

    const prevSkip = process.env.SKIP_RUNTIME_EROSION;
    process.env.SKIP_RUNTIME_EROSION = "true";
    try {
      let skippedCalled = false;
      const ramp = await bandHeights("r1", bandTo(40), WIDTH, {
        onSynthesized: () => {
          skippedCalled = true;
        },
      });
      expect(skippedCalled).toBe(false);
      expectRamp(inside(ramp!));
    } finally {
      if (prevSkip === undefined) delete process.env.SKIP_RUNTIME_EROSION;
      else process.env.SKIP_RUNTIME_EROSION = prevSkip;
    }
  });
});
