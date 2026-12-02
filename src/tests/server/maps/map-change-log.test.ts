import { editedSince, revertBlocker, type ChangeEntry } from "~/server/modules/maps/map-change-log";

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
    features: [{ table: "City", id: "c1" }],
    before: { "City:c1": { id: "c1", name: "Old" } },
  });

  function fakeDb(later: ReturnType<typeof logRow>[]) {
    const upsert = jest.fn(async () => ({}));
    const update = jest.fn(async () => ({}));
    const tx = { city: { upsert, deleteMany: jest.fn() }, mapChangeLog: { update } };
    const db = {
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
    expect(await revertMapChange(db, "e1", { userId: "u1", isRealmEditor: false, realmId: "r1" })).toEqual({ ok: true });
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "c1" }, update: { id: "c1", name: "Old" } }));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "e1" } }));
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
