/**
 * @jest-environment node
 *
 * A generated network's land routes are rated by the ground under the geometry that is saved, like a drawn route;
 * sea and air routes keep their fixed values. One terrain reader serves the whole network, and it has read before
 * anything is deleted. Each line is rated once, and the new network replaces the old one in one transaction.
 */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/server/modules/maps/realm-dem", () => ({ realmDemReader: jest.fn() }));
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual("~/lib/cache"),
  invalidateCache: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/server/modules/maps/map-change-log", () => ({
  withMapChange: jest.fn(
    (_db: object, _log: object, _rows: object[], write: () => Promise<object>) => write()
  ),
}));
jest.mock("~/server/shared/geo-resource-sync", () => ({
  syncResourcePoolModifiers: jest.fn().mockResolvedValue(undefined),
}));

import { invalidateCache } from "~/lib/cache";
import { transportRouteMutationsRouter } from "~/server/api/routers/transport/routeMutations";
import { realmDemReader } from "~/server/modules/maps/realm-dem";
import { syncResourcePoolModifiers } from "~/server/shared/geo-resource-sync";
import { calculateRouteCosts } from "~/lib/economy/transport-costs";
import { CALLER_COUNTRY, createIdorContext } from "~/tests/helpers/country-idor-context";

const reader = realmDemReader as jest.Mock;

/** An elevation model whose ground is `metres(lng)`. */
const model = (metres: (lng: number) => number) =>
  reader.mockResolvedValue(async (lng: number) => ({
    metres: metres(lng),
    approximate: false,
    belowSea: false,
  }));
const noModel = () => reader.mockResolvedValue(async () => null);
/** A 2,500 m ridge across lng 5, between the two cities. */
const ridge = (lng: number) => (Math.abs(lng - 5) < 1 ? 2500 : 0);

interface SavedRoute {
  routeType: string;
  terrainDifficulty: number;
  lengthKm: number;
  properties: { costBillion: number; maintenanceCost: number };
  stops: { cityId: string }[];
}

/**
 * The writes happen on the transaction's client; the outer client's own delegates must stay untouched. `old`: the
 * cities each route of the network before this one stops at.
 */
function fakeDb(old: string[][] = []) {
  const routes = () => {
    const create = jest.fn(async (_args: { data: SavedRoute }) => ({ id: "route_new" }));
    const before = old.map((stops) => ({ stops: stops.map((cityId) => ({ cityId })) }));
    return {
      create,
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn(async () => [
        ...before,
        ...create.mock.calls.map(([{ data }]) => ({ stops: data.stops })),
      ]),
    };
  };
  const delegates = () => ({
    transportRoute: routes(),
    transportHub: {
      create: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([] as { cityId: string; hubType: string }[]),
    },
  });
  const tx = { ...delegates(), $executeRaw: jest.fn().mockResolvedValue(1) };
  return {
    ...delegates(),
    tx,
    $transaction: jest.fn(async (run: (client: typeof tx) => Promise<void>, _options: object) =>
      run(tx)
    ),
    pointOfInterest: { findMany: jest.fn().mockResolvedValue([]) },
    mapLayer: { count: jest.fn().mockResolvedValue(0) },
    countryGeoProfile: { findUnique: jest.fn().mockResolvedValue({ terrainRoughness: 0.7 }) },
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
  };
}

async function generate(
  routeTypes: string[],
  db = fakeDb(),
  coastlineKm = 100,
  clearExisting = true
) {
  const ctx = createIdorContext(db);
  const city = (id: string, lng: number, isNationalCapital: boolean) => ({
    id,
    name: id,
    coordinates: [lng, 0],
    population: 2_000_000,
    isNationalCapital,
  });
  ctx.db.country.findUnique = jest.fn().mockResolvedValue({
    id: CALLER_COUNTRY,
    name: "Testland",
    realmId: "r_eurth",
    coastlineKm,
    geometry: {
      type: "LineString",
      coordinates: [
        [0, 0],
        [1, 0],
      ],
    },
    cities: [city("A", 0, true), city("B", 1, false), city("C", 10, false)],
  });
  await transportRouteMutationsRouter.createCaller(ctx).generateRoutes({
    countryId: CALLER_COUNTRY,
    routeTypes: routeTypes as ["rail"],
    clearExisting,
  });
  return db.tx.transportRoute.create.mock.calls.map(([args]) => args.data);
}

const LAND = ["rail", "highway", "pipeline"];
/** The route over the ridge: the second spanning-tree edge, B to C. */
const overRidge = (routes: SavedRoute[]) => routes.find((r) => r.lengthKm > 500)!;

beforeEach(() => reader.mockReset());

describe("generated network difficulty", () => {
  it("costs a land route over a ridge more than the same route on a plain", async () => {
    model(() => 100);
    const plain = overRidge(await generate(LAND));
    model(ridge);
    const mountain = overRidge(await generate(LAND));

    expect(plain.terrainDifficulty).toBe(0);
    expect(mountain.terrainDifficulty).toBe(0.5);
    expect(mountain.lengthKm).toBe(plain.lengthKm);
    expect(mountain.properties.costBillion).toBeGreaterThan(plain.properties.costBillion);
    expect(mountain.properties).toMatchObject(calculateRouteCosts(mountain));
  });

  it("keeps the fixed values of sea and air routes, whatever the ground", async () => {
    model(ridge);
    const routes = await generate(["shipping_lane", "military_naval", "ferry", "air_corridor"]);

    const rated = Object.fromEntries(routes.map((r) => [r.routeType, r.terrainDifficulty]));
    expect(rated).toEqual({
      shipping_lane: 0.1,
      military_naval: 0.1,
      ferry: 0.05,
      air_corridor: 0,
    });
  });

  it("takes the nation's roughness where the realm has no terrain", async () => {
    noModel();
    const routes = await generate(LAND);

    expect(routes.map((r) => r.terrainDifficulty)).toEqual(routes.map(() => 0.7));
  });

  it("makes one terrain reader for the whole network", async () => {
    model(ridge);
    await generate(LAND);

    expect(reader).toHaveBeenCalledTimes(1);
  });

  it("has read the terrain, and survived its failure, before it deletes the old network", async () => {
    noModel();
    const db = fakeDb();
    db.$queryRawUnsafe.mockRejectedValue(new Error("statement timeout"));
    const routes = await generate(LAND, db);

    expect(routes[0]!.terrainDifficulty).toBe(0.7);
    const deleted = db.tx.transportRoute.deleteMany.mock.invocationCallOrder[0]!;
    expect(Math.max(...db.$queryRawUnsafe.mock.invocationCallOrder)).toBeLessThan(deleted);
  });

  it("rates a line once, however many route types run along it", async () => {
    const read = jest.fn(async () => ({ metres: 100, approximate: false, belowSea: false }));
    reader.mockResolvedValue(read);
    const routes = await generate(LAND);

    expect(routes).toHaveLength(6);
    // Two spanning-tree lines, 20 samples each
    expect(read).toHaveBeenCalledTimes(40);
  });
});

describe("replacing the old network", () => {
  it("refuses a network with no routes before it deletes anything", async () => {
    model(ridge);
    const db = fakeDb();

    // No coastline, so no coastal city for a shipping lane
    await expect(generate(["shipping_lane"], db, 0)).rejects.toThrow(
      "No routes could be generated"
    );
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.tx.transportRoute.deleteMany).not.toHaveBeenCalled();
    expect(db.transportRoute.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes and creates in one transaction with room for a large network", async () => {
    model(ridge);
    const db = fakeDb();
    await generate(LAND, db);

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.$transaction.mock.calls[0]![1]).toMatchObject({ timeout: 120_000 });
    for (const write of [
      db.transportRoute.deleteMany,
      db.transportRoute.create,
      db.transportHub.deleteMany,
      db.transportHub.create,
    ]) {
      expect(write).not.toHaveBeenCalled();
    }
    expect(db.tx.transportHub.create).toHaveBeenCalledTimes(3);
  });

  it("fails as a whole when a create fails after the delete", async () => {
    model(ridge);
    const db = fakeDb();
    db.tx.transportRoute.create.mockRejectedValue(new Error("connection lost"));

    await expect(generate(LAND, db)).rejects.toThrow();
    expect(db.tx.transportRoute.deleteMany).toHaveBeenCalled();
    expect(db.transportRoute.deleteMany).not.toHaveBeenCalled();
  });

  it("locks the nation before anything else in the transaction", async () => {
    model(ridge);
    const db = fakeDb();
    await generate(LAND, db);

    const [sql, key] = db.tx.$executeRaw.mock.calls[0]!;
    expect(String(sql)).toContain("pg_advisory_xact_lock");
    expect(key).toBe(`transport-network:${CALLER_COUNTRY}`);
    expect(db.tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      db.tx.transportRoute.deleteMany.mock.invocationCallOrder[0]!
    );
  });

  it("adds no second hub of a type a city already has", async () => {
    model(ridge);
    const db = fakeDb();
    // A is the capital (a station); B is coastal (a port), so its station is another type
    db.tx.transportHub.findMany.mockResolvedValue([
      { cityId: "A", hubType: "station" },
      { cityId: "B", hubType: "station" },
    ]);
    await generate(LAND, db, 100, false);

    const hubs = db.tx.transportHub.create.mock.calls.map(
      ([args]: [{ data: { cityId: string } }]) => args.data.cityId
    );
    expect(hubs.sort()).toEqual(["B", "C"]);
  });

  it("gives the hubs of a city its count of routes, those already there included", async () => {
    model(ridge);
    const db = fakeDb([["A", "B"], ["A"]]);
    db.tx.transportHub.findMany.mockResolvedValue([{ cityId: "A", hubType: "station" }]);
    // Two lines, A to B and B to C, added to the old routes
    await generate(["rail"], db, 100, false);

    expect(db.tx.transportHub.updateMany.mock.calls.map(([args]) => args)).toEqual([
      { where: { countryId: CALLER_COUNTRY, cityId: "A" }, data: { connections: 3 } },
      { where: { countryId: CALLER_COUNTRY, cityId: "B" }, data: { connections: 3 } },
      { where: { countryId: CALLER_COUNTRY, cityId: "C" }, data: { connections: 1 } },
    ]);
    const made = db.tx.transportHub.create.mock.calls.map(
      ([args]: [{ data: { cityId: string; connections: number } }]) => args.data
    );
    expect(made.map(({ cityId, connections }) => [cityId, connections])).toEqual([
      ["B", 3],
      ["C", 1],
    ]);
  });

  it("answers with the saved network when the resource sync fails afterwards", async () => {
    model(ridge);
    jest.mocked(syncResourcePoolModifiers).mockRejectedValueOnce(new Error("timeout"));
    const log = jest.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(generate(LAND)).resolves.toHaveLength(6);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(CALLER_COUNTRY), expect.any(Error));
    log.mockRestore();
  });
});

describe("the cached route reads", () => {
  const READS = [
    "transport.getCountryRoutes",
    "transport.getAllRoutesGeoJSON",
    "transport.getTransportStats",
    "transport.getRouteById",
  ];
  const cleared = jest.mocked(invalidateCache);
  beforeEach(() => cleared.mockClear());

  it("are cleared once the new network is committed, and only then", async () => {
    model(ridge);
    const db = fakeDb();
    db.$transaction.mockImplementationOnce(async (run) => {
      const saved = await run(db.tx);
      expect(cleared).not.toHaveBeenCalled();
      return saved;
    });
    await generate(LAND, db);
    expect(cleared).toHaveBeenCalledWith(READS);
  });

  const line = {
    type: "LineString",
    coordinates: [
      [0, 0],
      [1, 0],
    ],
  };
  const own = { id: "t1", countryId: CALLER_COUNTRY };
  type Caller = ReturnType<typeof transportRouteMutationsRouter.createCaller>;
  it.each<[string, (caller: Caller) => Promise<object | null>]>([
    [
      "added",
      (caller) =>
        caller.createRoute({ countryId: CALLER_COUNTRY, routeType: "road", geometry: line }),
    ],
    ["edited", (caller) => caller.updateRoute({ ...own, name: "Coast road" })],
    ["reshaped", (caller) => caller.updateRouteGeometry({ ...own, geometry: line })],
    ["deleted", (caller) => caller.deleteRoute(own)],
  ])("are cleared when a route is %s, though the resource sync fails", async (_what, change) => {
    model(ridge);
    const stored = { ...own, routeType: "road", realmId: "r_eurth", properties: {} };
    const db = {
      ...fakeDb(),
      transportRoute: {
        findFirst: jest.fn().mockResolvedValue(stored),
        findUnique: jest.fn().mockResolvedValue(stored),
        create: jest.fn().mockResolvedValue(stored),
        update: jest.fn().mockResolvedValue(stored),
        delete: jest.fn().mockResolvedValue(stored),
      },
    };
    jest.mocked(syncResourcePoolModifiers).mockRejectedValueOnce(new Error("timeout"));
    const caller = transportRouteMutationsRouter.createCaller(createIdorContext(db));
    await expect(change(caller)).rejects.toThrow("timeout");
    expect(cleared).toHaveBeenCalledWith(READS);
  });
});
