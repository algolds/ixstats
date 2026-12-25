/** The map display carries the colours a realm without its own climate key draws its zones in. */
import type { PrismaClient } from "@prisma/client";
import { getRealmMapDisplay } from "~/server/modules/realms/realms.map";

const KEY = { system: "Own", zones: [{ code: "Cfb", name: "Oceanic", color: "#21c200" }] };

function displayDb(settings: object) {
  const findMany = jest.fn().mockResolvedValue([{ properties: { fill: "#659700" } }]);
  const db = {
    realm: { findUnique: jest.fn().mockResolvedValue({ id: "r1", settings }) },
    realmSourceSync: { findUnique: jest.fn().mockResolvedValue(null) },
    mapLayer: { groupBy: jest.fn().mockResolvedValue([]), findMany },
  };
  return { db: db as unknown as PrismaClient, findMany };
}

describe("getRealmMapDisplay climate colours", () => {
  it("reads them from the realm's active climate rows", async () => {
    const { db, findMany } = displayDb({});
    const display = await getRealmMapDisplay(db, null, "r1");
    expect(display.climateColors).toEqual({ Cs: "#659700" });
    expect(findMany).toHaveBeenCalledWith({
      where: { realmId: "r1", layerType: "climate", isActive: true },
      select: { properties: true },
      // Past the guarded client's 1,000 rows: Eurth alone draws more than half of that
      take: 50_000,
    });
  });

  it("reads nothing for a realm with its own key", async () => {
    const { db, findMany } = displayDb({ map: { climateKey: KEY } });
    const display = await getRealmMapDisplay(db, null, "r1");
    expect(display.climateColors).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });
});
