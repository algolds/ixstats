"use client";

import { useMemo } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { MultiPolygon, Polygon } from "geojson";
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
  brush: { radius: number; targetId: string | null };
  onBrushChange: (updater: (prev: { radius: number; targetId: string | null }) => { radius: number; targetId: string | null }) => void;
}

/** Floating bottom dock composing active tool options and the shape draft bar. */
export function EditorDockSlot({
  state,
  isWorldMode,
  editorMap,
  activeSlot,
  brush,
  onBrushChange,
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
      {inShape && (
        <ShapeOptions
          state={borderState}
          actions={borderActions}
          brushRadius={brush.radius}
          onBrushRadius={(radius) => onBrushChange((prev) => ({ ...prev, radius }))}
          brushTargetId={brush.targetId}
          onBrushTarget={(targetId) => onBrushChange((prev) => ({ ...prev, targetId }))}
          sharedEdgesLocked={!isWorldMode}
        />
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
