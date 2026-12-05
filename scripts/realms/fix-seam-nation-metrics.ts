/**
 * Re-measure nations broken by the ±180° seam. A ring stored jumping the seam (179.9 → -179.9) was measured across
 * most of the globe, and a nation with parts on both sides got its centroid averaged into mid-globe.
 * - Area: replaced (by `geometryMetrics`, which measures the continuous copy) only when the stored one is more than
 *   10% off the exact spherical area, so a nation measured right by another method (generated realms) keeps its own.
 * - Centroid: replaced when more than half a degree off the continuous copy's, except on a ring round a pole, whose
 *   centroid longitude means nothing.
 * Each fixed nation is then synced (outline, centroid, bounding box). `Country.landArea` follows only when the area
 * changed and it still equals the old map area, i.e. it was copied from the map and not set by a player.
 *   bun scripts/realms/fix-seam-nation-metrics.ts [--apply]
 * Dry run by default. Idempotent: a layer already measured right is left out.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Position } from "geojson";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { sphericalRingAreaSqKm } from "~/lib/maps/planet";
import { realmRadiusKm } from "~/lib/maps/realm-map-settings";
import { createPrismaClient } from "~/server/prisma-client";
import { geometryMetrics, isPolygonal } from "~/server/modules/maps/map-building-shared";

interface LayerRow {
  id: string;
  featureId: string;
  countryId: string | null;
  areaSqKm: number | null;
  centroid: Prisma.JsonValue;
  geometry: Prisma.JsonValue;
}

export interface SeamFix {
  id: string;
  featureId: string;
  countryId: string | null;
  oldAreaSqKm: number | null;
  areaSqKm: number;
  areaChanged: boolean;
  centroid: Prisma.InputJsonValue;
}

/** The centroid in the stored row's own shape: a GeoJSON Point object or a bare `[lng, lat]`. */
function centroidLike(stored: Prisma.JsonValue, lngLat: [number, number]): Prisma.InputJsonValue {
  return Array.isArray(stored) ? lngLat : { type: "Point", coordinates: lngLat };
}

function storedLngLat(stored: Prisma.JsonValue): [number, number] | null {
  const c = Array.isArray(stored)
    ? stored
    : stored && typeof stored === "object" && "coordinates" in stored
      ? stored.coordinates
      : null;
  return Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number"
    ? [c[0], c[1]]
    : null;
}

/** Degrees between two centroids, the short way round in longitude. */
function centroidGap(a: [number, number] | null, b: [number, number]): number {
  if (!a) return Infinity;
  const dLng = Math.abs(((((a[0] - b[0]) % 360) + 540) % 360) - 180);
  return Math.max(dLng, Math.abs(a[1] - b[1]));
}

type Polygonal = Parameters<typeof geometryMetrics>[0];

/** Exact area on the sphere (outer rings less holes), which a ring round a pole or across the seam cannot fool. */
function sphericalAreaSqKm(geometry: Polygonal, radiusKm: number): number {
  const polys = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polys.reduce(
    (sum, [outer, ...holes]) =>
      sum +
      sphericalRingAreaSqKm(outer ?? [], radiusKm) -
      holes.reduce((h, ring) => h + sphericalRingAreaSqKm(ring, radiusKm), 0),
    0
  );
}

/** True when the ring runs all the way round a pole: unwrapped vertex by vertex, it ends a whole turn from its start. */
function windsRoundPole(ring: readonly Position[]): boolean {
  let turn = 0;
  for (let i = 1; i < ring.length; i++) {
    turn += ((((ring[i]![0]! - ring[i - 1]![0]!) % 360) + 540) % 360) - 180;
  }
  return Math.abs(turn) > 180;
}

function hasPolarRing(geometry: Polygonal): boolean {
  const polys = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polys.some((poly) => poly.some(windsRoundPole));
}

/** The fix for one layer, or null when its area and centroid are right (see the header for the two tests). */
export function planSeamFix(row: LayerRow, radiusKm: number): SeamFix | null {
  if (!isPolygonal(row.geometry)) return null;
  const exact = sphericalAreaSqKm(row.geometry, radiusKm);
  const areaWrong = row.areaSqKm === null || Math.abs(row.areaSqKm - exact) > 0.1 * exact;
  const { areaSqKm, centroid } = geometryMetrics(row.geometry, radiusKm);
  const stored = storedLngLat(row.centroid);
  const centroidWrong = !hasPolarRing(row.geometry) && centroidGap(stored, centroid) > 0.5;
  if (!areaWrong && !centroidWrong) return null;
  return {
    id: row.id,
    featureId: row.featureId,
    countryId: row.countryId,
    oldAreaSqKm: row.areaSqKm,
    areaSqKm: areaWrong ? areaSqKm : (row.areaSqKm ?? areaSqKm),
    areaChanged: areaWrong,
    centroid: centroidLike(row.centroid, centroidWrong || !stored ? centroid : stored),
  };
}

type Db = Pick<PrismaClient, "realm" | "mapLayer" | "country" | "$queryRaw" | "$queryRawUnsafe">;

export async function fixSeamNationMetrics(db: Db, apply: boolean): Promise<SeamFix[]> {
  // PostGIS stores a jumping ring as a sliver spanning nearly 360°: a cheap pre-filter before the exact ring test
  const wide = await db.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM map_layers
     WHERE "layerType" = 'political' AND "isActive" = true AND geom_postgis IS NOT NULL
       AND ST_XMax(geom_postgis) - ST_XMin(geom_postgis) > 180`;
  if (wide.length === 0) return [];
  const rows = await db.mapLayer.findMany({
    where: { id: { in: wide.map((w) => w.id) } },
    select: {
      id: true,
      featureId: true,
      countryId: true,
      areaSqKm: true,
      centroid: true,
      geometry: true,
      realmId: true,
    },
  });
  const realmIds = [...new Set(rows.flatMap((r) => (r.realmId ? [r.realmId] : [])))];
  const realms = await db.realm.findMany({
    where: { id: { in: realmIds } },
    select: { id: true, settings: true },
  });
  const radiusOf = new Map(realms.map((r) => [r.id, realmRadiusKm(r.settings)]));
  const fixes = rows.flatMap(
    (row) => planSeamFix(row, radiusOf.get(row.realmId ?? "") ?? realmRadiusKm(null)) ?? []
  );
  if (!apply) return fixes;
  for (const fix of fixes) {
    await db.mapLayer.update({
      where: { id: fix.id },
      data: { areaSqKm: fix.areaSqKm, centroid: fix.centroid },
    });
    if (!fix.countryId) continue;
    const country = await db.country.findUnique({
      where: { id: fix.countryId },
      select: { landArea: true },
    });
    const copiedFromMap =
      fix.areaChanged &&
      fix.oldAreaSqKm !== null &&
      country?.landArea != null &&
      Math.abs(country.landArea - fix.oldAreaSqKm) < 1;
    await syncCountryGeometryFromMapLayer(db, fix.countryId, { forceLandArea: copiedFromMap });
  }
  return fixes;
}

const km = (n: number | null) => (n === null ? "none" : Math.round(n).toLocaleString("en-US"));

async function main() {
  const apply = process.argv.includes("--apply");
  const db = createPrismaClient();
  try {
    const fixes = await fixSeamNationMetrics(db, apply);
    for (const f of fixes) {
      const at = storedLngLat(f.centroid as Prisma.JsonValue);
      const where = at ? ` · centroid ${at[0].toFixed(2)}, ${at[1].toFixed(2)}` : "";
      const area = f.areaChanged ? `${km(f.oldAreaSqKm)} km² → ${km(f.areaSqKm)} km²` : "area kept";
      console.log(`  ${f.featureId}: ${area}${where}`);
    }
    console.log(
      fixes.length === 0
        ? "No seam-crossing nation needs re-measuring."
        : apply
          ? `Re-measured ${fixes.length} nations and synced their countries.`
          : `DRY RUN: ${fixes.length} nations to re-measure. Re-run with --apply to write.`
    );
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
