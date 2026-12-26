"use client";

import { useMemo } from "react";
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
import type { MultiPolygon, Polygon } from "geojson";
import { draftSummary } from "~/lib/maps/editor/draft-guard";
import { shapeIssues, type ShapeIssue } from "~/lib/maps/editor/shape-issues";
import { fitRegionsToOutline, type RegionShape } from "~/lib/maps/region-fit";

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
  /** Leaves shape editing, asking first when there are unsaved changes */
  onExit: () => void;
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/**
 * The shape tools' one home: brush, cut line, merge picks, shared edges, clean-up, the draft's undo and redo, and
 * leaving.
 */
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
          <span className="text-footnote text-label-secondary w-12 whitespace-nowrap tabular-nums">
            {props.brushRadius} km
          </span>
          <OptionSelect
            aria-label="Take ground from"
            placeholder="Take ground from"
            value={props.brushTargetId ?? undefined}
            options={neighbourOptions}
            onValueChange={(id) => props.onBrushTarget(id)}
          />
        </div>
      )}
      {state.mode === "split" && (
        <div className="flex items-center gap-2">
          <span className="text-footnote text-label-secondary tabular-nums">
            {plural(state.splitLine.length, "point")}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={state.splitLine.length === 0}
            onClick={actions.clearSplitLine}
          >
            Clear line
          </Button>
        </div>
      )}
      {state.mode === "merge" && (
        <span className="text-footnote text-label-secondary tabular-nums">
          {plural(state.mergeTargets.length, "neighbour")} picked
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
      <Button variant="ghost" size="sm" aria-label="Exit shape editing" onClick={props.onExit}>
        Exit
      </Button>
    </>
  );
}

interface DraftBarProps {
  state: BorderEditorState;
  name: string;
  /** The nation's regions, to say how many the new outline resizes */
  regions: readonly RegionShape[];
  onFix: () => void;
  onZoom: (bbox: ShapeIssue["bbox"]) => void;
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
const ISSUE_TEXT: Record<ShapeIssue["kind"], (i: ShapeIssue) => string> = {
  overlap: (i) => `Overlaps ${i.with ?? "a neighbour"}`,
  sliver: () => "Sliver",
  "self-intersection": () => "Border crosses itself",
};

type Area = Polygon | MultiPolygon;

/** Problems with the draft, each a link to where it is, and the automatic fix. */
function DraftIssues({ issues, onFix, onZoom }: { issues: ShapeIssue[]; onFix: () => void; onZoom: DraftBarProps["onZoom"] }) {
  if (issues.length === 0) return null;
  return (
    <div className="text-footnote text-warning flex flex-wrap items-center gap-1" role="status">
      {issues.map((issue, i) => (
        <Button key={`${issue.kind}-${i}`} variant="link" size="xs" className="text-warning" onClick={() => onZoom(issue.bbox)}>
          {ISSUE_TEXT[issue.kind](issue)}
        </Button>
      ))}
      <Button variant="outline" size="xs" onClick={onFix}>
        Fix
      </Button>
    </div>
  );
}

export function DraftBar({ state, name, regions, busy, onDiscard, onSave, onFix, onZoom, submitForApproval }: DraftBarProps) {
  const ready =
    state.isDirty ||
    (state.mode === "split" && state.splitLine.length >= 2) ||
    (state.mode === "merge" && state.mergeTargets.length > 0);
  const draft = ready && state.isDirty ? (state.geometry as Area | null) : null;
  const issues = useMemo(() => {
    if (!draft) return [];
    const nameById = new Map(
      state.neighbors.map((n) => [n.featureId, n.displayName || "a neighbour"])
    );
    return shapeIssues(
      draft,
      Object.entries(state.neighborGeometries).map(([featureId, geometry]) => ({
        featureId,
        name: nameById.get(featureId) ?? "a neighbour",
        geometry,
      }))
    );
  }, [draft, state.neighborGeometries, state.neighbors]);
  const resized = useMemo(
    () =>
      draft && issues.length === 0
        ? fitRegionsToOutline(regions, draft, state.originalGeometry as Area | null).length
        : 0,
    [draft, issues.length, regions, state.originalGeometry]
  );
  if (!ready) return null;
  const nameOf = (id: string) => state.neighbors.find((n) => n.featureId === id)?.displayName ?? "a neighbour";
  const neighbourNames = Object.keys(state.dirtyNeighbors).map(nameOf);
  return (
    <div className="order-last ml-auto flex items-center gap-2">
      <DraftIssues issues={issues} onFix={onFix} onZoom={onZoom} />
      {state.isDirty && (
        <span className="text-footnote text-label-secondary" aria-live="polite">
          {draftSummary(name, neighbourNames)}
          {resized > 0 && ` · ${resized} ${resized === 1 ? "region" : "regions"} resized`}
        </span>
      )}
      <Button variant="ghost" size="sm" onClick={onDiscard} disabled={busy || !state.isDirty}>
        Discard
      </Button>
      {/* A player's request is refused on the server when it overlaps a neighbour, so it is not offered */}
      <Button size="sm" onClick={onSave} disabled={busy || (submitForApproval && issues.length > 0)}>
        {issues.length > 0 && !submitForApproval ? "Save anyway" : saveLabel(state, submitForApproval)}
      </Button>
    </div>
  );
}
