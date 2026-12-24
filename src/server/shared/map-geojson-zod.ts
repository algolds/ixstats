/**
 * Shared Zod schemas for GeoJSON geometry inputs across World Editor tRPC routers.
 * Enforces finite WGS84 bounds (`[-180, 180] × [-90, 90]`) and structural/vertex caps so
 * malformed or oversized payloads are rejected before PostGIS or turf touches them.
 */
import * as z from "zod";

const MAX_RING_VERTICES = 20_000;
const MAX_RINGS_PER_POLYGON = 500;
const MAX_POLYGONS_PER_MULTIPOLYGON = 500;
const MAX_LINE_VERTICES = 20_000;

export const geoPositionSchema = z
  .array(z.number().finite())
  .min(2)
  .max(3)
  .refine((pos) => pos[0]! >= -180 && pos[0]! <= 180 && pos[1]! >= -90 && pos[1]! <= 90, {
    message: "Coordinates must be within WGS84 bounds (longitude -180..180, latitude -90..90)",
  });

export const geoLineStringSchema = z.object({
  type: z.literal("LineString"),
  coordinates: z.array(geoPositionSchema).min(2).max(MAX_LINE_VERTICES),
});

const ringSchema = z.array(geoPositionSchema).min(4).max(MAX_RING_VERTICES);

const polygonSchema = z.object({
  type: z.literal("Polygon"),
  coordinates: z.array(ringSchema).min(1).max(MAX_RINGS_PER_POLYGON),
});

const multiPolygonSchema = z.object({
  type: z.literal("MultiPolygon"),
  coordinates: z
    .array(z.array(ringSchema).min(1).max(MAX_RINGS_PER_POLYGON))
    .min(1)
    .max(MAX_POLYGONS_PER_MULTIPOLYGON),
});

function countPolygonalVertices(
  geom: z.infer<typeof polygonSchema> | z.infer<typeof multiPolygonSchema>
): number {
  let total = 0;
  if (geom.type === "Polygon") {
    for (const ring of geom.coordinates) total += ring.length;
    return total;
  }
  for (const poly of geom.coordinates) {
    for (const ring of poly) total += ring.length;
  }
  return total;
}

/** Strict non-empty GeoJSON Polygon / MultiPolygon schema with finite WGS84 bounds and a total-vertex cap. */
export function createPolygonalGeoJsonSchema(maxTotalVertices = 50_000) {
  return z
    .union([polygonSchema, multiPolygonSchema])
    .refine((geom) => countPolygonalVertices(geom) <= maxTotalVertices, {
      message: `Geometry exceeds maximum of ${maxTotalVertices.toLocaleString()} vertices`,
    });
}

export const geoPolygonalSchema = createPolygonalGeoJsonSchema(50_000);
export const geoBuildingPolygonalSchema = createPolygonalGeoJsonSchema(25_000);
