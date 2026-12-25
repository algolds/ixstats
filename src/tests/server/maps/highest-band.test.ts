/**
 * @jest-environment node
 *
 * Where altitude bands overlap (all of Ixnay), the pin and the terrain sample both name the highest one, whatever
 * order the rows come in, and whether a row stores its heights or only says its subgroup or colour.
 */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/server/modules/maps/realm-dem", () => ({ realmDemElevation: jest.fn() }));

import { createCallerFactory, createTRPCRouter } from "~/server/api/trpc";
import { pointQueryProcedures } from "~/server/api/routers/geo/core/point-queries";
import { getTerrainAtPoint } from "~/lib/country-geo/base-layer-query";
import { realmDemElevation } from "~/server/modules/maps/realm-dem";

const caller = createCallerFactory(createTRPCRouter({ ...pointQueryProcedures }));
const dem = realmDemElevation as jest.Mock;

const row = (featureId: string, properties: Record<string, unknown>) => ({
  layerType: "altitudes",
  featureId,
  properties,
});

/** [case, the lower band, the higher band] */
const PAIRS = [
  [
    "stored heights",
    row("low", { zoneName: "low", elevationMin: 0, elevationMax: 500 }),
    row("high", { zoneName: "high", elevationMin: 2000, elevationMax: 3000 }),
  ],
  [
    "only a subgroup",
    row("low", { zoneName: "low", "ixmap-subgroup": "coastlines" }),
    row("high", { zoneName: "high", "ixmap-subgroup": "Altitude-3" }),
  ],
  [
    "only a fill colour",
    row("low", { zoneName: "low", fill: "#c3d3a1" }),
    row("high", { zoneName: "high", fill: "#796142" }),
  ],
] as const;

const fakeDb = (rows: object[]) => {
  const db = {
    $transaction: (fn: (tx: unknown) => unknown) => fn(db),
    $executeRawUnsafe: jest.fn().mockResolvedValue(0),
    $queryRawUnsafe: jest.fn().mockResolvedValue(rows),
    realm: { findUnique: jest.fn().mockResolvedValue({ id: "r_eurth", settings: {} }) },
  };
  return db;
};

beforeEach(() => dem.mockResolvedValue(null));

describe.each(PAIRS)("overlapping bands with %s", (_case, low, high) => {
  it.each([
    ["lower row first", [low, high]],
    ["higher row first", [high, low]],
  ])("name the higher one (%s)", async (_order, rows) => {
    const info = await caller({
      db: fakeDb(rows),
      user: null,
      auth: null,
      rateLimitIdentifier: "test",
      headers: new Headers(),
    } as never).getPointInfo({ lng: 10, lat: 10, realm: "eurth" });
    expect(info.elevation?.zoneName).toBe("high");

    const sample = await getTerrainAtPoint(fakeDb(rows) as never, 10, 10, "r_eurth");
    expect(sample.elevationZone?.zoneName).toBe("high");
  });
});

it("asks for the rows in a fixed order, so political and climate answers don't move", async () => {
  const db = fakeDb([]);
  await caller({
    db,
    user: null,
    auth: null,
    rateLimitIdentifier: "test",
    headers: new Headers(),
  } as never).getPointInfo({ lng: 10, lat: 10, realm: "eurth" });
  expect(db.$queryRawUnsafe.mock.calls[0][0]).toMatch(/ORDER BY "featureId"\s*$/);
});
