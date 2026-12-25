/** What the drawing engine puts on the map: the sketch's screen layout, its features and their layers. */
import type { Feature, FeatureCollection } from "geojson";
import type { ExpressionSpecification, Map as MapLibreMap } from "maplibre-gl";
import {
  centerOf,
  edgeMidpoints,
  minPoints,
  type Pt,
  type ScreenLayout,
  type ScreenPt,
  type SketchKind,
} from "~/lib/maps/editor/drawing/sketch";
import { isMapStyleLoaded } from "~/lib/maps/geojson-layer-helpers";
import {
  buildBoxFeatures,
  cssToken,
  overlayFeature,
  screenBoxFromProjected,
  toScreenPt,
} from "./overlay-primitives";

export type SketchPhase = "drawing" | "editing";

export const SOURCE = "editor-sketch-source";
const FILL = "editor-sketch-fill";
const LINE = "editor-sketch-line";
const BAND = "editor-sketch-band";
const BOX = "editor-sketch-box";
const MIDS = "editor-sketch-mids";
const PTS = "editor-sketch-points";
const SNAP = "editor-sketch-snap";
export const LAYERS = [SNAP, PTS, MIDS, BOX, BAND, LINE, FILL];

/** Where everything sits on screen now; finished polygons get the box (projected once). */
export function layoutOf(
  map: MapLibreMap,
  points: readonly Pt[],
  kind: SketchKind,
  phase: SketchPhase
): ScreenLayout {
  const editing = phase === "editing";
  const vertices = points.map((p) => toScreenPt(map, p));
  const mids = editing
    ? edgeMidpoints(points, kind).map((m) => ({ ...m, screen: toScreenPt(map, m.at) }))
    : [];
  const boxed = editing && kind === "polygon" && points.length >= 3;
  const box = boxed ? screenBoxFromProjected(vertices) : null;
  return {
    vertices,
    mids,
    corners: box?.corners ?? [],
    rotate: box?.rotate ?? null,
    ring: boxed ? vertices : null,
  };
}

function shapeFeatures(
  points: readonly Pt[],
  kind: SketchKind,
  phase: SketchPhase,
  crossing: boolean
): Feature[] {
  if (points.length < 2) return [];
  const closed = kind === "polygon" && points.length >= 3;
  const ring = closed ? [...points, points[0]!] : [...points];
  const out = [overlayFeature("shape", { type: "LineString", coordinates: ring }, { crossing })];
  if (closed)
    out.push(overlayFeature("fill", { type: "Polygon", coordinates: [ring] }, { crossing, phase }));
  return out;
}

function boxFeatures(
  map: MapLibreMap,
  points: readonly Pt[],
  cachedBox?: { corners: readonly ScreenPt[]; rotate: ScreenPt } | null
): Feature[] {
  const box = cachedBox ?? screenBoxFromProjected(points.map((p) => toScreenPt(map, p)));
  return buildBoxFeatures(map, box.corners, box.rotate, centerOf(points), "handle");
}

interface PaintInput {
  map: MapLibreMap;
  points: readonly Pt[];
  kind: SketchKind;
  phase: SketchPhase;
  cursor: Pt | null;
  snapped: Pt | null;
  crossing: boolean;
  dragging: boolean;
  cachedBox?: { corners: readonly ScreenPt[]; rotate: ScreenPt } | null;
}

export function sketchData({
  map,
  points,
  kind,
  phase,
  cursor,
  snapped,
  crossing,
  dragging,
  cachedBox,
}: PaintInput): FeatureCollection {
  const features = shapeFeatures(points, kind, phase, crossing);
  if (snapped) features.push(overlayFeature("snap", { type: "Point", coordinates: snapped }));
  const last = points.at(-1);
  if (phase === "drawing" && cursor && last && !dragging) {
    const band =
      kind === "polygon" && points.length >= 2 ? [last, cursor, points[0]!] : [last, cursor];
    features.push(overlayFeature("band", { type: "LineString", coordinates: band }));
  }
  if (phase === "editing") {
    if (kind === "polygon" && points.length >= 3)
      features.push(...boxFeatures(map, points, cachedBox));
    for (const m of edgeMidpoints(points, kind))
      features.push(overlayFeature("mid", { type: "Point", coordinates: m.at }));
  }
  const closable = phase === "drawing" && points.length >= minPoints(kind) && kind === "polygon";
  points.forEach((p, i) =>
    features.push(
      overlayFeature("vertex", { type: "Point", coordinates: p }, { first: i === 0 && closable })
    )
  );
  return { type: "FeatureCollection", features };
}

export function mountLayers(map: MapLibreMap, data: FeatureCollection) {
  if (!isMapStyleLoaded(map)) return;
  if (map.getSource(SOURCE) && map.getLayer(PTS)) return;
  const tint = cssToken("--color-tint", "hsl(217 91% 60%)");
  const warn = cssToken("--color-destructive", "#dc2626");
  const surface = cssToken("--color-surface", "#ffffff");
  const colour: ExpressionSpecification = ["case", ["get", "crossing"], warn, tint];
  const role = (r: string): ExpressionSpecification => ["==", ["get", "role"], r];
  if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: "geojson", data });
  const add = (spec: Parameters<MapLibreMap["addLayer"]>[0]) => {
    if (!map.getLayer(spec.id)) map.addLayer(spec);
  };
  add({
    id: FILL,
    type: "fill",
    source: SOURCE,
    filter: role("fill"),
    paint: { "fill-color": colour, "fill-opacity": 0.18 },
  });
  add({
    id: LINE,
    type: "line",
    source: SOURCE,
    filter: role("shape"),
    paint: { "line-color": colour, "line-width": 2.5 },
  });
  add({
    id: BAND,
    type: "line",
    source: SOURCE,
    filter: role("band"),
    paint: { "line-color": tint, "line-width": 1.5, "line-dasharray": [2, 2] },
  });
  add({
    id: BOX,
    type: "line",
    source: SOURCE,
    filter: role("box"),
    paint: { "line-color": tint, "line-width": 1, "line-opacity": 0.6, "line-dasharray": [4, 3] },
  });
  add({
    id: MIDS,
    type: "circle",
    source: SOURCE,
    filter: ["any", role("mid"), role("handle")],
    paint: {
      "circle-radius": 3.5,
      "circle-color": tint,
      "circle-opacity": 0.55,
      "circle-stroke-color": surface,
      "circle-stroke-width": 1,
    },
  });
  add({
    id: SNAP,
    type: "circle",
    source: SOURCE,
    filter: role("snap"),
    paint: {
      "circle-radius": 8,
      "circle-opacity": 0,
      "circle-stroke-color": tint,
      "circle-stroke-width": 2,
    },
  });
  add({
    id: PTS,
    type: "circle",
    source: SOURCE,
    filter: role("vertex"),
    paint: {
      "circle-radius": ["case", ["get", "first"], 7, 4.5],
      "circle-color": surface,
      "circle-stroke-color": tint,
      "circle-stroke-width": 2,
    },
  });
}
