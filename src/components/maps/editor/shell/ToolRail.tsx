"use client";

import { useEffect, useRef, useState, type ComponentType } from "react";
import {
  City,
  ColorPicker,
  Cut,
  CursorPointer,
  Droplet,
  EditPencil,
  GitMerge,
  HexagonPlus,
  MapPin,
  PathArrow,
  Ruler,
  SeaWaves,
  SelectFace3d,
  Text,
  Triangle,
} from "iconoir-react";
import { Button } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Tooltip } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils/cn";
import { TOOL_SLOTS, type ToolSlotId, type ToolVariant } from "~/lib/maps/editor/tool-slots";

type IconComponent = ComponentType<{ className?: string }>;

const VARIANT_ICONS: Record<ToolVariant, IconComponent> = {
  click: CursorPointer,
  lasso: SelectFace3d,
  reshape: EditPencil,
  split: Cut,
  merge: GitMerge,
  brush: ColorPicker,
  trace: SeaWaves,
  draw: HexagonPlus,
  city: City,
  place: MapPin,
  peak: Triangle,
  label: Text,
  river: SeaWaves,
  lake: Droplet,
  route: PathArrow,
  ruler: Ruler,
};

export interface ToolVariantOption {
  id: ToolVariant;
  label: string;
  shortcut?: string;
}

interface ToolRailProps {
  active: ToolSlotId | null;
  onSelect: (slot: ToolSlotId) => void;
  enabled: (slot: ToolSlotId) => boolean;
  /** Shown in the tooltip of a disabled slot, e.g. "Select a nation or region first" */
  disabledHint?: (slot: ToolSlotId) => string | undefined;
  /** The slot's current (last used) variant; its icon and name show on the slot */
  variantOf: (slot: ToolSlotId) => ToolVariant;
  /** The variants a slot offers right now; two or more open the flyout */
  variantsOf: (slot: ToolSlotId) => readonly ToolVariantOption[];
  onPickVariant: (slot: ToolSlotId, variant: ToolVariant) => void;
}

const LONG_PRESS_MS = 400;

/** The six task slots of the editor. Each shows its current variant; a slot with several opens a flyout on right-click or long-press. */
export function ToolRail({
  active,
  onSelect,
  enabled,
  disabledHint,
  variantOf,
  variantsOf,
  onPickVariant,
}: ToolRailProps) {
  const [menuSlot, setMenuSlot] = useState<ToolSlotId | null>(null);
  const pressTimer = useRef<number | undefined>(undefined);
  const pressFired = useRef(false);

  const cancelPress = () => {
    window.clearTimeout(pressTimer.current);
    pressTimer.current = undefined;
  };

  useEffect(() => cancelPress, []);

  return (
    <>
      {TOOL_SLOTS.map(({ id, label, shortcut }) => {
        const variants = variantsOf(id);
        const current = variantOf(id);
        const currentEntry = variants.find((v) => v.id === current);
        const Icon = VARIANT_ICONS[current];
        const hasMenu = variants.length >= 2;
        const isEnabled = enabled(id);
        const isActive = active === id;
        const variantLabel = currentEntry?.label ?? label;
        const name = variantLabel === label ? label : `${variantLabel} (${label})`;
        const key = currentEntry?.shortcut ?? shortcut;
        return (
          <div key={id} className="relative inline-flex">
            <Tooltip
              content={isEnabled ? name : (disabledHint?.(id) ?? name)}
              shortcut={key}
              side="right"
              disabled={menuSlot === id}
            >
              <Button
                variant="ghost"
                size="icon"
                aria-label={name}
                aria-pressed={isActive}
                aria-keyshortcuts={key}
                aria-haspopup={hasMenu ? "menu" : undefined}
                disabled={!isEnabled}
                onClick={() => {
                  if (pressFired.current) {
                    pressFired.current = false;
                    return;
                  }
                  onSelect(id);
                }}
                onPointerDown={(e) => {
                  if (!hasMenu || e.button !== 0) return;
                  cancelPress();
                  pressFired.current = false;
                  pressTimer.current = window.setTimeout(() => {
                    pressFired.current = true;
                    setMenuSlot(id);
                  }, LONG_PRESS_MS);
                }}
                onPointerUp={cancelPress}
                onPointerLeave={cancelPress}
                onPointerCancel={cancelPress}
                onContextMenu={(e) => {
                  if (!hasMenu) return;
                  e.preventDefault();
                  cancelPress();
                  setMenuSlot(id);
                }}
                className={cn(isActive ? "bg-tint-fill text-tint-ink" : "text-label-secondary")}
              >
                <Icon className="h-4 w-4" />
              </Button>
            </Tooltip>
            {hasMenu && (
              <>
                <button
                  type="button"
                  aria-label={`Choose ${label.toLowerCase()} tool`}
                  disabled={!isEnabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    cancelPress();
                    setMenuSlot(menuSlot === id ? null : id);
                  }}
                  className="text-label-secondary hover:text-label absolute right-0 bottom-0 flex size-3.5 items-end justify-end p-0.5 disabled:pointer-events-none disabled:opacity-40"
                >
                  <span
                    aria-hidden
                    className="size-0 border-[4px] border-transparent border-r-current border-b-current"
                  />
                </button>
                <DropdownMenu
                  open={menuSlot === id}
                  onOpenChange={(open) => setMenuSlot(open ? id : null)}
                >
                  <DropdownMenuTrigger asChild>
                    <span aria-hidden className="pointer-events-none absolute inset-0" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="right" align="start">
                    {variants.map((v) => (
                      <DropdownMenuItem key={v.id} onSelect={() => onPickVariant(id, v.id)}>
                        {v.label}
                        {v.shortcut && (
                          <span className="ml-auto pl-4 text-label-secondary">{v.shortcut}</span>
                        )}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
