/**
 * Whole-Map GeoJSON Export (Batch 5: Sync and control):
 * Exports every live feature of a realm (nations, landmass, regions, cities, places,
 * water features, and map labels) into one clean, standards-compliant GeoJSON FeatureCollection.
 */
import type { PrismaClient } from "@prisma/client";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { resolveSourceRealmIdForDraft } from "./map-draft-guard";
import { PromiseCache, withRenderSlot } from "./render-limits";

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

export interface WholeMapExportResult {
  realmSlug: string;
  realmName: string;
  mapVersion: number;
  filename: string;
  counts: WholeMapExportCounts;
  geojson: FeatureCollection & {
    metadata: {
      realm: string;
      realmName: string;
      mapVersion: number;
      exportedAt: string;
      counts: WholeMapExportCounts;
    };
  };
}

function asGeometry(raw: unknown): Geometry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as { type?: unknown };
  return typeof g.type === "string" ? (raw as Geometry) : null;
}

function asPoint(raw: unknown): Geometry | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const lng = Number(raw[0]);
  const lat = Number(raw[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return { type: "Point", coordinates: [lng, lat] };
}

function asObj(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

/** Lightweight count-only summary for the export UI (avoids loading or serializing GeoJSON). */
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

// ponytail: two builds are kept for 60 s; each one is a full-realm GeoJSON held in memory.
const exportCache = new PromiseCache<WholeMapExportResult>(2, 60_000);

/** Drops cached exports (tests, and after bulk map imports). */
export function clearWholeMapExportCache(): void {
  exportCache.clear();
}

/**
 * Whole-realm GeoJSON, built once per (realm, mapVersion): concurrent and repeated requests share one build,
 * and a build runs under the global render concurrency limit.
 */
export async function exportWholeRealmGeoJson(
  db: PrismaClient,
  realmId: string
): Promise<WholeMapExportResult> {
  const versionRow = await db.realm.findUnique({
    where: { id: realmId },
    select: { mapVersion: true },
  });
  return exportCache.get(`${realmId}:${versionRow?.mapVersion ?? 0}`, () =>
    withRenderSlot(() => buildWholeRealmGeoJson(db, realmId))
  );
}

/** Collects every live layer & feature of a realm into a single GeoJSON FeatureCollection. */
async function buildWholeRealmGeoJson(
  db: PrismaClient,
  realmId: string
): Promise<WholeMapExportResult> {
  const countryRealmId = await resolveSourceRealmIdForDraft(db, realmId);
  const [realm, layers, subdivisions, cities, pois, namedRivers, namedLakes, labels, routes] =
    await Promise.all([
      db.realm.findUnique({
        where: { id: realmId },
        select: { slug: true, name: true, mapVersion: true },
      }),
      db.mapLayer.findMany({
        where: {
          realmId,
          isActive: true,
          layerType: { in: ["political", "background", "rivers", "lakes"] },
        },
        select: {
          id: true,
          layerType: true,
          featureId: true,
          displayName: true,
          countryId: true,
          areaSqKm: true,
          properties: true,
          geometry: true,
          country: { select: { name: true, slug: true, flag: true, wikiPageTitle: true } },
        },
        take: 10_000,
      }),
      db.subdivision.findMany({
        where: { country: { realmId: countryRealmId }, status: "approved" },
        select: {
          id: true,
          countryId: true,
          name: true,
          type: true,
          level: true,
          color: true,
          areaSqKm: true,
          population: true,
          geometry: true,
        },
        take: 10_000,
      }),
      db.city.findMany({
        where: { country: { realmId: countryRealmId }, status: "approved" },
        select: {
          id: true,
          countryId: true,
          subdivisionId: true,
          name: true,
          type: true,
          population: true,
          isNationalCapital: true,
          isSubdivisionCapital: true,
          wikiPageTitle: true,
          coordinates: true,
        },
        take: 10_000,
      }),
      db.pointOfInterest.findMany({
        where: { country: { realmId: countryRealmId }, status: "approved" },
        select: {
          id: true,
          countryId: true,
          subdivisionId: true,
          name: true,
          category: true,
          description: true,
          wikiPageTitle: true,
          coordinates: true,
        },
        take: 10_000,
      }),
      db.namedRiver.findMany({
        where: { OR: [{ realmId }, { country: { realmId: countryRealmId } }], status: "approved" },
        select: {
          id: true,
          countryId: true,
          name: true,
          lengthKm: true,
          wikiPageTitle: true,
          geometry: true,
        },
        take: 5000,
      }),
      db.namedLake.findMany({
        where: { OR: [{ realmId }, { country: { realmId: countryRealmId } }], status: "approved" },
        select: {
          id: true,
          countryId: true,
          name: true,
          areaSqKm: true,
          maxDepthM: true,
          wikiPageTitle: true,
          geometry: true,
        },
        take: 5000,
      }),
      db.mapLabel.findMany({
        where: { OR: [{ realmId }, { country: { realmId: countryRealmId } }], status: "approved" },
        select: {
          id: true,
          countryId: true,
          text: true,
          labelType: true,
          fontSize: true,
          color: true,
          rotation: true,
          coordinates: true,
        },
        take: 5000,
      }),
      db.transportRoute?.findMany
        ? db.transportRoute.findMany({
            // No status filter: route statuses are planned, under_construction, operational and abandoned (never
            // "approved"), and the public map (`getAllRoutesGeoJSON`) shows every one of them.
            where: { OR: [{ realmId }, { country: { realmId: countryRealmId } }] },
            select: {
              id: true,
              countryId: true,
              name: true,
              routeType: true,
              geometry: true,
            },
            take: 5000,
          })
        : Promise.resolve([]),
    ]);

  const features: Feature[] = [];
  const counts: WholeMapExportCounts = {
    nations: 0,
    landmass: 0,
    regions: 0,
    cities: 0,
    places: 0,
    water: 0,
    labels: 0,
    total: 0,
  };

  for (const row of layers) {
    const geometry = asGeometry(row.geometry);
    if (!geometry) continue;
    const props = asObj(row.properties);
    if (row.layerType === "political") {
      counts.nations += 1;
      features.push({
        type: "Feature",
        id: `nation:${row.featureId}`,
        geometry,
        properties: {
          collection: "nation" satisfies WholeMapCollectionKind,
          featureId: row.featureId,
          countryId: row.countryId,
          name: row.country?.name ?? row.displayName ?? row.featureId,
          slug: row.country?.slug ?? null,
          flag: row.country?.flag ?? null,
          wikiPageTitle: row.country?.wikiPageTitle ?? null,
          fill: typeof props.fill === "string" ? props.fill : null,
          areaSqKm: row.areaSqKm,
        },
      });
    } else if (row.layerType === "background") {
      counts.landmass += 1;
      features.push({
        type: "Feature",
        id: `landmass:${row.featureId}`,
        geometry,
        properties: {
          collection: "landmass" satisfies WholeMapCollectionKind,
          featureId: row.featureId,
          name: row.displayName ?? "Landmass",
        },
      });
    } else if (row.layerType === "rivers" || row.layerType === "lakes") {
      counts.water += 1;
      features.push({
        type: "Feature",
        id: `water-layer:${row.layerType}:${row.featureId}`,
        geometry,
        properties: {
          collection: "water" satisfies WholeMapCollectionKind,
          waterKind: row.layerType === "rivers" ? "river" : "lake",
          featureId: row.featureId,
          name: row.displayName ?? null,
        },
      });
    }
  }

  for (const sub of subdivisions) {
    const geometry = asGeometry(sub.geometry);
    if (!geometry) continue;
    counts.regions += 1;
    features.push({
      type: "Feature",
      id: `region:${sub.id}`,
      geometry,
      properties: {
        collection: "region" satisfies WholeMapCollectionKind,
        id: sub.id,
        countryId: sub.countryId,
        name: sub.name,
        regionType: sub.type,
        level: sub.level,
        color: sub.color,
        areaSqKm: sub.areaSqKm,
        population: sub.population,
      },
    });
  }

  for (const city of cities) {
    const geometry = asPoint(city.coordinates);
    if (!geometry) continue;
    counts.cities += 1;
    features.push({
      type: "Feature",
      id: `city:${city.id}`,
      geometry,
      properties: {
        collection: "city" satisfies WholeMapCollectionKind,
        id: city.id,
        countryId: city.countryId,
        subdivisionId: city.subdivisionId,
        name: city.name,
        cityType: city.type,
        population: city.population,
        isNationalCapital: city.isNationalCapital,
        isSubdivisionCapital: city.isSubdivisionCapital,
        wikiPageTitle: city.wikiPageTitle,
      },
    });
  }

  for (const poi of pois) {
    const geometry = asPoint(poi.coordinates);
    if (!geometry) continue;
    counts.places += 1;
    features.push({
      type: "Feature",
      id: `place:${poi.id}`,
      geometry,
      properties: {
        collection: "place" satisfies WholeMapCollectionKind,
        id: poi.id,
        countryId: poi.countryId,
        subdivisionId: poi.subdivisionId,
        name: poi.name,
        category: poi.category,
        description: poi.description,
        wikiPageTitle: poi.wikiPageTitle,
      },
    });
  }

  for (const river of namedRivers) {
    const geometry = asGeometry(river.geometry);
    if (!geometry) continue;
    counts.water += 1;
    features.push({
      type: "Feature",
      id: `river:${river.id}`,
      geometry,
      properties: {
        collection: "water" satisfies WholeMapCollectionKind,
        waterKind: "river",
        id: river.id,
        countryId: river.countryId,
        scope: river.countryId ? "nation" : "realm",
        name: river.name,
        lengthKm: river.lengthKm,
        wikiPageTitle: river.wikiPageTitle,
      },
    });
  }

  for (const lake of namedLakes) {
    const geometry = asGeometry(lake.geometry);
    if (!geometry) continue;
    counts.water += 1;
    features.push({
      type: "Feature",
      id: `lake:${lake.id}`,
      geometry,
      properties: {
        collection: "water" satisfies WholeMapCollectionKind,
        waterKind: "lake",
        id: lake.id,
        countryId: lake.countryId,
        scope: lake.countryId ? "nation" : "realm",
        name: lake.name,
        areaSqKm: lake.areaSqKm,
        maxDepthM: lake.maxDepthM,
        wikiPageTitle: lake.wikiPageTitle,
      },
    });
  }

  for (const label of labels) {
    const geometry = asPoint(label.coordinates);
    if (!geometry) continue;
    counts.labels += 1;
    features.push({
      type: "Feature",
      id: `label:${label.id}`,
      geometry,
      properties: {
        collection: "label" satisfies WholeMapCollectionKind,
        id: label.id,
        countryId: label.countryId,
        scope: label.countryId ? "nation" : "realm",
        text: label.text,
        labelType: label.labelType,
        fontSize: label.fontSize,
        color: label.color,
        rotation: label.rotation,
      },
    });
  }

  for (const route of routes) {
    const geometry = asGeometry(route.geometry);
    if (!geometry) continue;
    counts.routes = (counts.routes ?? 0) + 1;
    features.push({
      type: "Feature",
      id: `route:${route.id}`,
      geometry,
      properties: {
        collection: "route" satisfies WholeMapCollectionKind,
        id: route.id,
        countryId: route.countryId,
        scope: route.countryId ? "nation" : "realm",
        name: route.name,
        routeType: route.routeType,
      },
    });
  }

  counts.total = features.length;
  const realmSlug = realm?.slug ?? realmId;
  const realmName = realm?.name ?? "World Map";
  const mapVersion = realm?.mapVersion ?? 0;

  return {
    realmSlug,
    realmName,
    mapVersion,
    filename: `${realmSlug}-whole-map.geojson`,
    counts,
    geojson: {
      type: "FeatureCollection",
      metadata: {
        realm: realmSlug,
        realmName,
        mapVersion,
        exportedAt: new Date().toISOString(),
        counts,
      },
      features,
    },
  };
}
