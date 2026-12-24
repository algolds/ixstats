import { useEffect, useRef } from "react";
import type { Map as MapLibreMap, GeoJSONSource } from "maplibre-gl";
import type { Feature } from "geojson";
import type { CapitalsGeoJson, MapOverlayFeatures } from "../IxWorldMap";
import { createStarImage, matchesCountry, setFilteredSourceData } from "../utils/map-core-helpers";

interface UseWorldMapOverlayFeaturesProps {
  map: MapLibreMap | null;
  isLoaded: boolean;
  capitals?: CapitalsGeoJson;
  overlayFeatures?: MapOverlayFeatures;
  selectedCountryId?: string | null;
  /** Subdivisions and cities show only this nation's features, its cities whatever their size. */
  territoryFocusId?: string | null;
}

const cityMinPopForZoom = (zoom: number): number =>
  zoom >= 6.0 ? 0 : zoom >= 4.5 ? 100000 : zoom >= 3.0 ? 250000 : 500000;

export function useWorldMapOverlayFeatures({
  map,
  isLoaded,
  capitals,
  overlayFeatures,
  selectedCountryId,
  territoryFocusId = null,
}: UseWorldMapOverlayFeaturesProps) {
  useEffect(() => {
    if (!map || !isLoaded || !capitals) return;

    const sourceId = "source-capitals";

    try {
      if (!map.hasImage("capital-star")) {
        const starImg = createStarImage(24, "#d4a017", "#7a5c00");
        map.addImage("capital-star", starImg, { sdf: false });
      }

      const existing = map.getSource(sourceId);
      if (existing) {
        (existing as GeoJSONSource).setData(capitals as unknown as GeoJSON.GeoJSON);
      }
    } catch (err) {
      console.warn("[useWorldMapOverlayFeatures] capitals layer error:", err);
    }
  }, [map, isLoaded, capitals]);

  // 2. Render subdivisions, cities, and POIs with dynamic zoom/focus filtering.
  // Subdivisions are pushed once per data change; cities/POIs are re-filtered only when a
  // zoom threshold or focus actually changes (avoiding per-frame filtering and unnecessary re-tiling).
  const lastCitiesRef = useRef<Feature[] | null>(null);
  const lastPoisRef = useRef<Feature[] | null>(null);

  // Push subdivision polygons only when their data or the focused territory changes (never on country click).
  useEffect(() => {
    if (!map || !isLoaded || !overlayFeatures?.subdivisions) return;
    const all = overlayFeatures.subdivisions;
    const shown =
      territoryFocusId === null
        ? all
        : { ...all, features: all.features.filter((f) => matchesCountry(f, territoryFocusId)) };
    try {
      const existing = map.getSource("source-overlay-subdivisions");
      if (existing) {
        (existing as GeoJSONSource).setData(shown);
      }
    } catch (err) {
      console.warn("[useWorldMapOverlayFeatures] overlay subdivisions error:", err);
    }
  }, [map, isLoaded, overlayFeatures?.subdivisions, territoryFocusId]);

  // Cities depend on zoom threshold, city data and the focused territory, never on country selection.
  useEffect(() => {
    if (!map || !isLoaded || !overlayFeatures) return;

    const rawCities = (overlayFeatures.cities?.features || []).filter(
      (f) =>
        !f.properties?.isCapital &&
        (territoryFocusId === null || matchesCountry(f, territoryFocusId))
    );
    let lastMinPop = -1;

    const updateCities = () => {
      const minPop = territoryFocusId === null ? cityMinPopForZoom(map.getZoom()) : 0;
      if (minPop === lastMinPop) return;
      lastMinPop = minPop;
      const cities =
        minPop === 0
          ? rawCities
          : rawCities.filter((f) => (f.properties?.population ?? 0) >= minPop);
      try {
        setFilteredSourceData(
          map.getSource("source-overlay-cities") as GeoJSONSource | undefined,
          cities,
          lastCitiesRef,
          overlayFeatures.cities
        );
      } catch (err) {
        console.warn("[useWorldMapOverlayFeatures] overlay cities error:", err);
      }
    };

    try {
      updateCities();
    } catch (err) {
      console.warn("[useWorldMapOverlayFeatures] initial update cities error:", err);
    }

    map.on("zoom", updateCities);
    return () => {
      map.off("zoom", updateCities);
    };
  }, [map, isLoaded, overlayFeatures?.cities, territoryFocusId]);

  // POIs depend on zoom >= 4 or focused country when zoomed out; do not reset lastPoisRef on click
  // so clicking a country at zoom >= 4 (where all POIs are already shown) is a pure no-op.
  useEffect(() => {
    if (!map || !isLoaded || !overlayFeatures) return;

    const focusKey = selectedCountryId ?? null;
    const rawPois = overlayFeatures.pois?.features || [];
    const focusedPois = focusKey !== null ? rawPois.filter((f) => matchesCountry(f, focusKey)) : [];
    let lastHighZoom: boolean | null = null;

    const updatePois = () => {
      const highZoom = map.getZoom() >= 4.0;
      if (highZoom === lastHighZoom) return;
      lastHighZoom = highZoom;
      const pois = highZoom ? rawPois : focusedPois;
      try {
        setFilteredSourceData(
          map.getSource("source-overlay-pois") as GeoJSONSource | undefined,
          pois,
          lastPoisRef,
          overlayFeatures.pois
        );
      } catch (err) {
        console.warn("[useWorldMapOverlayFeatures] overlay POIs error:", err);
      }
    };

    try {
      updatePois();
    } catch (err) {
      console.warn("[useWorldMapOverlayFeatures] initial update POIs error:", err);
    }

    map.on("zoom", updatePois);
    return () => {
      map.off("zoom", updatePois);
    };
  }, [map, isLoaded, overlayFeatures?.pois, selectedCountryId]);
}
