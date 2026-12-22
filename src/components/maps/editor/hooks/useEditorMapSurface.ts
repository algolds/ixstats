import { useEffect, type RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { mapHomeCenter } from "~/lib/maps/map-config";
import { acquireSurface } from "~/lib/maps/map-engine";
import { isIxnayView } from "~/lib/realms/realm-ids";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";

function lockFlatProjection(map: MapLibreMap) {
  const withProjection = map as MapLibreMap & { setProjection?: (spec: { type: string }) => void };
  withProjection.setProjection?.({ type: "mercator" });
}

interface UseEditorMapSurfaceProps {
  containerRef: RefObject<HTMLDivElement | null>;
  mapRef: { current: MapLibreMap | null };
  isLoaded: boolean;
  setIsLoaded: (loaded: boolean) => void;
  countryBbox: { minLng: number; minLat: number; maxLng: number; maxLat: number } | null;
  countryCentroid: { lng: number; lat: number } | null;
  /** Publishes (or clears) the map instance to the plugin context. */
  setPluginMap: (map: MapLibreMap | null) => void;
  onMapReady?: (map: MapLibreMap | null) => void;
}

/** Owns the editor map's lifetime: borrows the persistent surface, fits the country. */
export function useEditorMapSurface({
  containerRef,
  mapRef,
  isLoaded,
  setIsLoaded,
  countryBbox,
  countryCentroid,
  setPluginMap,
  onMapReady,
}: UseEditorMapSurfaceProps) {
  // With no country to centre on, open on the realm's home view (Ixnay's prime meridian there)
  const homeCenter = mapHomeCenter(isIxnayView(useMapRealm()));

  // The editor is always flat; lock after load.
  useEffect(() => {
    if (mapRef.current && isLoaded) lockFlatProjection(mapRef.current);
  }, [mapRef, isLoaded]);

  // Borrow the persistent "editor" instance (kept warm across navigation).
  useEffect(() => {
    if (!containerRef.current) return;

    const handle = acquireSurface("editor", {
      container: containerRef.current,
      initialCenter: countryCentroid ? [countryCentroid.lng, countryCentroid.lat] : homeCenter,
      initialZoom: 4,
      projectionMode: "mercator",
      interactive: true,
      onReady: (map) => {
        mapRef.current = map;
        // The engine resolves ready after style.load, so the style is safe to touch here.
        lockFlatProjection(map);
        setIsLoaded(true);
        setPluginMap(map);
        onMapReady?.(map);
      },
    });

    handle.ready.catch((err) => {
      console.error("[EditorMap] init error:", err);
    });

    return () => {
      onMapReady?.(null);
      handle.release();
      mapRef.current = null;
      setPluginMap(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fit to the country once loaded.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) return;

    if (countryBbox) {
      map.fitBounds(
        [
          [countryBbox.minLng, countryBbox.minLat],
          [countryBbox.maxLng, countryBbox.maxLat],
        ],
        { padding: 60, duration: 1000 }
      );
    } else if (countryCentroid) {
      map.flyTo({ center: [countryCentroid.lng, countryCentroid.lat], zoom: 5, duration: 1000 });
    }
  }, [mapRef, isLoaded, countryBbox, countryCentroid]);
}
