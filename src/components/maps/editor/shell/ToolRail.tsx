"use client";

import type React from "react";
import { CursorPointer, EditPencil, HexagonPlus, MapPin, Ruler, SeaWaves } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { Tooltip } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils/cn";
import { TOOL_SLOTS, type ToolSlotId } from "~/lib/maps/editor/tool-slots";

const SLOT_ICONS: Record<ToolSlotId, React.ComponentType<{ className?: string }>> = {
  select: CursorPointer,
  shape: EditPencil,
  region: HexagonPlus,
  place: MapPin,
  water: SeaWaves,
  measure: Ruler,
};

interface ToolRailProps {
  active: ToolSlotId | null;
  onSelect: (slot: ToolSlotId) => void;
  enabled: (slot: ToolSlotId) => boolean;
  /** Shown in the tooltip of a disabled slot, e.g. "Select a nation or region first" */
  disabledHint?: (slot: ToolSlotId) => string | undefined;
}

/** The six task slots of the editor; each slot's variants are picked in the floating dock. */
export function ToolRail({ active, onSelect, enabled, disabledHint }: ToolRailProps) {
  return (
    <>
      {TOOL_SLOTS.map(({ id, label, shortcut }) => {
        const Icon = SLOT_ICONS[id];
        const isEnabled = enabled(id);
        const isActive = active === id;
        return (
          <Tooltip
            key={id}
            content={isEnabled ? label : (disabledHint?.(id) ?? label)}
            shortcut={shortcut}
            side="right"
          >
            <Button
              variant="ghost"
              size="icon"
              aria-label={label}
              aria-pressed={isActive}
              aria-keyshortcuts={shortcut}
              disabled={!isEnabled}
              onClick={() => onSelect(id)}
              className={cn(isActive ? "bg-tint-fill text-tint-ink" : "text-label-secondary")}
            >
              <Icon className="h-4 w-4" />
            </Button>
          </Tooltip>
        );
      })}
    </>
  );
}
