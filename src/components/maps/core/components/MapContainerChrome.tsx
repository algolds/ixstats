"use client";

import { useState, type ReactNode, type RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import dynamic from "next/dynamic";
import { useIsMobile } from "~/hooks/useIsMobile";
import type { useMapPinInfo } from "~/hooks/useMapPinInfo";
import type { MapLayerType, ProjectionMode } from "~/lib/maps/map-config";
import type { DrawnClimateColors } from "~/lib/maps/climate-zones";
import type { ClimateKey } from "~/lib/maps/realm-map-settings";
import type {
  IxWorldMapRef,
  MapLayerData,
  SelectedCountry,
  OverlayVisibility,
} from "../IxWorldMap";
import { MapControls, type RasterControls } from "../MapControls";
import { MapLoadingScreen } from "../MapLoadingScreen";
import type { MapContextHere } from "../MapContextMenu";
import { MapRealmProvider } from "../MapRealmContext";
import { MeasureTool, type MeasureToolRef } from "../MeasureTool";
import { TimelineScrubber, type TimelineScrubberProps } from "../TimelineScrubber";
import type { useMapState } from "../hooks/useMapState";
import type { useMapTour } from "../hooks/useMapTour";
import { MapFailureOverlay } from "./MapNotices";
import { CLEAR_OF_MAP_CARD } from "~/lib/maps/map-card-layout";

const MapWelcomeModal = dynamic(() => import("../MapWelcomeModal").then((m) => m.MapWelcomeModal), {
  ssr: false,
});
const TourHUD = dynamic(() => import("./TourHUD").then((m) => m.TourHUD), { ssr: false });

const MapEditorOverlay = dynamic(() => import("~/components/maps/editor/MapEditorOverlay"), {
  ssr: false,
});

type MapState = ReturnType<typeof useMapState>;
type MapPin = ReturnType<typeof useMapPinInfo>;

export interface MapEditorsProps {
  state: MapState;
  mapLayers: MapLayerData[];
  realm: string | undefined;
  historicalYear: number | null;
  /** The world map's MapLibre instance, once it is ready */
  mapInstance: MapLibreMap | null;
  projectionMode: ProjectionMode;
  onProjectionChange: (mode: ProjectionMode) => void;
  hasTerrain: boolean;
  worldCountryClickRef: RefObject<((country: SelectedCountry | null) => void) | null>;
  worldContextItemsRef: RefObject<((here: MapContextHere) => ReactNode) | null>;
  sharedVisibleLayers: Set<MapLayerType>;
  onToggleSharedLayer: (layer: MapLayerType) => void;
  onWorldEditorUiChange: (next: {
    selectedCountryId: string | null;
    interactionMode: "select" | "drawing";
  }) => void;
  onCloseWorldEditor: () => void;
}

export function MapEditors({
  state,
  mapLayers,
  realm,
  historicalYear,
  mapInstance,
  projectionMode,
  onProjectionChange,
  hasTerrain,
  worldCountryClickRef,
  worldContextItemsRef,
  sharedVisibleLayers,
  onToggleSharedLayer,
  onWorldEditorUiChange,
  onCloseWorldEditor,
}: MapEditorsProps) {
  const shared = { mapLayers, historicalYear, mapInstance, hasTerrain };
  return (
    <>
      {/* The country editor only ever edits the viewer's own (active) nation, so it works in that
          nation's realm (undefined = the viewer's realm) even when opened from /maps?realm=<other> */}
      <MapRealmProvider value={undefined}>
        {state.isEditing && state.editingCountryId && (
          <MapEditorOverlay
            countryId={state.editingCountryId}
            onExit={state.handleExitEditor}
            {...shared}
          />
        )}
      </MapRealmProvider>
      {/* The world editor edits the realm this map shows (ruling E-r) */}
      <MapRealmProvider value={realm}>
        {state.isWorldEditing && (
          <MapEditorOverlay
            isWorldMode
            onExit={onCloseWorldEditor}
            projectionMode={projectionMode}
            onProjectionChange={onProjectionChange}
            worldCountryClickRef={worldCountryClickRef}
            worldContextItemsRef={worldContextItemsRef}
            sharedVisibleLayers={sharedVisibleLayers}
            onToggleSharedLayer={onToggleSharedLayer}
            onWorldEditorUiChange={onWorldEditorUiChange}
            {...shared}
          />
        )}
      </MapRealmProvider>
    </>
  );
}

export interface MapToolbarsProps {
  state: MapState;
  pin: MapPin;
  mapRef: RefObject<IxWorldMapRef | null>;
  measureToolRef: RefObject<MeasureToolRef | null>;
  onTogglePin: () => void;
  onMeasuringChange: (active: boolean) => void;
  showControls: boolean;
  toolsVisible: boolean;
  tourIdle: boolean;
  visibleLayers: Set<MapLayerType>;
  onToggleLayer: (layer: MapLayerType) => void;
  /** The overlays on the map now, those a country page shows included. */
  overlayVisibility: OverlayVisibility;
  hasCountry: boolean;
  isAdmin: boolean;
  /** The viewer edits this realm's map (its founder or a map officer): offer the world editor. */
  canEditRealmMap: boolean;
  hideEditButtons: boolean;
  onEditMap: () => void;
  onOpenWorldEditor: () => void;
  /** The realm's planet radius (km), for the measure tool. */
  radiusKm: number | undefined;
  /** The realm's vector layer types (undefined on Ixnay: every switch), climate key and raster art switches. */
  layerTypes: readonly string[] | undefined;
  climateKey: ClimateKey | null | undefined;
  climateColors: DrawnClimateColors | null | undefined;
  raster: RasterControls | undefined;
}

export function MapToolbars({
  state,
  pin,
  mapRef,
  measureToolRef,
  onTogglePin,
  onMeasuringChange,
  showControls,
  toolsVisible,
  tourIdle,
  visibleLayers,
  onToggleLayer,
  overlayVisibility,
  hasCountry,
  isAdmin,
  canEditRealmMap,
  hideEditButtons,
  onEditMap,
  onOpenWorldEditor,
  radiusKm,
  layerTypes,
  climateKey,
  climateColors,
  raster,
}: MapToolbarsProps) {
  const isMobile = useIsMobile();
  const editAllowed = !hideEditButtons && !state.isEditing && !state.isWorldEditing;
  const toggleMeasure = () => measureToolRef.current?.toggle();
  return (
    <>
      {showControls && tourIdle && !state.isEditing && !state.isWorldEditing && (
        <MapControls
          variant={isMobile ? "mobile" : "desktop"}
          visibleLayers={visibleLayers}
          onToggleLayer={onToggleLayer}
          overlayVisibility={overlayVisibility}
          onToggleOverlay={state.toggleOverlay}
          labelsVisible={state.labelsVisible}
          onToggleLabels={state.toggleLabels}
          isMeasuring={state.isMeasuring}
          onToggleMeasure={toggleMeasure}
          isPinActive={pin.isPinToolActive}
          onTogglePin={onTogglePin}
          toolsVisible={toolsVisible}
          canEdit={editAllowed && hasCountry}
          onEditMap={onEditMap}
          showWorldEditor={editAllowed && (isAdmin || canEditRealmMap)}
          onOpenWorldEditor={onOpenWorldEditor}
          layerTypes={layerTypes}
          climateKey={climateKey}
          climateColors={climateColors}
          raster={raster}
        />
      )}

      {toolsVisible && !state.isEditing && !state.isWorldEditing && (
        <MeasureTool
          ref={measureToolRef}
          mapRef={mapRef}
          onActiveChange={onMeasuringChange}
          headless
          radiusKm={radiusKm}
        />
      )}
    </>
  );
}

export interface MapOverlaysProps {
  state: MapState;
  tour: ReturnType<typeof useMapTour>;
  /** The tour is offered only on Ixnay's map. */
  tourAvailable: boolean;
  showLoading: boolean;
  showControls: boolean;
  mapReady: boolean;
  isWelcomeOpen: boolean | undefined;
  onCloseWelcome: () => void;
  /** The timeline scrubber's position, setter and realm. */
  historical: Pick<TimelineScrubberProps, "value" | "onChange" | "realm">;
  sidePanelOpen: boolean;
}

/** Full-screen loading, first-visit welcome, tour HUD and the WebGL / timeout fallback. */
export function MapOverlays({
  state,
  tour,
  tourAvailable,
  showLoading,
  showControls,
  mapReady,
  isWelcomeOpen,
  onCloseWelcome,
  historical,
  sidePanelOpen,
}: MapOverlaysProps) {
  const tourIdle = tour.tourState === "idle";
  const [tourMounted, setTourMounted] = useState(false);
  if (!tourIdle && !tourMounted) setTourMounted(true);
  const failed = state.webglError || (state.mapLoadTimeout && !state.mapEngineReady);
  return (
    <>
      {showLoading && <MapLoadingScreen isReady={mapReady} />}

      {showControls && !state.isEditing && !state.isWorldEditing && (
        <MapWelcomeModal
          isMapReady={mapReady}
          onStartTour={tourAvailable ? tour.startTour : undefined}
          isOpen={isWelcomeOpen}
          onClose={onCloseWelcome}
        />
      )}

      {tourMounted && <TourHUD {...tour} />}

      {/* Historical timeline scrubber (read-only). Collapsed to a pill until opened; hidden on
          mobile while the bottom sheet is up and shifted clear of the desktop side panel. */}
      {showControls && tourIdle && !state.isEditing && !state.isWorldEditing && (
        <TimelineScrubber
          {...historical}
          className={sidePanelOpen ? `max-sm:hidden ${CLEAR_OF_MAP_CARD}` : undefined}
        />
      )}

      {failed && (
        <MapFailureOverlay
          webglError={!!state.webglError}
          onKeepWaiting={() => state.setMapLoadTimeout(false)}
        />
      )}
    </>
  );
}
