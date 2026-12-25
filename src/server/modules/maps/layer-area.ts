import type { PrismaClient } from "@prisma/client";
import type { MultiPolygon, Polygon } from "geojson";
import { polygonalAreaSqKm, scaleAreaToRadius } from "~/lib/maps/planet";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";

/** Area of a map layer in km² scaled to the realm's configured planet radius. */
export async function recalculateAreaSqKm(
  db: PrismaClient,
  layerId: string,
  realmId: string,
  geometry: Polygon | MultiPolygon
): Promise<number | null> {
  const radiusKm = await realmRadiusKmById(db, realmId);
  try {
    if (typeof db.$queryRawUnsafe === "function") {
      const rows = await db.$queryRawUnsafe<Array<{ area_sq_km: number }>>(
        `SELECT ST_Area(geom_postgis::geography) / 1000000 as area_sq_km
                 FROM map_layers WHERE id = $1 AND geom_postgis IS NOT NULL`,
        layerId
      );
      if (rows[0]?.area_sq_km != null && Number.isFinite(rows[0].area_sq_km)) {
        return scaleAreaToRadius(rows[0].area_sq_km, radiusKm);
      }
    }
  } catch (areaErr) {
    console.error("[geo.approveEdit] Area recalculation failed:", areaErr);
  }
  const fallback = polygonalAreaSqKm(geometry, radiusKm);
  return fallback > 0 ? fallback : null;
}
