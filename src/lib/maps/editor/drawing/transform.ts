/**
 * Pure model for Step 4 (Transform) of the map editor drawing engine
 * (docs/superpowers/specs/2026-12-04-editor-drawing-engine-design.md):
 * shared-pivot move/rotate/scale matching `transformSelectedNations`, live number draft parsing,
 * ghost screen-box hit-testing, and neighbor overlap detection.
 */
import type { Feature, FeatureCollection, Position } from "geojson";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import {
  areaPointTransform,
  computeSelectionPivot,
  polygonsOverlapArea,
  splitAtSeam,
  type Polygonal,
} from "~/lib/maps/editor/building-geom";
import { pointInRing, unwrapNear, type Pt, type ScreenPt } from "./sketch";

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

/**
 * Computes the live transformed ghost geometries around one shared pivot with the server's own point transform
 * (`areaPointTransform`). Longitudes stay unwrapped for smooth MapLibre rendering across ±180°, while
 * out-of-bounds latitudes (±85°) are flagged.
 */
export function transformGhostItems(
  items: readonly TransformNationItem[],
  values: TransformValues,
  explicitPivot?: Pt | null
): GhostTransformResult | null {
  const pivot = explicitPivot ?? computeSelectionPivot(items);
  if (!pivot || items.length === 0) return null;

  const transform = areaPointTransform(pivot, values);
  let outOfBounds = false;
  const mapRing = (ring: readonly Position[]): Position[] => {
    const next = ring.map((pt): Position => {
      const [lng, lat] = transform(pt[0]!, pt[1]!);
      if (lat < -85 || lat > 85) outOfBounds = true;
      return [Math.round(lng * 1e6) / 1e6, Math.round(clamp(lat, -85, 85) * 1e6) / 1e6];
    });
    if (next.length >= 2) next[next.length - 1] = [...next[0]!];
    return next;
  };

  const transformed: TransformNationItem[] = items.map((item) => ({
    ...item,
    geometry:
      item.geometry.type === "Polygon"
        ? { type: "Polygon", coordinates: item.geometry.coordinates.map(mapRing) }
        : {
            type: "MultiPolygon",
            coordinates: item.geometry.coordinates.map((poly) => poly.map(mapRing)),
          },
  }));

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
    if (!featureId) continue;
    if (booleanPointInPolygon(wrapped, splitAtSeam(feat.geometry))) {
      return {
        featureId,
        displayName: propString(feat.properties, "_displayName") || featureId,
      };
    }
  }
  return null;
}

/**
 * Returns the display name of the first unselected neighbor overlapped by the ghost, or null.
 * Uses the same `polygonsOverlapArea` predicate as the server, which takes unwrapped ghosts back into ±180°.
 */
export function findOverlappingNeighbor(
  ghostItems: readonly TransformNationItem[],
  political: FeatureCollection | null | undefined,
  selectedIds: readonly string[]
): string | null {
  if (!political || ghostItems.length === 0) return null;
  const selectedSet = new Set(selectedIds);
  for (const feat of political.features) {
    if (!isPolygonal(feat.geometry)) continue;
    const fid = propString(feat.properties, "_id");
    if (!fid || selectedSet.has(fid)) continue;
    for (const ghost of ghostItems) {
      if (polygonsOverlapArea(ghost.geometry, feat.geometry)) {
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
