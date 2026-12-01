"use client";

import { SegmentedControl } from "~/components/ui/segmented-control";
import { TOOL_SLOTS, type ToolSlotId, type ToolVariant } from "~/lib/maps/editor/tool-slots";

interface ToolOptionsProps {
  slot: ToolSlotId | null;
  variant: ToolVariant | null;
  onVariantChange: (variant: ToolVariant) => void;
}

/** The active slot's variants; null when the slot has only one. */
export function ToolVariantControl({ slot, variant, onVariantChange }: ToolOptionsProps) {
  const def = TOOL_SLOTS.find((s) => s.id === slot);
  if (!def || def.variants.length < 2 || !variant) return null;
  return (
    <SegmentedControl
      aria-label={`${def.label} tool`}
      size="sm"
      options={def.variants.map((v) => ({ value: v.id, label: v.label }))}
      value={variant}
      onValueChange={onVariantChange}
    />
  );
}
