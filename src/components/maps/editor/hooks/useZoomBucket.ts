import { useEffect, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";

/** Grid spacing bucket (0 = coarsest) for the current zoom. */
export function useZoomBucket(mapRef: { readonly current: MapLibreMap | null }, isLoaded: boolean) {
  const [bucket, setBucket] = useState(0);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isLoaded) return;

    const updateBucket = () => {
      const z = map.getZoom();
      setBucket(z < 4 ? 0 : z < 6 ? 1 : z < 8 ? 2 : 3);
    };
    updateBucket();
    map.on("zoomend", updateBucket);
    return () => {
      map.off("zoomend", updateBucket);
    };
  }, [mapRef, isLoaded]);

  return bucket;
}
