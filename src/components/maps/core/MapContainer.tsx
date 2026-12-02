"use client";

import {
  useRef,
  useState,
  useEffect,
  useEffectEvent,
  useDeferredValue,
  type RefObject,
} from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useIsAdmin } from "~/hooks/usePermissions";
import {
  mapQueryWithEditor,
  mapQueryWithoutWorldGenerator,
  wantsRealmMapEditor,
  wantsRealmWorldEditor,
} from "~/lib/maps/realm-world-editor";
import { useNotify } from "~/hooks/useNotify";
import { useMapPinInfo } from "~/hooks/useMapPinInfo";
import { useMapLiveSync } from "~/hooks/useMapLiveSync";
import { api } from "~/trpc/react";
import { MapControls, type RasterControls } from "./MapControls";
import { useIsMobile } from "~/hooks/useIsMobile";
import { MapsHalo } from "~/components/halo/plugins/maps/MapsHalo";
import { useMapContextArea } from "./MapContextMenu";
import { toggleTerrain, useTerrainPrefs } from "./hooks/useTerrainPrefs";
import { RELIEF_LAYER_ID } from "~/lib/maps/raster-tiles";
import { AnalyticsLegend } from "./AnalyticsLegend";
import { MeasureTool, type MeasureToolRef } from "./MeasureTool";
import { MapKeyboardControls } from "./MapKeyboardControls";
import { MapLoadingScreen } from "./MapLoadingScreen";
import { MapWelcomeModal } from "./MapWelcomeModal";
import { TimelineScrubber, type TimelineScrubberProps } from "./TimelineScrubber";
import { MapRealmProvider } from "./MapRealmContext";
import type { MapLayerType, ProjectionMode } from "~/lib/maps/map-config";
import type { ClimateKey } from "~/lib/maps/realm-map-settings";
import { MAP_DEFAULTS, mapHomeCenter } from "~/lib/maps/map-config";
import type { SelectedCountry, IxWorldMapRef, MapLayerData } from "./IxWorldMap";

import "maplibre-gl/dist/maplibre-gl.css";

import { useMapState } from "./hooks/useMapState";
import { useMapDataQueries } from "./hooks/useMapDataQueries";
import { getZoomBand } from "~/hooks/useMapDataBatched";
import { useRetryMapLayers } from "~/hooks/useMapLayerData";
import { useMapTour } from "./hooks/useMapTour";
import { TourHUD } from "./components/TourHUD";
import { MapFailureOverlay, MapLoadError } from "./components/MapNotices";
import { MapInfoPanels } from "./components/MapInfoPanels";
import { useHistoricalMapLayers } from "./hooks/useHistoricalMapLayers";
import { isIxnayView } from "~/lib/realms/realm-ids";
import {
  useArtModeLabels,
  useRealmDefaultView,
  useRealmMapDisplay,
  useRealmRasterSelection,
} from "./hooks/useRealmMapDisplay";
import { RealmMapScale } from "./RealmMapScale";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";

const IxWorldMap = dynamic(() => import("./IxWorldMap"), {
  ssr: false,
  loading: () => <div className="bg-map-ocean absolute inset-0" />,
});

const MapEditorOverlay = dynamic(() => import("~/components/maps/editor/MapEditorOverlay"), {
  ssr: false,
});

const GenerateWorldOverlay = dynamic(
  () => import("~/components/maps/world/GenerateWorldOverlay").then((m) => m.GenerateWorldOverlay),
  { ssr: false }
);

interface MapContainerProps {
  className?: string;
  showControls?: boolean;
  showTools?: boolean; // Search + measure tools
  showPopup?: boolean;
  showLoading?: boolean; // Full-screen loading overlay
  initialLayers?: MapLayerType[];
  initialCountryId?: string;
  selectedCountryId?: string | null;
  initialCenter?: [number, number];
  initialZoom?: number;
  /** Camera tilt and rotation to open with (a shared 3D view: `?pitch=&bearing=`). */
  initialPitch?: number;
  initialBearing?: number;
  onCountrySelect?: (country: SelectedCountry | null) => void;
  forceFlatProjection?: boolean;
  controlledVisibleLayers?: Set<MapLayerType>;
  onToggleLayer?: (layer: MapLayerType) => void;
  hideEditButtons?: boolean;
  /** Exposes the live MapLibre instance so callers can attach overlays/editors. */
  onMapReady?: (map: import("maplibre-gl").Map | null) => void;
  /** Suppress country click-to-select + flyTo (e.g. while a border editor owns clicks). */
  disableCountrySelect?: boolean;
  /** Realm slug to show (`?realm=`); undefined = the viewer's realm. Editors opened here edit it too. */
  realm?: string;
}

type MapState = ReturnType<typeof useMapState>;
type MapPin = ReturnType<typeof useMapPinInfo>;

const whenTrue = <T,>(condition: boolean, value: T) => (condition ? value : undefined);

const selectedMapId = (country: SelectedCountry | null) => country?.countryId || country?.featureId;

/** `sidePanelOpen`: a right-hand side panel (desktop) / bottom sheet (mobile) is showing. */
function getPanelFlags(allowed: boolean, country: unknown, feature: unknown) {
  const countryPanelOpen = allowed && !!country && !feature;
  const featurePanelOpen = allowed && !!feature;
  return {
    countryPanelOpen,
    featurePanelOpen,
    sidePanelOpen: countryPanelOpen || featurePanelOpen,
  };
}

interface MapEditorsProps {
  state: MapState;
  mapLayers: MapLayerData[];
  realm: string | undefined;
  historicalYear: number | null;
  /** The world map's MapLibre instance, once it is ready */
  mapInstance: MapLibreMap | null;
  onCloseWorldEditor: () => void;
}

function MapEditors({
  state,
  mapLayers,
  realm,
  historicalYear,
  mapInstance,
  onCloseWorldEditor,
}: MapEditorsProps) {
  const shared = { mapLayers, historicalYear, mapInstance };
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
          <MapEditorOverlay isWorldMode onExit={onCloseWorldEditor} {...shared} />
        )}
      </MapRealmProvider>
    </>
  );
}

interface MapToolbarsProps {
  state: MapState;
  pin: MapPin;
  mapRef: RefObject<IxWorldMapRef | null>;
  measureToolRef: RefObject<MeasureToolRef | null>;
  showControls: boolean;
  toolsVisible: boolean;
  tourIdle: boolean;
  visibleLayers: Set<MapLayerType>;
  onToggleLayer: (layer: MapLayerType) => void;
  hasCountry: boolean;
  isAdmin: boolean;
  /** The viewer edits this realm's map (its founder or a map officer): offer the world editor. */
  canEditRealmMap: boolean;
  hideEditButtons: boolean;
  onEditMap: () => void;
  onOpenWorldEditor: () => void;
  projectionMode: ProjectionMode;
  onProjectionChange: (mode: ProjectionMode) => void;
  /** The realm's planet radius (km), for the measure tool. */
  radiusKm: number | undefined;
  /** The realm's vector layer types (undefined on Ixnay: every switch), climate key and raster art switches. */
  layerTypes: readonly string[] | undefined;
  climateKey: ClimateKey | null | undefined;
  raster: RasterControls | undefined;
  /** The realm has an elevation model: offer the 3D terrain settings. */
  hasTerrain: boolean;
}

function MapToolbars({
  state,
  pin,
  mapRef,
  measureToolRef,
  showControls,
  toolsVisible,
  tourIdle,
  visibleLayers,
  onToggleLayer,
  hasCountry,
  isAdmin,
  canEditRealmMap,
  hideEditButtons,
  onEditMap,
  onOpenWorldEditor,
  projectionMode,
  onProjectionChange,
  radiusKm,
  layerTypes,
  climateKey,
  raster,
  hasTerrain,
}: MapToolbarsProps) {
  const isMobile = useIsMobile();
  const editAllowed = !hideEditButtons && !state.isEditing && !state.isWorldEditing;
  const toggleMeasure = () => measureToolRef.current?.toggle();
  return (
    <>
      {showControls && tourIdle && (
        <MapControls
          variant={isMobile ? "mobile" : "desktop"}
          visibleLayers={visibleLayers}
          onToggleLayer={onToggleLayer}
          overlayVisibility={state.overlayVisibility}
          onToggleOverlay={state.toggleOverlay}
          labelsVisible={state.labelsVisible}
          onToggleLabels={state.toggleLabels}
          isMeasuring={state.isMeasuring}
          onToggleMeasure={toggleMeasure}
          isPinActive={pin.isPinToolActive}
          onTogglePin={pin.togglePinTool}
          toolsVisible={toolsVisible}
          canEdit={editAllowed && hasCountry}
          onEditMap={onEditMap}
          showWorldEditor={editAllowed && (isAdmin || canEditRealmMap)}
          onOpenWorldEditor={onOpenWorldEditor}
          layerTypes={layerTypes}
          climateKey={climateKey}
          raster={raster}
          projectionMode={projectionMode}
          onProjectionChange={onProjectionChange}
          hasTerrain={hasTerrain}
        />
      )}

      {toolsVisible && !state.isEditing && !state.isWorldEditing && (
        <MeasureTool
          ref={measureToolRef}
          mapRef={mapRef}
          onActiveChange={state.setIsMeasuring}
          headless
          radiusKm={radiusKm}
        />
      )}
    </>
  );
}

interface MapOverlaysProps {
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
function MapOverlays({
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
  const failed = state.webglError || (state.mapLoadTimeout && !state.mapEngineReady);
  return (
    <>
      {showLoading && <MapLoadingScreen isReady={mapReady} />}

      {showControls && (
        <MapWelcomeModal
          isMapReady={mapReady}
          onStartTour={tourAvailable ? tour.startTour : undefined}
          isOpen={isWelcomeOpen}
          onClose={onCloseWelcome}
        />
      )}

      {!tourIdle && <TourHUD {...tour} />}

      {/* Historical timeline scrubber (read-only). Collapsed to a pill until opened; hidden on
          mobile while the bottom sheet is up and shifted clear of the desktop side panel. */}
      {showControls && tourIdle && !state.isEditing && !state.isWorldEditing && (
        <TimelineScrubber
          {...historical}
          className={sidePanelOpen ? "max-sm:hidden sm:right-[25rem]" : undefined}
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

export function MapContainer({
  className = "",
  showControls = true,
  showTools,
  showPopup = true,
  showLoading = true,
  initialLayers,
  initialCountryId,
  selectedCountryId,
  initialCenter,
  initialZoom,
  initialPitch,
  initialBearing,
  onCountrySelect,
  forceFlatProjection = false,
  controlledVisibleLayers,
  onToggleLayer,
  hideEditButtons = false,
  onMapReady,
  disableCountrySelect = false,
  realm,
}: MapContainerProps) {
  const retryMapLayers = useRetryMapLayers();
  const isAdmin = useIsAdmin();
  const toolsVisible = showTools ?? showControls;
  const mapRef = useRef<IxWorldMapRef>(null);
  const measureToolRef = useRef<MeasureToolRef>(null);

  useMapLiveSync(realm);

  // On unmount the caller hears that the map is gone
  const reportMapGone = useEffectEvent(() => onMapReady?.(null));
  useEffect(() => () => reportMapGone(), []);

  const pin = useMapPinInfo(realm);

  const { data: userProfile } = api.users.getProfile.useQuery(undefined, {
    staleTime: 5 * 60_000,
    retry: false,
  });
  const userCountryId = userProfile?.countryId ?? null;
  // Ocean labels, the prime meridian, the home view and the guided tour describe Ixnay only (AT-2).
  const ixnay = isIxnayView(realm, userProfile?.country?.realmId);
  // The realm's planet radius, default view, base image, credit line, raster art and climate key
  const realmDisplay = useRealmMapDisplay(realm);
  // Its raster art: a base map (art mode while one is shown) and overlays
  const raster = useRealmRasterSelection(realmDisplay);
  const { layers: rasterLayers, selection: rasterSelection, setBase, toggleOverlay } = raster;
  const rasterRealmId = realmDisplay?.realmId;
  const rasterControls: RasterControls | undefined =
    rasterRealmId && rasterLayers.length > 0
      ? {
          realmId: rasterRealmId,
          layers: rasterLayers,
          selection: rasterSelection,
          onBaseChange: setBase,
          onToggleOverlay: toggleOverlay,
        }
      : undefined;

  // Loaded layers, read lazily by click handlers (pin tool, neighbour lookup). The layers are
  // fetched after useMapState runs, so they are handed over through a ref-backed getter.
  const mapLayersRef = useRef<MapLayerData[]>([]);
  const getMapLayers = () => mapLayersRef.current;

  const state = useMapState({
    userCountryId,
    onCountrySelect,
    mapRef,
    getMapLayers,
    isPinToolActive: pin.isPinToolActive,
    pinPosition: pin.pinPosition,
    dropPin: pin.dropPin,
    clearPin: pin.clearPin,
  });
  const { selectedCountry, setMapEngineReady, setProjectionMode, isEditing } = state;

  // `?edit` (or the legacy `?editor=labels` / `?editor=world`, from links): open the world editor once the map is up.
  const searchParams = useSearchParams();
  const openEditorFromLink = wantsRealmMapEditor(searchParams);
  // `?generate` (or the legacy `?editor=world`): the Generate world page runs over the live map instead
  const generatingWorld = wantsRealmWorldEditor(searchParams);
  const mayEditRealmMap = isAdmin || !!realmDisplay?.canEdit;
  const openedEditor = useRef(false);
  const { mapEngineReady, setIsWorldEditing } = state;
  useEffect(() => {
    if (openedEditor.current || !openEditorFromLink || !mayEditRealmMap || !mapEngineReady) return;
    openedEditor.current = true;
    setIsWorldEditing(true);
  }, [openEditorFromLink, mayEditRealmMap, mapEngineReady, setIsWorldEditing]);

  // The address carries `edit` while the world editor is open, so it can be shared and reloaded.
  const router = useRouter();
  const pathname = usePathname();
  const setEditorAddress = (open: boolean) => {
    const query = mapQueryWithEditor(searchParams.toString(), open);
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const openWorldEditor = () => {
    state.handleOpenWorldEditor();
    setEditorAddress(true);
  };
  const closeWorldEditor = () => {
    setIsWorldEditing(false);
    setEditorAddress(false);
  };
  const exitWorldGenerator = () => {
    const query = mapQueryWithoutWorldGenerator(searchParams.toString());
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const {
    mapLayers,
    toggleLayer,
    visibleLayers,
    overlayFeatures,
    capitalsGeoJson,
    topCountrySet,
    isPreloading,
    overlayData,
    error,
    tileSource,
  } = useMapDataQueries({
    realm,
    initialLayers,
    currentZoom: state.currentZoom,
    initialCountryId,
    selectedCountryId,
    overlayVisibility: state.overlayVisibility,
    mapEngineReady: state.mapEngineReady,
    setMapLoadTimeout: state.setMapLoadTimeout,
    mapRef,
    setSelectedCountry: state.setSelectedCountry,
    onCountrySelect,
    selectedCountry,
  });

  useEffect(() => {
    mapLayersRef.current = mapLayers;
  }, [mapLayers]);

  const effectiveVisibleLayers = controlledVisibleLayers ?? visibleLayers;
  const effectiveToggleLayer = onToggleLayer ?? toggleLayer;
  useArtModeLabels(raster.artMode, effectiveVisibleLayers, effectiveToggleLayer);

  const deferredOverlayData = useDeferredValue(overlayData);

  // A shared 3D view opens tilted, once the map is up
  const tiltedOnce = useRef(false);
  useEffect(() => {
    if (tiltedOnce.current || !state.mapEngineReady) return;
    tiltedOnce.current = true;
    if (initialPitch || initialBearing) {
      mapRef.current?.getMap()?.jumpTo({ pitch: initialPitch ?? 0, bearing: initialBearing ?? 0 });
    }
  }, [state.mapEngineReady, initialPitch, initialBearing]);

  useRealmDefaultView(mapRef, realmDisplay, {
    mapReady: state.mapEngineReady,
    explicitView: !!initialCenter || initialZoom !== undefined || !!initialCountryId,
  });

  const tour = useMapTour({
    mapRef,
    projectionMode: state.projectionMode,
    setProjectionMode,
    setSelectedCountry: state.setSelectedCountry,
    mapLayers,
  });

  const { activeMapLayers, historicalIxTime, setHistoricalIxTime, historicalYear } =
    useHistoricalMapLayers(mapLayers, controlledVisibleLayers, realm);

  // Parent control state for the welcome & help modal
  const [isWelcomeOpen, setIsWelcomeOpen] = useState<boolean | undefined>(undefined);

  // The world map's instance, for the editors and the scale: state, so a render reads it (set when the map is ready)
  const [mapInstance, setMapInstance] = useState<MapLibreMap | null>(null);

  // Stable callbacks for the memoised IxWorldMap (the compiler keeps them): a new function each
  // render re-rendered the map component (and re-ran all four of its layer hooks).
  const onMapReadyRef = useRef(onMapReady);
  useEffect(() => {
    onMapReadyRef.current = onMapReady;
  }, [onMapReady]);
  const handleMapReady = () => {
    const map = mapRef.current?.getMap() ?? null;
    setMapEngineReady(true);
    setMapInstance(map);
    onMapReadyRef.current?.(map);
  };

  // Only the zoom band matters to data loading, so ignore zoom changes inside a band
  // instead of re-rendering the whole container after every zoom gesture.
  const { setCurrentZoom } = state;
  const handleZoomChange = (zoom: number) =>
    setCurrentZoom((prev) =>
      prev !== undefined && getZoomBand(prev) === getZoomBand(zoom) ? prev : zoom
    );

  const handleOpenWelcome = () => setIsWelcomeOpen(true);
  const noopProjectionChange = () => {};
  const effectiveProjection = forceFlatProjection ? "mercator" : state.projectionMode;
  const handleProjectionChange = forceFlatProjection ? noopProjectionChange : setProjectionMode;

  const { handleOpenMyEditor } = state;
  const notify = useNotify();
  const handleOpenMyEditorWithUser = () => {
    if (userCountryId) {
      handleOpenMyEditor();
    } else {
      notify.warning(
        "You need a country to edit the map",
        "Create or claim one from MyCountry first."
      );
    }
  };

  const homeCenter = realmDisplay?.defaultView?.center ?? mapHomeCenter(ixnay);
  // The realm's elevation model draws the relief on the GPU (hillshade, colour relief, 3D terrain)
  const demLayer = rasterLayers.find((l) => l.kind === "dem") ?? null;
  const terrain = useTerrainPrefs();
  const resetView = () =>
    mapRef.current
      ?.getMap()
      ?.flyTo({
        center: homeCenter,
        zoom: MAP_DEFAULTS.zoom,
        pitch: 0,
        bearing: 0,
        duration: 1200,
      });
  const toggleMeasure = () => measureToolRef.current?.toggle();
  // "What's here": the pin tool's readout for a point, read against the loaded layers
  const whatsHere = (lng: number, lat: number) => {
    if (!pin.isPinToolActive) pin.togglePinTool();
    pin.dropPin(lng, lat, Object.fromEntries(mapLayersRef.current.map((l) => [l.type, l.data])));
  };
  const editAllowed = toolsVisible && !hideEditButtons && !isEditing && !state.isWorldEditing;
  const onEditMapHere = whenTrue(editAllowed && !!userCountryId, handleOpenMyEditor);
  const onOpenWorldEditor = whenTrue(editAllowed && mayEditRealmMap, openWorldEditor);
  const mapArea = useMapContextArea({
    mapRef,
    visibleLayers: effectiveVisibleLayers,
    onWhatsHere: whatsHere,
    onMeasureFrom: (start) => measureToolRef.current?.startAt(start),
    onSelectCountry: state.handleCountryClick,
    onResetView: resetView,
    onEditMap: onEditMapHere,
    onOpenWorldEditor,
  });

  if (error) {
    return <MapLoadError className={className} message={error.message} onRetry={retryMapLayers} />;
  }

  const { countryPanelOpen, featurePanelOpen, sidePanelOpen } = getPanelFlags(
    showPopup && !pin.isPinToolActive && !isEditing,
    selectedCountry,
    state.selectedFeature
  );

  const tourIdle = tour.tourState === "idle";
  const mapReady = !isPreloading && state.mapEngineReady;

  return (
    <div className={`absolute inset-0 pb-[env(safe-area-inset-bottom)] ${className}`}>
      {toolsVisible && !generatingWorld && tourIdle && (
        <MapsHalo
          realm={realm}
          projectionMode={effectiveProjection}
          onProjectionChange={handleProjectionChange}
          labelsVisible={state.labelsVisible}
          onToggleLabels={state.toggleLabels}
          onToggleMeasure={toggleMeasure}
          onTogglePin={pin.togglePinTool}
          onResetView={resetView}
          onOpenHelp={handleOpenWelcome}
          onSearchResult={state.handleSearchResult}
          onStartTour={whenTrue(ixnay, tour.startTour)}
          onEditMap={onEditMapHere}
          onOpenWorldEditor={onOpenWorldEditor}
          terrainOn={whenTrue(!!demLayer, terrain.mode !== "off")}
          onToggleTerrain={toggleTerrain}
        />
      )}
      {/* The map itself answers right-clicks (MapContextMenu), except while an editor owns them; the
          controls and panels around it keep the ordinary menu */}
      <div
        className="absolute inset-0"
        {...(toolsVisible && !generatingWorld && !isEditing && !state.isWorldEditing
          ? mapArea
          : {})}
      >
        <IxWorldMap
          ref={mapRef}
          layers={activeMapLayers}
          capitals={capitalsGeoJson}
          overlayFeatures={overlayFeatures}
          overlayVisibility={state.overlayVisibility}
          onCountryClick={whenTrue(tourIdle && !disableCountrySelect, state.handleCountryClick)}
          onCountryHover={whenTrue(tourIdle, state.handleCountryHover)}
          onMapClick={state.handleMapClick}
          onFeatureClick={whenTrue(tourIdle, state.handleFeatureClick)}
          onReady={handleMapReady}
          selectedCountryId={selectedMapId(selectedCountry)}
          isMeasuring={state.isMeasuring}
          geographyFilter={state.geographyFilter}
          projectionMode={effectiveProjection}
          topCountryNames={topCountrySet}
          labelsVisible={state.labelsVisible}
          onZoomChange={handleZoomChange}
          initialCenter={initialCenter}
          initialZoom={initialZoom}
          overlayData={deferredOverlayData}
          onRouteClick={state.setSelectedRouteId}
          showOceanLabels={ixnay}
          ixnay={ixnay}
          baseImageUrl={realmDisplay?.baseImage}
          tileSource={tileSource}
          rasterRealmId={realmDisplay?.realmId}
          rasterLayers={
            demLayer ? raster.shown.filter((l) => l.id !== RELIEF_LAYER_ID) : raster.shown
          }
          artMode={raster.artMode}
          demLayer={demLayer}
          hillshade={rasterSelection.overlays.includes(RELIEF_LAYER_ID)}
          terrain={terrain}
        />
      </div>

      <MapToolbars
        state={state}
        pin={pin}
        mapRef={mapRef}
        measureToolRef={measureToolRef}
        showControls={showControls && !generatingWorld}
        toolsVisible={toolsVisible}
        tourIdle={tourIdle}
        visibleLayers={effectiveVisibleLayers}
        onToggleLayer={effectiveToggleLayer}
        hasCountry={!!userCountryId}
        isAdmin={isAdmin}
        canEditRealmMap={!!realmDisplay?.canEdit}
        hideEditButtons={hideEditButtons}
        onEditMap={handleOpenMyEditorWithUser}
        onOpenWorldEditor={openWorldEditor}
        projectionMode={effectiveProjection}
        onProjectionChange={handleProjectionChange}
        radiusKm={realmDisplay?.radiusKm}
        layerTypes={realmDisplay?.isIxnay ? undefined : realmDisplay?.layerTypes}
        climateKey={realmDisplay?.climateKey}
        raster={rasterControls}
        hasTerrain={!!demLayer}
      />

      {/* Bottom-left stack: analytics legend and the scale with the cursor's coordinates; hidden on
          mobile while the bottom sheet is up. */}
      <div
        className={`pointer-events-none absolute bottom-4 left-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-col-reverse items-start gap-2 sm:bottom-6 ${
          sidePanelOpen ? "max-sm:hidden" : ""
        }`}
      >
        {showControls && !generatingWorld && (
          <RealmMapScale
            map={state.mapEngineReady ? mapInstance : null}
            radiusKm={realmDisplay?.radiusKm ?? EARTH_RADIUS_KM}
          />
        )}
        <AnalyticsLegend overlayVisibility={state.overlayVisibility} overlayData={overlayData} />
      </div>

      {/* Keyboard navigation + bottom-right credits (suppressed while map editor owns shortcuts) */}
      {!state.isEditing && !state.isWorldEditing && (
        <MapKeyboardControls
          mapRef={mapRef}
          onEscapePress={state.handleEscapePress}
          projectionMode={effectiveProjection}
          onProjectionChange={handleProjectionChange}
          measureAvailable={toolsVisible}
          sidePanelOpen={sidePanelOpen}
          homeCenter={homeCenter}
          onToggleTerrain={whenTrue(!!demLayer, toggleTerrain)}
          attribution={realmDisplay?.attribution}
        />
      )}

      {/* Feature panels read the wiki of the realm this map shows */}
      <MapRealmProvider value={realm}>
        <MapInfoPanels
          state={state}
          pin={pin}
          mapRef={mapRef}
          countryPanelOpen={countryPanelOpen}
          featurePanelOpen={featurePanelOpen}
          canEdit={!!userCountryId}
        />
      </MapRealmProvider>

      <MapOverlays
        state={state}
        tour={tour}
        tourAvailable={ixnay}
        showLoading={showLoading}
        showControls={showControls && !generatingWorld}
        mapReady={mapReady}
        isWelcomeOpen={isWelcomeOpen}
        onCloseWelcome={() => setIsWelcomeOpen(false)}
        historical={{ value: historicalIxTime, onChange: setHistoricalIxTime, realm }}
        sidePanelOpen={sidePanelOpen}
      />

      <MapEditors
        state={state}
        mapLayers={mapLayers}
        realm={realm}
        historicalYear={historicalYear}
        mapInstance={mapInstance}
        onCloseWorldEditor={closeWorldEditor}
      />

      {generatingWorld && state.mapEngineReady && (
        <GenerateWorldOverlay map={mapInstance} onExit={exitWorldGenerator} />
      )}
    </div>
  );
}
