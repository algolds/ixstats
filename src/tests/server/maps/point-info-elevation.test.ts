/**
 * @jest-environment node
 *
 * The map readout's height: `elevationMetres` stays a number the client prints as it is, `elevationApproximate` says
 * when the server rounded it (a band-made DEM), and a realm with no DEM has neither.
 */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/server/modules/maps/realm-dem", () => ({ realmDemElevation: jest.fn() }));

import { createCallerFactory, createTRPCRouter } from "~/server/api/trpc";
import { pointQueryProcedures } from "~/server/api/routers/geo/core/point-queries";
import { realmDemElevation } from "~/server/modules/maps/realm-dem";

const EURTH = "r_eurth";
const dem = realmDemElevation as jest.Mock;

const caller = createCallerFactory(createTRPCRouter({ ...pointQueryProcedures }));

function ctx() {
  const db = {
    $transaction: (fn: (tx: unknown) => unknown) => fn(db),
    $executeRawUnsafe: jest.fn().mockResolvedValue(0),
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
    realm: { findUnique: jest.fn().mockResolvedValue({ id: EURTH, settings: {} }) },
  };
  return {
    db,
    user: null,
    auth: null,
    rateLimitIdentifier: "test",
    headers: new Headers(),
  } as never;
}

const at = (realm = "eurth") => caller(ctx()).getPointInfo({ lng: 10, lat: 10, realm });

describe("getPointInfo height", () => {
  it("carries the server-rounded metres and marks them approximate", async () => {
    dem.mockResolvedValue({ metres: 2300, approximate: true, belowSea: false });
    const info = await at();
    expect(info).toMatchObject({ elevationMetres: 2300, elevationApproximate: true });
  });

  it("passes belowSea through", async () => {
    dem.mockResolvedValue({ metres: 0, approximate: true, belowSea: true });
    expect(await at()).toMatchObject({ elevationMetres: 0, elevationBelowSea: true });
  });

  it("keeps exact metres exact", async () => {
    dem.mockResolvedValue({ metres: 2347, approximate: false, belowSea: false });
    const info = await at();
    expect(info).toMatchObject({ elevationMetres: 2347, elevationApproximate: false });
  });

  it("has neither without a DEM, or when reading it fails", async () => {
    dem.mockResolvedValue(null);
    expect(await at()).toMatchObject({
      elevationMetres: null,
      elevationApproximate: false,
      elevationBelowSea: false,
    });
    dem.mockRejectedValue(new Error("tile unreadable"));
    expect(await at()).toMatchObject({
      elevationMetres: null,
      elevationApproximate: false,
      elevationBelowSea: false,
    });
  });
});
