/** @jest-environment node */
import type { PrismaClient } from "@prisma/client";
import { loadLandBorders } from "~/server/modules/maps/land-borders";

const findMany = jest.fn();
const queryRaw = jest.fn();
const db = {
  country: { findUnique: jest.fn(async () => ({ realmId: "r1" })) },
  mapLayer: { findMany },
  $queryRawUnsafe: queryRaw,
} as unknown as PrismaClient;

const rows = (found: object[]) =>
  queryRaw.mockResolvedValue(
    found.map((row) => ({ slug: null, flag: null, centroidLng: 1, centroidLat: 2, ...row }))
  );

beforeEach(() => {
  findMany.mockReset().mockResolvedValue([{ id: "layer-urc" }]);
  queryRaw.mockReset();
});

describe("loadLandBorders", () => {
  it("keeps territory with no nation record, longest border first", async () => {
    rows([
      { featureId: "f-carn", countryId: null, displayName: "Carnland", lengthKm: 1280 },
      { featureId: "f-burg", countryId: "c-burg", displayName: "Burgundie", lengthKm: 1863 },
    ]);
    const borders = await loadLandBorders(db, "c-urc");
    expect(borders.map((b) => [b.displayName, b.countryId])).toEqual([
      ["Burgundie", "c-burg"],
      ["Carnland", null],
    ]);
    expect(findMany.mock.calls[0]![0].where).toMatchObject({ countryId: "c-urc", realmId: "r1" });
  });

  it("measures every region of a nation drawn as several", async () => {
    findMany.mockResolvedValue([{ id: "layer-main" }, { id: "layer-isle" }]);
    rows([]);
    await loadLandBorders(db, "c-urc");
    expect(queryRaw.mock.calls[0]![1]).toEqual(["layer-main", "layer-isle"]);
  });

  it("lists a neighbour once, summing its regions under the one with the longest border", async () => {
    const burg = { countryId: "c-burg", displayName: "Burgundie" };
    const wild = { countryId: null, displayName: "Wilds" };
    rows([
      { ...burg, featureId: "f-exclave", lengthKm: 0.6, centroidLng: 9 },
      { ...burg, featureId: "f-burg", lengthKm: 40, centroidLng: 5 },
      { ...burg, featureId: "f-enclave", lengthKm: 0.7, centroidLng: 7 },
      { ...wild, featureId: "f-wild-1", lengthKm: 30 },
      { ...wild, featureId: "f-wild-2", lengthKm: 20 },
    ]);
    const borders = await loadLandBorders(db, "c-urc");
    expect(borders.map((b) => [b.featureId, b.centroidLng])).toEqual([
      ["f-burg", 5],
      ["f-wild-1", 1],
      ["f-wild-2", 1],
    ]);
    expect(borders[0]!.lengthKm).toBeCloseTo(41.3);
  });

  it("applies the 1 km rule to a neighbour's summed length", async () => {
    const fian = { countryId: "c-fian", displayName: "Fiannria" };
    rows([
      { ...fian, featureId: "f-a", lengthKm: 0.6 },
      { ...fian, featureId: "f-b", lengthKm: 0.6 },
    ]);
    expect(await loadLandBorders(db, "c-urc")).toHaveLength(1);
  });

  it("drops a border shorter than 1 km", async () => {
    rows([{ featureId: "f-fian", countryId: "c-fian", displayName: "Fiannria", lengthKm: 0.4 }]);
    expect(await loadLandBorders(db, "c-urc")).toEqual([]);
  });

  it("returns nothing for a nation that is not on the map", async () => {
    findMany.mockResolvedValue([]);
    expect(await loadLandBorders(db, "c-none")).toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("rejects when the query fails", async () => {
    queryRaw.mockRejectedValue(new Error("postgis"));
    await expect(loadLandBorders(db, "c-urc")).rejects.toThrow("postgis");
  });
});
