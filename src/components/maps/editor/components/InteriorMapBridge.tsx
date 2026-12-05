"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { EditorFeature } from "~/hooks/useMapEditor";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { snapPointToGuides, toPolygonGeometry } from "../utils/map-helpers";
import { useMapLayers } from "../hooks/useMapLayers";
import { useRegionDraw } from "../hooks/useRegionDraw";
import { isInteriorLineMode, useInteriorLineDraw } from "../hooks/useInteriorLineDraw";
import { useSubdivisionVertexEdit } from "../hooks/useSubdivisionVertexEdit";
import { useRouteEdit } from "../hooks/useRouteEdit";
import { usePointDrag } from "../hooks/usePointDrag";
import { useSpacebarPan } from "../hooks/useSpacebarPan";
import { useDragGesture } from "../hooks/useDragGesture";
import { useZoomBucket } from "../hooks/useZoomBucket";
import { useEditorMapSelection } from "../hooks/useEditorMapSelection";
import { useEditorInsertClicks } from "../hooks/useEditorInsertClicks";
import { useMarqueeSelection } from "../hooks/useMarqueeSelection";
import { useSelectionHighlight } from "../hooks/useSelectionHighlight";
import { DrawingToolbar } from "../toolbars/DrawingToolbar";
import { VertexEditingToolbar } from "../toolbars/VertexEditingToolbar";
import { RouteEditingToolbar } from "../toolbars/RouteEditingToolbar";
import { MapHintPill } from "../toolbars/MapHintPill";

const EMPTY_FEATURES: EditorFeature[] = [];

interface InteriorMapBridgeProps {
  map: MapLibreMap;
  state: MapEditorOverlayReturnState;
  layerVisibility: Record<string, boolean>;
  lockedLayers: Record<string, boolean>;
  layerOpacity: Record<string, number>;
  viewportRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * Attaches interior nation-editing overlays and interactive tools (subdivisions, cities, POIs,
 * peaks, rivers, lakes, story pins, gaps, draw/reshape/split/route/point-drag/lasso/ruler)
 * directly onto an existing shared MapLibre instance without creating a second WebGL context.
 */

/** Outside the component: the React Compiler skips value blocks inside try/catch */
function styleLoaded(map: MapLibreMap): boolean {
  try {
    return typeof map.isStyleLoaded === "function" ? Boolean(map.isStyleLoaded()) : true;
  } catch {
    return true;
  }
}

export function InteriorMapBridge({
  map,
  state,
  layerVisibility,
  lockedLayers,
  layerOpacity,
  viewportRef,
}: InteriorMapBridgeProps) {
  const {
    editor,
    activeCountryId,
    worldMapLayers,
    editorVisibleLayers,
    showGrid,
    snapEnabled,
    snapTolerance,
    handleSelectFeature,
    setContextMenu,
    setVertexEditDirty,
  } = state;

  const mapRef = useRef<MapLibreMap | null>(map);
  useEffect(() => {
    mapRef.current = map;
  }, [map]);

  const [isLoaded, setIsLoaded] = useState(() => styleLoaded(map));
  const [portalTarget, setPortalTarget] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (viewportRef?.current) setPortalTarget(viewportRef.current);
  }, [viewportRef]);

  useEffect(() => {
    const syncLoaded = () => {
      if (styleLoaded(map)) setIsLoaded(true);
    };
    syncLoaded();
    map.on?.("load", syncLoaded);
    map.on?.("style.load", syncLoaded);
    return () => {
      map.off?.("load", syncLoaded);
      map.off?.("style.load", syncLoaded);
    };
  }, [map]);

  const snapPoint = (coords: [number, number]) =>
    snapPointToGuides(coords, map, editor.guides, snapEnabled ?? true, snapTolerance ?? 10);

  const spacebarPanRef = useSpacebarPan(mapRef, isLoaded);
  const wasDragRef = useDragGesture(mapRef, isLoaded);
  const gridZoomBucket = useZoomBucket(mapRef, isLoaded);

  const features = activeCountryId ? editor.allFeatures : EMPTY_FEATURES;
  const countryGeometry = activeCountryId
    ? toPolygonGeometry(editor.countryGeo?.geometry as object | null)
    : null;

  const activePolyline =
    editor.mode === "split-subdivision"
      ? editor.splitLine
      : editor.mode === "add-river"
        ? editor.riverPath
        : editor.routeWaypoints;

  const handleMapClick = (lng: number, lat: number) => editor.handleMapClick([lng, lat]);

  const handleUpdatePointCoordinates = (
    id: string,
    type: "city" | "poi" | "storyPin" | "mapLabel" | "peak",
    coords: [number, number]
  ) => editor.updatePointCoordinates(type, id, coords);

  const handleFeatureContextMenu = (
    feature: EditorFeature,
    screenPos: { x: number; y: number }
  ) => {
    setContextMenu({
      x: screenPos.x,
      y: screenPos.y,
      feature: {
        ...feature,
        wikiPageTitle:
          typeof feature.properties?.wikiPageTitle === "string"
            ? feature.properties.wikiPageTitle
            : null,
        wikiSource:
          typeof feature.properties?.wikiSource === "string" ? feature.properties.wikiSource : null,
      },
    });
  };

  useMapLayers({
    map,
    isLoaded,
    countryGeometry,
    countryBbox: activeCountryId ? (editor.countryGeo?.bbox ?? null) : null,
    features,
    layerVisibility,
    layerOpacity,
    pendingCoordinates: editor.pendingCoordinates,
    worldMapLayers,
    showGrid,
    gridZoomBucket,
    routeWaypoints: isInteriorLineMode(editor.mode) ? undefined : activePolyline,
    gapFeatures: editor.gapFeatures,
    showGaps: editor.showGaps,
    emptyRegionsFeatures: editor.emptyRegionsFeatures,
    showEmptyRegions: editor.showGaps,
    lassoGeometry: editor.lassoGeometry,
    rulerPoints: editor.rulerPoints,
    sharedWorldMap: true,
  });

  const draw = useRegionDraw({
    map,
    isLoaded,
    mode: editor.mode,
    features,
    countryGeometry,
    onDrawComplete: editor.handleDrawComplete,
    worldMapLayers,
    editorVisibleLayers,
    snapEnabled,
    snapPoint,
  });

  const applyPolyline = () => {
    if (editor.mode === "add-route" && editor.routeWaypoints.length >= 2) {
      void editor.finishRoute().catch(() => undefined);
    } else if (
      editor.mode === "split-subdivision" &&
      editor.selectedFeature &&
      editor.splitLine.length >= 2
    ) {
      void editor.executeSplitSubdivision(editor.selectedFeature.id);
    } else if (editor.mode === "add-river" && editor.riverPath.length >= 2) {
      void editor.submitRiver();
    }
  };

  useInteriorLineDraw({
    map,
    isLoaded,
    mode: editor.mode,
    points: activePolyline,
    features,
    countryGeometry,
    onChange: editor.setActivePolyline,
    onApply: applyPolyline,
    worldMapLayers,
    editorVisibleLayers,
    snapEnabled,
    snapPoint,
  });

  const vertexEdit = useSubdivisionVertexEdit({
    map,
    isLoaded,
    mode: editor.mode,
    selectedFeature: editor.selectedFeature,
    features,
    countryGeometry,
    onGeometryUpdate: editor.updateSubdivisionGeometry,
    onDirtyChange: setVertexEditDirty,
    worldMapLayers,
    editorVisibleLayers,
    snapEnabled,
    snapTolerance,
    snapPoint,
  });

  useRouteEdit({
    map,
    isLoaded,
    mode: editor.mode,
    editingRouteVertices: editor.editingRouteVertices,
    onRouteVerticesUpdate: editor.setEditingRouteVertices,
  });

  usePointDrag({
    map,
    isLoaded,
    mode: editor.mode,
    features,
    selectedFeature: editor.selectedFeature,
    lockedLayers,
    layerVisibility,
    spacebarPanRef,
    isPickingLocation: editor.isPickingLocation,
    onFeatureSelect: handleSelectFeature,
    updatePointCoordinates: handleUpdatePointCoordinates,
  });

  useEditorMapSelection({
    mapRef,
    isLoaded,
    isVertexEditing: vertexEdit.isVertexEditing,
    mode: editor.mode,
    features,
    isPickingLocation: editor.isPickingLocation,
    lockedLayers,
    spacebarPanRef,
    wasDragRef,
    onFeatureSelect: handleSelectFeature,
    onToggleSelect: editor.toggleSelectId,
    onFeatureContextMenu: handleFeatureContextMenu,
  });

  useEditorInsertClicks({
    mapRef,
    isLoaded,
    isVertexEditing: vertexEdit.isVertexEditing,
    mode: editor.mode,
    snapPoint,
    spacebarPanRef,
    wasDragRef,
    onMapClick: handleMapClick,
    onAddRulerPoint: editor.addRulerPoint,
  });

  useMarqueeSelection({
    mapRef,
    isLoaded,
    mode: editor.mode,
    lassoTool: editor.lassoTool,
    spacebarPanRef,
    setLassoGeometry: editor.setLassoGeometry,
    onApplyLassoSelection: editor.applyLassoSelection,
    onApplyRectSelection: editor.applyRectSelection,
  });

  useSelectionHighlight(mapRef, isLoaded, editor.selectedFeature, editor.selectedIds);

  const dockTarget = portalTarget?.querySelector<HTMLElement>("[data-editor-dock]") ?? null;
  if (!dockTarget) return null;

  return createPortal(
    <>
      <DrawingToolbar {...draw} />
      <VertexEditingToolbar {...vertexEdit} />
      <RouteEditingToolbar
        mode={editor.mode}
        onRouteEditCommit={editor.commitRouteEdit}
        onRouteEditCancel={editor.cancelRouteEdit}
        routeWaypoints={activePolyline}
        drawRouteType={editor.routeType}
        editingRouteVertices={editor.editingRouteVertices}
        editingRoute={editor.selectedFeature?.type === "route" ? editor.selectedFeature : null}
      />
      <MapHintPill
        isVertexEditing={vertexEdit.isVertexEditing}
        mode={editor.mode}
        drawVerticesCount={draw.drawVertices.length}
        polylineCount={activePolyline?.length ?? 0}
      />
    </>,
    dockTarget
  );
}
