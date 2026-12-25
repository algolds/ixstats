import { useState, useRef, useEffect, useEffectEvent, useLayoutEffect } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Polygon, MultiPolygon } from "geojson";
import type { EditorMode, EditorFeature } from "~/hooks/useMapEditor";
import {
  getAllRings,
  getVertices,
  simplifyGeometry,
  sanitizeRegionShape,
} from "~/lib/maps/border-editor";
import { splitAtSeam } from "~/lib/maps/editor/building-geom-ops";
import { clipGeometryToBorder } from "~/lib/maps/province-importer/topology";
import { buildTopologyIndex, vkey } from "~/lib/maps/topology-engine";
import {
  getGeoJSONSource,
  calculateOverlapGeoJson,
  EMPTY_FC,
  collection,
  pointFeature,
  snapGeometryToBackgroundLayers,
  whenIdle,
} from "../utils/map-helpers";
import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import { withoutDisabledSnapLayers } from "~/lib/maps/editor-prefs";
import {
  buildMidpointFeatures,
  snapToCountryBorderRing,
  snapToNeighbors,
} from "./vertex-edit-geometry";
import {
  cancelOverlapCheck,
  createVertexEditState,
  useVertexEditPointer,
  type VertexEditState,
} from "./useVertexEditPointer";

/**
 * Saves the edited region; `cascaded` lists neighbours whose shared vertices moved with it. Answers whether it was
 * saved: a failure is shown by the saver, and the reshape stays open and unsaved.
 */
export type SaveRegionShape = (
  featureId: string,
  geometry: object,
  cascaded?: Array<{ id: string; geometry: object }>
) => Promise<boolean>;

interface UseSubdivisionVertexEditProps {
  map: MapLibreMap | null;
  isLoaded: boolean;
  mode: EditorMode;
  selectedFeature: EditorFeature | null;
  features: EditorFeature[];
  countryGeometry: Polygon | MultiPolygon | null;
  onGeometryUpdate?: SaveRegionShape;
  /** Reports whether the region has unsaved vertex changes (drives the leave warning). */
  onDirtyChange?: (dirty: boolean) => void;
  worldMapLayers?: MapLayerData[];
  editorVisibleLayers?: Set<string>;
  snapEnabled?: boolean;
  snapTolerance?: number;
  snapPoint?: (coords: [number, number]) => [number, number];
}

/** The button whose save is on its way. "Done" is also what a save turns into when Done is pressed meanwhile. */
export type SavingButton = "save" | "done";

type RegionGeometry = Polygon | MultiPolygon;

/** Subdivision layers that are filtered (or reset) while a region is being reshaped. */
const REGION_LAYERS = [
  "editor-subdivisions-fill",
  "editor-subdivisions-stroke",
  "editor-subdivisions-labels",
  "editor-subdivisions-hover",
];

/** Returns features with any cascaded neighbour geometries overlaid so snapping sees live shapes. */
function overlayCascadedFeatures(
  features: EditorFeature[],
  neighbors: Map<string, RegionGeometry>
): EditorFeature[] {
  if (neighbors.size === 0) return features;
  return features.map((f) => {
    const live = neighbors.get(f.id);
    return live ? { ...f, geometry: live } : f;
  });
}

/**
 * The regions that share a vertex with the one being edited, at the shapes the cascade left them in.
 * These are the only regions a reshape can newly overlap, so the overlap check looks at no others.
 */
function adjacentRegions(st: VertexEditState, features: EditorFeature[]): EditorFeature[] {
  const { edit, topology } = st;
  if (!edit || !topology) return [];

  const ids = new Set<string>();
  for (const ring of getAllRings(edit.currentGeometry)) {
    for (const vertex of ring) {
      for (const ref of topology.get(vkey(vertex)) ?? []) ids.add(ref.featureId);
    }
  }
  return features.flatMap((f) => {
    const geometry = ids.has(f.id) ? st.neighbors.get(f.id) : undefined;
    // A plain copy: the cascade's clones keep the `_bbox` the saved shape had cached
    return geometry
      ? [{ ...f, geometry: { type: geometry.type, coordinates: geometry.coordinates } }]
      : [];
  });
}

/** Cascade visuals are written to the subdivisions source at most once per frame. */
function useCascadeVisuals(map: MapLibreMap | null) {
  const pendingRef = useRef<Map<string, RegionGeometry>>(new Map());
  const frameRef = useRef<number | null>(null);

  const flush = () => {
    frameRef.current = null;
    const pending = pendingRef.current;
    if (pending.size === 0) return;
    // Region ids are the source's feature ids (promoteId), so each neighbour moves on its own.
    void getGeoJSONSource(map, "editor-subdivisions")?.updateData({
      update: [...pending].map(([id, newGeometry]) => ({ id, newGeometry })),
    });
    pending.clear();
  };

  const queueCascadeVisual = (featureId: string, geometry: RegionGeometry) => {
    pendingRef.current.set(featureId, geometry);
    frameRef.current = frameRef.current ?? requestAnimationFrame(flush);
  };

  const cancelCascadeFrame = () => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    pendingRef.current.clear();
  };

  return { queueCascadeVisual, cancelCascadeFrame };
}

export function useSubdivisionVertexEdit(props: UseSubdivisionVertexEditProps) {
  const { map, isLoaded, mode, selectedFeature } = props;
  const [isVertexEditing, setIsVertexEditing] = useState(false);
  const [saving, setSaving] = useState<SavingButton | null>(null);
  // The edit session's mutable state; the map listeners, handlers and effects change it in place.
  const stRef = useRef(createVertexEditState());

  // Latest props for the event callbacks, committed before any effect or map event reads them.
  const latest = useRef(props);
  useLayoutEffect(() => {
    // A nation across 180° is edited as its parts either side: in planar geometry its ring runs round the world
    const { countryGeometry } = props;
    latest.current = { ...props, countryGeometry: countryGeometry && splitAtSeam(countryGeometry) };
  });

  const lastUpdateRef = useRef(0);

  // Unsaved-change tracking: any visual update after entry marks the edit dirty.
  const suppressDirtyRef = useRef(false);
  const markDirty = (dirty: boolean) => {
    const st = stRef.current;
    if (st.dirty === dirty) return;
    st.dirty = dirty;
    latest.current.onDirtyChange?.(dirty);
  };

  const { queueCascadeVisual, cancelCascadeFrame } = useCascadeVisuals(map);

  const changedNeighborsPayload = () => {
    const st = stRef.current;
    return [...st.changedNeighborIds].flatMap((id) => {
      const geometry = st.neighbors.get(id);
      return geometry ? [{ id, geometry }] : [];
    });
  };

  const updateMidpoints = () => {
    const st = stRef.current;
    if (!map || !st.edit) return;
    getGeoJSONSource(map, "editor-vedit-midpoints")?.setData(
      collection(buildMidpointFeatures(st.edit.currentGeometry))
    );
  };

  /**
   * The overlap highlight, checked when the browser is idle (a check takes 40 to 110 ms on a big region, which the
   * release frame must not pay). It reads the region as it is then; a new drag, the end of the edit and an unmount
   * cancel it, so a stale highlight never lands.
   */
  const scheduleOverlapCheck = () => {
    const st = stRef.current;
    cancelOverlapCheck(st);
    st.overlapCancel = whenIdle(() => {
      st.overlapCancel = null;
      if (!map || !st.edit) return;
      getGeoJSONSource(map, "editor-overlap-highlight")?.setData(
        calculateOverlapGeoJson(
          st.edit.currentGeometry,
          adjacentRegions(st, latest.current.features),
          st.edit.featureId
        )
      );
    });
  };

  const updateVertexEditVis = (fastOnly = false) => {
    const st = stRef.current;
    if (!map || !st.edit) return;
    if (!suppressDirtyRef.current) markDirty(true);

    const { currentGeometry: geo } = st.edit;
    const setSource = (id: string, features: Parameters<typeof collection>[0]) =>
      getGeoJSONSource(map, id)?.setData(collection(features));

    setSource("editor-vedit-polygon", [{ type: "Feature", geometry: geo, properties: {} }]);
    setSource(
      "editor-vedit-vertices",
      getVertices(geo).map((v) =>
        pointFeature(v.coord, { ringIndex: v.ringIndex, vertexIndex: v.vertexIndex })
      )
    );
    if (fastOnly) return;

    // Drag frames stop above; their midpoints follow on a throttle, the overlap check on the drop (when idle).
    updateMidpoints();
    scheduleOverlapCheck();
  };

  /** Add-vertex handles follow a drag at most every 100 ms; the overlap check waits for the drop. */
  const scheduleThrottledUpdate = () => {
    const st = stRef.current;
    if (st.throttleTimer) clearTimeout(st.throttleTimer);
    const sinceLast = Date.now() - lastUpdateRef.current;
    if (sinceLast >= 100) {
      updateMidpoints();
      lastUpdateRef.current = Date.now();
    } else {
      st.throttleTimer = setTimeout(() => {
        updateMidpoints();
        lastUpdateRef.current = Date.now();
      }, 100 - sinceLast);
    }
  };

  useEffect(() => {
    const st = stRef.current;
    return () => {
      if (st.throttleTimer) clearTimeout(st.throttleTimer);
      cancelOverlapCheck(st);
      cancelCascadeFrame();
    };
  }, [cancelCascadeFrame]);

  // A save that answers after the unmount finds no edit: the leave warning may be another map's by then.
  useEffect(() => {
    const st = stRef.current;
    return () => {
      st.edit = null;
    };
  }, []);

  const clearVertexEditVis = () => {
    if (!map) return;
    for (const id of ["polygon", "vertices", "midpoints"]) {
      getGeoJSONSource(map, `editor-vedit-${id}`)?.setData(EMPTY_FC);
    }
    getGeoJSONSource(map, "editor-overlap-highlight")?.setData(EMPTY_FC);
  };

  const setRegionLayerFilter = (hiddenFeatureId: string | null) => {
    if (!map) return;
    const filter: Parameters<MapLibreMap["setFilter"]>[1] = hiddenFeatureId
      ? ["!=", ["get", "id"], hiddenFeatureId]
      : null;
    for (const layerId of REGION_LAYERS) {
      if (map.getLayer(layerId)) map.setFilter(layerId, filter);
    }
  };

  /** Leaves vertex editing without saving. */
  const endSession = () => {
    const st = stRef.current;
    cancelOverlapCheck(st);
    st.edit = null;
    st.topology = null;
    st.changedNeighborIds = new Set();
    markDirty(false);
    setIsVertexEditing(false);
    setSaving(null);
    clearVertexEditVis();
    setRegionLayerFilter(null);
  };

  /**
   * Hands the region (plus the neighbours the cascade actually moved) to the saver. They count as saved once it says so:
   * after a failure the next Save or Done sends them again, and what moved meanwhile is still unsaved.
   */
  const saveEdit = async (geometry: RegionGeometry, leave = false) => {
    const st = stRef.current;
    const { edit } = st;
    if (!edit || !latest.current.onGeometryUpdate) return;
    const { currentGeometry: shown } = edit;
    const neighbors = changedNeighborsPayload();
    const pending = { leave };
    edit.saving = pending;
    setSaving(leave ? "done" : "save");
    const saved = await latest.current.onGeometryUpdate(edit.featureId, geometry, neighbors);
    edit.saving = undefined;
    if (st.edit !== edit) return;
    setSaving(null);
    if (!saved) return;
    for (const sent of neighbors) {
      if (st.neighbors.get(sent.id) === sent.geometry) st.changedNeighborIds.delete(sent.id);
    }
    if (edit.currentGeometry === shown) markDirty(false);
    if (pending.leave) finishVertexEdit();
  };

  /** "Done": leaves vertex editing, once whatever changed is saved. */
  const finishVertexEdit = () => {
    const { edit, dirty } = stRef.current;
    if (edit?.saving) {
      edit.saving.leave = true;
      setSaving("done");
      return;
    }
    if (!edit || !dirty || !latest.current.onGeometryUpdate) {
      endSession();
      return;
    }
    const border = latest.current.countryGeometry;
    const shape = edit.currentGeometry;
    void saveEdit(border ? clipGeometryToBorder(shape, border) : shape, true);
  };

  const handleSimplifyAndSave = () => {
    const st = stRef.current;
    const {
      countryGeometry: border,
      worldMapLayers,
      editorVisibleLayers,
      features,
    } = latest.current;
    if (!st.edit || st.edit.saving || !border) return;

    let geo = sanitizeRegionShape(
      simplifyGeometry(st.edit.currentGeometry, 0.002),
      border
    ).geometry;
    if (worldMapLayers && editorVisibleLayers) {
      geo = snapGeometryToBackgroundLayers(
        geo,
        worldMapLayers,
        withoutDisabledSnapLayers(editorVisibleLayers),
        0.015
      );
    }
    const liveFeatures = overlayCascadedFeatures(features, st.neighbors);
    geo = snapToNeighbors(
      clipGeometryToBorder(geo, border),
      liveFeatures,
      st.edit.featureId,
      border
    );
    st.edit.currentGeometry = snapToCountryBorderRing(geo, border);
    updateVertexEditVis();

    void saveEdit(st.edit.currentGeometry);
  };

  /** "Save", when something changed: writes the region plus only the neighbours the cascade actually moved. */
  const handleSave = () => {
    const st = stRef.current;
    if (!st.edit || st.edit.saving || !st.dirty) return;
    const { countryGeometry: border, features } = latest.current;
    let geometry = st.edit.currentGeometry;
    if (border) {
      const liveFeatures = overlayCascadedFeatures(features, st.neighbors);
      geometry = snapToNeighbors(
        clipGeometryToBorder(geometry, border),
        liveFeatures,
        st.edit.featureId,
        border
      );
      st.edit.currentGeometry = geometry;
      suppressDirtyRef.current = true;
      updateVertexEditVis();
      suppressDirtyRef.current = false;
    }
    void saveEdit(geometry);
  };

  const cancelVertexEdit = () => {
    const st = stRef.current;
    // Put cascaded neighbours back to their saved shapes.
    for (const id of st.changedNeighborIds) {
      const original = latest.current.features.find((f) => f.id === id)?.geometry;
      if (original) queueCascadeVisual(id, original as RegionGeometry);
    }
    st.neighbors = new Map();
    endSession();
  };

  // Enter/exit vertex editing as the tool and selection change; no other render may open the region afresh.
  const followSelection = useEffectEvent(() => {
    const st = stRef.current;
    if (!map || !isLoaded) return;
    if (mode !== "edit-subdivision" || !selectedFeature?.geometry) {
      if (st.edit) cancelVertexEdit();
      return;
    }

    // As it is stored: fitting it to the border waits for a save, or opening a region would already change it
    const geo = structuredClone(splitAtSeam(selectedFeature.geometry as RegionGeometry));
    st.edit = { featureId: selectedFeature.id, currentGeometry: geo };

    // Topology index over every subdivision, for cascade editing of shared vertices.
    const subdivisions = latest.current.features.flatMap((f) =>
      f.type === "subdivision" && f.geometry
        ? [
            {
              id: f.id,
              geometry: (f.id === selectedFeature.id ? geo : f.geometry) as RegionGeometry,
            },
          ]
        : []
    );
    st.topology = buildTopologyIndex(subdivisions);
    st.neighbors = new Map(
      subdivisions
        .filter((f) => f.id !== selectedFeature.id)
        .map((f) => [f.id, structuredClone(f.geometry)] as const)
    );
    st.changedNeighborIds = new Set();

    setIsVertexEditing(true);
    setSaving(null);
    suppressDirtyRef.current = true;
    updateVertexEditVis();
    suppressDirtyRef.current = false;
    markDirty(false);
    setRegionLayerFilter(selectedFeature.id);
  });
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the flags track the map session this effect opens
    followSelection();
  }, [map, isLoaded, mode, selectedFeature]);

  useVertexEditPointer({
    map,
    isLoaded,
    stRef,
    latest,
    markDirty,
    updateVertexEditVis,
    scheduleThrottledUpdate,
    queueCascadeVisual,
  });

  return {
    isVertexEditing,
    saving,
    handleSimplifyAndSave,
    handleSave,
    finishVertexEdit,
    cancelVertexEdit,
  };
}
