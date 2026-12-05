"use client";

import { useEffect, useRef } from "react";
import type { Feature, FeatureCollection } from "geojson";
import type {
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  MapMouseEvent,
} from "maplibre-gl";
import { haversineKm } from "~/lib/maps/planet";
import { coalesceToFrame } from "~/lib/frame-coalesce";
import {
  centerOf,
  edgeMidpoints,
  formatReadout,
  hitTest,
  insertAt,
  minPoints,
  moveAt,
  removeAt,
  rotateScale,
  simplifyStroke,
  sketchStats,
  snapAngle,
  translate,
  unwrapNear,
  type Hit,
  type Pt,
  type ScreenLayout,
  type ScreenPt,
  type SketchKind,
  type SketchStats,
  type SnapHit,
} from "~/lib/maps/editor/drawing/sketch";
import { exceedsHysteresis, isInteractiveControlTarget } from "./drag-utils";
import {
  buildBoxFeatures,
  chainUnwrapped,
  cssToken,
  guardReentry,
  isOverlayKeyBlocked,
  mountOverlayChip,
  overlayFeature,
  screenBoxFromProjected,
  suspendDoubleClickZoom,
  toGeoPt,
  toScreenPt,
  unmountOverlayLayers,
  type OverlayChip,
} from "./overlay-primitives";
import { useLatest } from "./useLatest";

/**
 * The map editor's drawing engine (docs/superpowers/specs/2026-12-04-editor-drawing-engine-design.md): click or
 * drag freehand to draw, close on the first point, double-click or Enter; then drag points, insert at midpoints and
 * move, scale or rotate a polygon with its box. Points stay continuous across ±180°; the host saves them.
 */
export type SketchPhase = "drawing" | "editing";

export interface DrawingEngineOptions {
  map: MapLibreMap | null | undefined;
  /** Takes the pointer and keys (the sheet is closed). */
  active: boolean;
  /** Shows the shape (also while the sheet is open). */
  visible: boolean;
  kind: SketchKind;
  phase: SketchPhase;
  points: readonly Pt[];
  planetKm: number;
  onChange: (points: Pt[]) => void;
  /** Drawing is done (with these points): the shape becomes editable. */
  onFinish: (points: Pt[]) => void;
  /** Esc with nothing to drop: editing goes back to drawing, drawing cancels. */
  onStepBack: () => void;
  /** Enter while editing. */
  onApply: () => void;
  onUndo: () => void;
  /** The nearest coast, border or river point within `toleranceDeg` of `p` (inside ±180); null when none is near. */
  snap?: (p: Pt, toleranceDeg: number) => SnapHit | null;
  /** The points along a traced line strictly between two snapped clicks; [] when they are not on the same one. */
  trace?: (from: Pt, to: Pt, toleranceDeg: number) => Pt[];
  /** With nothing drawn yet, Esc and Ctrl+Z go on to the editor (leave the tool, undo a saved edit). */
  passWhenEmpty?: boolean;
}

const SOURCE = "editor-sketch-source";
const FILL = "editor-sketch-fill";
const LINE = "editor-sketch-line";
const BAND = "editor-sketch-band";
const BOX = "editor-sketch-box";
const MIDS = "editor-sketch-mids";
const PTS = "editor-sketch-points";
const SNAP = "editor-sketch-snap";
const LAYERS = [SNAP, PTS, MIDS, BOX, BAND, LINE, FILL];
/** How near, on screen, a point snaps. */
const SNAP_PX = 10;

/** A release this close to the first point closes a freehand polygon. */
const CLOSE_PX = 12;
/** A click this close to the last point (a double-click's first half) adds nothing. */
const REPEAT_PX = 3;

type Press = {
  hit: Hit;
  start: ScreenPt;
  startLngLat: Pt;
  base: Pt[];
  center: Pt;
  centerScreen: ScreenPt;
  moved: boolean;
  stroke: ScreenPt[];
  strokeGeo: Pt[];
};

/** Where everything sits on screen now; finished polygons get the box (projected once). */
function layoutOf(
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
    out.push(
      overlayFeature("fill", { type: "Polygon", coordinates: [ring] }, { crossing, phase })
    );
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

function sketchData({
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

function cursorFor(hit: Hit, phase: SketchPhase, closable: boolean): string {
  switch (hit.type) {
    case "vertex":
      return phase === "drawing" && hit.index === 0 && closable ? "copy" : "pointer";
    case "mid":
      return "pointer";
    case "corner":
      return "nwse-resize";
    case "rotate":
      return "grab";
    case "inside":
      return "move";
    default:
      return phase === "drawing" ? "crosshair" : "";
  }
}

/** A point's longitude in whole turns from ±180 (for asking the ±180 layers and moving the answer back). */
const turnsOf = (p: Pt) => Math.round(p[0] / 360);
const shiftTurns = (p: Pt, turns: number): Pt => [p[0] + 360 * turns, p[1]];

/** Degrees spanned by `px` screen pixels at `p`, safe across ±180°, world copies and rotated bearings. */
function pxToDeg(map: MapLibreMap, p: Pt, px: number): number {
  const s = toScreenPt(map, p);
  const a = toGeoPt(map, s);
  const b = toGeoPt(map, { x: s.x + px, y: s.y });
  if (
    !Number.isFinite(a[0]) ||
    !Number.isFinite(a[1]) ||
    !Number.isFinite(b[0]) ||
    !Number.isFinite(b[1])
  ) {
    return 0;
  }
  return Math.hypot(unwrapNear(b[0], a[0]) - a[0], b[1] - a[1]);
}

function mountLayers(map: MapLibreMap, data: FeatureCollection) {
  if (!map.isStyleLoaded()) return;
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

/** The working points of a drag: the press's base reshaped by where the pointer is now. */
function dragged(press: Press, at: ScreenPt, lngLat: Pt): Pt[] {
  const { hit, base } = press;
  switch (hit.type) {
    case "vertex":
      return moveAt(base, hit.index, [unwrapNear(lngLat[0], base[hit.index]![0]), lngLat[1]]);
    case "mid":
      return insertAt(base, hit.index, [unwrapNear(lngLat[0], hit.at[0]), lngLat[1]]);
    case "corner": {
      const c = press.centerScreen;
      const factor =
        Math.hypot(at.x - c.x, at.y - c.y) /
        Math.max(Math.hypot(press.start.x - c.x, press.start.y - c.y), 1);
      return rotateScale(base, press.center, 0, factor);
    }
    case "rotate": {
      const c = press.centerScreen;
      const turn =
        Math.atan2(at.y - c.y, at.x - c.x) - Math.atan2(press.start.y - c.y, press.start.x - c.x);
      return rotateScale(base, press.center, -turn);
    }
    case "inside":
      return translate(
        base,
        unwrapNear(lngLat[0], press.startLngLat[0]) - press.startLngLat[0],
        lngLat[1] - press.startLngLat[1]
      );
    default:
      return [...base, ...press.strokeGeo];
  }
}

export function useDrawingEngine(options: DrawingEngineOptions) {
  const opts = useLatest(options);
  const { map, active, visible } = options;
  const press = useRef<Press | null>(null);
  const working = useRef<Pt[] | null>(null);
  const cursor = useRef<Pt | null>(null);
  /** Where the pointer snaps (the indicator), while drawing or dragging a point. */
  const snapped = useRef<SnapHit | null>(null);
  const hover = useRef<number | null>(null);
  const space = useRef(false);
  const chip = useRef<OverlayChip | null>(null);
  const statsCache = useRef<{
    points: readonly Pt[];
    kind: SketchKind;
    planetKm: number;
    base: SketchStats;
  } | null>(null);
  const layoutCache = useRef<{
    points: readonly Pt[];
    kind: SketchKind;
    phase: SketchPhase;
    layout: ScreenLayout;
  } | null>(null);

  const cachedStats = (
    points: readonly Pt[],
    kind: SketchKind,
    planetKm: number,
    target: Pt | null
  ): SketchStats => {
    const c = statsCache.current;
    const base =
      c && c.points === points && c.kind === kind && c.planetKm === planetKm
        ? c.base
        : (() => {
            const fresh = sketchStats(points, kind, planetKm, null);
            statsCache.current = { points, kind, planetKm, base: fresh };
            return fresh;
          })();
    const last = points.at(-1);
    return {
      ...base,
      edgeKm: target && last ? haversineKm(last, target, planetKm) : null,
    };
  };

  /** Redraws the sketch and the readout from the refs (drags never go through React). */
  const paint = (at?: ScreenPt, skipSource = false) => {
    const o = opts.current;
    if (!o.map) return;
    const points = working.current ?? o.points;
    const target = snapped.current?.point ?? cursor.current;
    const stats = cachedStats(points, o.kind, o.planetKm, o.phase === "drawing" ? target : null);
    if (!skipSource) {
      const lc = layoutCache.current;
      const cachedBox =
        lc &&
        lc.points === points &&
        lc.kind === o.kind &&
        lc.phase === o.phase &&
        lc.layout.corners.length === 4 &&
        lc.layout.rotate
          ? { corners: lc.layout.corners, rotate: lc.layout.rotate }
          : null;
      const src = o.map.getSource(SOURCE) as GeoJSONSource | undefined;
      src?.setData(
        sketchData({
          map: o.map,
          points,
          kind: o.kind,
          phase: o.phase,
          cursor: target,
          snapped: snapped.current?.point ?? null,
          crossing: stats.crossing,
          dragging: !!press.current?.moved,
          cachedBox,
        })
      );
    }
    if (at) chip.current?.set(formatReadout(stats, o.kind, snapped.current?.label), at);
  };

  // Layers: mounted while the shape shows, kept across style reloads
  useEffect(() => {
    if (!map || !visible) return;
    const mount = guardReentry(() => {
      layoutCache.current = null;
      mountLayers(map, { type: "FeatureCollection", features: [] });
      paint();
    });
    const invalidateLayout = () => {
      layoutCache.current = null;
    };
    // The box's handles sit a fixed number of pixels out, so they follow the view
    const repaint = () => {
      layoutCache.current = null;
      paint();
    };
    mount();
    map.on("styledata", mount);
    map.on("move", invalidateLayout);
    map.on("moveend", repaint);
    return () => {
      map.off("styledata", mount);
      map.off("move", invalidateLayout);
      map.off("moveend", repaint);
      unmountOverlayLayers(map, SOURCE, LAYERS);
    };
    // oxlint-disable-next-line -- paint reads the latest options from a ref
  }, [map, visible]);

  // Points, kind or phase changed from React (a commit, Undo, Finish)
  const { points, kind, phase, planetKm } = options;
  useEffect(() => {
    hover.current = null;
    layoutCache.current = null;
    if (map && visible && map.getSource(SOURCE)) paint();
    // oxlint-disable-next-line -- paint reads the latest options from a ref
  }, [map, visible, points, kind, phase, planetKm]);

  // Pointer and keys while active
  useEffect(() => {
    if (!map || !active) return;
    const canvas = map.getCanvas();
    const overlayChip = mountOverlayChip(map);
    chip.current = overlayChip;
    const restoreZoom = suspendDoubleClickZoom(map);

    const scheduledPaint = coalesceToFrame((job: { at: ScreenPt; skipSource: boolean }) => {
      paint(job.at, job.skipSource);
    });

    const layout = () => {
      const o = opts.current;
      const c = layoutCache.current;
      if (c && c.points === o.points && c.kind === o.kind && c.phase === o.phase) return c.layout;
      const next = layoutOf(map, o.points, o.kind, o.phase);
      layoutCache.current = { points: o.points, kind: o.kind, phase: o.phase, layout: next };
      return next;
    };
    const lngLatOf = (e: MapMouseEvent): Pt => {
      const o = opts.current;
      const last = o.points.at(-1);
      const shift =
        e.originalEvent.shiftKey && o.phase === "drawing" && last && !press.current?.moved;
      const p: Pt = shift
        ? toGeoPt(map, snapAngle(toScreenPt(map, last), e.point))
        : [e.lngLat.lng, e.lngLat.lat];
      return [unwrapNear(p[0], last?.[0]), p[1]];
    };
    const closable = () => {
      const o = opts.current;
      return o.kind === "polygon" && o.points.length >= minPoints(o.kind);
    };
    /** Where `pt` snaps, unless Alt or Ctrl places it freely; asked inside ±180 and moved back. */
    const snapAt = (pt: Pt, ev: MouseEvent): SnapHit | null => {
      const o = opts.current;
      if (!o.snap || ev.altKey || ev.ctrlKey || ev.metaKey) return null;
      const turns = turnsOf(pt);
      const hit = o.snap(shiftTurns(pt, -turns), pxToDeg(map, pt, SNAP_PX));
      return hit && { ...hit, point: shiftTurns(hit.point, turns) };
    };
    /** The traced points between the last point and a snapped click on the same line (a coast, a drainage line). */
    const traced = (last: Pt | undefined, point: Pt, hit: SnapHit | null): Pt[] => {
      const o = opts.current;
      const turns = turnsOf(point);
      if (!last || !hit || !o.trace || turnsOf(last) !== turns) return [];
      const run = o.trace(
        shiftTurns(last, -turns),
        shiftTurns(point, -turns),
        pxToDeg(map, point, SNAP_PX)
      );
      return run.map((q) => shiftTurns(q, turns));
    };

    const onDown = (e: MapMouseEvent) => {
      const o = opts.current;
      if (e.originalEvent.button !== 0 || space.current) return;
      const hit = hitTest(e.point, layout());
      if (o.phase === "editing" && hit.type === "none") return;
      e.preventDefault();
      const base = [...o.points];
      const center = centerOf(base);
      const startLngLat = lngLatOf(e);
      press.current = {
        hit,
        start: e.point,
        startLngLat,
        base,
        center,
        centerScreen: toScreenPt(map, center),
        moved: false,
        stroke: hit.type === "none" ? [e.point] : [],
        strokeGeo: hit.type === "none" ? [startLngLat] : [],
      };
    };

    const onMove = (e: MapMouseEvent) => {
      const p = press.current;
      cursor.current = lngLatOf(e);
      let skipSource = false;
      if (p) {
        if (!p.moved && exceedsHysteresis(p.start, e.point)) p.moved = true;
        if (p.moved) {
          if (p.hit.type === "none") {
            p.stroke.push(e.point);
            const raw = toGeoPt(map, e.point);
            const prev = p.strokeGeo.at(-1) ?? p.base.at(-1) ?? p.startLngLat;
            p.strokeGeo.push([unwrapNear(raw[0], prev[0]), raw[1]]);
          }
          // Points snap as they are dragged; the whole shape and freehand strokes do not
          const snaps = p.hit.type === "vertex" || p.hit.type === "mid";
          snapped.current = snaps ? snapAt(cursor.current, e.originalEvent) : null;
          working.current = dragged(p, e.point, snapped.current?.point ?? cursor.current);
          canvas.style.cursor = "grabbing";
        } else {
          skipSource = opts.current.phase === "editing";
        }
      } else {
        const o = opts.current;
        const hit = hitTest(e.point, layout());
        hover.current = hit.type === "vertex" ? hit.index : null;
        const placing = o.phase === "drawing" && hit.type === "none";
        const prevSnap = snapped.current;
        snapped.current = placing ? snapAt(cursor.current, e.originalEvent) : null;
        // Hovering in editing phase never changes the rendered geometry unless a snap ring cleared
        skipSource = o.phase === "editing" && prevSnap === null && snapped.current === null;
        canvas.style.cursor = space.current
          ? "grab"
          : snapped.current
            ? "cell"
            : cursorFor(hit, o.phase, closable());
      }
      scheduledPaint.schedule({ at: e.point, skipSource });
    };

    const finishStroke = (p: Press, at: ScreenPt) => {
      const o = opts.current;
      const thin = simplifyStroke(p.stroke).map((s) => toGeoPt(map, s));
      const rawNext = [...p.base, ...chainUnwrapped(thin, p.base.at(-1))];
      const first = p.base[0] ? toScreenPt(map, p.base[0]) : p.stroke[0]!;
      const closes =
        o.kind === "polygon" &&
        rawNext.length >= 3 &&
        Math.hypot(at.x - first.x, at.y - first.y) <= CLOSE_PX;
      // Drop the closing duplicate endpoint when a freehand loop closes onto its starting point
      const next =
        closes &&
        rawNext.length >= 4 &&
        Math.hypot(
          toScreenPt(map, rawNext.at(-1)!).x - first.x,
          toScreenPt(map, rawNext.at(-1)!).y - first.y
        ) <= CLOSE_PX
          ? rawNext.slice(0, -1)
          : rawNext;
      o.onChange(next);
      if (closes && next.length >= 3) o.onFinish(next);
    };

    const click = (p: Press, e: MapMouseEvent) => {
      const o = opts.current;
      const { hit } = p;
      if (hit.type === "vertex") {
        const removable = o.phase === "drawing" || o.points.length > minPoints(o.kind);
        if (e.originalEvent.altKey && removable) o.onChange(removeAt(o.points, hit.index));
        else if (o.phase === "drawing" && hit.index === 0 && closable()) o.onFinish([...o.points]);
      } else if (hit.type === "mid") {
        o.onChange(insertAt(o.points, hit.index, hit.at));
      } else if (hit.type === "none" && o.phase === "drawing") {
        const snap = snapAt(p.startLngLat, e.originalEvent);
        const point = snap?.point ?? p.startLngLat;
        const last = o.points.at(-1);
        if (last && !exceedsHysteresis(toScreenPt(map, last), toScreenPt(map, point), REPEAT_PX))
          return;
        o.onChange([...o.points, ...traced(last, point, snap), point]);
      }
    };

    const onUp = (e: MapMouseEvent) => {
      scheduledPaint.cancel();
      const p = press.current;
      if (!p) return;
      press.current = null;
      snapped.current = null;
      const moved = working.current;
      working.current = null;
      if (!p.moved) click(p, e);
      else if (p.hit.type === "none") finishStroke(p, e.point);
      else if (moved) opts.current.onChange(moved);
      paint(e.point);
    };

    const onDblClick = (e: MapMouseEvent) => {
      e.preventDefault();
      const o = opts.current;
      if (o.phase === "drawing" && o.points.length >= minPoints(o.kind)) o.onFinish([...o.points]);
    };

    const onLeave = () => {
      scheduledPaint.cancel();
      cursor.current = null;
      snapped.current = null;
      hover.current = null;
      overlayChip.hide();
      paint();
    };

    /** Esc mid-drag: the shape goes back to how it was before the drag. */
    const dropDrag = () => {
      scheduledPaint.cancel();
      press.current = null;
      working.current = null;
      snapped.current = null;
      paint();
    };

    /** Releasing a drag outside the map canvas commits the latest working points cleanly. */
    const onWindowUp = () => {
      scheduledPaint.cancel();
      const p = press.current;
      if (!p) return;
      press.current = null;
      snapped.current = null;
      const moved = working.current;
      working.current = null;
      if (p.moved) {
        if (p.hit.type === "none") finishStroke(p, p.stroke.at(-1) ?? p.start);
        else if (moved) opts.current.onChange(moved);
      }
      canvas.style.cursor = "";
      paint();
    };

    const onBlur = () => {
      space.current = false;
      if (press.current) dropDrag();
    };

    const keyAction = (e: KeyboardEvent): (() => void) | null => {
      const o = opts.current;
      const drawing = o.phase === "drawing";
      // Nothing drawn: the editor's Esc and Ctrl+Z (when the tool lets them through)
      const empty = !!o.passWhenEmpty && drawing && o.points.length === 0 && !press.current;
      if (e.key === "Escape") return press.current?.moved ? dropDrag : empty ? null : o.onStepBack;
      if (e.key === "Enter") {
        if (isInteractiveControlTarget(e.target)) return null;
        if (!drawing) return o.onApply;
        return o.points.length >= minPoints(o.kind) ? () => o.onFinish([...o.points]) : null;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        return empty ? null : o.onUndo;
      }
      if (e.key === "Backspace" && drawing) return () => o.onChange(o.points.slice(0, -1));
      const h = hover.current;
      if (
        e.key === "Delete" &&
        h !== null &&
        h < o.points.length &&
        (drawing || o.points.length > minPoints(o.kind))
      ) {
        return () => {
          hover.current = null;
          o.onChange(removeAt(o.points, h));
        };
      }
      return null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isOverlayKeyBlocked(e)) return;
      if (e.code === "Space" && !isInteractiveControlTarget(e.target)) space.current = true;
      const action = keyAction(e);
      if (!action) return;
      // Captured first, so the editor's own shortcuts (Ctrl+Z is a saved-map undo) never see it
      e.preventDefault();
      e.stopPropagation();
      action();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") space.current = false;
    };

    map.on("mousedown", onDown);
    map.on("mousemove", onMove);
    map.on("mouseup", onUp);
    map.on("dblclick", onDblClick);
    map.on("mouseout", onLeave);
    window.addEventListener("mouseup", onWindowUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    canvas.style.cursor = opts.current.phase === "drawing" ? "crosshair" : "";

    return () => {
      scheduledPaint.cancel();
      map.off("mousedown", onDown);
      map.off("mousemove", onMove);
      map.off("mouseup", onUp);
      map.off("dblclick", onDblClick);
      map.off("mouseout", onLeave);
      window.removeEventListener("mouseup", onWindowUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      restoreZoom();
      canvas.style.cursor = "";
      overlayChip.remove();
      chip.current = null;
      press.current = null;
      working.current = null;
      cursor.current = null;
      snapped.current = null;
      hover.current = null;
      space.current = false;
    };
    // oxlint-disable-next-line -- handlers read the latest options from a ref
  }, [map, active]);
}
