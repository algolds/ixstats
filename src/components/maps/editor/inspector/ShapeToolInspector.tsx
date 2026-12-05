"use client";

import { useState, type ReactNode } from "react";
import {
  ColorPicker,
  Cut,
  EditPencil,
  GitMerge,
  Redo,
  SeaWaves,
  Undo,
  Xmark,
} from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { Slider } from "~/components/ui/slider";
import { Switch } from "~/components/ui/switch";
import { OptionSelect } from "~/components/maps/shared/OptionSelect";
import type {
  BorderEditMode,
  BorderEditorActions,
  BorderEditorState,
} from "~/hooks/useBorderEditor";

const MODE_META: Record<
  Exclude<BorderEditMode, "select" | "freehand">,
  { label: string; hint: string; icon: typeof EditPencil }
> = {
  vertex_edit: {
    label: "Reshape border",
    hint: "Drag vertices to move them, click midpoints to add points, right-click a vertex to remove it.",
    icon: EditPencil,
  },
  brush: {
    label: "Brush territory",
    hint: "Paint across a shared border to transfer territory from the chosen neighbour.",
    icon: ColorPicker,
  },
  split: {
    label: "Split nation",
    hint: "Click across the nation to draw a cut line, then click Split in the bottom bar.",
    icon: Cut,
  },
  merge: {
    label: "Merge nations",
    hint: "Click neighbouring nations on the map to combine their borders into one shape.",
    icon: GitMerge,
  },
  trace: {
    label: "Trace border",
    hint: "Click along visible coastlines or rivers to trace a natural boundary.",
    icon: SeaWaves,
  },
};

const CLEAN_UP_ACTIONS: ReadonlyArray<{
  label: string;
  run: (actions: BorderEditorActions) => void;
}> = [
  { label: "Repair spikes", run: (a) => a.repair() },
  { label: "Smooth corners", run: (a) => a.smooth() },
  { label: "Roughen coastline", run: (a) => a.naturalize() },
  { label: "Fewer points", run: (a) => a.simplify() },
];

interface ShapeToolInspectorProps {
  borderState: BorderEditorState;
  borderActions: BorderEditorActions;
  nationName: string;
  brushRadius: number;
  onBrushRadius: (radius: number) => void;
  brushTargetId: string | null;
  onBrushTarget: (id: string | null) => void;
  sharedEdgesLocked: boolean;
  onDone: () => void;
  /** Optional NationInspector rendered when the user flips the top toggle to "Nation". */
  nationInspector?: ReactNode;
}

/**
 * Dynamic right-sidebar properties for active nation border-shaping tools (`Reshape`, `Brush`,
 * `Split`, `Merge`, `Trace`), with a 1-click toggle to view the underlying nation's details.
 */
export function ShapeToolInspector({
  borderState,
  borderActions,
  nationName,
  brushRadius,
  onBrushRadius,
  brushTargetId,
  onBrushTarget,
  sharedEdgesLocked,
  onDone,
  nationInspector,
}: ShapeToolInspectorProps) {
  const [pane, setPane] = useState<"tool" | "nation">("tool");
  const modeKey: Exclude<BorderEditMode, "select" | "freehand"> =
    borderState.mode === "brush" ||
    borderState.mode === "split" ||
    borderState.mode === "merge" ||
    borderState.mode === "trace"
      ? borderState.mode
      : "vertex_edit";
  const meta = MODE_META[modeKey];
  const Icon = meta.icon;

  const neighbourOptions = borderState.neighbors.map((n) => ({
    value: n.featureId,
    label: n.displayName || "Unnamed",
  }));

  const neighborName = (id: string) =>
    borderState.neighbors.find((n) => n.featureId === id)?.displayName || "Unnamed";

  return (
    <div className="flex flex-col" data-inspector-kind="shape-tool">
      <div className="border-separator bg-surface/95 sticky top-0 z-10 space-y-2.5 border-b px-4 py-3 backdrop-blur-sm">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="bg-fill-3 text-label mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md">
              <Icon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-callout text-label truncate font-semibold">{meta.label}</h2>
              <p className="text-caption-1 text-label-secondary truncate">{nationName}</p>
            </div>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="Exit shape editing" onClick={onDone}>
            <Xmark className="size-4" aria-hidden />
          </Button>
        </div>

        {nationInspector && (
          <SegmentedControl
            aria-label="Shape inspector view"
            size="sm"
            fullWidth
            value={pane}
            onValueChange={setPane}
            options={[
              { value: "tool", label: "Tool options" },
              { value: "nation", label: "Nation details" },
            ]}
          />
        )}
      </div>

      {pane === "nation" && nationInspector ? (
        <div>{nationInspector}</div>
      ) : (
        <div className="space-y-4 p-4">
          <p className="text-footnote text-label-secondary">{meta.hint}</p>

          {modeKey === "brush" && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-footnote text-label-secondary">Brush size</Label>
                  <span className="text-caption-1 text-label-secondary tabular-nums">
                    {brushRadius} km
                  </span>
                </div>
                <Slider
                  aria-label="Brush size"
                  min={2}
                  max={100}
                  value={[brushRadius]}
                  onValueChange={([v]) => v !== undefined && onBrushRadius(v)}
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-footnote text-label-secondary">Take ground from</Label>
                <OptionSelect
                  aria-label="Take ground from"
                  placeholder="Pick a neighbouring nation"
                  value={brushTargetId ?? undefined}
                  options={neighbourOptions}
                  onValueChange={onBrushTarget}
                />
              </div>
            </div>
          )}

          {modeKey === "split" && (
            <div className="bg-fill-3/40 border-separator space-y-2 rounded-md border p-3">
              <div className="flex items-center justify-between">
                <span className="text-footnote text-label font-medium">Cut line</span>
                <Badge variant="secondary" className="tabular-nums">
                  {borderState.splitLine.length} pts
                </Badge>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                disabled={borderState.splitLine.length === 0}
                onClick={borderActions.clearSplitLine}
              >
                Clear cut line
              </Button>
            </div>
          )}

          {modeKey === "merge" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-footnote text-label font-medium">Selected neighbours</span>
                <Badge variant="secondary" className="tabular-nums">
                  {borderState.mergeTargets.length} picked
                </Badge>
              </div>
              {borderState.mergeTargets.length === 0 ? (
                <p className="text-caption-1 text-label-secondary">
                  Click neighbouring shapes on the map to add them to the merge.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {borderState.mergeTargets.map((fid) => (
                    <Badge key={fid} variant="secondary" className="gap-1 pr-1">
                      <span>{neighborName(fid)}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${neighborName(fid)} from merge`}
                        className="hover:text-label text-label-secondary rounded-xs p-0.5"
                        onClick={() => borderActions.toggleMergeTarget(fid)}
                      >
                        <Xmark className="size-3" aria-hidden />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="border-separator flex items-center justify-between border-t pt-3">
            <div className="space-y-0.5 pr-2">
              <Label htmlFor="inspector-move-shared-edges" className="text-footnote text-label">
                Move shared edges
              </Label>
              <p className="text-caption-1 text-label-secondary">
                {sharedEdgesLocked
                  ? "Locked in country editor so neighbour borders stay untouched."
                  : "Keep borders watertight by moving adjacent nation vertices together."}
              </p>
            </div>
            <Switch
              id="inspector-move-shared-edges"
              checked={borderState.moveSharedEdges && !sharedEdgesLocked}
              disabled={sharedEdgesLocked}
              onCheckedChange={borderActions.setMoveSharedEdges}
            />
          </div>

          <div className="border-separator space-y-2 border-t pt-3">
            <div className="flex items-center justify-between">
              <span className="text-caption-1 text-label-secondary font-medium">Shape history</span>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Undo shape change"
                  onClick={borderActions.undo}
                >
                  <Undo className="size-3.5" aria-hidden />
                  Undo
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Redo shape change"
                  onClick={borderActions.redo}
                >
                  <Redo className="size-3.5" aria-hidden />
                  Redo
                </Button>
              </div>
            </div>
          </div>

          <div className="border-separator space-y-2 border-t pt-3">
            <span className="text-caption-1 text-label-secondary block font-medium">
              Geometry clean-up
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {CLEAN_UP_ACTIONS.map(({ label, run }) => (
                <Button
                  key={label}
                  variant="outline"
                  size="sm"
                  onClick={() => run(borderActions)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
