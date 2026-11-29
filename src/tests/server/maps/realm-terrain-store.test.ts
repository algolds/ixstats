/**
 * @jest-environment node
 *
 * The store of a synthesized height grid for a hand-drawn realm: the file round-trips, the bands fingerprint ignores
 * row order but notices an edit, and a grid saved for other bands is never served (the DEM falls back to the ramp).
 */
jest.mock("~/env", () => ({
  env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test", CRON_ENABLED_JOBS: "" },
}));
jest.mock("~/server/db", () => ({ db: {} }));

import { gzipSync } from "node:zlib";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Feature, Geometry } from "geojson";
import type { HeightGrid } from "~/lib/worldgen/relief";
import { RealmRasterLayerSchema } from "~/lib/maps/realm-map-settings";
import {
  bandsFingerprint,
  encodeTerrainFile,
  hasSynthesizedTerrain,
  loadSynthesizedTerrain,
  parseTerrainFile,
  saveSynthesizedTerrain,
} from "~/server/modules/maps/realm-terrain-store";

const square = (x: number, extra = 0): Feature<Geometry | null> => ({
  type: "Feature",
  properties: {
    "ixmap-subgroup": "Altitude-2",
    elevationMin: 200,
    elevationMax: 600,
    name: `n${x}`,
  },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [x, 0],
        [x + 10, 0],
        [x + 10, 10 + extra],
        [x, 10],
        [x, 0],
      ],
    ],
  },
});

const grid = (width = 8): HeightGrid => ({
  width,
  height: width / 2,
  metres: Float32Array.from({ length: width * (width / 2) }, (_, i) => i * 1.5 - 3),
});

const HASH = /^[a-f0-9]{16}$/;

describe("bandsFingerprint", () => {
  it("gives the same fingerprint for the same features in another order", () => {
    const a = [square(0), square(20), square(40)];
    expect(bandsFingerprint(a)).toMatch(HASH);
    expect(bandsFingerprint([a[2]!, a[0]!, a[1]!])).toBe(bandsFingerprint(a));
  });

  it("changes with a one-vertex edit", () => {
    expect(bandsFingerprint([square(0), square(20, 1)])).not.toBe(
      bandsFingerprint([square(0), square(20)])
    );
  });

  it("changes with a band limit but not with a name or a row id", () => {
    const base = square(0);
    const renamed = { ...base, id: "row-9", properties: { ...base.properties, name: "other" } };
    const limited = { ...base, properties: { ...base.properties, elevationMax: 700 } };
    expect(bandsFingerprint([renamed])).toBe(bandsFingerprint([base]));
    expect(bandsFingerprint([limited])).not.toBe(bandsFingerprint([base]));
  });

  it("ignores key order inside properties and geometry", () => {
    const base = square(0);
    const shuffled: Feature<Geometry | null> = {
      geometry: base.geometry,
      properties: Object.fromEntries(Object.entries(base.properties!).reverse()),
      type: "Feature",
    };
    expect(bandsFingerprint([shuffled])).toBe(bandsFingerprint([base]));
  });

  it("changes with the zone limits the bands resolve to, which the first feature of a zone with limits decides", () => {
    const a = { ...square(0), properties: { ...square(0).properties, elevationMax: 650 } };
    const b = { ...square(20), properties: { ...square(20).properties, elevationMax: 700 } };
    // Same two features, but which one carries zone 2's limits depends on the order given
    expect(bandsFingerprint([a, b])).not.toBe(bandsFingerprint([b, a]));
  });

  /**
   * Golden values. A grid is stored under the fingerprint of the bands it was made from, on the dev box, and checked
   * by production: changing the canonical form (key order, number text, which properties count) changes these
   * values (or `TERRAIN_FORMAT_VERSION`, or the zone limits that enter the hash) and silently invalidates every
   * stored grid. Change them only on purpose, and re-upload the grids.
   */
  it("is stable across machines: pinned values for fixed features", () => {
    const multi: Feature<Geometry | null> = {
      type: "Feature",
      properties: { zone: "zone_3", elevationMin: 600.5, elevationMax: 1200, name: "ignored" },
      geometry: {
        type: "MultiPolygon",
        coordinates: [
          [
            [
              [-170, -10],
              [-160.25, -10],
              [-160.25, 5e-7],
              [-170, -10],
            ],
          ],
          [
            [
              [170, 20],
              [180, 20],
              [180, 30],
              [170, 20],
            ],
          ],
        ],
      },
    };
    const nullGeometry: Feature<Geometry | null> = {
      type: "Feature",
      properties: { "ixmap-subgroup": "Altitude-4" },
      geometry: null,
    };
    const notABand: Feature<Geometry | null> = {
      type: "Feature",
      properties: { name: "Capital", kind: "city" },
      geometry: { type: "Point", coordinates: [1, 2] },
    };
    expect(bandsFingerprint([square(0)])).toBe("4b169e4e4ea90bb1");
    expect(bandsFingerprint([multi, nullGeometry, square(0)])).toBe("b7e790b299d53883");
    expect(bandsFingerprint([notABand, nullGeometry, square(0), multi])).toBe("b7e790b299d53883");
  });
});

describe("terrain directory", () => {
  it("is not a name a raster layer can have, so it never meets a layer's tiles", () => {
    expect(RealmRasterLayerSchema.shape.id.safeParse("_terrain").success).toBe(false);
  });
});

describe("terrain file", () => {
  it("round-trips through encode and parse", () => {
    const g = grid();
    const back = parseTerrainFile(encodeTerrainFile(g));
    expect(back.width).toBe(8);
    expect(back.height).toBe(4);
    expect(Array.from(back.metres)).toEqual(Array.from(g.metres));
  });

  it("refuses a bad magic with a message naming it", () => {
    const body = Buffer.alloc(16 + 4 * 32);
    body.write("NOPE", 0, "latin1");
    expect(() => parseTerrainFile(gzipSync(body))).toThrow(/magic/i);
  });

  it("refuses a wrong-size header", () => {
    const body = Buffer.alloc(16 + 4 * 10);
    body.write("IXT1", 0, "latin1");
    body.writeUInt32LE(8, 4);
    body.writeUInt32LE(4, 8);
    expect(() => parseTerrainFile(gzipSync(body))).toThrow(/8.*4.*(size|bytes)/i);
  });

  it("refuses a body over the limit by saying so, not as corrupt", () => {
    const bytes = encodeTerrainFile(grid(64));
    expect(() => parseTerrainFile(bytes, 1000)).toThrow(/larger than the limit of 1000 bytes/);
  });

  it("refuses a truncated file", () => {
    const bytes = encodeTerrainFile(grid(64));
    expect(() => parseTerrainFile(bytes.subarray(0, bytes.length - 20))).toThrow(
      /truncated|corrupt/i
    );
    expect(() => parseTerrainFile(new Uint8Array(0))).toThrow(/truncated|corrupt|header/i);
  });
});

describe("store", () => {
  let dir: string;
  const previous = process.env.MAP_RASTER_DIR;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "terrain-store-"));
    process.env.MAP_RASTER_DIR = dir;
  });
  afterEach(() => {
    process.env.MAP_RASTER_DIR = previous;
    if (previous === undefined) delete process.env.MAP_RASTER_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it("round-trips a grid through save and load", async () => {
    const g = grid();
    const file = await saveSynthesizedTerrain("realm1", "0123456789abcdef", g);
    expect(file).toBe(path.join(dir, "realm1", "_terrain", "0123456789abcdef.f32.gz"));
    const back = await loadSynthesizedTerrain("realm1", "0123456789abcdef");
    expect(back?.width).toBe(8);
    expect(Array.from(back!.metres)).toEqual(Array.from(g.metres));
  });

  it("says whether a realm has a grid, without a fingerprint", async () => {
    expect(await hasSynthesizedTerrain("realm1")).toBe(false);
    expect(await hasSynthesizedTerrain("../x")).toBe(false);
    await saveSynthesizedTerrain("realm1", "0123456789abcdef", grid());
    expect(await hasSynthesizedTerrain("realm1")).toBe(true);
    expect(await hasSynthesizedTerrain("realm2")).toBe(false);
  });

  it("returns null for another fingerprint, so edited bands fall back to the ramp", async () => {
    await saveSynthesizedTerrain("realm1", "0123456789abcdef", grid());
    expect(await loadSynthesizedTerrain("realm1", "fedcba9876543210")).toBeNull();
    expect(await loadSynthesizedTerrain("realm2", "0123456789abcdef")).toBeNull();
  });

  it("returns null for a name that is not a fingerprint or realm id", async () => {
    expect(await loadSynthesizedTerrain("../x", "0123456789abcdef")).toBeNull();
    expect(await loadSynthesizedTerrain("realm1", "../../etc/passwd")).toBeNull();
    await expect(saveSynthesizedTerrain("realm1", "../evil", grid())).rejects.toThrow(
      /fingerprint/i
    );
  });

  it("keeps one file per realm and leaves no temporary file", async () => {
    await saveSynthesizedTerrain("realm1", "aaaaaaaaaaaaaaaa", grid());
    await saveSynthesizedTerrain("realm1", "bbbbbbbbbbbbbbbb", grid());
    await saveSynthesizedTerrain("realm2", "cccccccccccccccc", grid());
    expect(readdirSync(path.join(dir, "realm1", "_terrain"))).toEqual(["bbbbbbbbbbbbbbbb.f32.gz"]);
    expect(readdirSync(path.join(dir, "realm2", "_terrain"))).toEqual(["cccccccccccccccc.f32.gz"]);
    expect(await loadSynthesizedTerrain("realm1", "aaaaaaaaaaaaaaaa")).toBeNull();
  });

  it("removes the temporary files of interrupted saves", async () => {
    const terrain = path.join(dir, "realm1", "_terrain");
    mkdirSync(terrain, { recursive: true });
    writeFileSync(path.join(terrain, "aaaaaaaaaaaaaaaa.f32.gz.4242.tmp"), "half");
    await saveSynthesizedTerrain("realm1", "bbbbbbbbbbbbbbbb", grid());
    expect(readdirSync(terrain)).toEqual(["bbbbbbbbbbbbbbbb.f32.gz"]);
  });

  it("reports a read error other than a missing file, so it reaches the log", async () => {
    mkdirSync(path.join(dir, "realm1", "_terrain", "0123456789abcdef.f32.gz"), { recursive: true });
    await expect(loadSynthesizedTerrain("realm1", "0123456789abcdef")).rejects.toThrow(/EISDIR/);
  });

  it("throws a message naming the problem for a file that is corrupt on disk", async () => {
    const file = await saveSynthesizedTerrain("realm1", "0123456789abcdef", grid());
    expect(existsSync(file)).toBe(true);
    writeFileSync(file, Buffer.from("not gzip at all"));
    await expect(loadSynthesizedTerrain("realm1", "0123456789abcdef")).rejects.toThrow(
      /truncated|corrupt/i
    );
  });
});
