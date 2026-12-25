/**
 * @jest-environment node
 *
 * The map readout's months: read from the realm's climate file at the pinned point, moved to the point's height,
 * bent to the zone drawn there and rounded. A pin never fails because of them.
 */
jest.mock("~/env", () => ({
  env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test", CRON_ENABLED_JOBS: "" },
}));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual("~/lib/cache"),
  invalidateCache: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/server/modules/maps/realm-dem", () => ({ realmDemElevation: jest.fn() }));
jest.mock("~/lib/worldgen/climate-rules", () => {
  const actual = jest.requireActual("~/lib/worldgen/climate-rules");
  return { ...actual, zoneRuleOf: jest.fn(actual.zoneRuleOf) };
});

import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { RealmMapSettings } from "~/lib/maps/realm-map-settings";
import { CLIMATE_GRID, nearbyPixels } from "~/lib/worldgen/climate-grid";
import { zoneRuleOf, type ZoneRule } from "~/lib/worldgen/climate-rules";
import { createCallerFactory, createTRPCRouter } from "~/server/api/trpc";
import { pointQueryProcedures } from "~/server/api/routers/geo/core/point-queries";
import { realmClimateAt } from "~/server/modules/maps/realm-climate";
import { saveClimateFile } from "~/server/modules/maps/realm-climate-store";
import { realmDemElevation } from "~/server/modules/maps/realm-dem";

const REALM = "r_climate";
const VERSION = "abcdef0123456789";
const SEA = -32768;
const settings: RealmMapSettings = {
  climate: { version: VERSION, temperatureOffset: 0, precipitationScale: 1 },
};
const Cs: ZoneRule = { system: "trewartha", code: "Cs" };
const Ar: ZoneRule = { system: "trewartha", code: "Ar" };
const dem = realmDemElevation as jest.Mock;

interface Land {
  x: number;
  y: number;
  temps?: number[];
  rains?: number[];
  height?: number;
}

/** The pixel holding a point, and the centre of a pixel. */
const columnOf = (lng: number) => Math.floor(((lng + 180) / 360) * CLIMATE_GRID.width);
const rowOf = (lat: number) => Math.floor(((90 - lat) / 180) * CLIMATE_GRID.height);
const lngOf = (x: number) => -180 + (x + 0.5) / 2;
const latOf = (y: number) => 90 - (y + 0.5) / 2;

const flat = (value: number) => Array.from({ length: 12 }, () => value);

async function saveLand(...land: Land[]) {
  const { width, height, values } = CLIMATE_GRID;
  const grid = new Int16Array(width * height * values);
  for (let at = values - 1; at < grid.length; at += values) grid[at] = SEA;
  for (const { x, y, temps = flat(16.04), rains = flat(52), height: metres = 0 } of land) {
    const from = (y * width + x) * values;
    grid.set(
      temps.map((t) => Math.round(t * 10)),
      from
    );
    grid.set(rains, from + 12);
    grid[from + 24] = metres;
  }
  await saveClimateFile(REALM, VERSION, grid);
}

let dir: string;
let warn: jest.SpyInstance;
const previous = process.env.MAP_RASTER_DIR;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "point-climate-"));
  process.env.MAP_RASTER_DIR = dir;
  dem.mockReset().mockResolvedValue(null);
  warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  warn.mockRestore();
  if (previous === undefined) delete process.env.MAP_RASTER_DIR;
  else process.env.MAP_RASTER_DIR = previous;
  rmSync(dir, { recursive: true, force: true });
});

const at = { x: columnOf(10), y: rowOf(40) };
const read = (rule: ZoneRule | null = null, height: number | null = null, lng = 10, lat = 40) =>
  realmClimateAt(REALM, settings, lng, lat, rule, height);

describe("nearbyPixels", () => {
  it("starts at the pixel and goes outwards to two", () => {
    const pixels = nearbyPixels(100, 100);
    expect(pixels).toHaveLength(25);
    expect(pixels[0]).toEqual([100, 100]);
    const distances = pixels.map(([x, y]) => (x - 100) ** 2 + (y - 100) ** 2);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(Math.max(...distances)).toBe(8);
  });

  it("wraps at 180° and stops at the poles", () => {
    const pixels = nearbyPixels(0, 0);
    expect(pixels).toHaveLength(15);
    expect(pixels).toContainEqual([CLIMATE_GRID.width - 2, 0]);
    expect(pixels.every(([, y]) => y >= 0 && y < CLIMATE_GRID.height)).toBe(true);
    expect(nearbyPixels(5, CLIMATE_GRID.height - 1)).toHaveLength(15);
  });
});

describe("realmClimateAt", () => {
  it("rounds temperatures to 1 °C and rain to 10 mm, the means from unrounded values", async () => {
    await saveLand({ ...at, temps: [...flat(16.4).slice(0, 11), 18.4], rains: flat(54) });
    expect(await read()).toEqual({
      temps: [...flat(16).slice(0, 11), 18],
      rains: flat(50),
      meanTemperature: 17,
      annualRain: 650,
    });
  });

  it("is null at sea, with no setting and with a damaged file", async () => {
    await saveLand(at);
    expect(await read(null, null, -100, -30)).toBeNull();
    expect(await realmClimateAt(REALM, {}, 10, 40, null, null)).toBeNull();
    truncateSync(path.join(dir, REALM, "_climate", `${VERSION}.bin`), 100);
    expect(await read()).toBeNull();
  });

  it("is null when the recorded file is not there", async () => {
    expect(await read()).toBeNull();
  });

  it("uses the nearest land pixel within two for a sea pixel", async () => {
    await saveLand(
      { x: at.x + 2, y: at.y + 2, temps: flat(5) },
      { x: at.x - 1, y: at.y, temps: flat(9) }
    );
    expect((await read())?.meanTemperature).toBe(9);
  });

  it("wraps at 180°, and reads nothing three pixels away", async () => {
    await saveLand({ x: CLIMATE_GRID.width - 2, y: at.y, temps: flat(11) });
    expect((await read(null, null, lngOf(0), latOf(at.y)))?.meanTemperature).toBe(11);
    expect(await read(null, null, lngOf(1), latOf(at.y))).toBeNull();
  });

  it("reads a point 1,000 m above its pixel 6 or 7 °C colder", async () => {
    await saveLand({ ...at, temps: flat(20), height: 500 });
    expect((await read(null, 500))?.meanTemperature).toBe(20);
    expect([13, 14]).toContain((await read(null, 1500))?.meanTemperature);
    expect((await read(null, null))?.meanTemperature).toBe(20);
  });

  it("counts a height below sea level as 0", async () => {
    await saveLand({ ...at, temps: flat(20), height: 0 });
    expect((await read(null, -400))?.meanTemperature).toBe(20);
  });

  it("bends the same file to whichever zone is drawn", async () => {
    await saveLand(at);
    const dry = await read(Cs);
    const wet = await read(Ar);
    expect(wet!.annualRain).toBeGreaterThan(dry!.annualRain);
    expect(wet!.meanTemperature).toBeGreaterThanOrEqual(18);
    expect(dry!.meanTemperature).toBeLessThan(18);
  });

  it("puts a southern Cs reading's driest months from October to March", async () => {
    const south = { x: columnOf(10), y: rowOf(-35) };
    await saveLand(south);
    const { rains } = (await read(Cs, null, 10, -35))!;
    expect([9, 10, 11, 0, 1, 2]).toContain(rains.indexOf(Math.min(...rains)));
    expect([3, 4, 5, 6, 7, 8]).toContain(rains.indexOf(Math.max(...rains)));
  });
});

describe("getPointInfo monthly climate", () => {
  const caller = createCallerFactory(createTRPCRouter({ ...pointQueryProcedures }));
  const rainforest = {
    layerType: "climate",
    featureId: "c1",
    displayName: null,
    properties: { code: "Ar" },
    countryId: null,
  };

  const altitude = { ...rainforest, layerType: "altitudes", featureId: "a1", properties: {} };

  function ctx(layers: unknown[], map: RealmMapSettings = settings) {
    const db = {
      $transaction: (fn: (tx: unknown) => unknown) => fn(db),
      $executeRawUnsafe: jest.fn().mockResolvedValue(0),
      $queryRawUnsafe: jest.fn().mockResolvedValue(layers),
      realm: { findUnique: jest.fn().mockResolvedValue({ id: REALM, settings: { map } }) },
    };
    return {
      db,
      user: null,
      auth: null,
      rateLimitIdentifier: "test",
      headers: new Headers(),
    } as never;
  }

  const pin = (context: never) =>
    caller(context).getPointInfo({ lng: 10, lat: 40, realm: "climate" });

  it("fits the months to the zone found at the point, adding no read of the realm", async () => {
    await saveLand(at);
    const reads = async (map: RealmMapSettings) => {
      const context = ctx([rainforest], map);
      const info = await pin(context);
      const { db } = context as unknown as { db: { realm: { findUnique: jest.Mock } } };
      return { info, count: db.realm.findUnique.mock.calls.length };
    };
    const without = await reads({});
    const withClimate = await reads(settings);
    expect(withClimate.info.monthlyClimate?.meanTemperature).toBeGreaterThanOrEqual(18);
    expect(withClimate.count).toBe(without.count);
  });

  it("names a generated world's zone from its own code, which its colour need not tell", async () => {
    const tundra = { ...rainforest, properties: { code: "Ft", name: "Tundra", fill: "#b2b2b2" } };
    expect((await pin(ctx([tundra]))).climate).toEqual({
      climateId: "Ft",
      climateName: "Tundra (Ft)",
      color: "#b2b2b2",
    });
  });

  it("moves the months to the elevation model's height at the point", async () => {
    await saveLand({ ...at, temps: flat(20), height: 0 });
    dem.mockResolvedValue({ metres: 2000, approximate: false, belowSea: false });
    expect((await pin(ctx([altitude]))).monthlyClimate?.meanTemperature).toBe(7);
  });

  it("keeps the rest of the pin when the climate part fails", async () => {
    await saveLand(at);
    jest.mocked(zoneRuleOf).mockImplementationOnce(() => {
      throw new Error("unreadable zone");
    });
    const info = await pin(ctx([rainforest, altitude]));
    expect(info).toMatchObject({ monthlyClimate: null, monthlyClimateFailed: true });
    expect(info.elevation).not.toBeNull();
  });

  it("says the months could not be read, and answers the rest, when the file can't be read just now", async () => {
    mkdirSync(path.join(dir, REALM));
    writeFileSync(path.join(dir, REALM, "_climate"), "");
    const info = await pin(ctx([rainforest, altitude]));
    expect(info).toMatchObject({ monthlyClimate: null, monthlyClimateFailed: true });
    expect(info.climate).not.toBeNull();
    expect(info.elevation).not.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("is null for a realm with no climate file, which is no failure", async () => {
    for (const map of [{}, settings]) {
      expect(await pin(ctx([rainforest], map))).toMatchObject({
        monthlyClimate: null,
        monthlyClimateFailed: false,
      });
    }
  });

  const below = { metres: -200, approximate: false, belowSea: true };
  const political = { ...rainforest, layerType: "political", featureId: "p1", properties: {} };

  it("is null off a coast, under a climate and a political shape that run over the sea", async () => {
    await saveLand({ x: at.x + 1, y: at.y });
    dem.mockResolvedValue(below);
    expect((await pin(ctx([rainforest, political]))).monthlyClimate).toBeNull();
    expect((await pin(ctx([]))).monthlyClimate).toBeNull();
  });

  it("keeps a drawn depression below sea level, under an altitude shape", async () => {
    await saveLand(at);
    dem.mockResolvedValue(below);
    expect((await pin(ctx([rainforest, altitude]))).monthlyClimate).not.toBeNull();
  });

  it("keeps a coastal land pin whose pixel is sea", async () => {
    await saveLand({ x: at.x + 1, y: at.y });
    dem.mockResolvedValue({ metres: 20, approximate: false, belowSea: false });
    expect((await pin(ctx([rainforest]))).monthlyClimate).not.toBeNull();
  });

  it("without an elevation model, is at sea only where nothing is drawn", async () => {
    await saveLand(at);
    expect((await pin(ctx([]))).monthlyClimate).toBeNull();
    expect((await pin(ctx([political]))).monthlyClimate).not.toBeNull();
  });
});

/** PostGIS keeps a shape across 180° as slivers, so such a row comes back with its GeoJSON to be judged here. */
describe("getPointInfo across 180°", () => {
  const caller = createCallerFactory(createTRPCRouter({ ...pointQueryProcedures }));
  const across = {
    type: "Polygon",
    coordinates: [
      [
        [170, -10],
        [-170, -10],
        [-170, 0],
        [170, 0],
        [170, -10],
      ],
    ],
  };
  const row = (layerType: string, properties: object) => ({
    layerType,
    featureId: `${layerType}-1`,
    displayName: null,
    properties,
    countryId: layerType === "political" ? "metzetta" : null,
    wideGeometry: across,
  });
  const layers = [
    row("political", {}),
    row("climate", { code: "Ar" }),
    row("altitudes", { zoneName: "Coastal Lowlands" }),
  ];
  const province = { id: "s1", name: "Outer Isles", type: "province" };

  function ctx(subdivisions: object[] = []) {
    const db = {
      $transaction: (fn: (tx: unknown) => unknown) => fn(db),
      $executeRawUnsafe: jest.fn().mockResolvedValue(0),
      $queryRawUnsafe: jest.fn(async (sql: string) =>
        sql.includes("FROM subdivisions") ? subdivisions : layers
      ),
      realm: {
        findUnique: jest.fn().mockResolvedValue({ id: REALM, settings: { map: settings } }),
      },
      country: {
        findUnique: jest.fn().mockResolvedValue({
          id: "metzetta",
          name: "Metzetta",
          slug: "metzetta",
          flag: null,
        }),
      },
    };
    return {
      db,
      user: null,
      auth: null,
      rateLimitIdentifier: "test",
      headers: new Headers(),
    } as never;
  }

  const pin = (lng: number, lat: number, subdivisions?: object[]) =>
    caller(ctx(subdivisions)).getPointInfo({ lng, lat, realm: "climate" });
  const land = { x: columnOf(179.3), y: rowOf(-3.2) };

  it("reports the rows whose drawn shape holds the pin, with the fitted months", async () => {
    await saveLand(land);
    const info = await pin(179.3, -3.2);
    expect(info.country?.name).toBe("Metzetta");
    expect(info.climate).not.toBeNull();
    expect(info.elevation?.zoneName).toBe("Coastal Lowlands");
    expect(info.monthlyClimate?.meanTemperature).toBeGreaterThanOrEqual(18);
    expect(JSON.stringify(info)).not.toMatch(/Polygon|wideGeometry/);
  });

  it("drops the rows that only their slivers put at the pin, and calls it sea", async () => {
    await saveLand({ x: columnOf(20), y: rowOf(15) });
    for (const height of [null, { metres: -900, approximate: false, belowSea: true }]) {
      dem.mockResolvedValue(height);
      expect(await pin(20, 15)).toMatchObject({
        country: null,
        climate: null,
        elevation: null,
        subdivision: null,
        monthlyClimate: null,
      });
    }
  });

  it("finds the province past one that only its slivers put at the pin", async () => {
    const elsewhere = {
      ...across,
      coordinates: [across.coordinates[0]!.map(([x, y]) => [x, -y!])],
    };
    const info = await pin(-175, -5, [
      { id: "s0", name: "North Isles", type: "province", wideGeometry: elsewhere },
      { ...province, wideGeometry: across },
    ]);
    expect(info.subdivision).toEqual(province);
  });

  it("keeps a narrow province, which PostGIS has already judged", async () => {
    const info = await pin(-175, -5, [{ ...province, wideGeometry: null }]);
    expect(info.subdivision).toEqual(province);
  });
});
