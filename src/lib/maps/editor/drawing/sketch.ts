/**
 * The map editor's sketch model (docs/superpowers/specs/2026-12-04-editor-drawing-engine-design.md): pure functions
 * over a sketch's points, which stay continuous across the ±180° seam while drawing (each one unwrapped next to the
 * one before) and are shifted, or split at the seam, only when saved.
 */
import type { LineString, Polygon } from "geojson";
import { intersect } from "@turf/intersect";
import { kinks } from "@turf/kinks";
import { simplify } from "@turf/simplify";
import { haversineKm, sphericalRingAreaSqKm } from "~/lib/maps/planet";

export type Pt = [number, number];
export type SketchKind = "polygon" | "line";
export type ScreenPt = { x: number; y: number };
/** Saveable geometries, with `[lng, lat]` tuples as the server's schemas expect. */
export type SketchArea =
  { type: "Polygon"; coordinates: Pt[][] } | { type: "MultiPolygon"; coordinates: Pt[][][] };
export type SketchLine = { type: "LineString"; coordinates: Pt[] };
/** A point snapped onto the map: where, and what it is on ("coast", "border", "river"). */
export type SnapHit = { point: Pt; label: string };

/** Fewest points a finished sketch has. */
export const minPoints = (kind: SketchKind) => (kind === "polygon" ? 3 : 2);

/** `lng` moved by whole turns to lie within 180° of `prev`, so a sketch crosses the seam without a jump. */
export function unwrapNear(lng: number, prev: number | undefined): number {
  if (prev === undefined) return lng;
  return lng - 360 * Math.round((lng - prev) / 360);
}

export const insertAt = (points: readonly Pt[], index: number, p: Pt): Pt[] => [
  ...points.slice(0, index),
  p,
  ...points.slice(index),
];
export const removeAt = (points: readonly Pt[], index: number): Pt[] =>
  points.filter((_, i) => i !== index);
export const moveAt = (points: readonly Pt[], index: number, p: Pt): Pt[] =>
  points.map((q, i) => (i === index ? p : q));

/** Each edge's midpoint and the index a point inserted there takes (a polygon's closing edge included). */
export function edgeMidpoints(
  points: readonly Pt[],
  kind: SketchKind
): { index: number; at: Pt }[] {
  const edges = kind === "polygon" && points.length >= 3 ? points.length : points.length - 1;
  return Array.from({ length: Math.max(0, edges) }, (_, i) => {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    return { index: i + 1, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Pt };
  });
}

/** Mean of the points (they are continuous, so this needs no seam handling). */
export function centerOf(points: readonly Pt[]): Pt {
  const n = Math.max(points.length, 1);
  return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
}

const clampLat = (lat: number) => Math.max(-89.9, Math.min(89.9, lat));

/**
 * Points turned by `radians` (counter-clockwise, north up) and scaled by `factor` about `center`, in a local plane
 * whose longitudes are scaled by cos(latitude), so a shape keeps its form away from the equator.
 */
export function rotateScale(points: readonly Pt[], center: Pt, radians: number, factor = 1): Pt[] {
  const k = Math.max(Math.cos((center[1] * Math.PI) / 180), 0.05);
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  return points.map(([lng, lat]) => {
    const x = (lng - center[0]) * k;
    const y = lat - center[1];
    return [
      center[0] + ((x * cos - y * sin) * factor) / k,
      clampLat(center[1] + (x * sin + y * cos) * factor),
    ];
  });
}

export const translate = (points: readonly Pt[], dLng: number, dLat: number): Pt[] =>
  points.map(([lng, lat]) => [lng + dLng, clampLat(lat + dLat)]);

/** The points shifted by whole turns so their centre sits inside ±180°. */
function seamShift(points: readonly Pt[]): Pt[] {
  const turns = Math.round(centerOf(points)[0] / 360);
  return turns === 0 ? [...points] : translate(points, -360 * turns, 0);
}

const inRange = (points: readonly Pt[]) => points.every(([lng]) => lng >= -180 && lng <= 180);
const box = (west: number, east: number): Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [west, -90],
      [east, -90],
      [east, 90],
      [west, 90],
      [west, -90],
    ],
  ],
});

/** The parts of `poly` inside the world copy `[west, east]`, moved by `shift` degrees into ±180°. */
function partsIn(poly: Polygon, west: number, east: number, shift: number): Pt[][][] {
  let cut: ReturnType<typeof intersect> = null;
  try {
    cut = intersect({
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: {}, geometry: poly },
        { type: "Feature", properties: {}, geometry: box(west, east) },
      ],
    });
  } catch {
    return [];
  }
  if (!cut) return [];
  const polys =
    cut.geometry.type === "Polygon" ? [cut.geometry.coordinates] : cut.geometry.coordinates;
  return polys.map((rings) =>
    rings.map((ring) => ring.map(([lng, lat]) => [lng! + shift, lat!] as Pt))
  );
}

/**
 * A finished polygon sketch as a saveable area: a Polygon inside ±180°, or, when it straddles the seam, a
 * MultiPolygon split there. Null below three points.
 */
export function sketchArea(points: readonly Pt[]): SketchArea | null {
  if (points.length < 3) return null;
  const shifted = seamShift(points);
  const ring = [...shifted, shifted[0]!];
  if (inRange(shifted)) return { type: "Polygon", coordinates: [ring] };
  const whole: Polygon = { type: "Polygon", coordinates: [ring] };
  const parts = [
    ...partsIn(whole, -180, 180, 0),
    ...partsIn(whole, 180, 540, -360),
    ...partsIn(whole, -540, -180, 360),
  ];
  if (parts.length === 1) return { type: "Polygon", coordinates: parts[0]! };
  return parts.length > 1 ? { type: "MultiPolygon", coordinates: parts } : null;
}

/** A finished line sketch as a LineString inside ±180°; null below two points or when it straddles the seam. */
export function sketchLine(points: readonly Pt[]): SketchLine | null {
  if (points.length < 2) return null;
  const shifted = seamShift(points);
  return inRange(shifted) ? { type: "LineString", coordinates: shifted } : null;
}

/** True when a sketch would cross the ±180° seam once saved (a line cannot be saved then). */
export const crossesSeam = (points: readonly Pt[]) =>
  points.length > 1 && !inRange(seamShift(points));

export interface SketchStats {
  /** Area inside a polygon of three or more points, km² on the realm's planet; 0 for a line. */
  areaKm2: number;
  /** A line's length, or a polygon's perimeter, km. */
  lengthKm: number;
  /** The edge from the last point to `cursor`, km; null without a cursor. */
  edgeKm: number | null;
  /** The shape crosses itself. */
  crossing: boolean;
}

export function sketchStats(
  points: readonly Pt[],
  kind: SketchKind,
  planetKm: number,
  cursor?: Pt | null
): SketchStats {
  const closed = kind === "polygon" && points.length >= 3;
  let lengthKm = 0;
  for (let i = 1; i < points.length; i++)
    lengthKm += haversineKm(points[i - 1]!, points[i]!, planetKm);
  if (closed) lengthKm += haversineKm(points.at(-1)!, points[0]!, planetKm);
  const last = points.at(-1);
  return {
    areaKm2: closed ? sphericalRingAreaSqKm(points, planetKm) : 0,
    lengthKm,
    edgeKm: cursor && last ? haversineKm(last, cursor, planetKm) : null,
    crossing: selfCrossing(points, kind),
  };
}

function dedupePoints(points: readonly Pt[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const prev = out.at(-1);
    if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) out.push(p);
  }
  if (closed && out.length > 1) {
    const first = out[0]!;
    const last = out.at(-1)!;
    if (first[0] === last[0] && first[1] === last[1]) out.pop();
  }
  return out;
}

function selfCrossing(points: readonly Pt[], kind: SketchKind): boolean {
  const clean = dedupePoints(points, kind === "polygon");
  const geometry: Polygon | LineString | null =
    kind === "polygon"
      ? clean.length >= 4
        ? { type: "Polygon", coordinates: [[...clean, clean[0]!]] }
        : null
      : clean.length >= 4
        ? { type: "LineString", coordinates: clean }
        : null;
  if (!geometry) return false;
  try {
    return kinks({ type: "Feature", properties: {}, geometry }).features.length > 0;
  } catch {
    return true;
  }
}

/** A freehand stroke's screen points thinned to the corners that matter (Douglas–Peucker, `tolerancePx`). */
export function simplifyStroke(stroke: readonly ScreenPt[], tolerancePx = 2.5): ScreenPt[] {
  if (stroke.length < 3) return [...stroke];
  const line = simplify(
    {
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: stroke.map((p) => [p.x, p.y]) },
    },
    { tolerance: tolerancePx, highQuality: true }
  );
  return line.geometry.coordinates.map(([x, y]) => ({ x: x!, y: y! }));
}

/** `to` turned about `from` to the nearest `stepDeg` (Shift: straight edges), keeping its distance. */
export function snapAngle(from: ScreenPt, to: ScreenPt, stepDeg = 15): ScreenPt {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const step = (stepDeg * Math.PI) / 180;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const r = Math.hypot(dx, dy);
  return { x: from.x + r * Math.cos(angle), y: from.y + r * Math.sin(angle) };
}

/**
 * An irregular round area of about `radiusKm` around `center` on a planet of `planetRadiusKm`: `count` open-ring
 * points whose radius wobbles ±25% (seeded, so the same click gives the same shape). Latitudes stop short of the poles.
 */
export function blobRing(
  [lng, lat]: Pt,
  radiusKm: number,
  planetRadiusKm: number,
  seed = 7,
  count = 14
): Pt[] {
  const deg = (radiusKm / planetRadiusKm) * (180 / Math.PI);
  const squeeze = Math.max(Math.cos((lat * Math.PI) / 180), 0.05);
  let s = seed >>> 0 || 1;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return Array.from({ length: count }, (_, i) => {
    const t = (i / count) * 2 * Math.PI;
    const r = deg * (0.75 + rand() * 0.5);
    return [lng + (r * Math.cos(t)) / squeeze, Math.max(-85, Math.min(85, lat + r * Math.sin(t)))];
  });
}

/** What the pointer is over, in screen space: a point, a box handle, an edge midpoint, inside the shape, or nothing. */
export type Hit =
  | { type: "vertex"; index: number }
  | { type: "corner" }
  | { type: "rotate" }
  | { type: "mid"; index: number; at: Pt }
  | { type: "inside" }
  | { type: "none" };

/** The sketch as drawn on screen: projected points, midpoints and (finished polygons only) box handles. */
export interface ScreenLayout {
  vertices: readonly ScreenPt[];
  mids: readonly { index: number; at: Pt; screen: ScreenPt }[];
  corners: readonly ScreenPt[];
  rotate: ScreenPt | null;
  /** The ring to test "inside" against; null when the shape cannot be moved. */
  ring: readonly ScreenPt[] | null;
}

const near = (a: ScreenPt, b: ScreenPt, px: number) => Math.hypot(a.x - b.x, a.y - b.y) <= px;

/** Even-odd ray cast. */
export function pointInRing(p: ScreenPt, ring: readonly ScreenPt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
}

/** The nearest thing under `p`, points first, then box handles, midpoints and the shape's inside. */
export function hitTest(p: ScreenPt, layout: ScreenLayout): Hit {
  const vertex = layout.vertices.findIndex((v) => near(p, v, 8));
  if (vertex >= 0) return { type: "vertex", index: vertex };
  if (layout.corners.some((c) => near(p, c, 9))) return { type: "corner" };
  if (layout.rotate && near(p, layout.rotate, 9)) return { type: "rotate" };
  const mid = layout.mids.find((m) => near(p, m.screen, 7));
  if (mid) return { type: "mid", index: mid.index, at: mid.at };
  return layout.ring && pointInRing(p, layout.ring) ? { type: "inside" } : { type: "none" };
}

const km = (n: number) => Math.round(n).toLocaleString("en");

/** The readout by the cursor: area and the edge being drawn, or a line's length, and what a point snaps to. */
export function formatReadout(stats: SketchStats, kind: SketchKind, snapLabel?: string): string {
  const parts =
    kind === "polygon"
      ? [stats.areaKm2 > 0 ? `${km(stats.areaKm2)} km²` : null]
      : [stats.lengthKm > 0 ? `${km(stats.lengthKm)} km long` : null];
  if (stats.edgeKm !== null) parts.push(`edge ${km(stats.edgeKm)} km`);
  if (snapLabel) parts.push(`on the ${snapLabel}`);
  return parts.filter(Boolean).join(" · ");
}
