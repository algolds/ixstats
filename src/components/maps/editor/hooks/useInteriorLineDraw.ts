"use client";

import { useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { MultiPolygon, Polygon } from "geojson";
import type { EditorFeature, EditorMode } from "~/hooks/useMapEditor";
import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { useRealmPlanetRadius } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { snapPointToGeometries } from "~/lib/maps/border-editor";
import { getSnapEnabled, withoutDisabledSnapLayers } from "~/lib/maps/editor-prefs";
import { crossesSeam, type Pt, type SnapHit } from "~/lib/maps/editor/drawing/sketch";
import { nearestLayerPoint } from "../utils/map-helpers";
import { traceTerrainPath } from "../utils/terrain-trace";
import { nearbyMarker } from "./map-interaction";
import { toScreenPt } from "./overlay-primitives";
import { useDrawingEngine, type SketchPhase } from "./useDrawingEngine";

const UNDO_DEPTH = 100;
const TRACE_RATIO = 0.1;
const LAYER_LABEL: Record<string, string> = {
  background: "coast",
  rivers: "river",
  lakes: "lake shore",
  altitudes: "contour",
  climate: "climate edge",
};

export const isInteriorLineMode = (mode: EditorMode) =>
  mode === "add-route" || mode === "add-river" || mode === "split-subdivision";

const same = (a: readonly number[], b: readonly number[]) => a[0] === b[0] && a[1] === b[1];

function borderGeometries(
  countryGeometry: Polygon | MultiPolygon | null,
  features: EditorFeature[]
): (Polygon | MultiPolygon)[] {
  const out: (Polygon | MultiPolygon)[] = countryGeometry ? [countryGeometry] : [];
  for (const f of features) {
    const g = f.geometry as Polygon | MultiPolygon | null;
    if (f.type === "subdivision" && g && "coordinates" in g && g.coordinates.length > 0) {
      out.push(g);
    }
  }
  return out;
}

interface LineSession {
  mode: EditorMode;
  phase: SketchPhase;
  past: Pt[][];
}

const freshSession = (mode: EditorMode): LineSession => ({
  mode,
  phase: "drawing",
  past: [],
});

interface UseInteriorLineDrawProps {
  map: MapLibreMap | null;
  isLoaded: boolean;
  mode: EditorMode;
  points: readonly Pt[];
  features: EditorFeature[];
  countryGeometry: Polygon | MultiPolygon | null;
  onChange: (points: Pt[]) => void;
  onApply?: () => void;
  worldMapLayers?: MapLayerData[];
  editorVisibleLayers?: Set<string>;
  snapEnabled?: boolean;
  /** Snaps to the editor's ruler guides. */
  snapPoint?: (coords: [number, number]) => [number, number];
}

/**
 * Interior line-drawing modes (`add-route`, `add-river`, `split-subdivision`) running on the shared
 * drawing engine (`kind: "line"`, `passWhenEmpty: true`): live rubber-band, freehand, Shift 15°
 * edges, marker/border/river snapping, midpoint insertion, waypoint dragging, and Esc/Ctrl+Z.
 */
export function useInteriorLineDraw({
  map,
  isLoaded,
  mode,
  points,
  features,
  countryGeometry,
  onChange,
  onApply,
  worldMapLayers,
  editorVisibleLayers,
  snapEnabled,
  snapPoint,
}: UseInteriorLineDrawProps) {
  const planetKm = useRealmPlanetRadius(useMapRealm());
  const [stored, setStored] = useState<LineSession>(() => freshSession(mode));
  if (stored.mode !== mode) {
    setStored(freshSession(mode));
  }
  const session = stored.mode === mode ? stored : freshSession(mode);
  const active = isInteriorLineMode(mode) && isLoaded;
  const effectivePhase: SketchPhase = points.length < 2 ? "drawing" : session.phase;

  const commitPoints = (next: Pt[]) => {
    setStored((prev) => {
      const cur = prev.mode === mode ? prev : freshSession(mode);
      return {
        ...cur,
        phase: next.length < 2 ? "drawing" : cur.phase,
        past: [...cur.past, [...points]].slice(-UNDO_DEPTH),
      };
    });
    onChange(next);
  };

  const undo = () => {
    if (session.past.length > 0) {
      const prevPoints = session.past.at(-1)!;
      setStored((prev) => {
        const cur = prev.mode === mode ? prev : freshSession(mode);
        return {
          ...cur,
          phase: prevPoints.length < 2 ? "drawing" : cur.phase,
          past: cur.past.slice(0, -1),
        };
      });
      onChange(prevPoints);
    } else if (points.length > 0) {
      const prevPoints = points.slice(0, -1);
      if (prevPoints.length < 2) setStored(freshSession(mode));
      onChange(prevPoints);
    }
  };

  const snapLayers = () =>
    (snapEnabled ?? getSnapEnabled()) && editorVisibleLayers && worldMapLayers
      ? withoutDisabledSnapLayers(editorVisibleLayers)
      : null;

  const snap = (p: Pt, toleranceDeg: number): SnapHit | null => {
    if (!(snapEnabled ?? getSnapEnabled())) return null;
    if (
      map &&
      typeof map.queryRenderedFeatures === "function" &&
      (mode === "add-route" || mode === "add-river")
    ) {
      const marker = nearbyMarker(map, toScreenPt(map, p));
      if (marker) return { point: marker, label: "marker" };
    }
    if (mode === "split-subdivision") {
      const border = snapPointToGeometries(
        p,
        borderGeometries(countryGeometry, features),
        toleranceDeg
      );
      if (!same(border, p)) return { point: [border[0]!, border[1]!], label: "border" };
    }
    if (mode === "add-river") {
      const layers = snapLayers();
      const sources = (worldMapLayers ?? [])
        .filter((l) => layers?.has(l.type) && LAYER_LABEL[l.type] && l.data)
        .map((l) => ({ key: LAYER_LABEL[l.type]!, data: l.data }));
      const hit = nearestLayerPoint(p, sources, toleranceDeg);
      if (hit) return { point: hit.point, label: hit.key };
    }
    const guide = snapPoint?.(p);
    return guide && !same(guide, p) ? { point: guide, label: "guide" } : null;
  };

  const trace = (from: Pt, to: Pt, toleranceDeg: number): Pt[] => {
    if (mode !== "add-river") return [];
    const layers = snapLayers();
    if (!layers || !worldMapLayers) return [];
    return traceTerrainPath(from, to, worldMapLayers, layers, toleranceDeg * TRACE_RATIO).map(
      (q): Pt => [q[0]!, q[1]!]
    );
  };

  useDrawingEngine({
    map,
    active,
    visible: active,
    kind: "line",
    phase: effectivePhase,
    points,
    planetKm,
    onChange: commitPoints,
    onFinish: (finished) => {
      if (finished.length < 2) return;
      setStored((prev) => {
        const cur = prev.mode === mode ? prev : freshSession(mode);
        return { ...cur, phase: "editing" };
      });
    },
    onStepBack: () => {
      if (effectivePhase === "editing") {
        setStored((prev) => ({
          ...(prev.mode === mode ? prev : freshSession(mode)),
          phase: "drawing",
        }));
      } else {
        setStored(freshSession(mode));
        onChange([]);
      }
    },
    onApply: () => {
      if (points.length >= 2 && !crossesSeam(points)) {
        onApply?.();
      }
    },
    onUndo: undo,
    snap,
    trace,
    passWhenEmpty: true,
  });

  return {
    phase: effectivePhase,
    undoLinePoint: undo,
  };
}
