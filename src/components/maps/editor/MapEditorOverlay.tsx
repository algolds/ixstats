"use client";

import React, { useRef, useState } from "react";
import { Clock, Map as MapIcon } from "iconoir-react";
import { Button } from "~/components/ui/button";
import type { EditorMapRef } from "~/components/maps/editor/EditorMap";
import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import { useRealmMapDisplay } from "~/components/maps/core/hooks/useRealmMapDisplay";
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
} from "./shell/ToolOptionsDock";
import { DraftBar, ShapeOptions } from "./shell/ShapeDock";
import { EditorMoreMenu } from "./shell/EditorMoreMenu";
import { useToolRail } from "./shell/useToolRail";
import { useMapUndo } from "./shell/useMapUndo";
import { EditorSearch, type SearchHit } from "./shell/EditorSearch";
import { useOutlineHoverHighlight } from "./hooks/useOutlineHoverHighlight";
import { readOutlineCollapsed, writeOutlineCollapsed } from "~/lib/maps/editor/outline-prefs";
import { useEditorMenuActions } from "./shell/useEditorMenuActions";
import { OutlinePanel, type OutlineView } from "./outline/OutlinePanel";
import { ImportSheet, useImportParam } from "./import/ImportSheet";
import { useEditorDrafts } from "./drafts/EditorDraftsHost";
import { useEditorBuilding } from "./building/EditorBuildingHost";
import { useEditorOutput } from "./output/EditorOutputHost";
import { useEditorSync } from "./sync/EditorSyncHost";
import { useEditorCollab } from "./collab/EditorCollabHost";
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

function saveStatusOf(
  editor: MapEditorOverlayReturnState["editor"],
  lastSavedAt: number | null
): SaveStatus {
  if (editor.mutationError) return "error";
  if (editor.isMutating) return "saving";
  return lastSavedAt ? "saved" : "idle";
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
  const [outlineCollapsed, setOutlineCollapsed] = useState(readOutlineCollapsed);
  const [outlineView, setOutlineView] = useState<OutlineView>("map");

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
  const lastSavedAt = Math.max(editor.lastSavedAt?.getTime() ?? 0, borderState.lastSaved?.at ?? 0) || null;
  const fitBBox = ([w, s, e, n]: [number, number, number, number]) =>
    mapRef.current?.getMap()?.fitBounds([w, s, e, n], { padding: 80, maxZoom: 8 });
  const refreshAfterRevert = () => {
    // a shape open for editing would show stale geometry once the server changed underneath it
    if (editor.mode === "edit-subdivision" || editor.mode === "edit-route") editor.setMode("view");
    borderActions.clearLastSaved();
    editor.refetchFeatures();
  };
  const mapUndo = useMapUndo({
    savedAt: lastSavedAt,
    onFit: fitBBox,
    onStepped: refreshAfterRevert,
  });
  const highlight = useOutlineHoverHighlight(() => (isWorldMode ? sharedWorldMap : mapRef.current?.getMap()));
  const flyTo = (lng: number, lat: number) => mapRef.current?.flyTo(lng, lat, 5);
  const collab = useEditorCollab({
    isWorldMode,
    canEdit: !!display?.canEdit,
    map: isWorldMode ? sharedWorldMap : mapRef.current?.getMap(),
    selectedNation: state.mapSelectedCountry
      ? {
          featureId: state.mapSelectedCountry.featureId,
          countryId: state.mapSelectedCountry.countryId ?? state.activeCountryId ?? null,
          name: state.selectedCountryName || state.mapSelectedCountry.displayName,
        }
      : state.activeCountryId
        ? {
            featureId: state.activeCountryId,
            countryId: state.activeCountryId,
            name: countryTitle(state, countryId),
          }
        : null,
    reshaping: activeEditorMode === "border_edit" && !!borderState.featureId,
    onFlyTo: flyTo,
  });
  const drafts = useEditorDrafts({
    isWorldMode,
    map: isWorldMode ? sharedWorldMap : mapRef.current?.getMap(),
    activeReshapers: collab.activeReshapers,
    onFitBBox: fitBBox,
    onMapChanged: refreshAfterRevert,
  });
  const building = useEditorBuilding({
    isWorldMode,
    map: isWorldMode ? sharedWorldMap : mapRef.current?.getMap(),
    nations: (state.featureList ?? []).map((n) => ({
      featureId: n.featureId,
      displayName: n.displayName,
      countryId: n.countryId ?? null,
    })),
    countries: (state.countries ?? []).map((c) => ({ id: c.id, name: c.name })),
    onMapChanged: refreshAfterRevert,
  });
  const output = useEditorOutput({
    map: isWorldMode ? sharedWorldMap : mapRef.current?.getMap(),
    canEdit: !!display?.canEdit,
    selectedNation: state.activeCountryId
      ? { id: state.activeCountryId, name: countryTitle(state, countryId) }
      : null,
  });
  const sync = useEditorSync();
  const { importGeoJSON } = useGeoJsonTransfer(editor, state.countryInfo?.name);
  const importParam = useImportParam();
  const menu = useEditorMenuActions(state, mapRef, {
    onImport: importParam.show,
    onShowShortcuts: () => state.setShowShortcuts(true),
    onOpenDrafts: () => drafts.openSheet("drafts"),
    onOpenCompare: () => drafts.openSheet("compare"),
    onOpenBuildTools: () => building.openSheet("nation"),
    onOpenTraceImage: () => building.openSheet("trace"),
    onOpenStyles: () => output.openSheet("styles"),
    onOpenExportEmbed: () => output.openSheet("export"),
    onOpenSync: () => sync.openSheet("facts"),
    onOpenWholeMapExport: () => sync.openSheet("export"),
    onOpenNotes: collab.openNotes,
  });

  const leaveShape = async () => {
    if (borderState.isDirty && !(await confirmEditorAction(DISCARD_SHAPE))) return;
    state.handleExitBorderEdit();
  };

  const toggleOutline = (collapsed: boolean) => {
    setOutlineCollapsed(collapsed);
    writeOutlineCollapsed(collapsed);
  };

  const openOutlineView = (next: OutlineView) => {
    setOutlineView(next);
    toggleOutline(false);
  };

  /** Drills into a nation (outline row, search); an unsaved shape draft is asked about first. */
  const selectNation = async (nation: SelectedCountry) => {
    if (activeEditorMode === "border_edit") {
      if (borderState.isDirty && !(await confirmEditorAction(DISCARD_SHAPE))) return;
      state.handleExitBorderEdit();
    }
    highlight(null);
    state.handleMapSelect(nation);
    flyTo(nation.centroidLng, nation.centroidLat);
  };

  /** Back to the realm's nations (the outline's Back), with the same draft guard as picking another nation. */
  const leaveNation = async () => {
    if (activeEditorMode === "border_edit") {
      if (borderState.isDirty && !(await confirmEditorAction(DISCARD_SHAPE))) return;
      state.handleExitBorderEdit();
    }
    highlight(null);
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
    undo: mapUndo.undo,
    redo: mapUndo.redo,
    selectSlot: rail.selectSlot,
    pickTool: rail.pickTool,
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

  const inShape = activeEditorMode === "border_edit" && !!borderState.featureId;
  const snaps = rail.active === "region" || rail.active === "water" || rail.active === "shape";
  const selectedRegionId = editor.selectedFeature?.type === "subdivision" ? editor.selectedFeature.id : null;
  const dock = (
    <FloatingDock>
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
  /** A search result: a nation opens, a feature inside the open nation selects, a realm label focuses, else flies there */
  const pickHit = (hit: SearchHit) => {
    const nation =
      hit.type === "country" || hit.type === "political"
        ? state.featureList?.find((n) => n.featureId === hit.id)
        : undefined;
    if (nation) {
      void selectNation(nation);
      return;
    }
    const localFeature = editor.allFeatures.find((f) => f.id === hit.id);
    if (localFeature) {
      state.handleSelectFeature(localFeature);
      mapRef.current?.flyTo(hit.centroidLng, hit.centroidLat, 7);
      return;
    }
    mapRef.current?.flyTo(hit.centroidLng, hit.centroidLat, 7);
    if (hit.type === "label" && !hit.countryId && labelsRealm) {
      focusLabel({ kind: "label", id: hit.id });
    }
  };
  const featureName = editor.selectedFeature?.name;
  const realmName = display?.realmName ?? "World map";
  const nationName = state.activeCountryId ? countryTitle(state, countryId) : null;
  const crumbs = [
    ...(isWorldMode && nationName ? [{ label: realmName, onClick: () => void leaveNation() }] : []),
    ...(featureName && (nationName || !isWorldMode)
      ? [{ label: nationName ?? countryTitle(state, countryId), onClick: () => state.handleSelectFeature(null) }]
      : []),
  ];
  const title = featureName ?? (isWorldMode ? (nationName ?? realmName) : countryTitle(state, countryId));

  const topBar = (
    <>
      <EditorTopBar
        title={title}
        crumbs={crumbs}
        savedAt={lastSavedAt}
        onDone={state.handleRequestExit}
        history={{
          canUndo: !!mapUndo.undoLabel,
          canRedo: !!mapUndo.redoLabel,
          undoLabel: mapUndo.undoLabel,
          redoLabel: mapUndo.redoLabel,
          onUndo: mapUndo.undo,
          onRedo: mapUndo.redo,
          busy: editor.isMutating || mapUndo.busy || borderState.isDirty,
        }}
        status={saveStatusOf(editor, lastSavedAt)}
        error={editor.mutationError}
        onDismissError={() => editor.setMutationError(null)}
        presence={collab.presenceBar}
        search={
          <EditorSearch
            value={search}
            onValueChange={setSearch}
            placeholder={isWorldMode && !state.activeCountryId ? "Find a nation or place" : "Find a place"}
            onEnter={jumpToFirstMatch}
            onPick={pickHit}
            onFlyTo={(lng, lat) => mapRef.current?.flyTo(lng, lat, 7)}
          />
        }
        menu={<EditorMoreMenu items={menu.items} adminItems={menu.adminItems} />}
      />
      {collab.softLockBanner}
      {drafts.banner}
      {building.banner}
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
          outlineCollapsed={outlineCollapsed}
          onToggleOutline={() => toggleOutline(!outlineCollapsed)}
          outlineStrip={
            <>
              <Button
                variant={outlineView === "map" ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label="Open Map outline"
                onClick={() => openOutlineView("map")}
              >
                <MapIcon aria-hidden />
              </Button>
              <Button
                variant={outlineView === "history" ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label="Open History"
                onClick={() => openOutlineView("history")}
              >
                <Clock aria-hidden />
              </Button>
            </>
          }
          rail={
            <ToolRail
              active={rail.active}
              onSelect={rail.selectSlot}
              enabled={rail.enabled}
              disabledHint={rail.disabledHint}
              variantOf={rail.variantOf}
              variantsOf={rail.variantsOf}
              onPickVariant={rail.pickTool}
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
              onSelectNote={collab.openNotes}
              onLeaveNation={() => void leaveNation()}
              onCollapse={() => toggleOutline(true)}
              onHover={highlight}
              view={outlineView}
              onViewChange={setOutlineView}
              onReverted={(bbox) => {
                refreshAfterRevert();
                if (bbox) fitBBox(bbox);
              }}
              onOpenCheckpoints={
                isWorldMode && display?.canEdit ? () => drafts.openSheet("checkpoints") : undefined
              }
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
        {drafts.dialogs}
        {building.sheet}
        {output.sheet}
        {sync.sheet}
        {collab.notesSheet}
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
