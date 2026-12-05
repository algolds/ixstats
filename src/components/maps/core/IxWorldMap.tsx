"use client";
import {
  useRef,
  useEffect,
  useEffectEvent,
  forwardRef,
  useImperativeHandle,
  useState,
  memo,
  useMemo,
} from "react";
import type { FeatureCollection } from "geojson";
import type { MapLayerType, ProjectionMode } from "~/lib/maps/map-config";
import { MAP_DEFAULTS, buildBaseStyle, mapHomeCenter } from "~/lib/maps/map-config";
import type { MapTheme } from "~/lib/map-styles/registry";
import type { RealmRasterLayer } from "~/lib/maps/realm-map-settings";
import type { RealmMapStyle } from "~/lib/maps/realm-map-styles";
import type { TileSource } from "~/lib/maps/decorative-tiles";
import { oceanLabelFeatures } from "~/lib/maps/ocean-labels";

import { Suspense } from "react";
import { acquireSurface, setSurfaceWarmKey } from "~/lib/maps/map-engine";

// Overlay components + their wiring
import { OVERLAY_LIST } from "~/lib/maps/overlay-registry";

import { forgetLoadedLayers, useWorldMapLayers } from "./hooks/useWorldMapLayers";
import { useWorldMapInteractions } from "./hooks/useWorldMapInteractions";
import { useWorldMapOverlayFeatures } from "./hooks/useWorldMapOverlayFeatures";
import { useWorldMapDataOverlays } from "./hooks/useWorldMapDataOverlays";
import { useRealmMapLayers } from "./hooks/useRealmMapLayers";
import { useRealmTerrain } from "./hooks/useRealmTerrain";
import { DEFAULT_TERRAIN, type TerrainPrefs } from "~/lib/maps/terrain";
import { FLAT_RASTER_QUERY, rasterTilePath } from "~/lib/maps/raster-tiles";
import { currentMapPreviewToken } from "~/lib/maps/editor/preview-token";
import { withBasePath } from "~/lib/base-path";
import { Card } from "~/components/ui/card";

// MapLibre types imported dynamically since the module requires browser APIs
type MapLibreMap = import("maplibre-gl").Map;
type MapLibrePopup = import("maplibre-gl").Popup;
type MapLibreStyle = import("maplibre-gl").StyleSpecification;

export interface SelectedCountry {
  featureId: string;
  displayName: string;
  fillColor: string;
  centroidLng: number;
  centroidLat: number;
  countryId: string | null;
}

/** A neighbouring country picked from a panel; centroid is optional (looked up when absent). */
export interface NeighborTarget {
  featureId: string;
  countryId: string | null;
  displayName: string;
  centroidLng?: number;
  centroidLat?: number;
}

export interface SelectedFeature {
  id: string;
  featureType: "city" | "poi" | "capital" | "storyPin";
  name: string;
  countryId: string;
  countryName: string;
  countrySlug: string | null;
  coordinates: [number, number];
  cityType?: string;
  population?: number | null;
  isCapital?: boolean;
  category?: string;
  icon?: string | null;
  description?: string | null;
  ixTimeYear?: number | null;
  eraLabel?: string | null;
  wikiPageTitle?: string | null;
  wikiSource?: string | null;
}

export interface HoveredCountry extends SelectedCountry {
  screenX?: number;
  screenY?: number;
}

export interface CapitalsGeoJson {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: {
      id: string;
      name: string;
      countryId: string;
      countryName: string;
      countrySlug: string | null;
      population: number | null;
      wikiPageTitle?: string | null;
      wikiSource?: string | null;
    };
  }>;
}

export interface MapOverlayFeatures {
  cities: FeatureCollection;
  pois: FeatureCollection;
  subdivisions: FeatureCollection;
  storyPins?: FeatureCollection;
  mapLabels?: FeatureCollection;
}

export interface MapLayerData {
  type: MapLayerType;
  data: FeatureCollection;
  visible: boolean;
}

export type OverlayVisibility = Record<string, boolean>;

interface IxWorldMapProps {
  layers: MapLayerData[];
  theme?: MapTheme;
  capitals?: CapitalsGeoJson;
  overlayFeatures?: MapOverlayFeatures;
  overlayVisibility?: OverlayVisibility;
  onCountryClick?: (country: SelectedCountry | null) => void;
  onCountryHover?: (country: HoveredCountry | null) => void;
  onMapClick?: (lng: number, lat: number) => void;
  onFeatureClick?: (feature: SelectedFeature | null) => void;
  onReady?: () => void;
  selectedCountryId?: string | null;
  editorInteractionMode?: "select" | "drawing";
  isMeasuring?: boolean;
  isPinToolActive?: boolean;
  initialCenter?: [number, number];
  initialZoom?: number;
  className?: string;
  geographyFilter?: { type: "continent" | "region"; value: string } | null;
  projectionMode?: ProjectionMode;
  topCountryNames?: Set<string>;
  labelsVisible?: boolean;
  onZoomChange?: (zoom: number) => void;
  overlayData?: Record<string, unknown>;
  onRouteClick?: (routeId: string) => void;
  /** Ixnay's ocean and sea names; off unless the map shows Ixnay (AT-2). A realm's own labels (oceans, seas,
   * regions, continents from `overlayFeatures.mapLabels`) join them in the same layer and style. */
  showOceanLabels?: boolean;
  /** The map shows Ixnay: its prime meridian line and home view centre (56.1842°); else the origin. */
  ixnay?: boolean;
  /** The realm's base image (full-globe equirectangular), drawn under the political layer. */
  baseImageUrl?: string | null;
  /** The realm and map version whose vector tiles draw the decorative layers (altitudes, rivers, lakes). */
  tileSource?: TileSource;
  /** The realm whose raster art `rasterLayers` are. */
  rasterRealmId?: string | null;
  /** The realm's raster art switched on (base map, overlays), in drawing order. */
  rasterLayers?: readonly RealmRasterLayer[];
  /** A base map's art is shown: political fills and borders give way to it. */
  artMode?: boolean;
  /** The Terrain base map is shown: country, land and elevation fills give way to its land colour; borders stay. */
  terrainStyle?: boolean;
  /** The realm's elevation model (raster layer of kind `dem`): hillshade, colour relief and 3D terrain read it. */
  demLayer?: RealmRasterLayer | null;
  /** Shade the land from the elevation model (the Relief switch). */
  hillshade?: boolean;
  /** The viewer's 3D terrain choice. */
  terrain?: TerrainPrefs;
  /** Optional realm saved map style overriding palette colors, label font, and graticule visibility. */
  activeStyle?: RealmMapStyle | null;
}

export interface IxWorldMapRef {
  flyTo: (lng: number, lat: number, zoom?: number) => void;
  fitBounds: (bounds: [[number, number], [number, number]], padding?: number) => void;
  getMap: () => MapLibreMap | null;
}

const IxWorldMap = memo(
  forwardRef<IxWorldMapRef, IxWorldMapProps>(function IxWorldMap(
    {
      layers,
      theme = "standard",
      capitals,
      overlayFeatures,
      overlayVisibility,
      onCountryClick,
      onCountryHover,
      onMapClick,
      onFeatureClick,
      onReady,
      selectedCountryId,
      editorInteractionMode,
      isMeasuring = false,
      isPinToolActive = false,
      initialCenter,
      initialZoom,
      className = "",
      geographyFilter,
      projectionMode = "dynamic",
      topCountryNames,
      labelsVisible = true,
      onZoomChange,
      overlayData,
      onRouteClick,
      showOceanLabels = false,
      ixnay = false,
      baseImageUrl,
      tileSource,
      rasterRealmId,
      rasterLayers,
      artMode = false,
      terrainStyle = false,
      demLayer = null,
      hillshade = true,
      terrain = DEFAULT_TERRAIN,
      activeStyle = null,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const [mapInstance, setMapInstance] = useState<MapLibreMap | null>(null);
    const [isLoaded, setIsLoaded] = useState(false);
    const [debugError, setDebugError] = useState<string | null>(null);

    const tooltipPopupRef = useRef<MapLibrePopup | null>(null);
    const labelFeaturesRef = useRef<FeatureCollection | null>(null);

    useImperativeHandle(ref, () => ({
      flyTo: (lng: number, lat: number, zoom = 4) => {
        mapRef.current?.flyTo({ center: [lng, lat], zoom, duration: 1500 });
      },
      fitBounds: (bounds: [[number, number], [number, number]], padding = 50) => {
        mapRef.current?.fitBounds(bounds, { padding, duration: 1500 });
      },
      getMap: () => mapRef.current,
    }));

    // Theme changes. The map engine already creates (or resets) the map with the current theme, so
    // only a later change re-applies the style. Bumps `styleEpoch` once `style.load` settles so
    // layer, overlay, and selection hooks re-push deterministically after `setStyle`.
    const styledThemeRef = useRef(theme);
    const projectionModeRef = useRef(projectionMode);
    useEffect(() => {
      projectionModeRef.current = projectionMode;
    }, [projectionMode]);
    const [styleEpoch, setStyleEpoch] = useState(0);
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !isLoaded || styledThemeRef.current === theme) return;
      styledThemeRef.current = theme;
      let cancelled = false;
      const onStyleLoaded = () => {
        if (!cancelled) setStyleEpoch((e) => e + 1);
      };
      map.once("style.load", onStyleLoaded);
      try {
        const newStyle = buildBaseStyle(theme, projectionModeRef.current) as MapLibreStyle;
        map.setStyle(newStyle, { diff: true });
      } catch (err) {
        map.off("style.load", onStyleLoaded);
        console.warn("[IxWorldMap] setStyle error:", err);
      }
      return () => {
        cancelled = true;
        map.off("style.load", onStyleLoaded);
      };
    }, [theme, isLoaded]);

    const mapLook = artMode ? "art" : terrainStyle ? "terrain" : "standard";
    const worldEditorActive = editorInteractionMode !== undefined;

    const { updateDistanceFade } = useWorldMapInteractions({
      map: mapInstance,
      isLoaded,
      layers,
      geographyFilter,
      topCountryNames,
      selectedCountryId,
      editorInteractionMode,
      isMeasuring,
      isPinToolActive,
      look: mapLook,
      styleEpoch,
      onCountryClick,
      onCountryHover,
      onMapClick,
      onFeatureClick,
      onZoomChange,
      labelFeaturesRef,
      tooltipPopupRef,
    });

    // The realm's art prints its own ocean and region names, so its labels give way to it in art mode
    const realmMapLabels = artMode ? undefined : overlayFeatures?.mapLabels;
    const oceanLabels = useMemo(
      () => oceanLabelFeatures(showOceanLabels, realmMapLabels),
      [showOceanLabels, realmMapLabels]
    );

    useWorldMapLayers({
      map: mapInstance,
      isLoaded,
      layers,
      projectionMode,
      updateDistanceFade,
      labelFeaturesRef,
      theme,
      oceanLabels,
      showPrimeMeridian: ixnay,
      labelsVisible,
      tileSource,
      look: mapLook,
      activeStyle,
      worldEditorActive,
      styleEpoch,
    });

    useRealmMapLayers({
      map: mapInstance,
      isLoaded,
      layers,
      theme,
      styleEpoch,
      baseImageUrl,
      rasterRealmId,
      rasterLayers,
      flat: projectionMode === "mercator",
    });

    // Absolute, like the raster art: MapLibre fetches DEM tiles from its worker
    const previewToken = currentMapPreviewToken();
    const demQueryParts: string[] = [];
    if (projectionMode === "mercator") demQueryParts.push(FLAT_RASTER_QUERY.replace(/^\?/, ""));
    if (previewToken) demQueryParts.push(`preview=${encodeURIComponent(previewToken)}`);
    const demQuery = demQueryParts.length > 0 ? `?${demQueryParts.join("&")}` : "";
    const demUrl =
      demLayer && rasterRealmId
        ? `${window.location.origin}${withBasePath(rasterTilePath(rasterRealmId, demLayer))}${demQuery}`
        : null;
    useRealmTerrain({
      map: mapInstance,
      isLoaded,
      demUrl,
      hillshade,
      // The Terrain base map brings its own land colour, and the sea stays the map's own
      colorRelief: !artMode && !terrainStyle,
      prefs: terrain,
      theme,
      styleEpoch,
      layers,
    });

    useWorldMapOverlayFeatures({
      map: mapInstance,
      isLoaded,
      capitals,
      overlayFeatures,
      styleEpoch,
      selectedCountryId,
    });

    useWorldMapDataOverlays({
      map: mapInstance,
      isLoaded,
      overlayFeatures,
      overlayVisibility,
      labelsVisible,
      styleEpoch,
      worldEditorActive,
      selectedCountryId,
    });

    // The parked map shows this realm's data from here on (the realm is known once its map version is)
    const shownRealmId = tileSource?.realmId;
    useEffect(() => {
      if (isLoaded && shownRealmId) setSurfaceWarmKey("world", shownRealmId);
    }, [isLoaded, shownRealmId]);

    // Initialize a standalone MapLibre instance for the main world map.
    const initSurface = useEffectEvent((el: HTMLDivElement) => {
      const handle = acquireSurface("world", {
        container: el,
        initialCenter: initialCenter || mapHomeCenter(ixnay),
        initialZoom: initialZoom ?? MAP_DEFAULTS.zoom,
        minZoom: MAP_DEFAULTS.minZoom,
        maxZoom: MAP_DEFAULTS.maxZoom,
        theme,
        projectionMode,
        // The realm the data is of: a map parked with another realm's data starts clean
        warmKey: tileSource?.realmId,
        interactive: true,
        onCreate: (map, maplibregl) => {
          map.__mlgl = maplibregl;
          map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
        },
        onReady: (map, { styleReset }) => {
          mapRef.current = map;
          setMapInstance(map);
          // The base style was put back: its sources are empty, so every layer's data goes in again
          if (styleReset) forgetLoadedLayers(map);

          // Remove stale zoomend handlers to prevent setData zoom thrashing
          if (map.__ixZoomHandler) {
            map.off("zoomend", map.__ixZoomHandler);
            map.__ixZoomHandler = undefined;
          }

          // Tooltip popup lives on the persistent instance; reuse across mounts.
          if (!map.__ixTooltip && map.__mlgl) {
            map.__ixTooltip = new map.__mlgl.Popup({
              closeButton: false,
              closeOnClick: false,
              className: "ixmap-feature-tooltip",
              offset: 12,
              maxWidth: "220px",
            });
          }
          tooltipPopupRef.current = map.__ixTooltip ?? null;

          setIsLoaded(true);
          onReady?.();
        },
      });

      handle.ready.catch((err) => {
        console.error("[IxWorldMap] init error:", err);
        setDebugError(`Load error: ${err instanceof Error ? err.message : String(err)}`);
      });
      return handle;
    });

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      // A 0×0 container (hidden tab, collapsed panel, unsettled layout) can't host a map yet —
      // wait for it to get a size instead of giving up.
      let handle: ReturnType<typeof acquireSurface> | null = null;
      let ro: ResizeObserver | null = null;
      const hasSize = () => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      if (hasSize()) {
        handle = initSurface(el);
      } else {
        ro = new ResizeObserver(() => {
          if (handle || !hasSize()) return;
          ro?.disconnect();
          handle = initSurface(el);
        });
        ro.observe(el);
      }

      return () => {
        ro?.disconnect();
        handle?.release();
        mapRef.current = null;
        setMapInstance(null);
      };
    }, []);

    return (
      <div className={`absolute inset-0 ${className}`} style={{ position: "absolute", inset: 0 }}>
        <div
          ref={containerRef}
          className="touch-none"
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
        />
        {debugError && (
          <div
            role="alert"
            className="bg-surface absolute inset-0 flex items-center justify-center p-4"
          >
            <Card className="max-w-lg p-4">
              <p className="text-destructive font-semibold">The map engine failed to start</p>
              <pre className="text-label text-footnote mt-2 whitespace-pre-wrap">{debugError}</pre>
            </Card>
          </div>
        )}
        {!isLoaded && !debugError && (
          <div
            className="bg-fill-3 absolute inset-0 flex items-center justify-center"
            role="status"
          >
            <div className="flex flex-col items-center gap-3">
              <div className="border-separator border-t-blue h-8 w-8 animate-spin rounded-full border-4" />
              <p className="text-label-secondary text-body">Loading map...</p>
            </div>
          </div>
        )}

        {isLoaded && (
          <Suspense fallback={null}>
            {OVERLAY_LIST.map((def) => {
              const Component = def.component;
              if (!Component || !def.renderProps) return null;
              const isVisible = overlayVisibility?.[def.id] ?? false;
              if (!isVisible) return null; // Only mount when visible
              const data = overlayData?.[def.id];
              if (data === undefined || data === null) return null;
              const props = def.renderProps({
                map: mapInstance,
                data,
                visible: true,
                onRouteClick: onRouteClick ? (id) => onRouteClick(id) : undefined,
              });
              if (!props) return null;
              return <Component key={`${def.id}-overlay`} {...props} />;
            })}
          </Suspense>
        )}
      </div>
    );
  })
);

export default IxWorldMap;
