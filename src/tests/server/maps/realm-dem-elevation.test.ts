/**
 * @jest-environment node
 *
 * The height at a point read from a realm's DEM: a DEM made from bands is approximate, so the server rounds it to
 * the nearest 100 m and says so (the API never carries invented precision); a generated world's cells are exact.
 */
jest.mock("~/env", () => ({
  env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test", CRON_ENABLED_JOBS: "" },
}));
jest.mock("~/server/db", () => ({ db: {} }));

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { realmDemElevation, realmDemReader } from "~/server/modules/maps/realm-dem";
import { encodeTerrarium } from "~/lib/maps/dem";
import { RASTER_TILE_SIZE } from "~/lib/maps/raster-tiles";
import type { RealmRasterLayer } from "~/lib/maps/realm-map-settings";

const REALM = "r_eurth";
const VERSION = "abcdef0123456789";

const layer = (approximate?: boolean): RealmRasterLayer => ({
  id: "dem",
  label: "Elevation",
  kind: "dem",
  version: VERSION,
  maxZoom: 0,
  ...(approximate === undefined ? {} : { approximate }),
});

/** The height at (10, 10) of a realm whose settings record `layers`. */
const heightAt = (layers: RealmRasterLayer[]) =>
  realmDemElevation({} as never, REALM, 10, 10, { map: { rasterLayers: layers } });

describe("a height read from the DEM", () => {
  let dir: string;
  const previous = process.env.MAP_RASTER_DIR;

  /** Store a z0 tile holding `metres` everywhere. */
  const store = async (metres: number) => {
    const rgb = new Uint8Array(RASTER_TILE_SIZE * RASTER_TILE_SIZE * 3);
    for (let i = 0; i < rgb.length; i += 3) encodeTerrarium(metres, rgb, i);
    const tileDir = path.join(dir, REALM, "dem", VERSION, "0", "0");
    mkdirSync(tileDir, { recursive: true });
    await sharp(rgb, { raw: { width: RASTER_TILE_SIZE, height: RASTER_TILE_SIZE, channels: 3 } })
      .webp({ lossless: true })
      .toFile(path.join(tileDir, "0.webp"));
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "dem-elevation-"));
    process.env.MAP_RASTER_DIR = dir;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.MAP_RASTER_DIR;
    else process.env.MAP_RASTER_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });

  it("rounds a band-made DEM to the nearest 100 m and marks it approximate", async () => {
    await store(2347);
    expect(await heightAt([layer(true)])).toEqual({
      metres: 2300,
      approximate: true,
      belowSea: false,
    });
  });

  it("rounds under the sea the same way", async () => {
    await store(-4647);
    expect(await heightAt([layer(true)])).toEqual({
      metres: -4600,
      approximate: true,
      belowSea: true,
    });
  });

  it("rounds half a hundred up, toward the north of the number line", async () => {
    await store(2350);
    expect((await heightAt([layer(true)]))?.metres).toBe(2400);
  });

  it("keeps a shallow sea below sea level when it rounds to 0 m, never as negative zero", async () => {
    await store(-30);
    const height = await heightAt([layer(true)]);
    expect(height).toEqual({ metres: 0, approximate: true, belowSea: true });
    expect(Object.is(height?.metres, 0)).toBe(true);
  });

  it("keeps the exact metres of a DEM that is not approximate", async () => {
    await store(2347);
    expect(await heightAt([layer()])).toEqual({
      metres: 2347,
      approximate: false,
      belowSea: false,
    });
  });

  it("reads a height just under 0 m of an exact DEM as 0, never negative zero", async () => {
    await store(-0.2);
    const height = await heightAt([layer()]);
    expect(height?.metres).toBe(0);
    expect(Object.is(height?.metres, 0)).toBe(true);
  });

  it("is null without a DEM or without its tile", async () => {
    expect(await heightAt([])).toBeNull();
    expect(await heightAt([layer(true)])).toBeNull();
  });

  it("reads the settings once and each tile once for several points", async () => {
    await store(2347);
    const findUnique = jest
      .fn()
      .mockResolvedValue({ settings: { map: { rasterLayers: [layer()] } } });
    const read = await realmDemReader({ realm: { findUnique } } as never, REALM);
    expect((await read(10, 10))?.metres).toBe(2347);
    // the tile is gone from disk: a second point of it is answered from what was read
    rmSync(path.join(dir, REALM), { recursive: true });
    expect((await read(20, 20))?.metres).toBe(2347);
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it("reads the realm's layers from its settings", async () => {
    await store(2347);
    const db = {
      realm: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ settings: { map: { rasterLayers: [layer(true)] } } }),
      },
    };
    expect(await realmDemElevation(db as never, REALM, 10, 10)).toEqual({
      metres: 2300,
      approximate: true,
      belowSea: false,
    });
  });
});
