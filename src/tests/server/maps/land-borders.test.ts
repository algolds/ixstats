/** @jest-environment node */
import type { PrismaClient } from "@prisma/client";
import { loadLandBorders } from "~/server/modules/maps/land-borders";

const findFirst = jest.fn();
const queryRaw = jest.fn();
const db = {
  country: { findUnique: jest.fn(async () => ({ realmId: "r1" })) },
  mapLayer: { findFirst },
  $queryRawUnsafe: queryRaw,
} as unknown as PrismaClient;

const rows = (found: object[]) =>
  queryRaw.mockResolvedValue(
    found.map((row) => ({ slug: null, flag: null, centroidLng: 1, centroidLat: 2, ...row }))
  );

beforeEach(() => {
  findFirst.mockReset().mockResolvedValue({ id: "layer-urc" });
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
    expect(findFirst.mock.calls[0]![0].where).toMatchObject({ countryId: "c-urc", realmId: "r1" });
    expect(queryRaw.mock.calls[0]![1]).toBe("layer-urc");
  });

  it("drops a border shorter than 1 km", async () => {
    rows([{ featureId: "f-fian", countryId: "c-fian", displayName: "Fiannria", lengthKm: 0.4 }]);
    expect(await loadLandBorders(db, "c-urc")).toEqual([]);
  });

  it("returns nothing for a nation that is not on the map", async () => {
    findFirst.mockResolvedValue(null);
    expect(await loadLandBorders(db, "c-none")).toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("rejects when the query fails", async () => {
    queryRaw.mockRejectedValue(new Error("postgis"));
    await expect(loadLandBorders(db, "c-urc")).rejects.toThrow("postgis");
  });
});
