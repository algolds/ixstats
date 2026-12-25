/**
 * Stored shapes that cross 180°. PostGIS keeps one as planar slivers round the world (`geom_postgis` wider than half
 * of it), so a query reading `map_layers` or `subdivisions` judges such a row on its `geometry` GeoJSON instead.
 */
import type { Geometry } from "geojson";
import { geometryContains } from "~/lib/worldgen/land-mask";

const WIDE_ROW = "ST_XMax(geom_postgis) - ST_XMin(geom_postgis) > 180";

/** SQL column for the GeoJSON of a wide row, which `holdsPoint` judges. */
export const WIDE_GEOMETRY = `CASE WHEN ${WIDE_ROW} THEN geometry END AS "wideGeometry"`;

/**
 * `select` (up to its FROM table) read for the rows matching `where` that may hold the point; `lng` and `lat` are the
 * numbers of the query's parameters for them. A wide row is chosen by latitude alone. A second pass adds the wide
 * rows wholly in the pin's hemisphere that lie between the equator and it: one may be a ring round the pole drawn
 * without the pole, which holds the pin. Their extent crosses longitude 0, so the index is asked along that meridian.
 * A second pass rather than one condition: the first pass's rows keep the order they have always come in.
 */
export function pointRowsSql(select: string, where: string, lng: number, lat: number): string {
  const y = `$${lat}::float8`;
  const atLatitude = `geom_postgis && ST_MakeEnvelope(-180, ${y}, 180, ${y}, 4326)`;
  return `${select}
   WHERE ${where} AND ${atLatitude}
     AND (${WIDE_ROW} OR ST_Contains(geom_postgis, ST_SetSRID(ST_MakePoint($${lng}, $${lat}), 4326)))
   UNION ALL
   ${select}
   WHERE ${where} AND geom_postgis && ST_MakeEnvelope(0, LEAST(${y}, 0), 0, GREATEST(${y}, 0), 4326)
     AND ${WIDE_ROW} AND NOT ${atLatitude}
     AND CASE WHEN ${y} > 0 THEN ST_YMin(geom_postgis) >= 0 ELSE ST_YMax(geom_postgis) <= 0 END`;
}

export type Candidate = { wideGeometry: Geometry | null };

/** A narrow row was already judged by PostGIS; a wide one is judged here. */
export const holdsPoint = ({ wideGeometry }: Candidate, lng: number, lat: number) =>
  !wideGeometry || geometryContains(wideGeometry, lng, lat);

/**
 * True when a piece `g` as wide as the world crosses 180°: its ring jumps there. One edge the whole way from -180 to
 * 180 is no jump but the side of a band round a pole; two are such a band drawn as a box when nothing is left of it
 * once shifted, else a shape with its own points on 180°.
 */
const crossesSeam = (g: string) => `ST_XMax(${g}) - ST_XMin(${g}) > 180
    AND (SELECT bool_or(w < 360) OR count(*) > 1 AND ST_Area(ST_ShiftLongitude(${g})) > 0
      FROM ST_DumpSegments(${g}) e, LATERAL (SELECT ST_XMax(e.geom) - ST_XMin(e.geom) AS w) edge WHERE w > 180)`;

/**
 * The row's geometry with a shape across 180° split into clean pieces either side of it, so that spatial
 * intersections, borders and perimeters come out right; `splitAtSeam` in SQL. A band round a pole stays as it is.
 */
export function unwrappedGeom(alias: string): string {
  return `CASE
  WHEN ST_XMax(${alias}.geom_postgis) - ST_XMin(${alias}.geom_postgis) > 180 AND ${alias}.geometry IS NOT NULL
    THEN ST_CollectionExtract(
      (SELECT ST_Collect(CASE WHEN ${crossesSeam("d.geom")}
          THEN ST_WrapX(ST_ShiftLongitude(d.geom), 180, -360) ELSE d.geom END)
        FROM ST_Dump(ST_CollectionExtract(ST_SetSRID(ST_GeomFromGeoJSON(${alias}.geometry::text), 4326), 3)) d),
      3)
  ELSE ${alias}.geom_postgis
END`;
}

/**
 * A `WITH` clause naming `found`: the pieces of the realm's features of a layer that meet a drawn area, each with the
 * feature's `properties`, its `shape` (a piece of a shape across 180° is split there and repaired) and the `area`. $1 = the area's GeoJSON, $2 = the realm. A wide
 * row is chosen by latitude alone (its extent in PostGIS can leave out the longitudes next to 180°), along longitude 0,
 * which every wide extent crosses.
 */
export function areaRowsSql(layerType: "altitudes" | "climate"): string {
  return `WITH drawn AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS area),
  near AS MATERIALIZED (
    SELECT ml.properties, area, d.geom AS piece, ${WIDE_ROW} AS wide
    FROM drawn JOIN map_layers ml
      ON geom_postgis && area
      OR geom_postgis && ST_MakeEnvelope(0, ST_YMin(area), 0, ST_YMax(area), 4326) AND ${WIDE_ROW}
    CROSS JOIN LATERAL ST_Dump(${unwrappedGeom("ml")}) d
    WHERE ml."isActive" = true AND ml."layerType" = '${layerType}' AND ml."worldId" = $2 AND d.geom && area
  ),
  -- Only the pieces by the area are repaired: a whole world-wide zone takes most of a second
  found AS MATERIALIZED (
    SELECT properties, area, shape FROM near,
      LATERAL (SELECT CASE WHEN wide THEN ST_CollectionExtract(ST_MakeValid(piece), 3) ELSE piece END AS shape) repaired
    WHERE ST_Intersects(shape, area)
  )`;
}
