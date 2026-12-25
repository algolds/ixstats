/**
 * Pure low-level polygonal & linear clip/union/subtract helpers shared by `building-geom.ts`
 * and `src/lib/worldgen/continent-patch.ts` (acyclic).
 */
import type {
  Feature,
  LineString,
  MultiLineString,
  MultiPolygon,
  Polygon,
  Position,
} from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { difference as turfDifference } from "@turf/difference";
import { featureCollection } from "@turf/helpers";
import { intersect as turfIntersect } from "@turf/intersect";
import { union as turfUnion } from "@turf/union";
import { wrapGeometryLng } from "~/lib/maps/border-editor";
import { fitToSeam } from "~/lib/maps/import/world-seam";
import { cleanPolygonGeometry } from "~/lib/maps/map-editor-geom";
import { ringCrossesAntimeridian, splitCollectionAtAntimeridian } from "~/lib/maps/map-utils";
import { unwrapRingLng } from "~/lib/maps/planet";
import { polygonPlanarArea } from "~/lib/maps/ring-assembly";

export type Polygonal = Polygon | MultiPolygon;
export type LinearGeom = LineString | MultiLineString;

const polygonsOf = (g: Polygonal): Position[][][] =>
  g.type === "Polygon" ? [g.coordinates] : g.coordinates;

/** An edge drawn the whole way from one side of the map to the other: a band round a pole, not a crossing. */
export const goesRound = (ring: Position[]) =>
  ring.some((p, i) => i > 0 && Math.abs(p[0]! - ring[i - 1]![0]!) === 360);

/** One polygon's parts either side of ±180°; the polygon itself when it does not cross. */
function splitPolygonAtSeam(rings: Position[][]): Position[][][] {
  if (!rings.some(ringCrossesAntimeridian)) return [rings];
  const { features } = splitCollectionAtAntimeridian({
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: rings } },
    ],
  });
  const parts = features
    .flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : []))
    .filter((part) => polygonPlanarArea(part) > 1e-9);
  // Nothing left: an edge drawn the whole way round is a world-wide band, planar as it is; else a sliver on the seam
  return parts.length > 0 || !rings.some(goesRound) ? parts : [rings];
}

function splitPolygonalAtSeam(geometry: Polygonal): Polygonal {
  const inRange = wrapGeometryLng(geometry);
  if (!polygonsOf(inRange).some((rings) => rings.some(ringCrossesAntimeridian))) return inRange;
  const coordinates = polygonsOf(inRange).flatMap(splitPolygonAtSeam);
  return coordinates.length > 0 ? { type: "MultiPolygon", coordinates } : inRange;
}

function splitLinearAtSeam(geometry: LinearGeom): LinearGeom {
  const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
  const continuous = lines.map(unwrapRingLng);
  if (continuous.every((line, i) => line === lines[i])) return geometry;
  const split = fitToSeam({ type: "MultiLineString", coordinates: continuous });
  return split?.type === "MultiLineString" || split?.type === "LineString" ? split : geometry;
}

const seamCache = new WeakMap<Polygonal | LinearGeom, Polygonal | LinearGeom>();

function cachedSplit<G extends Polygonal | LinearGeom>(geometry: G, split: (g: G) => G): G {
  const cached = seamCache.get(geometry) as G | undefined;
  if (cached) return cached;
  const next = split(geometry);
  seamCache.set(geometry, next);
  return next;
}

/**
 * The shape as planar geometry can read it: a ring stored across ±180° (179.9 → -179.9) becomes parts either side of
 * the seam, the form the map generator and the sketch tools store. The same object when nothing crosses.
 */
export const splitAtSeam = (geometry: Polygonal): Polygonal =>
  cachedSplit(geometry, splitPolygonalAtSeam);

const splitLineAtSeam = (geometry: LinearGeom): LinearGeom =>
  cachedSplit(geometry, splitLinearAtSeam);

const isLine = (g: Polygonal | LinearGeom): g is LinearGeom =>
  g.type === "LineString" || g.type === "MultiLineString";

/** A shape as a feature for turf's planar operations, split at ±180° first. */
export const asFeature = (geometry: Polygonal): Feature<Polygonal> => ({
  type: "Feature",
  properties: {},
  geometry: splitAtSeam(geometry),
});

const bboxCache = new WeakMap<Polygonal | LinearGeom, [number, number, number, number]>();

/** Returns the cached `[minLng, minLat, maxLng, maxLat]` bounding box of a geometry (-180 to 180 when it crosses the seam). */
export function cachedBBox(geom: Polygonal | LinearGeom): [number, number, number, number] {
  let box = bboxCache.get(geom);
  if (!box) {
    const raw = turfBBox(isLine(geom) ? splitLineAtSeam(geom) : splitAtSeam(geom));
    box = [raw[0], raw[1], raw[2], raw[3]];
    bboxCache.set(geom, box);
  }
  return box;
}

export const bboxesOverlap = (a: Polygonal | LinearGeom, b: Polygonal | LinearGeom, pad = 0) => {
  const [aw, as, ae, an] = cachedBBox(a);
  const [bw, bs, be, bn] = cachedBBox(b);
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
      return (
        (cleanPolygonGeometry(merged.geometry) as Polygonal | null) ??
        (merged.geometry as Polygonal)
      );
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
    return null;
  }
}

/**
 * `target` minus the cut-away area: unchanged (the same object) when they don't overlap, null when nothing is left.
 */
export function subtractArea(target: Polygonal, cut: Polygonal): Polygonal | null {
  if (!polygonsOverlapArea(target, cut)) return target;
  try {
    const rest = turfDifference(featureCollection([asFeature(target), asFeature(cut)]));
    if (!rest?.geometry) return null;
    return (cleanPolygonGeometry(rest.geometry) as Polygonal | null) ?? null;
  } catch {
    return target;
  }
}

interface Edge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function collectPolygonEdges(poly: Polygonal): Edge[] {
  const rings: Position[][] = poly.type === "Polygon" ? poly.coordinates : poly.coordinates.flat();
  const edges: Edge[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i]!;
      const b = ring[i + 1]!;
      const x1 = a[0]!;
      const y1 = a[1]!;
      const x2 = b[0]!;
      const y2 = b[1]!;
      edges.push({
        x1,
        y1,
        x2,
        y2,
        minX: x1 < x2 ? x1 : x2,
        maxX: x1 > x2 ? x1 : x2,
        minY: y1 < y2 ? y1 : y2,
        maxY: y1 > y2 ? y1 : y2,
      });
    }
  }
  return edges;
}

/** Parameter t ∈ (0, 1) where segment a→b intersects edge e, or null if disjoint/collinear. */
function segmentEdgeT(ax: number, ay: number, dx: number, dy: number, e: Edge): number | null {
  const ex = e.x2 - e.x1;
  const ey = e.y2 - e.y1;
  const denom = dx * ey - dy * ex;
  if (Math.abs(denom) < 1e-12) return null;
  const qpx = e.x1 - ax;
  const qpy = e.y1 - ay;
  const t = (qpx * ey - qpy * ex) / denom;
  if (t <= 1e-9 || t >= 1 - 1e-9) return null;
  const u = (qpx * dy - qpy * dx) / denom;
  if (u < -1e-9 || u > 1 + 1e-9) return null;
  return t;
}

function appendSubSegment(runs: Position[][], a: Position, b: Position): void {
  const last = runs[runs.length - 1];
  if (last) {
    const tail = last[last.length - 1]!;
    if (Math.abs(tail[0]! - a[0]!) < 1e-11 && Math.abs(tail[1]! - a[1]!) < 1e-11) {
      last.push(b);
      return;
    }
  }
  runs.push([a, b]);
}

function partitionLineByPolygon(
  rawLine: LinearGeom,
  rawPoly: Polygonal
): { insideRuns: Position[][]; outsideRuns: Position[][]; touchedInside: boolean } {
  const geom = splitLineAtSeam(rawLine);
  const poly = splitAtSeam(rawPoly);
  const lines: Position[][] = geom.type === "LineString" ? [geom.coordinates] : geom.coordinates;
  const edges = collectPolygonEdges(poly);
  const insideRuns: Position[][] = [];
  const outsideRuns: Position[][] = [];
  let touchedInside = false;

  for (const coords of lines) {
    let curIn: Position[][] = [];
    let curOut: Position[][] = [];
    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i]!;
      const b = coords[i + 1]!;
      const ax = a[0]!;
      const ay = a[1]!;
      const bx = b[0]!;
      const by = b[1]!;
      const dx = bx - ax;
      const dy = by - ay;
      const sMinX = ax < bx ? ax : bx;
      const sMaxX = ax > bx ? ax : bx;
      const sMinY = ay < by ? ay : by;
      const sMaxY = ay > by ? ay : by;

      const ts = [0, 1];
      for (const e of edges) {
        if (sMaxX < e.minX || sMinX > e.maxX || sMaxY < e.minY || sMinY > e.maxY) continue;
        const t = segmentEdgeT(ax, ay, dx, dy, e);
        if (t !== null) ts.push(t);
      }
      ts.sort((u, v) => u - v);

      for (let j = 0; j < ts.length - 1; j++) {
        const t0 = ts[j]!;
        const t1 = ts[j + 1]!;
        if (t1 - t0 < 1e-9) continue;
        const tm = (t0 + t1) * 0.5;
        const p0: Position = t0 === 0 ? a : [ax + dx * t0, ay + dy * t0];
        const p1: Position = t1 === 1 ? b : [ax + dx * t1, ay + dy * t1];
        const inside = booleanPointInPolygon([ax + dx * tm, ay + dy * tm], poly);
        if (inside) {
          touchedInside = true;
          appendSubSegment(curIn, p0, p1);
        } else {
          appendSubSegment(curOut, p0, p1);
        }
      }
    }
    insideRuns.push(...curIn);
    outsideRuns.push(...curOut);
    curIn = [];
    curOut = [];
  }

  return { insideRuns, outsideRuns, touchedInside };
}

function runsToLinear(runs: Position[][]): LinearGeom | null {
  if (runs.length === 0) return null;
  if (runs.length === 1) return { type: "LineString", coordinates: runs[0]! };
  return { type: "MultiLineString", coordinates: runs };
}

function filterLineByPolygon(
  geom: LinearGeom,
  poly: Polygonal,
  keepInside: boolean
): LinearGeom | null {
  if (!bboxesOverlap(geom, poly)) return keepInside ? null : geom;
  const { insideRuns, outsideRuns, touchedInside } = partitionLineByPolygon(geom, poly);
  if (!keepInside && !touchedInside) return geom;
  return runsToLinear(keepInside ? insideRuns : outsideRuns);
}

/**
 * Splits a linear geometry into its inside and outside portions relative to `poly` in a single pass
 * using exact segment-ring edge intersections (handles chords with both endpoints outside and holes).
 */
export function splitLineByPolygon(
  geom: LinearGeom,
  poly: Polygonal
): { inside: LinearGeom | null; outside: LinearGeom | null } {
  if (!bboxesOverlap(geom, poly)) return { inside: null, outside: geom };
  const { insideRuns, outsideRuns, touchedInside } = partitionLineByPolygon(geom, poly);
  if (!touchedInside) return { inside: null, outside: geom };
  return { inside: runsToLinear(insideRuns), outside: runsToLinear(outsideRuns) };
}

/** Removes portions of a river/line lying inside `cut`, returning null when completely removed. */
export function subtractLineFromArea(line: LinearGeom, cut: Polygonal): LinearGeom | null {
  return filterLineByPolygon(line, cut, false);
}

/** Keeps portions of a river/line lying inside `mask`, returning null when none remain. */
export function clipLineToMask(line: LinearGeom, mask: Polygonal): LinearGeom | null {
  return filterLineByPolygon(line, mask, true);
}
