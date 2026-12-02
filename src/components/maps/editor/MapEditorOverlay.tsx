"use client";

import React, { useRef, useState } from "react";
import type { EditorMapRef } from "~/components/maps/editor/EditorMap";
import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import { useRealmMapDisplay } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { variantsFor } from "~/lib/maps/editor/tool-slots";
import { featureIdToDisplayName } from "~/lib/maps/map-utils";
import { useIsMobile } from "~/hooks/useIsMobile";
import { EditorCanvas } from "./components/EditorCanvas";
import { MapEditorAuxiliaryOverlays } from "./components/MapEditorAuxiliaryOverlays";
import { InspectorPanel } from "./inspector/InspectorPanel";
import type { InspectorFocus } from "./inspector/InspectorPanel";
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
import { EditorLoadingScreen } from "./utils/editor-overlay-helpers";
import { EditorShell } from "./shell/EditorShell";
import { EditorTopBar, type SaveStatus } from "./shell/EditorTopBar";
import { ToolRail } from "./shell/ToolRail";
import { FloatingDock } from "./shell/FloatingDock";
import {
  LassoOptions,
  RulerReadout,
  SnapOptions,
  SplitRegionOptions,
  ToolVariantControl,
} from "./shell/ToolOptionsDock";
import { DraftBar, ShapeOptions } from "./shell/ShapeDock";
import { EditorMoreMenu } from "./shell/EditorMoreMenu";
import { useToolRail } from "./shell/useToolRail";
import { useShapeUndo } from "./shell/useShapeUndo";
import { useEditorMenuActions } from "./shell/useEditorMenuActions";
import { OutlinePanel } from "./outline/OutlinePanel";
import { ImportSheet, useImportParam } from "./import/ImportSheet";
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
  // A realm label being added or edited, kept with the nation selected then: picking another nation drops it
  const [labelFocus, setLabelFocus] = useState<{ focus: InspectorFocus; nationAt: string | null } | null>(null);
  // Shared world-map instance: stays mounted across shape editing so the border editor attaches to it.
  const [sharedWorldMap, setSharedWorldMap] = useState<import("maplibre-gl").Map | null>(
    () => initialMapInstance ?? null
  );
  const [search, setSearch] = useState("");

  const state = useMapEditorOverlayState({ countryId, onExit, isWorldMode, mapRef });
  const { editor, borderState, borderActions, activeEditorMode } = state;
  const labelsRealm = isWorldMode && display?.canEdit && !display.isIxnay ? display.realmSlug : null;
  const nationNow = state.mapSelectedCountry?.featureId ?? null;
  const shownLabel =
    labelFocus && labelFocus.nationAt === nationNow && !editor.selectedFeature ? labelFocus.focus : null;
  const focusLabel = (focus: InspectorFocus | null) => setLabelFocus(focus ? { focus, nationAt: nationNow } : null);
  const rail = useToolRail(state, isMobile, {
    canLabel: !!labelsRealm,
    placingLabel: shownLabel?.kind === "new" && editor.mode === "view" && activeEditorMode !== "border_edit",
    onPlaceLabel: () => focusLabel({ kind: "new" }),
  });
  const shapeUndo = useShapeUndo(state);
  const { importGeoJSON } = useGeoJsonTransfer(editor, state.countryInfo?.name);
  const importParam = useImportParam();
  const menu = useEditorMenuActions(state, mapRef, {
    onImport: importParam.show,
    onShowShortcuts: () => state.setShowShortcuts(true),
  });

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

  /** Back to the realm's nations (the outline's Back), with the same draft guard as picking another nation. */
  const leaveNation = async () => {
    if (activeEditorMode === "border_edit") {
      if (borderState.isDirty && !(await confirmEditorAction(DISCARD_SHAPE))) return;
      state.handleExitBorderEdit();
    }
    state.handleMapSelect(null);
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
    shapeUndo: shapeUndo.shapeIsNewest ? shapeUndo.undoShape : null,
    selectSlot: rail.selectSlot,
    leaveShape: () => void leaveShape(),
  });

  // Attach border-editing layers/handlers to the shared world map when active.
  useBorderEditorLayers({
    // The world editor edits on the shared world map; the country editor on its own map (a player's own border)
    map: isWorldMode ? sharedWorldMap : state.mapInstance,
    isActive: activeEditorMode === "border_edit",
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

  const inspector = (
    <InspectorPanel
      state={state}
      labelFocus={shownLabel}
      map={sharedWorldMap}
      labelsRealm={labelsRealm}
      onLabelFocus={focusLabel}
      mapCentre={() => {
        const centre = mapRef.current?.getMap()?.getCenter().wrap();
        return centre ? [Math.round(centre.lng * 1e4) / 1e4, Math.round(centre.lat * 1e4) / 1e4] : null;
      }}
      enabled={rail.enabled}
      onPickTool={rail.pickTool}
      onEditShape={() => rail.pickTool("shape", "reshape")}
      onFlyTo={flyTo}
    />
  );

  const hasVariants =
    !!rail.active && variantsFor(rail.active, rail.selectionKind, rail.hasNation, !isWorldMode).length > 1;
  const inShape = activeEditorMode === "border_edit" && !!borderState.featureId;
  const snaps = rail.active === "region" || rail.active === "water" || rail.active === "shape";
  const selectedRegionId = editor.selectedFeature?.type === "subdivision" ? editor.selectedFeature.id : null;
  const dock = (
    <FloatingDock>
      {hasVariants && (
        <ToolVariantControl
          slot={rail.active}
          variant={rail.variant}
          selectionKind={rail.selectionKind}
          hasNation={rail.hasNation}
          countryEditor={!isWorldMode}
          onVariantChange={rail.selectVariant}
        />
      )}
      {editor.mode === "lasso-select" && <LassoOptions tool={editor.lassoTool} onTool={editor.setLassoTool} />}
      {editor.mode === "ruler" && <RulerReadout points={editor.rulerPoints ?? []} onClear={editor.clearRuler} />}
      {editor.mode === "split-subdivision" && (
        <SplitRegionOptions
          points={editor.splitLine.length}
          onUndoPoint={editor.undoLastSplitPoint}
          onCancel={() => editor.setMode(selectedRegionId ? "edit-subdivision" : "view")}
          onSplit={() => {
            if (selectedRegionId) void editor.executeSplitSubdivision(selectedRegionId);
          }}
        />
      )}
      {inShape && (
        <ShapeOptions
          state={borderState}
          actions={borderActions}
          brushRadius={brushRadius}
          onBrushRadius={setBrushRadius}
          brushTargetId={brushTargetId}
          onBrushTarget={setBrushTargetId}
          sharedEdgesLocked={!isWorldMode}
        />
      )}
      {snaps && (
        <SnapOptions
          enabled={state.snapEnabled}
          onEnabled={state.setSnapEnabled}
          showGrid={state.showGrid}
          onShowGrid={state.setShowGrid}
        />
      )}
      {inShape && (
        <DraftBar
          state={borderState}
          name={state.selectedCountryName || "This nation"}
          regions={editor.allFeatures.flatMap((f) =>
            f.type === "subdivision" && f.geometry
              ? [{ id: f.id, geometry: f.geometry as import("geojson").Polygon | import("geojson").MultiPolygon }]
              : []
          )}
          onFix={borderActions.repair}
          onZoom={([w, s, e, n]) => mapRef.current?.getMap()?.fitBounds([w, s, e, n], { padding: 80 })}
          busy={state.isSubmitting}
          onDiscard={borderActions.revert}
          onSave={state.handleBorderToolbarSubmit}
          submitForApproval={!isWorldMode}
        />
      )}
    </FloatingDock>
  );

  const showLoadingScreen = !state.countryInfo && !isWorldMode;
  const reusesParentMap = isWorldMode && !!initialMapInstance;
  const { actions, position } = editor.history;

  const topBar = (
    <EditorTopBar
        title={isWorldMode ? (display?.realmName ?? "World map") : countryTitle(state, countryId)}
        onDone={state.handleRequestExit}
        history={{
          canUndo: editor.historyCanUndo || shapeUndo.shapeIsNewest,
          canRedo: editor.historyCanRedo,
          undoLabel: shapeUndo.shapeIsNewest ? "border save" : actions[position]?.description,
          redoLabel: actions[position + 1]?.description,
          onUndo: shapeUndo.shapeIsNewest ? shapeUndo.undoShape : () => void editor.undo(),
          onRedo: () => void editor.redo(),
          busy: editor.isMutating || shapeUndo.busy,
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
              onSelectLabel={(id) => focusLabel({ kind: "label", id })}
              onSelectRequest={(id) => focusLabel({ kind: "request", id })}
              onLeaveNation={() => void leaveNation()}
            />
          }
          inspector={<div className="h-full overflow-y-auto">{inspector}</div>}
          dock={dock}
        />

        <ImportSheet
          realmId={display?.canEdit ? display.realmId : null}
          nationName={state.activeCountryId ? (state.countryInfo?.name ?? state.selectedCountryName ?? "this nation") : null}
          onImportRegions={() => editor.setMode("import-provinces")}
          onImportGeoJSON={() => importInputRef.current?.click()}
        />
        <CursorTerrainProbe />
        <EditorConfirmHost />

        <MapEditorAuxiliaryOverlays
          state={state}
          onExit={onExit}
          showShortcuts={state.showShortcuts}
          setShowShortcuts={state.setShowShortcuts}
          contextMenu={state.contextMenu}
          setContextMenu={state.setContextMenu}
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
