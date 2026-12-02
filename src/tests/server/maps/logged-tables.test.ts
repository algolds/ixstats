import type { PrismaClient } from "@prisma/client";

const { snapshotRows, revertMapChange } = jest.requireActual<typeof import("~/server/modules/maps/map-change-log")>(
  "~/server/modules/maps/map-change-log"
);
const { Prisma } = jest.requireActual<typeof import("@prisma/client")>("@prisma/client");

describe("snapshots of story pins and transport routes", () => {
  it("reads a story pin and a transport route as JSON rows", async () => {
    const pin = { id: "p1", title: "Founding", photos: null, metadata: { era: 1 } };
    const route = { id: "t1", routeType: "rail", stops: null, properties: { gauge: 1435 } };
    const db = {
      storyPin: { findUnique: jest.fn(async () => pin) },
      transportRoute: { findUnique: jest.fn(async () => route) },
    } as unknown as PrismaClient;

    const snap = await snapshotRows(db, [
      { table: "StoryPin", id: "p1" },
      { table: "TransportRoute", id: "t1" },
    ]);

    expect(snap).toEqual({ "StoryPin:p1": pin, "TransportRoute:t1": route });
    expect(db.storyPin.findUnique).toHaveBeenCalledWith({ where: { id: "p1" } });
    expect(db.transportRoute.findUnique).toHaveBeenCalledWith({ where: { id: "t1" } });
  });
});

describe("reverting a transport route whose stops were null", () => {
  it("writes the database null for stops and properties, never a plain null", async () => {
    const before = { id: "t1", routeType: "rail", name: "Old line", stops: null, properties: null };
    const after = { id: "t1", routeType: "rail", name: "New line", stops: null, properties: null };
    const row = {
      id: "e1",
      realmId: "r1",
      userId: "u1",
      kind: "route",
      groupId: null,
      revertOf: null,
      createdAt: new Date(1),
      revertedAt: null,
      countryId: null,
      summary: "Edited route New line",
      features: [{ table: "TransportRoute", id: "t1" }],
      before: { "TransportRoute:t1": before },
      after: { "TransportRoute:t1": after },
    };
    const upsert = jest.fn(async () => ({}));
    const tx = {
      transportRoute: { upsert, deleteMany: jest.fn(), findUnique: jest.fn(async () => after) },
      mapChangeLog: {
        update: jest.fn(async () => ({})),
        updateMany: jest.fn(async () => ({ count: 1 })),
        create: jest.fn(async () => ({ id: "e2" })),
      },
    };
    const db = {
      transportRoute: { findUnique: jest.fn(async () => after) },
      mapChangeLog: {
        findFirst: jest.fn(async () => row),
        findMany: jest.fn(async () => []),
      },
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
    } as unknown as PrismaClient;

    const result = await revertMapChange(db, "e1", { userId: "u1", isRealmEditor: true, realmId: "r1" });

    expect(result).toEqual(expect.objectContaining({ ok: true }));
    const data = (upsert.mock.calls[0] as unknown as [{ update: Record<string, unknown> }])[0].update;
    expect(data.stops).toBe(Prisma.DbNull);
    expect(data.properties).toBe(Prisma.DbNull);
    expect(data.name).toBe("Old line");
  });
});
