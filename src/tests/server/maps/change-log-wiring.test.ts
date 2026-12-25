/** @jest-environment node */
/**
 * The editor's writes land in the realm change log: createCity and updateSubdivision log one MapChangeLog entry each,
 * with the kind and summary History shows and the rows the entry touched (so Revert can restore them).
 */
// `jest` is the injected global on purpose: @swc/jest only hoists jest.mock() on the global.
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/server/modules/maps/ground-height", () => ({
  groundReader: () => async () => 420,
}));
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual("~/lib/cache"),
  invalidateCache: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/lib/maps/map-update-bus", () => ({ broadcastMapUpdate: jest.fn() }));
jest.mock("~/server/shared/map-invalidation", () => ({
  invalidateRealmMap: jest.fn().mockResolvedValue(2),
}));
jest.mock("~/lib/country-geo/sync", () => ({
  syncGeographicDemographics: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/lib/maps/geo-validation", () => ({
  ...jest.requireActual("~/lib/maps/geo-validation"),
  validatePointContainment: jest.fn().mockResolvedValue(undefined),
  checkPointCollision: jest.fn().mockResolvedValue(undefined),
  checkNameUniqueness: jest.fn().mockResolvedValue(undefined),
}));

import type { Prisma } from "@prisma/client";
import type { MultiPolygon } from "geojson";
import { createCallerFactory } from "~/server/api/trpc";
import { geoFeaturesCitiesRouter } from "~/server/api/routers/geo/features/cities";
import { geoFeaturesSubdivisionsCrudRouter } from "~/server/api/routers/geo/features/subdivisions/crud";
import { createMockRouterContext } from "~/tests/helpers/router-context";

const COUNTRY = "c_caphiria";
const REALM = "r_eurth";

/** Model fakes with only what these two procedures (and the change log's before/after snapshots) call. */
function fakeDb() {
  const readNull = jest.fn(async () => null);
  const logCreate = jest.fn(async (_args: Prisma.MapChangeLogCreateArgs) => ({ id: "log1" }));
  return {
    country: { findUnique: jest.fn(async () => ({ id: COUNTRY, realmId: REALM })) },
    city: {
      create: jest.fn(async () => ({
        id: "city_new",
        name: "Aurelia",
        subdivisionId: null,
        isNationalCapital: false,
      })),
      findUnique: readNull,
    },
    subdivision: {
      findFirst: jest.fn(async () => ({
        id: "sub_venceia",
        countryId: COUNTRY,
        name: "Venceia",
        editableByOwner: true,
      })),
      update: jest.fn(async () => ({ id: "sub_venceia", name: "Venceia North" })),
      findUnique: jest.fn(async () => null),
      count: jest.fn(async () => 1),
      updateMany: jest.fn(async (_args: Prisma.SubdivisionUpdateManyArgs) => ({ count: 1 })),
    },
    $transaction: jest.fn(async (writes: Promise<Prisma.BatchPayload>[]) => Promise.all(writes)),
    mapChangeLog: { create: logCreate },
  };
}

function adminCtx(db: ReturnType<typeof fakeDb>) {
  return createMockRouterContext({
    db,
    auth: { userId: "admin_1" },
    user: {
      id: "db_admin",
      clerkUserId: "admin_1",
      role: { name: "admin", level: 10 },
      country: null,
    },
  }) as never;
}

describe("editor writes land in the realm change log", () => {
  it("logs createCity as a city entry that touches the new city", async () => {
    const db = fakeDb();
    const city = await createCallerFactory(geoFeaturesCitiesRouter)(adminCtx(db)).createCity({
      countryId: COUNTRY,
      name: "Aurelia",
      coordinates: [10, 20],
      isNationalCapital: false,
      isSubdivisionCapital: false,
    });

    expect(city).toMatchObject({ id: "city_new", name: "Aurelia" });
    // the editor's add-city takes its height from the terrain too
    expect(db.city.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ elevation: 420 }),
    });
    expect(db.mapChangeLog.create).toHaveBeenCalledTimes(1);
    const { data } = db.mapChangeLog.create.mock.calls[0]![0];
    expect(data).toMatchObject({
      realmId: REALM,
      countryId: COUNTRY,
      kind: "city",
      summary: "Added city Aurelia",
      features: [{ table: "City", id: "city_new" }],
    });
  });

  it("logs updateSubdivision as a region entry that touches the region", async () => {
    const db = fakeDb();
    await createCallerFactory(geoFeaturesSubdivisionsCrudRouter)(adminCtx(db)).updateSubdivision({
      countryId: COUNTRY,
      subdivisionId: "sub_venceia",
      name: "Venceia North",
    });

    expect(db.mapChangeLog.create).toHaveBeenCalledTimes(1);
    const { data } = db.mapChangeLog.create.mock.calls[0]![0];
    expect(data).toMatchObject({
      realmId: REALM,
      kind: "region",
      summary: "Renamed region Venceia North",
      features: [{ table: "Subdivision", id: "sub_venceia" }],
    });
  });

  it("stores a neighbour the reshape moved across 180° in its parts either side of it, and logs it", async () => {
    const db = fakeDb();
    await createCallerFactory(geoFeaturesSubdivisionsCrudRouter)(adminCtx(db)).updateSubdivision({
      countryId: COUNTRY,
      subdivisionId: "sub_venceia",
      cascadedNeighbors: [
        {
          subdivisionId: "sub_east",
          geometry: {
            type: "Polygon",
            coordinates: [[[178, 0], [-178, 0], [-178, 4], [178, 4], [178, 0]]], // prettier-ignore
          },
        },
      ],
    });

    expect(db.subdivision.updateMany).toHaveBeenCalledTimes(1);
    const { where, data } = db.subdivision.updateMany.mock.calls[0]![0];
    expect(where).toEqual({ id: "sub_east", countryId: COUNTRY });
    const { coordinates } = data.geometry as object as MultiPolygon;
    const lngs = coordinates.map(([ring]) => ring!.map(([lng]) => lng!));
    expect(lngs.map((ring) => [Math.min(...ring), Math.max(...ring)]).sort()).toEqual([
      [-180, -178],
      [178, 180],
    ]);
    expect(db.mapChangeLog.create.mock.calls[0]![0].data.features).toEqual([
      { table: "Subdivision", id: "sub_venceia" },
      { table: "Subdivision", id: "sub_east" },
    ]);
  });
});
