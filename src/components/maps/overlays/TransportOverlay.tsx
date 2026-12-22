"use client";

/**
 * TransportOverlay — Renders transport routes on the map with rich visual styling.
 *
 * Visual features:
 * - Data-driven dash patterns per route type (solid, dashed air/ferry)
 * - Zoom-dependent visibility tiers (Strategic z0, Regional z4, Infrastructure z6)
 * - Directional arrow symbols along routes (zoom ≥ 6)
 * - Selected route glow effect (wide blurred halo)
 * - International route visual underlay accent
 * - Status-based opacity (planned=40%, construction=70%, operational=100%, abandoned=30%)
 * - Color-coded by all 18 route types (rail, road, maritime, air, utility, military)
 */

import { useEffect, useRef, useCallback, useMemo } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import { LazyDeckTransportOverlay } from "~/components/maps/overlays/LazyDeckTransportOverlay";
import { guardReentry } from "~/components/maps/shared/overlay-primitives";
import { isMapStyleLoaded, isMapStyleReady } from "~/lib/maps/geojson-layer-helpers";
import { featuresToSegments, type GeoJSONCollectionLike } from "~/lib/maps/transport-vehicle-sim";
import {
  ALL_ROUTE_LAYERS,
  addTransportLayers,
  applyRouteSelection,
  applyTransportVisibility,
  createFeatureClickHandler,
  filterRouteData,
  hasAllTransportLayers,
  removeTransportLayers,
  setTransportEvents,
  syncTransportSource,
} from "./transport-layers";

interface TransportOverlayProps {
  map: MapLibreMap | null;
  routeData: FeatureCollection;
  visible: boolean;
  onRouteClick?: (routeId: string, lngLat: { lng: number; lat: number }) => void;
  selectedRouteId?: string | null;
  maxBuiltYear?: number | null;
}

export function TransportOverlay({
  map,
  routeData,
  visible,
  onRouteClick,
  selectedRouteId,
  maxBuiltYear,
}: TransportOverlayProps) {
  const filteredData = useMemo(
    () => filterRouteData(routeData, maxBuiltYear),
    [routeData, maxBuiltYear]
  );

  const deckSegments = useMemo(
    () => featuresToSegments(filteredData as GeoJSONCollectionLike),
    [filteredData]
  );

  // Latest props for long-lived map listeners.
  const latest = useRef({
    filteredData,
    onRouteClick,
    selectedRouteId,
    visible,
  });
  useEffect(() => {
    latest.current = {
      filteredData,
      onRouteClick,
      selectedRouteId,
      visible,
    };
  }, [filteredData, onRouteClick, selectedRouteId, visible]);

  const hoverCountRef = useRef(0);
  const handleMouseEnter = useCallback(() => {
    hoverCountRef.current++;
    if (map) map.getCanvas().style.cursor = "pointer";
  }, [map]);

  const handleMouseLeave = useCallback(() => {
    hoverCountRef.current = Math.max(0, hoverCountRef.current - 1);
    if (hoverCountRef.current === 0 && map) map.getCanvas().style.cursor = "";
  }, [map]);

  // Layer lifecycle and event binding (re-run on every style load)
  useEffect(() => {
    if (!map) return;

    const handlers = {
      onRouteClick: createFeatureClickHandler(
        map,
        ALL_ROUTE_LAYERS,
        () => latest.current.onRouteClick
      ),
      onEnter: handleMouseEnter,
      onLeave: handleMouseLeave,
    };

    // Runs on every `styledata` event, which MapLibre fires after any style change. Guarded
    // against re-entrancy because addSource/addLayer emit `styledata` synchronously.
    let eventsBound = false;
    const setupLayers = guardReentry(() => {
      if (!isMapStyleReady(map)) return;
      const {
        filteredData: routes,
        visible: isVisible,
        selectedRouteId: selectedId,
      } = latest.current;
      if (hasAllTransportLayers(map)) {
        if (!eventsBound) {
          setTransportEvents(map, handlers, true);
          eventsBound = true;
        }
        return;
      }

      try {
        addTransportLayers(map, {
          routeData: routes,
          visible: isVisible,
          selectedRouteId: selectedId,
        });
        setTransportEvents(map, handlers, false);
        setTransportEvents(map, handlers, true);
        eventsBound = true;
      } catch (err) {
        console.error("[TransportOverlay] Error during setupLayers:", err);
      }
    });

    map.on("styledata", setupLayers);
    if (isMapStyleLoaded(map)) {
      setupLayers();
    } else {
      map.once("style.load", setupLayers);
      map.once("load", setupLayers);
    }

    return () => {
      try {
        map.off("styledata", setupLayers);
        map.off("style.load", setupLayers);
        map.off("load", setupLayers);
        setTransportEvents(map, handlers, false);
      } catch {
        /* map destroyed */
      }
    };
  }, [map, handleMouseEnter, handleMouseLeave]);

  // Only update the GeoJSON source when the data actually changes
  const prevDataRef = useRef<{ routes: FeatureCollection | null }>({ routes: null });
  useEffect(() => {
    if (!isMapStyleReady(map)) return;
    try {
      syncTransportSource(map, filteredData, prevDataRef.current);
    } catch {
      // Source update safely ignored
    }
  }, [map, filteredData]);

  useEffect(() => {
    if (!isMapStyleReady(map)) return;
    try {
      applyRouteSelection(map, selectedRouteId, visible);
    } catch {
      // Layer paint property update safely ignored
    }
  }, [map, selectedRouteId, visible]);

  useEffect(() => {
    if (!isMapStyleReady(map)) return;
    try {
      applyTransportVisibility(map, { visible, selectedRouteId });
    } catch {
      // Visibility update safely ignored
    }
  }, [map, visible, selectedRouteId]);

  useEffect(() => {
    return () => {
      if (!map) return;
      try {
        removeTransportLayers(map);
      } catch {
        /* map destroyed */
      }
    };
  }, [map]);

  if (!visible || deckSegments.length === 0) return null;
  return (
    <LazyDeckTransportOverlay
      map={map}
      segments={deckSegments}
      visible={visible}
      selectedSegmentId={selectedRouteId}
      onSelectSegment={onRouteClick ? (id) => onRouteClick(id, { lng: 0, lat: 0 }) : undefined}
    />
  );
}
