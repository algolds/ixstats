"use client";

import { useEffect, useRef } from "react";
import type { Feature, FeatureCollection } from "geojson";
import type {
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  MapMouseEvent,
} from "maplibre-gl";
import { coalesceToFrame } from "~/lib/frame-coalesce";
import { computeSelectionPivot } from "~/lib/maps/editor/building-geom";
import type { Pt, ScreenPt } from "~/lib/maps/editor/drawing/sketch";
import {
  applyMoveDrag,
  applyRotateDrag,
  applyScaleDrag,
  collectPolygonRings,
  cursorForTransformHit,
  extractSelectedNations,
  findNationAtPoint,
  findOverlappingNeighbor,
  formatTransformDragChip,
  hitTestTransform,
  isIdentityTransform,
  transformGhostItems,
  type GhostTransformResult,
  type TransformHit,
  type TransformNationItem,
  type TransformScreenLayout,
  type TransformValues,
} from "~/lib/maps/editor/drawing/transform";
import { exceedsHysteresis, isInteractiveControlTarget } from "./drag-utils";
import {
  buildBoxFeatures,
  cssToken,
  guardReentry,
  isOverlayKeyBlocked,
  mountOverlayChip,
  overlayFeature,
  screenBoxFromProjected,
  suspendDoubleClickZoom,
  toScreenPt,
  unmountOverlayLayers,
  type OverlayChip,
} from "./overlay-primitives";
import { useLatest } from "./useLatest";

/**
 * Interactive on-map Transform overlay (Step 4 of the drawing engine): click nations to select or
 * deselect them, see a live transformed ghost with move, rotate and scale handles, and emit live
 * numeric values to the Transform bar while dragging.
 */
export interface TransformOverlayOptions {
  map: MapLibreMap | null | undefined;
  /** Takes pointer and keyboard events (transform mode open and sheet closed). */
  active: boolean;
  /** Shows the selection highlight and ghost (also while the Options sheet is open). */
  visible: boolean;
  political: FeatureCollection | null | undefined;
  selected: readonly string[];
  values: TransformValues;
  /** True when the current ghost overlaps an unselected neighbor (and allowOverlap is off). */
  overlapping: boolean;
  /** When false, drags evaluate live overlap against unselected neighbors to tint the ghost red. */
  allowOverlap?: boolean;
  onToggleNation: (featureId: string) => void;
  /** Live numeric updates during a drag (null when drag ends or is dropped). */
  onLiveChange: (values: TransformValues | null) => void;
  /** Committed once on pointer release after a drag. */
  onCommit: (values: TransformValues) => void;
  /** Esc with no drag in progress: resets transform or exits transform mode. */
  onStepBack: () => void;
  /** Enter when at least one nation is selected. */
  onApply: () => void;
  /** Ctrl+Z / Cmd+Z while active. */
  onUndo: () => void;
}

const SOURCE = "editor-transform-source";
const SOURCE_FILL = "editor-transform-source-fill";
const SOURCE_LINE = "editor-transform-source-line";
const GHOST_FILL = "editor-transform-ghost-fill";
const GHOST_LINE = "editor-transform-ghost-line";
const BOX = "editor-transform-box";
const PIVOT = "editor-transform-pivot";
const HANDLES = "editor-transform-handles";
const ROTATE = "editor-transform-rotate";
const LAYERS = [ROTATE, HANDLES, PIVOT, BOX, GHOST_LINE, GHOST_FILL, SOURCE_LINE, SOURCE_FILL];

type Press = {
  hit: TransformHit;
  start: ScreenPt;
  startLngLat: Pt;
  base: TransformValues;
  centerScreen: ScreenPt;
  moved: boolean;
};

function screenLayoutOf(
  map: MapLibreMap,
  ghostItems: readonly TransformNationItem[]
): TransformScreenLayout {
  const geoPolys = collectPolygonRings(ghostItems);
  if (geoPolys.length === 0) return { corners: [], rotate: null, rings: [], polygons: [] };
  const polygons = geoPolys.map((poly) => ({
    outer: poly.outer.map((p) => toScreenPt(map, p)),
    holes: poly.holes.map((h) => h.map((p) => toScreenPt(map, p))),
  }));
  const rings = polygons.map((p) => p.outer);
  const box = screenBoxFromProjected(rings.flat());
  return { corners: box.corners, rotate: box.rotate, rings, polygons };
}

function buildOverlayData(
  map: MapLibreMap,
  selectedItems: readonly TransformNationItem[],
  ghost: GhostTransformResult | null,
  layout: TransformScreenLayout,
  values: TransformValues,
  overlapping: boolean
): FeatureCollection {
  if (selectedItems.length === 0 || !ghost) return { type: "FeatureCollection", features: [] };

  const moved = !isIdentityTransform(values);
  const warn = ghost.outOfBounds || overlapping;
  const features: Feature[] = [];

  if (moved) {
    for (const item of selectedItems) {
      features.push(overlayFeature("source", item.geometry));
    }
  }
  for (const item of ghost.items) {
    features.push(overlayFeature("ghost", item.geometry, { warn }));
  }

  features.push(...buildBoxFeatures(map, layout.corners, layout.rotate, ghost.ghostCenter, "rotate"));
  features.push(overlayFeature("pivot", { type: "Point", coordinates: ghost.ghostCenter }));
  return { type: "FeatureCollection", features };
}

function mountLayers(map: MapLibreMap, data: FeatureCollection) {
  if (!map.isStyleLoaded()) return;
  if (map.getSource(SOURCE) && map.getLayer(ROTATE)) return;
  const tint = cssToken("--color-tint", "hsl(217 91% 60%)");
  const warn = cssToken("--color-destructive", "#dc2626");
  const surface = cssToken("--color-surface", "#ffffff");
  const colour: ExpressionSpecification = ["case", ["get", "warn"], warn, tint];
  const role = (r: string): ExpressionSpecification => ["==", ["get", "role"], r];

  if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: "geojson", data });
  const add = (spec: Parameters<MapLibreMap["addLayer"]>[0]) => {
    if (!map.getLayer(spec.id)) map.addLayer(spec);
  };
  add({
    id: SOURCE_FILL,
    type: "fill",
    source: SOURCE,
    filter: role("source"),
    paint: { "fill-color": tint, "fill-opacity": 0.08 },
  });
  add({
    id: SOURCE_LINE,
    type: "line",
    source: SOURCE,
    filter: role("source"),
    paint: {
      "line-color": tint,
      "line-width": 1.5,
      "line-opacity": 0.45,
      "line-dasharray": [3, 3],
    },
  });
  add({
    id: GHOST_FILL,
    type: "fill",
    source: SOURCE,
    filter: role("ghost"),
    paint: { "fill-color": colour, "fill-opacity": 0.22 },
  });
  add({
    id: GHOST_LINE,
    type: "line",
    source: SOURCE,
    filter: role("ghost"),
    paint: { "line-color": colour, "line-width": 2.5 },
  });
  add({
    id: BOX,
    type: "line",
    source: SOURCE,
    filter: role("box"),
    paint: { "line-color": tint, "line-width": 1, "line-opacity": 0.65, "line-dasharray": [4, 3] },
  });
  add({
    id: PIVOT,
    type: "circle",
    source: SOURCE,
    filter: role("pivot"),
    paint: {
      "circle-radius": 3.5,
      "circle-color": surface,
      "circle-stroke-color": tint,
      "circle-stroke-width": 1.5,
    },
  });
  add({
    id: HANDLES,
    type: "circle",
    source: SOURCE,
    filter: role("handle"),
    paint: {
      "circle-radius": 5,
      "circle-color": surface,
      "circle-stroke-color": tint,
      "circle-stroke-width": 2,
    },
  });
  add({
    id: ROTATE,
    type: "circle",
    source: SOURCE,
    filter: role("rotate"),
    paint: {
      "circle-radius": 5.5,
      "circle-color": tint,
      "circle-stroke-color": surface,
      "circle-stroke-width": 2,
    },
  });
}

function pickNation(
  map: MapLibreMap,
  e: MapMouseEvent,
  political: FeatureCollection | null | undefined
): { featureId: string; displayName: string } | null {
  if (map.getLayer("fill-political") && typeof map.queryRenderedFeatures === "function") {
    const hit = map.queryRenderedFeatures(e.point, { layers: ["fill-political"] })[0];
    const props = hit?.properties as
      Record<string, string | number | boolean | null | undefined> | undefined;
    const fid = typeof props?._id === "string" ? props._id : "";
    if (!fid) return null;
    const displayName =
      typeof props?._displayName === "string" && props._displayName ? props._displayName : fid;
    return { featureId: fid, displayName };
  }
  return findNationAtPoint(political, [e.lngLat.lng, e.lngLat.lat]);
}

function applyDrag(press: Press, at: ScreenPt, lngLat: Pt, shift: boolean): TransformValues {
  if (press.hit.type === "inside") {
    return applyMoveDrag(press.base, press.startLngLat, lngLat, shift);
  }
  if (press.hit.type === "rotate") {
    return applyRotateDrag(press.base, press.centerScreen, press.start, at, shift);
  }
  return applyScaleDrag(press.base, press.centerScreen, press.start, at, shift);
}

export function useTransformOverlay(options: TransformOverlayOptions) {
  const opts = useLatest(options);
  const { map, active, visible } = options;
  const press = useRef<Press | null>(null);
  const working = useRef<TransformValues | null>(null);
  const space = useRef(false);
  const chip = useRef<OverlayChip | null>(null);
  const selCache = useRef<{
    political: FeatureCollection | null | undefined;
    selected: readonly string[];
    items: TransformNationItem[];
    pivot: Pt | null;
  } | null>(null);
  const ghostCache = useRef<{
    items: TransformNationItem[];
    pivot: Pt | null;
    values: TransformValues;
    ghost: GhostTransformResult | null;
  } | null>(null);
  const layoutCache = useRef<{
    ghost: GhostTransformResult | null;
    layout: TransformScreenLayout;
  } | null>(null);

  const getSelection = (
    political: FeatureCollection | null | undefined,
    selected: readonly string[]
  ) => {
    const c = selCache.current;
    if (c && c.political === political && c.selected === selected) return c;
    const items = extractSelectedNations(political, selected);
    const pivot = computeSelectionPivot(items);
    const next = { political, selected, items, pivot };
    selCache.current = next;
    return next;
  };

  const getGhost = (
    items: TransformNationItem[],
    pivot: Pt | null,
    values: TransformValues
  ): GhostTransformResult | null => {
    const c = ghostCache.current;
    if (c && c.items === items && c.pivot === pivot && c.values === values) return c.ghost;
    const ghost = transformGhostItems(items, values, pivot);
    ghostCache.current = { items, pivot, values, ghost };
    return ghost;
  };

  const getLayout = (
    m: MapLibreMap,
    ghost: GhostTransformResult | null
  ): TransformScreenLayout => {
    const c = layoutCache.current;
    if (c && c.ghost === ghost) return c.layout;
    const layout = ghost
      ? screenLayoutOf(m, ghost.items)
      : { corners: [], rotate: null, rings: [], polygons: [] };
    layoutCache.current = { ghost, layout };
    return layout;
  };

  const setChip = (text: string, at?: ScreenPt) => {
    chip.current?.set(text, at);
  };

  const paint = () => {
    const o = opts.current;
    if (!o.map) return;
    const src = o.map.getSource(SOURCE) as GeoJSONSource | undefined;
    if (!src) return;
    const { items, pivot } = getSelection(o.political, o.selected);
    const values = working.current ?? o.values;
    const ghost = getGhost(items, pivot, values);
    const layout = getLayout(o.map, ghost);
    const liveOverlap = working.current
      ? !o.allowOverlap &&
        !isIdentityTransform(values) &&
        !!ghost &&
        findOverlappingNeighbor(ghost.items, o.political, o.selected) !== null
      : o.overlapping;
    src.setData(buildOverlayData(o.map, items, ghost, layout, values, liveOverlap));
  };

  // Mount layers while visible; keep handles aligned on zoom/pan and across style swaps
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

  // Repaint whenever selection, values, political data or overlap changes from React
  const { political, selected, values, overlapping } = options;
  useEffect(() => {
    if (map && visible && map.getSource(SOURCE)) paint();
    // oxlint-disable-next-line -- paint reads the latest options from a ref
  }, [map, visible, political, selected, values, overlapping]);

  // Pointer & keyboard interaction while active on the map
  useEffect(() => {
    if (!map || !active) return;
    const canvas = map.getCanvas();
    const overlayChip = mountOverlayChip(map);
    chip.current = overlayChip;
    const restoreZoom = suspendDoubleClickZoom(map);

    const scheduledPaint = coalesceToFrame((job: { text: string; at: ScreenPt }) => {
      paint();
      setChip(job.text, job.at);
    });

    const currentGhostAndLayout = () => {
      const o = opts.current;
      const { items, pivot } = getSelection(o.political, o.selected);
      const ghost = getGhost(items, pivot, working.current ?? o.values);
      return { ghost, layout: getLayout(map, ghost) };
    };

    const onDown = (e: MapMouseEvent) => {
      if ((e.originalEvent?.button ?? 0) !== 0 || space.current) return;
      const { ghost, layout } = currentGhostAndLayout();
      const hit = hitTestTransform(e.point, layout);
      if (hit.type !== "none") e.preventDefault();
      press.current = {
        hit,
        start: e.point,
        startLngLat: [e.lngLat.lng, e.lngLat.lat],
        base: opts.current.values,
        centerScreen: ghost ? toScreenPt(map, ghost.ghostCenter) : e.point,
        moved: false,
      };
    };

    const onMove = (e: MapMouseEvent) => {
      const p = press.current;
      if (p) {
        if (!p.moved && exceedsHysteresis(p.start, e.point)) p.moved = true;
        if (p.moved && p.hit.type !== "none") {
          const next = applyDrag(
            p,
            e.point,
            [e.lngLat.lng, e.lngLat.lat],
            !!e.originalEvent?.shiftKey
          );
          working.current = next;
          canvas.style.cursor = "grabbing";
          opts.current.onLiveChange(next);
          scheduledPaint.schedule({ text: formatTransformDragChip(p.hit.type, next), at: e.point });
        }
        return;
      }

      const o = opts.current;
      const { layout } = currentGhostAndLayout();
      const hit = hitTestTransform(e.point, layout);
      const nation = hit.type === "none" ? pickNation(map, e, o.political) : null;
      canvas.style.cursor = space.current ? "grab" : cursorForTransformHit(hit, !!nation);
      if (nation) {
        const isSelected = o.selected.includes(nation.featureId);
        setChip(`${nation.displayName} · click to ${isSelected ? "deselect" : "select"}`, e.point);
      } else {
        setChip("");
      }
    };

    const onUp = (e: MapMouseEvent) => {
      scheduledPaint.cancel();
      const p = press.current;
      if (!p) return;
      press.current = null;
      const committed = working.current;
      working.current = null;
      if (!p.moved) {
        // Only toggle underneath when clicking outside the ghost, or on an unmoved (identity) ghost
        const canToggleUnder =
          p.hit.type === "none" ||
          (p.hit.type === "inside" && isIdentityTransform(opts.current.values));
        if (canToggleUnder) {
          const nation = pickNation(map, e, opts.current.political);
          if (nation) opts.current.onToggleNation(nation.featureId);
        }
      } else if (p.hit.type !== "none" && committed) {
        opts.current.onLiveChange(null);
        opts.current.onCommit(committed);
      }
      setChip("");
      paint();
    };

    const onLeave = () => {
      if (!press.current) setChip("");
    };

    const dropDrag = () => {
      scheduledPaint.cancel();
      press.current = null;
      working.current = null;
      opts.current.onLiveChange(null);
      setChip("");
      paint();
    };

    const onWindowUp = () => {
      scheduledPaint.cancel();
      const p = press.current;
      if (!p) return;
      press.current = null;
      const committed = working.current;
      working.current = null;
      if (p.moved && p.hit.type !== "none" && committed) {
        opts.current.onLiveChange(null);
        opts.current.onCommit(committed);
      } else {
        opts.current.onLiveChange(null);
      }
      canvas.style.cursor = "";
      setChip("");
      paint();
    };

    const onBlur = () => {
      space.current = false;
      if (press.current) dropDrag();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isOverlayKeyBlocked(e)) return;
      if (e.code === "Space" && !isInteractiveControlTarget(e.target)) space.current = true;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (press.current?.moved && press.current.hit.type !== "none") dropDrag();
        else opts.current.onStepBack();
        return;
      }
      if (e.key === "Enter" && opts.current.selected.length > 0) {
        if (isInteractiveControlTarget(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        opts.current.onApply();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.stopPropagation();
        opts.current.onUndo();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") space.current = false;
    };

    map.on("mousedown", onDown);
    map.on("mousemove", onMove);
    map.on("mouseup", onUp);
    map.on("mouseout", onLeave);
    window.addEventListener("mouseup", onWindowUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);

    return () => {
      scheduledPaint.cancel();
      map.off("mousedown", onDown);
      map.off("mousemove", onMove);
      map.off("mouseup", onUp);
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
      space.current = false;
      opts.current.onLiveChange(null);
    };
    // oxlint-disable-next-line -- handlers read latest options from a ref
  }, [map, active]);
}
