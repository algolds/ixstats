import { useEffect } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { EditorFeature } from "~/hooks/useMapEditor";

type MapFilter = Parameters<MapLibreMap["setFilter"]>[1];

/** Outlines the selected region and haloes the multi-selected features. */
export function useSelectionHighlight(
  mapRef: { readonly current: MapLibreMap | null },
  isLoaded: boolean,
  selectedFeature: EditorFeature | null,
  selectedIds: Set<string> | undefined
) {
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) return;

    const setFilter = (layerId: string, filter: MapFilter) => {
      if (map.getLayer(layerId)) map.setFilter(layerId, filter);
    };
    const selectedSet = new Set<string>(selectedIds ?? []);
    if (selectedFeature?.geometry) selectedSet.add(selectedFeature.id);
    const selectedSubdivisions = (
      selectedSet.size > 0
        ? ["in", ["get", "id"], ["literal", [...selectedSet]]]
        : ["==", ["get", "id"], ""]
    ) as MapFilter;
    const multiPoints = (
      selectedIds?.size
        ? ["in", ["get", "id"], ["literal", [...selectedIds]]]
        : ["==", ["get", "id"], ""]
    ) as MapFilter;

    setFilter("editor-subdivisions-selected", selectedSubdivisions);
    setFilter("editor-points-selected", multiPoints);
  }, [mapRef, isLoaded, selectedFeature, selectedIds]);
}
