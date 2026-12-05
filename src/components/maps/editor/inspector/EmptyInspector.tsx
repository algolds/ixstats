"use client";

import { useState } from "react";
import { Xmark } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import type { ToolSlotId, ToolVariant } from "~/lib/maps/editor/tool-slots";

const TIP_DISMISSED_KEY = "ixstats:map-editor-attention-tip-dismissed";

function readTipDismissed(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(TIP_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeTipDismissed() {
  try {
    window.localStorage.setItem(TIP_DISMISSED_KEY, "1");
  } catch {
    // Storage unavailable
  }
}

/** Dismissable hint badge pointing editors to the outline's Needs attention section. */
export function AttentionTipBadge() {
  const [dismissed, setDismissed] = useState(readTipDismissed);
  if (dismissed) return null;
  return (
    <Badge
      variant="secondary"
      className="text-caption-1 text-label-secondary flex h-auto w-full items-start justify-between gap-2 rounded-md px-2.5 py-2 font-normal whitespace-normal"
    >
      <span>Anything that needs fixing is listed under Needs attention in the outline.</span>
      <button
        type="button"
        aria-label="Dismiss tip"
        className="text-label-secondary hover:text-label -mr-0.5 shrink-0 rounded-xs p-0.5 transition-colors"
        onClick={() => {
          writeTipDismissed();
          setDismissed(true);
        }}
      >
        <Xmark className="size-3.5" aria-hidden />
      </button>
    </Badge>
  );
}

interface EmptyInspectorProps {
  /** At the realm's top level: nothing is selected yet, nations are picked first */
  atRealm: boolean;
  enabled: (slot: ToolSlotId) => boolean;
  onPick: (slot: ToolSlotId, variant: ToolVariant) => void;
}

const JOBS: readonly { label: string; slot: ToolSlotId; variant: ToolVariant }[] = [
  { label: "Draw a region", slot: "region", variant: "draw" },
  { label: "Add a city", slot: "place", variant: "city" },
  { label: "Add a place", slot: "place", variant: "place" },
  { label: "Draw a river", slot: "water", variant: "river" },
];

/** Nothing selected: what to do next, and the common jobs as buttons. */
export function EmptyInspector({ atRealm, enabled, onPick }: EmptyInspectorProps) {
  const jobs = JOBS.filter((job) => enabled(job.slot));
  return (
    <div className="space-y-4 p-4">
      <p className="text-callout text-label">
        {atRealm
          ? "Select a nation on the map or in the outline to edit it."
          : "Select a region or place, or pick a tool on the left."}
      </p>
      {jobs.length > 0 && (
        <div className="flex flex-col items-start gap-2">
          {jobs.map((job) => (
            <Button key={job.label} variant="outline" size="sm" onClick={() => onPick(job.slot, job.variant)}>
              {job.label}
            </Button>
          ))}
        </div>
      )}
      <AttentionTipBadge />
    </div>
  );
}
