import type { Map as MapLibreMap } from "maplibre-gl";
import type { useMapEditorOverlayState } from "../hooks/useMapEditorOverlayState";

export type MapEditorOverlayStateReturnType = ReturnType<typeof useMapEditorOverlayState>;

export interface MapEditorContextType {
  /** Core state object returned by useMapEditorOverlayState hook */
  state: MapEditorOverlayStateReturnType;
  /** Reference to the MapLibre Map instance */
  map: MapLibreMap | null;
  /** Set MapLibre Map instance */
  setMap: (map: MapLibreMap | null) => void;
}

export interface MapEditorPlugin {
  id: string;
  name: string;
  /** Custom coordinate snapping function */
  snapPoint?: (coords: [number, number], context: MapEditorContextType) => [number, number];
}
