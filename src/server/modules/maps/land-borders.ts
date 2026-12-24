import type { PrismaClient } from "@prisma/client";
import { normalizeFlagUrl } from "~/lib/flags/normalization";
import { featureIdToDisplayName } from "~/lib/maps/map-utils";

/** A shorter shared edge is a corner touch or a tracing sliver, not a land border. */
const MIN_BORDER_KM = 1;

export interface LandBorder {
  featureId: string;
  countryId: string | null; // null: territory with no nation record
  displayName: string;
  slug: string | null;
  flag: string | null;
  centroidLng: number;
  centroidLat: number;
  lengthKm: number; // on Earth's radius; callers scale to the realm's planet
}

/**
 * The row's geometry with antimeridian-crossing shapes unwrapped into clean split pieces (matching tile-render.ts),
 * so PostGIS spatial intersections, borders, and perimeters stay consistent across ±180°.
 */
export function unwrappedGeom(alias: string): string {
  return `CASE
  WHEN ST_XMax(${alias}.geom_postgis) - ST_XMin(${alias}.geom_postgis) > 180 AND ${alias}.geometry IS NOT NULL
    THEN ST_CollectionExtract(
      (SELECT ST_Collect(CASE WHEN ST_XMax(d.geom) - ST_XMin(d.geom) > 180
          THEN ST_WrapX(ST_ShiftLongitude(d.geom), 180, -360) ELSE d.geom END)
        FROM ST_Dump(ST_CollectionExtract(ST_SetSRID(ST_GeomFromGeoJSON(${alias}.geometry::text), 4326), 3)) d),
      3)
  ELSE ${alias}.geom_postgis
END`;
}

/**
 * $1 = map_layers.id: the other political features of the same world within 0.01° of it, each with the length of its
 * own boundary inside that buffer. Outlines traced one by one overlap or gap by slivers, so an exact shared edge
 * cannot be measured. The `&&` test lets the GiST index on `geom_postgis` prune the world's features first.
 */
export const LAND_BORDERS_SQL = `
  WITH s AS MATERIALIZED (
    SELECT ml.id, ml."worldId" w, ml.geom_postgis raw, (${unwrappedGeom("ml")}) g FROM map_layers ml WHERE ml.id = $1
  ),
  b AS MATERIALIZED (SELECT id, w, ST_Expand(raw, 0.01) box, ST_Buffer(g, 0.01) buf FROM s),
  o AS MATERIALIZED (
    SELECT ml."featureId", ml."displayName", ml."countryId", ml.centroid, (${unwrappedGeom("ml")}) g
      FROM map_layers ml
      JOIN b ON ml."worldId" IS NOT DISTINCT FROM b.w AND ml.id <> b.id AND ml.geom_postgis && b.box
     WHERE ml."layerType" = 'political' AND ml."isActive"
  )
  SELECT o."featureId", o."displayName", o."countryId", c.slug, c.flag,
         CASE WHEN jsonb_typeof(o.centroid::jsonb) = 'array'
              THEN (o.centroid::jsonb ->> 0)::float
              ELSE (o.centroid::jsonb -> 'coordinates' ->> 0)::float END AS "centroidLng",
         CASE WHEN jsonb_typeof(o.centroid::jsonb) = 'array'
              THEN (o.centroid::jsonb ->> 1)::float
              ELSE (o.centroid::jsonb -> 'coordinates' ->> 1)::float END AS "centroidLat",
         ST_Length(ST_Intersection(ST_Boundary(ST_MakeValid(o.g)), b.buf)::geography) / 1000 AS "lengthKm"
    FROM b JOIN o ON ST_Intersects(o.g, b.buf)
    LEFT JOIN "Country" c ON c.id = o."countryId"`;

/** The nation's land borders, longest first; empty when it is not on its realm's map. A failing query rejects. */
export async function loadLandBorders(db: PrismaClient, countryId: string): Promise<LandBorder[]> {
  // Scoped by the nation's own realm so hidden map_draft copies never match
  const country = await db.country.findUnique({
    where: { id: countryId },
    select: { realmId: true },
  });
  const layer = await db.mapLayer.findFirst({
    where: {
      layerType: "political",
      countryId,
      ...(country?.realmId ? { realmId: country.realmId } : {}),
      isActive: true,
    },
    select: { id: true },
  });
  if (!layer) return [];

  const rows = await db.$queryRawUnsafe<
    Array<Omit<LandBorder, "displayName"> & { displayName: string | null }>
  >(LAND_BORDERS_SQL, layer.id);

  return rows
    .map((r) => ({
      featureId: r.featureId,
      countryId: r.countryId,
      displayName: r.displayName || featureIdToDisplayName(r.featureId),
      slug: r.slug,
      flag: normalizeFlagUrl(r.flag),
      centroidLng: Number(r.centroidLng) || 0,
      centroidLat: Number(r.centroidLat) || 0,
      lengthKm: Number(r.lengthKm),
    }))
    .filter((r) => r.lengthKm >= MIN_BORDER_KM)
    .sort((a, b) => b.lengthKm - a.lengthKm);
}
