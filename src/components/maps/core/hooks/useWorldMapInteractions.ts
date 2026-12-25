import { useEffect, useCallback, useRef } from "react";
import type { ExpressionSpecification, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import { isWorldDraftShown } from "~/lib/maps/world-draft-layers";
import type { SelectedCountry, SelectedFeature, HoveredCountry, MapLayerData } from "../IxWorldMap";
import { politicalFillOpacity, type MapLook } from "./useWorldMapLayers";
import { COUNTRY_LABEL_OPACITY } from "../utils/map-core-helpers";
import { computeCountryLabelFade } from "../utils/label-fade";
import { isRouteClick } from "~/components/maps/shared/map-interaction";
import {
  clearAllHover,
  isPointOnGlobeOrMap,
  pickCountry,
  pickOverlayFeature,
  placeSelectionLayers,
  updateHover,
  type HoverState,
} from "../utils/world-map-hit-testing";
import { transientMapStore } from "~/components/maps/editor/utils/transientStore";

const EDITOR_INTERACTIVE_LAYERS = [
  "editor-points-capital",
  "editor-points-city",
  "editor-points-poi",
  "editor-points-peak",
  "editor-points-story-pin",
  "editor-points-map-label",
  "editor-points-labels",
  "editor-map-labels",
  "editor-lines",
  "editor-subdivisions-fill",
  "editor-gaps-fill",
];

interface UseWorldMapInteractionsProps {
  map: MapLibreMap | null;
  isLoaded: boolean;
  layers: MapLayerData[];
  geographyFilter?: { type: "continent" | "region"; value: string } | null;
  look?: MapLook;
  topCountryNames?: Set<string>;
  selectedCountryId?: string | null;
  editorInteractionMode?: "select" | "drawing";
  isMeasuring?: boolean;
  isPinToolActive?: boolean;
  onCountryClick?: (country: SelectedCountry | null) => void;
  onCountryHover?: (country: HoveredCountry | null) => void;
  onMapClick?: (lng: number, lat: number) => void;
  onFeatureClick?: (feature: SelectedFeature | null) => void;
  onZoomChange?: (zoom: number) => void;
  labelFeaturesRef: React.MutableRefObject<FeatureCollection | null>;
  tooltipPopupRef: React.MutableRefObject<any>;
}

const POINTER_LIKE_EVENTS = ["mousedown", "pointerdown", "dblclick", "wheel", "contextmenu"];
const CAPTURE_OPTS: AddEventListenerOptions = { capture: true, passive: false };

/**
 * Mouse/pointer/wheel/dblclick/contextmenu that start off the globe disc never reach MapLibre;
 * touches pass through as long as any finger is on the globe (pinch from the edge).
 */
function attachGlobeGuards(map: MapLibreMap) {
  const container = map.getCanvasContainer();
  const canvas = map.getCanvas();
  const toCanvasPoint = (clientX: number, clientY: number) => {
    const rect = canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };
  const isOnGlobe = (clientX: number, clientY: number) =>
    isPointOnGlobeOrMap(map, toCanvasPoint(clientX, clientY));
  const stopOffGlobe = (e: Event) => {
    e.stopPropagation();
    e.stopImmediatePropagation();
  };
  const onCanvas = (e: Event) => e.target === canvas || e.target === container;

  const onPointerLike = (e: Event) => {
    const { clientX, clientY } = e as MouseEvent;
    if (onCanvas(e) && !isOnGlobe(clientX, clientY)) stopOffGlobe(e);
  };
  const onTouchStart = (e: Event) => {
    const touches = Array.from((e as TouchEvent).touches || []);
    if (onCanvas(e) && !touches.some((t) => isOnGlobe(t.clientX, t.clientY))) stopOffGlobe(e);
  };

  for (const type of POINTER_LIKE_EVENTS)
    container.addEventListener(type, onPointerLike, CAPTURE_OPTS);
  container.addEventListener("touchstart", onTouchStart, CAPTURE_OPTS);
  return () => {
    for (const type of POINTER_LIKE_EVENTS) {
      container.removeEventListener(type, onPointerLike, CAPTURE_OPTS);
    }
    container.removeEventListener("touchstart", onTouchStart, CAPTURE_OPTS);
  };
}

/** Run `handler` with the latest argument at most once per animation frame. */
function coalesceToFrame<T>(handler: (arg: T) => void) {
  let pending: T | null = null;
  let frame = 0;
  return {
    schedule(arg: T) {
      pending = arg;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const latest = pending;
        pending = null;
        if (latest) handler(latest);
      });
    },
    cancel() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      pending = null;
    },
  };
}

/**
 * Dim countries outside the active continent/region filter (or restore the active look's resting opacity). While the
 * World Editor shows climate zones (`zonesShown`) the fill clears, filter or not, so the zones under it can be read.
 */
export function applyGeographyFilter(
  map: MapLibreMap,
  filter: UseWorldMapInteractionsProps["geographyFilter"],
  look: MapLook,
  zonesShown = false
) {
  const matches: ExpressionSpecification | undefined = filter
    ? ["==", ["get", filter.type === "continent" ? "_continent" : "_region"], filter.value]
    : undefined;
  map.setPaintProperty(
    "fill-political",
    "fill-opacity",
    matches && !zonesShown
      ? ["case", matches, 0.6, 0.08]
      : politicalFillOpacity(zonesShown || look !== "standard")
  );
  if (map.getLayer("country-name-labels")) {
    map.setPaintProperty(
      "country-name-labels",
      "text-opacity",
      matches ? ["case", matches, COUNTRY_LABEL_OPACITY, 0.1] : COUNTRY_LABEL_OPACITY
    );
  }
}

type SelectedIdx = { data: unknown; idx: number };

/** Mark the selected country's polygon via feature state, clearing only the previous one. */
function syncSelectedCountry(
  map: MapLibreMap,
  layers: MapLayerData[],
  selectedCountryId: string | null | undefined,
  prevRef: React.MutableRefObject<SelectedIdx>
) {
  placeSelectionLayers(map);

  const political = layers.find((l) => l.type === "political");
  if (!political || !map.getSource("source-political")) return;

  const idx = selectedCountryId
    ? political.data.features.findIndex(
        (f) =>
          (f.properties?._id || f.properties?.id) === selectedCountryId ||
          (f.properties?._countryId || f.properties?.countryId) === selectedCountryId
      )
    : -1;

  // Clear only the previously selected feature (one call) instead of resetting state on every
  // country polygon each time `layers` changes. When the political data object changed,
  // generated ids may have shifted, so clear the source's feature state instead (MapLibre only
  // removes a single key when an id is given).
  const prev = prevRef.current;
  if (prev.data !== political.data) {
    try {
      map.removeFeatureState({ source: "source-political" });
    } catch (err) {
      console.debug("[useWorldMapInteractions] Reset selected state error:", err);
    }
  } else if (prev.idx >= 0 && prev.idx !== idx) {
    map.setFeatureState({ source: "source-political", id: prev.idx }, { selected: false });
  }

  if (idx >= 0) map.setFeatureState({ source: "source-political", id: idx }, { selected: true });
  prevRef.current = { data: political.data, idx };
}

export function useWorldMapInteractions({
  map,
  isLoaded,
  layers,
  geographyFilter,
  look = "standard",
  topCountryNames,
  selectedCountryId,
  editorInteractionMode,
  isMeasuring = false,
  isPinToolActive = false,
  onCountryClick,
  onCountryHover,
  onMapClick,
  onFeatureClick,
  onZoomChange,
  labelFeaturesRef,
  tooltipPopupRef,
}: UseWorldMapInteractionsProps) {
  const hoverRef = useRef<HoverState>({ featureId: null, overlayKey: null, subdivisionId: null });
  const selectedIdxRef = useRef<SelectedIdx>({ data: null, idx: -1 });
  const isDraggingRef = useRef(false);
  const worldEditorOpen = editorInteractionMode !== undefined;

  // Keep latest callbacks to avoid stale listeners
  const handlersRef = useRef({ onCountryClick, onCountryHover, onMapClick, onFeatureClick });
  useEffect(() => {
    handlersRef.current = { onCountryClick, onCountryHover, onMapClick, onFeatureClick };
  }, [onCountryClick, onCountryHover, onMapClick, onFeatureClick]);

  const updateDistanceFade = useCallback(() => {
    if (!map) return;

    const baseFeatures = labelFeaturesRef.current;
    if (!baseFeatures || baseFeatures.features.length === 0) return;
    const source = map.getSource("source-country-labels");
    if (!source) return;

    const bounds = map.getBounds();
    const viewRadius =
      Math.hypot(bounds.getEast() - bounds.getWest(), bounds.getNorth() - bounds.getSouth()) / 2;

    const updated = computeCountryLabelFade(baseFeatures, {
      center: map.getCenter(),
      zoom: map.getZoom(),
      viewRadius,
      topCountryNames,
    });
    if (!updated) return;

    labelFeaturesRef.current = updated;
    (source as any).setData(updated);
  }, [map, topCountryNames, labelFeaturesRef]);

  const handleMouseMove = useCallback(
    (e: MapMouseEvent) => {
      if (!map || isDraggingRef.current) return;
      if (isPointOnGlobeOrMap(map, e.point)) {
        transientMapStore.setCursorCoords([e.lngLat.lng, e.lngLat.lat], {
          x: e.point.x,
          y: e.point.y,
        });
      } else {
        transientMapStore.setCursorCoords(null);
      }
      if (!map.getLayer("fill-political")) return;
      // A draft world hides the live features: nothing to hit-test, and no tooltip may linger
      if (isWorldDraftShown(map)) {
        clearAllHover(
          map,
          hoverRef.current,
          tooltipPopupRef.current,
          handlersRef.current.onCountryHover
        );
        return;
      }
      updateHover(
        {
          map,
          hover: hoverRef.current,
          popup: tooltipPopupRef.current,
          isMeasuring: isMeasuring || isPinToolActive,
          onCountryHover: handlersRef.current.onCountryHover,
          editorInteractionMode,
        },
        e
      );
    },
    [map, isMeasuring, isPinToolActive, tooltipPopupRef, editorInteractionMode]
  );

  // Maintain crosshair cursor while Pin Tool is active (when MeasureTool isn't overriding it).
  useEffect(() => {
    if (!map || !isLoaded || !isPinToolActive || isMeasuring) return;
    const canvas = map.getCanvas();
    canvas.style.cursor = "crosshair";
    return () => {
      if (canvas.style.cursor === "crosshair") canvas.style.cursor = "";
    };
  }, [map, isLoaded, isPinToolActive, isMeasuring]);

  // Immediately drop any lingering hover highlight / tooltip when entering an active drawing/border tool.
  useEffect(() => {
    if (!map || !isLoaded || editorInteractionMode !== "drawing") return;
    clearAllHover(
      map,
      hoverRef.current,
      tooltipPopupRef.current,
      handlersRef.current.onCountryHover
    );
  }, [map, isLoaded, editorInteractionMode, tooltipPopupRef]);

  const handleClick = useCallback(
    (e: MapMouseEvent) => {
      if (!map) return;
      if (e.defaultPrevented || e.originalEvent?.defaultPrevented || isRouteClick(e)) return;
      const { onMapClick, onFeatureClick, onCountryClick } = handlersRef.current;

      tooltipPopupRef.current?.remove();
      hoverRef.current.overlayKey = null;

      if (!isPointOnGlobeOrMap(map, e.point)) return;

      onMapClick?.(e.lngLat.lng, e.lngLat.lat);

      // When World Editor interior overlays are mounted, clicks hitting an editor-* feature
      // belong to the editor's selection/edit handlers rather than switching countries.
      if (editorInteractionMode) {
        const editorLayers = EDITOR_INTERACTIVE_LAYERS.filter((id) => map.getLayer(id));
        if (
          editorLayers.length > 0 &&
          map.queryRenderedFeatures(e.point, { layers: editorLayers }).length > 0
        ) {
          return;
        }
      }

      // Only hit-test viewer overlay pins/cities when a feature-click handler is active; otherwise let
      // clicks over city/capital markers fall through cleanly to the country polygon underneath.
      const feature = onFeatureClick ? pickOverlayFeature(map, e.point) : null;
      if (feature) {
        onFeatureClick?.(feature);
        return;
      }
      if (map.getLayer("fill-political")) onCountryClick?.(pickCountry(map, e.point));
    },
    [map, tooltipPopupRef, editorInteractionMode]
  );

  // Hover, click, drag and the off-globe event guards
  useEffect(() => {
    if (!map || !isLoaded) return;

    const canvas = map.getCanvas();
    if (!map.getCanvasContainer() || !canvas) return;

    let preDragCursor: string | null = null;
    const handleDragStart = () => {
      isDraggingRef.current = true;
      preDragCursor = editorInteractionMode === "drawing" ? canvas.style.cursor : null;
      canvas.style.cursor = "grabbing";
    };
    const handleDragEnd = () => {
      isDraggingRef.current = false;
      if (editorInteractionMode === "drawing") {
        canvas.style.cursor = preDragCursor ?? "";
      } else if (isPinToolActive && !isMeasuring) {
        canvas.style.cursor = "crosshair";
      } else if (!isMeasuring) {
        canvas.style.cursor = "grab";
      }
      preDragCursor = null;
    };

    // Hit-testing (two queryRenderedFeatures calls) is the costliest part of hover, and
    // mousemove can fire several times per frame on high-rate pointers. Coalesce to one
    // hit-test per animation frame using the latest event.
    const moves = coalesceToFrame(handleMouseMove);
    const handleMouseLeave = () => {
      moves.cancel();
      transientMapStore.setCursorCoords(null);
      clearAllHover(
        map,
        hoverRef.current,
        tooltipPopupRef.current,
        handlersRef.current.onCountryHover
      );
      if (!isMeasuring && !isPinToolActive && editorInteractionMode !== "drawing") {
        canvas.style.cursor = "default";
      }
    };

    map.on("mousemove", moves.schedule);
    map.on("click", handleClick);
    map.on("dragstart", handleDragStart);
    map.on("dragend", handleDragEnd);
    canvas.addEventListener("mouseleave", handleMouseLeave);
    const detachGuards = attachGlobeGuards(map);

    return () => {
      isDraggingRef.current = false;
      moves.cancel();
      transientMapStore.setCursorCoords(null);
      map.off("mousemove", moves.schedule);
      map.off("click", handleClick);
      map.off("dragstart", handleDragStart);
      map.off("dragend", handleDragEnd);
      canvas.removeEventListener("mouseleave", handleMouseLeave);
      detachGuards();
    };
  }, [
    map,
    isLoaded,
    handleMouseMove,
    handleClick,
    isMeasuring,
    isPinToolActive,
    editorInteractionMode,
    tooltipPopupRef,
  ]);

  // Every zoom also ends with a `moveend`, so one listener recomputes the label fade once per
  // gesture (listening to `zoomend` as well pushed the label source twice per zoom).
  useEffect(() => {
    if (!map || !isLoaded) return;

    const handleZoomChange = () => onZoomChange?.(Math.round(map.getZoom() * 10) / 10);
    map.on("moveend", updateDistanceFade);
    map.on("zoomend", handleZoomChange);
    return () => {
      map.off("moveend", updateDistanceFade);
      map.off("zoomend", handleZoomChange);
    };
  }, [map, isLoaded, onZoomChange, updateDistanceFade]);

  useEffect(() => {
    if (!map || !isLoaded || !map.getLayer("fill-political")) return;
    if (layers.find((l) => l.type === "political")?.visible === false) return;
    // The Terrain base map draws no climate zones, so nothing has to give way to them
    const zonesShown =
      worldEditorOpen &&
      look !== "terrain" &&
      layers.some((l) => l.type === "climate" && l.visible);
    applyGeographyFilter(map, geographyFilter, look, zonesShown);
  }, [map, isLoaded, geographyFilter, layers, look, worldEditorOpen]);

  useEffect(() => {
    if (!map || !isLoaded) return;
    const sync = () => syncSelectedCountry(map, layers, selectedCountryId, selectedIdxRef);
    sync();
    // A new style comes without the highlight
    map.on("style.load", sync);
    return () => {
      map.off("style.load", sync);
    };
  }, [map, selectedCountryId, isLoaded, layers]);

  return { updateDistanceFade };
}
