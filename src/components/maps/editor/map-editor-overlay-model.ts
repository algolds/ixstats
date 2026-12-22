/** The editor overlay's props and pure pieces: its save status, titles, breadcrumbs and presence. */
import type { ReactNode, RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { MapLayerData, SelectedCountry } from "~/components/maps/core/IxWorldMap";
import type { MapContextHere } from "~/components/maps/core/MapContextMenu";
import type { MapLayerType, ProjectionMode } from "~/lib/maps/map-config";
import { featureIdToDisplayName } from "~/lib/maps/map-utils";
import type { MapEditorOverlayReturnState } from "./hooks/useMapEditorOverlayState";
import type { SaveStatus } from "./shell/EditorTopBar";

export interface MapEditorOverlayProps {
  countryId?: string;
  mapLayers?: MapLayerData[];
  onExit: () => void;
  isWorldMode?: boolean;
  historicalYear?: number | null;
  mapInstance?: MapLibreMap | null;
  projectionMode?: ProjectionMode;
  onProjectionChange?: (mode: ProjectionMode) => void;
  hasTerrain?: boolean;
  /** Shared parent map country-click sink registered while the world editor reuses the viewer map. */
  worldCountryClickRef?: RefObject<((country: SelectedCountry | null) => void) | null>;
  /** The shared map's right-click menu: the editor's items for the place clicked, registered while open. */
  worldContextItemsRef?: RefObject<((here: MapContextHere) => ReactNode) | null>;
  /** Shared parent MapContainer layer visibility (so Outline Layers toggles update the reused map). */
  sharedVisibleLayers?: Set<MapLayerType>;
  onToggleSharedLayer?: (layer: MapLayerType) => void;
  /** Publishes the editor's active nation selection & interaction mode back to the shared MapContainer. */
  onWorldEditorUiChange?: (next: {
    selectedCountryId: string | null;
    interactionMode: "select" | "drawing";
  }) => void;
}

export function saveStatusOf(
  editor: MapEditorOverlayReturnState["editor"],
  lastSavedAt: number | null
): SaveStatus {
  if (editor.mutationError) return "error";
  if (editor.isMutating) return "saving";
  return lastSavedAt ? "saved" : "idle";
}

export function countryTitle(state: MapEditorOverlayReturnState, countryId: string | undefined) {
  return (
    state.countryInfo?.name ||
    state.editor.countryGeo?.country?.name ||
    state.editor.countryGeo?.displayName ||
    (countryId ? featureIdToDisplayName(countryId) : "Map editor")
  );
}

/** The nation the co-editors see this editor on: the one picked on the map, else the one open. */
export function presenceNation(state: MapEditorOverlayReturnState, countryId: string | undefined) {
  const picked = state.mapSelectedCountry;
  if (picked) {
    return {
      featureId: picked.featureId,
      countryId: picked.countryId ?? state.activeCountryId ?? null,
      name: state.selectedCountryName || picked.displayName,
    };
  }
  const open = state.activeCountryId;
  return open ? { featureId: open, countryId: open, name: countryTitle(state, countryId) } : null;
}

export const DISCARD_SHAPE = {
  title: "Discard the unsaved shape changes?",
  description: "Save them first to keep them.",
  confirmLabel: "Discard",
  destructive: true,
} as const;

/** The top bar's title and the crumbs before it: the realm, then the nation a selected feature is in. */
export function overlayHeading(at: {
  featureName: string | undefined;
  nationName: string | null;
  realmName: string;
  countryName: string;
  isWorldMode: boolean;
  onLeaveNation: () => void;
  onLeaveFeature: () => void;
}) {
  const { featureName, nationName, realmName, countryName, isWorldMode } = at;
  const crumbs = [
    ...(isWorldMode && nationName ? [{ label: realmName, onClick: at.onLeaveNation }] : []),
    ...(featureName && (nationName || !isWorldMode)
      ? [{ label: nationName ?? countryName, onClick: at.onLeaveFeature }]
      : []),
  ];
  const title = featureName ?? (isWorldMode ? (nationName ?? realmName) : countryName);
  return { title, crumbs };
}
