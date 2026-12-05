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

function isStyleReady(map: MapLibreMap): boolean {
  return map.isStyleLoaded() || Boolean(map.getStyle());
}

/** Outside the hook: keeps try/catch out of React Compiler hook bodies. */
function removeTraceOverlay(map: MapLibreMap) {
  try {
    if (map.getLayer(TRACE_LAYER)) map.removeLayer(TRACE_LAYER);
    if (map.getSource(TRACE_SOURCE)) map.removeSource(TRACE_SOURCE);
  } catch {
    // Ignore teardown errors
  }
}

/** Mounts or updates the trace image source/layer once the map style is available. */
function ensureTraceOverlay(
  map: MapLibreMap,
  cur: TraceImageState,
  pushedImageRef: { current: string | null }
): boolean {
  if (!isStyleReady(map)) return false;
  const valid = clampBounds(cur.bounds);
  if (!valid) return false;
  try {
    const coordinates = boundsToImageCorners(valid);
    const imageKey = `${cur.url}|${valid.join(",")}`;
    const existing = map.getSource(TRACE_SOURCE) as ImageSource | undefined;
    if (!existing) {
      map.addSource(TRACE_SOURCE, { type: "image", url: cur.url, coordinates });
      pushedImageRef.current = imageKey;
    } else if (pushedImageRef.current !== imageKey) {
      existing.updateImage({ url: cur.url, coordinates });
      pushedImageRef.current = imageKey;
    }
    if (!map.getLayer(TRACE_LAYER)) {
      const beforeId = map.getStyle()?.layers?.find((l) => l.id.startsWith("editor-"))?.id;
      map.addLayer(
        {
          id: TRACE_LAYER,
          type: "raster",
          source: TRACE_SOURCE,
          paint: { "raster-opacity": cur.opacity, "raster-fade-duration": 0 },
        },
        beforeId
      );
    }
    return true;
  } catch {
    return false;
  }
}

function updateTraceOpacity(map: MapLibreMap, opacity: number) {
  if (!isStyleReady(map)) return;
  try {
    if (map.getLayer(TRACE_LAYER)) map.setPaintProperty(TRACE_LAYER, "raster-opacity", opacity);
  } catch {
    // Ignore while style reloads
  }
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
  // What the image source last downloaded: url and corners, so opacity ticks never re-fetch the image
  const pushedImageRef = useRef<string | null>(null);

  useEffect(() => {
    traceRef.current = trace;
  }, [trace]);

  const isVisible = Boolean(trace && trace.visible);
  const traceUrl = trace?.url ?? null;
  const boundsKey = trace ? trace.bounds.join(",") : null;
  const opacity = trace?.opacity;

  // Effect 1: layer lifecycle (mount/unmount + style reloads)
  useEffect(() => {
    if (!map) return;

    const cleanup = () => {
      pushedImageRef.current = null;
      removeTraceOverlay(map);
    };

    if (!isVisible || !traceUrl) {
      cleanup();
      return;
    }

    const mount = () => {
      const cur = traceRef.current;
      if (!cur || !cur.visible) return;
      ensureTraceOverlay(map, cur, pushedImageRef);
    };

    const mounted = (() => {
      const cur = traceRef.current;
      return cur && cur.visible ? ensureTraceOverlay(map, cur, pushedImageRef) : false;
    })();
    map.on("style.load", mount);
    if (!mounted) map.once("idle", mount);
    return () => {
      map.off("style.load", mount);
      map.off("idle", mount);
      cleanup();
    };
  }, [map, isVisible, traceUrl]);

  // Effect 2: new url or bounds re-point (or mount after fixing inverted bounds) the image source
  useEffect(() => {
    const cur = traceRef.current;
    if (!map || !cur || !cur.visible) return;
    ensureTraceOverlay(map, cur, pushedImageRef);
  }, [map, isVisible, traceUrl, boundsKey]);

  // Effect 3: opacity is a paint property only
  useEffect(() => {
    if (!map || !isVisible || opacity === undefined) return;
    updateTraceOpacity(map, opacity);
  }, [map, isVisible, opacity]);
}
