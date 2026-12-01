"use client";

import { Button } from "~/components/ui/button";
import type { ToolSlotId, ToolVariant } from "~/lib/maps/editor/tool-slots";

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
      <p className="text-footnote text-label-secondary">
        Anything that needs fixing is listed under Needs attention in the outline.
      </p>
    </div>
  );
}
