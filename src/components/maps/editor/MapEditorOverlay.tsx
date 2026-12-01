"use client";

import React, { useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BorderEditorToolOptions } from "~/components/maps/editor/toolbars/options/BorderEditorToolOptions";
import type { EditorMapRef } from "~/components/maps/editor/EditorMap";
import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import { useRealmMapDisplay } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { TOOL_SLOTS } from "~/lib/maps/editor/tool-slots";
import { wantsRealmLabelsEditor } from "~/lib/maps/realm-labels";
import { featureIdToDisplayName } from "~/lib/maps/map-utils";
import { useIsMobile } from "~/hooks/useIsMobile";
import { EditorCanvas } from "./components/EditorCanvas";
import { ConnectedToolOptionsBar } from "./components/ConnectedToolOptionsBar";
import { MapEditorAuxiliaryOverlays } from "./components/MapEditorAuxiliaryOverlays";
import { PropertiesPanelContent } from "./components/PropertiesPanelContent";
import { RealmLabelsDialog } from "./components/RealmLabelsDialog";
import { CursorTerrainProbe } from "./components/CursorTerrainProbe";
import { EditorConfirmHost, confirmEditorAction } from "./components/EditorConfirmDialog";
import { useGeoJsonTransfer } from "./components/useGeoJsonTransfer";
import {
  useMapEditorOverlayState,
  type MapEditorOverlayReturnState,
} from "./hooks/useMapEditorOverlayState";
import { useEditorKeyboardShortcuts } from "./hooks/useEditorKeyboardShortcuts";
import { useBorderEditorLayers } from "./hooks/useBorderEditorLayers";
import { MapEditorPluginProvider } from "./plugins/context";
import { EditorLoadingScreen, EditorErrorBoundary } from "./utils/editor-overlay-helpers";
import { EditorShell } from "./shell/EditorShell";
import { EditorTopBar, type SaveStatus } from "./shell/EditorTopBar";
import { ToolRail } from "./shell/ToolRail";
import { FloatingDock } from "./shell/FloatingDock";
import { ToolVariantControl } from "./shell/ToolOptionsDock";
import { EditorMoreMenu } from "./shell/EditorMoreMenu";
import { useToolRail } from "./shell/useToolRail";
import { useEditorMenuActions } from "./shell/useEditorMenuActions";
import { OutlinePanel } from "./outline/OutlinePanel";
import { SearchField } from "~/components/ui/search-field";
import { featureSections, splitNations } from "~/lib/maps/editor/outline-model";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";

interface MapEditorOverlayProps {
  countryId?: string;
  mapLayers?: MapLayerData[];
  onExit: () => void;
  isWorldMode?: boolean;
  historicalYear?: number | null;
  mapInstance?: import("maplibre-gl").Map | null;
}

function saveStatusOf(editor: MapEditorOverlayReturnState["editor"]): SaveStatus {
  if (editor.mutationError) return "error";
  if (editor.isMutating) return "saving";
  return editor.lastSavedAt ? "saved" : "idle";
}

function countryTitle(state: MapEditorOverlayReturnState, countryId: string | undefined) {
  return (
    state.countryInfo?.name ||
    state.editor.countryGeo?.country?.name ||
    state.editor.countryGeo?.displayName ||
    (countryId ? featureIdToDisplayName(countryId) : "Map editor")
  );
}

const DISCARD_SHAPE = {
  title: "Discard the unsaved shape changes?",
  description: "Save them first to keep them.",
  confirmLabel: "Discard",
  destructive: true,
} as const;

export default function MapEditorOverlay({
  countryId,
  onExit,
  isWorldMode = false,
  historicalYear,
  mapInstance: initialMapInstance,
}: MapEditorOverlayProps) {
  const mapRef = useRef<EditorMapRef>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();
  const display = useRealmMapDisplay();
  const [brushRadius, setBrushRadius] = useState(20);
  const [brushTargetId, setBrushTargetId] = useState<string | null>(null);
  const searchParams = useSearchParams();
  // Opened straight from the admin panel's link (`/maps?…&editor=labels`)
  const [labelsOpen, setLabelsOpen] = useState(() => wantsRealmLabelsEditor(searchParams));
  // Shared world-map instance: stays mounted across shape editing so the border editor attaches to it.
  const [sharedWorldMap, setSharedWorldMap] = useState<import("maplibre-gl").Map | null>(
    () => initialMapInstance ?? null
  );
  const [search, setSearch] = useState("");

  const state = useMapEditorOverlayState({ countryId, onExit, isWorldMode, mapRef });
  const { editor, borderState, borderActions, activeEditorMode } = state;
  const rail = useToolRail(state, isMobile);
  const { importGeoJSON } = useGeoJsonTransfer(editor, state.countryInfo?.name);
  const menu = useEditorMenuActions(state, mapRef, {
    onImportGeoJSON: () => importInputRef.current?.click(),
    onShowShortcuts: () => state.setShowShortcuts(true),
    onOpenLabels: () => setLabelsOpen(true),
  });
  const labelsRealm = display?.canEdit && !display.isIxnay ? display.realmSlug : null;

  const leaveShape = async () => {
    if (borderState.isDirty && !(await confirmEditorAction(DISCARD_SHAPE))) return;
    state.handleExitBorderEdit();
  };

  const flyTo = (lng: number, lat: number) => mapRef.current?.flyTo(lng, lat, 5);

  /** Drills into a nation (outline row, search); an unsaved shape draft is asked about first. */
  const selectNation = async (nation: SelectedCountry) => {
    if (activeEditorMode === "border_edit") {
      if (borderState.isDirty && !(await confirmEditorAction(DISCARD_SHAPE))) return;
      state.handleExitBorderEdit();
    }
    state.handleMapSelect(nation);
    flyTo(nation.centroidLng, nation.centroidLat);
  };

  /** Enter in the search field: jump to the first nation (realm level) or feature (in a nation) that matches. */
  const jumpToFirstMatch = () => {
    if (isWorldMode && !state.activeCountryId) {
      const { claimed, unclaimed } = splitNations(state.featureList ?? [], search);
      const nation = claimed[0] ?? unclaimed[0];
      if (nation) void selectNation(nation);
      return;
    }
    const feature = featureSections(editor.allFeatures, search)[0]?.items[0];
    if (feature) state.handleSelectFeature(feature);
  };

  useEditorKeyboardShortcuts({
    ...state,
    selectSlot: rail.selectSlot,
    leaveShape: () => void leaveShape(),
  });

  // Attach border-editing layers/handlers to the shared world map when active.
  useBorderEditorLayers({
    map: sharedWorldMap,
    isActive: isWorldMode && activeEditorMode === "border_edit",
    geometry: borderState.geometry,
    neighborGeometries: borderState.neighborGeometries,
    mode: borderState.mode,
    splitLine: borderState.splitLine,
    mergeTargets: borderState.mergeTargets,
    selectedVertex: borderState.selectedVertex,
    onMapClick: borderActions.handleMapClick,
    onVertexDrag: borderActions.handleVertexDrag,
    onDragEnd: borderActions.commitDrag,
    brushRadius,
    brushTargetId,
    onBrushStroke: borderActions.applyBrushTransfer,
    traceStart: borderState.traceStart,
    onToggleMergeTarget: borderActions.toggleMergeTarget,
  });

  const showLoadingScreen = !state.countryInfo && !isWorldMode;
  const reusesParentMap = isWorldMode && !!initialMapInstance;
  const { actions, position } = editor.history;
  const hasVariants = (TOOL_SLOTS.find((s) => s.id === rail.active)?.variants.length ?? 0) > 1;

  const topBar = (
    <>
      <EditorTopBar
        title={isWorldMode ? (display?.realmName ?? "World map") : countryTitle(state, countryId)}
        onDone={state.handleRequestExit}
        history={{
          canUndo: editor.historyCanUndo,
          canRedo: editor.historyCanRedo,
          undoLabel: actions[position]?.description,
          redoLabel: actions[position + 1]?.description,
          onUndo: () => void editor.undo(),
          onRedo: () => void editor.redo(),
          busy: editor.isMutating,
        }}
        status={saveStatusOf(editor)}
        error={editor.mutationError}
        onDismissError={() => editor.setMutationError(null)}
        search={
          <SearchField
            size="sm"
            aria-label="Search the map"
            placeholder={isWorldMode && !state.activeCountryId ? "Find a nation" : "Find a place"}
            value={search}
            onValueChange={setSearch}
            onKeyDown={(e) => {
              if (e.key === "Enter") jumpToFirstMatch();
            }}
          />
        }
        menu={<EditorMoreMenu items={menu.items} adminItems={menu.adminItems} />}
      />
      {/* The old option bars stay until the floating dock takes their controls over (plan Task 5) */}
      {activeEditorMode !== "border_edit" && (
        <EditorErrorBoundary name="ToolOptions">
          <ConnectedToolOptionsBar
            editor={editor}
            onDeleteSelection={() => void state.requestDeleteSelection()}
          />
        </EditorErrorBoundary>
      )}
      {activeEditorMode === "border_edit" && borderState.featureId && (
        <EditorErrorBoundary name="BorderToolOptions">
          <BorderEditorToolOptions
            countryName={state.countryInfo?.name}
            borderState={borderState}
            borderActions={borderActions}
            brushRadius={brushRadius}
            setBrushRadius={setBrushRadius}
            isSubmitting={state.isSubmitting}
            onSubmit={state.handleBorderToolbarSubmit}
            onExit={() => void leaveShape()}
          />
        </EditorErrorBoundary>
      )}
    </>
  );

  return (
    <MapEditorPluginProvider state={state}>
      <div
        data-app="maps"
        className={`${
          reusesParentMap ? "pointer-events-none bg-transparent" : "bg-surface pointer-events-auto"
        } absolute inset-0 z-30 overflow-hidden`}
      >
        <div
          className={`${reusesParentMap ? "pointer-events-none" : "pointer-events-auto"} absolute inset-0 z-0`}
        >
          <EditorCanvas
            state={state}
            mapRef={mapRef}
            viewportRef={viewportRef}
            isWorldMode={isWorldMode}
            initialMapInstance={initialMapInstance}
            historicalYear={historicalYear}
            onSharedWorldMap={setSharedWorldMap}
          />
        </div>

        {showLoadingScreen && <EditorLoadingScreen />}

        <EditorShell
          viewportRef={viewportRef}
          topBar={topBar}
          rail={
            <ToolRail
              active={rail.active}
              onSelect={rail.selectSlot}
              enabled={rail.enabled}
              disabledHint={rail.disabledHint}
            />
          }
          outline={
            <OutlinePanel
              state={state}
              filter={search}
              labelsRealm={labelsRealm}
              onSelectNation={(nation) => void selectNation(nation)}
              onFlyTo={flyTo}
            />
          }
          inspector={
            <div className="h-full overflow-y-auto">
              <PropertiesPanelContent
                {...state}
                featureDetails={state.featureDetails ?? null}
                brushTargetId={brushTargetId}
                setBrushTargetId={setBrushTargetId}
              />
            </div>
          }
          dock={
            hasVariants ? (
              <FloatingDock
                left={
                  <ToolVariantControl
                    slot={rail.active}
                    variant={rail.variant}
                    onVariantChange={rail.selectVariant}
                  />
                }
              />
            ) : null
          }
        />

        <CursorTerrainProbe />
        <EditorConfirmHost />
        {labelsOpen && labelsRealm && (
          <RealmLabelsDialog
            realm={labelsRealm}
            mapRef={mapRef}
            open={labelsOpen}
            onOpenChange={setLabelsOpen}
          />
        )}

        <MapEditorAuxiliaryOverlays
          state={state}
          onExit={onExit}
          showShortcuts={state.showShortcuts}
          setShowShortcuts={state.setShowShortcuts}
          contextMenu={state.contextMenu}
          setContextMenu={state.setContextMenu}
          brushTargetId={brushTargetId}
          setBrushTargetId={setBrushTargetId}
        />

        <input
          ref={importInputRef}
          type="file"
          accept=".geojson,.json,application/geo+json,application/json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void importGeoJSON(file);
          }}
        />
      </div>
    </MapEditorPluginProvider>
  );
}
