/**
 * @jest-environment node
 *
 * The DEM of a hand-drawn realm uses its synthesized grid only while the altitude bands are the ones the grid was
 * made from: edit a band and the DEM is the band ramp again, never the stale grid.
 */
jest.mock("~/env", () => ({
  env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test", CRON_ENABLED_JOBS: "" },
}));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual("~/lib/cache"),
  invalidateCache: jest.fn().mockResolvedValue(undefined),
}));

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEM_GRID_WIDTH } from "~/lib/maps/dem";
import { demGrid } from "~/server/modules/maps/realm-dem";
import { loadAltitudeBands } from "~/server/modules/maps/realm-relief.bands";
import {
  bandsFingerprint,
  saveSynthesizedTerrain,
} from "~/server/modules/maps/realm-terrain-store";

const SENTINEL = 777;

const rows = (east: number) => [
  {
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
const fakeDb = (east: number) =>
  ({ mapLayer: { findMany: async () => rows(east) } }) as unknown as Parameters<typeof demGrid>[0];

/** The pixel at lng 20, lat 15: inside the band for either width. */
const inside = (g: { metres: Float32Array }) => {
  const x = Math.floor(((20 + 180) / 360) * DEM_GRID_WIDTH);
  const y = Math.floor(((90 - 15) / 180) * (DEM_GRID_WIDTH / 2));
  return g.metres[y * DEM_GRID_WIDTH + x]!;
};

describe("demGrid with a synthesized terrain grid", () => {
  let dir: string;
  const previous = process.env.MAP_RASTER_DIR;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "dem-terrain-"));
    process.env.MAP_RASTER_DIR = dir;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.MAP_RASTER_DIR;
    else process.env.MAP_RASTER_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });

  async function store(east: number) {
    const features = await loadAltitudeBands(fakeDb(east) as never, "r1");
    const metres = new Float32Array(DEM_GRID_WIDTH * (DEM_GRID_WIDTH / 2)).fill(SENTINEL);
    await saveSynthesizedTerrain("r1", bandsFingerprint(features), {
      width: DEM_GRID_WIDTH,
      height: DEM_GRID_WIDTH / 2,
      metres,
    });
  }

  it("serves the stored grid while the bands are unchanged", async () => {
    await store(40);
    expect(inside((await demGrid(fakeDb(40), "r1", { bands: true }))!)).toBe(SENTINEL);
  }, 60_000);

  it("falls back to the band ramp once the bands are edited, never serving the stale grid", async () => {
    await store(40);
    const ramp = inside((await demGrid(fakeDb(50), "r1", { bands: true }))!);
    expect(ramp).not.toBe(SENTINEL);
    expect(ramp).toBeGreaterThanOrEqual(200);
    expect(ramp).toBeLessThanOrEqual(600);
  }, 60_000);

  it("is the band ramp when no grid was ever stored", async () => {
    const ramp = inside((await demGrid(fakeDb(40), "r1", { bands: true }))!);
    expect(ramp).toBeGreaterThanOrEqual(200);
    expect(ramp).toBeLessThanOrEqual(600);
  }, 60_000);
});
