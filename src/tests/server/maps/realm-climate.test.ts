/**
 * @jest-environment node
 *
 * A realm's climate run and its file: planned from the map's layers, saved beside the raster tiles, recorded in the
 * realm's map settings, and never written to the map itself.
 */
jest.mock("~/env", () => ({
  env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test", CRON_ENABLED_JOBS: "" },
}));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual("~/lib/cache"),
  invalidateCache: jest.fn().mockResolvedValue(undefined),
}));

import { mkdirSync, mkdtempSync, readdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { encodeTerrarium } from "~/lib/maps/dem";
import { RASTER_TILE_SIZE } from "~/lib/maps/raster-tiles";
import { parseRealmMapSettings, type RealmRasterLayer } from "~/lib/maps/realm-map-settings";
import { CLIMATE_GRID, CLIMATE_SEA } from "~/lib/worldgen/climate-grid";
import { fitMonths } from "~/lib/worldgen/climate-fit";
import type { ZoneRule } from "~/lib/worldgen/climate-rules";
import {
  applyRealmClimate,
  climateMisfits,
  countryClimate,
  planRealmClimate,
} from "~/server/modules/maps/realm-climate";
import {
  pruneClimateFiles,
  readClimateFile,
  readClimatePixel,
  saveClimateFile,
} from "~/server/modules/maps/realm-climate-store";
import { realmDrawnZones } from "~/server/modules/maps/realm-climate-zones";
import { readDemGrid } from "~/server/modules/maps/realm-dem";
import { atlasFakeDb } from "./atlas-fakes";

// A run takes up to 10 s under Jest and several times that on CI, and a test does up to four
jest.setTimeout(240_000);

/** A realm of its own per test: the drawn zones are cached by realm. */
let REALM = "";
let realms = 0;
const VERSION = "abcdef0123456789";
const LENGTH = CLIMATE_GRID.width * CLIMATE_GRID.height * CLIMATE_GRID.values;

const box = (west: number, south: number, east: number, north: number) => ({
  type: "Polygon",
  coordinates: [
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ],
  ],
});

let dir: string;
const previous = process.env.MAP_RASTER_DIR;
beforeEach(() => {
  REALM = `r_climate_${++realms}`;
  dir = mkdtempSync(path.join(tmpdir(), "realm-climate-"));
  process.env.MAP_RASTER_DIR = dir;
});
afterEach(() => {
  if (previous === undefined) delete process.env.MAP_RASTER_DIR;
  else process.env.MAP_RASTER_DIR = previous;
  rmSync(dir, { recursive: true, force: true });
});

/** Makes every read of the realm's climate fail with an error other than a missing file. */
function unreadable() {
  const folder = path.join(dir, REALM, "_climate");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(path.dirname(folder), { recursive: true });
  writeFileSync(folder, "");
}

const files = () => readdirSync(path.join(dir, REALM, "_climate")).sort();

describe("the climate file", () => {
  const grid = Int16Array.from({ length: LENGTH }, (_, i) => (i % 65000) - 32000);
  const file = () => path.join(dir, REALM, "_climate", `${VERSION}.bin`);

  it("reads back one pixel and the whole grid", async () => {
    await saveClimateFile(REALM, VERSION, grid);
    const pixel = 3 * CLIMATE_GRID.width + 5;
    const from = pixel * CLIMATE_GRID.values;
    expect(await readClimatePixel(REALM, VERSION, 5, 3)).toEqual(
      grid.slice(from, from + CLIMATE_GRID.values)
    );
    const whole = await readClimateFile(REALM, VERSION);
    expect(Buffer.from(whole!.buffer).equals(Buffer.from(grid.buffer))).toBe(true);
    expect(files()).toEqual([`${VERSION}.bin`]);
  });

  it("reads as null when it is missing, cut short, too long, or asked for past its edges", async () => {
    expect(await readClimatePixel(REALM, VERSION, 0, 0)).toBeNull();
    expect(await readClimateFile(REALM, VERSION)).toBeNull();
    await saveClimateFile(REALM, VERSION, grid);
    for (const [x, y] of [
      [-1, 0],
      [CLIMATE_GRID.width, 0],
      [0, CLIMATE_GRID.height],
      [0.5, 0],
    ]) {
      expect(await readClimatePixel(REALM, VERSION, x!, y!)).toBeNull();
    }
    for (const length of [LENGTH * 2 - 1, LENGTH * 2 + 2, 100]) {
      truncateSync(file(), length);
      expect(await readClimatePixel(REALM, VERSION, 0, 0)).toBeNull();
      expect(await readClimateFile(REALM, VERSION)).toBeNull();
    }
  });

  it("throws a read error that is not a missing file", async () => {
    mkdirSync(file(), { recursive: true });
    await expect(readClimateFile(REALM, VERSION)).rejects.toMatchObject({ code: "EISDIR" });
    unreadable();
    await expect(readClimatePixel(REALM, VERSION, 0, 0)).rejects.toMatchObject({ code: "ENOTDIR" });
  });

  it("never leaves the realm's folder", async () => {
    await expect(saveClimateFile("../x", VERSION, grid)).rejects.toThrow("Not a valid");
    await expect(saveClimateFile(REALM, "../../x", grid)).rejects.toThrow("Not a valid");
    expect(await readClimatePixel("../x", VERSION, 0, 0)).toBeNull();
    expect(await readClimateFile(REALM, "../../x")).toBeNull();
    await expect(pruneClimateFiles("../x", [])).resolves.toBeUndefined();
  });
});

const dem: RealmRasterLayer = {
  id: "dem",
  label: "Elevation",
  kind: "dem",
  version: VERSION,
  maxZoom: 5,
};

/** One tile of the model at `<version>/<...folders>/<y>.webp`, every pixel at `metres`. */
async function storeTile(folders: string[], y: number, metres: number): Promise<void> {
  const rgb = new Uint8Array(RASTER_TILE_SIZE * RASTER_TILE_SIZE * 3);
  for (let i = 0; i < rgb.length; i += 3) encodeTerrarium(metres, rgb, i);
  const tileDir = path.join(dir, REALM, "dem", VERSION, ...folders);
  mkdirSync(tileDir, { recursive: true });
  await sharp(rgb, { raw: { width: RASTER_TILE_SIZE, height: RASTER_TILE_SIZE, channels: 3 } })
    .webp({ lossless: true })
    .toFile(path.join(tileDir, `${y}.webp`));
}

/** The eight flat z2 tiles, each holding its own height. */
async function storeDem(metres: (x: number, y: number) => number): Promise<void> {
  for (const y of [1, 2]) {
    for (let x = 0; x < 4; x++) await storeTile(["flat", "2", String(x)], y, metres(x, y));
  }
}

describe("the elevation model as a grid", () => {
  it("is the eight flat z2 tiles side by side", async () => {
    await storeDem((x, y) => y * 1000 + x);
    const grid = (await readDemGrid(REALM, dem))!;
    expect([grid.width, grid.height]).toEqual([1024, 512]);
    expect(grid.metres[0]).toBe(1000);
    expect(grid.metres[1023]).toBe(1003);
    expect(grid.metres[256 * 1024 + 300]).toBe(2001);
  });

  it("composes the flat tiles of a model built without them, from its Mercator tiles", async () => {
    // A model from before dem-2: Mercator tiles only, all sixteen of zoom 2
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) await storeTile(["2", String(x)], y, y * 1000 + x);
    }
    const grid = (await readDemGrid(REALM, dem))!;
    expect([grid.width, grid.height]).toEqual([1024, 512]);
    // The top row is past the Mercator edge, so it repeats the first row of tiles
    expect(grid.metres[0]).toBe(0);
    expect(grid.metres[255 * 1024]).toBe(1000);
    expect(grid.metres[256 * 1024 + 300]).toBe(2001);
    expect(grid.metres[511 * 1024 + 1023]).toBe(3003);
  });

  it("is null when a tile is missing or damaged", async () => {
    await storeDem(() => 0);
    writeFileSync(path.join(dir, REALM, "dem", VERSION, "flat", "2", "3", "2.webp"), "nonsense");
    expect(await readDemGrid(REALM, dem)).toBeNull();
    rmSync(path.join(dir, REALM, "dem", VERSION, "flat", "2", "3", "2.webp"));
    expect(await readDemGrid(REALM, dem)).toBeNull();
  });
});

function realmDb(settings: object = {}) {
  const db = atlasFakeDb();
  db.realm.rows.push({ id: REALM, settings: { map: settings }, physicalVersion: 1, mapVersion: 1 });
  const feature = (layerType: string, featureId: string, geometry: object, properties: object) => ({
    realmId: REALM,
    layerType,
    featureId,
    geometry,
    properties,
    isActive: true,
  });
  db.mapLayer.rows.push(
    feature("background", "land", box(-40, -30, 40, 50), {}),
    feature("climate", "dry", box(-40, -30, 0, 50), { climateId: "Bw" })
  );
  return db;
}

const stored = (db: any) => parseRealmMapSettings(db.realm.rows[0].settings).climate;
const layerWrites = (db: any) =>
  db.calls.filter(
    (call: string) => call.startsWith("mapLayer.") && !/\.(find|count|groupBy)/.test(call)
  );

describe("a realm's climate run", () => {
  it("gives a year to drawn shapes smaller than a mask pixel, in every layer and at 180°", async () => {
    const db = realmDb();
    // Each 0.01° across and clear of every centre of the 4096 mask
    const speck = (lng: number, lat: number) => box(lng, lat, lng + 0.01, lat + 0.01);
    const parts = [speck(120.2, 10.2), speck(-120.2, -10.2)].map((part) => part.coordinates);
    const drawn = (layerType: string, featureId: string, geometry: object) => ({
      realmId: REALM,
      layerType,
      featureId,
      geometry,
      properties: {},
      isActive: true,
    });
    db.mapLayer.rows.push(
      drawn("altitudes", "speck", speck(100.2, 10.2)),
      drawn("political", "pair", { type: "MultiPolygon", coordinates: parts }),
      drawn("background", "seam", speck(179.99, 10.2)),
      drawn("political", "empty", { type: "Polygon", coordinates: [[]] })
    );
    const { grid } = (await planRealmClimate(db, REALM))!;
    const height = (lng: number, lat: number) => {
      const at = Math.floor((90 - lat) * 2) * CLIMATE_GRID.width + Math.floor((lng + 180) * 2);
      return grid[at * CLIMATE_GRID.values + 24];
    };
    expect([
      height(100.2, 10.2),
      height(120.2, 10.2),
      height(-120.2, -10.2),
      height(179.99, 10.2),
    ]).toEqual([0, 0, 0, 0]);
  });

  it("gives a year to drawn land smaller than a pixel of the 1024 land mask", async () => {
    const db = realmDb();
    db.mapLayer.rows.push({
      realmId: REALM,
      layerType: "political",
      featureId: "islet",
      geometry: box(100.2, 10.2, 100.3, 10.3),
      properties: {},
      isActive: true,
    });
    const { grid } = (await planRealmClimate(db, REALM))!;
    const pixel = (90 - 10.25) * 2 - 0.5;
    const column = (100.25 + 180) * 2 - 0.5;
    const height = grid[(pixel * CLIMATE_GRID.width + column) * CLIMATE_GRID.values + 24];
    expect(height).toBe(0);
  });

  it("saves and records the climate once, is unchanged on the same map, and rebuilds a lost file", async () => {
    const db = realmDb();
    const plan = (await planRealmClimate(db, REALM))!;
    expect(plan).toMatchObject({ changed: true, previous: undefined });
    expect(plan.version).toMatch(/^[a-f0-9]{16}$/);
    expect(stored(db)).toBeUndefined();

    await applyRealmClimate(db, REALM, plan);
    expect(stored(db)).toEqual({ version: plan.version, ...plan.settings });
    expect(files()).toEqual([`${plan.version}.bin`]);
    expect(db.realm.rows[0].mapVersion).toBe(2);

    const again = (await planRealmClimate(db, REALM))!;
    expect(again).toMatchObject({ changed: false, version: plan.version, previous: plan.version });
    await applyRealmClimate(db, REALM, again);
    expect(db.realm.rows[0].mapVersion).toBe(2);
    expect(layerWrites(db)).toEqual([]);

    rmSync(path.join(dir, REALM, "_climate", `${plan.version}.bin`));
    expect((await planRealmClimate(db, REALM))!.changed).toBe(true);

    // Not known to be there: written again rather than failing the run
    unreadable();
    expect((await planRealmClimate(db, REALM))!.changed).toBe(true);
  });

  it("keeps the realm's recorded warmth and rainfall where the search finds nothing clearly better", async () => {
    const recorded = { version: VERSION, temperatureOffset: -3, precipitationScale: 1.25 };
    const db = realmDb({ climate: recorded });
    // No zones drawn, so every pair fits alike
    db.mapLayer.rows.splice(1);
    const { settings } = (await planRealmClimate(db, REALM))!;
    expect(settings).toEqual({ temperatureOffset: -3, precipitationScale: 1.25 });
  });

  it("keeps only the current and previous versions", async () => {
    const db = realmDb();
    const grid = new Int16Array(LENGTH);
    const settings = { temperatureOffset: 0, precipitationScale: 1 };
    const versions = ["1".repeat(16), "2".repeat(16), "3".repeat(16)];
    for (const [i, version] of versions.entries()) {
      const previous = versions[i - 1];
      await applyRealmClimate(db, REALM, { version, previous, settings, grid, changed: true });
    }
    expect(files()).toEqual([`${versions[1]}.bin`, `${versions[2]}.bin`]);
    expect(stored(db)?.version).toBe(versions[2]);
    expect(layerWrites(db)).toEqual([]);
  });

  it("is null for a realm with no land, and fails on an elevation model it cannot read", async () => {
    const empty = realmDb();
    empty.mapLayer.rows.splice(0);
    expect(await planRealmClimate(empty, REALM)).toBeNull();
    empty.mapLayer.rows.push({ ...realmDb().mapLayer.rows[1] });
    expect(await planRealmClimate(empty, REALM)).toBeNull();

    await expect(planRealmClimate(realmDb({ rasterLayers: [dem] }), REALM)).rejects.toThrow(
      "elevation"
    );
  });
});

describe("what the run reads", () => {
  /** Temperature in January at a point, as stored (tenths of a degree). */
  const warmthAt = (grid: Int16Array, lng: number, lat: number) => {
    const x = Math.floor((lng + 180) * 2);
    const y = Math.floor((90 - lat) * 2);
    return grid[(y * CLIMATE_GRID.width + x) * CLIMATE_GRID.values]!;
  };
  const heightAt = (grid: Int16Array, lng: number, lat: number) => {
    const x = Math.floor((lng + 180) * 2);
    const y = Math.floor((90 - lat) * 2);
    return grid[(y * CLIMATE_GRID.width + x + 1) * CLIMATE_GRID.values - 1];
  };

  it("carries the elevation model's heights into the stored grid", async () => {
    await storeDem(() => 3000);
    const flat = (await planRealmClimate(realmDb(), REALM))!;
    const high = (await planRealmClimate(realmDb({ rasterLayers: [dem] }), REALM))!;
    expect(heightAt(flat.grid, 20, 10)).toBe(0);
    expect(heightAt(high.grid, 20, 10)).toBe(3000);
    expect(warmthAt(high.grid, 20, 10)).toBeLessThan(warmthAt(flat.grid, 20, 10));
    expect(high.version).not.toBe(flat.version);
  });

  it("finds the land of a realm that has only altitude bands", async () => {
    const db = realmDb();
    db.mapLayer.rows.splice(0, db.mapLayer.rows.length, {
      realmId: REALM,
      layerType: "altitudes",
      featureId: "band",
      geometry: box(0, 0, 30, 30),
      properties: { zone: "zone_1" },
      isActive: true,
    });
    const plan = await planRealmClimate(db, REALM);
    expect(plan).not.toBeNull();
    expect(plan!.changed).toBe(true);
  });
});

describe("the drawn zones", () => {
  const pixel = (lng: number, lat: number) =>
    Math.floor((90 - lat) * 2) * CLIMATE_GRID.width + Math.floor((lng + 180) * 2);
  const ruleAt = async (db: any, lng: number) => {
    const { grid, rules } = await realmDrawnZones(db, REALM);
    const value = grid[pixel(lng, 10)]!;
    return value === 0 ? null : rules[value - 1];
  };

  it("holds each pixel's rule, and none where nothing is drawn", async () => {
    const db = realmDb();
    expect(await ruleAt(db, -20)).toEqual({ system: "trewartha", code: "Bw" });
    expect(await ruleAt(db, 20)).toBeNull();
    expect(layerWrites(db)).toEqual([]);
  });

  it("shows an edited zone as soon as the physical map's version moves, or the climate key does", async () => {
    const db = realmDb();
    await realmDrawnZones(db, REALM);
    db.mapLayer.rows[1].properties = { climateId: "Cf" };
    expect((await ruleAt(db, -20))?.code).toBe("Bw");
    db.realm.rows[0].physicalVersion = 2;
    expect((await ruleAt(db, -20))?.code).toBe("Cf");

    db.realm.rows[0].settings = {
      map: {
        climateKey: { system: "Own", zones: [{ code: "Zz", name: "Odd", color: "#000000" }] },
      },
    };
    db.mapLayer.rows[1].properties = { climateId: "Zz" };
    expect(await ruleAt(db, -20)).toBeNull();
  });
});

it("refuses to draw a realm's zones from part of its map", async () => {
  const feature = { geometry: null, properties: {} };
  const db: any = {
    realm: { findUnique: async () => ({ settings: {}, physicalVersion: 1 }) },
    mapLayer: { findMany: async () => Array.from({ length: 50_001 }, () => feature) },
  };
  await expect(realmDrawnZones(db, "r_too_big")).rejects.toThrow("50000");
});

describe("a country's climate", () => {
  interface Land {
    lng: number;
    lat: number;
    /** every month's temperature, °C */
    temp: number;
    /** every month's rain, mm */
    rain: number;
  }
  const settings = {
    climate: { version: VERSION, temperatureOffset: 0, precipitationScale: 1 },
  };

  async function saveLand(realmId: string, land: Land[]) {
    const { width, height, values } = CLIMATE_GRID;
    const grid = new Int16Array(width * height * values);
    for (let at = values - 1; at < grid.length; at += values) grid[at] = CLIMATE_SEA;
    for (const { lng, lat, temp, rain } of land) {
      const x = Math.floor((lng + 180) * 2);
      const y = Math.floor((90 - lat) * 2);
      const from = (y * width + x) * values;
      grid.fill(temp * 10, from, from + 12);
      grid.fill(rain, from + 12, from + 24);
      grid[from + 24] = 2000;
    }
    await saveClimateFile(realmId, VERSION, grid);
  }

  /** A database whose climate layer holds these zones. Each test has its own realm: the zones are cached by realm. */
  const zonesDb = (...zones: [code: string, geometry: object][]): any => ({
    realm: { findUnique: async () => ({ settings: {}, physicalVersion: 1 }) },
    mapLayer: {
      findMany: async () =>
        zones.map(([climateId, geometry]) => ({ geometry, properties: { climateId } })),
    },
  });

  /** The yearly mean and rain of a flat year once bent to a zone, unrounded. */
  function bent(code: string, temp: number, rain: number, southern = false) {
    const rule: ZoneRule = { system: "trewartha", code };
    const fitted = fitMonths(
      rule,
      Array.from({ length: 12 }, () => temp),
      Array.from({ length: 12 }, () => rain),
      southern
    );
    const sum = (months: Float64Array) => months.reduce((all, value) => all + value, 0);
    return { temp: sum(fitted.temps) / 12, rain: sum(fitted.rains) };
  }

  const answer = (temp: number, rain: number) => ({
    meanTemperature: Math.round(temp),
    annualRain: Math.round(rain / 10) * 10,
  });

  const shape = (geometry: object) => geometry as never;

  it("averages its pixels by area, each bent to the zone drawn there, with no height correction", async () => {
    // Two pixels of one zone on the equator and one of another beside them
    await saveLand(
      "c_two",
      [0.25, 0.75, 1.25].map((lng) => ({ lng, lat: 0.25, temp: 20, rain: 100 }))
    );
    const db = zonesDb(["Ar", box(0, 0, 1, 0.5)], ["Dc", box(1, 0, 1.5, 0.5)]);
    const [ar, dc] = [bent("Ar", 20, 100), bent("Dc", 20, 100)];
    const found = await countryClimate(
      db,
      "c_two",
      settings,
      shape(box(0, 0, 1.5, 0.5)),
      [0.75, 0.25]
    );

    expect(found).toEqual(answer((2 * ar.temp + dc.temp) / 3, (2 * ar.rain + dc.rain) / 3));
    expect(found).not.toEqual(answer(20, 1200));
  });

  it("weighs a pixel by the cosine of its latitude, and rounds only the answer", async () => {
    await saveLand("c_weight", [
      { lng: 0.25, lat: 0.25, temp: 30, rain: 100 },
      { lng: 0.25, lat: 60.25, temp: 0, rain: 401 },
    ]);
    const geometry = {
      type: "MultiPolygon",
      coordinates: [box(0, 0, 0.5, 0.5).coordinates, box(0, 60, 0.5, 60.5).coordinates],
    };
    const north = Math.cos((60.25 * Math.PI) / 180);
    const south = Math.cos((0.25 * Math.PI) / 180);
    const found = await countryClimate(
      zonesDb(),
      "c_weight",
      settings,
      shape(geometry),
      [0.25, 30]
    );
    expect(found).toEqual(
      answer((30 * south) / (south + north), (1200 * south + 4812 * north) / (south + north))
    );
  });

  it("uses the centroid's pixel for a country with no pixel centre of its own", async () => {
    await saveLand("c_tiny", [{ lng: 10.25, lat: 10.25, temp: 20, rain: 100 }]);
    const db = zonesDb(["Ar", box(10, 10, 10.5, 10.5)]);
    const expected = bent("Ar", 20, 100);
    const speck = shape(box(10.05, 10.05, 10.1, 10.1));
    expect(await countryClimate(db, "c_tiny", settings, speck, [10.07, 10.07])).toEqual(
      answer(expected.temp, expected.rain)
    );
    // Its centroid at sea, one pixel from that land: the land's zone, not the sea pixel's
    expect(await countryClimate(db, "c_tiny", settings, speck, [10.75, 10.25])).toEqual(
      answer(expected.temp, expected.rain)
    );
    // No land by its centroid, or anywhere in the country
    const elsewhere = shape(box(50.05, 50.05, 50.1, 50.1));
    expect(await countryClimate(db, "c_tiny", settings, elsewhere, [50, 50])).toBeNull();
  });

  it("bends an island that covers no pixel centre to the zone drawn on it, or else to the nearest one", async () => {
    const speck = box(10.05, 10.05, 10.1, 10.1);
    const read = async (realmId: string, ...zones: [code: string, geometry: object][]) => {
      await saveLand(realmId, [{ lng: 10.25, lat: 10.25, temp: 20, rain: 100 }]);
      return countryClimate(zonesDb(...zones), realmId, settings, shape(speck), [10.07, 10.07]);
    };
    const beside = box(10.5, 10, 11, 10.5);
    const [ar, dc] = [bent("Ar", 20, 100), bent("Dc", 20, 100)];
    expect(await read("c_islet", ["Ar", speck], ["Dc", beside])).toEqual(answer(ar.temp, ar.rain));
    // The same islet as a map past 180° stores it
    const turned = box(370.05, 10.05, 370.1, 10.1);
    expect(await read("c_turned", ["Ar", turned])).toEqual(answer(ar.temp, ar.rain));
    expect(await read("c_beside", ["Dc", beside])).toEqual(answer(dc.temp, dc.rain));
    // Highland has no rule: its islet keeps the model's months, whatever is drawn beside it
    expect(await read("c_high", ["H", speck], ["Dc", beside])).toEqual(answer(20, 1200));
    // Nothing drawn within two pixels
    expect(await read("c_bare", ["Ar", box(20, 10, 21, 11)])).toEqual(answer(20, 1200));
  });

  it("averages only its own pixels across 180°", async () => {
    await saveLand("c_seam", [
      { lng: 179.75, lat: 0.25, temp: 10, rain: 50 },
      { lng: -179.75, lat: 0.25, temp: 12, rain: 70 },
      { lng: 0.25, lat: 0.25, temp: 40, rain: 900 },
    ]);
    const db = zonesDb(["Aw", box(0, 0, 1, 0.5)]);
    const found = await countryClimate(
      db,
      "c_seam",
      settings,
      shape(box(179.5, 0, -179.5, 0.5)),
      [180, 0.25]
    );
    expect(found).toEqual({ meanTemperature: 11, annualRain: 720 });
  });

  it("tries each part of a scattered country when its centroid finds no land, the largest first", async () => {
    await saveLand("c_apart", [
      { lng: 20.25, lat: 0.25, temp: 10, rain: 50 },
      { lng: 40.25, lat: 0.25, temp: 20, rain: 100 },
    ]);
    const db = zonesDb();
    // Two parts that cover no pixel centre, the second the larger one, and a centroid at sea between them
    const parts = (first: number, second: number) =>
      shape({
        type: "MultiPolygon",
        coordinates: [
          box(20.05, 0.05, 20.05 + first, 0.05 + first).coordinates,
          box(40.05, 0.05, 40.05 + second, 0.05 + second).coordinates,
        ],
      });
    const read = (geometry: never) => countryClimate(db, "c_apart", settings, geometry, [30, 0.25]);
    expect(await read(parts(0.05, 0.1))).toEqual({ meanTemperature: 20, annualRain: 1200 });
    expect(await read(parts(0.1, 0.05))).toEqual({ meanTemperature: 10, annualRain: 600 });
  });

  it("is null without a climate run, and fails when the zones cannot be read", async () => {
    const speck = shape(box(10, 10, 10.5, 10.5));
    const read = (db: any, realmId: string, recorded: object = settings) =>
      countryClimate(db, realmId, recorded, speck, [10.25, 10.25]);
    expect(await read(zonesDb(), "c_none", {})).toBeNull();

    await saveLand("c_failed", [{ lng: 10.25, lat: 10.25, temp: 20, rain: 100 }]);
    const db = zonesDb();
    db.mapLayer.findMany = async () => {
      throw new Error("database down");
    };
    await expect(read(db, "c_failed")).rejects.toThrow("database down");
  });

  it("is null for a missing or damaged climate file, and says so once", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const speck = shape(box(10, 10, 10.5, 10.5));
    const read = (realmId: string) =>
      countryClimate(zonesDb(), realmId, settings, speck, [10.25, 10.25]);

    expect(await read("c_gone")).toBeNull();
    expect(await read("c_gone")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);

    await saveLand("c_cut", [{ lng: 10.25, lat: 10.25, temp: 20, rain: 100 }]);
    truncateSync(path.join(dir, "c_cut", "_climate", `${VERSION}.bin`), 100);
    expect(await read("c_cut")).toBeNull();
    expect(await read("c_cut")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe("the places where a drawn zone looks unlikely", () => {
  /** A rainforest drawn where the stored months are those of an ice cap: far past the listing's stretch. */
  const recorded = { climate: { version: VERSION, temperatureOffset: 0, precipitationScale: 1 } };
  /** 1° patches as [west, south, width in degrees]. */
  type Patch = readonly [west: number, south: number, across: number];
  const outline = ([west, south, across]: Patch) => box(west, south, west + across, south + 1);

  /** The patches as stored land, with a rainforest drawn on each. Each test has its own realm: answers are cached. */
  async function misfitDb(realmId: string, patches: Patch[]): Promise<any> {
    const { width, height, values } = CLIMATE_GRID;
    const grid = new Int16Array(width * height * values);
    for (let at = values - 1; at < grid.length; at += values) grid[at] = CLIMATE_SEA;
    for (const [west, south, across] of patches) {
      for (let y = (90 - south - 1) * 2; y < (90 - south) * 2; y++) {
        for (let dx = 0; dx < across * 2; dx++) {
          const from = (y * width + (((west + 180) * 2 + dx) % width)) * values;
          grid.fill(-200, from, from + 12);
          grid.fill(10, from + 12, from + 24);
          grid[from + 24] = 0;
        }
      }
    }
    await saveClimateFile(realmId, VERSION, grid);
    const db = atlasFakeDb();
    db.realm.rows.push({ id: realmId, settings: { map: recorded }, physicalVersion: 1 });
    patches.forEach((patch, i) =>
      db.mapLayer.rows.push({
        realmId,
        layerType: "climate",
        featureId: `zone_${i}`,
        geometry: outline(patch),
        properties: { climateId: "Ar" },
        isActive: true,
      })
    );
    return db;
  }

  it("lists two separate patches, the largest first, by approximate area", async () => {
    const db = await misfitDb("m_two", [
      [10, 0, 1],
      [30, 0, 3],
    ]);
    const found = await climateMisfits(db, "m_two");
    expect(found.total).toBe(2);
    expect(found.places.map((place) => [place.code, place.reason, place.areaKm2])).toEqual([
      ["Ar", "colder", 37_000],
      ["Ar", "colder", 12_000],
    ]);
    expect(found.places[0]!.lng).toBeGreaterThan(30);
    expect(found.places[0]!.lng).toBeLessThan(33);
    expect(new Set(found.places.map((place) => place.id)).size).toBe(2);
    expect(layerWrites(db)).toEqual([]);
  });

  it("makes one entry of a patch across 180°, with its point inside it", async () => {
    const across = await misfitDb("m_seam", [
      [178, 0, 2],
      [-180, 0, 1],
    ]);
    const found = await climateMisfits(across, "m_seam");
    expect(found.total).toBe(1);
    const { lng, lat } = found.places[0]!;
    expect(Math.abs(lng)).toBeGreaterThan(178);
    expect(lat).toBeGreaterThan(0);
    expect(lat).toBeLessThan(1);
  });

  it("shows at most 50 places and counts them all", async () => {
    const patches = Array.from({ length: 60 }, (_, i): Patch => [-120 + i * 3, 0, 1]);
    const found = await climateMisfits(await misfitDb("m_many", patches), "m_many");
    expect(found.total).toBe(60);
    expect(found.places).toHaveLength(50);
  });

  it("changes its answer when a zone is edited", async () => {
    const db = await misfitDb("m_edit", [[10, 0, 1]]);
    expect((await climateMisfits(db, "m_edit")).total).toBe(1);
    db.mapLayer.rows[0].properties = { climateId: "Fi" };
    db.realm.rows[0].physicalVersion = 2;
    expect(await climateMisfits(db, "m_edit")).toEqual({ total: 0, places: [] });
  });

  it("works the list out once for the same map", async () => {
    const db = await misfitDb("m_cache", [[10, 0, 1]]);
    const first = await climateMisfits(db, "m_cache");
    rmSync(path.join(dir, "m_cache"), { recursive: true });
    expect(await climateMisfits(db, "m_cache")).toEqual(first);
  });

  it("is empty without a climate run, without its file, and when the zones cannot be read", async () => {
    const none = { total: 0, places: [] };
    const db = await misfitDb("m_none", [[10, 0, 1]]);
    db.realm.rows[0].settings = {};
    expect(await climateMisfits(db, "m_none")).toEqual(none);

    db.realm.rows[0].settings = { map: recorded };
    rmSync(path.join(dir, "m_none"), { recursive: true });
    expect(await climateMisfits(db, "m_none")).toEqual(none);

    const broken = await misfitDb("m_broken", [[10, 0, 1]]);
    broken.mapLayer.findMany = async () => {
      throw new Error("database down");
    };
    const warned = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await climateMisfits(broken, "m_broken")).toEqual(none);
    expect(warned).toHaveBeenCalled();
    warned.mockRestore();
  });
});
