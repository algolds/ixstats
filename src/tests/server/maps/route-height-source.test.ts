/**
 * @jest-environment node
 *
 * A run that rewrites stored routes rates them from the elevation model the realm records, or not at all: a wrong
 * `MAP_RASTER_DIR` refuses, and a missing tile is no rating, never the altitude bands.
 */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  recordedHeightSource,
  routeDifficultyReader,
} from "~/server/modules/maps/route-difficulty";

const DEM = { id: "dem", label: "Elevation", kind: "dem", maxZoom: 5, version: "abcdef0123456789" };
const road: [number, number][] = [
  [0, 0],
  [10, 0],
];

const fakeDb = (settings: object | null) => ({
  realm: { findUnique: jest.fn().mockResolvedValue({ settings }) },
  mapLayer: { count: jest.fn().mockResolvedValue(3) },
  $queryRawUnsafe: jest.fn().mockResolvedValue([]),
});
const recorded = () => fakeDb({ map: { rasterLayers: [DEM] } });

let dir: string;
const before = process.env.MAP_RASTER_DIR;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "heights-"));
  process.env.MAP_RASTER_DIR = dir;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.MAP_RASTER_DIR = before;
});

describe("recordedHeightSource", () => {
  it("refuses when the recorded model's folder isn't there, naming the variable", async () => {
    await expect(recordedHeightSource(recorded() as never, "r_eurth")).rejects.toThrow(
      /abcdef0123456789.*MAP_RASTER_DIR/
    );
  });

  it("refuses settings it can't read", async () => {
    const unreadable = fakeDb({ map: { rasterLayers: [{ id: "dem" }] } });
    const failing = { realm: { findUnique: jest.fn().mockRejectedValue(new Error("timeout")) } };
    const missing = { realm: { findUnique: jest.fn().mockResolvedValue(null) } };

    for (const db of [unreadable, failing, missing]) {
      await expect(recordedHeightSource(db as never, "r_eurth")).rejects.toThrow();
    }
  });

  it("takes the bands for a realm that records no model", async () => {
    const source = await recordedHeightSource(fakeDb(null) as never, "r_eurth");

    expect(source).toEqual({ label: "altitude bands" });
  });

  it("gives no rating, rather than the bands, where a tile is missing", async () => {
    mkdirSync(path.join(dir, "r_eurth", "dem", DEM.version), { recursive: true });
    const db = recorded();
    const source = await recordedHeightSource(db as never, "r_eurth");

    expect(source.label).toBe("elevation model abcdef0123456789");
    expect(await routeDifficultyReader(db as never, "r_eurth", source.model)(road)).toBeNull();
    expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
    // The same realm read for one drawn route falls back as before
    expect(await routeDifficultyReader(db as never, "r_eurth")(road)).toBe(0);
  });

  it("gives no rating when a model read fails", async () => {
    const failing = jest.fn().mockRejectedValue(new Error("bad tile"));
    const db = recorded();

    expect(await routeDifficultyReader(db as never, "r_eurth", failing)(road)).toBeNull();
  });
});
