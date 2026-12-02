"use client";

import { useEffect } from "react";
import type { ImageSource, Map as MapLibreMap } from "maplibre-gl";

const TRACE_SOURCE = "editor-trace-image-source";
const TRACE_LAYER = "editor-trace-image-layer";

export interface TraceImageState {
  url: string;
  fileName: string;
  /** [west, south, east, north] in degrees */
  bounds: [number, number, number, number];
  /** 0 to 1 */
  opacity: number;
  visible: boolean;
}

/** Converts [west, south, east, north] to MapLibre's 4 corners: top-left, top-right, bottom-right, bottom-left. */
export function boundsToImageCorners(
  bounds: [number, number, number, number]
): [[number, number], [number, number], [number, number], [number, number]] {
  const [w, s, e, n] = bounds;
  return [
    [w, n],
    [e, n],
    [e, s],
    [w, s],
  ];
}

/**
 * Renders a user-uploaded reference image aligned to globe coordinates underneath the map editor's drawing layers,
 * with live opacity and bounds controls for tracing over external maps.
 */
export function useTraceImageOverlay(
  map: MapLibreMap | null | undefined,
  trace: TraceImageState | null
) {
  useEffect(() => {
    if (!map) return;

    const cleanup = () => {
      try {
        if (map.getLayer(TRACE_LAYER)) map.removeLayer(TRACE_LAYER);
        if (map.getSource(TRACE_SOURCE)) map.removeSource(TRACE_SOURCE);
      } catch {
        // Ignore teardown errors
      }
    };

    if (!trace || !trace.visible) {
      cleanup();
      return;
    }

    const sync = () => {
      const coordinates = boundsToImageCorners(trace.bounds);
      const existing = map.getSource(TRACE_SOURCE) as ImageSource | undefined;
      if (existing) {
        existing.updateImage({ url: trace.url, coordinates });
        if (map.getLayer(TRACE_LAYER)) {
          map.setPaintProperty(TRACE_LAYER, "raster-opacity", trace.opacity);
        }
        return;
      }
      map.addSource(TRACE_SOURCE, { type: "image", url: trace.url, coordinates });
      map.addLayer({
        id: TRACE_LAYER,
        type: "raster",
        source: TRACE_SOURCE,
        paint: { "raster-opacity": trace.opacity, "raster-fade-duration": 0 },
      });
    };

    if (map.isStyleLoaded()) sync();
    map.on("styledata", sync);
    return () => {
      map.off("styledata", sync);
      cleanup();
    };
  }, [map, trace]);
}
