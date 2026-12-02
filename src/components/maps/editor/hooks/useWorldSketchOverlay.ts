"use client";

import { useEffect } from "react";
import type { Feature, FeatureCollection } from "geojson";
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";

const SKETCH_SOURCE = "editor-world-sketch-source";
const SKETCH_FILL = "editor-world-sketch-fill";
const SKETCH_LINE = "editor-world-sketch-line";
const SKETCH_PTS = "editor-world-sketch-points";

export type SketchKind = "polygon" | "line";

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
  useEffect(() => {
    if (!map || !active) return;

    const handleClick = (e: MapMouseEvent) => {
      const lng = Math.round(e.lngLat.lng * 1e5) / 1e5;
      const lat = Math.round(e.lngLat.lat * 1e5) / 1e5;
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

    if (!active && points.length === 0) {
      cleanup();
      return;
    }

    const sync = () => {
      const data = buildSketchGeoJSON(points, kind);
      const src = map.getSource(SKETCH_SOURCE) as GeoJSONSource | undefined;
      if (src) {
        src.setData(data);
        return;
      }
      map.addSource(SKETCH_SOURCE, { type: "geojson", data });
      map.addLayer({
        id: SKETCH_FILL,
        type: "fill",
        source: SKETCH_SOURCE,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": "#3b82f6", "fill-opacity": 0.2 },
      });
      map.addLayer({
        id: SKETCH_LINE,
        type: "line",
        source: SKETCH_SOURCE,
        filter: ["any", ["==", ["geometry-type"], "Polygon"], ["==", ["geometry-type"], "LineString"]],
        paint: { "line-color": "#2563eb", "line-width": 2.5, "line-dasharray": [3, 2] },
      });
      map.addLayer({
        id: SKETCH_PTS,
        type: "circle",
        source: SKETCH_SOURCE,
        filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 4.5, "circle-color": "#ffffff", "circle-stroke-color": "#2563eb", "circle-stroke-width": 2 },
      });
    };

    if (map.isStyleLoaded()) sync();
    map.on("styledata", sync);
    return () => {
      map.off("styledata", sync);
      cleanup();
    };
  }, [map, active, kind, points]);
}
