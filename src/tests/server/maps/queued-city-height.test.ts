/**
 * @jest-environment node
 *
 * Approving a queued new city saves its terrain height. The height is read before the approval's transaction: a
 * failed raw query would abort that transaction and so block the approval.
 */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/server/modules/maps/realm-dem", () => ({ realmDemReader: jest.fn() }));
jest.mock("~/server/modules/maps/map-change-log", () => ({
  withMapChange: (_db: object, _entry: object, _touches: object[], work: () => unknown) => work(),
  nationRealmId: jest.fn().mockResolvedValue("r_nation"),
}));
jest.mock("~/server/shared/map-invalidation", () => ({ invalidateRealmMap: jest.fn() }));
jest.mock("~/server/modules/maps/request-notifications", () => ({
  notifyMapRequestReviewed: jest.fn(),
}));
jest.mock("~/server/modules/maps/measured-facts", () => ({
  syncMeasuredFactsToCountry: jest.fn().mockResolvedValue(undefined),
}));

import { createMockRouterContext } from "~/tests/helpers/router-context";
import { createCallerFactory } from "~/server/api/trpc";
import { geoEditorQueueRouter } from "~/server/api/routers/geo/editor/queue";
import { realmDemReader } from "~/server/modules/maps/realm-dem";

const reader = realmDemReader as jest.Mock;

function fakeDb(realmId: string | null = "r_eurth") {
  const db = {
    mapEditRequest: {
      findUnique: jest.fn().mockResolvedValue({
        id: "req1",
        status: "pending",
        editType: "city",
        operation: "create",
        countryId: "c1",
        realmId,
        targetId: null,
        proposedData: { name: "Port", coordinates: [1, 2] },
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    city: { create: jest.fn().mockResolvedValue({ id: "city1" }) },
    realm: { findUnique: jest.fn().mockResolvedValue(null) },
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };
  // the transaction runs on the same fake client
  db.$transaction.mockImplementation(async (work: (tx: object) => object) => work(db));
  return db;
}

const approve = (db: object) =>
  createCallerFactory(geoEditorQueueRouter)(
    createMockRouterContext({
      db,
      auth: { userId: "admin_1" },
      user: {
        id: "db_admin",
        clerkUserId: "admin_1",
        role: { name: "admin", level: 10 },
        country: null,
      },
    }) as never
  ).approveEdit({ editId: "req1" });

describe("approving a queued new city", () => {
  it("saves its height, read before the transaction opens", async () => {
    reader.mockResolvedValue(async () => ({ metres: 640, approximate: false, belowSea: false }));
    const db = fakeDb();
    await approve(db);
    expect(db.city.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ elevation: 640 }),
    });
    expect(reader.mock.invocationCallOrder[0]).toBeLessThan(
      db.$transaction.mock.invocationCallOrder[0]!
    );
  });

  it("still approves, with no height, when the terrain can't be read", async () => {
    reader.mockRejectedValue(new Error("settings unreadable"));
    const db = fakeDb();
    db.$queryRawUnsafe.mockRejectedValue(new Error("statement timeout"));
    await expect(approve(db)).resolves.toMatchObject({ status: "approved" });
    expect(db.city.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ elevation: null }),
    });
  });

  it("reads the height on the nation's realm for a request filed before requests named one", async () => {
    reader.mockClear();
    reader.mockResolvedValue(async () => ({ metres: 12, approximate: false, belowSea: false }));
    await approve(fakeDb(null));
    expect(reader).toHaveBeenCalledWith(expect.anything(), "r_nation");
  });
});
