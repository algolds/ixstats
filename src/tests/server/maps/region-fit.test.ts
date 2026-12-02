import type { Polygon } from "geojson";
import type { PrismaClient } from "@prisma/client";
import { carveCountryRegions, planCountryRegions, writeRegionChanges } from "~/server/modules/maps/region-fit";

const rect = (x0: number, x1: number): Polygon => ({
  type: "Polygon",
  coordinates: [[[x0, 0], [x1, 0], [x1, 1], [x0, 1], [x0, 0]]],
});

function fakeDb(rows: { id: string; geometry: Polygon }[]) {
  const update = jest.fn();
  const findMany = jest.fn(async ({ where }: { where: { id?: { not: string } } }) =>
    rows.filter((r) => r.id !== where.id?.not)
  );
  return { db: { subdivision: { findMany, update } } as unknown as Pick<PrismaClient, "subdivision">, update };
}

describe("writing region changes", () => {
  it("resizes the regions a new outline cuts, with their new area", async () => {
    const { db, update } = fakeDb([{ id: "w", geometry: rect(0, 1) }, { id: "e", geometry: rect(1, 2) }]);
    const resized = await writeRegionChanges(db, await planCountryRegions(db, "c1", rect(0, 1.5), rect(0, 2)), () => 42);
    expect(resized).toBe(1);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "e" }, data: expect.objectContaining({ areaSqKm: 42 }) }));
  });

  it("never deletes a region left without ground", async () => {
    const { db, update } = fakeDb([{ id: "w", geometry: rect(0, 1) }, { id: "e", geometry: rect(1, 2) }]);
    expect(await writeRegionChanges(db, await planCountryRegions(db, "c1", rect(0, 1), rect(0, 2)), () => 1)).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });

  it("carves a new region out of the others but not out of itself", async () => {
    const { db, update } = fakeDb([{ id: "new", geometry: rect(0.5, 1.5) }, { id: "w", geometry: rect(0, 1) }]);
    expect(await carveCountryRegions(db, "c1", "new", rect(0.5, 1.5), () => 1)).toBe(1);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "w" } }));
  });
});
