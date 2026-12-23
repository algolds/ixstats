import { revertMapChange } from "~/server/modules/maps/map-change-log";

jest.mock("~/lib/country-geo", () => ({
  syncCountryGeometryFromMapLayer: jest.fn(async () => undefined),
}));

type Row = Record<string, unknown> & { id: string };
const city = (id: string, name: string, coordinates: [number, number] = [1, 2]) => ({
  id,
  name,
  coordinates,
});

function fakeDb(rows: Row[], current: Record<string, object | null>) {
  const upsert = jest.fn(async () => ({}));
  const updateMany = jest.fn(async (args?: { where?: { id?: { in?: string[] } } }) => ({
    count: args?.where?.id?.in?.length ?? 1,
  }));
  const create = jest.fn(async () => ({ id: "new" }));
  const log = {
    findFirst: jest.fn(
      async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null
    ),
    findMany: jest.fn(async ({ where }: { where: { groupId?: string; createdAt?: object } }) =>
      where.groupId ? rows.filter((r) => r.groupId === where.groupId && !r.revertedAt) : []
    ),
    create,
    update: jest.fn(async () => ({})),
    updateMany,
  };
  const cityTable = {
    findUnique: jest.fn(
      async ({ where }: { where: { id: string } }) => current[`City:${where.id}`] ?? null
    ),
    upsert,
    deleteMany: jest.fn(async () => ({})),
  };
  const tx = { city: cityTable, mapChangeLog: log };
  const db = {
    ...tx,
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<void>) => fn(tx)),
  };
  return { db: db as unknown as import("@prisma/client").PrismaClient, upsert, updateMany, create };
}

const base = {
  realmId: "r1",
  userId: "u1",
  countryId: "n1",
  summary: "Merged cities",
  revertedAt: null,
  revertOf: null,
};
const viewer = { userId: "u1", isRealmEditor: true, realmId: "r1" };

describe("one user action, one step", () => {
  it("reverts every entry of a group together, back to each row's earliest state", async () => {
    const rows: Row[] = [
      {
        ...base,
        id: "e1",
        kind: "city",
        groupId: "g1",
        createdAt: new Date(1),
        features: [{ table: "City", id: "a" }],
        before: { "City:a": city("a", "A0") },
        after: { "City:a": city("a", "A1") },
      },
      {
        ...base,
        id: "e2",
        kind: "city",
        groupId: "g1",
        createdAt: new Date(2),
        features: [
          { table: "City", id: "a" },
          { table: "City", id: "b" },
        ],
        before: { "City:a": city("a", "A1"), "City:b": city("b", "B0") },
        after: { "City:a": city("a", "A2"), "City:b": null },
      },
    ];
    const { db, upsert, updateMany, create } = fakeDb(rows, {
      "City:a": city("a", "A2"),
      "City:b": null,
    });
    const result = await revertMapChange(db, "e1", viewer);
    expect(result).toEqual(expect.objectContaining({ ok: true }));
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "a" },
        update: expect.objectContaining({ name: "A0" }),
      })
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "b" },
        update: expect.objectContaining({ name: "B0" }),
      })
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: "revert", revertOf: "group:g1" }),
      })
    );
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["e1", "e2"] }, revertedAt: null } })
    );
  });

  it("redo reverts the revert and makes the undone entry live again", async () => {
    const rows: Row[] = [
      {
        ...base,
        id: "r1",
        kind: "revert",
        groupId: null,
        revertOf: "e9",
        createdAt: new Date(5),
        summary: "Reverted: Renamed",
        features: [{ table: "City", id: "a" }],
        before: { "City:a": city("a", "New") },
        after: { "City:a": city("a", "Old") },
      },
    ];
    const { db, create, updateMany } = fakeDb(rows, { "City:a": city("a", "Old") });
    expect(await revertMapChange(db, "r1", viewer)).toEqual(expect.objectContaining({ ok: true }));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ kind: "redo", revertOf: "r1" }) })
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { realmId: "r1", id: "e9" },
      data: { revertedAt: null, revertedBy: null },
    });
  });

  it("says where the change is, so the map can fly there", async () => {
    const rows: Row[] = [
      {
        ...base,
        id: "e1",
        kind: "city",
        groupId: null,
        createdAt: new Date(1),
        features: [{ table: "City", id: "a" }],
        before: { "City:a": city("a", "A", [10, 20]) },
        after: { "City:a": city("a", "B", [12, 22]) },
      },
    ];
    const { db } = fakeDb(rows, { "City:a": city("a", "B", [12, 22]) });
    expect(await revertMapChange(db, "e1", viewer)).toEqual({
      ok: true,
      bbox: [10, 20, 12, 22],
      physical: false,
    });
  });
});
