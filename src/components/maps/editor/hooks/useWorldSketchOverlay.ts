"use client";

import { useEffect, useRef } from "react";
import type { Feature, FeatureCollection } from "geojson";
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";

const SKETCH_SOURCE = "editor-world-sketch-source";
const SKETCH_FILL = "editor-world-sketch-fill";
const SKETCH_LINE = "editor-world-sketch-line";
const SKETCH_PTS = "editor-world-sketch-points";

export type SketchKind = "polygon" | "line";

function cssToken(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function buildSketchGeoJSON(points: ReadonlyArray<[number, number]>, kind: SketchKind): FeatureCollection {
  const features: Feature[] = points.map((coord, i) => ({
    type: "Feature",
    properties: { index: i },
    geometry: { type: "Point", coordinates: coord },
  }));

  if (kind === "line" && points.length >= 2) {
    features.push({
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: [...points] },
    });
  } else if (kind === "polygon" && points.length >= 2) {
    const ring = points.length >= 3 ? [...points, points[0]!] : [...points];
    features.push({
      type: "Feature",
      properties: {},
      geometry:
        points.length >= 3
          ? { type: "Polygon", coordinates: [ring] }
          : { type: "LineString", coordinates: ring },
    });
  }

  return { type: "FeatureCollection", features };
}

/**
 * Interactive click-to-draw polygon or line overlay on MapLibre for Batch 3 world-building tools
 * (draw nation, edit coastline, generate terrain area, draw realm river/lake/route).
 */
export function useWorldSketchOverlay(
  map: MapLibreMap | null | undefined,
  active: boolean,
  kind: SketchKind,
  points: ReadonlyArray<[number, number]>,
  onAddPoint: (coord: [number, number]) => void
) {
  const dataRef = useRef<FeatureCollection>(buildSketchGeoJSON(points, kind));
  // Declared before the effects that read it, so it is current by the time they run
  useEffect(() => {
    dataRef.current = buildSketchGeoJSON(points, kind);
  }, [points, kind]);
  const shouldShow = active || points.length > 0;

  useEffect(() => {
    if (!map || !active) return;

    const handleClick = (e: MapMouseEvent) => {
      const wrapped = typeof e.lngLat.wrap === "function" ? e.lngLat.wrap() : e.lngLat;
      const lng = Math.round(wrapped.lng * 1e5) / 1e5;
      const lat = Math.round(wrapped.lat * 1e5) / 1e5;
      onAddPoint([lng, lat]);
    };

    const prevCursor = map.getCanvas().style.cursor;
    map.getCanvas().style.cursor = "crosshair";
    map.on("click", handleClick);

    return () => {
      map.off("click", handleClick);
      map.getCanvas().style.cursor = prevCursor;
    };
  }, [map, active, onAddPoint]);

  // Effect 1: mount/unmount layers only when visibility toggles or style reloads
  useEffect(() => {
    if (!map) return;

    const cleanup = () => {
      try {
        if (map.getLayer(SKETCH_PTS)) map.removeLayer(SKETCH_PTS);
        if (map.getLayer(SKETCH_LINE)) map.removeLayer(SKETCH_LINE);
        if (map.getLayer(SKETCH_FILL)) map.removeLayer(SKETCH_FILL);
        if (map.getSource(SKETCH_SOURCE)) map.removeSource(SKETCH_SOURCE);
      } catch {
        // Ignore teardown errors
      }
    };

    if (!shouldShow) {
      cleanup();
      return;
    }

    const mount = () => {
      if (!map.isStyleLoaded()) return;
      const tint = cssToken("--color-tint", "hsl(217 91% 60%)");
      const surface = cssToken("--color-surface", "#ffffff");
      if (!map.getSource(SKETCH_SOURCE)) {
        map.addSource(SKETCH_SOURCE, { type: "geojson", data: dataRef.current });
      }
      if (!map.getLayer(SKETCH_FILL)) {
        map.addLayer({
          id: SKETCH_FILL,
          type: "fill",
          source: SKETCH_SOURCE,
          filter: ["==", ["geometry-type"], "Polygon"],
          paint: { "fill-color": tint, "fill-opacity": 0.2 },
        });
      }
      if (!map.getLayer(SKETCH_LINE)) {
        map.addLayer({
          id: SKETCH_LINE,
          type: "line",
          source: SKETCH_SOURCE,
          filter: ["any", ["==", ["geometry-type"], "Polygon"], ["==", ["geometry-type"], "LineString"]],
          paint: { "line-color": tint, "line-width": 2.5, "line-dasharray": [3, 2] },
        });
      }
      if (!map.getLayer(SKETCH_PTS)) {
        map.addLayer({
          id: SKETCH_PTS,
          type: "circle",
          source: SKETCH_SOURCE,
          filter: ["==", ["geometry-type"], "Point"],
          paint: {
            "circle-radius": 4.5,
            "circle-color": surface,
            "circle-stroke-color": tint,
            "circle-stroke-width": 2,
          },
        });
      }
    };

    mount();
    map.on("styledata", mount);
    return () => {
      map.off("styledata", mount);
      cleanup();
    };
  }, [map, shouldShow]);

  // Effect 2: push vertex updates to existing GeoJSON source without removing layers
  useEffect(() => {
    if (!map || !shouldShow || !map.isStyleLoaded()) return;
    try {
      const src = map.getSource(SKETCH_SOURCE) as GeoJSONSource | undefined;
      if (src) src.setData(dataRef.current);
    } catch {
      // Ignore while style reloads
    }
  }, [map, shouldShow, kind, points]);
}
