/**
 * @jest-environment node
 *
 * The one-off that re-rates stored transport routes by their ground (scripts/migrations/rerate-transport-routes.ts):
 * what it would write, what it leaves alone, what `--restore` puts back, and the guards round the writes.
 */
jest.mock("node:fs", () => {
  const fs = jest.requireActual("node:fs");
  return { ...fs, fsyncSync: jest.fn(fs.fsyncSync), writeFileSync: jest.fn(fs.writeFileSync) };
});

import { fsyncSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  leaveOutDrafts,
  planRerate,
  planRestore,
  summarise,
  updateData,
  type StoredRoute,
} from "../../../scripts/migrations/rerate-transport-routes-plan";
import {
  backupRefusal,
  saveBackup,
  serverIdentity,
  writeRoutes,
} from "../../../scripts/migrations/rerate-transport-routes-io";
import { calculateRouteCosts } from "~/lib/economy/transport-costs";

const costs = (terrainDifficulty: number) =>
  calculateRouteCosts({ routeType: "road", lengthKm: 100, terrainDifficulty });

const route = (over: Partial<StoredRoute> = {}): StoredRoute => ({
  id: "r1",
  name: "A–B Road",
  countryId: "k1",
  realmId: "r_eurth",
  routeType: "road",
  geometry: {
    type: "LineString",
    coordinates: [
      [0, 0],
      [1, 0],
    ],
  },
  properties: { speed_kmh: 60, ...costs(0.3) },
  costBillion: null,
  terrainDifficulty: 0.3,
  lengthKm: 100,
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});

const rate = (difficulty: number | null) => jest.fn(async () => difficulty);

/** The row as it reads after `data` was written. */
const written = (row: StoredRoute, data: object): StoredRoute => ({
  ...row,
  ...(data as Partial<StoredRoute>),
});

describe("planRerate", () => {
  it("plans difficulty, cost and maintenance, and keeps every other property", async () => {
    const stored = route();
    const { changes } = await planRerate([stored], rate(0.6));

    expect(changes).toHaveLength(1);
    expect(updateData(stored, changes[0]!.after)).toEqual({
      terrainDifficulty: 0.6,
      properties: { speed_kmh: 60, ...costs(0.6) },
    });
  });

  it("writes the costBillion column only where it is filled", async () => {
    const stored = route({ costBillion: 1.45 });
    const { changes } = await planRerate([stored], rate(0));

    expect(updateData(stored, changes[0]!.after)).toMatchObject({
      costBillion: costs(0).costBillion,
    });
  });

  it("gives a route with no cost the difficulty only", async () => {
    const planned = route({ properties: null, terrainDifficulty: null });
    const { changes } = await planRerate([planned], rate(0.2));

    expect(updateData(planned, changes[0]!.after)).toEqual({ terrainDifficulty: 0.2 });
  });

  it("rates a canal by its ground, as a drawn one is", async () => {
    const { changes } = await planRerate([route({ routeType: "canal" })], rate(0.6));

    expect(changes.map((c) => c.after.terrainDifficulty)).toEqual([0.6]);
  });

  it("leaves out the routes of map drafts, whose elevation model has no tiles, and counts them", () => {
    const live = route();
    const copies = [
      route({ id: "d1", realmId: "r_draft" }),
      route({ id: "d2", realmId: "r_draft" }),
    ];

    expect(leaveOutDrafts([live, ...copies], ["r_draft"])).toEqual({ routes: [live], inDrafts: 2 });
  });

  it("skips sea and air routes without reading their ground", async () => {
    const read = rate(0.9);
    const types = ["shipping_lane", "military_naval", "ferry", "air_corridor"];
    const plan = await planRerate(
      types.map((routeType) => route({ routeType })),
      read
    );

    expect(plan).toEqual({ rated: [], changes: [], unread: [], badCost: [] });
    expect(read).not.toHaveBeenCalled();
  });

  it("names a route whose terrain can't be read and leaves it", async () => {
    const { changes, unread } = await planRerate([route()], rate(null));

    expect(changes).toEqual([]);
    expect(unread.map((r) => r.name)).toEqual(["A–B Road"]);
  });

  it.each([
    ["costBillion", "1.4"],
    ["costBillion", null],
    ["maintenanceCost", "unknown"],
  ])("names a route whose stored %s is %p and leaves it", async (key, value) => {
    const read = rate(0.6);
    const odd = route({ properties: { ...costs(0.3), [key]: value } });
    const { changes, badCost } = await planRerate([odd], read);

    expect(changes).toEqual([]);
    expect(badCost).toEqual([odd]);
    expect(read).not.toHaveBeenCalled();
  });

  it("records each route's realm, and no timestamp, for the backup", async () => {
    const { changes } = await planRerate([route()], rate(0.6));

    expect(changes[0]).toMatchObject({ realmId: "r_eurth" });
    expect(changes[0]).not.toHaveProperty("updatedAt");
  });

  it("plans nothing the second time", async () => {
    const stored = route();
    const first = await planRerate([stored], rate(0.6));
    const after = written(stored, updateData(stored, first.changes[0]!.after));

    expect((await planRerate([after], rate(0.6))).changes).toEqual([]);
  });

  it("sums the old and new difficulty, cost and maintenance", async () => {
    const { rated } = await planRerate([route(), route({ id: "r2" })], rate(0));

    expect(summarise(rated)).toEqual({
      routes: 2,
      difficulty: [0.3, 0],
      costBillion: [2 * costs(0.3).costBillion, 2 * costs(0).costBillion],
      maintenance: [2 * costs(0.3).maintenanceCost, 2 * costs(0).maintenanceCost],
    });
  });
});

describe("planRestore", () => {
  async function applied() {
    const stored = route({ costBillion: 1.45 });
    const { changes } = await planRerate([stored], rate(0.6));
    const row = written(stored, updateData(stored, changes[0]!.after));
    // The backup is read back from a JSON file
    const backup = JSON.parse(JSON.stringify(changes)) as typeof changes;
    return { stored, row, backup };
  }

  it("puts back what --apply changed", async () => {
    const { stored, row, backup } = await applied();
    const { writes } = planRestore(backup, [row]);

    expect(writes).toHaveLength(1);
    expect(written(row, updateData(row, writes[0]!.values))).toEqual(stored);
  });

  it("says which routes are already restored", async () => {
    const { stored, backup } = await applied();

    expect(planRestore(backup, [stored])).toEqual({
      writes: [],
      deleted: [],
      already: backup,
      edited: [],
    });
  });

  it("says which routes were deleted", async () => {
    const { backup } = await applied();

    expect(planRestore(backup, [])).toEqual({
      writes: [],
      deleted: backup,
      already: [],
      edited: [],
    });
  });

  it("leaves a route edited since --apply", async () => {
    const { row, backup } = await applied();
    const reshaped = { ...row, terrainDifficulty: 0.8 };

    expect(planRestore(backup, [reshaped])).toMatchObject({ writes: [], edited: [reshaped] });
  });
});

describe("writeRoutes", () => {
  /** A table that honours `where.updatedAt`, as the database does. */
  function fakeClient(rows: StoredRoute[]) {
    const updateMany = jest.fn(
      async ({ where, data }: { where: { id: string; updatedAt: Date }; data: object }) => {
        const row = rows.find(
          (r) => r.id === where.id && r.updatedAt.getTime() === where.updatedAt.getTime()
        );
        if (row) Object.assign(row, data);
        return { count: row ? 1 : 0 };
      }
    );
    const tx = { transportRoute: { updateMany } };
    const $transaction = jest.fn(async (run: (client: typeof tx) => unknown, _options: object) =>
      run(tx)
    );
    return { $transaction };
  }

  it("leaves a route edited since it was read, and returns it", async () => {
    const read = [route(), route({ id: "r2" })];
    const edited = route({ id: "r2", terrainDifficulty: 0.8, updatedAt: new Date("2026-02-02") });
    const table = [route(), edited];
    const db = fakeClient(table);
    const values = { terrainDifficulty: 0.1, column: null };

    const missed = await writeRoutes(
      db as never,
      read.map((r) => ({ route: r, values }))
    );

    expect(missed.map((r) => r.id)).toEqual(["r2"]);
    expect(table[0]!.terrainDifficulty).toBe(0.1);
    expect(table[1]!.terrainDifficulty).toBe(0.8);
    expect(db.$transaction.mock.calls[0]![1]).toMatchObject({ timeout: 120_000 });
  });
});

describe("the backup", () => {
  const here = { database: "localhost:5433/ixstats_climate", server: "system 1" };

  it("is written and flushed to disk, and never over an earlier one", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rerate-"));
    const file = path.join(dir, "backup.json");
    saveBackup(file, { ...here, routes: [] });

    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ ...here, routes: [] });
    const wrote = (writeFileSync as jest.Mock).mock.invocationCallOrder.at(-1)!;
    expect((fsyncSync as jest.Mock).mock.invocationCallOrder.at(-1)).toBeGreaterThan(wrote);
    expect(() => saveBackup(file, { ...here, routes: [] })).toThrow("EEXIST");
    rmSync(dir, { recursive: true });
  });

  it("is refused by a database with another name or another server", () => {
    const backup = { ...here, routes: [] };

    expect(backupRefusal(backup, here)).toBeNull();
    expect(backupRefusal(backup, { ...here, database: "localhost:5433/other" })).toContain(
      "localhost:5433/ixstats_climate"
    );
    expect(backupRefusal(backup, { ...here, server: "system 2" })).toContain("system 1");
  });

  it("tells servers apart by system identifier", async () => {
    const $queryRaw = jest.fn().mockResolvedValue([{ id: "7" }]);

    expect(await serverIdentity({ $queryRaw } as never)).toBe("system 7");
  });

  it("refuses, naming the missing right, when the identifier can't be read", async () => {
    const $queryRaw = jest
      .fn()
      .mockRejectedValue(new Error("permission denied for function pg_control_system"));

    await expect(serverIdentity({ $queryRaw } as never)).rejects.toThrow(
      /EXECUTE on pg_control_system\(\).*permission denied/
    );
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });
});
