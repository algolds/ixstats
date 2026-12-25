"use client";

import {
  useRef,
  useState,
  useEffect,
  useEffectEvent,
  useDeferredValue,
  type ReactNode,
} from "react";
import type { Feature } from "geojson";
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
import type { RasterControls } from "./MapControls";
import { MapsHalo } from "~/components/halo/plugins/maps/MapsHalo";
import { useMapContextArea, type MapContextHere } from "./MapContextMenu";
import { toggleTerrain, useTerrainPrefs } from "./hooks/useTerrainPrefs";
import { RELIEF_LAYER_ID } from "~/lib/maps/raster-tiles";
import { overlaysByCategory } from "~/lib/maps/overlay-registry";
import { territoryCountryId, visiblePage } from "~/lib/maps/country-card-state";
import { mappedIds, RELATION_COLORS } from "~/lib/maps/relation-groups";
import { withTerritory } from "~/lib/maps/territory-overlays";
import { AnalyticsLegend } from "./AnalyticsLegend";
import type { MeasureToolRef } from "./MeasureTool";
import { MapKeyboardControls } from "./MapKeyboardControls";
import { MapRealmProvider } from "./MapRealmContext";
import type { MapLayerType, ProjectionMode } from "~/lib/maps/map-config";
import { MAP_DEFAULTS, mapHomeCenter } from "~/lib/maps/map-config";
import type { RealmMapStyle } from "~/lib/maps/realm-map-styles";
import type { SelectedCountry, IxWorldMapRef, MapLayerData } from "./IxWorldMap";

import "maplibre-gl/dist/maplibre-gl.css";

import { useMapState } from "./hooks/useMapState";
import { useMapDataQueries } from "./hooks/useMapDataQueries";
import { getZoomBand } from "~/hooks/useMapDataBatched";
import { useRetryMapLayers } from "~/hooks/useMapLayerData";
import { useMapTour } from "./hooks/useMapTour";
import { MapLoadError } from "./components/MapNotices";
import { MapInfoPanels } from "./components/MapInfoPanels";
import { MapViewControls } from "./components/MapViewControls";
import { MapStatusPills } from "./components/MapStatusPills";
import { resolveMapInspectorContext } from "./components/resolve-map-inspector";
import { MapEditors, MapOverlays, MapToolbars } from "./components/MapContainerChrome";
import { useRelationFit } from "./hooks/useRelationFit";
import type { RelationHighlight } from "./hooks/useRelationHighlights";
import { useRelationRows } from "./hooks/useRelationRows";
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

const GenerateWorldOverlay = dynamic(
  () => import("~/components/maps/world/GenerateWorldOverlay").then((m) => m.GenerateWorldOverlay),
  { ssr: false }
);

interface MapContainerProps {
  className?: string;
  showControls?: boolean;
  showTools?: boolean; // Halo's map commands and search, and the measure tools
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
  /** Resolved saved map style (palette, label font, grid) applied to the live MapLibre viewer. */
  activeStyle?: RealmMapStyle | null;
}

const OVERLAY_GROUPS = overlaysByCategory();
/** Viewer analytics/choropleth overlay ids muted while the World Editor is active. */
const ANALYTICS_OVERLAY_KEYS: readonly string[] = [
  ...(OVERLAY_GROUPS.fill ?? []),
  ...(OVERLAY_GROUPS.analytics ?? []),
].map((o) => o.id);

function maskAnalyticsOverlays(
  vis: Record<string, boolean>,
  active: boolean
): Record<string, boolean> {
  if (!active) return vis;
  const next = { ...vis };
  for (const key of ANALYTICS_OVERLAY_KEYS) next[key] = false;
  return next;
}

const NO_FEATURES: Feature[] = [];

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
  activeStyle = null,
}: MapContainerProps) {
  const retryMapLayers = useRetryMapLayers();
  const isAdmin = useIsAdmin();
  const toolsVisible = showTools ?? showControls;
  const mapRef = useRef<IxWorldMapRef>(null);
  const measureToolRef = useRef<MeasureToolRef>(null);
  const worldCountryClickRef = useRef<((country: SelectedCountry | null) => void) | null>(null);
  // The world editor's right-click items, registered by its overlay while it is open
  const worldContextItemsRef = useRef<((here: MapContextHere) => ReactNode) | null>(null);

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
  // Ocean labels, the prime meridian, the home view and the guided tour describe Ixnay only.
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
    realm,
    userCountryId,
    showPopup,
    onCountrySelect,
    mapRef,
    getMapLayers,
    isPinToolActive: pin.isPinToolActive,
    pinPosition: pin.pinPosition,
    dropPin: pin.dropPin,
    clearPin: pin.clearPin,
    deactivatePinTool: pin.deactivatePinTool,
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
  // The world editor opens flat; closing it gives the map back the projection it had.
  const projectionBeforeEditor = useRef<ProjectionMode | null>(null);
  const openWorldEditorState = () => {
    pin.deactivatePinTool();
    state.setIsMeasuring(false);
    if (projectionBeforeEditor.current === null) {
      projectionBeforeEditor.current = state.projectionMode;
    }
    setProjectionMode("mercator");
    const map = mapRef.current?.getMap();
    if (map && (map.getPitch() > 0 || map.getBearing() !== 0)) {
      map.jumpTo({ pitch: 0, bearing: 0 });
    }
    state.handleOpenWorldEditor();
  };
  const openEditorFromLinkEvent = useEffectEvent(() => {
    openWorldEditorState();
  });
  useEffect(() => {
    if (!openEditorFromLink) {
      openedEditor.current = false;
      return;
    }
    if (openedEditor.current || !mayEditRealmMap || !mapEngineReady) return;
    openedEditor.current = true;
    openEditorFromLinkEvent();
  }, [openEditorFromLink, mayEditRealmMap, mapEngineReady]);

  // The address carries `edit` while the world editor is open, so it can be shared and reloaded.
  const router = useRouter();
  const pathname = usePathname();
  const setEditorAddress = (open: boolean) => {
    const query = mapQueryWithEditor(searchParams.toString(), open);
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const openWorldEditor = () => {
    openedEditor.current = true;
    openWorldEditorState();
    setEditorAddress(true);
  };
  const closeWorldEditor = () => {
    setIsWorldEditing(false);
    setProjectionMode(projectionBeforeEditor.current ?? "dynamic");
    projectionBeforeEditor.current = null;
    setWorldEditorUi({ selectedCountryId: null, interactionMode: "select" });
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
    overlayLoad,
    capitalsGeoJson,
    topCountrySet,
    isPreloading,
    overlayData,
    overlayRetries,
    error,
    tileSource,
  } = useMapDataQueries({
    realm,
    initialLayers,
    currentZoom: state.currentZoom,
    needsDetail: state.card.view !== null && visiblePage(state.card.view) === "state",
    initialCountryId,
    selectedCountryId,
    overlayVisibility: state.overlayVisibility,
    mapEngineReady: state.mapEngineReady,
    setMapLoadTimeout: state.setMapLoadTimeout,
    mapRef,
    flyToNation: state.flyToNation,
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
  const [worldEditorUi, setWorldEditorUi] = useState<{
    selectedCountryId: string | null;
    interactionMode: "select" | "drawing";
  }>({ selectedCountryId: null, interactionMode: "select" });
  // The Relations page's open group, highlighted also while a city or route panel covers the card
  const anyEditing = isEditing || state.isWorldEditing;
  const cardView = state.card.view;
  const relations = useRelationRows(cardView);
  const political = mapLayers.find((l) => l.type === "political")?.data.features ?? NO_FEATURES;
  useRelationFit({
    view: cardView,
    relations,
    paused: anyEditing,
    political,
    map: mapInstance,
    mapRef,
  });
  const relationHighlight =
    cardView && !anyEditing && relations.sections.length > 0
      ? JSON.stringify({
          ...relations.targets,
          color: RELATION_COLORS[cardView.group],
        } satisfies RelationHighlight)
      : null;

  const handleWorldEditorUiChange = (next: {
    selectedCountryId: string | null;
    interactionMode: "select" | "drawing";
  }) => {
    setWorldEditorUi((prev) =>
      prev.selectedCountryId === next.selectedCountryId &&
      prev.interactionMode === next.interactionMode
        ? prev
        : next
    );
  };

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
    mapRef.current?.getMap()?.flyTo({
      center: homeCenter,
      zoom: MAP_DEFAULTS.zoom,
      pitch: 0,
      bearing: 0,
      duration: 1200,
    });
  const toggleMeasure = () => measureToolRef.current?.toggle();
  // Pin and Measure both own the map's clicks, so starting one stops the other
  const togglePin = () => {
    if (!pin.isPinToolActive && state.isMeasuring) toggleMeasure();
    pin.togglePinTool();
  };
  const handleMeasuringChange = (active: boolean) => {
    if (active) pin.deactivatePinTool();
    state.setIsMeasuring(active);
  };
  const goToMyNation = () => {
    const own = mapLayersRef.current
      .find((l) => l.type === "political")
      ?.data?.features.find((f) => f.properties?._countryId === userCountryId)?.properties;
    if (own) {
      pin.deactivatePinTool();
      state.selectNation({
        featureId: String(own._id),
        displayName: String(own._displayName ?? ""),
        countryId: userCountryId,
        centroidLng: own._centroidLng,
        centroidLat: own._centroidLat,
      });
    } else if (userProfile?.country?.realmId !== realmDisplay?.realmId) {
      router.push(`${pathname}?country=${userCountryId}`);
    } else {
      notify.info("Your nation has no territory on this map yet");
    }
  };
  // "What's here": the pin tool's readout for a point, read against the loaded layers
  const whatsHere = (lng: number, lat: number) => {
    if (!pin.isPinToolActive) togglePin();
    pin.dropPin(lng, lat, Object.fromEntries(mapLayersRef.current.map((l) => [l.type, l.data])));
  };
  const editAllowed = toolsVisible && !hideEditButtons && !isEditing && !state.isWorldEditing;
  const onEditMapHere = whenTrue(editAllowed && !!userCountryId, handleOpenMyEditor);
  const onOpenWorldEditor = editAllowed && mayEditRealmMap ? openWorldEditor : undefined;
  const mapArea = useMapContextArea({
    mapRef,
    visibleLayers: effectiveVisibleLayers,
    onWhatsHere: state.isWorldEditing ? undefined : whatsHere,
    onMeasureFrom: state.isWorldEditing
      ? undefined
      : (start) => measureToolRef.current?.startAt(start),
    onSelectCountry: state.handleCountryClick,
    onResetView: resetView,
    onEditMap: onEditMapHere,
    onOpenWorldEditor,
    editorItems: state.isWorldEditing
      ? (here) => worldContextItemsRef.current?.(here) ?? null
      : undefined,
  });

  if (error) {
    return <MapLoadError className={className} message={error.message} onRetry={retryMapLayers} />;
  }

  const { countryPanelOpen, featurePanelOpen } = getPanelFlags(
    showPopup && !pin.isPinToolActive && !isEditing && !state.isWorldEditing,
    selectedCountry,
    state.selectedFeature
  );
  const sidePanelOpen =
    !isEditing &&
    !state.isWorldEditing &&
    resolveMapInspectorContext({
      pinOpen: Boolean(pin.isPinToolActive && pin.pinPosition),
      routeOpen: Boolean(state.selectedRouteId),
      featureOpen: Boolean(featurePanelOpen && state.selectedFeature),
      countryOpen: Boolean(countryPanelOpen && selectedCountry),
    }) !== "none";

  const tourIdle = tour.tourState === "idle";
  const mapReady = !isPreloading && state.mapEngineReady;
  // The State page shows its nation's provinces and cities, also while a city or route panel covers the card.
  // An editor gets the viewer's own layers back.
  const territoryId = anyEditing ? null : territoryCountryId(state.card.view);
  const effectiveOverlayVisibility = withTerritory(
    maskAnalyticsOverlays(state.overlayVisibility, state.isWorldEditing),
    territoryId !== null
  );

  return (
    <div className={`absolute inset-0 pb-[env(safe-area-inset-bottom)] ${className}`}>
      {toolsVisible && !generatingWorld && tourIdle && !anyEditing && (
        <MapsHalo
          realm={realm}
          projectionMode={effectiveProjection}
          onProjectionChange={handleProjectionChange}
          labelsVisible={state.labelsVisible}
          onToggleLabels={state.toggleLabels}
          onToggleMeasure={toggleMeasure}
          onTogglePin={togglePin}
          onGoToMyNation={userCountryId ? goToMyNation : undefined}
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
        className={`absolute inset-0 ${anyEditing ? "[&_.maplibregl-ctrl-attrib]:hidden" : ""}`}
        {...(toolsVisible && !generatingWorld && !isEditing ? mapArea : {})}
      >
        <IxWorldMap
          ref={mapRef}
          layers={activeMapLayers}
          capitals={capitalsGeoJson}
          overlayFeatures={overlayFeatures}
          overlayVisibility={effectiveOverlayVisibility}
          territoryFocusId={territoryId}
          relationHighlight={relationHighlight}
          onCountryClick={
            tourIdle && !disableCountrySelect && !isEditing
              ? (country: SelectedCountry | null) => {
                  if (state.isWorldEditing) {
                    worldCountryClickRef.current?.(country);
                    return;
                  }
                  state.handleCountryClick(country);
                }
              : undefined
          }
          onCountryHover={whenTrue(tourIdle && !anyEditing, state.handleCountryHover)}
          onMapClick={!anyEditing ? state.handleMapClick : undefined}
          onFeatureClick={whenTrue(tourIdle && !anyEditing, state.handleFeatureClick)}
          onReady={handleMapReady}
          selectedCountryId={
            state.isWorldEditing ? worldEditorUi.selectedCountryId : selectedMapId(selectedCountry)
          }
          editorInteractionMode={state.isWorldEditing ? worldEditorUi.interactionMode : undefined}
          isMeasuring={state.isMeasuring}
          isPinToolActive={pin.isPinToolActive}
          geographyFilter={state.isWorldEditing ? null : state.geographyFilter}
          projectionMode={effectiveProjection}
          topCountryNames={topCountrySet}
          labelsVisible={state.labelsVisible}
          onZoomChange={handleZoomChange}
          initialCenter={initialCenter}
          initialZoom={initialZoom}
          overlayData={deferredOverlayData}
          onRouteClick={
            !anyEditing && !state.isMeasuring && !pin.isPinToolActive
              ? state.handleRouteClick
              : undefined
          }
          showOceanLabels={ixnay}
          ixnay={ixnay}
          baseImageUrl={realmDisplay?.baseImage}
          tileSource={tileSource}
          rasterRealmId={realmDisplay?.realmId}
          rasterLayers={
            demLayer ? raster.shown.filter((l) => l.id !== RELIEF_LAYER_ID) : raster.shown
          }
          artMode={raster.artMode}
          terrainStyle={raster.terrainStyle}
          demLayer={demLayer}
          hillshade={rasterSelection.overlays.includes(RELIEF_LAYER_ID)}
          terrain={
            state.isWorldEditing ? { mode: "off", exaggeration: terrain.exaggeration } : terrain
          }
          activeStyle={activeStyle}
        />
      </div>

      <MapToolbars
        state={state}
        pin={pin}
        mapRef={mapRef}
        measureToolRef={measureToolRef}
        onTogglePin={togglePin}
        onMeasuringChange={handleMeasuringChange}
        showControls={showControls && !generatingWorld}
        toolsVisible={toolsVisible}
        tourIdle={tourIdle}
        visibleLayers={effectiveVisibleLayers}
        onToggleLayer={effectiveToggleLayer}
        overlayVisibility={effectiveOverlayVisibility}
        hasCountry={!!userCountryId}
        isAdmin={isAdmin}
        canEditRealmMap={!!realmDisplay?.canEdit}
        hideEditButtons={hideEditButtons}
        onEditMap={handleOpenMyEditorWithUser}
        onOpenWorldEditor={openWorldEditor}
        radiusKm={realmDisplay?.radiusKm}
        layerTypes={realmDisplay?.isIxnay ? undefined : realmDisplay?.layerTypes}
        climateKey={realmDisplay?.climateKey}
        climateColors={realmDisplay?.climateColors}
        raster={rasterControls}
      />

      {showControls && !generatingWorld && tourIdle && !anyEditing && mapInstance && (
        <MapViewControls
          map={mapInstance}
          onGoToMyNation={toolsVisible && userCountryId ? goToMyNation : undefined}
          sidePanelOpen={sidePanelOpen}
        />
      )}

      {/* Bottom-left stack: analytics legend and the scale with the cursor's coordinates; hidden while
          the editor chrome occupies the left edge (EditorCanvas portals RealmMapScale into the canvas). */}
      {!state.isEditing && !state.isWorldEditing && (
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
          <AnalyticsLegend
            overlayVisibility={state.overlayVisibility}
            overlayData={overlayData}
            overlayRetries={overlayRetries}
          />
        </div>
      )}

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

      {/* Bottom-center dismissable HUD pills */}
      {toolsVisible && !generatingWorld && tourIdle && !anyEditing && (
        <MapStatusPills
          geographyFilter={state.geographyFilter}
          onClearGeographyFilter={() => state.setGeographyFilter(null)}
          historicalYear={historicalYear}
          onReturnToPresent={() => setHistoricalIxTime(null)}
          sidePanelOpen={sidePanelOpen}
        />
      )}

      {/* Feature panels read the wiki of the realm this map shows (unmounted while editing) */}
      {!anyEditing && (
        <MapRealmProvider value={realm}>
          <MapInfoPanels
            state={state}
            pin={pin}
            mapRef={mapRef}
            overlayFeatures={overlayFeatures}
            overlayLoad={overlayLoad}
            mappedIds={mappedIds(political)}
            countryPanelOpen={countryPanelOpen}
            featurePanelOpen={featurePanelOpen}
            userCountryId={userCountryId}
            isAdmin={isAdmin}
          />
        </MapRealmProvider>
      )}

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
        projectionMode={effectiveProjection}
        onProjectionChange={handleProjectionChange}
        hasTerrain={!!demLayer}
        worldCountryClickRef={worldCountryClickRef}
        worldContextItemsRef={worldContextItemsRef}
        sharedVisibleLayers={effectiveVisibleLayers}
        onToggleSharedLayer={effectiveToggleLayer}
        onWorldEditorUiChange={handleWorldEditorUiChange}
        onCloseWorldEditor={closeWorldEditor}
      />

      {generatingWorld && state.mapEngineReady && (
        <GenerateWorldOverlay map={mapInstance} onExit={exitWorldGenerator} />
      )}
    </div>
  );
}
