"use client";

import { useState } from "react";
import { SegmentedControl } from "~/components/ui/segmented-control";
import {
  useRealmMapDisplay,
  useRealmRelief,
} from "~/components/maps/core/hooks/useRealmMapDisplay";
import { RELIEF_LAYER_ID } from "~/lib/maps/raster-tiles";
import { LayerPanel } from "../LayerPanel";
import { HistoryPanel } from "../components/HistoryPanel";
import { useFeatureActionHandlers } from "../components/useFeatureActionHandlers";
import { buildLayers, isMapSwitchedLayer } from "../utils/layer-rows";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import type { LayerStateRecord } from "../types/editor-state";

type OutlineView = "map" | "history";

const VIEWS = [
  { value: "map", label: "Map" },
  { value: "history", label: "History" },
] as const;

/** The left panel: what is on the map, and the History of edits. */
export function OutlinePanel({ state }: { state: MapEditorOverlayReturnState }) {
  const [view, setView] = useState<OutlineView>("map");
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-separator border-b p-2">
        <SegmentedControl
          aria-label="Outline view"
          size="sm"
          fullWidth
          asTabs
          options={VIEWS}
          value={view}
          onValueChange={setView}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {view === "map" ? (
          <MapContents state={state} />
        ) : (
          <HistoryPanel
            history={state.editor.history}
            jumpToHistoryPosition={state.editor.jumpToHistoryPosition}
            isMutating={state.editor.isMutating}
          />
        )}
      </div>
    </div>
  );
}

function MapContents({ state }: { state: MapEditorOverlayReturnState }) {
  const { editor, layerStates, setLayerStates, editorVisibleLayers, toggleEditorLayer } = state;
  const relief = useRealmRelief(useRealmMapDisplay());
  const handlers = useFeatureActionHandlers(state);
  const updateLayer = (
    id: string,
    patch: (layer: LayerStateRecord | undefined) => Partial<LayerStateRecord>
  ) => setLayerStates((prev) => ({ ...prev, [id]: { ...prev[id]!, ...patch(prev[id]) } }));

  return (
    <LayerPanel
      layers={buildLayers(layerStates, editorVisibleLayers, relief)}
      onToggleVisibility={(id) => {
        if (id === "climate") toggleEditorLayer("climate");
        else if (id === RELIEF_LAYER_ID) relief.toggle();
        else updateLayer(id, (layer) => ({ visible: !(layer?.visible ?? true) }));
      }}
      onToggleLock={(id) => {
        if (!isMapSwitchedLayer(id)) updateLayer(id, (layer) => ({ locked: !(layer?.locked ?? false) }));
      }}
      onOpacityChange={(id, opacity) => updateLayer(id, () => ({ opacity }))}
      featureCounts={state.featureCounts}
      features={editor.allFeatures}
      selectedFeature={editor.selectedFeature}
      onSelectFeature={handlers.onSelectFeature}
      onEditFeature={handlers.onEditFeature}
      onDeleteFeature={handlers.onDeleteFeature}
      selectedIds={editor.selectedIds}
      onToggleSelect={editor.toggleSelectId}
      onSelectIds={(ids) => editor.setSelectedIds(new Set(ids))}
      guides={editor.guides}
      onClearGuides={() => editor.setGuides([])}
      showGuides={state.showGuides}
      onToggleGuidesVisibility={state.setShowGuides}
      onDeleteGuide={(id: string) => editor.setGuides((prev) => prev.filter((g) => g.id !== id))}
    />
  );
}
