"use client";

import { useEffect, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { MultiPolygon, Polygon } from "geojson";
import type { EditorFeature, EditorMode } from "~/hooks/useMapEditor";
import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { useRealmPlanetRadius } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { snapPointToGeometries } from "~/lib/maps/border-editor";
import { getSnapEnabled, withoutDisabledSnapLayers } from "~/lib/maps/editor-prefs";
import { sketchArea, type Pt, type SnapHit } from "~/lib/maps/editor/drawing/sketch";
import { clipGeometryToBorder } from "~/lib/maps/province-importer/topology";
import {
  calculateOverlapGeoJson,
  EMPTY_FC,
  getGeoJSONSource,
  nearestLayerPoint,
} from "../utils/map-helpers";
import { traceTerrainPath } from "../utils/terrain-trace";
import { useDrawingEngine, type SketchPhase } from "./useDrawingEngine";

/** Undo steps kept per region drawing. */
const UNDO_DEPTH = 100;
/** Traced points sit on the line, so the trace looks only very near it. */
const TRACE_RATIO = 0.1;
/** What a snap to each background layer is called by the cursor. */
const LAYER_LABEL: Record<string, string> = {
  background: "coast",
  rivers: "river",
  lakes: "lake shore",
  altitudes: "contour",
  climate: "climate edge",
};

const isDrawMode = (mode: EditorMode) => mode === "add-subdivision" || mode === "add-lake";

interface Draft {
  mode: EditorMode;
  country: Polygon | MultiPolygon | null;
  points: Pt[];
  phase: SketchPhase;
  past: Pt[][];
}

const NO_POINTS: Pt[] = [];
const fresh = (mode: EditorMode, country: Polygon | MultiPolygon | null): Draft => ({
  mode,
  country,
  points: NO_POINTS,
  phase: "drawing",
  past: [],
});

/** Country border plus every non-empty region, for border snapping. */
function regionGeometries(
  countryGeometry: Polygon | MultiPolygon | null,
  features: EditorFeature[]
): (Polygon | MultiPolygon)[] {
  const out: (Polygon | MultiPolygon)[] = countryGeometry ? [countryGeometry] : [];
  for (const f of features) {
    const g = f.geometry as Polygon | MultiPolygon | null;
    if (f.type === "subdivision" && g && "coordinates" in g && g.coordinates.length > 0)
      out.push(g);
  }
  return out;
}

const same = (a: readonly number[], b: readonly number[]) => a[0] === b[0] && a[1] === b[1];

interface UseRegionDrawProps {
  map: MapLibreMap | null;
  isLoaded: boolean;
  mode: EditorMode;
  features: EditorFeature[];
  countryGeometry: Polygon | MultiPolygon | null;
  onDrawComplete: (geometry: object) => void;
  worldMapLayers?: MapLayerData[];
  editorVisibleLayers?: Set<string>;
  snapEnabled?: boolean;
  /** Snaps to the editor's guides. */
  snapPoint?: (coords: [number, number]) => [number, number];
}

/**
 * Drawing a region or lake inside a nation on the shared drawing engine: snaps to the nation's and regions' borders,
 * the visible background layers and the guides, traces rivers, lake shores and coasts between snapped clicks, shows
 * the overlap with other regions, and saves the shape clipped to the nation's border.
 */
export function useRegionDraw({
  map,
  isLoaded,
  mode,
  features,
  countryGeometry,
  onDrawComplete,
  worldMapLayers,
  editorVisibleLayers,
  snapEnabled,
  snapPoint,
}: UseRegionDrawProps) {
  const planetKm = useRealmPlanetRadius(useMapRealm());
  const [stored, setStored] = useState<Draft>(() => fresh(mode, countryGeometry));
  const drawing = isDrawMode(mode) && isLoaded;
  // Leaving a drawing tool (or switching countries) drops any abandoned draft instead of reviving it later
  if (stored.mode !== mode || stored.country !== countryGeometry) {
    setStored(fresh(mode, countryGeometry));
  }
  const draft =
    stored.mode === mode && stored.country === countryGeometry
      ? stored
      : fresh(mode, countryGeometry);
  const update = (fn: (d: Draft) => Draft) =>
    setStored((prev) =>
      fn(
        prev.mode === mode && prev.country === countryGeometry
          ? prev
          : fresh(mode, countryGeometry)
      )
    );

  const setPoints = (points: Pt[]) =>
    update((d) => ({ ...d, points, past: [...d.past, d.points].slice(-UNDO_DEPTH) }));
  const undo = () =>
    update((d) => {
      if (d.past.length === 0) return d;
      const points = d.past.at(-1)!;
      return {
        ...d,
        points,
        phase: points.length < 3 ? "drawing" : d.phase,
        past: d.past.slice(0, -1),
      };
    });
  const clearDraw = () => setStored(fresh(mode, countryGeometry));
  const saveDraw = () => {
    const area = sketchArea(draft.points);
    if (!area) return;
    onDrawComplete(countryGeometry ? clipGeometryToBorder(area, countryGeometry).geometry : area);
    clearDraw();
  };

  const snapLayers = () =>
    (snapEnabled ?? getSnapEnabled()) && editorVisibleLayers && worldMapLayers
      ? withoutDisabledSnapLayers(editorVisibleLayers)
      : null;

  const snap = (p: Pt, toleranceDeg: number): SnapHit | null => {
    if (!(snapEnabled ?? getSnapEnabled())) return null;
    const border = snapPointToGeometries(
      p,
      regionGeometries(countryGeometry, features),
      toleranceDeg
    );
    if (!same(border, p)) return { point: [border[0]!, border[1]!], label: "border" };
    const layers = snapLayers();
    const sources = (worldMapLayers ?? [])
      .filter((l) => layers?.has(l.type) && LAYER_LABEL[l.type] && l.data)
      .map((l) => ({ key: LAYER_LABEL[l.type]!, data: l.data }));
    const hit = nearestLayerPoint(p, sources, toleranceDeg);
    if (hit) return { point: hit.point, label: hit.key };
    const guide = snapPoint?.(p);
    return guide && !same(guide, p) ? { point: guide, label: "guide" } : null;
  };

  const trace = (from: Pt, to: Pt, toleranceDeg: number): Pt[] => {
    const layers = snapLayers();
    if (!layers || !worldMapLayers) return [];
    return traceTerrainPath(from, to, worldMapLayers, layers, toleranceDeg * TRACE_RATIO).map(
      (q): Pt => [q[0]!, q[1]!]
    );
  };

  useDrawingEngine({
    map,
    active: drawing,
    visible: drawing,
    kind: "polygon",
    phase: draft.phase,
    points: draft.points,
    planetKm,
    onChange: setPoints,
    onFinish: () => update((d) => ({ ...d, phase: "editing" })),
    onStepBack: () =>
      draft.phase === "editing" ? update((d) => ({ ...d, phase: "drawing" })) : clearDraw(),
    onApply: saveDraw,
    onUndo: undo,
    snap,
    trace,
    passWhenEmpty: true,
  });

  // Where the shape overlaps other regions, in red
  const points = draft.points;
  useEffect(() => {
    if (!map || !drawing) return;
    const area = sketchArea(points);
    getGeoJSONSource(map, "editor-overlap-highlight")?.setData(
      area ? calculateOverlapGeoJson(area, features) : EMPTY_FC
    );
    return () => {
      getGeoJSONSource(map, "editor-overlap-highlight")?.setData(EMPTY_FC);
    };
  }, [map, drawing, points, features]);

  return {
    drawVertices: draft.points,
    undoLastVertex: undo,
    clearDraw,
    saveDraw,
    canSaveDraw: draft.points.length >= 3,
  };
}
