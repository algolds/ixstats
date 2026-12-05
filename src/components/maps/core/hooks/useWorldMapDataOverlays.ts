import { useEffect, useRef } from "react";
import type { Feature } from "geojson";
import type { Map as MapLibreMap, GeoJSONSource } from "maplibre-gl";
import type { MapOverlayFeatures, OverlayVisibility } from "../IxWorldMap";
import { registerStoryPinIcons } from "~/lib/maps/story-pin-icons";
import { matchesCountry, setFilteredSourceData, setLayersVisible } from "../utils/map-core-helpers";

interface UseWorldMapDataOverlaysProps {
  map: MapLibreMap | null;
  isLoaded: boolean;
  overlayFeatures?: MapOverlayFeatures;
  overlayVisibility?: OverlayVisibility;
  labelsVisible?: boolean;
  styleEpoch?: number;
  worldEditorActive?: boolean;
  selectedCountryId?: string | null;
}

const OVERLAY_NON_LABEL_LAYERS: Record<string, readonly string[]> = {
  cities: [
    "overlay-cities-major-circle",
    "overlay-cities-medium-circle",
    "overlay-cities-minor-circle",
  ],
  pois: [
    "overlay-pois-circle",
    "overlay-pois-circle-cluster",
    "overlay-pois-circle-cluster-count",
  ],
  subdivisions: ["overlay-subdivisions-fill", "overlay-subdivisions-stroke"],
  storyPins: [
    "story-pins-icon",
    "story-pins-glow",
    "story-pins-cluster",
    "story-pins-cluster-count",
  ],
};

const OVERLAY_LABEL_LAYERS: Record<string, readonly string[]> = {
  cities: [
    "overlay-cities-major-label",
    "overlay-cities-medium-label",
    "overlay-cities-minor-label",
  ],
  pois: ["overlay-pois-label"],
  subdivisions: ["overlay-subdivisions-label"],
  storyPins: ["story-pins-label"],
  mapLabels: ["custom-map-labels"],
};

const BASE_LABEL_LAYERS = [
  "sovereignty-labels",
  "ocean-labels",
  "capitals-label",
  "capitals-star",
] as const;

export function useWorldMapDataOverlays({
  map,
  isLoaded,
  overlayFeatures,
  overlayVisibility,
  labelsVisible,
  styleEpoch = 0,
  worldEditorActive = false,
  selectedCountryId,
}: UseWorldMapDataOverlaysProps) {
  // Last feature lists pushed to each source: zoom handlers only re-send data when the
  // filtered list changes, not on every animation frame of a zoom.
  const lastStoryPinsRef = useRef<Feature[] | null>(null);
  const lastMapLabelsRef = useRef<Feature[] | null>(null);
  const pinsStyleRef = useRef(styleEpoch);
  const labelsStyleRef = useRef(styleEpoch);

  useEffect(() => {
    if (!map || !isLoaded || !overlayFeatures?.storyPins) return;

    if (pinsStyleRef.current !== styleEpoch) {
      pinsStyleRef.current = styleEpoch;
      lastStoryPinsRef.current = null;
    }
    const rawFeatures = overlayFeatures.storyPins.features || [];
    const focusKey = selectedCountryId || null;
    const focused = focusKey ? rawFeatures.filter((f) => matchesCountry(f, focusKey)) : [];
    let lastHighZoom: boolean | null = null;

    try {
      registerStoryPinIcons(map);
    } catch (err) {
      console.warn("[useWorldMapDataOverlays] story pin icons error:", err);
    }

    const updateStoryPins = () => {
      const highZoom = map.getZoom() >= 4.0;
      if (highZoom === lastHighZoom) return;
      lastHighZoom = highZoom;
      const source = map.getSource("source-story-pins") as GeoJSONSource | undefined;
      const features = highZoom ? rawFeatures : focused;
      setFilteredSourceData(source, features, lastStoryPinsRef);
    };

    try {
      updateStoryPins();
    } catch (err) {
      console.warn("[useWorldMapDataOverlays] story pins error:", err);
    }

    map.on("zoom", updateStoryPins);
    return () => {
      map.off("zoom", updateStoryPins);
    };
  }, [map, isLoaded, overlayFeatures?.storyPins, selectedCountryId, styleEpoch]);

  useEffect(() => {
    if (!map || !isLoaded || !overlayFeatures?.mapLabels) return;

    if (labelsStyleRef.current !== styleEpoch) {
      labelsStyleRef.current = styleEpoch;
      lastMapLabelsRef.current = null;
    }
    // A realm's own labels (oceans, seas, regions, continents) draw in the ocean-label layer
    const rawFeatures: Feature[] = (overlayFeatures.mapLabels.features || []).filter(
      (f) => f.properties?.realmLabel !== true
    );
    const focusKey = selectedCountryId || null;
    let lastZoomBucket = -1;

    const updateFilteredLabels = () => {
      const currentZoom = map.getZoom();
      const bucket = currentZoom < 4.0 ? -2 : Math.floor(currentZoom * 2);
      if (bucket === lastZoomBucket) return;
      lastZoomBucket = bucket;

      const source = map.getSource("source-map-labels") as GeoJSONSource | undefined;
      const features = rawFeatures.filter((f) => {
        if (currentZoom >= 4.0) {
          const minZ = f.properties?.minZoom ?? 4;
          const maxZ = f.properties?.maxZoom ?? 18;
          if (currentZoom >= minZ && currentZoom <= maxZ) return true;
        }
        return focusKey !== null && matchesCountry(f, focusKey);
      });

      setFilteredSourceData(source, features, lastMapLabelsRef);
    };

    try {
      updateFilteredLabels();
    } catch (err) {
      console.warn("[useWorldMapDataOverlays] custom map labels error:", err);
    }

    map.on("zoom", updateFilteredLabels);

    return () => {
      map.off("zoom", updateFilteredLabels);
    };
  }, [map, isLoaded, overlayFeatures?.mapLabels, selectedCountryId, styleEpoch]);

  // Unified visibility pass combining overlay toggles with the global Labels toggle so neither clobbers the other.
  // Yields while the World Editor owns shared layer visibility via `useSharedWorldLayerSync`.
  useEffect(() => {
    if (!map || !isLoaded || worldEditorActive) return;

    const showLabels = labelsVisible !== false;
    setLayersVisible(map, [...BASE_LABEL_LAYERS], showLabels);

    if (!overlayVisibility) return;
    for (const [key, layerIds] of Object.entries(OVERLAY_NON_LABEL_LAYERS)) {
      setLayersVisible(map, [...layerIds], Boolean(overlayVisibility[key]));
    }
    for (const [key, layerIds] of Object.entries(OVERLAY_LABEL_LAYERS)) {
      setLayersVisible(map, [...layerIds], Boolean(overlayVisibility[key]) && showLabels);
    }
  }, [map, isLoaded, overlayVisibility, labelsVisible, styleEpoch, worldEditorActive]);
}
