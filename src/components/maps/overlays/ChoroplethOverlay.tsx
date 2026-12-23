"use client";

/** Colours the political fill layer by a per-country metric; restores the original colours when hidden. */

import { useEffect, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { COLOR_SCALES, type ColorScale } from "~/lib/maps/choropleth-scales";
import type { OverlayRow } from "~/lib/maps/overlay-types";
import {
  POLITICAL_LAYER_ID,
  colorPoliticalFill,
  interpolateColor,
  restorePoliticalFill,
} from "./political-fill";

interface ChoroplethOverlayProps {
  map: MapLibreMap | null;
  rows: OverlayRow[];
  visible: boolean;
  layerId: string; // unique key to avoid conflicts between wealth/population
  colorScale?: ColorScale;
  metadata?: { minVal: number; maxVal: number };
}

export function ChoroplethOverlay({
  map,
  rows,
  visible,
  colorScale = "neutral",
}: ChoroplethOverlayProps) {
  const activeRef = useRef(false);

  useEffect(() => {
    if (!map || !map.getLayer(POLITICAL_LAYER_ID)) return;

    if (!visible) {
      if (activeRef.current) {
        restorePoliticalFill(map);
        activeRef.current = false;
      }
      return;
    }

    const stops = COLOR_SCALES[colorScale];
    const colors = rows.map(({ countryId, value }): [string, string] => [
      countryId,
      interpolateColor(value, stops),
    ]);
    if (colorPoliticalFill(map, colors)) activeRef.current = true;
  }, [map, rows, visible, colorScale]);

  // Restore on unmount
  useEffect(() => {
    return () => {
      if (!map || !activeRef.current) return;
      try {
        restorePoliticalFill(map);
      } catch {
        /* map may be destroyed */
      }
      activeRef.current = false;
    };
  }, [map]);

  return null;
}
