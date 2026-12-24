"use client";

import { useEffect } from "react";
import type { StyleSpecification } from "maplibre-gl";
import { buildBaseStyle } from "~/lib/maps/map-config";
import { loadMaplibre } from "~/lib/maps/load-maplibre";
import { mapPixelRatio } from "~/lib/maps/pixel-ratio";
import { toCarrierLngLat } from "~/lib/maps/flat-projection";
import { populateEmbedMap, setEmbedNeighbors, type EmbedLayerOptions } from "../embed-map-layers";
import type { useCountryMapEmbedState } from "./useCountryMapEmbedState";

interface UseCountryMapEmbedLayersProps extends Omit<EmbedLayerOptions, "state"> {
  state: ReturnType<typeof useCountryMapEmbedState>;
  countryId: string;
  interactive: boolean;
}

/** The embed builds its map once it is this close to the viewport. */
const BUILD_MARGIN = "200px";

/**
 * The embed's own MapLibre map: built from the country's bundle when it comes near the viewport, with the neighbours
 * put in when they arrive.
 */
export function useCountryMapEmbedLayers({
  state,
  countryId,
  showNeighbors,
  showCities,
  showSubdivisions,
  interactive,
  boundsPadding,
}: UseCountryMapEmbedLayersProps) {
  const { containerRef, mapRef, mapReady, setMapReady, worldPolitical } = state;
  const { geometry, centroid, bbox, displayName, featureId, fillColor } = state;
  const { cities, capital, subdivisions } = state;

  useEffect(() => {
    const container = containerRef.current;
    if (!geometry || !container) return;
    let cancelled = false;

    const build = async () => {
      const maplibregl = await loadMaplibre();
      if (cancelled) return;

      // The ref holds the map from here on, so the cleanup removes it whether or not it has loaded.
      const map = new maplibregl.Map({
        container,
        style: buildBaseStyle("mercator") as StyleSpecification,
        // Flat in Plate Carrée, drawn through Mercator (flat-projection.ts); the layers convert their own data
        center: centroid ? toCarrierLngLat(centroid.lng, centroid.lat) : toCarrierLngLat(10, 5),
        zoom: 3,
        attributionControl: false,
        dragRotate: false,
        interactive,
        pixelRatio: mapPixelRatio(),
      });
      mapRef.current = map;

      map.on("load", () => {
        if (cancelled) return;
        populateEmbedMap(map, {
          state: {
            geometry,
            bbox,
            displayName,
            featureId,
            fillColor,
            cities,
            capital,
            subdivisions,
          },
          showNeighbors,
          showCities,
          showSubdivisions,
          boundsPadding,
        });
        setMapReady(true);
      });
    };

    const nearby = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        nearby.disconnect();
        void build();
      },
      { rootMargin: BUILD_MARGIN }
    );
    nearby.observe(container);

    return () => {
      cancelled = true;
      nearby.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [
    containerRef,
    mapRef,
    setMapReady,
    geometry,
    centroid,
    bbox,
    displayName,
    featureId,
    fillColor,
    cities,
    capital,
    subdivisions,
    showNeighbors,
    showCities,
    showSubdivisions,
    interactive,
    boundsPadding,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !worldPolitical) return;
    setEmbedNeighbors(map, worldPolitical, countryId, { featureId, displayName });
  }, [mapRef, mapReady, worldPolitical, countryId, featureId, displayName]);
}
