/**
 * @jest-environment node
 *
 * A realm's stored drainage: written once per elevation version, read by "Generate rivers here" without a height
 * grid, never read against another version, and never offering a river the realm already has.
 */
jest.mock("~/env", () => ({
  env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test", CRON_ENABLED_JOBS: "" },
}));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/server/modules/maps/realm-water-routes", () => ({
  notifyRealmFeatures: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/server/modules/maps/map-change-log", () => ({
  withMapChange: jest.fn(
    async (
      _db: unknown,
      _change: unknown,
      _t: unknown,
      write: () => Promise<{ result: unknown }>
    ) => ({
      result: (await write()).result,
      changeId: "c1",
    })
  ),
}));

import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { withRealmMapSettings } from "~/lib/maps/realm-map-settings";
import { withMapChange } from "~/server/modules/maps/map-change-log";
import {
  applyGeneratedHydrology,
  drainageLinesIn,
  ensureRealmDrainage,
  hydrologyNear,
} from "~/server/modules/maps/realm-drainage";

const REALM = "realm_drain";
const V1 = "aaaaaaaaaaaaaaaa";
const V2 = "bbbbbbbbbbbbbbbb";
const W = 32;
const H = 16;

/** Sea west of x = 8; land rising 10 m a column to the east. */
function valley() {
  const metres = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) metres[y * W + x] = x < 8 ? -100 : x * 10;
  return { width: W, height: H, metres };
}

function dbWith(version: string, rivers: Array<Array<[number, number]>> = []) {
  const settings = withRealmMapSettings(
    {},
    { rasterLayers: [{ id: "dem", label: "Elevation", kind: "dem", version, maxZoom: 6 }] }
  );
  return {
    realm: { findUnique: jest.fn().mockResolvedValue({ settings }) },
    namedRiver: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          rivers.map((coordinates) => ({ geometry: { type: "LineString", coordinates } }))
        ),
      createManyAndReturn: jest.fn(async ({ data }: { data: unknown[] }) =>
        data.map((_, i) => ({ id: `r${i}` }))
      ),
    },
    namedLake: {
      findMany: jest.fn().mockResolvedValue([]),
      createManyAndReturn: jest.fn(async ({ data }: { data: unknown[] }) =>
        data.map((_, i) => ({ id: `l${i}` }))
      ),
    },
  } as unknown as PrismaClient & {
    namedRiver: { createManyAndReturn: jest.Mock };
  };
}

// one pixel of this grid is ~1.5 million km², so every land pixel two columns in is a river
const near = { center: [-20, 0] as [number, number], radiusKm: 4000, minAreaKm2: 2_000_000 };

describe("a realm's stored drainage", () => {
  const previous = process.env.MAP_RASTER_DIR;
  let dir = "";
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "drainage-"));
    process.env.MAP_RASTER_DIR = dir;
    await ensureRealmDrainage(REALM, V1, valley());
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    process.env.MAP_RASTER_DIR = previous;
    if (previous === undefined) delete process.env.MAP_RASTER_DIR;
  });

  it("is written once per elevation version, keeping the version the realm still records", async () => {
    expect(await ensureRealmDrainage(REALM, V1, valley())).toBe(false);
    expect(await ensureRealmDrainage(REALM, V2, valley(), V1)).toBe(true);
    expect(readdirSync(path.join(dir, REALM, "_drainage")).sort()).toEqual([
      `${V1}.json.gz`,
      `${V2}.json.gz`,
    ]);
  });

  it("is missing for an elevation version it was not worked out from", async () => {
    expect(await hydrologyNear(dbWith("cccccccccccccccc"), REALM, near)).toEqual({
      status: "missing",
    });
  });

  it("offers rivers near the point, running down to the sea, inside ±180", async () => {
    const preview = await hydrologyNear(dbWith(V1), REALM, near);
    if (preview.status !== "ready") throw new Error("expected drainage");
    expect(preview.rivers.length).toBeGreaterThan(0);
    for (const river of preview.rivers) {
      expect(river.coordinates.length).toBeGreaterThanOrEqual(2);
      for (const [lng, lat] of river.coordinates) {
        expect(Math.abs(lng)).toBeLessThanOrEqual(180);
        expect(Math.abs(lat)).toBeLessThanOrEqual(90);
      }
      // downhill: westward, toward the sea
      expect(river.coordinates.at(-1)![0]).toBeLessThan(river.coordinates[0]![0]);
    }
  });

  it("serves the drainage lines through a view for a drawn river to follow, and none outside it", async () => {
    const view = {
      bbox: [-180, -90, 180, 90] as [number, number, number, number],
      minAreaKm2: 2_000_000,
    };
    const lines = await drainageLinesIn(dbWith(V1), REALM, view);
    if (lines.status !== "ready") throw new Error("expected drainage");
    expect(lines.lines.length).toBeGreaterThan(0);
    // source to mouth: downhill, westward
    for (const line of lines.lines) expect(line.at(-1)![0]).toBeLessThan(line[0]![0]);
    const sea = await drainageLinesIn(dbWith(V1), REALM, { ...view, bbox: [-180, -90, -170, 90] });
    expect(sea).toEqual({ status: "ready", lines: [] });
  });

  it("does not offer a river along one the realm already has", async () => {
    const all = await hydrologyNear(dbWith(V1), REALM, near);
    if (all.status !== "ready") throw new Error("expected drainage");
    const taken = all.rivers[0]!.coordinates;
    const rest = await hydrologyNear(dbWith(V1, [taken]), REALM, near);
    if (rest.status !== "ready") throw new Error("expected drainage");
    const key = (c: [number, number][]) => JSON.stringify(c);
    expect(rest.rivers.map((r) => key(r.coordinates))).not.toContain(key(taken));
  });

  it("adds a preview as realm water in one History entry", async () => {
    const db = dbWith(V1);
    const result = await applyGeneratedHydrology(db, REALM, "user_1", {
      rivers: [
        [
          [0, 0],
          [1, 0],
        ],
      ],
      lakes: [],
    });
    expect(result).toEqual({ rivers: 1, lakes: 0 });
    expect(withMapChange).toHaveBeenCalledTimes(1);
    const [{ data }] = db.namedRiver.createManyAndReturn.mock.calls[0] as [
      { data: Array<{ lengthKm: number; realmId: string; countryId: null }> },
    ];
    expect(data[0]).toMatchObject({ realmId: REALM, countryId: null });
    expect(data[0]!.lengthKm).toBeCloseTo(111.2, 0);
  });
});
