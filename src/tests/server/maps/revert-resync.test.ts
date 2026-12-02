import { revertMapChange } from "~/server/modules/maps/map-change-log";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";

jest.mock("~/lib/country-geo", () => ({ syncCountryGeometryFromMapLayer: jest.fn(async () => undefined) }));

it("re-syncs the nation's record after reverting a border, so its area follows the map", async () => {
  const shape = (name: string) => ({ id: "m1", countryId: "c1", displayName: name, centroid: null });
  const row = {
    id: "e1",
    realmId: "r1",
    userId: "u1",
    countryId: "c1",
    createdAt: new Date(1),
    revertedAt: null,
    summary: "Saved Caphiria's border",
    features: [{ table: "MapLayer", id: "m1" }],
    before: { "MapLayer:m1": shape("Old") },
    after: { "MapLayer:m1": shape("New") },
  };
  const mapLayer = { findUnique: jest.fn(async () => shape("New")), upsert: jest.fn(async () => ({})), deleteMany: jest.fn() };
  const tx = { mapLayer, mapChangeLog: { update: jest.fn(async () => ({})), updateMany: jest.fn(async () => ({ count: 1 })), create: jest.fn(async () => ({ id: "e2" })) } };
  const db = {
    mapLayer,
    mapChangeLog: { findFirst: jest.fn(async () => row), findMany: jest.fn(async () => []) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
  } as unknown as import("@prisma/client").PrismaClient;

  expect(await revertMapChange(db, "e1", { userId: "u1", isRealmEditor: true, realmId: "r1" })).toEqual(expect.objectContaining({ ok: true }));
  expect(syncCountryGeometryFromMapLayer).toHaveBeenCalledWith(db, "c1");
  expect(tx.mapChangeLog.create).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ kind: "revert", summary: "Reverted: Saved Caphiria's border" }) })
  );
});
