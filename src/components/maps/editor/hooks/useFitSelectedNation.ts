"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Prisma } from "@prisma/client";
import { nationFitBounds } from "~/lib/maps/editor/nation-bounds";

/**
 * Fits the world editor's map to each nation as it is selected (map click, outline or search), once per selection:
 * a later refetch of the same nation's details (after a save) leaves the view alone.
 */
export function useFitSelectedNation(
  map: MapLibreMap | null,
  selected: { featureId: string; centroidLng: number; centroidLat: number } | null,
  details: { featureId: string; boundingBox: Prisma.JsonValue } | null | undefined
) {
  const fitted = useRef<string | null>(null);
  const featureId = selected?.featureId ?? null;
  const detailsFor = details?.featureId ?? null;

  const fit = useEffectEvent((target: MapLibreMap) => {
    const bounds = nationFitBounds(details?.boundingBox);
    if (bounds) target.fitBounds(bounds, { padding: 80, maxZoom: 8, duration: 600 });
    else if (selected)
      target.easeTo({ center: [selected.centroidLng, selected.centroidLat], duration: 600 });
  });

  useEffect(() => {
    if (!featureId) {
      fitted.current = null;
      return;
    }
    if (!map || fitted.current === featureId || detailsFor !== featureId) return;
    fitted.current = featureId;
    fit(map);
  }, [map, featureId, detailsFor]);
}
