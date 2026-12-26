"use client";
import React from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { SystemRestart as Loader } from "iconoir-react";
import { FacetMaterial } from "~/components/ui/facet";
import { TransportOverlay } from "~/components/maps/overlays/TransportOverlay";

const ProvincePreviewLayer = dynamic(
  () =>
    import("~/components/maps/editor/province-importer/ProvincePreviewLayer").then(
      (m) => m.ProvincePreviewLayer
    ),
  { ssr: false }
);
import type { Map as MapLibreMap } from "maplibre-gl";
import type { EditorMapRef } from "~/components/maps/editor/EditorMap";
import { toPolygonGeometry } from "~/components/maps/editor/utils/map-helpers";
import { RegionHoverTooltip } from "~/components/maps/editor/components/RegionHoverTooltip";
import { HypsometricElevationHUD } from "~/components/maps/editor/components/HypsometricElevationHUD";
import { EditorZoomControls } from "~/components/maps/editor/components/EditorZoomControls";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { useRealmPlanetRadius } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { RealmMapScale } from "~/components/maps/core/RealmMapScale";
import { EditorErrorBoundary } from "~/components/maps/editor/utils/editor-overlay-helpers";
import { InteriorMapBridge } from "~/components/maps/editor/components/InteriorMapBridge";
import { useSharedWorldLayerSync } from "~/components/maps/editor/hooks/useSharedWorldLayerSync";
import type { EditorFeature } from "~/hooks/useMapEditor";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";

const MapContainer = dynamic(
  () => import("~/components/maps/core/MapContainer").then((m) => m.MapContainer),
  {
    ssr: false,
    loading: () => (
      <div className="bg-fill-3 flex h-full items-center justify-center" role="status">
        <p className="text-label-secondary text-footnote">Loading…</p>
      </div>
    ),
  }
);

const EditorMap = dynamic(() => import("~/components/maps/editor/EditorMap"), {
  ssr: false,
  loading: () => (
    <div className="bg-fill-3 flex h-full items-center justify-center" role="status">
      <p className="text-label-secondary text-body">Loading…</p>
    </div>
  ),
});

/** Feature layers whose visibility / lock / opacity the Layers panel controls. */
const LAYER_KEYS = [
  "regions",
  "cities",
  "pois",
  "stories",
  "labels",
  "routes",
  "geography",
] as const;

type LayerStates = MapEditorOverlayReturnState["layerStates"];

/**
 * Stable per-layer props for EditorMap: value-equal objects keep their identity, so the map
 * layers are not re-uploaded on unrelated editor re-renders.
 */
function useLayerProps(layerStates: LayerStates) {
  return React.useMemo(() => {
    const layerVisibility: Record<string, boolean> = {
      border: layerStates.border?.visible ?? true,
    };
    const lockedLayers: Record<string, boolean> = {};
    const layerOpacity: Record<string, number> = {};
    for (const k of LAYER_KEYS) {
      layerVisibility[k] = layerStates[k]?.visible ?? true;
      lockedLayers[k] = layerStates[k]?.locked ?? false;
      layerOpacity[k] = layerStates[k]?.opacity ?? (k === "regions" ? 0.6 : 1);
    }
    return { layerVisibility, lockedLayers, layerOpacity };
  }, [layerStates]);
}

function BorderEditorLoading({ countryName }: { countryName?: string | null }) {
  return (
    <div
      role="status"
      className="bg-surface absolute inset-0 z-30 flex items-center justify-center"
    >
      <FacetMaterial
        layer="chrome"
        className="facet-chrome-subtle rounded-row flex items-center gap-3 px-5 py-4 text-left"
      >
        <Loader aria-hidden className="text-label-secondary h-5 w-5 animate-spin" />
        <div>
          <h2 className="text-label text-headline">Loading…</h2>
          {countryName && (
            <p className="text-label-secondary text-footnote mt-0.5">{countryName}</p>
          )}
        </div>
      </FacetMaterial>
    </div>
  );
}

function CountryEditorMap({
  state,
  mapRef,
  viewportRef,
  onMapReady,
}: {
  state: MapEditorOverlayReturnState;
  mapRef: React.RefObject<EditorMapRef | null>;
  viewportRef?: React.RefObject<HTMLDivElement | null>;
  onMapReady: (map: MapLibreMap | null) => void;
}) {
  const {
    editor,
    worldMapLayers,
    editorVisibleLayers,
    layerStates,
    showGrid,
    snapEnabled,
    snapTolerance,
    handleSelectFeature,
    setContextMenu,
  } = state;

  const { layerVisibility, lockedLayers, layerOpacity } = useLayerProps(layerStates);
  const countryGeometry = React.useMemo(
    () => toPolygonGeometry(editor.countryGeo?.geometry as object | null),
    [editor.countryGeo?.geometry]
  );
  const handleEditorMapClick = React.useCallback(
    (lng: number, lat: number) => editor.handleMapClick([lng, lat]),
    [editor]
  );
  const handleUpdatePointCoordinates = React.useCallback(
    (
      id: string,
      type: "city" | "poi" | "storyPin" | "mapLabel" | "peak",
      coords: [number, number]
    ) => editor.updatePointCoordinates(type, id, coords),
    [editor]
  );
  const handleFeatureContextMenu = React.useCallback(
    (feature: EditorFeature, screenPos: { x: number; y: number }) => {
      setContextMenu({
        x: screenPos.x,
        y: screenPos.y,
        feature: {
          ...feature,
          wikiPageTitle:
            typeof feature.properties?.wikiPageTitle === "string"
              ? feature.properties.wikiPageTitle
              : null,
          wikiSource:
            typeof feature.properties?.wikiSource === "string"
              ? feature.properties.wikiSource
              : null,
        },
      });
    },
    [setContextMenu]
  );

  // The in-progress polyline shown on the map: route waypoints, river path or split line.
  const activePolyline =
    editor.mode === "split-subdivision"
      ? editor.splitLine
      : editor.mode === "add-river"
        ? editor.riverPath
        : editor.routeWaypoints;

  const applyPolyline = () => {
    if (editor.mode === "add-route" && editor.routeWaypoints.length >= 2) {
      void editor.finishRoute().catch(() => undefined);
    } else if (
      editor.mode === "split-subdivision" &&
      editor.selectedFeature &&
      editor.splitLine.length >= 2
    ) {
      void editor.executeSplitSubdivision(editor.selectedFeature.id);
    } else if (editor.mode === "add-river" && editor.riverPath.length >= 2) {
      void editor.submitRiver();
    }
  };

  return (
    <EditorMap
      ref={mapRef}
      onMapReady={onMapReady}
      countryGeometry={countryGeometry}
      countryCentroid={editor.countryGeo?.centroid ?? null}
      countryBbox={editor.countryGeo?.bbox ?? null}
      features={editor.allFeatures}
      mode={editor.mode}
      pendingCoordinates={editor.pendingCoordinates}
      selectedFeature={editor.selectedFeature}
      selectedIds={editor.selectedIds}
      onToggleSelect={editor.toggleSelectId}
      onMapClick={handleEditorMapClick}
      isPickingLocation={editor.isPickingLocation}
      onDrawComplete={editor.handleDrawComplete}
      onGeometryUpdate={editor.updateSubdivisionGeometry}
      onVertexEditDirtyChange={state.setVertexEditDirty}
      updatePointCoordinates={handleUpdatePointCoordinates}
      onFeatureSelect={handleSelectFeature}
      worldMapLayers={worldMapLayers}
      editorVisibleLayers={editorVisibleLayers}
      showGrid={showGrid}
      routeWaypoints={activePolyline}
      onPolylineChange={editor.setActivePolyline}
      onPolylineApply={applyPolyline}
      drawRouteType={editor.routeType}
      editingRouteVertices={editor.editingRouteVertices}
      onRouteVerticesUpdate={editor.setEditingRouteVertices}
      onRouteEditCommit={editor.commitRouteEdit}
      onRouteEditCancel={editor.cancelRouteEdit}
      layerVisibility={layerVisibility}
      lockedLayers={lockedLayers}
      layerOpacity={layerOpacity}
      onFeatureContextMenu={handleFeatureContextMenu}
      gapFeatures={editor.gapFeatures}
      showGaps={editor.showGaps}
      emptyRegionsFeatures={editor.emptyRegionsFeatures}
      showEmptyRegions={editor.showGaps}
      rulerPoints={editor.rulerPoints}
      lassoGeometry={editor.lassoGeometry}
      setLassoGeometry={editor.setLassoGeometry}
      onAddRulerPoint={editor.addRulerPoint}
      onApplyLassoSelection={editor.applyLassoSelection}
      onApplyRectSelection={editor.applyRectSelection}
      lassoTool={editor.lassoTool}
      guides={editor.guides}
      setGuides={editor.setGuides}
      snapEnabled={snapEnabled}
      snapTolerance={snapTolerance}
      viewportRef={viewportRef}
    />
  );
}

function CanvasOverlays({
  state,
  isWorldMode,
  activeEditorMap,
  initialMapInstance,
  historicalYear,
  viewportRef,
}: {
  state: MapEditorOverlayReturnState;
  isWorldMode: boolean;
  activeEditorMap: MapLibreMap | null;
  initialMapInstance: MapLibreMap | null | undefined;
  historicalYear: number | null | undefined;
  viewportRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const { editor, importer, mapInstance, layerStates, transportRouteData } = state;
  const radiusKm = useRealmPlanetRadius();
  const transportMap = isWorldMode
    ? (activeEditorMap ?? mapInstance ?? initialMapInstance)
    : (activeEditorMap ?? mapInstance);
  const isBorderEdit = state.activeEditorMode === "border_edit";
  const { layerVisibility, lockedLayers, layerOpacity } = useLayerProps(layerStates);
  const [portalTarget, setPortalTarget] = React.useState<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (viewportRef?.current) setPortalTarget(viewportRef.current);
  }, [viewportRef]);

  // Sync LayersSection visibility & opacity toggles onto the shared IxWorldMap layers.
  useSharedWorldLayerSync(isWorldMode ? (transportMap ?? null) : null, layerStates);

  const elevationHud =
    editor.mode === "ruler" || (editor.rulerPoints && editor.rulerPoints.length > 0) ? (
      <HypsometricElevationHUD onClose={editor.clearRuler} />
    ) : null;

  return (
    <>
      {isWorldMode && transportMap && !isBorderEdit && (
        <InteriorMapBridge
          map={transportMap}
          state={state}
          layerVisibility={layerVisibility}
          lockedLayers={lockedLayers}
          layerOpacity={layerOpacity}
          viewportRef={viewportRef}
        />
      )}

      <RegionHoverTooltip features={editor.allFeatures} editorMode={editor.mode} />

      {elevationHud &&
        (viewportRef
          ? portalTarget
            ? createPortal(elevationHud, portalTarget)
            : null
          : elevationHud)}

      {transportMap &&
        portalTarget &&
        createPortal(
          // Above the bottom bar while a tool fills it: with the shape tools it takes two rows
          <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden group-has-[[data-editor-dock]:not(:empty)]/viewport:bottom-28 sm:block">
            <RealmMapScale map={transportMap} radiusKm={radiusKm} />
          </div>,
          portalTarget
        )}

      {isWorldMode &&
        transportMap &&
        portalTarget &&
        createPortal(
          <EditorZoomControls map={transportMap} className="absolute top-3 right-3 z-10" />,
          portalTarget
        )}

      {editor.mode === "import-provinces" &&
        importer.currentProvinces.length > 0 &&
        transportMap && (
          <ProvincePreviewLayer
            map={transportMap}
            provinces={importer.currentProvinces}
            countryBorder={importer.countryBorder}
            visible
            cities={importer.alignedCities}
          />
        )}

      {transportRouteData && transportMap && (
        <TransportOverlay
          map={transportMap}
          routeData={transportRouteData}
          visible={layerStates.routes?.visible ?? true}
          selectedRouteId={state.selectedRouteId}
          onRouteClick={state.handleRouteClick}
          maxBuiltYear={historicalYear}
        />
      )}
    </>
  );
}

interface EditorCanvasProps {
  state: MapEditorOverlayReturnState;
  mapRef: React.RefObject<EditorMapRef | null>;
  viewportRef?: React.RefObject<HTMLDivElement | null>;
  isWorldMode: boolean;
  initialMapInstance: MapLibreMap | null | undefined;
  historicalYear: number | null | undefined;
  onSharedWorldMap: (map: MapLibreMap | null) => void;
}

/** The map surface: the world map (border editing) or the country editor map, plus its overlays. */
export function EditorCanvas({
  state,
  mapRef,
  viewportRef,
  isWorldMode,
  initialMapInstance,
  historicalYear,
  onSharedWorldMap,
}: EditorCanvasProps) {
  const realm = useMapRealm();
  const [activeEditorMap, setActiveEditorMap] = React.useState<MapLibreMap | null>(null);
  const { setMapInstance } = state;
  const handleEditorMapReady = React.useCallback(
    (map: MapLibreMap | null) => {
      setActiveEditorMap(map);
      setMapInstance(map);
    },
    [setMapInstance]
  );

  const isBorderEdit = state.activeEditorMode === "border_edit";

  return (
    <>
      {isWorldMode && isBorderEdit && state.borderState.isLoading && (
        <BorderEditorLoading countryName={state.countryInfo?.name} />
      )}
      <EditorErrorBoundary name="Map">
        {!isWorldMode ? (
          <CountryEditorMap
            state={state}
            mapRef={mapRef}
            viewportRef={viewportRef}
            onMapReady={handleEditorMapReady}
          />
        ) : initialMapInstance ? (
          // A map warm from the parent MapContainer is reused, so no second WebGL context is created.
          <div className="pointer-events-none h-full w-full" />
        ) : (
          <MapContainer
            showControls={false}
            showTools={false}
            showPopup={false}
            selectedCountryId={state.activeCountryId}
            onCountrySelect={state.handleMapSelect}
            disableCountrySelect={isBorderEdit}
            forceFlatProjection={true}
            controlledVisibleLayers={state.editorVisibleLayers}
            onToggleLayer={state.toggleEditorLayer}
            hideEditButtons={true}
            onMapReady={onSharedWorldMap}
            realm={realm}
          />
        )}
        <CanvasOverlays
          state={state}
          isWorldMode={isWorldMode}
          activeEditorMap={activeEditorMap}
          initialMapInstance={initialMapInstance}
          historicalYear={historicalYear}
          viewportRef={viewportRef}
        />
      </EditorErrorBoundary>
    </>
  );
}
