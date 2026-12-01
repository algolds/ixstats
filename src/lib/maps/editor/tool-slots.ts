/**
 * The map editor's tool rail: six task slots, the variants inside each, and one shortcut table with no clashes.
 * Pure, so the rail, the floating dock and the keyboard handler all read the same model.
 */
import type { EditorMode } from "~/hooks/map-editor/editor-types";
import type { BorderEditMode } from "~/hooks/useBorderEditor";

export type ToolSlotId = "select" | "shape" | "region" | "place" | "water" | "measure";

export type ToolVariant =
  | "click"
  | "lasso"
  | "reshape"
  | "split"
  | "merge"
  | "brush"
  | "trace"
  | "draw"
  | "city"
  | "place"
  | "peak"
  | "label"
  | "river"
  | "lake"
  | "route"
  | "ruler";

export interface ToolSlot {
  id: ToolSlotId;
  label: string;
  shortcut: string;
  variants: readonly { id: ToolVariant; label: string }[];
}

export const TOOL_SLOTS: readonly ToolSlot[] = [
  {
    id: "select",
    label: "Select",
    shortcut: "V",
    variants: [
      { id: "click", label: "Click" },
      { id: "lasso", label: "Lasso" },
    ],
  },
  {
    id: "shape",
    label: "Shape",
    shortcut: "E",
    variants: [
      { id: "reshape", label: "Reshape" },
      { id: "split", label: "Split" },
      { id: "merge", label: "Merge" },
      { id: "brush", label: "Brush" },
      { id: "trace", label: "Trace" },
    ],
  },
  { id: "region", label: "Draw region", shortcut: "R", variants: [{ id: "draw", label: "Draw" }] },
  {
    id: "place",
    label: "Place",
    shortcut: "C",
    variants: [
      { id: "city", label: "City" },
      { id: "place", label: "Place" },
      { id: "peak", label: "Peak" },
      { id: "label", label: "Label" },
    ],
  },
  {
    id: "water",
    label: "Water and routes",
    shortcut: "W",
    variants: [
      { id: "river", label: "River" },
      { id: "lake", label: "Lake" },
      { id: "route", label: "Route" },
    ],
  },
  { id: "measure", label: "Measure", shortcut: "U", variants: [{ id: "ruler", label: "Ruler" }] },
];

const EDITOR_MODES: Partial<Record<ToolVariant, EditorMode>> = {
  click: "view",
  lasso: "lasso-select",
  draw: "add-subdivision",
  city: "add-city",
  place: "add-poi",
  peak: "add-peak",
  river: "add-river",
  lake: "add-lake",
  route: "add-route",
  ruler: "ruler",
};

const BORDER_MODES: Partial<Record<ToolVariant, BorderEditMode>> = {
  reshape: "vertex_edit",
  split: "split",
  merge: "merge",
  brush: "brush",
  trace: "trace",
};

/** The editor mode a slot variant starts; null for the Shape variants, which drive the border editor. */
export const editorModeFor = (slot: ToolSlotId, variant: ToolVariant): EditorMode | null =>
  TOOL_SLOTS.find((s) => s.id === slot)?.variants.some((v) => v.id === variant)
    ? (EDITOR_MODES[variant] ?? null)
    : null;

export const borderModeFor = (variant: ToolVariant): BorderEditMode | null => BORDER_MODES[variant] ?? null;

const MODE_SLOTS: Partial<Record<EditorMode, ToolSlotId>> = {
  view: "select",
  "lasso-select": "select",
  "add-subdivision": "region",
  "edit-subdivision": "region",
  "split-subdivision": "shape",
  paint: "shape",
  "add-city": "place",
  "edit-city": "place",
  "add-poi": "place",
  "edit-poi": "place",
  "add-peak": "place",
  "edit-peak": "place",
  "add-river": "water",
  "edit-river": "water",
  "add-lake": "water",
  "edit-lake": "water",
  "add-route": "water",
  "edit-route": "water",
  ruler: "measure",
};

export const slotForEditorMode = (mode: EditorMode): ToolSlotId | null => MODE_SLOTS[mode] ?? null;

export interface SlotContext {
  selectionKind: "nation" | "region" | "other" | null;
  isPhone: boolean;
  isCountryEditor: boolean;
}

const PHONE_SLOTS: ReadonlySet<ToolSlotId> = new Set(["select", "place", "measure"]);

export function slotEnabled(slot: ToolSlotId, ctx: SlotContext): boolean {
  if (ctx.isPhone && !PHONE_SLOTS.has(slot)) return false;
  if (slot === "shape") return ctx.selectionKind === "nation" || ctx.selectionKind === "region";
  return true;
}

export const shortcutTable = (): Record<string, ToolSlotId> =>
  Object.fromEntries(TOOL_SLOTS.map((s) => [s.shortcut, s.id]));
