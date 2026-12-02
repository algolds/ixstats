"use client";

import { useEffect, useRef } from "react";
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

function clampBounds(bounds: [number, number, number, number]): [number, number, number, number] | null {
  const [rawW, rawS, rawE, rawN] = bounds;
  if (![rawW, rawS, rawE, rawN].every(Number.isFinite)) return null;
  const w = Math.max(-180, Math.min(180, rawW));
  const e = Math.max(-180, Math.min(180, rawE));
  const s = Math.max(-85, Math.min(85, rawS));
  const n = Math.max(-85, Math.min(85, rawN));
  if (w >= e || s >= n) return null;
  return [w, s, e, n];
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
 * splitting live opacity/bounds updates from layer teardown so sliders never flicker.
 */
export function useTraceImageOverlay(
  map: MapLibreMap | null | undefined,
  trace: TraceImageState | null
) {
  const traceRef = useRef(trace);
  traceRef.current = trace;

  const isVisible = Boolean(trace && trace.visible);
  const traceUrl = trace?.url ?? null;

  // Effect 1: layer lifecycle (mount/unmount + style reloads)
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

    if (!isVisible || !traceUrl) {
      cleanup();
      return;
    }

    const mount = () => {
      const cur = traceRef.current;
      if (!cur || !cur.visible || !map.isStyleLoaded()) return;
      const valid = clampBounds(cur.bounds);
      if (!valid) return;
      const coordinates = boundsToImageCorners(valid);
      if (!map.getSource(TRACE_SOURCE)) {
        map.addSource(TRACE_SOURCE, { type: "image", url: cur.url, coordinates });
      }
      if (!map.getLayer(TRACE_LAYER)) {
        map.addLayer({
          id: TRACE_LAYER,
          type: "raster",
          source: TRACE_SOURCE,
          paint: { "raster-opacity": cur.opacity, "raster-fade-duration": 0 },
        });
      }
    };

    mount();
    map.on("styledata", mount);
    return () => {
      map.off("styledata", mount);
      cleanup();
    };
  }, [map, isVisible, traceUrl]);

  // Effect 2: live bounds & opacity updates without tearing down the raster layer
  useEffect(() => {
    if (!map || !trace || !trace.visible || !map.isStyleLoaded()) return;
    const valid = clampBounds(trace.bounds);
    if (!valid) return;
    try {
      const existing = map.getSource(TRACE_SOURCE) as ImageSource | undefined;
      existing?.updateImage({ url: trace.url, coordinates: boundsToImageCorners(valid) });
      if (map.getLayer(TRACE_LAYER)) {
        map.setPaintProperty(TRACE_LAYER, "raster-opacity", trace.opacity);
      }
    } catch {
      // Ignore while style reloads
    }
  }, [map, trace]);
}
