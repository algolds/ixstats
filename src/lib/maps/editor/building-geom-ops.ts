/**
 * Pure low-level polygonal & linear clip/union/subtract helpers shared by `building-geom.ts`
 * and `src/lib/worldgen/continent-patch.ts` (acyclic).
 */
import type { Feature, LineString, MultiLineString, MultiPolygon, Polygon, Position } from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { difference as turfDifference } from "@turf/difference";
import { featureCollection } from "@turf/helpers";
import { intersect as turfIntersect } from "@turf/intersect";
import { union as turfUnion } from "@turf/union";
import { cleanPolygonGeometry } from "~/lib/maps/map-editor-geom";

export type Polygonal = Polygon | MultiPolygon;
export type LinearGeom = LineString | MultiLineString;

const asFeature = (geometry: Polygonal): Feature<Polygonal> => ({
  type: "Feature",
  properties: {},
  geometry,
});

export const bboxesOverlap = (a: Polygonal | LinearGeom, b: Polygonal | LinearGeom, pad = 0) => {
  const [aw, as, ae, an] = turfBBox(a);
  const [bw, bs, be, bn] = turfBBox(b);
  return aw - pad <= be && bw - pad <= ae && as - pad <= bn && bs - pad <= an;
};

/** True when two polygons share non-empty interior area (not just touching along an edge). */
export function polygonsOverlapArea(a: Polygonal, b: Polygonal): boolean {
  if (!bboxesOverlap(a, b)) return false;
  try {
    const inter = turfIntersect(featureCollection([asFeature(a), asFeature(b)]));
    if (!inter?.geometry) return false;
    return inter.geometry.type === "Polygon" || inter.geometry.type === "MultiPolygon";
  } catch {
    return false;
  }
}

/** Unions an array of polygonal geometries into a single mask (null if empty). */
export function unionPolygons(geoms: readonly Polygonal[]): Polygonal | null {
  if (geoms.length === 0) return null;
  if (geoms.length === 1) {
    const only = geoms[0]!;
    return (cleanPolygonGeometry(only) as Polygonal | null) ?? only;
  }
  try {
    const merged = turfUnion(featureCollection(geoms.map(asFeature)));
    if (merged?.geometry) {
      return (cleanPolygonGeometry(merged.geometry) as Polygonal | null) ?? (merged.geometry as Polygonal);
    }
  } catch {
    // Fall back to pairwise union if any input polygon is degenerate
  }
  let acc: Feature<Polygonal> | null = null;
  for (const g of geoms) {
    const f = asFeature(g);
    if (!acc) {
      acc = f;
      continue;
    }
    try {
      const merged = turfUnion(featureCollection([acc, f]));
      if (merged?.geometry) acc = merged as Feature<Polygonal>;
    } catch {
      // Keep accumulated geometry on degenerate input
    }
  }
  return acc ? ((cleanPolygonGeometry(acc.geometry) as Polygonal | null) ?? acc.geometry) : null;
}

export function clipPolygonToMask(target: Polygonal, landMask: Polygonal | null): Polygonal | null {
  if (!landMask || !bboxesOverlap(target, landMask)) return null;
  try {
    const clipped = turfIntersect(featureCollection([asFeature(target), asFeature(landMask)]));
    if (!clipped?.geometry) return null;
    return (cleanPolygonGeometry(clipped.geometry) as Polygonal | null) ?? null;
  } catch {
    return target;
  }
}

/**
 * `target` minus the cut-away area: unchanged (the same object) when they don't overlap, null when nothing is left.
 */
export function subtractArea(target: Polygonal, cut: Polygonal): Polygonal | null {
  if (!bboxesOverlap(target, cut)) return target;
  try {
    const rest = turfDifference(featureCollection([asFeature(target), asFeature(cut)]));
    if (!rest?.geometry) return null;
    return (cleanPolygonGeometry(rest.geometry) as Polygonal | null) ?? null;
  } catch {
    return target;
  }
}

function findBoundaryCrossing(
  a: Position,
  b: Position,
  poly: Polygonal,
  aInside: boolean
): Position {
  let lo = 0;
  let hi = 1;
  const ax = a[0]!;
  const ay = a[1]!;
  const dx = b[0]! - ax;
  const dy = b[1]! - ay;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) * 0.5;
    const inside = booleanPointInPolygon([ax + dx * mid, ay + dy * mid], poly);
    if (inside === aInside) lo = mid;
    else hi = mid;
  }
  const t = (lo + hi) * 0.5;
  return [ax + dx * t, ay + dy * t];
}

function filterLineByPolygon(
  geom: LinearGeom,
  poly: Polygonal,
  keepInside: boolean
): LinearGeom | null {
  if (!bboxesOverlap(geom, poly)) return keepInside ? null : geom;
  const lines: Position[][] = geom.type === "LineString" ? [geom.coordinates] : geom.coordinates;
  const kept: Position[][] = [];
  for (const coords of lines) {
    let run: Position[] = [];
    let prevPt: Position | null = null;
    let prevInside = false;
    for (const pt of coords) {
      const inside = pt.length >= 2 && booleanPointInPolygon([pt[0]!, pt[1]!], poly);
      if (prevPt && inside !== prevInside) {
        const cross = findBoundaryCrossing(prevPt, pt, poly, prevInside);
        if (prevInside === keepInside) {
          run.push(cross);
          if (run.length >= 2) kept.push(run);
          run = [];
        } else {
          run = [cross, pt];
        }
      } else if (inside === keepInside) {
        run.push(pt);
      }
      prevPt = pt;
      prevInside = inside;
    }
    if (run.length >= 2) kept.push(run);
  }
  if (kept.length === 0) return null;
  if (kept.length === 1) return { type: "LineString", coordinates: kept[0]! };
  return { type: "MultiLineString", coordinates: kept };
}

/** Removes portions of a river/line lying inside `cut`, returning null when completely removed. */
export function subtractLineFromArea(line: LinearGeom, cut: Polygonal): LinearGeom | null {
  return filterLineByPolygon(line, cut, false);
}

/** Keeps portions of a river/line lying inside `mask`, returning null when none remain. */
export function clipLineToMask(line: LinearGeom, mask: Polygonal): LinearGeom | null {
  return filterLineByPolygon(line, mask, true);
}
