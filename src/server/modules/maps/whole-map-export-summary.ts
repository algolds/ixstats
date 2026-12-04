/**
 * Lightweight count-only summary & shared types for Whole-Map GeoJSON Export.
 * Kept separate so both `whole-map-export.ts` and `whole-map-export-stream.ts` share it without circular imports.
 */
import type { PrismaClient } from "@prisma/client";
import { resolveSourceRealmIdForDraft } from "./map-draft-guard";

export type WholeMapCollectionKind =
  | "nation"
  | "landmass"
  | "region"
  | "city"
  | "place"
  | "water"
  | "route"
  | "label";

export interface WholeMapExportCounts {
  nations: number;
  landmass: number;
  regions: number;
  cities: number;
  places: number;
  water: number;
  labels: number;
  routes?: number;
  total: number;
}

/** Lightweight count-only summary for the export UI and streaming GeoJSON header. */
export async function summarizeWholeRealmExport(
  db: PrismaClient,
  realmId: string
): Promise<{
  realmSlug: string;
  realmName: string;
  mapVersion: number;
  filename: string;
  counts: WholeMapExportCounts;
}> {
  const countryRealmId = await resolveSourceRealmIdForDraft(db, realmId);
  const [
    realm,
    layerGroups,
    regions,
    cities,
    places,
    rivers,
    lakes,
    labels,
    routes,
  ] = await Promise.all([
    db.realm.findUnique({
      where: { id: realmId },
      select: { slug: true, name: true, mapVersion: true },
    }),
    db.mapLayer.groupBy({
      by: ["layerType"],
      where: {
        realmId,
        isActive: true,
        layerType: { in: ["political", "background", "rivers", "lakes"] },
      },
      _count: { _all: true },
    }),
    db.subdivision.count({ where: { country: { realmId: countryRealmId }, status: "approved" } }),
    db.city.count({ where: { country: { realmId: countryRealmId }, status: "approved" } }),
    db.pointOfInterest.count({ where: { country: { realmId: countryRealmId }, status: "approved" } }),
    db.namedRiver.count({
      where: { OR: [{ realmId }, { country: { realmId: countryRealmId } }], status: "approved" },
    }),
    db.namedLake.count({
      where: { OR: [{ realmId }, { country: { realmId: countryRealmId } }], status: "approved" },
    }),
    db.mapLabel.count({
      where: { OR: [{ realmId }, { country: { realmId: countryRealmId } }], status: "approved" },
    }),
    db.transportRoute?.count
      ? db.transportRoute.count({ where: { OR: [{ realmId }, { country: { realmId: countryRealmId } }] } })
      : Promise.resolve(0),
  ]);

  const byLayer = new Map(layerGroups.map((g) => [g.layerType, g._count._all]));
  const nations = byLayer.get("political") ?? 0;
  const landmass = byLayer.get("background") ?? 0;
  const water = (byLayer.get("rivers") ?? 0) + (byLayer.get("lakes") ?? 0) + rivers + lakes;
  const counts: WholeMapExportCounts = {
    nations,
    landmass,
    regions,
    cities,
    places,
    water,
    labels,
    ...(routes > 0 ? { routes } : {}),
    total: nations + landmass + regions + cities + places + water + labels + routes,
  };
  const realmSlug = realm?.slug ?? realmId;
  return {
    realmSlug,
    realmName: realm?.name ?? "World Map",
    mapVersion: realm?.mapVersion ?? 0,
    filename: `${realmSlug}-whole-map.geojson`,
    counts,
  };
}
