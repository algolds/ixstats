"use client";

import { useCallback, useEffect, useRef } from "react";
import type { Map as MapLibreMap, FilterSpecification } from "maplibre-gl";
import type { OutlineHover } from "../outline/outline-hover";

// The world map's own hover look (feature-state "hover") on nations and regions
const SOURCE = { nation: "source-political", feature: "source-overlay-subdivisions" } as const;

/**
 * Lights the outline row under the pointer on the map. Nations and regions only:
 * ponytail: points (cities, places) skip the highlight; add a ring layer if admins ask for it.
 */
export function useOutlineHoverHighlight(getMap: () => MapLibreMap | null | undefined): OutlineHover {
  const lit = useRef<{ source: string; id: string | number; featureId: string } | null>(null);
  const getMapRef = useRef(getMap);
  useEffect(() => {
    getMapRef.current = getMap;
  }, [getMap]);

  const setHover: OutlineHover = useCallback((target) => {
    const map = getMapRef.current();
    if (!map) return;
    const source = target ? SOURCE[target.kind] : null;
    // Already lit: the whole-source query below is the expensive part of a hover
    if (target && lit.current?.source === source && lit.current.featureId === target.featureId) return;
    if (lit.current && map.getSource(lit.current.source)) {
      map.setFeatureState({ source: lit.current.source, id: lit.current.id }, { hover: false });
    }
    lit.current = null;
    if (!target || !source) return;
    if (!map.getSource(source)) return;
    const filter: FilterSpecification = [
      "any",
      ["==", ["get", "_id"], target.featureId],
      ["==", ["get", "id"], target.featureId],
    ];
    const id = map.querySourceFeatures(source, { filter })[0]?.id;
    if (id === undefined) return;
    lit.current = { source, id, featureId: target.featureId };
    map.setFeatureState({ source, id }, { hover: true });
  }, []);

  useEffect(() => () => setHover(null), [setHover]);

  return setHover;
}
