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

/** Writes planned region changes (inside the caller's transaction); returns how many were written. */
export async function writeRegionChanges(db: Db, changes: readonly RegionChange[], areaOf: AreaOf) {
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

/**
 * The region changes a nation's new outline implies, computed before any write so the geometry work never runs
 * inside a transaction. `previous` is the outline before the edit.
 */
export async function planCountryRegions(db: Db, countryId: string, outline: Area, previous: Area | null) {
  return fitRegionsToOutline(await regionsOf(db, countryId), outline, previous);
}

/** Takes a new region's ground out of the nation's other regions; returns how many shrank. */
export async function carveCountryRegions(db: Db, countryId: string, newId: string, geometry: Area, areaOf: AreaOf) {
  return writeRegionChanges(db, carveRegion(geometry, await regionsOf(db, countryId, newId)), areaOf);
}
