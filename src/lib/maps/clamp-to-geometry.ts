import type { MultiPolygon, Polygon, Position } from "geojson";
import { distanceDeg, projectPointToSegment } from "./planar";

/** Ray-casting point-in-polygon test against a single polygon (outer ring + holes). */
function pointInPolygonRing(point: Position, rings: Position[][]): boolean {
  const [x, y] = point;
  // Test outer ring
  const outer = rings[0];
  if (!outer) return false;
  let inside = rayCast(x!, y!, outer);
  // Exclude holes
  for (let h = 1; h < rings.length; h++) {
    if (rayCast(x!, y!, rings[h]!)) inside = !inside;
  }
  return inside;
}

/** Check if a point is inside a Polygon or any polygon of a MultiPolygon. */
function pointInGeometry(point: Position, geometry: Polygon | MultiPolygon): boolean {
  if (geometry.type === "Polygon") {
    return pointInPolygonRing(point, geometry.coordinates);
  }
  for (const poly of geometry.coordinates) {
    if (pointInPolygonRing(point, poly)) return true;
  }
  return false;
}

/** If point is outside geometry, project it to the nearest point on the outer border. */
export function clampToGeometry(point: Position, geometry: Polygon | MultiPolygon): Position {
  if (pointInGeometry(point, geometry)) return point;

  // Find nearest point on any outer ring edge
  const outerRings: Position[][] =
    geometry.type === "Polygon"
      ? [geometry.coordinates[0]!]
      : geometry.coordinates.map((p) => p[0]!);

  let bestDist = Infinity;
  let bestPoint: Position = point;

  for (const ring of outerRings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const proj = projectPointToSegment(point, ring[i]!, ring[i + 1]!);
      const d = distanceDeg(point, proj);
      if (d < bestDist) {
        bestDist = d;
        bestPoint = proj;
      }
    }
  }

  return bestPoint;
}

function rayCast(x: number, y: number, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!,
      yi = ring[i]![1]!;
    const xj = ring[j]![0]!,
      yj = ring[j]![1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}
