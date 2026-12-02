"use client";

import { useEffect, useRef } from "react";
import type { FeatureCollection } from "geojson";
import type { FilterSpecification, GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";

const COMPARE_SOURCE = "editor-compare-borders-source";
const COMPARE_LINE = "editor-compare-borders-line";
const CONFLICT_SOURCE = "editor-merge-conflict-source";
const CONFLICT_LIVE = "editor-merge-conflict-live";
const CONFLICT_DRAFT = "editor-merge-conflict-draft";

const EMPTY_FC: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Reads a semantic CSS colour token from the document root for WebGL MapLibre paint properties. */
function cssColor(varName: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return val || fallback;
}

function conflictFilter(side: "live" | "draft", focusedKey: string | null): FilterSpecification {
  const bySide: FilterSpecification = ["==", ["get", "side"], side];
  return focusedKey ? ["all", bySide, ["==", ["get", "conflictKey"], focusedKey]] : bySide;
}

function removeLayerSafe(map: MapLibreMap, id: string) {
  try {
    if (map.getLayer(id)) map.removeLayer(id);
  } catch {
    // Map may already be tearing down
  }
}

function removeSourceSafe(map: MapLibreMap, id: string) {
  try {
    if (map.getSource(id)) map.removeSource(id);
  } catch {
    // Map may already be tearing down
  }
}

interface CompareOverlayOptions {
  map: MapLibreMap | null | undefined;
  /** Comparison borders (checkpoint, past date, or live map) rendered dashed over the current map. */
  compareGeoJSON: FeatureCollection | null;
  /** Merge-conflict features (each carries `side: "live" | "draft"` and `conflictKey`). */
  conflictGeoJSON?: FeatureCollection | null;
  /** Optional focused conflict key to emphasise. */
  focusedConflictKey?: string | null;
}

/**
 * Renders Batch 2 dashed comparison borders and three-way merge conflict overlays onto a MapLibre map,
 * keeping them synced across style reloads and removing them cleanly on unmount or clear.
 */
export function useMapCompareOverlay({
  map,
  compareGeoJSON,
  conflictGeoJSON = null,
  focusedConflictKey = null,
}: CompareOverlayOptions) {
  const focusRef = useRef(focusedConflictKey);

  useEffect(() => {
    focusRef.current = focusedConflictKey;
    if (!map || !map.getLayer(CONFLICT_LIVE) || !map.getLayer(CONFLICT_DRAFT)) return;
    map.setFilter(CONFLICT_LIVE, conflictFilter("live", focusedConflictKey));
    map.setFilter(CONFLICT_DRAFT, conflictFilter("draft", focusedConflictKey));
  }, [map, focusedConflictKey]);

  useEffect(() => {
    if (!map) return;
    // The data objects the sources already hold: styledata fires often and must not re-upload them
    let pushedCompare: FeatureCollection | undefined;
    let pushedConflict: FeatureCollection | undefined;

    const sync = () => {
      // Use a saturated semantic tint/info token (not `--color-accent`, which is a faint 8% hover fill).
      const compareColor = cssColor("--color-info", cssColor("--color-tint", "hsl(210 90% 52%)"));
      const liveColor = cssColor("--color-destructive", "hsl(0 78% 55%)");
      const draftColor = cssColor("--color-success", "hsl(145 65% 42%)");

      const compareData = compareGeoJSON ?? EMPTY_FC;
      const existingCompare = map.getSource(COMPARE_SOURCE) as GeoJSONSource | undefined;
      if (existingCompare) {
        if (pushedCompare !== compareData) existingCompare.setData(compareData);
        pushedCompare = compareData;
      } else if (compareGeoJSON) {
        pushedCompare = compareData;
        map.addSource(COMPARE_SOURCE, { type: "geojson", data: compareData });
        map.addLayer({
          id: COMPARE_LINE,
          type: "line",
          source: COMPARE_SOURCE,
          paint: {
            "line-color": compareColor,
            "line-width": 2.25,
            "line-dasharray": [4, 3],
            "line-opacity": 0.9,
          },
        });
      }

      const conflictData = conflictGeoJSON ?? EMPTY_FC;
      const existingConflict = map.getSource(CONFLICT_SOURCE) as GeoJSONSource | undefined;
      if (existingConflict) {
        if (pushedConflict !== conflictData) existingConflict.setData(conflictData);
        pushedConflict = conflictData;
      } else if (conflictGeoJSON && conflictGeoJSON.features.length > 0) {
        pushedConflict = conflictData;
        map.addSource(CONFLICT_SOURCE, { type: "geojson", data: conflictData });
        map.addLayer({
          id: CONFLICT_LIVE,
          type: "line",
          source: CONFLICT_SOURCE,
          filter: conflictFilter("live", focusRef.current),
          paint: {
            "line-color": liveColor,
            "line-width": 2.5,
            "line-dasharray": [3, 2],
            "line-opacity": 0.95,
          },
        });
        map.addLayer({
          id: CONFLICT_DRAFT,
          type: "line",
          source: CONFLICT_SOURCE,
          filter: conflictFilter("draft", focusRef.current),
          paint: {
            "line-color": draftColor,
            "line-width": 3,
            "line-opacity": 0.95,
          },
        });
      }
    };

    if (map.isStyleLoaded()) sync();
    map.on("styledata", sync);

    return () => {
      map.off("styledata", sync);
      removeLayerSafe(map, COMPARE_LINE);
      removeSourceSafe(map, COMPARE_SOURCE);
      removeLayerSafe(map, CONFLICT_LIVE);
      removeLayerSafe(map, CONFLICT_DRAFT);
      removeSourceSafe(map, CONFLICT_SOURCE);
    };
  }, [map, compareGeoJSON, conflictGeoJSON]);
}
