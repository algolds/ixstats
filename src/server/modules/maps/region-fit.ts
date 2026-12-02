/**
 * Writes the region changes a border save or a new region implies (src/lib/maps/region-fit.ts decides them).
 * Regions are never deleted here: one left with no ground keeps its row and shows under Needs attention.
 */
import type { MultiPolygon, Polygon } from "geojson";
import type { Prisma, PrismaClient } from "@prisma/client";
import { carveRegion, fitRegionsToOutline, type RegionChange, type RegionShape } from "~/lib/maps/region-fit";

type Area = Polygon | MultiPolygon;
type Db = Pick<PrismaClient, "subdivision">;
type AreaOf = (geometry: Area) => number;

const isArea = (g: Prisma.JsonValue): g is Prisma.JsonValue & Area => {
  const type = g && typeof g === "object" && !Array.isArray(g) ? g.type : null;
  return type === "Polygon" || type === "MultiPolygon";
};

async function regionsOf(db: Db, countryId: string, exceptId?: string): Promise<RegionShape[]> {
  const rows = await db.subdivision.findMany({
    where: { countryId, status: "approved", ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true, geometry: true },
  });
  return rows.flatMap((r) => (isArea(r.geometry) ? [{ id: r.id, geometry: r.geometry }] : []));
}

async function write(db: Db, changes: readonly RegionChange[], areaOf: AreaOf) {
  let written = 0;
  for (const c of changes) {
    if (!c.geometry) continue;
    await db.subdivision.update({
      where: { id: c.id },
      data: { geometry: c.geometry as object, areaSqKm: areaOf(c.geometry) },
    });
    written++;
  }
  return written;
}

/** Fits a nation's regions to its new outline; returns how many regions were resized. */
export async function fitCountryRegions(db: Db, countryId: string, outline: Area, areaOf: AreaOf) {
  return write(db, fitRegionsToOutline(await regionsOf(db, countryId), outline), areaOf);
}

/** Takes a new region's ground out of the nation's other regions; returns how many shrank. */
export async function carveCountryRegions(db: Db, countryId: string, newId: string, geometry: Area, areaOf: AreaOf) {
  return write(db, carveRegion(geometry, await regionsOf(db, countryId, newId)), areaOf);
}
