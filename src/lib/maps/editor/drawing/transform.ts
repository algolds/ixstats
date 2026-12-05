/**
 * Pure model for Step 4 (Transform) of the map editor drawing engine
 * (docs/superpowers/specs/2026-12-04-editor-drawing-engine-design.md):
 * shared-pivot move/rotate/scale matching `transformSelectedNations`, live number draft parsing,
 * ghost screen-box hit-testing, and neighbor overlap detection.
 */
import type { Feature, FeatureCollection, Position } from "geojson";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { centroid as turfCentroid } from "@turf/centroid";
import { featureCollection } from "@turf/helpers";
import { polygonsOverlapArea, type Polygonal } from "~/lib/maps/editor/building-geom";
import { pointInRing, sketchArea, unwrapNear, type Pt, type ScreenPt } from "./sketch";

export interface TransformValues {
  translateLng: number;
  translateLat: number;
  rotateDeg: number;
  scaleFactor: number;
}

export interface TransformDraft {
  selected: string[];
  translateLng: string;
  translateLat: string;
  rotateDeg: string;
  scalePct: string;
  includeLandAndTerrain: boolean;
  allowOverlap: boolean;
}

export interface TransformNationItem {
  featureId: string;
  displayName: string;
  geometry: Polygonal;
}

export interface GhostTransformResult {
  items: TransformNationItem[];
  pivot: Pt;
  ghostCenter: Pt;
  outOfBounds: boolean;
}

export type TransformHit =
  { type: "corner"; index: number } | { type: "rotate" } | { type: "inside" } | { type: "none" };

export interface ScreenPolygonRings {
  outer: readonly ScreenPt[];
  holes: readonly (readonly ScreenPt[])[];
}

export interface TransformScreenLayout {
  corners: readonly ScreenPt[];
  rotate: ScreenPt | null;
  rings: readonly (readonly ScreenPt[])[];
  /** Optional per-polygon outer + hole rings for exact enclave hit-testing. */
  polygons?: readonly ScreenPolygonRings[];
}

export const IDENTITY_TRANSFORM: TransformValues = {
  translateLng: 0,
  translateLat: 0,
  rotateDeg: 0,
  scaleFactor: 1,
};

export const INITIAL_TRANSFORM_DRAFT: TransformDraft = {
  selected: [],
  translateLng: "0",
  translateLat: "0",
  rotateDeg: "0",
  scalePct: "100",
  includeLandAndTerrain: true,
  allowOverlap: false,
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

const roundTo = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
};

/** Wraps an angle in degrees into `(-180, 180]`. */
export function normalizeAngleDeg(deg: number): number {
  let wrapped = ((((deg + 180) % 360) + 360) % 360) - 180;
  if (wrapped === -180 && deg > 0) wrapped = 180;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

export function clampTransformValues(v: TransformValues): TransformValues {
  return {
    translateLng: clamp(v.translateLng, -180, 180),
    translateLat: clamp(v.translateLat, -85, 85),
    rotateDeg: clamp(v.rotateDeg, -360, 360),
    scaleFactor: clamp(v.scaleFactor, 0.25, 4),
  };
}

export function isIdentityTransform(v: TransformValues): boolean {
  return (
    Math.abs(v.translateLng) < 1e-6 &&
    Math.abs(v.translateLat) < 1e-6 &&
    Math.abs(v.rotateDeg) < 1e-6 &&
    Math.abs(v.scaleFactor - 1) < 1e-6
  );
}

function parseFinite(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Converts editable string fields into clamped server-compatible numeric transform parameters. */
export function parseTransformDraft(draft: TransformDraft): TransformValues {
  return clampTransformValues({
    translateLng: parseFinite(draft.translateLng, 0),
    translateLat: parseFinite(draft.translateLat, 0),
    rotateDeg: parseFinite(draft.rotateDeg, 0),
    scaleFactor: parseFinite(draft.scalePct, 100) / 100,
  });
}

export function formatTransformNumber(value: number, decimals: number): string {
  return String(roundTo(value, decimals));
}

/** Applies numeric transform values back onto the string fields of a draft. */
export function applyValuesToDraft(draft: TransformDraft, values: TransformValues): TransformDraft {
  const clamped = clampTransformValues(values);
  return {
    ...draft,
    translateLng: formatTransformNumber(clamped.translateLng, 2),
    translateLat: formatTransformNumber(clamped.translateLat, 2),
    rotateDeg: formatTransformNumber(clamped.rotateDeg, 1),
    scalePct: formatTransformNumber(clamped.scaleFactor * 100, 1),
  };
}

/** Resets transform offsets/rotation/scale back to identity while keeping the selected nations and flags. */
export function resetTransformDraftValues(draft: TransformDraft): TransformDraft {
  return applyValuesToDraft(draft, IDENTITY_TRANSFORM);
}

function isPolygonal(geom: Feature["geometry"] | null | undefined): geom is Polygonal {
  return geom?.type === "Polygon" || geom?.type === "MultiPolygon";
}

function propString(props: Feature["properties"], key: string): string {
  if (!props || typeof props !== "object") return "";
  const val = (props as Record<string, string | number | boolean | null | undefined>)[key];
  return typeof val === "string" ? val : "";
}

/** Extracts the selected nation polygons from the decoded political layer. */
export function extractSelectedNations(
  political: FeatureCollection | null | undefined,
  selectedIds: readonly string[]
): TransformNationItem[] {
  if (!political || selectedIds.length === 0) return [];
  const wanted = new Set(selectedIds);
  const out: TransformNationItem[] = [];
  for (const feat of political.features) {
    if (!isPolygonal(feat.geometry)) continue;
    const featureId = propString(feat.properties, "_id");
    if (!featureId || !wanted.has(featureId)) continue;
    out.push({
      featureId,
      displayName: propString(feat.properties, "_displayName") || featureId,
      geometry: feat.geometry,
    });
  }
  return out;
}

function rawLongitudeSpan(items: readonly { geometry: Polygonal }[]): {
  span: number;
  circularLng: number;
  meanLat: number;
} {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let sumSin = 0;
  let sumCos = 0;
  let sumLat = 0;
  let count = 0;
  const visitRing = (ring: readonly Position[]) => {
    const len =
      ring.length > 1 &&
      ring[0]![0] === ring[ring.length - 1]![0] &&
      ring[0]![1] === ring[ring.length - 1]![1]
        ? ring.length - 1
        : ring.length;
    for (let i = 0; i < len; i++) {
      const lng = ring[i]![0]!;
      const lat = ring[i]![1]!;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      const rad = (lng * Math.PI) / 180;
      sumSin += Math.sin(rad);
      sumCos += Math.cos(rad);
      sumLat += lat;
      count++;
    }
  };
  for (const item of items) {
    if (item.geometry.type === "Polygon") {
      if (item.geometry.coordinates[0]) visitRing(item.geometry.coordinates[0]);
    } else {
      for (const poly of item.geometry.coordinates) {
        if (poly[0]) visitRing(poly[0]);
      }
    }
  }
  if (count === 0) return { span: 0, circularLng: 0, meanLat: 0 };
  return {
    span: maxLng - minLng,
    circularLng: (Math.atan2(sumSin, sumCos) * 180) / Math.PI,
    meanLat: sumLat / count,
  };
}

/**
 * Shared centroid pivot matching `transformSelectedNations` on the server; falls back to circular
 * mean longitude when a selection spans >180° (e.g. a seam-split MultiPolygon across ±180°).
 */
export function computeSelectionPivot(items: readonly { geometry: Polygonal }[]): Pt | null {
  if (items.length === 0) return null;
  const stats = rawLongitudeSpan(items);
  if (stats.span > 180) {
    return [stats.circularLng, stats.meanLat];
  }
  const fc = featureCollection(
    items.map((item): Feature<Polygonal> => ({
      type: "Feature",
      properties: {},
      geometry: item.geometry,
    }))
  );
  const coords = turfCentroid(fc).geometry.coordinates;
  return [coords[0] ?? 0, coords[1] ?? 0];
}

function transformRing(
  ring: readonly Position[],
  pivot: Pt,
  values: TransformValues,
  cosLat: number,
  cos: number,
  sin: number
): { ring: Position[]; outOfBounds: boolean } {
  let outOfBounds = false;
  const [px, py] = pivot;
  const next: Position[] = ring.map((pt) => {
    const unwrappedLng = unwrapNear(pt[0]!, px);
    const sx = (unwrappedLng - px) * cosLat * values.scaleFactor;
    const sy = (pt[1]! - py) * values.scaleFactor;
    const rx = sx * cos - sy * sin;
    const ry = sx * sin + sy * cos;
    const rawLng = rx / cosLat + px + values.translateLng;
    const rawLat = ry + py + values.translateLat;
    if (rawLat < -85 || rawLat > 85) outOfBounds = true;
    return [Math.round(rawLng * 1e6) / 1e6, Math.round(clamp(rawLat, -85, 85) * 1e6) / 1e6];
  });
  if (next.length >= 2) {
    const first = next[0]!;
    next[next.length - 1] = [first[0], first[1]];
  }
  return { ring: next, outOfBounds };
}

/**
 * Computes the live transformed ghost geometries around one shared pivot using the exact same
 * cos(pivotLat)-scaled tangent-plane formula as `transformAreaPoint`. Longitudes stay unwrapped
 * for smooth MapLibre rendering across ±180°, while out-of-bounds latitudes (±85°) are flagged.
 */
export function transformGhostItems(
  items: readonly TransformNationItem[],
  values: TransformValues,
  explicitPivot?: Pt | null
): GhostTransformResult | null {
  const pivot = explicitPivot ?? computeSelectionPivot(items);
  if (!pivot || items.length === 0) return null;

  const rad = (values.rotateDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cosLat = Math.max(0.15, Math.cos((pivot[1] * Math.PI) / 180));
  let outOfBounds = false;

  const transformed: TransformNationItem[] = items.map((item) => {
    if (item.geometry.type === "Polygon") {
      const rings = item.geometry.coordinates.map((ring) => {
        const res = transformRing(ring, pivot, values, cosLat, cos, sin);
        if (res.outOfBounds) outOfBounds = true;
        return res.ring;
      });
      return { ...item, geometry: { type: "Polygon", coordinates: rings } };
    }
    const polys = item.geometry.coordinates.map((poly) =>
      poly.map((ring) => {
        const res = transformRing(ring, pivot, values, cosLat, cos, sin);
        if (res.outOfBounds) outOfBounds = true;
        return res.ring;
      })
    );
    return { ...item, geometry: { type: "MultiPolygon", coordinates: polys } };
  });

  const ghostCenter: Pt = [
    pivot[0] + values.translateLng,
    clamp(pivot[1] + values.translateLat, -85, 85),
  ];
  return { items: transformed, pivot, ghostCenter, outOfBounds };
}

export interface GeoPolygonRings {
  outer: Pt[];
  holes: Pt[][];
}

/** Extracts each polygon's outer ring and interior holes for screen-box computation and enclave-aware hit testing. */
export function collectPolygonRings(items: readonly { geometry: Polygonal }[]): GeoPolygonRings[] {
  const out: GeoPolygonRings[] = [];
  const pushPoly = (rings: readonly Position[][]) => {
    const outer = rings[0];
    if (!outer || outer.length < 3) return;
    const holes: Pt[][] = [];
    for (let i = 1; i < rings.length; i++) {
      const h = rings[i];
      if (h && h.length >= 3) holes.push(h.map((p) => [p[0]!, p[1]!]));
    }
    out.push({ outer: outer.map((p) => [p[0]!, p[1]!]), holes });
  };
  for (const item of items) {
    if (item.geometry.type === "Polygon") pushPoly(item.geometry.coordinates);
    else for (const poly of item.geometry.coordinates) pushPoly(poly);
  }
  return out;
}

/** Extracts every polygon's outer ring for screen-box computation and point-in-ring hit testing. */
export function collectOuterRings(items: readonly { geometry: Polygonal }[]): Pt[][] {
  return collectPolygonRings(items).map((p) => p.outer);
}

function wrapGeoLng(lng: number): number {
  let w = ((((lng + 180) % 360) + 360) % 360) - 180;
  if (w === -180 && lng > 0) w = 180;
  return w;
}

function pointInBbox(pt: Pt, geom: Polygonal): boolean {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  const scanRing = (ring: readonly Position[]) => {
    for (const p of ring) {
      const lng = p[0]!;
      const lat = p[1]!;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  };
  if (geom.type === "Polygon") {
    if (geom.coordinates[0]) scanRing(geom.coordinates[0]);
  } else {
    for (const poly of geom.coordinates) {
      if (poly[0]) scanRing(poly[0]);
    }
  }
  return pt[0] >= minLng && pt[0] <= maxLng && pt[1] >= minLat && pt[1] <= maxLat;
}

/** Finds the nation feature containing `pt` in the political GeoJSON layer (fallback for click hit-testing). */
export function findNationAtPoint(
  political: FeatureCollection | null | undefined,
  pt: Pt
): { featureId: string; displayName: string } | null {
  if (!political) return null;
  const wrapped: Pt = [wrapGeoLng(pt[0]), pt[1]];
  for (const feat of political.features) {
    if (!isPolygonal(feat.geometry)) continue;
    const featureId = propString(feat.properties, "_id");
    if (!featureId || !pointInBbox(wrapped, feat.geometry)) continue;
    if (booleanPointInPolygon(wrapped, feat as Feature<Polygonal>)) {
      return {
        featureId,
        displayName: propString(feat.properties, "_displayName") || featureId,
      };
    }
  }
  return null;
}

/** Normalizes an unwrapped ghost geometry into ±180° (splitting at the seam if needed) for neighbor overlap checks. */
function normalizeGhostForOverlap(geom: Polygonal): Polygonal[] {
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  const out: Polygonal[] = [];
  for (const rings of polys) {
    const outer = rings[0];
    if (!outer || outer.length < 3) continue;
    let allInRange = true;
    for (const p of outer) {
      if (p[0]! < -180 || p[0]! > 180) {
        allInRange = false;
        break;
      }
    }
    if (allInRange) {
      out.push({ type: "Polygon", coordinates: rings });
      continue;
    }
    const open =
      outer[0]![0] === outer[outer.length - 1]![0] && outer[0]![1] === outer[outer.length - 1]![1]
        ? outer.slice(0, -1)
        : outer;
    const split = sketchArea(open.map((p): Pt => [p[0]!, p[1]!]));
    if (split) out.push(split);
  }
  return out;
}

/**
 * Returns the display name of the first unselected neighbor overlapped by the ghost, or null.
 * Uses the same `polygonsOverlapArea` predicate as the server, normalizing unwrapped ghosts into ±180°.
 */
export function findOverlappingNeighbor(
  ghostItems: readonly TransformNationItem[],
  political: FeatureCollection | null | undefined,
  selectedIds: readonly string[]
): string | null {
  if (!political || ghostItems.length === 0) return null;
  const selectedSet = new Set(selectedIds);
  const normalizedGhosts = ghostItems.flatMap((g) => normalizeGhostForOverlap(g.geometry));
  if (normalizedGhosts.length === 0) return null;
  for (const feat of political.features) {
    if (!isPolygonal(feat.geometry)) continue;
    const fid = propString(feat.properties, "_id");
    if (!fid || selectedSet.has(fid)) continue;
    for (const ghost of normalizedGhosts) {
      if (polygonsOverlapArea(ghost, feat.geometry)) {
        return propString(feat.properties, "_displayName") || fid;
      }
    }
  }
  return null;
}

/** Updates translate offsets during a ghost move drag; `lockAxis` (Shift) snaps to E/W or N/S. */
export function applyMoveDrag(
  base: TransformValues,
  startLngLat: Pt,
  currentLngLat: Pt,
  lockAxis: boolean
): TransformValues {
  let dLng = unwrapNear(currentLngLat[0], startLngLat[0]) - startLngLat[0];
  let dLat = currentLngLat[1] - startLngLat[1];
  if (lockAxis) {
    if (Math.abs(dLng) >= Math.abs(dLat)) dLat = 0;
    else dLng = 0;
  }
  return clampTransformValues({
    ...base,
    translateLng: base.translateLng + dLng,
    translateLat: base.translateLat + dLat,
  });
}

/** Updates rotation angle during a rotate-handle drag; `snap15` (Shift) locks to 15° steps. */
export function applyRotateDrag(
  base: TransformValues,
  centerScreen: ScreenPt,
  startScreen: ScreenPt,
  currentScreen: ScreenPt,
  snap15: boolean
): TransformValues {
  const turnRad =
    Math.atan2(currentScreen.y - centerScreen.y, currentScreen.x - centerScreen.x) -
    Math.atan2(startScreen.y - centerScreen.y, startScreen.x - centerScreen.x);
  const rawDeg = base.rotateDeg + (-turnRad * 180) / Math.PI;
  const snapped = snap15 ? Math.round(rawDeg / 15) * 15 : rawDeg;
  return { ...base, rotateDeg: normalizeAngleDeg(snapped) };
}

/** Updates scale factor during a corner-handle drag; `snap5Pct` (Shift) locks to 5% steps. */
export function applyScaleDrag(
  base: TransformValues,
  centerScreen: ScreenPt,
  startScreen: ScreenPt,
  currentScreen: ScreenPt,
  snap5Pct: boolean
): TransformValues {
  const startRadius = Math.max(
    Math.hypot(startScreen.x - centerScreen.x, startScreen.y - centerScreen.y),
    1
  );
  const currentRadius = Math.hypot(
    currentScreen.x - centerScreen.x,
    currentScreen.y - centerScreen.y
  );
  const raw = base.scaleFactor * (currentRadius / startRadius);
  const snapped = snap5Pct ? Math.round(raw * 20) / 20 : raw;
  return { ...base, scaleFactor: clamp(snapped, 0.25, 4) };
}

const near = (a: ScreenPt, b: ScreenPt, px: number) => Math.hypot(a.x - b.x, a.y - b.y) <= px;

/** Hit-tests transform handles first (corners, rotate), then inside any ghost polygon (excluding interior holes). */
export function hitTestTransform(p: ScreenPt, layout: TransformScreenLayout): TransformHit {
  const corner = layout.corners.findIndex((c) => near(p, c, 9));
  if (corner >= 0) return { type: "corner", index: corner };
  if (layout.rotate && near(p, layout.rotate, 9)) return { type: "rotate" };
  if (layout.polygons) {
    const inside = layout.polygons.some(
      (poly) => pointInRing(p, poly.outer) && !poly.holes.some((h) => pointInRing(p, h))
    );
    return inside ? { type: "inside" } : { type: "none" };
  }
  if (layout.rings.some((ring) => pointInRing(p, ring))) return { type: "inside" };
  return { type: "none" };
}

export function cursorForTransformHit(hit: TransformHit, hoveringNation: boolean): string {
  switch (hit.type) {
    case "corner":
      return hit.index === 0 || hit.index === 2 ? "nwse-resize" : "nesw-resize";
    case "rotate":
      return "grab";
    case "inside":
      return "move";
    default:
      return hoveringNation ? "pointer" : "";
  }
}

const signed = (value: number, decimals: number) => {
  const rounded = roundTo(value, decimals);
  return `${rounded > 0 ? "+" : ""}${rounded}`;
};

/** Formats the live cursor chip text while dragging the ghost or a handle. */
export function formatTransformDragChip(
  hitType: "inside" | "corner" | "rotate",
  values: TransformValues
): string {
  if (hitType === "inside") {
    return `${signed(values.translateLng, 2)}° E · ${signed(values.translateLat, 2)}° N`;
  }
  if (hitType === "rotate") {
    return `${signed(values.rotateDeg, 1)}°`;
  }
  return `${formatTransformNumber(values.scaleFactor * 100, 1)}%`;
}
