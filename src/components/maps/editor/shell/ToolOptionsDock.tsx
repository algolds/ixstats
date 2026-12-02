"use client";

import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { Switch } from "~/components/ui/switch";
import {
  SNAP_LAYER_TYPES,
  getDisabledSnapLayers,
  setSnapLayerEnabled,
  type SnapLayerType,
} from "~/lib/maps/editor-prefs";
import { haversineDistance } from "../utils/map-helpers";
import {
  TOOL_SLOTS,
  variantsFor,
  type SlotContext,
  type ToolSlotId,
  type ToolVariant,
} from "~/lib/maps/editor/tool-slots";

interface ToolOptionsProps {
  slot: ToolSlotId | null;
  variant: ToolVariant | null;
  selectionKind: SlotContext["selectionKind"];
  hasNation: boolean;
  countryEditor: boolean;
  onVariantChange: (variant: ToolVariant) => void;
}

/** The active slot's variants; null when the slot has only one. */
export function ToolVariantControl({ slot, variant, selectionKind, hasNation, countryEditor, onVariantChange }: ToolOptionsProps) {
  const def = TOOL_SLOTS.find((s) => s.id === slot);
  const variants = slot ? variantsFor(slot, selectionKind, hasNation, countryEditor) : [];
  if (!def || variants.length < 2 || !variant) return null;
  return (
    <SegmentedControl
      aria-label={`${def.label} tool`}
      size="sm"
      options={variants.map((v) => ({ value: v.id, label: v.label }))}
      value={variant}
      onValueChange={onVariantChange}
    />
  );
}

/** Lasso: draw freely or drag a box. */
export function LassoOptions({ tool, onTool }: { tool: "freehand" | "rect"; onTool: (t: "freehand" | "rect") => void }) {
  return (
    <SegmentedControl
      aria-label="Lasso shape"
      size="sm"
      options={[
        { value: "freehand", label: "Freehand" },
        { value: "rect", label: "Box" },
      ]}
      value={tool}
      onValueChange={onTool}
    />
  );
}

/** Ruler: the measured distance and Clear; nothing until two points are down. */
export function RulerReadout({ points, onClear }: { points: readonly [number, number][]; onClear: () => void }) {
  if (points.length < 2) return <span className="text-footnote text-label-secondary">Click the map to measure</span>;
  const km = points.reduce((sum, p, i) => (i > 0 ? sum + haversineDistance(points[i - 1]!, p) : sum), 0);
  return (
    <>
      <span className="text-callout text-label tabular-nums">{km.toLocaleString(undefined, { maximumFractionDigits: 1 })} km</span>
      <Button variant="ghost" size="sm" onClick={onClear}>
        Clear
      </Button>
    </>
  );
}

interface SplitRegionProps {
  points: number;
  onUndoPoint: () => void;
  onCancel: () => void;
  onSplit: () => void;
}

/** Splitting a region along a drawn line. */
export function SplitRegionOptions({ points, onUndoPoint, onCancel, onSplit }: SplitRegionProps) {
  return (
    <>
      <span className="text-footnote text-label-secondary">
        {points < 2 ? "Click across the region to draw the cut" : `${points} points`}
      </span>
      <Button variant="ghost" size="sm" onClick={onUndoPoint} disabled={points === 0}>
        Undo point
      </Button>
      <div className="order-last ml-auto flex gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={onSplit} disabled={points < 2} aria-keyshortcuts="Enter">
          Split
        </Button>
      </div>
    </>
  );
}

const SNAP_LABELS: Record<SnapLayerType, string> = {
  rivers: "Rivers",
  lakes: "Lakes",
  background: "Coast",
  altitudes: "Elevation",
  climate: "Climate",
};

interface SnapOptionsProps {
  enabled: boolean;
  onEnabled: (on: boolean) => void;
  showGrid: boolean;
  onShowGrid: (on: boolean) => void;
}

/** Snapping while drawing or reshaping, what it snaps to, and the grid. */
export function SnapOptions({ enabled, onEnabled, showGrid, onShowGrid }: SnapOptionsProps) {
  const [off, setOff] = useState(getDisabledSnapLayers);
  const toggle = (layer: SnapLayerType, on: boolean) => {
    setSnapLayerEnabled(layer, on);
    setOff(getDisabledSnapLayers());
  };
  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2">
        <Switch id="dock-snap" checked={enabled} onCheckedChange={onEnabled} />
        <Label htmlFor="dock-snap" className="text-footnote">
          Snap
        </Label>
      </div>
      {enabled && (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm">
              Snap to…
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-56 space-y-2">
            {SNAP_LAYER_TYPES.map((layer) => (
              <div key={layer} className="flex items-center justify-between">
                <Label htmlFor={`snap-${layer}`} className="text-callout">
                  {SNAP_LABELS[layer]}
                </Label>
                <Switch id={`snap-${layer}`} checked={!off.has(layer)} onCheckedChange={(on) => toggle(layer, on)} />
              </div>
            ))}
          </PopoverContent>
        </Popover>
      )}
      <div className="flex items-center gap-2">
        <Switch id="dock-grid" checked={showGrid} onCheckedChange={onShowGrid} />
        <Label htmlFor="dock-grid" className="text-footnote">
          Grid
        </Label>
      </div>
    </div>
  );
}
