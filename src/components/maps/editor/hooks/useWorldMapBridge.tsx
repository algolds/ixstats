import { useEffect, useEffectEvent } from "react";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import type { MapContextHere } from "~/components/maps/core/MapContextMenu";
import type { useRealmMapDisplay } from "~/components/maps/core/hooks/useRealmMapDisplay";
import type { useEditorBuilding } from "../building/EditorBuildingHost";
import type { InspectorFocus } from "../inspector/InspectorPanel";
import type { MapEditorOverlayProps } from "../map-editor-overlay-model";
import type { MapEditorOverlayReturnState } from "./useMapEditorOverlayState";
import { WorldContextItems, type NationAction } from "../WorldContextItems";

interface UseWorldMapBridgeProps extends Pick<
  MapEditorOverlayProps,
  "worldCountryClickRef" | "worldContextItemsRef" | "onWorldEditorUiChange"
> {
  isWorldMode: boolean;
  state: MapEditorOverlayReturnState;
  shownLabel: InspectorFocus | null;
  display: ReturnType<typeof useRealmMapDisplay>;
  building: ReturnType<typeof useEditorBuilding>;
  pickNation: (nation: SelectedCountry) => Promise<boolean>;
  leaveNation: () => Promise<void>;
  nationAction: (country: SelectedCountry, action: NationAction) => Promise<void>;
  focusLabel: (focus: InspectorFocus | null) => void;
}

/** Ties the world editor to the shared map under it: its selection, its nation clicks and its right-click items. */
export function useWorldMapBridge({
  isWorldMode,
  worldCountryClickRef,
  worldContextItemsRef,
  onWorldEditorUiChange,
  state,
  shownLabel,
  display,
  building,
  pickNation,
  leaveNation,
  nationAction,
  focusLabel,
}: UseWorldMapBridgeProps) {
  const { editor, activeEditorMode } = state;
  const mapClickPaused =
    activeEditorMode === "border_edit" ||
    building.isSketching ||
    shownLabel?.kind === "new" ||
    editor.mode !== "view";
  const selectedWorldMapId =
    state.mapSelectedCountry?.countryId || state.mapSelectedCountry?.featureId || null;
  const worldInteractionMode: "select" | "drawing" = mapClickPaused ? "drawing" : "select";
  useEffect(() => {
    if (!isWorldMode || !onWorldEditorUiChange) return;
    onWorldEditorUiChange({
      selectedCountryId: selectedWorldMapId,
      interactionMode: worldInteractionMode,
    });
  }, [isWorldMode, onWorldEditorUiChange, selectedWorldMapId, worldInteractionMode]);

  const forwardWorldCountryClick = useEffectEvent((country: SelectedCountry | null) => {
    if (mapClickPaused) return;
    if (country) void pickNation(country);
    else void leaveNation();
  });

  useEffect(() => {
    if (!worldCountryClickRef) return;
    const forward = (country: SelectedCountry | null) => forwardWorldCountryClick(country);
    worldCountryClickRef.current = forward;
    return () => {
      if (worldCountryClickRef.current === forward) worldCountryClickRef.current = null;
    };
  }, [worldCountryClickRef]);

  // Re-registered every render, like the menu's own area, so the items always see current powers and state
  useEffect(() => {
    if (!worldContextItemsRef) return;
    const items = (here: MapContextHere) =>
      mapClickPaused ? null : (
        <WorldContextItems
          here={here}
          actions={{
            canEdit: !!display?.canEdit,
            canCoastline: Boolean(display?.mapPowers?.map_coastline),
            canDeleteShape: Boolean(display?.mapPowers?.map_delete_shape),
            onSelectNation: (country) => void pickNation(country),
            onNationAction: (country, action) => void nationAction(country, action),
            onSketch: building.startSketch,
            onQuickArea: building.startQuickArea,
            onGenerateHydrology: (center) =>
              focusLabel({ kind: "hydrology", center, n: Date.now() }),
            onRecomputeDrainage: building.recomputeDrainage,
          }}
        />
      );
    worldContextItemsRef.current = items;
    return () => {
      if (worldContextItemsRef.current === items) worldContextItemsRef.current = null;
    };
  });
}
