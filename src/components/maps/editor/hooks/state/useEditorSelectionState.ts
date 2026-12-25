"use client";

import { useState, useCallback } from "react";
import type { FeatureCollection } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { confirmEditorAction } from "~/components/maps/editor/components/EditorConfirmDialog";
import type {
  EditorFeature,
  MapEditorInstance,
  EditorContextMenuData,
} from "~/components/maps/editor/types/editor-state";
import type { EditorMapRef } from "~/components/maps/editor/EditorMap";
import { frameBox } from "~/lib/maps/editor/frame-box";
import { routeVertices } from "~/components/maps/editor/utils/map-helpers";

interface UseEditorSelectionStateProps {
  editor: MapEditorInstance;
  mapRef: React.RefObject<EditorMapRef | null>;
  editorMap?: MapLibreMap | null;
  transportRouteData?: FeatureCollection | null;
}

/** Frames a route: tiny routes fly in, others fit their bounds. */
function frameRoute(
  mapRef: UseEditorSelectionStateProps["mapRef"],
  coords: [number, number][],
  editorMap?: MapLibreMap | null
) {
  const box = frameBox([{ type: "LineString", coordinates: coords }]);
  if (!box) return;
  const [minLng, minLat, maxLng, maxLat] = box;

  const map = editorMap ?? mapRef.current?.getMap();
  if (!map) {
    mapRef.current?.flyTo((minLng + maxLng) / 2, (minLat + maxLat) / 2, 9);
  } else if (Math.abs(maxLng - minLng) < 0.001 && Math.abs(maxLat - minLat) < 0.001) {
    map.flyTo({ center: [minLng, minLat], zoom: 11, duration: 1000 });
  } else {
    map.fitBounds(
      [
        [minLng, minLat],
        [maxLng, maxLat],
      ],
      { padding: 80, duration: 1000, maxZoom: 13 }
    );
  }
}

export function useEditorSelectionState({
  editor,
  mapRef,
  editorMap,
  transportRouteData,
}: UseEditorSelectionStateProps) {
  const [contextMenu, setContextMenu] = useState<EditorContextMenuData | null>(null);

  const [selectedRouteId, setSelectedRouteIdState] = useState<string | null>(null);

  const setSelectedRouteId = useCallback(
    (routeId: string | null) => {
      setSelectedRouteIdState(routeId);
      if (!routeId) {
        if (editor.selectedFeature?.type === "route") {
          editor.setSelectedFeature(null);
        }
        if (editor.mode === "edit-route") {
          editor.cancelRouteEdit();
        }
        return;
      }

      const routeFeature = transportRouteData?.features?.find(
        (f) => String(f.properties?.id) === routeId
      );
      if (!routeFeature?.geometry) return;

      const props = (routeFeature.properties ?? {}) as Record<string, unknown>;
      const routeName = String(props.name || "Route");
      editor.setSelectedFeature({
        id: routeId,
        type: "route",
        name: routeName,
        geometry: routeFeature.geometry,
        properties: {
          ...props,
          id: routeId,
          name: routeName,
          routeType: String(props.routeType || "road"),
        },
      });

      const coords = routeVertices(routeFeature.geometry);
      if (coords.length > 0) {
        // Start route node editing right away so vertex pins and midpoint handles appear.
        editor.startRouteEdit(routeId, coords);
        frameRoute(mapRef, coords, editorMap);
      }
    },
    [editor, mapRef, editorMap, transportRouteData]
  );

  const handleRouteClick = useCallback(
    (routeId: string) => {
      setSelectedRouteId(routeId);
    },
    [setSelectedRouteId]
  );

  /** Frames a feature: points fly in, shapes fit their bounding box. */
  const zoomToFeature = useCallback(
    (feature: EditorFeature) => {
      const ref = mapRef.current;
      const map = editorMap ?? ref?.getMap();
      if (!ref && !map) return;
      if (feature.coordinates) {
        const nextZoom = Math.max(map?.getZoom() ?? 0, 8);
        if (ref) ref.flyTo(feature.coordinates[0], feature.coordinates[1], nextZoom);
        else
          map?.flyTo({
            center: [feature.coordinates[0], feature.coordinates[1]],
            zoom: nextZoom,
            duration: 700,
          });
        return;
      }
      const box = feature.geometry && frameBox([feature.geometry]);
      if (!box) return;
      const [minLng, minLat, maxLng, maxLat] = box;
      if (map) {
        map.fitBounds(
          [
            [minLng, minLat],
            [maxLng, maxLat],
          ],
          { padding: 80, duration: 700, maxZoom: 11 }
        );
      } else {
        ref?.flyTo((minLng + maxLng) / 2, (minLat + maxLat) / 2, 7);
      }
    },
    [mapRef, editorMap]
  );

  const handleSelectFeature = useCallback(
    (feature: EditorFeature | null) => {
      if (feature?.type === "route") {
        setSelectedRouteId(feature.id);
        return;
      }
      setSelectedRouteIdState(null);
      editor.setSelectedFeature(feature);
      if (!feature) {
        editor.resetForm();
        return;
      }
      editor.startEditing(feature);
      zoomToFeature(feature);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, zoomToFeature]
  );

  const handleDeleteFeature = useCallback(
    async (feature: EditorFeature) => {
      const ok = await confirmEditorAction({
        title: `Delete "${feature.name}"?`,
        description: "You can bring it back with Undo (Ctrl+Z) while the editor is open.",
        confirmLabel: "Delete",
        destructive: true,
      });
      if (ok) await editor.handleDeleteFeature(feature);
    },
    [editor]
  );

  return {
    contextMenu,
    setContextMenu,
    selectedRouteId,
    setSelectedRouteId,
    handleRouteClick,
    zoomToFeature,
    handleSelectFeature,
    handleDeleteFeature,
  };
}
