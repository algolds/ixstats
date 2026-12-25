import { useEffect } from "react";
import type { Map as MapLibreMap, MapGeoJSONFeature, MapLayerMouseEvent } from "maplibre-gl";
import type { Polygon, MultiPolygon, Position } from "geojson";
import type { EditorFeature } from "~/hooks/useMapEditor";
import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import { moveVertex, addVertex, removeVertex } from "~/lib/maps/border-editor";
import { unwrapNear } from "~/lib/maps/planet";
import type { VertexRef } from "~/lib/maps/border-editor";
import {
  buildTopologyIndex,
  cascadeMoveRefs,
  vkey,
  type TopologyIndex,
  type TopologyRef,
} from "~/lib/maps/topology-engine";
import { getSnapEnabled, getSnapTolerance } from "~/lib/maps/editor-prefs";
import { updateSnapGuide } from "../utils/map-helpers";
import {
  exceedsHysteresis,
  axisLock,
  nextLockedAxis,
  type DragAxis,
  type ScreenPoint,
} from "./drag-utils";
import { calculateSnapTarget } from "./vertex-edit-geometry";
import { coalesceToFrame } from "~/lib/frame-coalesce";
import {
  canvasPoint,
  createListeners,
  createLongPress,
  getFeatureCoords,
  queryNear,
} from "./map-interaction";

const VERTEX_LAYER = "editor-vedit-vertices-layer";
const MIDPOINT_LAYER = "editor-vedit-midpoints-layer";

interface DragVertexState extends VertexRef {
  originalCoord: Position;
  initialGeometry: Polygon | MultiPolygon;
  /** Neighbour shapes, reshaped set and topology index before the drag, restored by Escape. */
  initialNeighbors: Map<string, Polygon | MultiPolygon>;
  initialChangedNeighborIds: Set<string>;
  initialTopology: TopologyIndex | null;
  initialDirty: boolean;
  /** Neighbour vertices that shared this vertex at drag start (never welds unrelated vertices swept over mid-drag). */
  partnerRefs: TopologyRef[];
  startScreenPoint: ScreenPoint;
  committed: boolean;
  lockedAxis: DragAxis | null;
}

/** Mutable state of the active region reshape; lives in a ref so map listeners always see it. */
export interface VertexEditState {
  edit: {
    featureId: string;
    currentGeometry: Polygon | MultiPolygon;
    /** Set while a save is on its way; `leave` when the edit ends with it ("Done"). */
    saving?: { leave: boolean };
  } | null;
  /** The region has changes that are not saved. */
  dirty: boolean;
  drag: DragVertexState | null;
  hovered: VertexRef | null;
  lastMouse: ScreenPoint | null;
  /** Topology engine: spatial-hash index + neighbour geometry cache for cascade editing. */
  topology: TopologyIndex | null;
  neighbors: Map<string, Polygon | MultiPolygon>;
  /** Neighbours reshaped by the topology cascade during this edit session. */
  changedNeighborIds: Set<string>;
  throttleTimer: ReturnType<typeof setTimeout> | null;
  /** Cancels the overlap check waiting for the browser to be idle after a drop (see cancelOverlapCheck). */
  overlapCancel: (() => void) | null;
}

export const createVertexEditState = (): VertexEditState => ({
  edit: null,
  dirty: false,
  drag: null,
  hovered: null,
  lastMouse: null,
  topology: null,
  neighbors: new Map(),
  changedNeighborIds: new Set(),
  throttleTimer: null,
  overlapCancel: null,
});

/** Drops the pending overlap check: a new drag, the end of the edit and an unmount make it stale. */
export function cancelOverlapCheck(st: VertexEditState): void {
  st.overlapCancel?.();
  st.overlapCancel = null;
}

/** The latest props the pointer handlers read at event time. */
export interface VertexEditLatest {
  features: EditorFeature[];
  countryGeometry: Polygon | MultiPolygon | null;
  worldMapLayers?: MapLayerData[];
  editorVisibleLayers?: Set<string>;
  snapEnabled?: boolean;
  snapTolerance?: number;
  snapPoint?: (coords: [number, number]) => [number, number];
}

interface UseVertexEditPointerProps {
  map: MapLibreMap | null;
  isLoaded: boolean;
  stRef: { readonly current: VertexEditState };
  latest: { readonly current: VertexEditLatest };
  markDirty: (dirty: boolean) => void;
  updateVertexEditVis: (fastOnly?: boolean) => void;
  scheduleThrottledUpdate: () => void;
  queueCascadeVisual: (featureId: string, geometry: Polygon | MultiPolygon) => void;
}

const toVertexRef = (f: Pick<MapGeoJSONFeature, "properties" | "geometry">): VertexRef => ({
  ringIndex: f.properties.ringIndex as number,
  vertexIndex: f.properties.vertexIndex as number,
  coord: getFeatureCoords(f.geometry) as Position,
});

const isFormField = (target: EventTarget | null) =>
  ["INPUT", "TEXTAREA", "SELECT"].includes((target as HTMLElement | null)?.tagName ?? "");

const snapDragTarget = (st: VertexEditState, l: VertexEditLatest, coords: [number, number]) => {
  // Exclude neighbor features being cascaded alongside the dragged vertex so the pointer
  // never magnetically glues onto its own cascaded partner vertex on the next frame.
  const excludedPartnerIds =
    st.drag && st.drag.partnerRefs.length > 0
      ? new Set(st.drag.partnerRefs.map((r) => r.featureId))
      : null;
  const liveFeatures =
    st.neighbors.size === 0 && !excludedPartnerIds
      ? l.features
      : l.features.flatMap((f) => {
          if (excludedPartnerIds?.has(f.id)) return [];
          const live = st.neighbors.get(f.id);
          return [live ? { ...f, geometry: live } : f];
        });
  return calculateSnapTarget({
    coords,
    snapEnabled: l.snapEnabled ?? getSnapEnabled(),
    snapTolerance: l.snapTolerance ?? getSnapTolerance(),
    worldMapLayers: l.worldMapLayers,
    editorVisibleLayers: l.editorVisibleLayers,
    border: l.countryGeometry,
    features: liveFeatures,
    editingFeatureId: st.edit!.featureId,
    snapPointGuide: l.snapPoint,
  });
};

function rebuildSessionTopology(st: VertexEditState) {
  if (!st.edit) return;
  const list: Array<{ id: string; geometry: Polygon | MultiPolygon }> = [
    { id: st.edit.featureId, geometry: st.edit.currentGeometry },
  ];
  for (const [id, geometry] of st.neighbors) {
    list.push({ id, geometry });
  }
  st.topology = buildTopologyIndex(list);
}

/** Moves the neighbours that shared the dragged vertex at drag-start along with it. */
function cascadePartnerNeighbors(
  st: VertexEditState,
  partnerRefs: readonly TopologyRef[],
  target: Position,
  queueCascadeVisual: UseVertexEditPointerProps["queueCascadeVisual"]
) {
  if (partnerRefs.length === 0) return;
  const cascaded = cascadeMoveRefs(st.neighbors, partnerRefs, target);
  for (const [fid, updatedGeom] of cascaded) {
    st.neighbors.set(fid, updatedGeom);
    st.changedNeighborIds.add(fid);
    queueCascadeVisual(fid, updatedGeom);
  }
}

/** Drag, add (midpoint click), remove (right click / long press / Delete) region vertices. */
export function useVertexEditPointer({
  map,
  isLoaded,
  stRef,
  latest,
  markDirty,
  updateVertexEditVis,
  scheduleThrottledUpdate,
  queueCascadeVisual,
}: UseVertexEditPointerProps) {
  const removeVertexAt = (vertex: VertexRef) => {
    const st = stRef.current;
    if (!st.edit) return;
    const result = removeVertex(st.edit.currentGeometry, vertex);
    if (!result) return;
    st.edit.currentGeometry = result;
    st.hovered = null;
    rebuildSessionTopology(st);
    updateVertexEditVis();
  };

  useEffect(() => {
    if (!map || !isLoaded) return;
    const st = stRef.current;

    const canvas = map.getCanvas();
    const listeners = createListeners(map);
    const setCursor = (cursor: string) => {
      canvas.style.cursor = cursor;
    };

    const beginDrag = (vertex: VertexRef, startScreenPoint: ScreenPoint, committed: boolean) => {
      cancelOverlapCheck(st);
      const editingId = st.edit!.featureId;
      const partnerRefs = (st.topology?.get(vkey(vertex.coord)) ?? []).filter(
        (r) => r.featureId !== editingId
      );
      st.drag = {
        ...vertex,
        originalCoord: [...vertex.coord],
        initialGeometry: structuredClone(st.edit!.currentGeometry),
        initialNeighbors: new Map(st.neighbors),
        initialChangedNeighborIds: new Set(st.changedNeighborIds),
        initialTopology: st.topology && new Map(st.topology),
        initialDirty: st.dirty,
        partnerRefs,
        startScreenPoint,
        committed,
        lockedAxis: null,
      };
    };

    const stopDragging = () => {
      map.dragPan.enable();
      setCursor("");
      updateSnapGuide(map, null, null);
    };

    const onVertexMouseDown = (e: MapLayerMouseEvent) => {
      if (!st.edit) return;
      if (e.originalEvent?.button !== undefined && e.originalEvent.button !== 0) return;
      e.preventDefault();
      const f = e.features?.[0];
      if (!f) return;
      // Alt-click removes a point, as in the drawing engine
      if (e.originalEvent?.altKey) removeVertexAt(toVertexRef(f));
      else beginDrag(toVertexRef(f), { x: e.point.x, y: e.point.y }, false);
    };

    const onMidpointClick = (e: MapLayerMouseEvent) => {
      if (!st.edit) return;
      e.preventDefault();
      const f = e.features?.[0];
      if (!f) return;
      const startIndex = f.properties.startIndex as number;
      const midCoord = getFeatureCoords(f.geometry) as Position;
      st.edit.currentGeometry = addVertex(
        st.edit.currentGeometry,
        {
          ringIndex: f.properties.ringIndex as number,
          startIndex,
          endIndex: startIndex + 1,
          midpoint: midCoord,
        },
        midCoord
      );
      rebuildSessionTopology(st);
      updateVertexEditVis();
    };

    // Snapping, the topology cascade and the redraw run once per frame with the latest pointer
    const applyMove = (e: MapLayerMouseEvent) => {
      const current: ScreenPoint = { x: e.point.x, y: e.point.y };
      const drag = st.drag;
      if (!drag || !st.edit) return;

      // 4px dead zone before a click becomes a drag.
      if (!drag.committed) {
        if (!exceedsHysteresis(drag.startScreenPoint, current)) return;
        drag.committed = true;
        map.dragPan.disable();
        setCursor("grabbing");
      }

      drag.lockedAxis = nextLockedAxis(
        drag.lockedAxis,
        e.originalEvent.shiftKey,
        drag.startScreenPoint,
        current
      );
      const lockedCoords = axisLock(
        drag.originalCoord as [number, number],
        // Next to the point's own lng: a world copy or a drag past ±180° stays on the shape
        [unwrapNear(e.lngLat.lng, drag.originalCoord[0]), e.lngLat.lat],
        drag.lockedAxis
      );
      // Alt or Ctrl places the point freely
      const ev = e.originalEvent;
      const { target, didSnap, origTarget } =
        ev.altKey || ev.ctrlKey || ev.metaKey
          ? { target: lockedCoords, didSnap: false, origTarget: lockedCoords }
          : snapDragTarget(st, latest.current, lockedCoords);
      updateSnapGuide(map, didSnap ? origTarget : null, didSnap ? target : null);

      const newGeo = moveVertex(st.edit.currentGeometry, drag, target);
      st.edit.currentGeometry = newGeo;

      if (drag.partnerRefs.length > 0) {
        cascadePartnerNeighbors(st, drag.partnerRefs, target, queueCascadeVisual);
      }
      st.drag = { ...drag, coord: target };

      updateVertexEditVis(true);
      scheduleThrottledUpdate();
    };
    const move = coalesceToFrame(applyMove);

    const onMouseMove = (e: MapLayerMouseEvent) => {
      st.lastMouse = { x: e.point.x, y: e.point.y };
      if (st.drag && st.edit) move.schedule(e);
    };

    const flushPendingUpdate = () => {
      if (st.throttleTimer) clearTimeout(st.throttleTimer);
      rebuildSessionTopology(st);
      updateVertexEditVis(false);
    };

    const onMouseUp = () => {
      move.flush(); // the vertex lands where the pointer stopped
      const drag = st.drag;
      if (!drag) return;
      st.drag = null;
      if (drag.committed) {
        stopDragging();
        flushPendingUpdate();
      }
    };

    const rollbackActiveDrag = (redraw = true) => {
      move.cancel();
      longPress.cancel();
      const drag = st.drag;
      if (!drag) return;
      st.drag = null;
      if (drag.committed && st.edit) {
        st.edit.currentGeometry = drag.initialGeometry;
        for (const [id, geometry] of drag.initialNeighbors) {
          if (st.neighbors.get(id) !== geometry) queueCascadeVisual(id, geometry);
        }
        st.neighbors = drag.initialNeighbors;
        st.changedNeighborIds = drag.initialChangedNeighborIds;
        st.topology = drag.initialTopology;
        if (redraw) updateVertexEditVis(false);
        markDirty(drag.initialDirty);
      }
      stopDragging();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !st.drag || !st.edit) return;
      e.preventDefault();
      rollbackActiveDrag(true);
    };

    const onWindowBlur = () => {
      if (st.drag) rollbackActiveDrag(true);
    };

    const onCanvasContextMenu = (ev: MouseEvent) => {
      if (!st.edit) return;
      const hit = queryNear(map, canvasPoint(canvas, ev.clientX, ev.clientY), 12, [
        VERTEX_LAYER,
      ])[0];
      if (!hit) return;
      ev.preventDefault();
      ev.stopPropagation();
      removeVertexAt(toVertexRef(hit));
    };

    // Touch: dragging moves a vertex, a long press removes it.
    const longPress = createLongPress();

    const onTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!st.edit || !touch) return;
      const start = canvasPoint(canvas, touch.clientX, touch.clientY);
      longPress.begin(start);
      const hit = queryNear(map, start, 20, [VERTEX_LAYER])[0];
      if (!hit) return;

      const vertex = toVertexRef(hit);
      beginDrag(vertex, start, false);
      map.dragPan.disable();
      longPress.arm(() => {
        if (!st.edit) return;
        rollbackActiveDrag(false);
        removeVertexAt(vertex);
      });
    };

    const onTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      const drag = st.drag;
      if (!drag || !st.edit || !touch) return;

      const point = canvasPoint(canvas, touch.clientX, touch.clientY);
      longPress.move(point);

      if (!drag.committed) {
        if (!exceedsHysteresis(drag.startScreenPoint, point)) {
          e.preventDefault();
          return;
        }
        drag.committed = true;
      }

      const lngLat = map.unproject([point.x, point.y]);
      const { target } = snapDragTarget(st, latest.current, [
        unwrapNear(lngLat.lng, drag.originalCoord[0]),
        lngLat.lat,
      ]);
      st.edit.currentGeometry = moveVertex(st.edit.currentGeometry, drag, target);
      if (drag.partnerRefs.length > 0) {
        cascadePartnerNeighbors(st, drag.partnerRefs, target, queueCascadeVisual);
      }
      st.drag = { ...drag, coord: target };
      updateVertexEditVis(true);
      scheduleThrottledUpdate();
      e.preventDefault();
    };

    const onTouchEnd = () => {
      longPress.end();
      const drag = st.drag;
      if (drag) {
        st.drag = null;
        stopDragging();
        if (drag.committed) flushPendingUpdate();
      }
    };

    listeners.onLayer("mousedown", VERTEX_LAYER, onVertexMouseDown);
    listeners.onLayer("click", MIDPOINT_LAYER, onMidpointClick);
    listeners.onMap("mousemove", onMouseMove);
    listeners.onDom(canvas, "contextmenu", onCanvasContextMenu);
    listeners.onLayer("mouseenter", VERTEX_LAYER, (e) => {
      if (!st.edit || st.drag) return;
      setCursor("pointer");
      const f = e.features?.[0];
      if (f) st.hovered = toVertexRef(f);
    });
    listeners.onLayer("mouseleave", VERTEX_LAYER, () => {
      if (!st.edit || st.drag) return;
      setCursor("");
      st.hovered = null;
    });
    listeners.onLayer("mouseenter", MIDPOINT_LAYER, () => {
      if (st.edit) setCursor("pointer");
    });
    listeners.onLayer("mouseleave", MIDPOINT_LAYER, () => {
      if (st.edit && !st.drag) setCursor("");
    });
    // Window-scoped so a release, Escape, or window blur outside the canvas still ends the drag.
    listeners.onDom(window, "mouseup", onMouseUp);
    listeners.onDom(window, "keydown", onKeyDown);
    listeners.onDom(window, "blur", onWindowBlur);
    listeners.onTouch(canvas, {
      start: onTouchStart,
      move: onTouchMove,
      end: onTouchEnd,
      cancel: () => rollbackActiveDrag(true),
    });

    return () => {
      rollbackActiveDrag(false);
      listeners.dispose();
    };
  }, [
    map,
    isLoaded,
    stRef,
    latest,
    markDirty,
    updateVertexEditVis,
    scheduleThrottledUpdate,
    queueCascadeVisual,
    removeVertexAt,
  ]);

  useVertexDeleteKey(map, stRef, removeVertexAt);
}

/** Delete / Backspace removes the hovered vertex (or the one under the last mouse position). */
function useVertexDeleteKey(
  map: MapLibreMap | null,
  stRef: { readonly current: VertexEditState },
  removeVertexAt: (vertex: VertexRef) => void
) {
  useEffect(() => {
    const st = stRef.current;
    const handler = (e: KeyboardEvent) => {
      if (!st.edit || isFormField(e.target)) return;
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      e.preventDefault();
      let target = st.hovered;
      if (!target && st.lastMouse && map) {
        const hit = queryNear(map, st.lastMouse, 12, [VERTEX_LAYER])[0];
        if (hit) target = toVertexRef(hit);
      }
      if (target) removeVertexAt(target);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [map, stRef, removeVertexAt]);
}
