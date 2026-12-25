"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { EditorMapRef } from "~/components/maps/editor/EditorMap";
import { MapSettingsPopover } from "~/components/maps/core/components/MapSettingsPopover";
import { useRealmMapDisplay } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { useIsMobile } from "~/hooks/useIsMobile";
import { EditorCanvas } from "./components/EditorCanvas";
import { MapEditorAuxiliaryOverlays } from "./components/MapEditorAuxiliaryOverlays";
import { useFitSelectedNation } from "./hooks/useFitSelectedNation";
import { InspectorPanel } from "./inspector/InspectorPanel";
import type { InspectorFocus } from "./inspector/InspectorPanel";
import { CursorTerrainProbe } from "./components/CursorTerrainProbe";
import { EditorConfirmHost, confirmEditorAction } from "./components/EditorConfirmDialog";
import { useGeoJsonTransfer } from "./components/useGeoJsonTransfer";
import { useMapEditorOverlayState } from "./hooks/useMapEditorOverlayState";
import { useEditorKeyboardShortcuts } from "./hooks/useEditorKeyboardShortcuts";
import { useBorderEditorLayers } from "./hooks/useBorderEditorLayers";
import { EditorLoadingScreen } from "./utils/editor-overlay-helpers";
import { EditorShell, type PhonePanel } from "./shell/EditorShell";
import { EditorTopBar } from "./shell/EditorTopBar";
import { OutlineToggles } from "./shell/OutlineToggles";
import { ToolRail } from "./shell/ToolRail";
import { EditorDockSlot } from "./shell/EditorDockSlot";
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
import type { MapContextHere } from "~/components/maps/core/MapContextMenu";
import { WorldContextItems, type NationAction } from "./WorldContextItems";
import {
  countryTitle,
  DISCARD_SHAPE,
  overlayHeading,
  presenceNation,
  saveStatusOf,
  type MapEditorOverlayProps,
} from "./map-editor-overlay-model";

export default function MapEditorOverlay({
  countryId,
  mapLayers: parentMapLayers,
  onExit,
  isWorldMode = false,
  historicalYear,
  mapInstance: initialMapInstance,
  projectionMode,
  onProjectionChange,
  hasTerrain = false,
  worldCountryClickRef,
  worldContextItemsRef,
  sharedVisibleLayers,
  onToggleSharedLayer,
  onWorldEditorUiChange,
}: MapEditorOverlayProps) {
  const mapRef = useRef<EditorMapRef>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();
  const display = useRealmMapDisplay();
  const [brush, setBrush] = useState<{ radius: number; targetId: string | null }>({
    radius: 20,
    targetId: null,
  });
  // A realm label being added or edited, kept with the nation selected then: picking another nation drops it
  const [labelFocus, setLabelFocus] = useState<{
    focus: InspectorFocus;
    nationAt: string | null;
  } | null>(null);
  // Shared world-map instance: stays mounted across shape editing so the border editor attaches to it.
  const [sharedWorldMap, setSharedWorldMap] = useState<import("maplibre-gl").Map | null>(
    () => initialMapInstance ?? null
  );
  const [search, setSearch] = useState("");
  const [outline, setOutline] = useState<{
    collapsed: boolean;
    view: OutlineView;
    phonePanel: PhonePanel | null;
  }>(() => ({
    collapsed: readOutlineCollapsed(),
    view: "map",
    phonePanel: null,
  }));

  const state = useMapEditorOverlayState({
    countryId,
    onExit,
    isWorldMode,
    mapRef,
    sharedWorldMap,
    parentMapLayers,
    sharedVisibleLayers,
    onToggleSharedLayer,
  });
  const { editor, borderState, borderActions, activeEditorMode } = state;
  const labelsRealm =
    isWorldMode && display?.canEdit && !display.isIxnay ? display.realmSlug : null;
  const notesRealm = isWorldMode && display?.canEdit ? display.realmSlug : null;
  const climateRealm = isWorldMode && display?.mapPowers?.map_coastline ? display.realmSlug : null;
  const nationNow = state.mapSelectedCountry?.featureId ?? null;
  const shownLabel =
    labelFocus && labelFocus.nationAt === nationNow && !editor.selectedFeature
      ? labelFocus.focus
      : null;
  const focusLabel = (focus: InspectorFocus | null) => {
    if (focus) editor.setSelectedFeature(null);
    setLabelFocus(focus ? { focus, nationAt: nationNow } : null);
  };
  // The editor's map as state (the world map, or the country editor's own), never read from a ref during render
  const editorMap = isWorldMode ? sharedWorldMap : state.mapInstance;
  // Every nation selection (map click, outline, search) fits the world map to it
  useFitSelectedNation(isWorldMode ? sharedWorldMap : null, state.mapSelectedCountry, state.featureDetails);
  // plain ternaries: the compiler can't yet compile `?.` + `??` inside this call
  const featureSavedAt = editor.lastSavedAt ? editor.lastSavedAt.getTime() : 0;
  const shapeSavedAt = borderState.lastSaved ? borderState.lastSaved.at : 0;
  const lastSavedAt = Math.max(featureSavedAt, shapeSavedAt) || null;
  const setPhonePanel = (phonePanel: PhonePanel | null) =>
    setOutline((prev) => ({ ...prev, phonePanel }));
  /** On a phone the outline sheet covers the map: whatever flies the camera closes it. */
  const giveWayToMap = () =>
    setOutline((prev) => (prev.phonePanel === "outline" ? { ...prev, phonePanel: null } : prev));
  const fitBBox = ([w, s, e, n]: [number, number, number, number]) => {
    giveWayToMap();
    editorMap?.fitBounds([w, s, e, n], { padding: 80, maxZoom: 8 });
  };
  const refreshAfterRevert = () => {
    // a shape open for editing would show stale geometry once the server changed underneath it
    if (activeEditorMode === "border_edit") state.handleExitBorderEdit();
    if (editor.mode === "edit-subdivision" || editor.mode === "edit-route") editor.setMode("view");
    borderActions.clearLastSaved();
    editor.refetchFeatures();
  };
  const mapUndo = useMapUndo({
    savedAt: lastSavedAt,
    onFit: fitBBox,
    onStepped: refreshAfterRevert,
  });
  const highlight = useOutlineHoverHighlight(() => editorMap);
  const flyTo = (lng: number, lat: number) => {
    giveWayToMap();
    if (isWorldMode && sharedWorldMap) {
      sharedWorldMap.flyTo({ center: [lng, lat], zoom: 5, duration: 600 });
      return;
    }
    mapRef.current?.flyTo(lng, lat, 5);
  };
  const collab = useEditorCollab({
    isWorldMode,
    canEdit: !!display?.canEdit,
    map: editorMap,
    selectedNation: presenceNation(state, countryId),
    reshaping: activeEditorMode === "border_edit" && !!borderState.featureId,
    onFlyTo: flyTo,
  });
  const confirmLeaveShape = async (): Promise<boolean> => {
    if (state.hasUnsavedChanges && !(await confirmEditorAction(DISCARD_SHAPE))) {
      return false;
    }
    if (activeEditorMode === "border_edit") state.handleExitBorderEdit();
    return true;
  };
  const drafts = useEditorDrafts({
    isWorldMode,
    canRestoreCheckpoint: Boolean(display?.mapPowers?.map_restore_checkpoint),
    map: editorMap,
    activeReshapers: collab.activeReshapers,
    onFitBBox: fitBBox,
    onMapChanged: refreshAfterRevert,
    confirmNavigate: confirmLeaveShape,
  });
  const building = useEditorBuilding({
    isWorldMode,
    canEdit: !!display?.canEdit,
    canEditCoastline: Boolean(display?.mapPowers?.map_coastline),
    map: editorMap,
    nations: (state.featureList ?? []).map((n) => ({
      featureId: n.featureId,
      displayName: n.displayName,
      countryId: n.countryId ?? null,
    })),
    countries: (state.countries ?? []).map((c) => ({ id: c.id, name: c.name })),
    selectedNationFeatureId: state.mapSelectedCountry?.featureId ?? null,
    onMapChanged: refreshAfterRevert,
  });
  const rail = useToolRail(
    state,
    isMobile,
    {
      canLabel: !!labelsRealm,
      placingLabel:
        shownLabel?.kind === "new" && editor.mode === "view" && activeEditorMode !== "border_edit",
      onPlaceLabel: () => focusLabel({ kind: "new" }),
    },
    {
      canBuild: Boolean(isWorldMode && display?.canEdit),
      canEditCoastline: Boolean(display?.mapPowers?.map_coastline),
      activeTool: building.activeTool,
      activeWaterKind: building.activeWaterKind,
      onActivateBuild: (variant) => {
        focusLabel(null);
        building.activateTool(variant);
      },
      onActivateTransform: () => {
        focusLabel(null);
        building.activateTool("transform", {
          preselectFeatureId: state.mapSelectedCountry?.featureId ?? null,
        });
      },
      onActivateRealmWater: (waterKind) => {
        focusLabel(null);
        building.activateTool("water", { waterKind });
      },
      onDeactivate: building.deactivateTool,
    }
  );
  const output = useEditorOutput({
    map: editorMap,
    canEdit: !!display?.canEdit,
    selectedNation: state.activeCountryId
      ? { id: state.activeCountryId, name: countryTitle(state, countryId) }
      : null,
  });
  const sync = useEditorSync();
  const { importGeoJSON } = useGeoJsonTransfer(editor, state.countryInfo?.name);
  const importParam = useImportParam();
  const menu = useEditorMenuActions(
    state,
    mapRef,
    {
      onImport: importParam.show,
      onShowShortcuts: () => state.setShowShortcuts(true),
      onOpenDrafts: () => drafts.openSheet("drafts"),
      onOpenCompare: () => drafts.openSheet("compare"),
      onOpenBuildTools: () => building.activateTool("nation"),
      onOpenContinentCreator: () => building.activateTool("continent"),
      onOpenTransform: () => building.activateTool("transform"),
      onOpenTraceImage: () => building.activateTool("trace"),
      onOpenStyles: () => output.openSheet("styles"),
      onOpenExportEmbed: () => output.openSheet(isWorldMode && display?.canEdit ? "export" : "embed"),
      onOpenSync: () => sync.openSheet("facts"),
      onOpenWholeMapExport: isWorldMode && display?.canEdit ? () => sync.openSheet("export") : undefined,
      onOpenNotes: collab.openNotes,
    },
    editorMap
  );

  const leaveShape = async () => {
    if (await confirmLeaveShape()) state.handleExitBorderEdit();
  };

  const toggleOutline = (collapsed: boolean) => {
    setOutline((prev) => ({ ...prev, collapsed }));
    writeOutlineCollapsed(collapsed);
  };

  const openOutlineView = (next: OutlineView) => {
    setOutline((prev) => ({ ...prev, collapsed: false, view: next }));
    writeOutlineCollapsed(false);
  };

  /** Selects a nation directly from a map click (same draft guard, no camera jump). */
  const pickNationFromMap = async (nation: SelectedCountry): Promise<boolean> => {
    if (
      (activeEditorMode === "border_edit" || state.hasUnsavedChanges) &&
      !(await confirmLeaveShape())
    ) {
      return false;
    }
    highlight(null);
    if (building.activeTool === "trace") building.deactivateTool();
    state.handleMapSelect(nation);
    return true;
  };

  /** Drills into a nation (outline row, search); useFitSelectedNation fits the camera. */
  const selectNation = async (nation: SelectedCountry) => {
    if (await pickNationFromMap(nation)) {
      giveWayToMap();
      if (!isWorldMode) flyTo(nation.centroidLng, nation.centroidLat);
    }
  };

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

  /** Back to the realm's nations (the outline's Back), with the same draft guard as picking another nation. */
  const leaveNation = async () => {
    if (
      (activeEditorMode === "border_edit" || state.hasUnsavedChanges) &&
      !(await confirmLeaveShape())
    ) {
      return;
    }
    highlight(null);
    state.handleMapSelect(null);
  };

  const forwardWorldCountryClick = useEffectEvent((country: SelectedCountry | null) => {
    if (mapClickPaused) return;
    if (country) void pickNationFromMap(country);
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

  /** Selects the nation, then has its inspector open the asked-for control (a right-click's nation items) */
  const nationAction = async (country: SelectedCountry, action: NationAction) => {
    if (!(await pickNationFromMap(country))) return;
    setLabelFocus({ focus: { kind: "nation", action, n: Date.now() }, nationAt: country.featureId });
  };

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
            onSelectNation: (country) => void pickNationFromMap(country),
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

  /** Confirms if another co-editor currently holds a soft-lock before entering shape editing. */
  const confirmSoftLock = async () => {
    if (!collab.activeLock || activeEditorMode === "border_edit") return true;
    return confirmEditorAction({
      title: `${collab.activeLock.displayName} is already reshaping this border`,
      description:
        "Editing the same nation at the same time may overwrite each other's border changes. Continue anyway?",
      confirmLabel: "Edit anyway",
    });
  };
  const withSoftLockGuard = (slot: string, run: () => void) => {
    if (slot === "shape" && collab.activeLock && activeEditorMode !== "border_edit") {
      void confirmSoftLock().then((ok) => ok && run());
      return;
    }
    run();
  };
  const guardedSelectSlot = (slot: Parameters<typeof rail.selectSlot>[0]) =>
    withSoftLockGuard(slot, () => rail.selectSlot(slot));
  const guardedPickTool = (
    slot: Parameters<typeof rail.pickTool>[0],
    variant: Parameters<typeof rail.pickTool>[1]
  ) => withSoftLockGuard(slot, () => rail.pickTool(slot, variant));
  const handleEditShape = async () => {
    if (await confirmSoftLock()) rail.pickTool("shape", "reshape");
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
    selectSlot: guardedSelectSlot,
    pickTool: guardedPickTool,
    leaveShape: () => void leaveShape(),
    isSketching: building.isSketching,
    closeBuildingTool: () => {
      if (!building.activeTool) return false;
      building.deactivateTool();
      return true;
    },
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
    brushRadius: brush.radius,
    brushTargetId: brush.targetId,
    onBrushStroke: borderActions.applyBrushTransfer,
    traceStart: borderState.traceStart,
    onToggleMergeTarget: borderActions.toggleMergeTarget,
  });

  const realmName = display?.realmName ?? "World map";
  const inspector = (
    <InspectorPanel
      state={state}
      labelFocus={shownLabel}
      map={sharedWorldMap}
      labelsRealm={labelsRealm}
      requestRealm={notesRealm ?? labelsRealm}
      canApproveRequests={Boolean(display?.mapPowers?.map_approve)}
      canRecomputeDrainage={Boolean(display?.mapPowers?.map_coastline)}
      onLabelFocus={focusLabel}
      mapCentre={() => {
        const c = editorMap?.getCenter().wrap();
        return c ? [Math.round(c.lng * 1e4) / 1e4, Math.round(c.lat * 1e4) / 1e4] : null;
      }}
      enabled={rail.enabled}
      onPickTool={guardedPickTool}
      onEditShape={() => void handleEditShape()}
      onExitShape={() => void leaveShape()}
      onFlyTo={flyTo}
      onReverted={refreshAfterRevert}
      buildingInspector={building.inspectorProps}
      brush={brush}
      onBrushChange={setBrush}
      worldOverview={{
        realmName,
        canEdit: !!display?.canEdit,
        canEditCoastline: Boolean(display?.mapPowers?.map_coastline),
        trace: building.trace,
        onToggleTraceVisible: building.toggleTraceVisible,
        onActivateTool: (tool) => {
          focusLabel(null);
          building.activateTool(tool);
        },
      }}
    />
  );

  const dock = (
    <EditorDockSlot
      state={state}
      isWorldMode={isWorldMode}
      editorMap={editorMap}
      activeSlot={rail.active}
    />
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
      flyTo(hit.centroidLng, hit.centroidLat);
      return;
    }
    if (isWorldMode && hit.countryId) {
      const parentNation = state.featureList?.find((n) => n.countryId === hit.countryId);
      if (parentNation) {
        void selectNation(parentNation);
        return;
      }
    }
    flyTo(hit.centroidLng, hit.centroidLat);
    if (hit.type === "label" && !hit.countryId && labelsRealm) {
      focusLabel({ kind: "label", id: hit.id });
    }
  };
  // The outline's feature and gap rows fly the camera from inside the editor state
  const outlineState: typeof state = {
    ...state,
    handleSelectFeature: (feature) => {
      if (feature) giveWayToMap();
      state.handleSelectFeature(feature);
    },
    zoomToFeature: (feature) => {
      giveWayToMap();
      state.zoomToFeature(feature);
    },
  };
  const nationName = state.activeCountryId
    ? countryTitle(state, countryId)
    : (state.mapSelectedCountry?.displayName ?? null);
  const { title, crumbs } = overlayHeading({
    featureName: editor.selectedFeature?.name,
    nationName,
    realmName,
    countryName: countryTitle(state, countryId),
    isWorldMode,
    onLeaveNation: () => void leaveNation(),
    onLeaveFeature: () => state.handleSelectFeature(null),
  });

  const topBar = (
    <>
      <EditorTopBar
        title={title}
        crumbs={crumbs}
        savedAt={lastSavedAt}
        onDone={state.handleRequestExit}
        leadingControls={
          <OutlineToggles
            collapsed={outline.collapsed}
            view={outline.view}
            onToggle={toggleOutline}
            onOpenView={openOutlineView}
          />
        }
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
            placeholder={
              isWorldMode && !state.activeCountryId ? "Find a nation or place" : "Find a place"
            }
            onEnter={jumpToFirstMatch}
            onPick={pickHit}
            onFlyTo={(lng, lat) => {
              if (editorMap) editorMap.flyTo({ center: [lng, lat], zoom: 7, duration: 600 });
              else mapRef.current?.flyTo(lng, lat, 7);
            }}
          />
        }
        settings={
          <MapSettingsPopover
            projectionMode={projectionMode}
            onProjectionChange={onProjectionChange}
            hasTerrain={hasTerrain}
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
          outlineCollapsed={outline.collapsed}
          phonePanel={outline.phonePanel}
          onPhonePanelChange={setPhonePanel}
          rail={
            <ToolRail
              slots={rail.slots}
              active={rail.active}
              onSelect={guardedSelectSlot}
              enabled={rail.enabled}
              disabledHint={rail.disabledHint}
              variantOf={rail.variantOf}
              variantsOf={rail.variantsOf}
              variantDisabled={rail.variantDisabled}
              onPickVariant={guardedPickTool}
            />
          }
          outline={
            <OutlinePanel
              state={outlineState}
              filter={search}
              labelsRealm={labelsRealm}
              notesRealm={notesRealm}
              climateRealm={climateRealm}
              onSelectNation={(nation) => void selectNation(nation)}
              onFlyTo={flyTo}
              onSelectLabel={(id) => focusLabel({ kind: "label", id })}
              onSelectRequest={(id) => focusLabel({ kind: "request", id })}
              onSelectNote={collab.openNotes}
              onLeaveNation={() => void leaveNation()}
              onCollapse={() => toggleOutline(true)}
              onHover={highlight}
              view={outline.view}
              onViewChange={(view) => setOutline((prev) => ({ ...prev, view }))}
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
          realmId={display?.canEdit && display?.mapPowers?.map_import ? display.realmId : null}
          nationName={
            state.activeCountryId
              ? (state.countryInfo?.name ?? state.selectedCountryName ?? "this nation")
              : null
          }
          onImportRegions={() => editor.setMode("import-provinces")}
          onImportGeoJSON={() => importInputRef.current?.click()}
        />
        {drafts.dialogs}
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
  );
}
