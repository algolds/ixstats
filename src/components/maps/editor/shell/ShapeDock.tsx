"use client";

import { Redo, Undo } from "iconoir-react";
import { Button } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Label } from "~/components/ui/label";
import { Slider } from "~/components/ui/slider";
import { Switch } from "~/components/ui/switch";
import { OptionSelect } from "~/components/maps/shared/OptionSelect";
import type { BorderEditorActions, BorderEditorState } from "~/hooks/useBorderEditor";
import { draftSummary } from "~/lib/maps/editor/draft-guard";

const CLEAN_UP = [
  { label: "Repair spikes", run: (a: BorderEditorActions) => a.repair() },
  { label: "Smooth corners", run: (a: BorderEditorActions) => a.smooth() },
  { label: "Roughen coastline", run: (a: BorderEditorActions) => a.naturalize() },
  { label: "Fewer points", run: (a: BorderEditorActions) => a.simplify() },
] as const;

interface ShapeOptionsProps {
  state: BorderEditorState;
  actions: BorderEditorActions;
  brushRadius: number;
  onBrushRadius: (radius: number) => void;
  brushTargetId: string | null;
  onBrushTarget: (id: string | null) => void;
  /** Players never move a neighbour's edge: the switch shows off and cannot be turned on */
  sharedEdgesLocked: boolean;
}

/** Settings of the active shape tool: brush, merge picks, shared edges, clean-up, and the draft's undo and redo. */
export function ShapeOptions(props: ShapeOptionsProps) {
  const { state, actions } = props;
  const neighbourOptions = state.neighbors.map((n) => ({ value: n.featureId, label: n.displayName || "Unnamed" }));
  return (
    <>
      {state.mode === "brush" && (
        <div className="flex items-center gap-2">
          <Label className="text-footnote">Brush</Label>
          <Slider
            aria-label="Brush size"
            className="w-28"
            min={2}
            max={100}
            value={[props.brushRadius]}
            onValueChange={([v]) => v !== undefined && props.onBrushRadius(v)}
          />
          <OptionSelect
            aria-label="Take ground from"
            placeholder="Take ground from"
            value={props.brushTargetId ?? undefined}
            options={neighbourOptions}
            onValueChange={(id) => props.onBrushTarget(id)}
          />
        </div>
      )}
      {state.mode === "merge" && (
        <span className="text-footnote text-label-secondary">
          Click neighbours to merge · {state.mergeTargets.length} picked
        </span>
      )}
      <div className="flex items-center gap-2">
        <Switch
          id="move-shared-edges"
          checked={state.moveSharedEdges && !props.sharedEdgesLocked}
          disabled={props.sharedEdgesLocked}
          onCheckedChange={actions.setMoveSharedEdges}
        />
        <Label htmlFor="move-shared-edges" className="text-footnote">
          Move shared edges
        </Label>
      </div>
      <div className="flex items-center">
        <Button variant="ghost" size="icon-sm" aria-label="Undo shape change" onClick={actions.undo}>
          <Undo aria-hidden />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Redo shape change" onClick={actions.redo}>
          <Redo aria-hidden />
        </Button>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm">
            Clean up
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {CLEAN_UP.map(({ label, run }) => (
            <DropdownMenuItem key={label} onSelect={() => run(actions)}>
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

interface DraftBarProps {
  state: BorderEditorState;
  name: string;
  busy: boolean;
  onDiscard: () => void;
  onSave: () => void;
  /** Players' changes go to approval */
  submitForApproval: boolean;
}

/** What makes the draft savable: changes, a split line, or neighbours picked to merge. */
function saveLabel(state: BorderEditorState, submitForApproval: boolean) {
  if (state.mode === "split" && state.splitLine.length >= 2) return "Split…";
  if (state.mode === "merge" && state.mergeTargets.length > 0) return "Merge…";
  return submitForApproval ? "Submit for approval" : "Save";
}

/** The shape draft's summary with Discard and Save; nothing when there is nothing to save. */
export function DraftBar({ state, name, busy, onDiscard, onSave, submitForApproval }: DraftBarProps) {
  const ready =
    state.isDirty ||
    (state.mode === "split" && state.splitLine.length >= 2) ||
    (state.mode === "merge" && state.mergeTargets.length > 0);
  if (!ready) return null;
  const neighbourNames = Object.keys(state.dirtyNeighbors).map(
    (id) => state.neighbors.find((n) => n.featureId === id)?.displayName ?? "a neighbour"
  );
  return (
    <div className="order-last ml-auto flex items-center gap-2">
      {state.isDirty && (
        <span className="text-footnote text-label-secondary" aria-live="polite">
          {draftSummary(name, neighbourNames)}
        </span>
      )}
      <Button variant="ghost" size="sm" onClick={onDiscard} disabled={busy || !state.isDirty}>
        Discard
      </Button>
      <Button size="sm" onClick={onSave} disabled={busy}>
        {saveLabel(state, submitForApproval)}
      </Button>
    </div>
  );
}
