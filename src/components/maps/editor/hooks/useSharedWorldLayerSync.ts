"use client";

import { useEffect, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { LayerStateRecord } from "../types/editor-state";

type PaintOpacityProp = "fill-opacity" | "line-opacity" | "circle-opacity" | "text-opacity";

interface SharedLayerBinding {
  visibilityLayers: readonly string[];
  opacityTargets: readonly { id: string; prop: PaintOpacityProp; base: number }[];
}

/**
 * Mapping from editor LayersSection keys onto the base IxWorldMap layers in World Mode.
 * Editor-owned `editor-*` layers are controlled directly by `useMapLayers`.
 */
export const SHARED_WORLD_LAYER_BINDINGS: Record<string, SharedLayerBinding> = {
  border: {
    visibilityLayers: ["stroke-political", "sovereignty-border", "selected-country-outline"],
    opacityTargets: [
      { id: "stroke-political", prop: "line-opacity", base: 0.8 },
      { id: "sovereignty-border", prop: "line-opacity", base: 0.7 },
    ],
  },
  regions: {
    visibilityLayers: [
      "overlay-subdivisions-fill",
      "overlay-subdivisions-stroke",
      "overlay-subdivisions-label",
    ],
    opacityTargets: [
      { id: "overlay-subdivisions-fill", prop: "fill-opacity", base: 0.25 },
      { id: "overlay-subdivisions-stroke", prop: "line-opacity", base: 0.8 },
      { id: "overlay-subdivisions-label", prop: "text-opacity", base: 1 },
    ],
  },
  cities: {
    visibilityLayers: [
      "overlay-cities-major-circle",
      "overlay-cities-major-label",
      "overlay-cities-medium-circle",
      "overlay-cities-medium-label",
      "overlay-cities-minor-circle",
      "overlay-cities-minor-label",
      "capitals-star",
      "capitals-label",
    ],
    opacityTargets: [
      { id: "overlay-cities-major-circle", prop: "circle-opacity", base: 1 },
      { id: "overlay-cities-medium-circle", prop: "circle-opacity", base: 1 },
      { id: "overlay-cities-minor-circle", prop: "circle-opacity", base: 1 },
    ],
  },
  pois: {
    visibilityLayers: [
      "overlay-pois-circle",
      "overlay-pois-circle-cluster",
      "overlay-pois-circle-cluster-count",
      "overlay-pois-label",
    ],
    opacityTargets: [
      { id: "overlay-pois-circle", prop: "circle-opacity", base: 1 },
      { id: "overlay-pois-label", prop: "text-opacity", base: 1 },
    ],
  },
  stories: {
    visibilityLayers: [
      "story-pins-icon",
      "story-pins-glow",
      "story-pins-label",
      "story-pins-cluster",
      "story-pins-cluster-count",
    ],
    opacityTargets: [{ id: "story-pins-label", prop: "text-opacity", base: 1 }],
  },
  labels: {
    visibilityLayers: ["country-name-labels", "sovereignty-labels", "custom-map-labels"],
    opacityTargets: [
      { id: "country-name-labels", prop: "text-opacity", base: 1 },
      { id: "sovereignty-labels", prop: "text-opacity", base: 1 },
      { id: "custom-map-labels", prop: "text-opacity", base: 1 },
    ],
  },
  geography: {
    visibilityLayers: ["fill-rivers", "fill-lakes", "stroke-lakes"],
    opacityTargets: [
      { id: "fill-rivers", prop: "line-opacity", base: 0.85 },
      { id: "fill-lakes", prop: "fill-opacity", base: 0.8 },
      { id: "stroke-lakes", prop: "line-opacity", base: 0.8 },
    ],
  },
};

function applySharedWorldLayerStates(
  map: MapLibreMap,
  layerStates: Record<string, LayerStateRecord>,
  touchedVisibility: Set<string>,
  touchedOpacity: Map<string, { prop: PaintOpacityProp; base: number }>
) {
  for (const [key, binding] of Object.entries(SHARED_WORLD_LAYER_BINDINGS)) {
    const state = layerStates[key];
    if (!state) continue;
    const visibility = state.visible === false ? "none" : "visible";
    for (const id of binding.visibilityLayers) {
      try {
        if (!map.getLayer(id)) continue;
        map.setLayoutProperty(id, "visibility", visibility);
        touchedVisibility.add(id);
      } catch {
        // Layer not ready or style reloading.
      }
    }
    if (typeof state.opacity === "number") {
      for (const target of binding.opacityTargets) {
        try {
          if (!map.getLayer(target.id)) continue;
          map.setPaintProperty(
            target.id,
            target.prop as "line-opacity",
            Math.max(0, Math.min(1, target.base * state.opacity))
          );
          touchedOpacity.set(`${target.id}:${target.prop}`, {
            prop: target.prop,
            base: target.base,
          });
        } catch {
          // Ignore non-applicable paint props on custom theme styles.
        }
      }
    }
  }
}

/** Gives the touched layers back their default visibility and opacity (outside the hook: the React Compiler
 * skips loops like these). */
function restoreSharedWorldLayers(
  map: MapLibreMap,
  touchedVisibility: Set<string>,
  touchedOpacity: Map<string, { prop: PaintOpacityProp; base: number }>
) {
  for (const id of touchedVisibility) {
    try {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "visible");
    } catch {
      // Map torn down.
    }
  }
  for (const [compoundKey, { prop, base }] of touchedOpacity) {
    const id = compoundKey.slice(0, compoundKey.lastIndexOf(":"));
    try {
      if (map.getLayer(id)) map.setPaintProperty(id, prop as "line-opacity", base);
    } catch {
      // Map torn down.
    }
  }
  touchedVisibility.clear();
  touchedOpacity.clear();
}

/**
 * Syncs the LayersSection visibility & opacity toggles onto the shared IxWorldMap layers
 * in World Mode, and restores default visibility/opacity when exiting the editor.
 */
export function useSharedWorldLayerSync(
  map: MapLibreMap | null,
  layerStates: Record<string, LayerStateRecord>
) {
  const touchedVisibilityRef = useRef<Set<string>>(new Set());
  const touchedOpacityRef = useRef<Map<string, { prop: PaintOpacityProp; base: number }>>(
    new Map()
  );

  useEffect(() => {
    if (!map) return;
    const apply = () =>
      applySharedWorldLayerStates(
        map,
        layerStates,
        touchedVisibilityRef.current,
        touchedOpacityRef.current
      );
    apply();
    map.on("styledata", apply);
    return () => {
      map.off("styledata", apply);
    };
  }, [map, layerStates]);

  useEffect(() => {
    if (!map) return;
    const touchedVisibility = touchedVisibilityRef.current;
    const touchedOpacity = touchedOpacityRef.current;
    return () => restoreSharedWorldLayers(map, touchedVisibility, touchedOpacity);
  }, [map]);
}
