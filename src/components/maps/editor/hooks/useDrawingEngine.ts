"use client";

import { useEffect, useRef } from "react";
import type { Feature, FeatureCollection } from "geojson";
import type {
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  MapMouseEvent,
} from "maplibre-gl";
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
  type SnapHit,
} from "~/lib/maps/editor/drawing/sketch";
import { exceedsHysteresis, isKeyboardInputTarget } from "./drag-utils";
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
const ROTATE_OFFSET_PX = 28;

type Press = {
  hit: Hit;
  start: ScreenPt;
  startLngLat: Pt;
  base: Pt[];
  center: Pt;
  centerScreen: ScreenPt;
  moved: boolean;
  stroke: ScreenPt[];
};

function cssToken(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

const feature = (role: string, geometry: Feature["geometry"], props: object = {}): Feature => ({
  type: "Feature",
  properties: { role, ...props },
  geometry,
});

const toPt = (map: MapLibreMap, p: ScreenPt): Pt => {
  const ll = map.unproject([p.x, p.y]);
  return [ll.lng, ll.lat];
};
const toScreen = (map: MapLibreMap, p: Pt): ScreenPt => map.project(p);

/** Each point unwrapped next to the one before, so a stroke keeps going across ±180°. */
function chain(points: readonly Pt[], after: Pt | undefined): Pt[] {
  let prev = after?.[0];
  return points.map(([lng, lat]) => {
    const next = unwrapNear(lng, prev);
    prev = next;
    return [next, lat];
  });
}

function screenBox(map: MapLibreMap, points: readonly Pt[]) {
  const s = points.map((p) => toScreen(map, p));
  const xs = s.map((p) => p.x);
  const ys = s.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return {
    corners: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
    rotate: { x: (x0 + x1) / 2, y: y0 - ROTATE_OFFSET_PX },
  };
}

/** Where everything sits on screen now; finished polygons get the box. */
function layoutOf(
  map: MapLibreMap,
  points: readonly Pt[],
  kind: SketchKind,
  phase: SketchPhase
): ScreenLayout {
  const editing = phase === "editing";
  const vertices = points.map((p) => toScreen(map, p));
  const mids = editing
    ? edgeMidpoints(points, kind).map((m) => ({ ...m, screen: toScreen(map, m.at) }))
    : [];
  const boxed = editing && kind === "polygon" && points.length >= 3;
  const box = boxed ? screenBox(map, points) : null;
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
  const out = [feature("shape", { type: "LineString", coordinates: ring }, { crossing })];
  if (closed)
    out.push(feature("fill", { type: "Polygon", coordinates: [ring] }, { crossing, phase }));
  return out;
}

function boxFeatures(map: MapLibreMap, points: readonly Pt[]): Feature[] {
  const { corners, rotate } = screenBox(map, points);
  const geo = corners.map((c) => toPt(map, c));
  const topMid = toPt(map, { x: rotate.x, y: corners[0]!.y });
  const handle = toPt(map, rotate);
  return [
    feature("box", { type: "LineString", coordinates: [...geo, geo[0]!] }),
    feature("box", { type: "LineString", coordinates: [topMid, handle] }),
    ...geo.map((c) => feature("handle", { type: "Point", coordinates: c })),
    feature("handle", { type: "Point", coordinates: handle }),
  ];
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
}: PaintInput): FeatureCollection {
  const features = shapeFeatures(points, kind, phase, crossing);
  if (snapped) features.push(feature("snap", { type: "Point", coordinates: snapped }));
  const last = points.at(-1);
  if (phase === "drawing" && cursor && last && !dragging) {
    const band =
      kind === "polygon" && points.length >= 2 ? [last, cursor, points[0]!] : [last, cursor];
    features.push(feature("band", { type: "LineString", coordinates: band }));
  }
  if (phase === "editing") {
    if (kind === "polygon" && points.length >= 3) features.push(...boxFeatures(map, points));
    for (const m of edgeMidpoints(points, kind))
      features.push(feature("mid", { type: "Point", coordinates: m.at }));
  }
  const closable = phase === "drawing" && points.length >= minPoints(kind) && kind === "polygon";
  points.forEach((p, i) =>
    features.push(
      feature("vertex", { type: "Point", coordinates: p }, { first: i === 0 && closable })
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

/** Degrees of longitude that `px` screen pixels span at `p`. */
function pxToDeg(map: MapLibreMap, p: Pt, px: number): number {
  const s = toScreen(map, p);
  return Math.abs(toPt(map, { x: s.x + px, y: s.y })[0] - p[0]);
}

function mountLayers(map: MapLibreMap, data: FeatureCollection) {
  if (!map.isStyleLoaded()) return;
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

function unmountLayers(map: MapLibreMap) {
  try {
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  } catch {
    // The style is going away
  }
}

const CHIP_CLASS =
  "pointer-events-none absolute z-10 rounded-sm bg-popover px-1.5 py-0.5 text-caption-1 text-foreground tabular-nums shadow-sm";

/** The working points of a drag: the press's base reshaped by where the pointer is now. */
function dragged(map: MapLibreMap, press: Press, at: ScreenPt, lngLat: Pt): Pt[] {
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
      return [
        ...base,
        ...chain(
          press.stroke.map((p) => toPt(map, p)),
          base.at(-1) ?? press.startLngLat
        ),
      ];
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
  const chip = useRef<HTMLDivElement | null>(null);

  /** Redraws the sketch and the readout from the refs (drags never go through React). */
  const paint = (at?: ScreenPt) => {
    const o = opts.current;
    if (!o.map) return;
    const points = working.current ?? o.points;
    const target = snapped.current?.point ?? cursor.current;
    const stats = sketchStats(points, o.kind, o.planetKm, o.phase === "drawing" ? target : null);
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
      })
    );
    const el = chip.current;
    if (el && at) {
      el.textContent = formatReadout(stats, o.kind, snapped.current?.label);
      el.style.display = el.textContent ? "" : "none";
      el.style.transform = `translate(${at.x + 14}px, ${at.y + 14}px)`;
    }
  };

  // Layers: mounted while the shape shows, kept across style reloads
  useEffect(() => {
    if (!map || !visible) return;
    const mount = () => {
      mountLayers(map, { type: "FeatureCollection", features: [] });
      paint();
    };
    // The box's handles sit a fixed number of pixels out, so they follow the view
    const repaint = () => paint();
    mount();
    map.on("styledata", mount);
    map.on("moveend", repaint);
    return () => {
      map.off("styledata", mount);
      map.off("moveend", repaint);
      unmountLayers(map);
    };
    // oxlint-disable-next-line -- paint reads the latest options from a ref
  }, [map, visible]);

  // Points, kind or phase changed from React (a commit, Undo, Finish)
  useEffect(() => {
    if (map && visible && map.getSource(SOURCE)) paint();
  });

  // Pointer and keys while active
  useEffect(() => {
    if (!map || !active) return;
    const canvas = map.getCanvas();
    const el = document.createElement("div");
    el.className = CHIP_CLASS;
    el.style.left = "0";
    el.style.top = "0";
    el.style.display = "none";
    map.getContainer().appendChild(el);
    chip.current = el;
    const zoomWasOn = map.doubleClickZoom.isEnabled();
    map.doubleClickZoom.disable();

    const layout = () => {
      const o = opts.current;
      return layoutOf(map, o.points, o.kind, o.phase);
    };
    const lngLatOf = (e: MapMouseEvent): Pt => {
      const o = opts.current;
      const last = o.points.at(-1);
      const shift =
        e.originalEvent.shiftKey && o.phase === "drawing" && last && !press.current?.moved;
      const p: Pt = shift
        ? toPt(map, snapAngle(toScreen(map, last), e.point))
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
      press.current = {
        hit,
        start: e.point,
        startLngLat: lngLatOf(e),
        base,
        center,
        centerScreen: toScreen(map, center),
        moved: false,
        stroke: [e.point],
      };
    };

    const onMove = (e: MapMouseEvent) => {
      const p = press.current;
      cursor.current = lngLatOf(e);
      if (p) {
        if (!p.moved && exceedsHysteresis(p.start, e.point)) p.moved = true;
        if (p.moved) {
          p.stroke.push(e.point);
          // Points snap as they are dragged; the whole shape and freehand strokes do not
          const snaps = p.hit.type === "vertex" || p.hit.type === "mid";
          snapped.current = snaps ? snapAt(cursor.current, e.originalEvent) : null;
          working.current = dragged(map, p, e.point, snapped.current?.point ?? cursor.current);
          canvas.style.cursor = "grabbing";
        }
      } else {
        const o = opts.current;
        const hit = hitTest(e.point, layout());
        hover.current = hit.type === "vertex" ? hit.index : null;
        const placing = o.phase === "drawing" && hit.type === "none";
        snapped.current = placing ? snapAt(cursor.current, e.originalEvent) : null;
        canvas.style.cursor = space.current
          ? "grab"
          : snapped.current
            ? "cell"
            : cursorFor(hit, o.phase, closable());
      }
      paint(e.point);
    };

    const finishStroke = (p: Press, at: ScreenPt) => {
      const o = opts.current;
      const thin = simplifyStroke(p.stroke).map((s) => toPt(map, s));
      const next = [...p.base, ...chain(thin, p.base.at(-1))];
      const first = p.base[0] ? toScreen(map, p.base[0]) : p.stroke[0]!;
      o.onChange(next);
      if (
        o.kind === "polygon" &&
        next.length >= 3 &&
        Math.hypot(at.x - first.x, at.y - first.y) <= CLOSE_PX
      )
        o.onFinish(next);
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
        if (last && !exceedsHysteresis(toScreen(map, last), toScreen(map, point), REPEAT_PX))
          return;
        o.onChange([...o.points, ...traced(last, point, snap), point]);
      }
    };

    const onUp = (e: MapMouseEvent) => {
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
      cursor.current = null;
      snapped.current = null;
      el.style.display = "none";
      paint();
    };

    const keyAction = (e: KeyboardEvent): (() => void) | null => {
      const o = opts.current;
      const drawing = o.phase === "drawing";
      if (e.key === "Escape") {
        return press.current?.moved
          ? () => {
              press.current = null;
              working.current = null;
              snapped.current = null;
              paint();
            }
          : o.onStepBack;
      }
      if (e.key === "Enter") {
        if (!drawing) return o.onApply;
        return o.points.length >= minPoints(o.kind) ? () => o.onFinish([...o.points]) : null;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") return o.onUndo;
      if (e.key === "Backspace" && drawing) return () => o.onChange(o.points.slice(0, -1));
      const h = hover.current;
      if (e.key === "Delete" && h !== null && (drawing || o.points.length > minPoints(o.kind))) {
        return () => o.onChange(removeAt(o.points, h));
      }
      return null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isKeyboardInputTarget(e.target)) return;
      if (e.code === "Space") space.current = true;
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
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    canvas.style.cursor = opts.current.phase === "drawing" ? "crosshair" : "";

    return () => {
      map.off("mousedown", onDown);
      map.off("mousemove", onMove);
      map.off("mouseup", onUp);
      map.off("dblclick", onDblClick);
      map.off("mouseout", onLeave);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      if (zoomWasOn) map.doubleClickZoom.enable();
      canvas.style.cursor = "";
      el.remove();
      chip.current = null;
      press.current = null;
      working.current = null;
      cursor.current = null;
      snapped.current = null;
      hover.current = null;
    };
    // oxlint-disable-next-line -- handlers read the latest options from a ref
  }, [map, active]);
}
