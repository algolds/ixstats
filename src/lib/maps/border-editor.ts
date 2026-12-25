/**
 * Border Editor - Pure geometry operations for political border editing.
 *
 * All functions operate on GeoJSON coordinates (WGS84 [lng, lat]).
 * No React or database dependencies — purely functional.
 */

import type { Position, Polygon, MultiPolygon } from "geojson";
import { distanceDeg, keepsGround, projectPointToSegment, runsAlong } from "./planar";
import { kmPerDegree, kmPerDegreeLng, unwrapRingLng } from "./planet";
import { polygonPlanarArea } from "./ring-assembly";

// Re-exported for the editor components that import them from here
export { distanceDeg, projectPointToSegment };

export interface VertexRef {
  ringIndex: number;
  vertexIndex: number;
  coord: Position;
}

export interface EdgeRef {
  ringIndex: number;
  startIndex: number;
  endIndex: number;
  midpoint: Position;
}

interface NearestResult<T> {
  ref: T;
  distance: number; // degrees (approximate)
}

/** Get all rings from a Polygon or MultiPolygon as flat arrays. */
export function getAllRings(geometry: Polygon | MultiPolygon): Position[][] {
  if (geometry.type === "Polygon") {
    return geometry.coordinates;
  }
  return geometry.coordinates.flat();
}

/** Rebuild a Polygon/MultiPolygon from modified rings (preserving original structure). */
export function rebuildGeometry(
  original: Polygon | MultiPolygon,
  rings: Position[][]
): Polygon | MultiPolygon {
  if (original.type === "Polygon") {
    return { type: "Polygon", coordinates: rings };
  }

  // Reconstruct MultiPolygon ring groupings
  const result: Position[][][] = [];
  let ringIdx = 0;
  for (const polygon of original.coordinates) {
    const polyRings: Position[][] = [];
    for (let r = 0; r < polygon.length; r++) {
      if (ringIdx < rings.length) {
        polyRings.push(rings[ringIdx]!);
        ringIdx++;
      }
    }
    if (polyRings.length > 0) result.push(polyRings);
  }
  return { type: "MultiPolygon", coordinates: result };
}

/** Get all vertices from a geometry (excluding ring-closing duplicates). */
export function getVertices(geometry: Polygon | MultiPolygon): VertexRef[] {
  const rings = getAllRings(geometry);
  const vertices: VertexRef[] = [];
  for (let ri = 0; ri < rings.length; ri++) {
    const ring = rings[ri]!;
    // Skip last vertex if it duplicates the first (ring closure)
    const len = isRingClosed(ring) ? ring.length - 1 : ring.length;
    for (let vi = 0; vi < len; vi++) {
      vertices.push({ ringIndex: ri, vertexIndex: vi, coord: ring[vi]! });
    }
  }
  return vertices;
}

/** Helper to shallow-clone rings array and copy only the target ring for mutation (Copy-on-Write) */
function cloneRingsWithTarget(
  geometry: Polygon | MultiPolygon,
  targetRingIndex: number
): Position[][] | null {
  const allRings = getAllRings(geometry);
  if (targetRingIndex < 0 || targetRingIndex >= allRings.length) return null;
  const rings = [...allRings];
  rings[targetRingIndex] = allRings[targetRingIndex]!.map((c) => [...c]);
  return rings;
}

/** Move a vertex to a new position, returning new geometry. */
export function moveVertex(
  geometry: Polygon | MultiPolygon,
  ref: VertexRef,
  to: Position
): Polygon | MultiPolygon {
  const rings = cloneRingsWithTarget(geometry, ref.ringIndex);
  if (!rings) return geometry;
  const ring = rings[ref.ringIndex];
  if (!ring) return geometry;

  const closed = isRingClosed(ring);
  ring[ref.vertexIndex] = to;

  // If this is the first vertex and ring is closed, update the closing vertex too
  if (ref.vertexIndex === 0 && closed) {
    ring[ring.length - 1] = [...to];
  }

  return rebuildGeometry(geometry, rings);
}

/** Add a vertex on an edge (between two existing vertices), returning new geometry. */
export function addVertex(
  geometry: Polygon | MultiPolygon,
  edge: EdgeRef,
  at: Position
): Polygon | MultiPolygon {
  const rings = cloneRingsWithTarget(geometry, edge.ringIndex);
  if (!rings) return geometry;
  const ring = rings[edge.ringIndex];
  if (!ring) return geometry;

  // Insert after startIndex
  ring.splice(edge.startIndex + 1, 0, at);

  return rebuildGeometry(geometry, rings);
}

/** Remove a vertex, returning new geometry. Returns null if ring would become invalid (<4 points). */
export function removeVertex(
  geometry: Polygon | MultiPolygon,
  ref: VertexRef
): Polygon | MultiPolygon | null {
  const rings = cloneRingsWithTarget(geometry, ref.ringIndex);
  if (!rings) return geometry;
  const ring = rings[ref.ringIndex];
  if (!ring) return geometry;

  const wasClosed = isRingClosed(ring);
  const effectiveLen = wasClosed ? ring.length - 1 : ring.length;
  if (effectiveLen <= 3) return null; // Minimum polygon is a triangle
  if (ref.vertexIndex < 0 || ref.vertexIndex > (wasClosed ? effectiveLen : effectiveLen - 1)) {
    return geometry;
  }

  if (wasClosed) ring.pop();
  const idx = wasClosed && ref.vertexIndex === ring.length ? 0 : ref.vertexIndex;
  ring.splice(idx, 1);
  if (ring.length > 0 && (wasClosed || !coordsEqual(ring[0]!, ring[ring.length - 1]!))) {
    ring.push([...ring[0]!]);
  }

  return rebuildGeometry(geometry, rings);
}

/** Find the nearest vertex to a point. */
export function findNearestVertex(
  geometry: Polygon | MultiPolygon,
  point: Position
): NearestResult<VertexRef> | null {
  const vertices = getVertices(geometry);
  if (vertices.length === 0) return null;

  let best: NearestResult<VertexRef> | null = null;
  for (const v of vertices) {
    const d = distanceDeg(point, v.coord);
    if (!best || d < best.distance) {
      best = { ref: v, distance: d };
    }
  }
  return best;
}

/** Find the nearest edge to a point (for inserting a new vertex). */
export function findNearestEdge(
  geometry: Polygon | MultiPolygon,
  point: Position
): NearestResult<EdgeRef> | null {
  const rings = getAllRings(geometry);
  let best: NearestResult<EdgeRef> | null = null;

  for (let ri = 0; ri < rings.length; ri++) {
    const ring = rings[ri]!;
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i]!;
      const b = ring[i + 1]!;
      const proj = projectPointToSegment(point, a, b);
      const d = distanceDeg(point, proj);
      const mid: Position = [(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2];

      if (!best || d < best.distance) {
        best = {
          ref: { ringIndex: ri, startIndex: i, endIndex: i + 1, midpoint: mid },
          distance: d,
        };
      }
    }
  }
  return best;
}

/** Calculate approximate area of a geometry in square kilometers: each polygon's outer ring less its holes. */
export function calculateArea(geometry: Polygon | MultiPolygon): number {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const totalArea = polygons.reduce((sum, rings) => sum + polygonPlanarArea(rings), 0);

  // Convert from square degrees to approximate sq km (planet.ts: 1° ≈ 111.32 km at the equator).
  // IxEarth scale is baked into the map geometry, so no additional scale factor is needed
  // (verified: PostGIS matches roster at 0.999).
  const centroid = calculateCentroid(geometry);
  return totalArea * kmPerDegree() * kmPerDegreeLng(centroid[1]!);
}

/** Calculate centroid of a geometry. */
export function calculateCentroid(geometry: Polygon | MultiPolygon): Position {
  const rings = getAllRings(geometry);
  let totalLng = 0;
  let totalLat = 0;
  let count = 0;

  for (const ring of rings) {
    for (const coord of ring) {
      totalLng += coord[0]!;
      totalLat += coord[1]!;
      count++;
    }
  }

  return count > 0 ? [totalLng / count, totalLat / count] : [0, 0];
}

/** Calculate bounding box [minLng, minLat, maxLng, maxLat]. */
export function calculateBBox(geometry: Polygon | MultiPolygon): [number, number, number, number] {
  const rings = getAllRings(geometry);
  let minLng = Infinity,
    minLat = Infinity,
    maxLng = -Infinity,
    maxLat = -Infinity;

  for (const ring of rings) {
    for (const coord of ring) {
      if (coord[0]! < minLng) minLng = coord[0]!;
      if (coord[0]! > maxLng) maxLng = coord[0]!;
      if (coord[1]! < minLat) minLat = coord[1]!;
      if (coord[1]! > maxLat) maxLat = coord[1]!;
    }
  }

  return [minLng, minLat, maxLng, maxLat];
}

/** `lng` moved by whole turns into [-180, 180], where stored shapes keep every vertex (the server refuses others). */
export const wrapLng = (lng: number): number =>
  lng >= -180 && lng <= 180 ? lng : ((((lng + 180) % 360) + 360) % 360) - 180;

/** The shape with every vertex wrapped into [-180, 180]; the same object when nothing was outside. */
export function wrapGeometryLng<G extends Polygon | MultiPolygon>(geometry: G): G {
  const [minLng, , maxLng] = calculateBBox(geometry);
  if (minLng >= -180 && maxLng <= 180) return geometry;
  const ring = (r: Position[]) => r.map(([lng, ...rest]) => [wrapLng(lng!), ...rest]);
  return (
    geometry.type === "Polygon"
      ? { ...geometry, coordinates: geometry.coordinates.map(ring) }
      : { ...geometry, coordinates: geometry.coordinates.map((poly) => poly.map(ring)) }
  ) as G;
}

/**
 * The shape for drawing and editing: each ring stored across ±180° (179.9 → -179.9) made continuous, which a Mercator
 * map with world copies draws in place instead of as an edge across the whole map. `wrapGeometryLng` undoes it on save.
 */
export function unwrapSeamRings<G extends Polygon | MultiPolygon>(geometry: G): G {
  let changed = false;
  const ring = (r: Position[]) => {
    const out = unwrapRingLng(r);
    if (out !== r) changed = true;
    return out;
  };
  const next =
    geometry.type === "Polygon"
      ? { ...geometry, coordinates: geometry.coordinates.map(ring) }
      : { ...geometry, coordinates: geometry.coordinates.map((poly) => poly.map(ring)) };
  return changed ? (next as G) : geometry;
}

/**
 * A continuous copy for measuring: seam rings unwrapped, then, when the shape still spans more than 180°, each part
 * moved by whole turns next to the circular mean longitude (an island group on both sides of ±180° comes together; a
 * nation that is truly wide keeps every part where it is). Same object when nothing moves.
 */
export function continuousCopy<G extends Polygon | MultiPolygon>(geometry: G): G {
  const g = unwrapSeamRings(geometry);
  if (g.type !== "MultiPolygon") return g;
  const [minLng, , maxLng] = calculateBBox(g);
  if (maxLng - minLng <= 180) return g;
  let sin = 0;
  let cos = 0;
  for (const poly of g.coordinates) {
    for (const [lng] of poly[0] ?? []) {
      sin += Math.sin((lng! * Math.PI) / 180);
      cos += Math.cos((lng! * Math.PI) / 180);
    }
  }
  const mid = (Math.atan2(sin, cos) * 180) / Math.PI;
  let moved = false;
  const coordinates = g.coordinates.map((poly) => {
    const shift = 360 * Math.round(((poly[0]?.[0]?.[0] ?? mid) - mid) / 360);
    if (shift === 0) return poly;
    moved = true;
    return poly.map((r) => r.map(([lng, ...rest]) => [lng! - shift, ...rest]));
  });
  return moved ? ({ ...g, coordinates } as G) : g;
}

const midLngCache = new WeakMap<object, number>();

/**
 * A pointer's `lng` moved by whole turns next to the edited shape. A Mercator map draws world copies and reports a
 * point on one as lng ± 360, and a drag past the seam goes beyond ±180; unwrapped here, the point lands on the shape
 * and stays continuous while editing, and `wrapGeometryLng` brings it back into range on save.
 */
export function lngNearShape(
  lng: number,
  geometry: Polygon | MultiPolygon | null | undefined
): number {
  if (!geometry) return lng;
  let mid = midLngCache.get(geometry);
  if (mid === undefined) {
    const [minLng, , maxLng] = calculateBBox(geometry);
    mid = (minLng + maxLng) / 2;
    midLngCache.set(geometry, mid);
  }
  return lng - 360 * Math.round((lng - mid) / 360);
}

/** Validate geometry: check ring closure, minimum vertices, etc. */
export function validateGeometry(geometry: Polygon | MultiPolygon): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const rings = getAllRings(geometry);

  if (rings.length === 0) {
    errors.push("Geometry has no rings");
    return { valid: false, errors };
  }

  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i]!;
    if (ring.length < 4) {
      errors.push(`Ring ${i} has fewer than 4 coordinates (minimum for a valid polygon)`);
    }
    if (!isRingClosed(ring)) {
      errors.push(`Ring ${i} is not closed (first and last coordinates differ)`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export * from "./border-undo";

function isRingClosed(ring: Position[]): boolean {
  if (ring.length < 2) return false;
  return coordsEqual(ring[0]!, ring[ring.length - 1]!);
}

function coordsEqual(a: Position, b: Position): boolean {
  return Math.abs(a[0]! - b[0]!) < 1e-10 && Math.abs(a[1]! - b[1]!) < 1e-10;
}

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

export interface AltitudeSnapResult {
  position: Position;
  zoneId: string;
  distance: number;
}

/**
 * Find the nearest point on any altitude zone boundary within snap distance.
 * Searches all edges of altitude zone polygons for the closest point
 * to the given position.
 */

/** Douglas-Peucker line simplification on a single ring. */
function douglasPeucker(ring: Position[], tolerance: number): Position[] {
  if (ring.length <= 2) return ring;

  let maxDist = 0;
  let maxIdx = 0;
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;

  for (let i = 1; i < ring.length - 1; i++) {
    const d = perpendicularDistance(ring[i]!, first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }

  if (maxDist > tolerance) {
    const left = douglasPeucker(ring.slice(0, maxIdx + 1), tolerance);
    const right = douglasPeucker(ring.slice(maxIdx), tolerance);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function perpendicularDistance(p: Position, a: Position, b: Position): number {
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-20) return distanceDeg(p, a);
  const t = ((p[0]! - a[0]!) * dx + (p[1]! - a[1]!) * dy) / lenSq;
  const proj: Position = [a[0]! + t * dx, a[1]! + t * dy];
  return distanceDeg(p, proj);
}

/**
 * Simplify a Polygon or MultiPolygon using Douglas-Peucker.
 * Tolerance is in degrees (~0.002 ≈ 220m at equator).
 * Preserves ring closure and minimum vertex count.
 */
export function simplifyGeometry(
  geometry: Polygon | MultiPolygon,
  tolerance: number = 0.002,
  neighbors?: Array<{ id: string; geometry: Polygon | MultiPolygon }>
): Polygon | MultiPolygon {
  // When neighbors are provided, use topology-preserving simplification
  if (neighbors && neighbors.length > 0) {
    try {
      const { simplifySingleProvince } =
        require("~/lib/maps/province-importer/topo-simplify") as typeof import("~/lib/maps/province-importer/topo-simplify");
      const target = { type: "Feature" as const, properties: {}, geometry };
      const neighborFeatures = neighbors.map((n) => ({
        type: "Feature" as const,
        properties: { id: n.id },
        geometry: n.geometry,
      }));
      const result = simplifySingleProvince(target, neighborFeatures);
      return result.geometry;
    } catch {
      // Fall through to Douglas-Peucker if topo-simplify fails
    }
  }

  // Douglas-Peucker fallback (no neighbor awareness)
  const rings = getAllRings(geometry).map((ring) => {
    const closed = isRingClosed(ring);
    // Work on open ring for simplification
    const open = closed ? ring.slice(0, -1) : ring;
    const simplified = douglasPeucker(open, tolerance);
    // Ensure minimum 3 unique vertices for a valid polygon ring
    const result = simplified.length >= 3 ? simplified : open;
    // Re-close
    if (result.length > 0 && !coordsEqual(result[0]!, result[result.length - 1]!)) {
      return [...result, [...result[0]!]];
    }
    return result;
  });
  return rebuildGeometry(geometry, rings);
}

interface GeometryBBox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

const geometryBBoxCache = new WeakMap<Polygon | MultiPolygon, GeometryBBox>();

/** Get visual bounding box of Polygon/MultiPolygon using a WeakMap cache (no object mutation). */
function getGeometryBBox(geom: Polygon | MultiPolygon): GeometryBBox {
  const cached = geometryBBoxCache.get(geom);
  if (cached) return cached;

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  const rings = getAllRings(geom);
  for (const ring of rings) {
    for (const coord of ring) {
      if (coord[0]! < minLng) minLng = coord[0]!;
      if (coord[0]! > maxLng) maxLng = coord[0]!;
      if (coord[1]! < minLat) minLat = coord[1]!;
      if (coord[1]! > maxLat) maxLat = coord[1]!;
    }
  }

  const bbox: GeometryBBox = { minLng, minLat, maxLng, maxLat };
  geometryBBoxCache.set(geom, bbox);
  return bbox;
}

/** Whether `point` lies inside the geometry's bounding box padded by `tolerance`. */
function isNearGeometry(point: Position, geom: Polygon | MultiPolygon, tolerance: number): boolean {
  const bbox = getGeometryBBox(geom);
  return !(
    point[0] < bbox.minLng - tolerance ||
    point[0] > bbox.maxLng + tolerance ||
    point[1] < bbox.minLat - tolerance ||
    point[1] > bbox.maxLat + tolerance
  );
}

/** Call `visit` with each ring vertex, or with the closest point on each ring edge, and its distance to `point`. */
function visitSnapCandidates(
  point: Position,
  rings: Position[][],
  mode: "vertex" | "segment",
  visit: (position: Position, distance: number) => void
): void {
  for (const ring of rings) {
    if (mode === "vertex") {
      for (const vertex of ring) visit(vertex, distanceDeg(point, vertex));
      continue;
    }
    for (let i = 0; i < ring.length - 1; i++) {
      const proj = projectPointToSegment(point, ring[i]!, ring[i + 1]!);
      visit(proj, distanceDeg(point, proj));
    }
  }
}

const continuousBorders = new WeakMap<Polygon | MultiPolygon, Polygon | MultiPolygon>();

function continuousBorder(geometry: Polygon | MultiPolygon): Polygon | MultiPolygon {
  let border = continuousBorders.get(geometry);
  if (!border) {
    border = continuousCopy(geometry);
    continuousBorders.set(geometry, border);
  }
  return border;
}

/**
 * Snap a point to the nearest vertex or edge across a collection of geometries.
 * Prioritizes vertex snapping globally over line projection snapping.
 */
export function snapPointToGeometries(
  point: Position,
  geometries: (Polygon | MultiPolygon)[],
  tolerance: number = 0.015
): Position {
  // Each border continuous across ±180°, and the point on its turn of the globe: a ring that jumps there would be a
  // line round the world to snap to, and the map counts on past 180 on the far side
  const nearby = geometries.flatMap((geom) => {
    const border = continuousBorder(geom);
    const at: Position = [lngNearShape(point[0]!, border), point[1]!];
    return isNearGeometry(at, border, tolerance) ? [{ border, at }] : [];
  });

  const closest = (mode: "vertex" | "segment"): Position | null => {
    let bestDist = Infinity;
    let bestPos: Position | null = null;
    for (const { border, at } of nearby) {
      const turn = point[0]! - at[0]!;
      visitSnapCandidates(at, getAllRings(border), mode, (position, d) => {
        if (d < bestDist && d <= tolerance) {
          bestDist = d;
          bestPos = turn === 0 ? position : [position[0]! + turn, position[1]!];
        }
      });
    }
    return bestPos;
  };

  return closest("vertex") ?? closest("segment") ?? point;
}

/**
 * Snap a region's geometry to neighboring region borders and the country border,
 * intelligently filling gaps between adjacent regions.
 *
 * Algorithm:
 * 1. For each vertex of the current geometry, find the nearest point on:
 *    a) Any neighboring region's border (within snapTolerance)
 *    b) The country border (within snapTolerance)
 * 2. For edges where BOTH endpoints snapped to the same neighbor, insert
 *    intermediate vertices along the neighbor's border to fill the gap.
 * 3. For edges where both endpoints snapped to the country border, insert
 *    intermediate border vertices (already handled by snapGeometryToBorder).
 *
 * This ensures region borders either:
 * - Share exact vertices with a neighbor (no gaps)
 * - Follow the country border exactly
 * - Are interior edges (far from both)
 */
export function snapToNeighborBorders(
  geometry: Polygon | MultiPolygon,
  neighbors: Array<{ id: string; geometry: Polygon | MultiPolygon }>,
  countryBorder: Polygon | MultiPolygon,
  snapTolerance: number = 0.02 // ~2.2km at equator
): Polygon | MultiPolygon {
  if (neighbors.length === 0) return geometry;

  const rings = getAllRings(geometry);
  const newRings: Position[][] = [];

  for (const ring of rings) {
    const newRing: Position[] = [];

    for (let i = 0; i < ring.length - 1; i++) {
      const vertex = ring[i]!;
      const nextVertex = ring[i + 1]!;

      // Snap current vertex to nearest neighbor or country border
      const snappedVertex = snapPointToNeighborOrBorder(
        vertex,
        neighbors,
        countryBorder,
        snapTolerance
      );
      newRing.push(snappedVertex.position);

      // Check if current and next vertex both snap to the same neighbor
      const snappedNext = snapPointToNeighborOrBorder(
        nextVertex,
        neighbors,
        countryBorder,
        snapTolerance
      );

      if (snappedVertex.neighborId && snappedVertex.neighborId === snappedNext.neighborId) {
        // Both vertices snap to the same neighbor — insert intermediate
        // vertices along that neighbor's border to fill the gap
        const neighbor = neighbors.find((n) => n.id === snappedVertex.neighborId);
        if (neighbor) {
          const intermediates = getIntermediateVertices(
            snappedVertex.position,
            snappedNext.position,
            neighbor.geometry,
            0.005, // min segment length to insert
            snapTolerance
          );
          for (const pt of intermediates) {
            newRing.push(pt);
          }
        }
      } else if (
        snappedVertex.isBorderSnap &&
        snappedNext.isBorderSnap &&
        !snappedVertex.neighborId &&
        !snappedNext.neighborId
      ) {
        // Both snap to country border — insert border path vertices
        const intermediates = getIntermediateVertices(
          snappedVertex.position,
          snappedNext.position,
          countryBorder,
          0.005,
          snapTolerance
        );
        for (const pt of intermediates) {
          newRing.push(pt);
        }
      }
    }

    // Close the ring
    if (newRing.length >= 3) {
      newRing.push([...newRing[0]!]);
      newRings.push(keepsGround(ring, newRing) ? newRing : ring);
    }
  }

  if (newRings.length === 0) return geometry;
  return rebuildGeometry(geometry, newRings);
}

interface SnapResult {
  position: Position;
  distance: number;
  neighborId: string | null;
  isBorderSnap: boolean;
}

function snapPointToNeighborOrBorder(
  point: Position,
  neighbors: Array<{ id: string; geometry: Polygon | MultiPolygon }>,
  countryBorder: Polygon | MultiPolygon,
  tolerance: number
): SnapResult {
  // Neighbors first, then the country border (this order breaks distance ties)
  const sources = [
    ...neighbors
      .filter((n) => isNearGeometry(point, n.geometry, tolerance))
      .map((n) => ({ id: n.id as string | null, geometry: n.geometry, isBorder: false })),
    ...(isNearGeometry(point, countryBorder, tolerance)
      ? [{ id: null, geometry: countryBorder, isBorder: true }]
      : []),
  ];

  let best: SnapResult = {
    position: point,
    distance: Infinity,
    neighborId: null,
    isBorderSnap: false,
  };

  // Vertices of every source first, then edge projections; a later candidate must be strictly closer
  for (const mode of ["vertex", "segment"] as const) {
    for (const source of sources) {
      visitSnapCandidates(point, getAllRings(source.geometry), mode, (position, d) => {
        if (d < best.distance && d <= tolerance) {
          best = { position, distance: d, neighborId: source.id, isBorderSnap: source.isBorder };
        }
      });
    }
  }

  return best;
}

/**
 * Get intermediate vertices along a geometry's border between two points; none where the edge between them doesn't
 * run along it, as in a straight cut across the country.
 * Used to insert border-following vertices between two snapped endpoints.
 */
function getIntermediateVertices(
  start: Position,
  end: Position,
  geometry: Polygon | MultiPolygon,
  minSegmentLength: number,
  tolerance: number
): Position[] {
  const rings = getAllRings(geometry);
  const intermediates: Position[] = [];

  // Find the ring and positions where start/end are closest
  let bestRing: Position[] | null = null;
  let bestStartIdx = -1;
  let bestEndIdx = -1;
  let bestTotalDist = Infinity;

  for (const ring of rings) {
    let startIdx = -1;
    let endIdx = -1;
    let startDist = Infinity;
    let endDist = Infinity;

    for (let i = 0; i < ring.length - 1; i++) {
      const proj = projectPointToSegment(start, ring[i]!, ring[i + 1]!);
      const d = distanceDeg(start, proj);
      if (d < startDist) {
        startDist = d;
        startIdx = i;
      }

      const proj2 = projectPointToSegment(end, ring[i]!, ring[i + 1]!);
      const d2 = distanceDeg(end, proj2);
      if (d2 < endDist) {
        endDist = d2;
        endIdx = i;
      }
    }

    const totalDist = startDist + endDist;
    if (totalDist < bestTotalDist) {
      bestTotalDist = totalDist;
      bestRing = ring;
      bestStartIdx = startIdx;
      bestEndIdx = endIdx;
    }
  }

  if (!bestRing || bestStartIdx === bestEndIdx) return [];

  // Walk along the ring from startIdx to endIdx, collecting vertices
  const ringLen = bestRing.length - 1; // exclude closing duplicate
  const forwardDist = (bestEndIdx - bestStartIdx + ringLen) % ringLen;
  const backwardDist = (bestStartIdx - bestEndIdx + ringLen) % ringLen;

  // Walk the shorter path
  const step = forwardDist <= backwardDist ? 1 : -1;
  const count = Math.min(forwardDist, backwardDist);

  let idx = bestStartIdx;
  for (let i = 1; i < count; i++) {
    idx = (idx + step + ringLen) % ringLen;
    const pt = bestRing[idx]!;

    // Skip if too close to start or end
    if (distanceDeg(pt, start) < minSegmentLength) continue;
    if (distanceDeg(pt, end) < minSegmentLength) continue;

    intermediates.push(pt);
  }

  return runsAlong(intermediates, start, end, tolerance) ? intermediates : [];
}

/**
 * Insert a point into a Polygon or MultiPolygon geometry if it lies on one of
 * its boundary segments (within a small tolerance), but is not already a vertex.
 */
export function insertVertexIfOnSegment(
  geometry: Polygon | MultiPolygon,
  point: Position,
  tolerance: number = 1e-7
): { geometry: Polygon | MultiPolygon; modified: boolean } {
  const rings = getAllRings(geometry).map((r) => r.map((c) => [...c]));
  let modified = false;

  for (let ri = 0; ri < rings.length; ri++) {
    const ring = rings[ri]!;
    const newRing: Position[] = [];

    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i]!;
      const b = ring[i + 1]!;
      newRing.push(a);

      // Check if point is already equal to either endpoint of the segment
      const distA = distanceDeg(point, a);
      const distB = distanceDeg(point, b);

      if (distA > tolerance && distB > tolerance) {
        const proj = projectPointToSegment(point, a, b);
        const distToProj = distanceDeg(point, proj);

        if (distToProj <= tolerance) {
          // Check parameter t to make sure it's strictly between the endpoints
          const edgeLen = distanceDeg(a, b);
          const distAProj = distanceDeg(a, proj);
          const distBProj = distanceDeg(b, proj);

          if (edgeLen > tolerance && distAProj > tolerance && distBProj > tolerance) {
            newRing.push([...point]);
            modified = true;
          }
        }
      }
    }

    if (ring.length > 0) {
      newRing.push([...ring[ring.length - 1]!]);
    }

    if (modified) {
      rings[ri] = newRing;
    }
  }

  if (modified) {
    return {
      geometry: rebuildGeometry(geometry, rings),
      modified: true,
    };
  }

  return { geometry, modified: false };
}

/**
 * For two geometries A and B, find any vertices of A that lie on edges of B,
 * and insert them as vertices in B. Also find any vertices of B that lie on
 * edges of A, and insert them as vertices in A.
 */
export function alignSharedVertices(
  geomA: Polygon | MultiPolygon,
  geomB: Polygon | MultiPolygon,
  tolerance: number = 1e-7
): {
  geomA: Polygon | MultiPolygon;
  geomB: Polygon | MultiPolygon;
  modifiedA: boolean;
  modifiedB: boolean;
} {
  let currentA = structuredClone(geomA) as Polygon | MultiPolygon;
  let currentB = structuredClone(geomB) as Polygon | MultiPolygon;
  let modifiedA = false;
  let modifiedB = false;

  // Insert vertices of A into B
  const verticesA = getVertices(currentA);
  for (const v of verticesA) {
    const res = insertVertexIfOnSegment(currentB, v.coord, tolerance);
    if (res.modified) {
      currentB = res.geometry;
      modifiedB = true;
    }
  }

  // Insert vertices of B into A
  const verticesB = getVertices(currentB);
  for (const v of verticesB) {
    const res = insertVertexIfOnSegment(currentA, v.coord, tolerance);
    if (res.modified) {
      currentA = res.geometry;
      modifiedA = true;
    }
  }

  return { geomA: currentA, geomB: currentB, modifiedA, modifiedB };
}

export * from "./border-geometry-ops";
export * from "./border-shaping";
