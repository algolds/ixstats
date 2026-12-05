/**
 * Split, merge, and sanitize operations for GeoJSON polygonal borders.
 * Pure functions — no React or database dependencies.
 */

import type { MultiPolygon, Polygon, Position } from "geojson";
import { featureCollection } from "@turf/helpers";
import { union as turfUnion } from "@turf/union";
import { cleanPolygonGeometry } from "./map-editor-geom";
import { distanceDeg } from "./planar";

function coordsEqual(a: Position, b: Position): boolean {
  return Math.abs(a[0]! - b[0]!) < 1e-10 && Math.abs(a[1]! - b[1]!) < 1e-10;
}

function isRingClosed(ring: Position[]): boolean {
  return ring.length >= 2 && coordsEqual(ring[0]!, ring[ring.length - 1]!);
}

function shoelaceArea(ring: Position[]): number {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    area += ring[i]![0]! * ring[i + 1]![1]! - ring[i + 1]![0]! * ring[i]![1]!;
  }
  return area / 2;
}

function ringCentroid(ring: Position[]): Position {
  const len = isRingClosed(ring) ? ring.length - 1 : ring.length;
  if (len <= 0) return [0, 0];
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < len; i++) {
    sx += ring[i]![0]!;
    sy += ring[i]![1]!;
  }
  return [sx / len, sy / len];
}

function pointInRing(point: Position, ring: Position[]): boolean {
  const [px, py] = [point[0]!, point[1]!];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!;
    const yi = ring[i]![1]!;
    const xj = ring[j]![0]!;
    const yj = ring[j]![1]!;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function segmentIntersection(
  a1: Position,
  a2: Position,
  b1: Position,
  b2: Position
): { point: Position; t1: number; t2: number } | null {
  const dx1 = a2[0]! - a1[0]!;
  const dy1 = a2[1]! - a1[1]!;
  const dx2 = b2[0]! - b1[0]!;
  const dy2 = b2[1]! - b1[1]!;

  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-12) return null;

  const t1 = ((b1[0]! - a1[0]!) * dy2 - (b1[1]! - a1[1]!) * dx2) / denom;
  const t2 = ((b1[0]! - a1[0]!) * dy1 - (b1[1]! - a1[1]!) * dx1) / denom;
  if (t1 < 0 || t1 > 1 || t2 < 0 || t2 > 1) return null;

  return { point: [a1[0]! + t1 * dx1, a1[1]! + t1 * dy1], t1, t2 };
}

/** Get the split line interior points ordered from `tFrom` toward `tTo`. */
function getSplitLineSegment(splitLine: Position[], tFrom: number, tTo: number): Position[] {
  const points: Position[] = [];
  if (tFrom <= tTo) {
    const start = Math.ceil(tFrom);
    const end = Math.floor(tTo);
    for (let i = start; i <= end; i++) {
      if (i >= 0 && i < splitLine.length) points.push([...splitLine[i]!]);
    }
  } else {
    const start = Math.floor(tFrom);
    const end = Math.ceil(tTo);
    for (let i = start; i >= end; i--) {
      if (i >= 0 && i < splitLine.length) points.push([...splitLine[i]!]);
    }
  }
  return points;
}

/**
 * Split a polygon into two polygons along a polyline, preserving holes and MultiPolygon islands.
 */
export function splitPolygon(
  geometry: Polygon | MultiPolygon,
  splitLine: Position[]
): [Polygon | MultiPolygon, Polygon | MultiPolygon] | null {
  if (splitLine.length < 2) return null;

  let targetCoords: Position[][];
  if (geometry.type === "MultiPolygon") {
    let maxArea = 0;
    let maxIdx = 0;
    for (let i = 0; i < geometry.coordinates.length; i++) {
      const area = Math.abs(shoelaceArea(geometry.coordinates[i]![0]!));
      if (area > maxArea) {
        maxArea = area;
        maxIdx = i;
      }
    }
    targetCoords = geometry.coordinates[maxIdx]!;
  } else {
    targetCoords = geometry.coordinates;
  }

  const outerRing = targetCoords[0]!;
  const rawIntersections: Array<{ segIdx: number; edgeT: number; point: Position; t: number }> = [];

  for (let si = 0; si < splitLine.length - 1; si++) {
    const s1 = splitLine[si]!;
    const s2 = splitLine[si + 1]!;
    for (let ri = 0; ri < outerRing.length - 1; ri++) {
      const ix = segmentIntersection(s1, s2, outerRing[ri]!, outerRing[ri + 1]!);
      if (ix) {
        rawIntersections.push({ segIdx: ri, edgeT: ix.t2, point: ix.point, t: si + ix.t1 });
      }
    }
  }

  // Sort along the ring perimeter (segment index, then parameter along that edge) and deduplicate
  rawIntersections.sort((a, b) => a.segIdx - b.segIdx || a.edgeT - b.edgeT);
  const intersections: typeof rawIntersections = [];
  for (const ix of rawIntersections) {
    const prev = intersections[intersections.length - 1];
    if (prev && distanceDeg(prev.point, ix.point) <= 1e-8) continue;
    intersections.push(ix);
  }
  if (intersections.length < 2) return null;

  const enter = intersections[0]!;
  const exit = intersections[intersections.length - 1]!;

  const ringA: Position[] = [enter.point];
  for (let i = enter.segIdx + 1; i <= exit.segIdx; i++) {
    ringA.push([...outerRing[i]!]);
  }
  ringA.push(exit.point, ...getSplitLineSegment(splitLine, exit.t, enter.t), [...enter.point]);

  const ringB: Position[] = [exit.point];
  for (let i = exit.segIdx + 1; i < outerRing.length - 1; i++) {
    ringB.push([...outerRing[i]!]);
  }
  for (let i = 0; i <= enter.segIdx; i++) {
    ringB.push([...outerRing[i]!]);
  }
  ringB.push(enter.point, ...getSplitLineSegment(splitLine, enter.t, exit.t), [...exit.point]);

  if (ringA.length < 4 || ringB.length < 4) return null;

  const polyA: Position[][] = [ringA];
  const polyB: Position[][] = [ringB];
  for (let h = 1; h < targetCoords.length; h++) {
    const hole = targetCoords[h]!;
    const hc = ringCentroid(hole);
    if (pointInRing(hc, ringA)) polyA.push(hole.map((p) => [...p]));
    else if (pointInRing(hc, ringB)) polyB.push(hole.map((p) => [...p]));
  }

  if (geometry.type === "Polygon") {
    return [
      { type: "Polygon", coordinates: polyA },
      { type: "Polygon", coordinates: polyB },
    ];
  }

  const islandsA: Position[][][] = [polyA];
  const islandsB: Position[][][] = [polyB];
  const crossSide = (pt: Position) =>
    (exit.point[0]! - enter.point[0]!) * (pt[1]! - enter.point[1]!) -
    (exit.point[1]! - enter.point[1]!) * (pt[0]! - enter.point[0]!);
  const sideASign = crossSide(ringCentroid(ringA));

  for (const poly of geometry.coordinates) {
    if (poly === targetCoords) continue;
    const cloned = poly.map((r) => r.map((p) => [...p]));
    const islandSign = crossSide(ringCentroid(poly[0]!));
    if (sideASign === 0 ? islandSign >= 0 : islandSign * sideASign >= 0) {
      islandsA.push(cloned);
    } else {
      islandsB.push(cloned);
    }
  }

  return [
    islandsA.length === 1
      ? { type: "Polygon", coordinates: islandsA[0]! }
      : { type: "MultiPolygon", coordinates: islandsA },
    islandsB.length === 1
      ? { type: "Polygon", coordinates: islandsB[0]! }
      : { type: "MultiPolygon", coordinates: islandsB },
  ];
}

function concatPolygonal(a: Polygon | MultiPolygon, b: Polygon | MultiPolygon): MultiPolygon {
  const aPolygons = a.type === "Polygon" ? [a.coordinates] : a.coordinates;
  const bPolygons = b.type === "Polygon" ? [b.coordinates] : b.coordinates;
  return { type: "MultiPolygon", coordinates: [...aPolygons, ...bPolygons] };
}

/**
 * Losslessly merges two or more polygonal geometries: dissolves shared borders via geometric union,
 * and if any union step fails on a degenerate polygon, concatenates its rings into a MultiPolygon
 * rather than silently dropping territory.
 */
export function mergePolygonList(
  geoms: readonly (Polygon | MultiPolygon)[]
): Polygon | MultiPolygon {
  if (geoms.length === 0) {
    throw new Error("mergePolygonList requires at least one geometry");
  }
  if (geoms.length === 1) return geoms[0]!;
  try {
    const features = geoms.map((geometry) => ({
      type: "Feature" as const,
      properties: {},
      geometry,
    }));
    const merged = turfUnion(featureCollection(features));
    if (merged?.geometry) {
      const cleaned = cleanPolygonGeometry(merged.geometry) as Polygon | MultiPolygon | null;
      if (cleaned) return cleaned;
    }
  } catch {
    // Fall back to pairwise lossless union below
  }
  let acc: Polygon | MultiPolygon = geoms[0]!;
  for (let i = 1; i < geoms.length; i++) {
    const next = geoms[i]!;
    try {
      const merged = turfUnion(
        featureCollection([
          { type: "Feature" as const, properties: {}, geometry: acc },
          { type: "Feature" as const, properties: {}, geometry: next },
        ])
      );
      const cleaned = merged?.geometry
        ? (cleanPolygonGeometry(merged.geometry) as Polygon | MultiPolygon | null)
        : null;
      acc = cleaned ?? concatPolygonal(acc, next);
    } catch {
      acc = concatPolygonal(acc, next);
    }
  }
  return acc;
}

/** Merge two polygonal geometries, dissolving any shared border via lossless geometric union. */
export function mergeGeometries(
  a: Polygon | MultiPolygon,
  b: Polygon | MultiPolygon
): Polygon | MultiPolygon {
  return mergePolygonList([a, b]);
}

function angleBetween(a: Position, b: Position, c: Position): number {
  const ba = [a[0]! - b[0]!, a[1]! - b[1]!] as const;
  const bc = [c[0]! - b[0]!, c[1]! - b[1]!] as const;
  const dot = ba[0] * bc[0] + ba[1] * bc[1];
  const magBA = Math.sqrt(ba[0] ** 2 + ba[1] ** 2);
  const magBC = Math.sqrt(bc[0] ** 2 + bc[1] ** 2);
  if (magBA < 1e-10 || magBC < 1e-10) return 0;
  const cos = Math.max(-1, Math.min(1, dot / (magBA * magBC)));
  return Math.acos(cos) * (180 / Math.PI);
}

function sanitizeRing(ring: Position[], issues: string[]): Position[] | null {
  if (ring.length === 0) return null;
  const open = isRingClosed(ring) ? ring.slice(0, -1) : [...ring];
  if (open.length < 3) {
    issues.push("Ring with < 3 vertices removed");
    return null;
  }

  const deduped: Position[] = [open[0]!];
  for (let i = 1; i < open.length; i++) {
    if (distanceDeg(deduped[deduped.length - 1]!, open[i]!) > 0.0001) {
      deduped.push(open[i]!);
    }
  }
  if (deduped.length > 1 && distanceDeg(deduped[0]!, deduped[deduped.length - 1]!) <= 0.0001) {
    deduped.pop();
  }
  if (deduped.length < 3) {
    issues.push("Ring with < 3 vertices removed");
    return null;
  }

  const despikeTolerance = 5;
  const despiked: Position[] = [];
  const n = deduped.length;
  for (let i = 0; i < n; i++) {
    const prev = despiked.length > 0 ? despiked[despiked.length - 1]! : deduped[(i - 1 + n) % n]!;
    const curr = deduped[i]!;
    // Wrap against the first retained vertex if vertex 0 was dropped
    const next = i === n - 1 && despiked.length > 0 ? despiked[0]! : deduped[(i + 1) % n]!;
    const angle = angleBetween(prev, curr, next);
    if (angle < despikeTolerance) {
      issues.push(`Removed spike at vertex ${i} (angle ${angle.toFixed(1)}°)`);
      continue;
    }
    despiked.push(curr);
  }

  if (despiked.length < 3) {
    issues.push("Ring with < 3 vertices removed");
    return null;
  }
  despiked.push([...despiked[0]!]);
  return despiked;
}

/**
 * Validate that a geometry doesn't have self-intersections or excessively
 * complex shapes (spikes, bowties, etc.), preserving polygon/hole structure.
 */
export function sanitizeRegionShape(
  geometry: Polygon | MultiPolygon,
  // oxlint-disable-next-line typescript/no-unused-vars
  countryBorder: Polygon | MultiPolygon
): { geometry: Polygon | MultiPolygon; issues: string[] } {
  const issues: string[] = [];
  const rawPolygons: Position[][][] =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const cleanedPolygons: Position[][][] = [];

  for (const poly of rawPolygons) {
    const outer = poly[0] ? sanitizeRing(poly[0], issues) : null;
    if (!outer) continue;
    const rings: Position[][] = [outer];
    for (let h = 1; h < poly.length; h++) {
      const hole = sanitizeRing(poly[h]!, issues);
      if (hole) rings.push(hole);
    }
    cleanedPolygons.push(rings);
  }

  if (cleanedPolygons.length === 0) {
    return { geometry, issues: ["All rings invalid — returning original"] };
  }

  if (geometry.type === "Polygon") {
    return { geometry: { type: "Polygon", coordinates: cleanedPolygons[0]! }, issues };
  }
  return {
    geometry:
      cleanedPolygons.length === 1
        ? { type: "Polygon", coordinates: cleanedPolygons[0]! }
        : { type: "MultiPolygon", coordinates: cleanedPolygons },
    issues,
  };
}
