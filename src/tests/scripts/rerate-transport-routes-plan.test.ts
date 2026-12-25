/**
 * @jest-environment node
 *
 * The one-off that re-rates stored transport routes by their ground (scripts/migrations/rerate-transport-routes.ts):
 * what it would write, what it leaves alone, and what `--restore` puts back.
 */
import {
  planRerate,
  planRestore,
  summarise,
  updateData,
  type StoredRoute,
} from "../../../scripts/migrations/rerate-transport-routes-plan";
import { calculateRouteCosts } from "~/lib/economy/transport-costs";

const costs = (terrainDifficulty: number) =>
  calculateRouteCosts({ routeType: "road", lengthKm: 100, terrainDifficulty });

const route = (over: Partial<StoredRoute> = {}): StoredRoute => ({
  id: "r1",
  name: "A–B Road",
  countryId: "k1",
  realmId: "default",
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

  it("skips sea, canal and air routes without reading their ground", async () => {
    const read = rate(0.9);
    const types = ["shipping_lane", "military_naval", "ferry", "canal", "air_corridor"];
    const plan = await planRerate(
      types.map((routeType) => route({ routeType })),
      read
    );

    expect(plan).toEqual({ rated: [], changes: [], unread: [] });
    expect(read).not.toHaveBeenCalled();
  });

  it("names a route whose terrain can't be read and leaves it", async () => {
    const { changes, unread } = await planRerate([route()], rate(null));

    expect(changes).toEqual([]);
    expect(unread.map((r) => r.name)).toEqual(["A–B Road"]);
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

  it("has nothing to do when already restored", async () => {
    const { stored, backup } = await applied();

    expect(planRestore(backup, [stored])).toMatchObject({ writes: [], edited: [] });
  });

  it("leaves a route edited since --apply", async () => {
    const { row, backup } = await applied();
    const reshaped = { ...row, terrainDifficulty: 0.8 };

    expect(planRestore(backup, [reshaped])).toMatchObject({ writes: [], edited: [reshaped] });
  });
});
