"use client";

import { useMemo } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { MultiPolygon, Polygon } from "geojson";
import { Button } from "~/components/ui/button";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import type { ToolSlotId } from "~/lib/maps/editor/tool-slots";
import { FloatingDock } from "./FloatingDock";
import { LassoOptions, RulerReadout, SnapOptions, SplitRegionOptions } from "./ToolOptionsDock";
import { DraftBar, ShapeOptions } from "./ShapeDock";

interface EditorDockSlotProps {
  state: MapEditorOverlayReturnState;
  isWorldMode: boolean;
  editorMap: MapLibreMap | null;
  activeSlot: ToolSlotId | null;
  /** The territory brush, shared with the map's border layers */
  brush: BrushState;
  onBrushChange: (next: BrushState) => void;
  onExitShape: () => void;
}

export interface BrushState {
  radius: number;
  targetId: string | null;
}

/** Slim floating bottom canvas HUD: quick readouts, Snap/Grid, the shape tools and the shape draft commit bar. */
export function EditorDockSlot({
  state,
  isWorldMode,
  editorMap,
  activeSlot,
  brush,
  onBrushChange,
  onExitShape,
}: EditorDockSlotProps) {
  const { editor, borderState, borderActions, activeEditorMode } = state;
  const inShape = activeEditorMode === "border_edit" && !!borderState.featureId;
  const snaps = activeSlot === "region" || activeSlot === "water" || activeSlot === "shape";
  const selectedRegionId =
    editor.selectedFeature?.type === "subdivision" ? editor.selectedFeature.id : null;
  const regions = useMemo(
    () =>
      editor.allFeatures.flatMap((f) =>
        f.type === "subdivision" && f.geometry
          ? [{ id: f.id, geometry: f.geometry as Polygon | MultiPolygon }]
          : []
      ),
    [editor.allFeatures]
  );

  return (
    <FloatingDock>
      {editor.mode === "lasso-select" && (
        <LassoOptions tool={editor.lassoTool} onTool={editor.setLassoTool} />
      )}
      {editor.mode === "ruler" && (
        <RulerReadout points={editor.rulerPoints ?? []} onClear={editor.clearRuler} />
      )}
      {editor.mode === "split-subdivision" && (
        <SplitRegionOptions
          points={editor.splitLine.length}
          onUndoPoint={editor.undoLastSplitPoint}
          onCancel={() => editor.setMode(selectedRegionId ? "edit-subdivision" : "view")}
          onSplit={() => {
            if (selectedRegionId) void editor.executeSplitSubdivision(selectedRegionId);
          }}
        />
      )}
      {editor.mode === "add-route" && (
        <Button
          variant="ghost"
          size="sm"
          className="order-last ml-auto"
          onClick={() => {
            editor.resetForm();
            editor.clearRouteWaypoints();
            editor.setMode("view");
          }}
        >
          Cancel
        </Button>
      )}
      {snaps && (
        <SnapOptions
          enabled={state.snapEnabled}
          onEnabled={state.setSnapEnabled}
          showGrid={state.showGrid}
          onShowGrid={state.setShowGrid}
        />
      )}
      {inShape && (
        <ShapeOptions
          state={borderState}
          actions={borderActions}
          brushRadius={brush.radius}
          onBrushRadius={(radius) => onBrushChange({ ...brush, radius })}
          brushTargetId={brush.targetId}
          onBrushTarget={(targetId) => onBrushChange({ ...brush, targetId })}
          sharedEdgesLocked={!isWorldMode}
          onExit={onExitShape}
        />
      )}
      {inShape && (
        <DraftBar
          state={borderState}
          name={state.selectedCountryName || "This nation"}
          regions={regions}
          onFix={borderActions.repair}
          onZoom={([w, s, e, n]) => editorMap?.fitBounds([w, s, e, n], { padding: 80 })}
          busy={state.isSubmitting}
          onDiscard={borderActions.revert}
          onSave={state.handleBorderToolbarSubmit}
          submitForApproval={!isWorldMode}
        />
      )}
    </FloatingDock>
  );
}
