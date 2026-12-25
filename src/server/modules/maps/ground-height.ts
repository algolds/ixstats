/**
 * The ground's height at a point of a realm: what "What's here" shows (the elevation model), else the middle of the
 * highest altitude band, else null. The sea bed isn't ground, so below sea level reads 0 unless a band there says the
 * land itself lies that low.
 */
import type { PrismaClient } from "@prisma/client";
import { readTerrainAtPoint, type HeightAt } from "~/lib/country-geo/base-layer-query";
import { realmDemReader, type DemReader } from "./realm-dem";

/**
 * Heights of one realm, its settings read once and each tile once; rejects when the bands can't be read. A caller that
 * passes the realm's `required` model gets no stand-in for it: a failed read or a missing tile rejects too.
 */
function strictReader(db: PrismaClient, realmId: string, required?: DemReader): HeightAt {
  let model: Promise<DemReader | null> | undefined;
  const modelHeight = async (lng: number, lat: number) => {
    if (required) {
      const height = await required(lng, lat);
      if (!height) throw new Error(`No elevation at ${lng}, ${lat}`);
      return height;
    }
    model ??= realmDemReader(db, realmId).catch(() => null);
    return (await model)?.(lng, lat).catch(() => null);
  };
  return async ([lng, lat]) => {
    const height = await modelHeight(lng, lat);
    if (height && !height.belowSea) return height.metres;
    const { elevationZone, belowSeaBand } = await readTerrainAtPoint(db, lng, lat, realmId);
    if (height) return belowSeaBand ? height.metres : 0;
    const { elevationMin: min = null, elevationMax: max = null } = elevationZone ?? {};
    return min === null || max === null ? null : Math.round((min + max) / 2);
  };
}

/** `strictReader` for saving or showing one height at a time: a failed read is no height. */
export function groundReader(db: PrismaClient, realmId: string): HeightAt {
  const read = strictReader(db, realmId);
  return (point) => read(point).catch(() => null);
}

/**
 * Heights along lines of one realm, its settings read once and each tile once however many lines. A line rejects when
 * the bands can't be read, so that a failure never rates as flat ground.
 */
export function groundHeightsReader(db: PrismaClient, realmId: string, required?: DemReader) {
  const read = strictReader(db, realmId, required);
  return (points: readonly [number, number][]): Promise<(number | null)[]> =>
    Promise.all(points.map(read));
}

/** Whether the realm draws any altitude band: without a model or bands there is no terrain to rate. */
export async function hasAltitudeBands(db: PrismaClient, realmId: string): Promise<boolean> {
  const bands = await db.mapLayer.count({
    where: { realmId, layerType: "altitudes", isActive: true },
  });
  return bands > 0;
}
