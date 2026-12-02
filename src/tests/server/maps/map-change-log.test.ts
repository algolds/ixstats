import { changedOutside, editedSince, revertBlocker, type ChangeEntry } from "~/server/modules/maps/map-change-log";

const entry = (id: string, at: number, features: string[], extra: Partial<ChangeEntry> = {}): ChangeEntry => ({
  id,
  userId: "u1",
  createdAt: new Date(at),
  revertedAt: null,
  features: features.map((f) => {
    const [table, rowId] = f.split(":");
    return { table: table as ChangeEntry["features"][number]["table"], id: rowId! };
  }),
  ...extra,
});

describe("guarded revert", () => {
  const first = entry("e1", 1, ["Subdivision:r1", "MapLayer:m1"]);

  it("finds a later edit that touched the same row", () => {
    const later = entry("e2", 2, ["Subdivision:r1"], { userId: "ana" });
    expect(editedSince(first, [first, later])?.id).toBe("e2");
  });

  it("does not count a revert as an edit, so older entries stay revertable in order", () => {
    const undo = entry("e5", 5, ["Subdivision:r1"], { kind: "revert" });
    expect(editedSince(first, [first, undo])).toBeNull();
  });

  it("ignores earlier edits, other rows and reverted edits", () => {
    const earlier = entry("e0", 0, ["Subdivision:r1"]);
    const other = entry("e3", 3, ["City:c1"]);
    const undone = entry("e4", 4, ["MapLayer:m1"], { revertedAt: new Date(5) });
    expect(editedSince(first, [earlier, first, other, undone])).toBeNull();
  });

  it("lets realm map editors revert anyone's edit, players only their own, and nobody twice", () => {
    expect(revertBlocker(first, { userId: "ana", isRealmEditor: true })).toBeNull();
    expect(revertBlocker(first, { userId: "ana", isRealmEditor: false })).toBe("forbidden");
    expect(revertBlocker(first, { userId: "u1", isRealmEditor: false })).toBeNull();
    expect(revertBlocker({ ...first, revertedAt: new Date(9) }, { userId: "u1", isRealmEditor: true })).toBe("already-reverted");
  });
});

describe("changes made outside the editor", () => {
  it("finds rows that no longer match what the entry left, ignoring updatedAt", () => {
    const after = { "City:c1": { id: "c1", name: "New", updatedAt: "1" }, "City:c2": { id: "c2", name: "Kept", updatedAt: "1" } };
    const current = { "City:c1": { id: "c1", name: "Rebuilt", updatedAt: "2" }, "City:c2": { id: "c2", name: "Kept", updatedAt: "9" } };
    expect(changedOutside(current, after)).toEqual(["City:c1"]);
  });

  it("ignores key order, which Postgres JSONB does not keep", () => {
    const after = { "Subdivision:s1": { name: "West", geometry: { coordinates: [[0, 0]], type: "Polygon" }, id: "s1" } };
    const current = { "Subdivision:s1": { id: "s1", geometry: { type: "Polygon", coordinates: [[0, 0]] }, name: "West" } };
    expect(changedOutside(current, after)).toEqual([]);
  });
});

describe("reverting against the database", () => {
  const { revertMapChange } = jest.requireActual<typeof import("~/server/modules/maps/map-change-log")>(
    "~/server/modules/maps/map-change-log"
  );
  const logRow = (id: string, at: number, userId = "u1") => ({
    id,
    realmId: "r1",
    userId,
    createdAt: new Date(at),
    revertedAt: null,
    countryId: null,
    summary: "Renamed city",
    features: [{ table: "City", id: "c1" }],
    before: { "City:c1": { id: "c1", name: "Old" } },
    after: { "City:c1": { id: "c1", name: "New" } },
  });

  function fakeDb(later: ReturnType<typeof logRow>[]) {
    const upsert = jest.fn(async () => ({}));
    const update = jest.fn(async () => ({ count: 1 }));
    const findUnique = jest.fn(async () => ({ id: "c1", name: "New" }));
    const tx = {
      city: { upsert, deleteMany: jest.fn(), findUnique },
      mapChangeLog: { update: jest.fn(async () => ({})), updateMany: update, create: jest.fn(async () => ({ id: "e9" })) },
    };
    const db = {
      city: { findUnique },
      mapChangeLog: {
        findFirst: jest.fn(async () => logRow("e1", 1)),
        findMany: jest.fn(async () => later),
      },
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
    };
    return { db: db as unknown as import("@prisma/client").PrismaClient, upsert, update };
  }

  it("restores the row and marks the entry reverted", async () => {
    const { db, upsert, update } = fakeDb([]);
    expect(await revertMapChange(db, "e1", { userId: "u1", isRealmEditor: false, realmId: "r1" })).toEqual(expect.objectContaining({ ok: true }));
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "c1" }, update: { id: "c1", name: "Old" } }));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["e1"] }, revertedAt: null } })
    );
  });

  it("refuses, naming the later edit, when the row was edited since", async () => {
    const { db, upsert } = fakeDb([logRow("e2", 2, "ana")]);
    expect(await revertMapChange(db, "e1", { userId: "u1", isRealmEditor: true, realmId: "r1" })).toEqual({
      ok: false,
      reason: "edited-since",
      entryId: "e2",
      byUserId: "ana",
    });
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe("restoring rows with empty JSON columns", () => {
  const { revertMapChange } = jest.requireActual<typeof import("~/server/modules/maps/map-change-log")>(
    "~/server/modules/maps/map-change-log"
  );
  const { Prisma } = jest.requireActual<typeof import("@prisma/client")>("@prisma/client");

  it("writes the database's null for an empty JSON column, never a plain null", async () => {
    const upsert = jest.fn(async () => ({}));
    const row = {
      id: "e1",
      realmId: "r1",
      userId: "u1",
      createdAt: new Date(1),
      revertedAt: null,
      summary: "Edited region West",
      features: [{ table: "Subdivision", id: "s1" }],
      before: { "Subdivision:s1": { id: "s1", name: "West", climateProfile: null, capital: null } },
      after: { "Subdivision:s1": { id: "s1", name: "East", climateProfile: null, capital: null } },
    };
    const tx = {
      subdivision: { upsert, deleteMany: jest.fn(), findUnique: jest.fn(async () => row.after["Subdivision:s1"]) },
      mapLayer: { findUnique: jest.fn(async () => null) },
      mapChangeLog: { update: jest.fn(async () => ({})), updateMany: jest.fn(async () => ({ count: 1 })), create: jest.fn(async () => ({ id: "e2" })) },
    };
    const db = {
      ...tx,
      mapChangeLog: { ...tx.mapChangeLog, findFirst: jest.fn(async () => row), findMany: jest.fn(async () => []) },
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
    } as unknown as import("@prisma/client").PrismaClient;
    await revertMapChange(db, "e1", { userId: "u1", isRealmEditor: true, realmId: "r1" });
    const data = (upsert.mock.calls[0] as unknown as [{ update: Record<string, object | null> }])[0].update;
    expect(data.climateProfile).toBe(Prisma.DbNull);
    expect(data.capital).toBeNull();
  });
});

describe("logging never fails a saved edit", () => {
  it("returns the edit's result without a change id when the log cannot be written", async () => {
    const { withMapChange } = jest.requireActual<typeof import("~/server/modules/maps/map-change-log")>(
      "~/server/modules/maps/map-change-log"
    );
    const db = {
      city: { findUnique: jest.fn(async () => null) },
      mapChangeLog: { create: jest.fn(async () => Promise.reject(new Error("log table missing"))) },
    } as unknown as import("@prisma/client").PrismaClient;
    const spy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await withMapChange(db, { realmId: "r1", userId: "u1", kind: "city", summary: "Added city" }, [], async () => ({
      result: "saved",
      created: [{ table: "City", id: "c1" }],
    }));
    expect(out).toEqual({ result: "saved", changeId: null });
    spy.mockRestore();
  });
});
