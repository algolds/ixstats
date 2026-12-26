"use client";

import { Button } from "~/components/ui/button";
import type { ToolSlotId, ToolVariant } from "~/lib/maps/editor/tool-slots";

interface EmptyInspectorProps {
  enabled: (slot: ToolSlotId) => boolean;
  onPick: (slot: ToolSlotId, variant: ToolVariant) => void;
}

const JOBS: readonly { label: string; slot: ToolSlotId; variant: ToolVariant }[] = [
  { label: "Draw region", slot: "region", variant: "draw" },
  { label: "Add city", slot: "place", variant: "city" },
  { label: "Add place", slot: "place", variant: "place" },
  { label: "Draw river", slot: "water", variant: "river" },
];

/** Nothing selected: the common jobs as buttons. */
export function EmptyInspector({ enabled, onPick }: EmptyInspectorProps) {
  const jobs = JOBS.filter((job) => enabled(job.slot));
  if (jobs.length === 0) return null;
  return (
    <div className="flex flex-col items-start gap-2 p-4">
      {jobs.map((job) => (
        <Button
          key={job.label}
          variant="outline"
          size="sm"
          onClick={() => onPick(job.slot, job.variant)}
        >
          {job.label}
        </Button>
      ))}
    </div>
  );
}
