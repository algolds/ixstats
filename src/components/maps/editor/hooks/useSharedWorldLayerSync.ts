"use client";

import { useEffect, useRef } from "react";
import type {
  DataDrivenPropertyValueSpecification,
  Map as MapLibreMap,
  VisibilitySpecification,
} from "maplibre-gl";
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

type PaintValue = DataDrivenPropertyValueSpecification<number> | undefined;
type LayoutValue = VisibilitySpecification | undefined;

interface SavedOpacity {
  prop: PaintOpacityProp;
  original: PaintValue;
}

function readLayoutVisibility(map: MapLibreMap, id: string): LayoutValue {
  if (typeof map.getLayoutProperty !== "function") return undefined;
  const cur = map.getLayoutProperty(id, "visibility");
  return cur === "none" || cur === "visible" ? cur : undefined;
}

function readPaintOpacity(map: MapLibreMap, id: string, prop: PaintOpacityProp): PaintValue {
  if (typeof map.getPaintProperty !== "function") return undefined;
  return map.getPaintProperty(id, prop) as PaintValue;
}

function applySharedWorldLayerStates(
  map: MapLibreMap,
  layerStates: Record<string, LayerStateRecord>,
  savedVisibility: Map<string, LayoutValue>,
  savedOpacity: Map<string, SavedOpacity>
) {
  for (const [key, binding] of Object.entries(SHARED_WORLD_LAYER_BINDINGS)) {
    const state = layerStates[key];
    if (!state) continue;
    const hide = state.visible === false;
    for (const id of binding.visibilityLayers) {
      try {
        if (!map.getLayer(id)) continue;
        if (hide) {
          if (!savedVisibility.has(id)) {
            savedVisibility.set(id, readLayoutVisibility(map, id));
          }
          map.setLayoutProperty(id, "visibility", "none");
        } else {
          const curVis = readLayoutVisibility(map, id);
          if (savedVisibility.has(id) || curVis === "none") {
            if (!savedVisibility.has(id)) {
              savedVisibility.set(id, curVis);
            }
            map.setLayoutProperty(id, "visibility", "visible");
          }
        }
      } catch {
        // Layer not ready or style reloading.
      }
    }
    if (typeof state.opacity === "number") {
      const overridesOpacity = state.opacity < 0.999;
      for (const target of binding.opacityTargets) {
        const compoundKey = `${target.id}:${target.prop}`;
        try {
          if (!map.getLayer(target.id)) continue;
          if (overridesOpacity) {
            if (!savedOpacity.has(compoundKey)) {
              savedOpacity.set(compoundKey, {
                prop: target.prop,
                original: readPaintOpacity(map, target.id, target.prop),
              });
            }
            map.setPaintProperty(
              target.id,
              target.prop as "line-opacity",
              Math.max(0, Math.min(1, target.base * state.opacity))
            );
          } else if (savedOpacity.has(compoundKey)) {
            const snap = savedOpacity.get(compoundKey)!;
            map.setPaintProperty(target.id, snap.prop as "line-opacity", snap.original);
            savedOpacity.delete(compoundKey);
          }
        } catch {
          // Ignore non-applicable paint props on custom theme styles.
        }
      }
    }
  }
}

/** Gives the touched layers back their snapshotted visibility and opacity expressions (outside the hook: the React Compiler
 * skips loops like these). */
function restoreSharedWorldLayers(
  map: MapLibreMap,
  savedVisibility: Map<string, LayoutValue>,
  savedOpacity: Map<string, SavedOpacity>
) {
  for (const [id, origVis] of savedVisibility) {
    try {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", origVis ?? "visible");
    } catch {
      // Map torn down.
    }
  }
  for (const [compoundKey, { prop, original }] of savedOpacity) {
    const id = compoundKey.slice(0, compoundKey.lastIndexOf(":"));
    try {
      if (map.getLayer(id)) map.setPaintProperty(id, prop as "line-opacity", original);
    } catch {
      // Map torn down.
    }
  }
  savedVisibility.clear();
  savedOpacity.clear();
}

/**
 * Syncs the LayersSection visibility & opacity toggles onto the shared IxWorldMap layers
 * in World Mode, snapshotting original style expressions before mutating and restoring them when
 * exiting the editor.
 */
export function useSharedWorldLayerSync(
  map: MapLibreMap | null,
  layerStates: Record<string, LayerStateRecord>
) {
  const savedVisibilityRef = useRef<Map<string, LayoutValue>>(new Map());
  const savedOpacityRef = useRef<Map<string, SavedOpacity>>(new Map());

  useEffect(() => {
    if (!map) return;
    let disposed = false;
    const apply = () => {
      if (disposed) return;
      applySharedWorldLayerStates(
        map,
        layerStates,
        savedVisibilityRef.current,
        savedOpacityRef.current
      );
    };
    const onStyleLoad = () => {
      savedVisibilityRef.current.clear();
      savedOpacityRef.current.clear();
      apply();
      queueMicrotask(apply);
    };
    apply();
    map.on("style.load", onStyleLoad);
    return () => {
      disposed = true;
      map.off("style.load", onStyleLoad);
    };
  }, [map, layerStates]);

  useEffect(() => {
    if (!map) return;
    const savedVisibility = savedVisibilityRef.current;
    const savedOpacity = savedOpacityRef.current;
    return () => restoreSharedWorldLayers(map, savedVisibility, savedOpacity);
  }, [map]);
}
