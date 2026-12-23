"use client";

/**
 * useMapData - Hook for fetching and managing world map layer data.
 *
 * The layers download as packed JSON from the versioned layer route (`useMapLayerData`): the URL names the realm's
 * map version, so a repeat load finds them in the browser cache and a changed map is a new URL.
 */

import { useState, useMemo, useCallback } from "react";
import { LAYER_CONFIGS, MAP_LAYER_TYPES, type MapLayerType } from "~/lib/maps/map-config";
import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import type { FeatureCollection } from "geojson";
import { useMapLayerData } from "~/hooks/useMapLayerData";
import { unpackLayers } from "~/lib/maps/geojson-pack";
import { TILED_LAYERS, isTiledLayer } from "~/lib/maps/decorative-tiles";

/** Layers that are always visible and cannot be toggled off */
export const LOCKED_LAYERS: MapLayerType[] = ["background"];

const DEFAULT_VISIBLE: MapLayerType[] = [
  "background",
  "altitudes",
  "political",
  "rivers",
  "lakes",
  "country_labels",
];

/** Layers to pre-fetch on initial load.
 * Climate excluded — lazy-loaded on toggle to save ~2MB on initial bundle. */
const ALL_PREFETCH_LAYERS: MapLayerType[] = [...DEFAULT_VISIBLE];

/** The /maps bundle's layers: what the viewer needs as GeoJSON. Altitudes, rivers, lakes and climate
 * come from vector tiles (`~/lib/maps/decorative-tiles`). */
export const CRITICAL_LAYERS: MapLayerType[] = ["background", "political", "country_labels"];

/** Query options for the map's POIs, capitals, cities and subdivisions - long cache, no refetching */
export const MAP_QUERY_OPTIONS = {
  staleTime: 30 * 60 * 1000, // 30 min - map data rarely changes
  gcTime: 2 * 60 * 60 * 1000, // 2 hours - keep in cache long after unmount
  refetchOnWindowFocus: false,
  refetchOnMount: false,
  refetchOnReconnect: false,
} as const;

const EMPTY_COLLECTION: FeatureCollection = { type: "FeatureCollection", features: [] };

/**
 * @param realm realm slug the map shows (`?realm=`); undefined = the viewer's realm
 * @param options.deferTiled hold back the GeoJSON of the vector-tiled layers (altitudes, rivers,
 *   lakes): the editor draws them from tiles and needs their GeoJSON only for snapping, so it loads
 *   once the editor has painted
 */
export function useMapData(
  initialLayers?: MapLayerType[],
  realm?: string,
  { deferTiled = false }: { deferTiled?: boolean } = {}
) {
  const [visibleLayers, setVisibleLayers] = useState<Set<MapLayerType>>(
    () => new Set(initialLayers ?? DEFAULT_VISIBLE)
  );

  const allRequestedLayers = useMemo(() => {
    const layers = new Set([...ALL_PREFETCH_LAYERS, ...visibleLayers]);
    return Array.from(layers).filter((layer) => !(deferTiled && isTiledLayer(layer)));
  }, [visibleLayers, deferTiled]);

  // One query per layer (the same keys /maps uses), so switching a layer on fetches only that
  // layer instead of every visible layer again under a new combined key.
  const { packed } = useMapLayerData({ layers: allRequestedLayers, realm, bucket: 1 });

  // The layers that have arrived, decoded. Tiled layers are listed (empty) until their GeoJSON
  // arrives, so their visibility still applies.
  const effectiveData = useMemo(() => {
    const merged: Record<string, unknown> = { ...(packed && unpackLayers(packed)) };
    for (const type of TILED_LAYERS) merged[type] ??= EMPTY_COLLECTION;
    return merged;
  }, [packed]);

  // Transform the layers into MapLayerData format
  const mapLayers: MapLayerData[] = useMemo(() => {
    return Object.entries(effectiveData)
      .filter(
        ([type]) =>
          MAP_LAYER_TYPES.includes(type as MapLayerType) && LAYER_CONFIGS[type as MapLayerType]
      )
      .map(([type, data]) => ({
        type: type as MapLayerType,
        data: data as FeatureCollection,
        visible: visibleLayers.has(type as MapLayerType),
      }))
      .sort((a, b) => (LAYER_CONFIGS[a.type]?.zIndex ?? 0) - (LAYER_CONFIGS[b.type]?.zIndex ?? 0));
  }, [effectiveData, visibleLayers]);

  const toggleLayer = useCallback((layer: MapLayerType) => {
    // Locked layers cannot be toggled off
    if (LOCKED_LAYERS.includes(layer)) return;
    setVisibleLayers((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) {
        next.delete(layer);
      } else {
        next.add(layer);
      }
      return next;
    });
  }, []);

  return {
    mapLayers,
    visibleLayers,
    toggleLayer,
  };
}
